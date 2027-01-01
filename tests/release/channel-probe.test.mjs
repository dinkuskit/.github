import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";

import {
  CHANNEL_ACTION,
  CHANNEL_STATE,
  evaluateChannelAction,
  probeEmDashChannel,
  probeNpmChannel,
} from "../../scripts/release/channel-probe.mjs";
import { computePackageChecksum, computeSha512Sri } from "../../scripts/release/manifest.mjs";

const DID = "did:plc:ekk4pjmkh3k3ql2kfoex3qt4";
const BUNDLE = gzipSync(Buffer.from("demo-bundle-bytes"));
const CHECKSUM = computePackageChecksum(BUNDLE);

function makePdsFetch({ record = null, recordStatus = 200, registryStatusBody = null, registryStatusCode = 404 }) {
  return async (url) => {
    const s = String(url);
    if (s.includes("plc.directory")) {
      return new Response(
        JSON.stringify({ service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.example" }] }),
        { status: 200 },
      );
    }
    if (s.includes("com.atproto.repo.getRecord")) {
      if (record === null) {
        return new Response(JSON.stringify({ error: "RecordNotFound" }), { status: 400 });
      }
      return new Response(JSON.stringify(record), { status: recordStatus });
    }
    if (s.includes("status.example")) {
      if (registryStatusBody === null) {
        return new Response("not found", { status: registryStatusCode });
      }
      return new Response(JSON.stringify(registryStatusBody), { status: registryStatusCode });
    }
    return new Response("not found", { status: 404 });
  };
}

test("evaluateChannelAction maps all 5 states deterministically", () => {
  assert.equal(evaluateChannelAction(CHANNEL_STATE.ABSENT), CHANNEL_ACTION.PUBLISH);
  assert.equal(evaluateChannelAction(CHANNEL_STATE.PENDING_APPROVAL), CHANNEL_ACTION.WAIT_RESUMABLE);
  assert.equal(evaluateChannelAction(CHANNEL_STATE.MATCHING), CHANNEL_ACTION.NOOP);
  assert.equal(evaluateChannelAction(CHANNEL_STATE.MISMATCHED), CHANNEL_ACTION.FAIL_CLOSED);
  assert.equal(evaluateChannelAction(CHANNEL_STATE.UNKNOWN), CHANNEL_ACTION.FAIL_CLOSED);
});

test("probeEmDashChannel covers all 5 states including pending approval and RELEASE_CONFLICT", async () => {
  // 1. ABSENT (PDS missing + registry status 404)
  const absent = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    registryStatusUrl: "https://status.example/release",
    fetchImpl: makePdsFetch({ record: null, registryStatusCode: 404 }),
  });
  assert.equal(absent.state, CHANNEL_STATE.ABSENT);
  assert.equal(absent.action, CHANNEL_ACTION.PUBLISH);

  // 2. PENDING_APPROVAL (PDS missing + registry status awaiting_approval)
  const pending = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    registryStatusUrl: "https://status.example/release",
    actionReasonCode: "RELEASE_CONFLICT",
    fetchImpl: makePdsFetch({
      record: null,
      registryStatusCode: 200,
      registryStatusBody: { state: "awaiting_approval", approvalUrl: "https://releases.emdashcms.com/approvals/1" },
    }),
  });
  assert.equal(pending.state, CHANNEL_STATE.PENDING_APPROVAL);
  assert.equal(pending.action, CHANNEL_ACTION.WAIT_RESUMABLE);
  assert.equal(pending.approvalUrl, "https://releases.emdashcms.com/approvals/1");

  // 3. PENDING_APPROVAL fallback when status is unreadable (HTTP 503) but prior submission exists
  const pendingUnreadable = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    registryStatusUrl: "https://status.example/release",
    priorSubmissionRecord: { publisherDid: DID, slug: "dinkus-demo", version: "1.0.0" },
    fetchImpl: makePdsFetch({ record: null, registryStatusCode: 503 }),
  });
  assert.equal(pendingUnreadable.state, CHANNEL_STATE.PENDING_APPROVAL);
  assert.equal(pendingUnreadable.statusUnreadable, true);

  // 4. UNKNOWN when RELEASE_CONFLICT occurs with no PDS record and no prior submission / approval status
  const unknownConflict = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    actionReasonCode: "RELEASE_CONFLICT",
    fetchImpl: makePdsFetch({ record: null }),
  });
  assert.equal(unknownConflict.state, CHANNEL_STATE.UNKNOWN);
  assert.equal(unknownConflict.action, CHANNEL_ACTION.FAIL_CLOSED);

  // 5. MATCHING when PDS record matches exact checksum & size
  const matching = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    fetchImpl: makePdsFetch({
      record: {
        uri: `at://${DID}/com.emdashcms.experimental.package.release/dinkus-demo:1.0.0`,
        cid: "bafymatch",
        value: {
          package: "dinkus-demo",
          version: "1.0.0",
          artifacts: {
            package: {
              checksum: CHECKSUM,
              blob: { size: BUNDLE.byteLength, mimeType: "application/gzip" },
            },
          },
        },
      },
    }),
  });
  assert.equal(matching.state, CHANNEL_STATE.MATCHING);
  assert.equal(matching.action, CHANNEL_ACTION.NOOP);

  // 6. MISMATCHED when PDS record has wrong mimeType / package mismatch
  const mismatched = await probeEmDashChannel({
    publisherDid: DID,
    slug: "dinkus-demo",
    version: "1.0.0",
    bundleBytes: BUNDLE,
    fetchImpl: makePdsFetch({
      record: {
        uri: `at://${DID}/com.emdashcms.experimental.package.release/dinkus-demo:1.0.0`,
        cid: "bafybad",
        value: {
          package: "dinkus-other",
          version: "1.0.0",
          artifacts: { package: { checksum: "bwrong", blob: { size: 10, mimeType: "application/octet-stream" } } },
        },
      },
    }),
  });
  assert.equal(mismatched.state, CHANNEL_STATE.MISMATCHED);
  assert.equal(mismatched.action, CHANNEL_ACTION.FAIL_CLOSED);
});

test("probeNpmChannel enforces PACKAGE_ABSENT block, provenance, monotonic latest, and fail-closed unknown", async () => {
  const sri = computeSha512Sri(BUNDLE);
  const sha = "a".repeat(40);

  // 404 -> PACKAGE_ABSENT fail closed
  const pkgAbsent = await probeNpmChannel({
    packageName: "@dinkuskit/tax",
    version: "0.1.0",
    fetchImpl: async () => new Response("Not Found", { status: 404 }),
  });
  assert.equal(pkgAbsent.state, CHANNEL_STATE.ABSENT);
  assert.equal(pkgAbsent.packageExists, false);
  assert.equal(pkgAbsent.blockedReason, "PACKAGE_ABSENT");
  assert.equal(pkgAbsent.action, CHANNEL_ACTION.FAIL_CLOSED);

  // Existing package, version absent, older hotfix preserves higher `latest`
  const hotfix = await probeNpmChannel({
    packageName: "@dinkuskit/commerce",
    version: "0.9.5",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          name: "@dinkuskit/commerce",
          "dist-tags": { latest: "0.10.0" },
          versions: { "0.10.0": { version: "0.10.0" } },
        }),
        { status: 200 },
      ),
  });
  assert.equal(hotfix.state, CHANNEL_STATE.ABSENT);
  assert.equal(hotfix.action, CHANNEL_ACTION.PUBLISH);
  assert.equal(hotfix.plannedDistTag, "release-0.9");

  // Published matching version with provenance + gitHead + integrity
  const matched = await probeNpmChannel({
    packageName: "@dinkuskit/coupons",
    version: "0.1.0",
    expectedSha512Sri: sri,
    expectedGitHead: sha,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          name: "@dinkuskit/coupons",
          "dist-tags": { latest: "0.1.0" },
          versions: {
            "0.1.0": {
              version: "0.1.0",
              gitHead: sha,
              dist: { integrity: sri, attestations: { url: "https://registry.npmjs.org/-/npm/v1/attestations/x" } },
            },
          },
        }),
        { status: 200 },
      ),
  });
  assert.equal(matched.state, CHANNEL_STATE.MATCHING);
  assert.equal(matched.action, CHANNEL_ACTION.NOOP);

  // Published version missing provenance -> MISMATCHED fail closed
  const noProv = await probeNpmChannel({
    packageName: "@dinkuskit/coupons",
    version: "0.1.0",
    expectedSha512Sri: sri,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          name: "@dinkuskit/coupons",
          "dist-tags": { latest: "0.1.0" },
          versions: { "0.1.0": { version: "0.1.0", dist: { integrity: sri } } },
        }),
        { status: 200 },
      ),
  });
  assert.equal(noProv.state, CHANNEL_STATE.MISMATCHED);
  assert.equal(noProv.action, CHANNEL_ACTION.FAIL_CLOSED);

  // Transport / 500 error -> UNKNOWN fail closed
  const serverErr = await probeNpmChannel({
    packageName: "@dinkuskit/coupons",
    version: "0.1.0",
    fetchImpl: async () => new Response("err", { status: 502 }),
  });
  assert.equal(serverErr.state, CHANNEL_STATE.UNKNOWN);
  assert.equal(serverErr.action, CHANNEL_ACTION.FAIL_CLOSED);
});

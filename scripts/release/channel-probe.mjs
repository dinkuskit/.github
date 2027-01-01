import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  appendGithubOutputs,
  compareSemver,
  computePackageChecksum,
  parseSelector,
  parseSemver,
} from "./manifest.mjs";
import {
  expectedListingMedia,
  fetchReleaseBlob,
  fetchReleaseRecord,
  recordMatches,
  resolvePdsEndpoint,
  tarballContentsMatch,
} from "./verify-registry-release.mjs";

export const CHANNEL_STATE = Object.freeze({
  ABSENT: "absent",
  PENDING_APPROVAL: "pending_approval",
  MATCHING: "matching",
  MISMATCHED: "mismatched",
  UNKNOWN: "unknown",
});

export const CHANNEL_ACTION = Object.freeze({
  PUBLISH: "publish",
  WAIT_RESUMABLE: "wait_resumable",
  NOOP: "noop",
  FAIL_CLOSED: "fail_closed",
});

/**
 * Maps any 5-state channel probe result to its deterministic D8 workflow action.
 */
export function evaluateChannelAction(state) {
  switch (state) {
    case CHANNEL_STATE.ABSENT:
      return CHANNEL_ACTION.PUBLISH;
    case CHANNEL_STATE.PENDING_APPROVAL:
      return CHANNEL_ACTION.WAIT_RESUMABLE;
    case CHANNEL_STATE.MATCHING:
      return CHANNEL_ACTION.NOOP;
    case CHANNEL_STATE.MISMATCHED:
    case CHANNEL_STATE.UNKNOWN:
    default:
      return CHANNEL_ACTION.FAIL_CLOSED;
  }
}

const PENDING_REGISTRY_STATES = new Set([
  "awaiting_approval",
  "pending_approval",
  "pending",
  "queued",
  "submitted",
  "review_required",
]);

/**
 * Queries an optional EmDash Registry release/approval status endpoint.
 * Returns `{ status: 'absent' | 'pending_approval' | 'published' | 'unreadable', detail, approvalUrl }`.
 */
export async function probeEmDashRegistryStatus({
  registryStatusUrl,
  publisherDid,
  slug,
  version,
  fetchImpl = fetch,
}) {
  if (!registryStatusUrl) {
    return { status: "unconfigured", detail: "no registry status endpoint configured" };
  }
  const url = new URL(registryStatusUrl);
  url.searchParams.set("publisherDid", publisherDid);
  url.searchParams.set("slug", slug);
  url.searchParams.set("version", version);

  let response;
  try {
    response = await fetchImpl(url, {
      headers: { accept: "application/json" },
    });
  } catch (error) {
    return {
      status: "unreadable",
      detail: `registry status transport error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (response.status === 404) {
    return { status: "absent", detail: "registry reports no active intent for this version" };
  }
  if (!response.ok) {
    return { status: "unreadable", detail: `registry status returned HTTP ${response.status}` };
  }

  let body;
  try {
    body = await response.json();
  } catch {
    return { status: "unreadable", detail: "registry status returned non-JSON body" };
  }

  const rawState = String(body?.state || body?.status || "").toLowerCase();
  if (rawState === "absent" || rawState === "not_found" || rawState === "none") {
    return { status: "absent", detail: "registry reports absent" };
  }
  if (PENDING_REGISTRY_STATES.has(rawState)) {
    return {
      status: "pending_approval",
      detail: `registry intent is ${rawState}`,
      approvalUrl: typeof body?.approvalUrl === "string" ? body.approvalUrl : "",
      intentId: typeof body?.intentId === "string" ? body.intentId : "",
    };
  }
  if (rawState === "published" || rawState === "approved") {
    return { status: "published", detail: `registry intent is ${rawState}` };
  }
  return {
    status: "unreadable",
    detail: `unrecognized registry status state "${rawState}"`,
  };
}

/**
 * D8 / D12 5-state EmDash channel probe.
 *
 * Queries both the publisher PDS and (when configured) the Registry release/approval
 * status endpoint. Never blindly resubmits when approval is pending or when status
 * is unreadable after a recorded prior submission for the same tag.
 */
export async function probeEmDashChannel({
  publisherDid,
  slug,
  version,
  bundleBytes,
  mediaManifest,
  registryStatusUrl,
  priorSubmissionRecord = null,
  actionState = "",
  actionReasonCode = "",
  requireRemoteAttestation = false,
  verifyRemoteAttestation = null,
  fetchImpl = fetch,
}) {
  const expected = {
    slug,
    version,
    checksum: computePackageChecksum(bundleBytes),
    size: bundleBytes.byteLength,
    ...(mediaManifest ? { media: await expectedListingMedia(mediaManifest) } : {}),
  };

  let pds;
  let record;
  try {
    pds = await resolvePdsEndpoint(publisherDid, fetchImpl);
    record = await fetchReleaseRecord(pds, publisherDid, slug, version, fetchImpl);
  } catch (error) {
    return {
      channel: "emdash",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: [`PDS probe failed: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (record) {
    const match = recordMatches(record.value, expected);
    if (match.ok) {
      return {
        channel: "emdash",
        state: CHANNEL_STATE.MATCHING,
        action: CHANNEL_ACTION.NOOP,
        match: "exact",
        uri: record.uri,
        cid: record.cid,
        checksum: expected.checksum,
        reasons: [],
      };
    }

    const checksumOrSizeOnly = match.reasons.every(
      (reason) => reason === "package checksum differs" || reason === "package blob size differs",
    );
    const artifact = record.value?.artifacts?.package;
    const blobCid = artifact?.blob?.ref?.$link;
    if (checksumOrSizeOnly && typeof blobCid === "string" && blobCid.length > 0) {
      try {
        const remoteBytes = await fetchReleaseBlob(pds, publisherDid, blobCid, fetchImpl);
        if (
          computePackageChecksum(remoteBytes) === artifact.checksum &&
          remoteBytes.byteLength === artifact.blob.size
        ) {
          if (requireRemoteAttestation) {
            if (typeof verifyRemoteAttestation !== "function") {
              return {
                channel: "emdash",
                state: CHANNEL_STATE.MISMATCHED,
                action: CHANNEL_ACTION.FAIL_CLOSED,
                reasons: ["remote archive attestation verification is required before tar-content fallback"],
              };
            }
            const att = await verifyRemoteAttestation({ remoteBytes, record, slug, version });
            if (!att?.ok) {
              return {
                channel: "emdash",
                state: CHANNEL_STATE.MISMATCHED,
                action: CHANNEL_ACTION.FAIL_CLOSED,
                reasons: [`remote archive attestation failed: ${att?.reason || "unverified"}`],
              };
            }
          }
          const contentMatch = tarballContentsMatch(bundleBytes, remoteBytes);
          if (contentMatch.ok) {
            return {
              channel: "emdash",
              state: CHANNEL_STATE.MATCHING,
              action: CHANNEL_ACTION.NOOP,
              match: "tarball-contents",
              uri: record.uri,
              cid: record.cid,
              checksum: artifact.checksum,
              reasons: [],
            };
          }
          return {
            channel: "emdash",
            state: CHANNEL_STATE.MISMATCHED,
            action: CHANNEL_ACTION.FAIL_CLOSED,
            reasons: contentMatch.reasons,
          };
        }
      } catch (error) {
        return {
          channel: "emdash",
          state: CHANNEL_STATE.UNKNOWN,
          action: CHANNEL_ACTION.FAIL_CLOSED,
          reasons: [`PDS blob fetch failed: ${error instanceof Error ? error.message : String(error)}`],
        };
      }
    }

    return {
      channel: "emdash",
      state: CHANNEL_STATE.MISMATCHED,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: match.reasons,
    };
  }

  // PDS record is absent. Check action output, Registry status, and prior submission record.
  const normalizedActionState = String(actionState || "").toLowerCase();
  if (PENDING_REGISTRY_STATES.has(normalizedActionState)) {
    return {
      channel: "emdash",
      state: CHANNEL_STATE.PENDING_APPROVAL,
      action: CHANNEL_ACTION.WAIT_RESUMABLE,
      statusUnreadable: false,
      reasons: [`release-action reported ${normalizedActionState}`],
    };
  }

  const regStatus = await probeEmDashRegistryStatus({
    registryStatusUrl,
    publisherDid,
    slug,
    version,
    fetchImpl,
  });

  if (regStatus.status === "pending_approval") {
    return {
      channel: "emdash",
      state: CHANNEL_STATE.PENDING_APPROVAL,
      action: CHANNEL_ACTION.WAIT_RESUMABLE,
      statusUnreadable: false,
      approvalUrl: regStatus.approvalUrl || "",
      intentId: regStatus.intentId || "",
      reasons: [regStatus.detail],
    };
  }

  const hasValidPriorSubmission = Boolean(
    priorSubmissionRecord &&
      priorSubmissionRecord.slug === slug &&
      priorSubmissionRecord.version === version &&
      priorSubmissionRecord.publisherDid === publisherDid,
  );

  if (regStatus.status === "unreadable") {
    if (hasValidPriorSubmission) {
      return {
        channel: "emdash",
        state: CHANNEL_STATE.PENDING_APPROVAL,
        action: CHANNEL_ACTION.WAIT_RESUMABLE,
        statusUnreadable: true,
        reasons: [
          `registry status unreadable (${regStatus.detail}), but prior submission record exists for ${slug}@${version}; refusing resubmission`,
        ],
      };
    }
    return {
      channel: "emdash",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      statusUnreadable: true,
      reasons: [regStatus.detail],
    };
  }

  if (actionReasonCode === "RELEASE_CONFLICT") {
    if (hasValidPriorSubmission) {
      return {
        channel: "emdash",
        state: CHANNEL_STATE.PENDING_APPROVAL,
        action: CHANNEL_ACTION.WAIT_RESUMABLE,
        statusUnreadable: regStatus.status === "unconfigured",
        reasons: [
          `RELEASE_CONFLICT with no PDS record yet and recorded prior submission for ${slug}@${version}`,
        ],
      };
    }
    return {
      channel: "emdash",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: [
        `RELEASE_CONFLICT for ${slug}@${version} with no matching PDS record and no confirmed pending approval`,
      ],
    };
  }

  if (regStatus.status === "published") {
    // Registry says published, but PDS record is not visible yet -> fail closed as unknown
    // rather than resubmitting.
    return {
      channel: "emdash",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: ["registry reports published, but publisher PDS record is absent"],
    };
  }

  if (regStatus.status === "unconfigured" && hasValidPriorSubmission) {
    return {
      channel: "emdash",
      state: CHANNEL_STATE.PENDING_APPROVAL,
      action: CHANNEL_ACTION.WAIT_RESUMABLE,
      statusUnreadable: true,
      reasons: [
        `prior submission record exists for ${slug}@${version} and no registry status URL is configured; refusing resubmission`,
      ],
    };
  }

  return {
    channel: "emdash",
    state: CHANNEL_STATE.ABSENT,
    action: CHANNEL_ACTION.PUBLISH,
    reasons: [],
  };
}

/**
 * D8 / D13 npm channel probe mapped to the unified 5-state model.
 * Preserves fail-closed behavior on transport/HTTP errors, PACKAGE_ABSENT onboarding
 * block, provenance/gitHead/integrity checks, and monotonic `latest` dist-tag selection.
 */
export async function probeNpmChannel({
  packageName,
  version,
  releaseMode,
  expectedSha512Sri,
  expectedGitHead,
  requireProvenance = true,
  registryUrl = "https://registry.npmjs.org",
  fetchImpl = fetch,
}) {
  const parsed = parseSemver(version);
  if (!parsed) {
    return {
      channel: "npm",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: [`invalid SemVer "${String(version)}"`],
    };
  }
  const effectiveMode = releaseMode || parsed.releaseMode;
  const encoded = encodeURIComponent(packageName);
  const url = `${registryUrl.replace(/\/+$/, "")}/${encoded}`;

  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json" } });
  } catch (error) {
    return {
      channel: "npm",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: [`npm registry transport error: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (response.status === 404) {
    return {
      channel: "npm",
      state: CHANNEL_STATE.ABSENT,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      packageExists: false,
      blockedReason: "PACKAGE_ABSENT",
      reasons: [
        `PACKAGE_ABSENT: ${packageName} does not exist on npm; first-package onboarding + OIDC Trusted Publishing binding to release.yml is required before publishing.`,
      ],
    };
  }

  if (!response.ok) {
    return {
      channel: "npm",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: [`npm registry returned HTTP ${response.status}`],
    };
  }

  let doc;
  try {
    doc = await response.json();
  } catch {
    return {
      channel: "npm",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: ["npm registry returned malformed JSON"],
    };
  }

  if (!doc || doc.name !== packageName || typeof doc.versions !== "object" || doc.versions === null) {
    return {
      channel: "npm",
      state: CHANNEL_STATE.UNKNOWN,
      action: CHANNEL_ACTION.FAIL_CLOSED,
      reasons: ["npm registry document is missing expected name or versions map"],
    };
  }

  const existing = doc.versions[version];
  if (existing) {
    const mismatchReasons = [];
    if (existing.version !== version) {
      mismatchReasons.push(`registry version metadata is ${String(existing.version)}`);
    }
    if (expectedGitHead && existing.gitHead && existing.gitHead !== expectedGitHead) {
      mismatchReasons.push(`gitHead mismatch: expected ${expectedGitHead}, got ${existing.gitHead}`);
    }
    if (expectedSha512Sri && existing.dist?.integrity && existing.dist.integrity !== expectedSha512Sri) {
      mismatchReasons.push(
        `tarball integrity mismatch: expected ${expectedSha512Sri}, got ${existing.dist.integrity}`,
      );
    }
    if (requireProvenance && !existing.dist?.attestations?.url) {
      mismatchReasons.push("published version has no npm provenance attestation");
    }
    if (mismatchReasons.length > 0) {
      return {
        channel: "npm",
        state: CHANNEL_STATE.MISMATCHED,
        action: CHANNEL_ACTION.FAIL_CLOSED,
        packageExists: true,
        reasons: mismatchReasons,
      };
    }
    return {
      channel: "npm",
      state: CHANNEL_STATE.MATCHING,
      action: CHANNEL_ACTION.NOOP,
      packageExists: true,
      distTags: doc["dist-tags"] || {},
      reasons: [],
    };
  }

  // Version absent -> compute monotonic dist-tag so hotfixes never downgrade `latest`.
  let plannedDistTag = "beta";
  if (effectiveMode === "stable") {
    const currentLatest = parseSemver(doc["dist-tags"]?.latest);
    if (currentLatest && currentLatest.releaseMode === "stable" && compareSemver(currentLatest, parsed) > 0) {
      plannedDistTag = `release-${parsed.major}.${parsed.minor}`;
    } else {
      plannedDistTag = "latest";
    }
  }

  return {
    channel: "npm",
    state: CHANNEL_STATE.ABSENT,
    action: CHANNEL_ACTION.PUBLISH,
    packageExists: true,
    plannedDistTag,
    distTags: doc["dist-tags"] || {},
    reasons: [],
  };
}

function parseCliArgs(argv) {
  const opts = {
    channel: undefined,
    publisherDid: process.env.PUBLISHER_DID,
    slug: process.env.EMDASH_PLUGIN_SLUG,
    version: process.env.RELEASE_VERSION,
    selector: process.env.EMDASH_RELEASE_SELECTOR,
    bundleFile: process.env.BUNDLE_FILE,
    mediaManifest: undefined,
    registryStatusUrl: process.env.EMDASH_REGISTRY_STATUS_URL || "",
    priorSubmissionFile: undefined,
    actionState: process.env.ACTION_STATE || "",
    actionReasonCode: process.env.ACTION_REASON_CODE || "",
    packageName: process.env.NPM_PACKAGE_NAME,
    releaseMode: process.env.RELEASE_MODE,
    expectedSri: process.env.EXPECTED_SRI,
    expectedGitHead: process.env.GITHUB_SHA,
    githubOutput: process.env.GITHUB_OUTPUT,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--channel") opts.channel = next();
    else if (arg === "--publisher-did") opts.publisherDid = next();
    else if (arg === "--slug") opts.slug = next();
    else if (arg === "--version") opts.version = next();
    else if (arg === "--selector") opts.selector = next();
    else if (arg === "--bundle-file") opts.bundleFile = next();
    else if (arg === "--media-manifest") opts.mediaManifest = next();
    else if (arg === "--registry-status-url") opts.registryStatusUrl = next();
    else if (arg === "--prior-submission-file") opts.priorSubmissionFile = next();
    else if (arg === "--action-state") opts.actionState = next();
    else if (arg === "--action-reason-code") opts.actionReasonCode = next();
    else if (arg === "--package-name") opts.packageName = next();
    else if (arg === "--release-mode") opts.releaseMode = next();
    else if (arg === "--expected-sri") opts.expectedSri = next();
    else if (arg === "--expected-git-head") opts.expectedGitHead = next();
    else if (arg === "--github-output") opts.githubOutput = next();
    else if (arg === "--json") opts.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (opts.selector) {
    const parsed = parseSelector(opts.selector);
    if (!parsed) throw new Error(`Invalid selector "${opts.selector}"`);
    opts.slug = opts.slug ?? parsed.slug;
    opts.version = opts.version ?? parsed.version;
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  let result;
  if (opts.channel === "emdash") {
    const bundleBytes = await readFile(opts.bundleFile);
    let priorSubmissionRecord = null;
    if (opts.priorSubmissionFile) {
      priorSubmissionRecord = JSON.parse(await readFile(opts.priorSubmissionFile, "utf8"));
    }
    result = await probeEmDashChannel({
      publisherDid: opts.publisherDid,
      slug: opts.slug,
      version: opts.version,
      bundleBytes,
      mediaManifest: opts.mediaManifest,
      registryStatusUrl: opts.registryStatusUrl || undefined,
      priorSubmissionRecord,
      actionState: opts.actionState,
      actionReasonCode: opts.actionReasonCode,
    });
  } else if (opts.channel === "npm") {
    result = await probeNpmChannel({
      packageName: opts.packageName,
      version: opts.version,
      releaseMode: opts.releaseMode,
      expectedSha512Sri: opts.expectedSri,
      expectedGitHead: opts.expectedGitHead,
    });
  } else {
    throw new Error("Usage: channel-probe.mjs --channel (emdash|npm) [options]");
  }

  if (opts.githubOutput) {
    await appendGithubOutputs(opts.githubOutput, {
      state: result.state,
      action: result.action,
      "approval-url": result.approvalUrl || "",
      "planned-dist-tag": result.plannedDistTag || "",
    });
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `channel=${result.channel} state=${result.state} action=${result.action}` +
        (result.reasons?.length ? ` reasons=${result.reasons.join("; ")}` : ""),
    );
  }

  if (result.action === CHANNEL_ACTION.FAIL_CLOSED) {
    console.error(`::error title=Channel probe failed closed (${result.state})::${(result.reasons || []).join("; ")}`);
    process.exit(1);
  }
}

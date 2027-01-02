import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  RESERVATION_STATUS,
  TOMBSTONE_STATUS,
  WAVE_RECEIPT_KIND,
  WAVE_RECEIPT_SCHEMA,
  computeWaveManifestDigest,
  computeWaveReceiptDigest,
  verifyWaveReceiptIntegrity,
} from "../../scripts/release/reservation-and-wave.mjs";
import {
  DEFAULT_RESERVATION_BRANCH,
  abandonActiveReservation,
  cutBeta,
  prepareWaveEnqueue,
  readReservationState,
  reserveOnMerge,
  updateReservationStateCas,
  verifyAndPromote,
} from "../../scripts/release/tier1-orchestrator.mjs";

const BUNDLE_DIGEST_1 = "a".repeat(64);
const BUNDLE_DIGEST_2 = "b".repeat(64);
const SUITE_SHA = "c".repeat(40);

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

async function createRepoFixture({ initialVersion = "0.2.0" } = {}) {
  const root = await mkdtemp(join(tmpdir(), "dk-tier1-fixture-"));
  const remoteDir = join(root, "remote.git");
  const workDir = join(root, "work");
  await mkdir(remoteDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  git(remoteDir, ["init", "--bare", "--initial-branch=main"]);
  git(workDir, ["init", "--initial-branch=main"]);
  git(workDir, ["config", "user.name", "Test Bot"]);
  git(workDir, ["config", "user.email", "test@example.com"]);
  git(workDir, ["remote", "add", "origin", remoteDir]);

  await writeFile(
    join(workDir, "package.json"),
    `${JSON.stringify({ name: "@dinkuskit/inventory", version: initialVersion }, null, 2)}\n`,
  );
  await writeFile(
    join(workDir, "package-lock.json"),
    `${JSON.stringify({ name: "@dinkuskit/inventory", version: initialVersion, packages: { "": { version: initialVersion } } }, null, 2)}\n`,
  );
  await writeFile(
    join(workDir, "emdash-plugin.jsonc"),
    `${JSON.stringify({ slug: "dinkus-inventory", publisher: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4" }, null, 2)}\n`,
  );
  await writeFile(join(workDir, "CHANGELOG.md"), `# Changelog\n\n## ${initialVersion}\n\n- Initial release.\n`);
  await writeFile(join(workDir, "src.js"), "export const v = 1;\n");

  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "chore: initial"]);
  git(workDir, ["push", "-u", "origin", "main"]);

  return { root, remoteDir, workDir };
}

function makeSignedWaveReceipt({
  waveId = "wave-2027-01-02-core",
  outcome = "pass",
  slug = "dinkus-inventory-beta",
  repository = "dinkuskit/inventory",
  version,
  targetVersion,
  reservationId,
  generation,
  sourceSha,
  bundleSha256,
  inventoryAfter = version,
  verifiedExactMatch = true,
  pinnedBaselines = [{ slug: "dinkus-ship-beta", versionBefore: "0.6.0-beta.1", versionAfter: "0.6.0-beta.1", baselineVersion: "0.6.0-beta.1", untouched: true }],
}) {
  const members = [
    {
      slug,
      repository,
      version,
      targetVersion,
      reservationId,
      generation,
      sourceSha,
      bundleSha256,
      installOrderIndex: 0,
      inventoryBefore: null,
      inventoryAfter,
      verifiedExactMatch,
    },
  ];
  const base = {
    schema: WAVE_RECEIPT_SCHEMA,
    kind: WAVE_RECEIPT_KIND,
    waveId,
    mode: "coordinated",
    outcome,
    manifestDigestSha256: computeWaveManifestDigest({ waveId, mode: "coordinated", members }),
    suite: {
      repository: "dinkuskit/live-journeys",
      revision: SUITE_SHA,
      workflow: ".github/workflows/wave-worker.yml",
      journeysFilter: "@running",
    },
    run: {
      runId: "99001122",
      runAttempt: "1",
      runUrl: "https://github.com/dinkuskit/live-journeys/actions/runs/99001122/attempts/1",
      store: "https://beta.sm0ky.dev",
      siteId: "site-1",
      startedAt: "2027-01-02T12:00:00Z",
      finishedAt: "2027-01-02T12:15:00Z",
      proofLocation: "private R2",
    },
    members,
    pinnedBaselines,
    storeInventory: {
      before: [],
      after: [{ slug, version: inventoryAfter }],
    },
    acceptedAsks: null,
    journeys: { total: 1, passed: 1, flaky: 0, failed: 0, incomplete: 0, skipped: 0, results: [{ name: "buy", verdict: "PASS" }] },
    failureReasons: [],
  };
  return { ...base, receiptSha256: computeWaveReceiptDigest(base) };
}

test("Tier 1 full lifecycle: reserve-on-merge -> trunk fix -> release branch escape hatch -> wave enqueue -> attested promote", async () => {
  const { root, remoteDir, workDir } = await createRepoFixture({ initialVersion: "0.2.0" });
  try {
    // 1. Ordinary commit without version bump -> clean no-op
    await writeFile(join(workDir, "src.js"), "export const v = 2;\n");
    git(workDir, ["add", "src.js"]);
    git(workDir, ["commit", "-m", "feat: stock adjustment"]);
    git(workDir, ["push", "origin", "main"]);

    const noBump = await reserveOnMerge({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
    });
    assert.equal(noBump.status, "no_version_bump");

    // 2. Changesets Version PR merges to main bumping 0.2.0 -> 0.2.1
    await writeFile(
      join(workDir, "package.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.2.1" }, null, 2)}\n`,
    );
    await writeFile(
      join(workDir, "package-lock.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.2.1", packages: { "": { version: "0.2.1" } } }, null, 2)}\n`,
    );
    await writeFile(join(workDir, "CHANGELOG.md"), "# Changelog\n\n## 0.2.1\n\n- Stock adjustment.\n");
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "ci: version packages (0.2.1)"]);
    git(workDir, ["push", "origin", "main"]);
    const commitS = git(workDir, ["rev-parse", "HEAD"]);

    const reserved = await reserveOnMerge({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
    });
    assert.equal(reserved.status, "reserved");
    assert.equal(reserved.version, "0.2.1");
    assert.equal(reserved.betaVersion, "0.2.1-beta.1");
    assert.equal(reserved.reservation.generation, 1);
    assert.equal(git(remoteDir, ["rev-parse", "refs/tags/v0.2.1-beta.1^{commit}"]), commitS);

    // Idempotent re-run at S returns already_reserved
    const reservedAgain = await reserveOnMerge({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
    });
    assert.equal(reservedAgain.status, "already_reserved");

    // 3. Wave enqueue requires BOTH EmDash AND npm channels verified
    await assert.rejects(
      () =>
        prepareWaveEnqueue({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
          version: "0.2.1-beta.1",
          sourceSha: commitS,
          bundleSha256: BUNDLE_DIGEST_1,
          emdashVerified: true,
          npmVerified: false,
        }),
      /both emdash and npm channels must be verified/,
    );

    const enqueue1 = await prepareWaveEnqueue({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
      version: "0.2.1-beta.1",
      sourceSha: commitS,
      bundleSha256: BUNDLE_DIGEST_1,
      emdashVerified: true,
      npmVerified: true,
    });
    assert.equal(enqueue1.candidatePayload.slug, "dinkus-inventory-beta");
    assert.equal(enqueue1.candidatePayload.generation, 1);
    assert.equal(enqueue1.candidatePayload.reservationId, reserved.reservation.reservationId);

    // 4. In-flight fix lands on main (no changeset, amends 0.2.1 changelog) -> cuts beta.2 on main & bumps generation=2
    await writeFile(join(workDir, "src.js"), "export const v = 3;\n");
    await writeFile(
      join(workDir, "CHANGELOG.md"),
      "# Changelog\n\n## 0.2.1\n\n- Stock adjustment.\n- Fix edge case.\n",
    );
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "fix: edge case"]);
    git(workDir, ["push", "origin", "main"]);
    const commitFix1 = git(workDir, ["rev-parse", "HEAD"]);

    const beta2 = await cutBeta({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
      reason: "fix edge case",
    });
    assert.equal(beta2.betaVersion, "0.2.1-beta.2");
    assert.equal(beta2.usedReleaseBranch, false);
    assert.equal(beta2.targetBranch, "main");
    assert.equal(beta2.reservation.generation, 2);
    assert.equal(git(remoteDir, ["rev-parse", "refs/tags/v0.2.1-beta.2^{commit}"]), commitFix1);

    // OpenAI R4 #2: Stale beta.1 wave receipt MUST be rejected after generation=2!
    const staleReceipt = makeSignedWaveReceipt({
      version: "0.2.1-beta.1",
      targetVersion: "0.2.1",
      reservationId: reserved.reservation.reservationId,
      generation: 1,
      sourceSha: commitS,
      bundleSha256: BUNDLE_DIGEST_1,
    });
    await assert.rejects(
      () =>
        verifyAndPromote({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
          betaVersion: "0.2.1-beta.1",
          waveReceipt: staleReceipt,
          checkDependencies: false,
          checkBetaChannels: false,
        }),
      /CANDIDATE_INVALIDATED/,
    );

    // Stale beta.1 cannot be enqueued into wave queue either
    await assert.rejects(
      () =>
        prepareWaveEnqueue({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
          version: "0.2.1-beta.1",
          sourceSha: commitS,
          bundleSha256: BUNDLE_DIGEST_1,
          emdashVerified: true,
          npmVerified: true,
        }),
      /Refusing stale beta enrollment/,
    );

    // 5. Unrelated feature with unconsumed changeset lands on main -> routes next fix to on-demand release/0.2.1!
    await mkdir(join(workDir, ".changeset"), { recursive: true });
    await writeFile(join(workDir, ".changeset/future-feature.md"), "---\n\"@dinkuskit/inventory\": minor\n---\n\nFuture.\n");
    await writeFile(join(workDir, "future.js"), "export const future = true;\n");
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "feat: future feature for next release"]);
    git(workDir, ["push", "origin", "main"]);

    // Another clean fix lands on main in a separate file
    await writeFile(join(workDir, "fix2.js"), "export const hotfix = true;\n");
    git(workDir, ["add", "fix2.js"]);
    git(workDir, ["commit", "-m", "fix: hotfix for 0.2.1"]);
    git(workDir, ["push", "origin", "main"]);
    const commitHotfix = git(workDir, ["rev-parse", "HEAD"]);

    // Without fix_commit, trunk is blocked and demands release/0.2.1 routing
    await assert.rejects(
      () =>
        cutBeta({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
        }),
      /requires routing onto release\/0\.2\.1/,
    );

    // With fix_commit, creates release/0.2.1 rooted at S, cherry-picks hotfix, tags v0.2.1-beta.3, bumps generation=3
    const beta3 = await cutBeta({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
      fixCommit: commitHotfix,
      reason: "cherry-pick hotfix",
    });
    assert.equal(beta3.betaVersion, "0.2.1-beta.3");
    assert.equal(beta3.usedReleaseBranch, true);
    assert.equal(beta3.targetBranch, "release/0.2.1");
    assert.equal(beta3.reservation.generation, 3);
    assert.equal(git(remoteDir, ["rev-parse", "refs/heads/release/0.2.1^{commit}"]), beta3.targetSha);
    assert.equal(git(remoteDir, ["rev-parse", "refs/tags/v0.2.1-beta.3^{commit}"]), beta3.targetSha);

    // 6. Verify wave receipt integrity + D11 dependency gate + promote -> creates ONLY v0.2.1!
    const validReceipt = makeSignedWaveReceipt({
      version: "0.2.1-beta.3",
      targetVersion: "0.2.1",
      reservationId: reserved.reservation.reservationId,
      generation: 3,
      sourceSha: beta3.targetSha,
      bundleSha256: BUNDLE_DIGEST_2,
    });
    assert.equal(verifyWaveReceiptIntegrity(validReceipt).ok, true);

    // Tampered receipt digest fails closed
    const tamperedReceipt = { ...validReceipt, outcome: "pass", waveId: "wave-tampered" };
    await assert.rejects(
      () =>
        verifyAndPromote({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
          betaVersion: "0.2.1-beta.3",
          waveReceipt: tamperedReceipt,
          checkDependencies: false,
          checkBetaChannels: false,
        }),
      /INVALID_WAVE_RECEIPT/,
    );

    // D11: Missing prerequisite stable dependency (`dinkuskit/commerce`) blocks promotion
    await assert.rejects(
      () =>
        verifyAndPromote({
          repoDir: workDir,
          repository: "dinkuskit/inventory",
          betaVersion: "0.2.1-beta.3",
          waveReceipt: validReceipt,
          probeBetaChannelsFn: async () => ({ ok: true, reasons: [] }),
          probeDependencyFn: async ({ depRepo }) => ({
            ok: false,
            repository: depRepo,
            reasons: [`prerequisite ${depRepo} is not yet published on EmDash PDS`],
          }),
        }),
      /Dependency-ordered promotion gate blocked/,
    );

    // Passing dependencies + beta channels + valid receipt -> promotes & pushes v0.2.1!
    const promoted = await verifyAndPromote({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
      betaVersion: "0.2.1-beta.3",
      waveReceipt: validReceipt,
      expectedBundleSha256: BUNDLE_DIGEST_2,
      probeBetaChannelsFn: async () => ({ ok: true, reasons: [] }),
      probeDependencyFn: async ({ depRepo }) => ({ ok: true, repository: depRepo, latestStable: "0.11.0", reasons: [] }),
    });
    assert.equal(promoted.status, "promoted");
    assert.equal(promoted.stableTag, "v0.2.1");
    assert.equal(promoted.targetSha, beta3.targetSha);
    assert.equal(promoted.reservation.status, RESERVATION_STATUS.PROMOTED);
    assert.equal(promoted.tombstone.status, TOMBSTONE_STATUS.PROMOTED);
    assert.equal(git(remoteDir, ["rev-parse", "refs/tags/v0.2.1^{commit}"]), beta3.targetSha);

    const afterState = readReservationState({ repoDir: workDir }).state;
    assert.equal(afterState.active, null);
    assert.equal(afterState.history.length, 1);
    assert.equal(afterState.tombstones.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Tier 1 enforces maxMajor=0 guard, reservation conflict, abandonment tombstone, and CAS state integrity", async () => {
  const { root, workDir } = await createRepoFixture({ initialVersion: "0.2.0" });
  try {
    // 1. maxMajor=0 rejects 1.0.0 bump on dinkuskit/inventory
    await writeFile(
      join(workDir, "package.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "1.0.0" }, null, 2)}\n`,
    );
    await writeFile(
      join(workDir, "package-lock.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "1.0.0", packages: { "": { version: "1.0.0" } } }, null, 2)}\n`,
    );
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "ci: accidental 1.0.0"]);
    git(workDir, ["push", "origin", "main"]);

    await assert.rejects(
      () => reserveOnMerge({ repoDir: workDir, repository: "dinkuskit/inventory" }),
      /exceeds configured maxMajor=0/,
    );

    // 2. Reserve valid 0.3.0
    await writeFile(
      join(workDir, "package.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.3.0" }, null, 2)}\n`,
    );
    await writeFile(
      join(workDir, "package-lock.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.3.0", packages: { "": { version: "0.3.0" } } }, null, 2)}\n`,
    );
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "ci: version 0.3.0"]);
    git(workDir, ["push", "origin", "main"]);

    const res = await reserveOnMerge({ repoDir: workDir, repository: "dinkuskit/inventory" });
    assert.equal(res.status, "reserved");

    // 3. Overlapping reservation for 0.4.0 while 0.3.0 is active fails closed
    await writeFile(
      join(workDir, "package.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.4.0" }, null, 2)}\n`,
    );
    await writeFile(
      join(workDir, "package-lock.json"),
      `${JSON.stringify({ name: "@dinkuskit/inventory", version: "0.4.0", packages: { "": { version: "0.4.0" } } }, null, 2)}\n`,
    );
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "ci: overlapping 0.4.0"]);
    git(workDir, ["push", "origin", "main"]);

    await assert.rejects(
      () => reserveOnMerge({ repoDir: workDir, repository: "dinkuskit/inventory" }),
      /RESERVATION_CONFLICT/,
    );

    // 4. Reviewed abandonment clears active reservation and emits abandoned tombstone
    const abandoned = await abandonActiveReservation({
      repoDir: workDir,
      repository: "dinkuskit/inventory",
      reviewedPr: "https://github.com/dinkuskit/inventory/pull/999",
      reason: "superseded by 0.4.0",
    });
    assert.equal(abandoned.status, "abandoned");
    assert.equal(abandoned.reservation.status, RESERVATION_STATUS.ABANDONED);
    assert.equal(abandoned.tombstone.status, TOMBSTONE_STATUS.ABANDONED);
    assert.equal(abandoned.tombstone.slug, "dinkus-inventory-beta");
    assert.equal(abandoned.syncReservationPayload["dinkuskit/inventory"].status, "abandoned");

    // 5. After abandonment, 0.4.0 can now be reserved cleanly
    const res4 = await reserveOnMerge({ repoDir: workDir, repository: "dinkuskit/inventory" });
    assert.equal(res4.status, "reserved");
    assert.equal(res4.version, "0.4.0");

    // 6. CAS orphan branch increments revision monotonically without touching working tree
    const cas = updateReservationStateCas({
      repoDir: workDir,
      branch: DEFAULT_RESERVATION_BRANCH,
      mutate: (state) => ({
        changed: true,
        state,
        commitMessage: "test: revision bump",
      }),
    });
    assert.equal(cas.committed, true);
    assert.ok(cas.state.revision >= 4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

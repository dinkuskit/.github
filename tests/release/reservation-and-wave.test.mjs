import assert from "node:assert/strict";
import test from "node:test";

import {
  RESERVATION_STATUS,
  TOMBSTONE_STATUS,
  abandonReservation,
  checkBetaCutEligibility,
  createReservation,
  createTombstoneRecord,
  createWaveDeclaration,
  reconcileQueueState,
  recordReleaseFix,
  selectEligibleWaveCandidates,
  verifyPromotionEligibility,
} from "../../scripts/release/reservation-and-wave.mjs";

const SHA_S = "1".repeat(40);
const SHA_FIX = "2".repeat(40);
const SHA_OTHER = "3".repeat(40);
const DIGEST_1 = "a".repeat(64);
const DIGEST_2 = "b".repeat(64);

test("OpenAI R4 #2: accepting a release fix atomically invalidates beta.1 promotion eligibility", () => {
  const r1 = createReservation({
    repository: "dinkuskit/ship",
    version: "0.6.0",
    reservationSha: SHA_S,
  });
  assert.equal(r1.generation, 1);
  assert.equal(r1.activeCandidate.version, "0.6.0-beta.1");

  const beta1Receipt = {
    outcome: "pass",
    members: [
      {
        slug: "dinkus-ship-beta",
        version: "0.6.0-beta.1",
        sourceSha: SHA_S,
        bundleSha256: DIGEST_1,
        reservationId: r1.reservationId,
        generation: 1,
      },
    ],
  };

  // Before any fix lands, beta.1 is eligible to promote.
  const okBeforeFix = verifyPromotionEligibility({
    reservation: r1,
    candidateSlug: "dinkus-ship-beta",
    candidateVersion: "0.6.0-beta.1",
    candidateSha: SHA_S,
    candidateDigestSha256: DIGEST_1,
    waveReceipt: beta1Receipt,
  });
  assert.equal(okBeforeFix.ok, true);
  assert.equal(okBeforeFix.stableTag, "v0.6.0");

  // Fix lands on main -> generation bumps to 2, beta.1 is atomically invalidated!
  const r2 = recordReleaseFix(r1, {
    fixSha: SHA_FIX,
    nextBetaVersion: "0.6.0-beta.2",
    changelogAmended: true,
    reason: "direct Pitney Bowes fix",
  });
  assert.equal(r2.generation, 2);
  assert.equal(r2.activeCandidate.version, "0.6.0-beta.2");

  // Attempting to promote beta.1 with its old passing receipt MUST FAIL CLOSED!
  const blockedBeta1 = verifyPromotionEligibility({
    reservation: r2,
    candidateSlug: "dinkus-ship-beta",
    candidateVersion: "0.6.0-beta.1",
    candidateSha: SHA_S,
    candidateDigestSha256: DIGEST_1,
    waveReceipt: beta1Receipt,
  });
  assert.equal(blockedBeta1.ok, false);
  assert.equal(blockedBeta1.code, "CANDIDATE_INVALIDATED");

  // Promoting beta.2 with a stale generation=1 receipt also FAILS CLOSED!
  const staleGenReceipt = {
    outcome: "pass",
    members: [
      {
        slug: "dinkus-ship-beta",
        version: "0.6.0-beta.2",
        sourceSha: SHA_FIX,
        bundleSha256: DIGEST_2,
        reservationId: r2.reservationId,
        generation: 1,
      },
    ],
  };
  const blockedStaleGen = verifyPromotionEligibility({
    reservation: r2,
    candidateSlug: "dinkus-ship-beta",
    candidateVersion: "0.6.0-beta.2",
    candidateSha: SHA_FIX,
    candidateDigestSha256: DIGEST_2,
    waveReceipt: staleGenReceipt,
  });
  assert.equal(blockedStaleGen.ok, false);
  assert.equal(blockedStaleGen.code, "STALE_GENERATION");

  // Fresh generation=2 receipt for beta.2 succeeds.
  const beta2Receipt = {
    outcome: "pass",
    members: [
      {
        slug: "dinkus-ship-beta",
        version: "0.6.0-beta.2",
        sourceSha: SHA_FIX,
        bundleSha256: DIGEST_2,
        reservationId: r2.reservationId,
        generation: 2,
      },
    ],
  };
  const okBeta2 = verifyPromotionEligibility({
    reservation: r2,
    candidateSlug: "dinkus-ship-beta",
    candidateVersion: "0.6.0-beta.2",
    candidateSha: SHA_FIX,
    candidateDigestSha256: DIGEST_2,
    waveReceipt: beta2Receipt,
  });
  assert.equal(okBeta2.ok, true);
  assert.equal(okBeta2.targetSha, SHA_FIX);
});

test("D7 checkBetaCutEligibility uses commit eligibility + monotonic tags, never tree-equality", () => {
  const res = createReservation({
    repository: "dinkuskit/ship",
    version: "0.6.0",
    reservationSha: SHA_S,
  });

  // Clean in-flight fix + maintenance pin bump -> stays on main
  const trunk = checkBetaCutEligibility({
    reservation: res,
    nextBetaVersion: "0.6.0-beta.2",
    existingTags: ["v0.6.0-beta.1"],
    commitsSinceReservation: [
      { sha: SHA_FIX, kind: "in_flight_fix" },
      { sha: SHA_OTHER, kind: "maintenance_no_changeset" },
    ],
    unconsumedChangesets: [],
  });
  assert.equal(trunk.eligible, true);
  assert.equal(trunk.targetBranch, "main");
  assert.equal(trunk.requiresReleaseBranch, false);

  // Unconsumed changeset landed on main -> routes cleanly to release/0.6.0 rooted at S
  const branched = checkBetaCutEligibility({
    reservation: res,
    nextBetaVersion: "0.6.0-beta.2",
    existingTags: ["v0.6.0-beta.1"],
    commitsSinceReservation: [{ sha: SHA_FIX, kind: "in_flight_fix" }],
    unconsumedChangesets: [".changeset/new-feature.md"],
  });
  assert.equal(branched.eligible, true);
  assert.equal(branched.requiresReleaseBranch, true);
  assert.equal(branched.targetBranch, "release/0.6.0");
  assert.equal(branched.branchRootSha, SHA_S);

  // Existing tag -> fails closed
  const dup = checkBetaCutEligibility({
    reservation: res,
    nextBetaVersion: "0.6.0-beta.1",
    existingTags: ["v0.6.0-beta.1"],
  });
  assert.equal(dup.eligible, false);
});

test("OpenAI R4 #3: coordinated wave slots reject abandoned older-version betas and reconciliation never resurrects tombstones", () => {
  const oldRes = createReservation({
    repository: "dinkuskit/commerce",
    version: "0.11.0",
    reservationSha: SHA_S,
  });
  const { reservation: abandonedOld, tombstone: oldTombstone } = abandonReservation(oldRes, {
    reviewedPr: "https://github.com/dinkuskit/commerce/pull/999",
    reason: "superseded by 0.12.0 wave",
  });
  assert.equal(abandonedOld.status, RESERVATION_STATUS.ABANDONED);

  const newRes = createReservation({
    repository: "dinkuskit/commerce",
    version: "0.12.0",
    reservationSha: SHA_FIX,
  });

  const wave = createWaveDeclaration({
    waveId: "wave-2027-01-01-core",
    mode: "coordinated",
    slots: [
      {
        slug: "dinkus-commerce-beta",
        repository: "dinkuskit/commerce",
        targetVersion: "0.12.0",
        reservationId: newRes.reservationId,
        selectionRule: "highest_eligible_beta",
      },
    ],
  });

  const abandonedOldCandidate = {
    schema: 1,
    slug: "dinkus-commerce-beta",
    repository: "dinkuskit/commerce",
    version: "0.11.0-beta.4",
    targetVersion: "0.11.0",
    reservationId: oldRes.reservationId,
    generation: 1,
    sourceSha: SHA_S,
    bundleSha256: DIGEST_1,
    channelsVerified: { emdash: true, npm: true },
  };

  // Coordinated wave MUST NOT seal abandoned 0.11.0-beta.4 into the 0.12.0 slot!
  const beforeNewReady = selectEligibleWaveCandidates({
    declaration: wave,
    observedCandidates: [abandonedOldCandidate],
    activeReservations: { "dinkuskit/commerce": newRes },
    tombstones: [oldTombstone],
  });
  assert.equal(beforeNewReady.ready, false);
  assert.equal(beforeNewReady.missingSlots.length, 1);
  assert.equal(beforeNewReady.rejectedCandidates.length, 1);

  // Failed beta.1 tombstone blocks beta.1 while allowing active beta.2 once reservation advances
  const newResGen2 = recordReleaseFix(newRes, {
    fixSha: SHA_OTHER,
    nextBetaVersion: "0.12.0-beta.2",
    changelogAmended: true,
  });
  const failedBeta1 = {
    schema: 1,
    slug: "dinkus-commerce-beta",
    repository: "dinkuskit/commerce",
    version: "0.12.0-beta.1",
    targetVersion: "0.12.0",
    reservationId: newRes.reservationId,
    generation: 1,
    sourceSha: SHA_FIX,
    bundleSha256: DIGEST_1,
    channelsVerified: { emdash: true, npm: true },
  };
  const failedTombstone = createTombstoneRecord({
    repository: "dinkuskit/commerce",
    slug: "dinkus-commerce-beta",
    version: "0.12.0-beta.1",
    targetVersion: "0.12.0",
    reservationId: newRes.reservationId,
    generation: 1,
    status: TOMBSTONE_STATUS.FAILED,
    reason: "storefront journey failure",
  });
  const readyBeta2 = {
    schema: 1,
    slug: "dinkus-commerce-beta",
    repository: "dinkuskit/commerce",
    version: "0.12.0-beta.2",
    targetVersion: "0.12.0",
    reservationId: newRes.reservationId,
    generation: 2,
    sourceSha: SHA_OTHER,
    bundleSha256: DIGEST_2,
    channelsVerified: { emdash: true, npm: true },
  };

  const sealed = selectEligibleWaveCandidates({
    declaration: wave,
    observedCandidates: [abandonedOldCandidate, failedBeta1, readyBeta2],
    activeReservations: { "dinkuskit/commerce": newResGen2 },
    tombstones: [oldTombstone, failedTombstone],
  });
  assert.equal(sealed.ready, true);
  assert.equal(sealed.sealedSnapshot["dinkus-commerce-beta"].version, "0.12.0-beta.2");

  // Scheduled reconciliation sweep MUST NOT resurrect abandonedOldCandidate or failedBeta1,
  // and MUST re-enqueue genuinely missing readyBeta2.
  const reconciled = reconcileQueueState({
    observedChannelBetas: [abandonedOldCandidate, failedBeta1, readyBeta2],
    existingRecords: [],
    activeReservations: { "dinkuskit/commerce": newResGen2 },
    tombstones: [oldTombstone, failedTombstone],
    attestedProofs: [],
  });
  assert.deepEqual(
    reconciled.toEnqueue.map((c) => c.version),
    ["0.12.0-beta.2"],
  );
  assert.equal(reconciled.skipped.length, 2);
});

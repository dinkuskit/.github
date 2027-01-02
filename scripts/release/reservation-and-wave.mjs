import { compareSemver, computeSha256Hex, parseSemver } from "./manifest.mjs";

const FULL_SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const WAVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const WAVE_RECEIPT_SCHEMA = 1;
export const WAVE_RECEIPT_KIND = "dinkuskit-live-journeys-wave-receipt";

export function isValidWaveId(waveId) {
  return typeof waveId === "string" && WAVE_ID_RE.test(waveId) && !waveId.includes("..");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function computeWaveManifestDigest(waveReceiptOrPlan) {
  const manifest = {
    schema: WAVE_RECEIPT_SCHEMA,
    waveId: waveReceiptOrPlan?.waveId ?? "",
    mode: waveReceiptOrPlan?.mode ?? "",
    members: (waveReceiptOrPlan?.members ?? []).map((m) => ({
      slug: m.slug,
      repository: m.repository,
      version: m.version,
      targetVersion: m.targetVersion,
      reservationId: m.reservationId,
      generation: m.generation,
      sourceSha: m.sourceSha,
      bundleSha256: m.bundleSha256,
    })),
  };
  return computeSha256Hex(Buffer.from(canonicalJson(manifest), "utf8"));
}

export function computeWaveReceiptDigest(receipt) {
  const { receiptSha256: _ignored, ...rest } = receipt;
  return computeSha256Hex(Buffer.from(canonicalJson(rest), "utf8"));
}

/**
 * Verifies the cryptographic self-consistency and D11 invariants of a
 * `dinkuskit/live-journeys` `wave-receipt.json` document.
 */
export function verifyWaveReceiptIntegrity(
  waveReceipt,
  { expectedSuiteRepository = "dinkuskit/live-journeys", requireSuiteSha = true } = {},
) {
  const reasons = [];
  if (!waveReceipt || typeof waveReceipt !== "object") {
    return { ok: false, reasons: ["wave receipt is not an object"] };
  }
  if (waveReceipt.schema !== WAVE_RECEIPT_SCHEMA) {
    reasons.push(`unexpected wave receipt schema ${String(waveReceipt.schema)}`);
  }
  if (waveReceipt.kind !== WAVE_RECEIPT_KIND) {
    reasons.push(`unexpected wave receipt kind "${String(waveReceipt.kind)}"`);
  }
  if (!isValidWaveId(waveReceipt.waveId)) {
    reasons.push(`invalid waveId "${String(waveReceipt.waveId)}"`);
  }
  if (waveReceipt.outcome !== "pass") {
    reasons.push(`wave receipt outcome is "${String(waveReceipt.outcome)}", expected "pass"`);
  }
  if (!SHA256_RE.test(String(waveReceipt.manifestDigestSha256 || ""))) {
    reasons.push("missing or invalid manifestDigestSha256");
  } else {
    const computedManifest = computeWaveManifestDigest(waveReceipt);
    if (computedManifest !== waveReceipt.manifestDigestSha256) {
      reasons.push(
        `manifestDigestSha256 mismatch (computed ${computedManifest}, got ${waveReceipt.manifestDigestSha256})`,
      );
    }
  }
  if (!SHA256_RE.test(String(waveReceipt.receiptSha256 || ""))) {
    reasons.push("missing or invalid receiptSha256");
  } else {
    const computedReceipt = computeWaveReceiptDigest(waveReceipt);
    if (computedReceipt !== waveReceipt.receiptSha256) {
      reasons.push(
        `receiptSha256 mismatch (computed ${computedReceipt}, got ${waveReceipt.receiptSha256})`,
      );
    }
  }
  if (waveReceipt.suite?.repository !== expectedSuiteRepository) {
    reasons.push(
      `suite repository "${String(waveReceipt.suite?.repository)}" != "${expectedSuiteRepository}"`,
    );
  }
  if (requireSuiteSha && !FULL_SHA_RE.test(String(waveReceipt.suite?.revision || ""))) {
    reasons.push("suite revision must be a 40-hex commit SHA");
  }
  if (!Array.isArray(waveReceipt.members) || waveReceipt.members.length === 0) {
    reasons.push("wave receipt has no members");
  } else {
    for (const member of waveReceipt.members) {
      if (member.verifiedExactMatch !== true || member.inventoryAfter !== member.version) {
        reasons.push(`wave member "${String(member.slug)}" did not verify exact store inventory match`);
      }
    }
  }
  for (const pinned of waveReceipt.pinnedBaselines ?? []) {
    if (pinned.untouched !== true) {
      reasons.push(`pinned baseline "${String(pinned.slug)}" was mutated during wave execution`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export const RESERVATION_STATUS = Object.freeze({
  ACTIVE: "active",
  PROMOTED: "promoted",
  ABANDONED: "abandoned",
});

export const TOMBSTONE_STATUS = Object.freeze({
  ABANDONED: "abandoned",
  SUPERSEDED: "superseded",
  FAILED: "failed",
  PROMOTED: "promoted",
});

export const TERMINAL_TOMBSTONE_STATUSES = new Set(Object.values(TOMBSTONE_STATUS));

/**
 * D7 + OpenAI R4 #2: Creates a Tier 1 version reservation at commit `S` on `main`.
 * Merging the Changesets Version PR reserves X.Y.Z, sets generation = 1, and records
 * the initial active candidate (`X.Y.Z-beta.1`).
 */
export function createReservation({
  repository,
  version,
  reservationSha,
  firstBetaVersion,
  baseBranch = "main",
  now = new Date().toISOString(),
}) {
  if (!REPO_RE.test(String(repository || ""))) {
    throw new Error(`Invalid repository: ${String(repository)}`);
  }
  const parsedStable = parseSemver(version);
  if (!parsedStable || parsedStable.releaseMode !== "stable") {
    throw new Error(`Reservation version must be canonical stable X.Y.Z; got "${String(version)}"`);
  }
  if (!FULL_SHA_RE.test(String(reservationSha || ""))) {
    throw new Error(`Reservation commit SHA must be 40-hex; got "${String(reservationSha)}"`);
  }
  const betaVer = firstBetaVersion || `${version}-beta.1`;
  const parsedBeta = parseSemver(betaVer);
  if (!parsedBeta || parsedBeta.releaseMode !== "beta" || parsedBeta.baseVersion !== version) {
    throw new Error(`First beta version "${betaVer}" does not match reservation version "${version}"`);
  }

  return {
    schema: 1,
    reservationId: `${repository}@${version}#${reservationSha.slice(0, 12)}`,
    repository,
    version,
    reservationSha,
    baseBranch,
    status: RESERVATION_STATUS.ACTIVE,
    generation: 1,
    activeCandidate: {
      version: betaVer,
      sha: reservationSha,
      generation: 1,
    },
    invalidatedCandidates: [],
    fixes: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * D7 + OpenAI R4 #2: Atomically records an accepted in-flight release fix, incrementing
 * `generation` and invalidating all earlier candidate proofs (`beta.1` cannot be promoted
 * once a fix for `beta.2` has been accepted).
 */
export function recordReleaseFix(
  reservation,
  { fixSha, nextBetaVersion, changelogAmended = true, reason = "in-flight fix", now = new Date().toISOString() },
) {
  if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
    throw new Error(`Cannot record release fix on non-active reservation (${reservation?.status})`);
  }
  if (!FULL_SHA_RE.test(String(fixSha || ""))) {
    throw new Error(`Fix commit SHA must be 40-hex; got "${String(fixSha)}"`);
  }
  if (!changelogAmended) {
    throw new Error("In-flight release fixes must amend the reserved version changelog entry");
  }
  const parsedNext = parseSemver(nextBetaVersion);
  const parsedCurrent = parseSemver(reservation.activeCandidate.version);
  if (!parsedNext || parsedNext.releaseMode !== "beta" || parsedNext.baseVersion !== reservation.version) {
    throw new Error(`Next beta version "${String(nextBetaVersion)}" does not match reservation "${reservation.version}"`);
  }
  if (compareSemver(parsedNext, parsedCurrent) <= 0) {
    throw new Error(
      `Next beta version "${nextBetaVersion}" must be strictly greater than active candidate "${reservation.activeCandidate.version}"`,
    );
  }

  const nextGeneration = reservation.generation + 1;
  return {
    ...reservation,
    generation: nextGeneration,
    activeCandidate: {
      version: nextBetaVersion,
      sha: fixSha,
      generation: nextGeneration,
    },
    invalidatedCandidates: [
      ...reservation.invalidatedCandidates,
      {
        ...reservation.activeCandidate,
        invalidatedAt: now,
        invalidatedByGeneration: nextGeneration,
        reason: "superseded_by_fix",
      },
    ],
    fixes: [
      ...reservation.fixes,
      {
        fixSha,
        generation: nextGeneration,
        betaVersion: nextBetaVersion,
        reason,
        recordedAt: now,
      },
    ],
    updatedAt: now,
  };
}

/**
 * D7 + D8: Checks eligibility to cut `vX.Y.Z-beta.N` WITHOUT tree-equality checks against `main`.
 * - If every commit since `S` is an in-flight fix / maintenance commit and zero unconsumed
 *   `.changeset/*.md` files exist, tagging stays on `main`.
 * - Otherwise, fails closed on trunk and routes fixes onto an on-demand `release/X.Y.Z` branch rooted at `S`.
 */
export function checkBetaCutEligibility({
  reservation,
  nextBetaVersion,
  existingTags = [],
  commitsSinceReservation = [],
  unconsumedChangesets = [],
}) {
  const reasons = [];
  if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
    return { eligible: false, targetBranch: null, requiresReleaseBranch: false, reasons: ["reservation is not active"] };
  }
  const parsed = parseSemver(nextBetaVersion);
  if (!parsed || parsed.releaseMode !== "beta" || parsed.baseVersion !== reservation.version) {
    return {
      eligible: false,
      targetBranch: null,
      requiresReleaseBranch: false,
      reasons: [`invalid beta version "${String(nextBetaVersion)}" for reservation "${reservation.version}"`],
    };
  }
  const tagName = `v${nextBetaVersion}`;
  if (existingTags.includes(tagName)) {
    return {
      eligible: false,
      targetBranch: null,
      requiresReleaseBranch: false,
      reasons: [`tag ${tagName} already exists (tags are immutable)`],
    };
  }

  // Compute expected next monotonic beta number from existing tags for X.Y.Z.
  const existingBetas = existingTags
    .map((t) => (t.startsWith("v") ? parseSemver(t.slice(1)) : null))
    .filter((p) => p && p.releaseMode === "beta" && p.baseVersion === reservation.version)
    .map((p) => p.beta);
  const maxExisting = existingBetas.length > 0 ? Math.max(...existingBetas) : 0;
  if (parsed.beta !== maxExisting + 1) {
    reasons.push(`expected next monotonic beta ${reservation.version}-beta.${maxExisting + 1}, got ${nextBetaVersion}`);
    return { eligible: false, targetBranch: null, requiresReleaseBranch: false, reasons };
  }

  const nonFixCommits = commitsSinceReservation.filter(
    (c) => c.kind !== "in_flight_fix" && c.kind !== "maintenance_no_changeset",
  );
  if (unconsumedChangesets.length > 0 || nonFixCommits.length > 0) {
    const branchReasons = [];
    if (unconsumedChangesets.length > 0) {
      branchReasons.push(`unconsumed changesets present on main: ${unconsumedChangesets.join(", ")}`);
    }
    if (nonFixCommits.length > 0) {
      branchReasons.push(
        `unrelated commits landed on main after reservation: ${nonFixCommits.map((c) => c.sha).join(", ")}`,
      );
    }
    return {
      eligible: true,
      targetBranch: `release/${reservation.version}`,
      requiresReleaseBranch: true,
      branchRootSha: reservation.reservationSha,
      reasons: branchReasons,
    };
  }

  return {
    eligible: true,
    targetBranch: reservation.baseBranch,
    requiresReleaseBranch: false,
    reasons: [],
  };
}

/**
 * D7 + OpenAI R4 #2: Atomically rechecks reservation generation, active candidate,
 * and attested wave proof immediately before creating stable tag `vX.Y.Z`.
 */
export function verifyPromotionEligibility({
  reservation,
  candidateSlug,
  candidateVersion,
  candidateSha,
  candidateDigestSha256,
  waveReceipt,
  requireFullReceiptIntegrity = false,
  expectedSuiteRepository = "dinkuskit/live-journeys",
}) {
  const reasons = [];
  if (!reservation || typeof reservation !== "object") {
    return { ok: false, code: "MISSING_RESERVATION", reasons: ["reservation record is missing"] };
  }
  if (reservation.status !== RESERVATION_STATUS.ACTIVE) {
    return {
      ok: false,
      code: "RESERVATION_NOT_ACTIVE",
      reasons: [`reservation status is "${reservation.status}", expected "active"`],
    };
  }
  if (
    reservation.invalidatedCandidates.some(
      (c) => c.version === candidateVersion && c.sha === candidateSha,
    )
  ) {
    return {
      ok: false,
      code: "CANDIDATE_INVALIDATED",
      reasons: [`candidate ${candidateVersion}@${candidateSha} was invalidated by a subsequent release fix`],
    };
  }
  if (
    reservation.activeCandidate.version !== candidateVersion ||
    reservation.activeCandidate.sha !== candidateSha
  ) {
    return {
      ok: false,
      code: "CANDIDATE_MISMATCH",
      reasons: [
        `active candidate is ${reservation.activeCandidate.version}@${reservation.activeCandidate.sha}, not ${candidateVersion}@${candidateSha}`,
      ],
    };
  }
  if (!waveReceipt || typeof waveReceipt !== "object") {
    return { ok: false, code: "MISSING_WAVE_RECEIPT", reasons: ["attested wave receipt is missing"] };
  }
  if (waveReceipt.outcome !== "pass") {
    return {
      ok: false,
      code: "RECEIPT_OUTCOME_NOT_PASS",
      reasons: [`wave receipt outcome is "${String(waveReceipt.outcome)}", expected "pass"`],
    };
  }
  if (requireFullReceiptIntegrity) {
    const integrity = verifyWaveReceiptIntegrity(waveReceipt, {
      expectedSuiteRepository,
      requireSuiteSha: true,
    });
    if (!integrity.ok) {
      return {
        ok: false,
        code: "INVALID_WAVE_RECEIPT",
        reasons: integrity.reasons,
      };
    }
  }
  const member = Array.isArray(waveReceipt.members)
    ? waveReceipt.members.find((m) => m.slug === candidateSlug)
    : null;
  if (!member) {
    return {
      ok: false,
      code: "CANDIDATE_NOT_IN_WAVE_RECEIPT",
      reasons: [`wave receipt does not include plugin "${candidateSlug}"`],
    };
  }
  if (member.reservationId !== reservation.reservationId) {
    reasons.push(
      `wave receipt reservationId "${String(member.reservationId)}" != "${reservation.reservationId}"`,
    );
  }
  if (member.generation !== reservation.generation) {
    return {
      ok: false,
      code: "STALE_GENERATION",
      reasons: [
        `wave receipt generation (${String(member.generation)}) != active reservation generation (${reservation.generation})`,
      ],
    };
  }
  if (member.version !== candidateVersion || member.sourceSha !== candidateSha) {
    reasons.push(
      `wave receipt member ${member.version}@${member.sourceSha} != ${candidateVersion}@${candidateSha}`,
    );
  }
  if (candidateDigestSha256 && member.bundleSha256 !== candidateDigestSha256) {
    reasons.push(
      `wave receipt bundleSha256 ${String(member.bundleSha256)} != ${candidateDigestSha256}`,
    );
  }
  if (reasons.length > 0) {
    return { ok: false, code: "RECEIPT_MISMATCH", reasons };
  }
  return {
    ok: true,
    code: "ELIGIBLE",
    stableTag: `v${reservation.version}`,
    targetSha: candidateSha,
    generation: reservation.generation,
    reasons: [],
  };
}

export function promoteReservation(
  reservation,
  { waveId, waveRunId = null, candidateSlug, stableTag, promotedSha, now = new Date().toISOString() },
) {
  if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
    throw new Error(`Cannot promote reservation in state "${reservation?.status}"`);
  }
  const expectedTag = `v${reservation.version}`;
  if (stableTag !== expectedTag) {
    throw new Error(`Stable tag "${String(stableTag)}" does not match reservation "${expectedTag}"`);
  }
  if (!FULL_SHA_RE.test(String(promotedSha || "")) || promotedSha !== reservation.activeCandidate.sha) {
    throw new Error(
      `Promoted SHA "${String(promotedSha)}" does not match active candidate SHA "${reservation.activeCandidate.sha}"`,
    );
  }
  if (!isValidWaveId(waveId)) {
    throw new Error(`Promoting a reservation requires a valid waveId; got "${String(waveId)}"`);
  }
  const promoted = {
    ...reservation,
    status: RESERVATION_STATUS.PROMOTED,
    promotedTag: stableTag,
    promotedSha,
    promotedByWaveId: waveId,
    promotedByWaveRunId: waveRunId ? String(waveRunId) : null,
    promotedAt: now,
    updatedAt: now,
  };
  const tombstone = createTombstoneRecord({
    repository: reservation.repository,
    slug: candidateSlug || null,
    version: reservation.activeCandidate.version,
    targetVersion: reservation.version,
    reservationId: reservation.reservationId,
    generation: reservation.generation,
    status: TOMBSTONE_STATUS.PROMOTED,
    reason: `promoted to ${stableTag} via wave ${waveId}`,
    waveRunId: waveRunId ? String(waveRunId) : null,
    now,
  });
  return { reservation: promoted, tombstone };
}

/**
 * Formats a reservation into the exact `sync-reservation` payload map expected by
 * `dinkuskit/live-journeys` `wave-worker.yml`.
 */
export function buildWaveSyncReservationPayload(reservation) {
  if (!reservation || !REPO_RE.test(String(reservation.repository || ""))) {
    throw new Error("Invalid reservation for wave sync payload");
  }
  return {
    [reservation.repository]: {
      schema: 1,
      reservationId: reservation.reservationId,
      repository: reservation.repository,
      version: reservation.version,
      reservationSha: reservation.reservationSha,
      status: reservation.status,
      generation: reservation.generation,
      updatedAt: reservation.updatedAt,
    },
  };
}

/**
 * Builds and validates the exact `enqueue` candidate record expected by
 * `dinkuskit/live-journeys` `wave-worker.yml`, refusing enrollment unless both
 * EmDash and npm channels are verified and the beta matches the active generation.
 */
export function buildWaveEnqueueCandidatePayload({
  reservation,
  slug,
  version,
  sourceSha,
  bundleSha256,
  emdashVerified = false,
  npmVerified = false,
}) {
  if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
    throw new Error(`Cannot enqueue wave candidate for non-active reservation (${String(reservation?.status)})`);
  }
  if (reservation.activeCandidate?.version !== version || reservation.activeCandidate?.sha !== sourceSha) {
    throw new Error(
      `Refusing stale beta enrollment: active candidate is ${reservation.activeCandidate?.version}@${reservation.activeCandidate?.sha}, got ${String(version)}@${String(sourceSha)}`,
    );
  }
  const record = {
    schema: 1,
    slug,
    repository: reservation.repository,
    version,
    targetVersion: reservation.version,
    reservationId: reservation.reservationId,
    generation: reservation.generation,
    sourceSha,
    bundleSha256,
    channelsVerified: {
      emdash: emdashVerified === true,
      npm: npmVerified === true,
    },
  };
  const valid = validateCandidateRecord(record);
  if (!valid.ok) {
    throw new Error(`Invalid wave candidate record: ${valid.errors.join("; ")}`);
  }
  return record;
}

export function abandonReservation(reservation, { reviewedPr, reason, now = new Date().toISOString() }) {
  if (!reviewedPr || typeof reviewedPr !== "string") {
    throw new Error("Abandoning a reservation requires a reviewed PR reference");
  }
  if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
    throw new Error(`Cannot abandon reservation in state "${reservation?.status}"`);
  }
  return {
    reservation: {
      ...reservation,
      status: RESERVATION_STATUS.ABANDONED,
      abandonedByPr: reviewedPr,
      abandonedReason: reason || "reviewed abandonment",
      updatedAt: now,
    },
    tombstone: createTombstoneRecord({
      repository: reservation.repository,
      slug: null,
      version: reservation.activeCandidate.version,
      targetVersion: reservation.version,
      reservationId: reservation.reservationId,
      generation: reservation.generation,
      status: TOMBSTONE_STATUS.ABANDONED,
      reason: reason || `abandoned via ${reviewedPr}`,
      reviewedPr,
      now,
    }),
  };
}

/**
 * D10 + OpenAI R4 #3: Coordinated wave declaration binding every slot explicitly to
 * `(slug, repository, targetVersion, reservationId)` with an explicit eligible-beta selection rule.
 */
export function createWaveDeclaration({ waveId, mode = "coordinated", slots, quietWindowSeconds = 0 }) {
  if (!waveId || typeof waveId !== "string") throw new Error("waveId is required");
  if (mode !== "coordinated" && mode !== "independent") {
    throw new Error(`Invalid wave mode "${String(mode)}"`);
  }
  if (!Array.isArray(slots) || slots.length === 0) {
    throw new Error("Wave declaration requires at least one slot");
  }
  const seenSlugs = new Set();
  const normalizedSlots = slots.map((slot, index) => {
    if (!SLUG_RE.test(String(slot?.slug || ""))) {
      throw new Error(`slots[${index}].slug is invalid: ${String(slot?.slug)}`);
    }
    if (seenSlugs.has(slot.slug)) {
      throw new Error(`Duplicate wave slot for slug "${slot.slug}"`);
    }
    seenSlugs.add(slot.slug);
    if (!REPO_RE.test(String(slot?.repository || ""))) {
      throw new Error(`slots[${index}].repository is invalid: ${String(slot?.repository)}`);
    }
    const parsedTarget = parseSemver(slot?.targetVersion);
    if (!parsedTarget || parsedTarget.releaseMode !== "stable") {
      throw new Error(`slots[${index}].targetVersion must be stable X.Y.Z: ${String(slot?.targetVersion)}`);
    }
    if (!slot?.reservationId || typeof slot.reservationId !== "string") {
      throw new Error(`slots[${index}].reservationId is required for coordinated wave binding`);
    }
    const selectionRule = slot.selectionRule || "highest_eligible_beta";
    if (selectionRule !== "highest_eligible_beta" && selectionRule !== "exact_beta") {
      throw new Error(`slots[${index}].selectionRule "${selectionRule}" is unsupported`);
    }
    if (selectionRule === "exact_beta") {
      const exact = parseSemver(slot.exactBetaVersion);
      if (!exact || exact.releaseMode !== "beta" || exact.baseVersion !== slot.targetVersion) {
        throw new Error(`slots[${index}].exactBetaVersion is invalid for targetVersion ${slot.targetVersion}`);
      }
    }
    return {
      slug: slot.slug,
      repository: slot.repository,
      targetVersion: slot.targetVersion,
      reservationId: slot.reservationId,
      selectionRule,
      ...(slot.exactBetaVersion ? { exactBetaVersion: slot.exactBetaVersion } : {}),
    };
  });

  return {
    schema: 1,
    waveId,
    mode,
    quietWindowSeconds,
    slots: normalizedSlots,
  };
}

export function validateCandidateRecord(record) {
  const errors = [];
  if (!record || typeof record !== "object") return { ok: false, errors: ["candidate is not an object"] };
  if (record.schema !== 1) errors.push("schema must be 1");
  if (!SLUG_RE.test(String(record.slug || ""))) errors.push("invalid slug");
  if (!REPO_RE.test(String(record.repository || ""))) errors.push("invalid repository");
  const parsed = parseSemver(record.version);
  if (!parsed || parsed.releaseMode !== "beta") errors.push("version must be canonical X.Y.Z-beta.N");
  if (parsed && record.targetVersion !== parsed.baseVersion) {
    errors.push("targetVersion must match base X.Y.Z of version");
  }
  if (!record.reservationId || typeof record.reservationId !== "string") errors.push("missing reservationId");
  if (!Number.isInteger(record.generation) || record.generation < 1) errors.push("generation must be integer >= 1");
  if (!FULL_SHA_RE.test(String(record.sourceSha || ""))) errors.push("invalid sourceSha");
  if (!SHA256_RE.test(String(record.bundleSha256 || ""))) errors.push("invalid bundleSha256");
  if (record.channelsVerified?.emdash !== true || record.channelsVerified?.npm !== true) {
    errors.push("both emdash and npm channels must be verified before wave enrollment");
  }
  return { ok: errors.length === 0, errors };
}

export function createTombstoneRecord({
  repository,
  slug,
  version,
  targetVersion,
  reservationId,
  generation,
  status,
  reason,
  reviewedPr = null,
  waveRunId = null,
  now = new Date().toISOString(),
}) {
  if (!TERMINAL_TOMBSTONE_STATUSES.has(status)) {
    throw new Error(`Invalid tombstone status "${String(status)}"`);
  }
  if (!reservationId || typeof reservationId !== "string") {
    throw new Error("Tombstone requires reservationId");
  }
  return {
    schema: 1,
    kind: "tombstone",
    repository,
    slug: slug || null,
    version: version || null,
    targetVersion,
    reservationId,
    generation: generation ?? null,
    status,
    reason: reason || status,
    reviewedPr,
    waveRunId,
    recordedAt: now,
  };
}

function isTombstoned(candidate, tombstones) {
  for (const t of tombstones) {
    if (!TERMINAL_TOMBSTONE_STATUSES.has(t.status)) continue;
    // Reservation-level abandonment blocks every candidate of that reservation.
    if (t.status === TOMBSTONE_STATUS.ABANDONED && t.reservationId === candidate.reservationId) {
      return { blocked: true, tombstone: t };
    }
    // Version-level failure / supersession / promotion blocks that exact candidate version.
    if (
      t.reservationId === candidate.reservationId &&
      t.version === candidate.version &&
      (!t.slug || t.slug === candidate.slug)
    ) {
      return { blocked: true, tombstone: t };
    }
  }
  return { blocked: false, tombstone: null };
}

/**
 * D10 + OpenAI R4 #3: Selects and seals eligible candidates for a coordinated wave declaration.
 * Guarantees an abandoned or older-version beta (e.g. `0.11.0-beta.4`) can never satisfy
 * a newer reservation slot (`0.12.0`).
 */
export function selectEligibleWaveCandidates({
  declaration,
  observedCandidates = [],
  activeReservations = {},
  tombstones = [],
}) {
  const sealedSnapshot = {};
  const missingSlots = [];
  const rejectedCandidates = [];

  for (const slot of declaration.slots) {
    const reservation = activeReservations[slot.repository];
    if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
      missingSlots.push({ slot, reason: "no active reservation" });
      continue;
    }
    if (reservation.reservationId !== slot.reservationId || reservation.version !== slot.targetVersion) {
      missingSlots.push({
        slot,
        reason: `active reservation (${reservation.reservationId}) does not match declared slot (${slot.reservationId})`,
      });
      continue;
    }

    const matching = [];
    for (const candidate of observedCandidates) {
      if (candidate.slug !== slot.slug) continue;
      const valid = validateCandidateRecord(candidate);
      if (!valid.ok) {
        rejectedCandidates.push({ candidate, reason: `invalid record: ${valid.errors.join(", ")}` });
        continue;
      }
      if (candidate.reservationId !== slot.reservationId || candidate.targetVersion !== slot.targetVersion) {
        rejectedCandidates.push({
          candidate,
          reason: `reservation/targetVersion mismatch (${candidate.reservationId} != ${slot.reservationId})`,
        });
        continue;
      }
      if (candidate.generation !== reservation.generation) {
        rejectedCandidates.push({
          candidate,
          reason: `stale generation (${candidate.generation} != ${reservation.generation})`,
        });
        continue;
      }
      const tomb = isTombstoned(candidate, tombstones);
      if (tomb.blocked) {
        rejectedCandidates.push({
          candidate,
          reason: `blocked by ${tomb.tombstone.status} tombstone`,
        });
        continue;
      }
      if (slot.selectionRule === "exact_beta" && candidate.version !== slot.exactBetaVersion) {
        rejectedCandidates.push({
          candidate,
          reason: `exact_beta rule requires ${slot.exactBetaVersion}`,
        });
        continue;
      }
      matching.push(candidate);
    }

    if (matching.length === 0) {
      missingSlots.push({ slot, reason: "no eligible verified candidate" });
      continue;
    }

    matching.sort((a, b) => compareSemver(b.version, a.version));
    sealedSnapshot[slot.slug] = matching[0];
  }

  return {
    ready: missingSlots.length === 0,
    sealedSnapshot,
    missingSlots,
    rejectedCandidates,
  };
}

/**
 * D10 + OpenAI R4 #3: Scheduled sweep reconciliation that rebuilds missing pending
 * candidate records from verified channel state while refusing to resurrect abandoned,
 * superseded, failed, already-attested, or stale-reservation candidates.
 */
export function reconcileQueueState({
  observedChannelBetas = [],
  existingRecords = [],
  activeReservations = {},
  tombstones = [],
  attestedProofs = [],
}) {
  const existingKeys = new Set(existingRecords.map((r) => `${r.slug}@${r.version}:${r.reservationId}`));
  const attestedKeys = new Set(
    attestedProofs.flatMap((proof) =>
      (proof.members || []).map((m) => `${m.slug}@${m.version}:${m.reservationId}`),
    ),
  );

  const toEnqueue = [];
  const skipped = [];

  for (const beta of observedChannelBetas) {
    const key = `${beta.slug}@${beta.version}:${beta.reservationId}`;
    const valid = validateCandidateRecord(beta);
    if (!valid.ok) {
      skipped.push({ candidate: beta, reason: `invalid: ${valid.errors.join(", ")}` });
      continue;
    }
    if (existingKeys.has(key)) {
      skipped.push({ candidate: beta, reason: "already_queued" });
      continue;
    }
    if (attestedKeys.has(key)) {
      skipped.push({ candidate: beta, reason: "already_attested" });
      continue;
    }
    const tomb = isTombstoned(beta, tombstones);
    if (tomb.blocked) {
      skipped.push({ candidate: beta, reason: `tombstoned:${tomb.tombstone.status}` });
      continue;
    }
    const reservation = activeReservations[beta.repository];
    if (!reservation || reservation.status !== RESERVATION_STATUS.ACTIVE) {
      skipped.push({ candidate: beta, reason: "no_active_reservation" });
      continue;
    }
    if (reservation.reservationId !== beta.reservationId) {
      skipped.push({ candidate: beta, reason: "reservation_mismatch" });
      continue;
    }
    if (reservation.generation !== beta.generation) {
      skipped.push({ candidate: beta, reason: "stale_generation" });
      continue;
    }
    toEnqueue.push(beta);
  }

  return { toEnqueue, skipped };
}

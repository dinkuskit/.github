#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadReleaseGraph } from "./check-release-drift.mjs";
import { appendGithubOutputs, compareSemver, parseJsonc, parseSemver } from "./manifest.mjs";
import {
  RESERVATION_STATUS,
  abandonReservation,
  buildWaveEnqueueCandidatePayload,
  buildWaveSyncReservationPayload,
  checkBetaCutEligibility,
  createReservation,
  isValidWaveId,
  promoteReservation,
  recordReleaseFix,
  verifyPromotionEligibility,
} from "./reservation-and-wave.mjs";
import { fetchReleaseRecord, resolvePdsEndpoint } from "./verify-registry-release.mjs";

const TOOLKIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FULL_SHA_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export const RESERVATION_STATE_SCHEMA = 1;
export const DEFAULT_RESERVATION_BRANCH = "release-reservation-state";
export const DEFAULT_RESERVATION_PATH = "state/reservation.json";

export class CasContentionError extends Error {
  constructor(message, { attempts, lastError } = {}) {
    super(message);
    this.name = "CasContentionError";
    this.attempts = attempts;
    this.lastError = lastError;
  }
}

function sleepSync(ms) {
  if (ms <= 0) return;
  const buf = new SharedArrayBuffer(4);
  const view = new Int32Array(buf);
  Atomics.wait(view, 0, 0, Math.floor(ms));
}

function git(repoDir, args, { input, allowFailure = false } = {}) {
  try {
    const stdout = execFileSync("git", args, {
      cwd: repoDir,
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    if (allowFailure) {
      return {
        ok: false,
        stdout: String(err?.stdout ?? ""),
        stderr: String(err?.stderr ?? err?.message ?? ""),
        status: err?.status ?? 1,
      };
    }
    const detail = String(err?.stderr || err?.stdout || err?.message || "git command failed").trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

export function createEmptyReservationState(now = new Date().toISOString()) {
  return {
    schema: RESERVATION_STATE_SCHEMA,
    revision: 0,
    updatedAt: now,
    active: null,
    history: [],
    tombstones: [],
  };
}

export function normalizeReservationState(raw, now = new Date().toISOString()) {
  if (!raw) return createEmptyReservationState(now);
  if (typeof raw !== "object" || raw.schema !== RESERVATION_STATE_SCHEMA) {
    throw new Error(`Unsupported reservation state schema: ${String(raw?.schema)}`);
  }
  return {
    schema: RESERVATION_STATE_SCHEMA,
    revision: Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    active: raw.active ? structuredClone(raw.active) : null,
    history: Array.isArray(raw.history) ? structuredClone(raw.history) : [],
    tombstones: Array.isArray(raw.tombstones) ? structuredClone(raw.tombstones) : [],
  };
}

function buildOrphanTree(repoDir, files) {
  const rootEntries = new Map();
  const dirMap = new Map();

  for (const [relPath, content] of Object.entries(files)) {
    const clean = relPath.replace(/^\/+/, "");
    const parts = clean.split("/");
    if (parts.some((p) => !p || p === "." || p === "..")) {
      throw new Error(`Unsafe orphan branch path: "${relPath}"`);
    }
    const blobSha = git(repoDir, ["hash-object", "-w", "--stdin"], { input: content }).stdout.trim();
    if (parts.length === 1) {
      rootEntries.set(parts[0], { mode: "100644", type: "blob", sha: blobSha });
    } else if (parts.length === 2) {
      const [dir, name] = parts;
      if (!dirMap.has(dir)) dirMap.set(dir, new Map());
      dirMap.get(dir).set(name, { mode: "100644", type: "blob", sha: blobSha });
    } else {
      throw new Error(`Orphan branch paths deeper than 2 levels are unsupported: "${relPath}"`);
    }
  }

  for (const [dir, entries] of dirMap.entries()) {
    const lines = [...entries.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, e]) => `${e.mode} ${e.type} ${e.sha}\t${name}`);
    const treeSha = git(repoDir, ["mktree"], { input: `${lines.join("\n")}\n` }).stdout.trim();
    rootEntries.set(dir, { mode: "040000", type: "tree", sha: treeSha });
  }

  const rootLines = [...rootEntries.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, e]) => `${e.mode} ${e.type} ${e.sha}\t${name}`);
  return git(repoDir, ["mktree"], { input: `${rootLines.join("\n")}\n` }).stdout.trim();
}

export function readReservationState({
  repoDir,
  remote = "origin",
  branch = DEFAULT_RESERVATION_BRANCH,
  statePath = DEFAULT_RESERVATION_PATH,
  now = new Date().toISOString(),
}) {
  const remoteRef = `refs/remotes/${remote}/${branch}`;
  const fetched = git(repoDir, ["fetch", "--no-tags", remote, `+refs/heads/${branch}:${remoteRef}`], {
    allowFailure: true,
  });
  if (!fetched.ok) {
    // Tolerate branch not yet initialized on remote; fail closed on transport/auth errors.
    if (/couldn't find remote ref|does not exist/i.test(fetched.stderr)) {
      return { exists: false, parentCommit: null, state: createEmptyReservationState(now) };
    }
    throw new Error(`Failed fetching reservation state branch "${branch}": ${fetched.stderr.trim()}`);
  }
  const parentCommit = git(repoDir, ["rev-parse", "--verify", remoteRef]).stdout.trim();
  const blob = git(repoDir, ["show", `${parentCommit}:${statePath}`], { allowFailure: true });
  if (!blob.ok) {
    return { exists: true, parentCommit, state: createEmptyReservationState(now) };
  }
  return {
    exists: true,
    parentCommit,
    state: normalizeReservationState(JSON.parse(blob.stdout), now),
  };
}

/**
 * Updates `state/reservation.json` on the orphan reservation branch using non-force
 * compare-and-swap push with bounded jittered exponential backoff.
 */
export function updateReservationStateCas({
  repoDir,
  remote = "origin",
  branch = DEFAULT_RESERVATION_BRANCH,
  statePath = DEFAULT_RESERVATION_PATH,
  maxAttempts = 6,
  baseDelayMs = 150,
  mutate,
  now = new Date().toISOString(),
}) {
  if (typeof mutate !== "function") {
    throw new Error("updateReservationStateCas requires a mutate function");
  }
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const current = readReservationState({ repoDir, remote, branch, statePath, now });
    const mutation = mutate(structuredClone(current.state), attempt);
    if (!mutation?.changed) {
      return {
        committed: false,
        attempts: attempt,
        commitSha: current.parentCommit,
        state: mutation?.state ?? current.state,
        result: mutation?.result ?? null,
      };
    }
    const nextState = normalizeReservationState(mutation.state, now);
    nextState.revision = current.state.revision + 1;
    nextState.updatedAt = now;

    const treeSha = buildOrphanTree(repoDir, {
      [statePath]: `${JSON.stringify(nextState, null, 2)}\n`,
    });
    const commitArgs = ["commit-tree", treeSha, "-m", mutation.commitMessage || "release-reservation: update"];
    if (current.parentCommit) {
      commitArgs.push("-p", current.parentCommit);
    }
    const commitSha = git(repoDir, commitArgs).stdout.trim();
    const pushed = git(repoDir, ["push", remote, `${commitSha}:refs/heads/${branch}`], {
      allowFailure: true,
    });
    if (pushed.ok) {
      return {
        committed: true,
        attempts: attempt,
        commitSha,
        state: nextState,
        result: mutation.result ?? null,
      };
    }
    lastError = pushed.stderr.trim() || "non-fast-forward CAS rejection";
    if (!/non-fast-forward|fetch first|rejected|cannot lock ref|already exists/i.test(lastError)) {
      throw new Error(`Reservation state push failed: ${lastError}`);
    }
    if (attempt < maxAttempts) {
      const jitter = randomBytes(2).readUInt16BE(0) % Math.max(1, baseDelayMs);
      sleepSync(baseDelayMs * 2 ** (attempt - 1) + jitter);
    }
  }
  throw new CasContentionError(
    `Reservation state CAS push exhausted ${maxAttempts} attempts on branch "${branch}": ${String(lastError)}`,
    { attempts: maxAttempts, lastError },
  );
}

function readJsonAtRef(repoDir, ref, relPath, { optional = false, jsonc = false } = {}) {
  const cleanRel = relPath.replace(/^\.\//, "");
  const shown = git(repoDir, ["show", `${ref}:${cleanRel}`], { allowFailure: true });
  if (!shown.ok) {
    if (optional) return null;
    throw new Error(`Missing "${cleanRel}" at ref ${ref}`);
  }
  return jsonc ? parseJsonc(shown.stdout) : JSON.parse(shown.stdout);
}

function relJoin(dir, file) {
  if (!dir || dir === ".") return file;
  return `${dir.replace(/\/+$/, "")}/${file}`;
}

export function enforceMaxMajor(version, maxMajor) {
  if (maxMajor === undefined || maxMajor === null || maxMajor === "") return;
  const limit = Number(maxMajor);
  if (!Number.isInteger(limit) || limit < 0) {
    throw new Error(`Invalid maxMajor value: ${String(maxMajor)}`);
  }
  const parsed = parseSemver(version);
  if (!parsed) throw new Error(`Invalid SemVer "${String(version)}"`);
  if (parsed.major > limit) {
    throw new Error(
      `Version "${version}" exceeds configured maxMajor=${limit}. Removing or raising maxMajor requires an explicit reviewed release-graph decision.`,
    );
  }
}

export function verifyVersionSyncAtRef(
  repoDir,
  ref,
  { packageDir = ".", pluginDir = packageDir, expectedVersion = null, maxMajor = null } = {},
) {
  const pkg = readJsonAtRef(repoDir, ref, relJoin(packageDir, "package.json"));
  const parsed = parseSemver(pkg.version);
  if (!parsed || parsed.releaseMode !== "stable") {
    throw new Error(`package.json version at ${ref} must be canonical stable X.Y.Z; got "${String(pkg.version)}"`);
  }
  if (expectedVersion && pkg.version !== expectedVersion) {
    throw new Error(`package.json version at ${ref} is "${pkg.version}", expected "${expectedVersion}"`);
  }
  enforceMaxMajor(pkg.version, maxMajor);

  const lock = readJsonAtRef(repoDir, ref, relJoin(packageDir, "package-lock.json"), { optional: true });
  if (lock) {
    const lockVersion = lock.packages?.[""]?.version ?? lock.version;
    if (lockVersion && lockVersion !== pkg.version) {
      throw new Error(`package-lock.json version (${lockVersion}) != package.json (${pkg.version}) at ${ref}`);
    }
  }

  const pluginJsonc = readJsonAtRef(repoDir, ref, relJoin(pluginDir, "emdash-plugin.jsonc"), {
    optional: true,
    jsonc: true,
  });
  if (pluginJsonc && typeof pluginJsonc.version === "string" && pluginJsonc.version !== pkg.version) {
    throw new Error(
      `emdash-plugin.jsonc version (${pluginJsonc.version}) != package.json (${pkg.version}) at ${ref}`,
    );
  }

  return {
    version: pkg.version,
    packageName: pkg.name,
    pkg,
  };
}

export function detectVersionBump({ repoDir, ref = "HEAD", packageDir = "." }) {
  const headSha = git(repoDir, ["rev-parse", "--verify", `${ref}^{commit}`]).stdout.trim();
  const currentPkg = readJsonAtRef(repoDir, headSha, relJoin(packageDir, "package.json"));
  const parentCheck = git(repoDir, ["rev-parse", "--verify", `${headSha}~1^{commit}`], { allowFailure: true });
  let previousVersion = null;
  if (parentCheck.ok) {
    const prevPkg = readJsonAtRef(repoDir, parentCheck.stdout.trim(), relJoin(packageDir, "package.json"), {
      optional: true,
    });
    previousVersion = prevPkg?.version ?? null;
  }
  const bumped = Boolean(currentPkg.version && currentPkg.version !== previousVersion);
  return {
    headSha,
    version: currentPkg.version,
    previousVersion,
    versionBumped: bumped,
  };
}

export function listAllVersionTags(repoDir, remote = "origin") {
  git(repoDir, ["fetch", "--tags", "--quiet", remote], { allowFailure: true });
  const localTags = git(repoDir, ["tag", "-l", "v*"]).stdout.split("\n").map((s) => s.trim()).filter(Boolean);
  return [...new Set(localTags)];
}

export function listUnconsumedChangesets(repoDir, ref = "HEAD") {
  const listed = git(repoDir, ["ls-tree", "-r", "--name-only", ref, ".changeset"], { allowFailure: true });
  if (!listed.ok) return [];
  return listed.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((f) => f.endsWith(".md") && f !== ".changeset/README.md");
}

export function changelogHasVersionSection(repoDir, ref, version, packageDir = ".") {
  const shown = git(repoDir, ["show", `${ref}:${relJoin(packageDir, "CHANGELOG.md")}`], { allowFailure: true });
  if (!shown.ok) return false;
  const escaped = version.replace(/\./g, "\\.");
  return new RegExp(`^##\\s+${escaped}(?:\\s|$)`, "m").test(shown.stdout);
}

export function inspectCommitsSince(repoDir, baseSha, headSha, packageDir = ".") {
  if (baseSha === headSha) return [];
  const revList = git(repoDir, ["rev-list", "--reverse", `${baseSha}..${headSha}`]).stdout
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const pkgPath = relJoin(packageDir, "package.json");
  return revList.map((sha) => {
    const files = git(repoDir, ["diff-tree", "--no-commit-id", "--name-only", "-r", sha]).stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const touchesChangeset = files.some((f) => f.startsWith(".changeset/") && f.endsWith(".md") && f !== ".changeset/README.md");
    let bumpsVersion = false;
    if (files.includes(pkgPath)) {
      const parentSha = git(repoDir, ["rev-parse", "--verify", `${sha}~1^{commit}`], { allowFailure: true });
      if (parentSha.ok) {
        const cur = readJsonAtRef(repoDir, sha, pkgPath, { optional: true });
        const prev = readJsonAtRef(repoDir, parentSha.stdout.trim(), pkgPath, { optional: true });
        if (cur?.version && prev?.version && cur.version !== prev.version) {
          bumpsVersion = true;
        }
      }
    }
    return {
      sha,
      files,
      kind: touchesChangeset || bumpsVersion ? "unrelated_change" : "in_flight_fix",
    };
  });
}

function nextMonotonicBeta(version, existingTags) {
  const betas = existingTags
    .map((t) => (t.startsWith("v") ? parseSemver(t.slice(1)) : null))
    .filter((p) => p && p.releaseMode === "beta" && p.baseVersion === version)
    .map((p) => p.beta);
  const maxBeta = betas.length > 0 ? Math.max(...betas) : 0;
  return `${version}-beta.${maxBeta + 1}`;
}

function createAndPushTag({ repoDir, remote = "origin", tagName, targetSha, message }) {
  const existsLocal = git(repoDir, ["rev-parse", "--verify", `refs/tags/${tagName}`], { allowFailure: true });
  if (existsLocal.ok) {
    throw new Error(`Refusing to overwrite existing immutable tag ${tagName}`);
  }
  git(repoDir, ["tag", "-a", tagName, targetSha, "-m", message]);
  try {
    git(repoDir, ["push", remote, `refs/tags/${tagName}`]);
  } catch (err) {
    git(repoDir, ["tag", "-d", tagName], { allowFailure: true });
    throw err;
  }
}

/**
 * D7 Trunk-First Reservation on Version PR merge (`push: branches: [main]`).
 */
export async function reserveOnMerge({
  repoDir,
  repository,
  remote = "origin",
  ref = "HEAD",
  baseBranch = "main",
  stateBranch = DEFAULT_RESERVATION_BRANCH,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  now = new Date().toISOString(),
}) {
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig || repoConfig.tier !== "tier1") {
    throw new Error(`Repository "${repository}" is not configured as tier1 in release-graph.json`);
  }
  const packageDir = repoConfig.packageDirectory || ".";
  const pluginDir = repoConfig.pluginDirectory || packageDir;

  const bump = detectVersionBump({ repoDir, ref, packageDir });
  if (!bump.versionBumped) {
    return {
      status: "no_version_bump",
      headSha: bump.headSha,
      version: bump.version,
      previousVersion: bump.previousVersion,
    };
  }

  const sync = verifyVersionSyncAtRef(repoDir, bump.headSha, {
    packageDir,
    pluginDir,
    maxMajor: repoConfig.maxMajor,
  });
  const version = sync.version;
  const existingTags = listAllVersionTags(repoDir, remote);
  if (existingTags.includes(`v${version}`)) {
    throw new Error(`Stable tag v${version} already exists; refusing to reserve an already-shipped version`);
  }

  const firstBeta = nextMonotonicBeta(version, existingTags);
  const cas = updateReservationStateCas({
    repoDir,
    remote,
    branch: stateBranch,
    now,
    mutate: (state) => {
      if (state.active && state.active.status === RESERVATION_STATUS.ACTIVE) {
        if (state.active.version === version && state.active.reservationSha === bump.headSha) {
          return {
            changed: false,
            state,
            result: { status: "already_reserved", reservation: state.active },
          };
        }
        throw new Error(
          `RESERVATION_CONFLICT: ${repository} already has active reservation ${state.active.reservationId} (${state.active.version}). Promote or abandon it before reserving ${version}.`,
        );
      }
      const reservation = createReservation({
        repository,
        version,
        reservationSha: bump.headSha,
        firstBetaVersion: firstBeta,
        baseBranch,
        now,
      });
      state.active = reservation;
      return {
        changed: true,
        state,
        commitMessage: `release-reservation: reserve ${version} (${firstBeta}) at ${bump.headSha.slice(0, 12)}`,
        result: { status: "reserved", reservation },
      };
    },
  });

  const reservation = cas.result.reservation;
  const betaVersion = reservation.activeCandidate.version;
  const tagName = `v${betaVersion}`;
  if (!existingTags.includes(tagName)) {
    createAndPushTag({
      repoDir,
      remote,
      tagName,
      targetSha: reservation.activeCandidate.sha,
      message: `Reserve ${repository} ${version} (${betaVersion})`,
    });
  }

  return {
    status: cas.result.status,
    reservation,
    version,
    betaVersion,
    tagName,
    targetSha: reservation.activeCandidate.sha,
    syncReservationPayload: buildWaveSyncReservationPayload(reservation),
  };
}

function cherryPickFixOntoReleaseBranch({
  repoDir,
  remote,
  releaseBranch,
  branchRootSha,
  fixCommit,
  expectedVersion,
  packageDir,
  pluginDir,
  maxMajor,
}) {
  const remoteBranchRef = `refs/remotes/${remote}/${releaseBranch}`;
  const fetched = git(repoDir, ["fetch", "--no-tags", remote, `+refs/heads/${releaseBranch}:${remoteBranchRef}`], {
    allowFailure: true,
  });
  const baseCommit = fetched.ok
    ? git(repoDir, ["rev-parse", "--verify", remoteBranchRef]).stdout.trim()
    : branchRootSha;

  const alreadyIncluded = git(repoDir, ["merge-base", "--is-ancestor", fixCommit, baseCommit], {
    allowFailure: true,
  });
  if (alreadyIncluded.ok) {
    throw new Error(`Fix commit ${fixCommit} is already an ancestor of ${releaseBranch} (${baseCommit})`);
  }

  const tmpWorktree = mkdtempSync(join(tmpdir(), "dk-release-branch-"));
  try {
    git(repoDir, ["worktree", "add", "--detach", tmpWorktree, baseCommit]);
    const picked = git(tmpWorktree, ["cherry-pick", "--no-edit", fixCommit], { allowFailure: true });
    if (!picked.ok) {
      git(tmpWorktree, ["cherry-pick", "--abort"], { allowFailure: true });
      throw new Error(
        `Cherry-pick of ${fixCommit} onto ${releaseBranch} (${baseCommit}) conflicted: ${picked.stderr.trim()}`,
      );
    }
    const newSha = git(tmpWorktree, ["rev-parse", "--verify", "HEAD"]).stdout.trim();
    verifyVersionSyncAtRef(tmpWorktree, newSha, {
      packageDir,
      pluginDir,
      expectedVersion,
      maxMajor,
    });
    git(tmpWorktree, ["push", remote, `${newSha}:refs/heads/${releaseBranch}`]);
    return { newSha, createdBranch: !fetched.ok };
  } finally {
    git(repoDir, ["worktree", "remove", "--force", tmpWorktree], { allowFailure: true });
    rmSync(tmpWorktree, { recursive: true, force: true });
  }
}

/**
 * D7 + D8 + OpenAI R4 #2: Cuts `vX.Y.Z-beta.N` on trunk (`main`) or routes fixes cleanly
 * onto an on-demand `release/X.Y.Z` branch rooted at `S` when unconsumed changesets or
 * unrelated commits landed on `main`. Atomically increments reservation generation.
 */
export async function cutBeta({
  repoDir,
  repository,
  remote = "origin",
  mainRef = "HEAD",
  requestedVersion = "",
  fixCommit = "",
  reason = "in-flight fix",
  requireChangelogSection = true,
  allowInitialReserve = true,
  stateBranch = DEFAULT_RESERVATION_BRANCH,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  now = new Date().toISOString(),
}) {
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig || repoConfig.tier !== "tier1") {
    throw new Error(`Repository "${repository}" is not configured as tier1 in release-graph.json`);
  }
  const packageDir = repoConfig.packageDirectory || ".";
  const pluginDir = repoConfig.pluginDirectory || packageDir;

  const mainHeadSha = git(repoDir, ["rev-parse", "--verify", `${mainRef}^{commit}`]).stdout.trim();
  const existingTags = listAllVersionTags(repoDir, remote);
  const currentState = readReservationState({ repoDir, remote, branch: stateBranch, now }).state;

  // Bootstrap initial reservation if none is active yet and main already holds an unreleased X.Y.Z.
  if (!currentState.active || currentState.active.status !== RESERVATION_STATUS.ACTIVE) {
    if (!allowInitialReserve) {
      throw new Error(`No active reservation exists for ${repository}; merge a Changesets Version PR first`);
    }
    const sync = verifyVersionSyncAtRef(repoDir, mainHeadSha, {
      packageDir,
      pluginDir,
      maxMajor: repoConfig.maxMajor,
    });
    if (existingTags.includes(`v${sync.version}`)) {
      throw new Error(
        `No active reservation and current package.json version ${sync.version} is already released (v${sync.version} exists).`,
      );
    }
    const nextBeta = requestedVersion || nextMonotonicBeta(sync.version, existingTags);
    const cas = updateReservationStateCas({
      repoDir,
      remote,
      branch: stateBranch,
      now,
      mutate: (state) => {
        if (state.active && state.active.status === RESERVATION_STATUS.ACTIVE) {
          throw new Error(`Concurrent reservation ${state.active.reservationId} appeared during bootstrap`);
        }
        const reservation = createReservation({
          repository,
          version: sync.version,
          reservationSha: mainHeadSha,
          firstBetaVersion: nextBeta,
          baseBranch: "main",
          now,
        });
        state.active = reservation;
        return {
          changed: true,
          state,
          commitMessage: `release-reservation: cut initial beta ${nextBeta} at ${mainHeadSha.slice(0, 12)}`,
          result: { reservation },
        };
      },
    });
    const tagName = `v${nextBeta}`;
    createAndPushTag({
      repoDir,
      remote,
      tagName,
      targetSha: mainHeadSha,
      message: `Cut initial beta ${nextBeta} for ${repository}`,
    });
    return {
      status: "cut_initial_beta",
      reservation: cas.result.reservation,
      version: sync.version,
      betaVersion: nextBeta,
      tagName,
      targetBranch: "main",
      targetSha: mainHeadSha,
      usedReleaseBranch: false,
      syncReservationPayload: buildWaveSyncReservationPayload(cas.result.reservation),
    };
  }

  const active = currentState.active;
  const nextBeta = requestedVersion || nextMonotonicBeta(active.version, existingTags);
  const unconsumedChangesets = listUnconsumedChangesets(repoDir, mainHeadSha);
  const commitsSinceReservation = inspectCommitsSince(repoDir, active.reservationSha, mainHeadSha, packageDir);
  const eligibility = checkBetaCutEligibility({
    reservation: active,
    nextBetaVersion: nextBeta,
    existingTags,
    commitsSinceReservation,
    unconsumedChangesets,
  });
  if (!eligibility.eligible) {
    throw new Error(`Beta cut ${nextBeta} rejected: ${eligibility.reasons.join("; ")}`);
  }

  const useReleaseBranch = Boolean(eligibility.requiresReleaseBranch || active.releaseBranch);
  const targetBranch = useReleaseBranch ? `release/${active.version}` : eligibility.targetBranch;
  let targetSha;

  if (useReleaseBranch) {
    if (!fixCommit) {
      throw new Error(
        `Main has diverged (${eligibility.reasons.join("; ")}); cutting ${nextBeta} requires routing onto ${targetBranch}. Provide --fix-commit <merged-main-sha> to cherry-pick cleanly.`,
      );
    }
    const resolvedFix = git(repoDir, ["rev-parse", "--verify", `${fixCommit}^{commit}`]).stdout.trim();
    const isOnMain = git(repoDir, ["merge-base", "--is-ancestor", resolvedFix, mainHeadSha], {
      allowFailure: true,
    });
    if (!isOnMain.ok) {
      throw new Error(`fix_commit ${resolvedFix} is not an ancestor of main (${mainHeadSha})`);
    }
    const picked = cherryPickFixOntoReleaseBranch({
      repoDir,
      remote,
      releaseBranch: targetBranch,
      branchRootSha: active.reservationSha,
      fixCommit: resolvedFix,
      expectedVersion: active.version,
      packageDir,
      pluginDir,
      maxMajor: repoConfig.maxMajor,
    });
    targetSha = picked.newSha;
  } else {
    targetSha = fixCommit
      ? git(repoDir, ["rev-parse", "--verify", `${fixCommit}^{commit}`]).stdout.trim()
      : mainHeadSha;
    if (targetSha === active.activeCandidate.sha) {
      throw new Error(
        `Target commit ${targetSha} is already tagged as active candidate ${active.activeCandidate.version}; land a fix commit before cutting ${nextBeta}.`,
      );
    }
    const isOnMain = git(repoDir, ["merge-base", "--is-ancestor", targetSha, mainHeadSha], {
      allowFailure: true,
    });
    if (!isOnMain.ok) {
      throw new Error(`Target commit ${targetSha} is not on main (${mainHeadSha})`);
    }
    verifyVersionSyncAtRef(repoDir, targetSha, {
      packageDir,
      pluginDir,
      expectedVersion: active.version,
      maxMajor: repoConfig.maxMajor,
    });
  }

  const changelogAmended = !requireChangelogSection
    ? true
    : changelogHasVersionSection(repoDir, targetSha, active.version, packageDir);
  if (!changelogAmended) {
    throw new Error(
      `CHANGELOG.md at ${targetSha} does not contain a "## ${active.version}" section. Amend the reserved version changelog before cutting ${nextBeta}.`,
    );
  }

  const cas = updateReservationStateCas({
    repoDir,
    remote,
    branch: stateBranch,
    now,
    mutate: (state) => {
      if (
        !state.active ||
        state.active.status !== RESERVATION_STATUS.ACTIVE ||
        state.active.reservationId !== active.reservationId ||
        state.active.generation !== active.generation
      ) {
        throw new Error(
          `Reservation changed concurrently during cut-beta (expected ${active.reservationId} gen ${active.generation})`,
        );
      }
      const updated = recordReleaseFix(state.active, {
        fixSha: targetSha,
        nextBetaVersion: nextBeta,
        changelogAmended,
        reason,
        now,
      });
      if (useReleaseBranch) {
        updated.releaseBranch = targetBranch;
      }
      state.active = updated;
      return {
        changed: true,
        state,
        commitMessage: `release-reservation: cut ${nextBeta} (gen ${updated.generation}) on ${targetBranch}`,
        result: { reservation: updated },
      };
    },
  });

  const tagName = `v${nextBeta}`;
  createAndPushTag({
    repoDir,
    remote,
    tagName,
    targetSha,
    message: `Cut beta ${nextBeta} (gen ${cas.result.reservation.generation}) on ${targetBranch}`,
  });

  return {
    status: "cut_beta",
    reservation: cas.result.reservation,
    version: active.version,
    betaVersion: nextBeta,
    tagName,
    targetBranch,
    targetSha,
    usedReleaseBranch: useReleaseBranch,
    syncReservationPayload: buildWaveSyncReservationPayload(cas.result.reservation),
  };
}

/**
 * D9 + D10: Prepares lossless `live-journeys` wave-worker payloads strictly after
 * BOTH EmDash Registry AND npm channels have verified the active beta candidate.
 */
export async function prepareWaveEnqueue({
  repoDir,
  repository,
  remote = "origin",
  version,
  sourceSha,
  bundleSha256,
  emdashVerified = false,
  npmVerified = false,
  stateBranch = DEFAULT_RESERVATION_BRANCH,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  now = new Date().toISOString(),
}) {
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig || repoConfig.tier !== "tier1") {
    throw new Error(`Repository "${repository}" is not configured as tier1 in release-graph.json`);
  }
  const betaSlug = repoConfig.emdash?.betaSlug;
  if (!betaSlug) {
    throw new Error(`Repository "${repository}" has no emdash.betaSlug configured in release-graph.json`);
  }
  if (!FULL_SHA_RE.test(String(sourceSha || ""))) {
    throw new Error(`Invalid sourceSha: "${String(sourceSha)}"`);
  }
  if (!SHA256_RE.test(String(bundleSha256 || ""))) {
    throw new Error(`Invalid bundleSha256: "${String(bundleSha256)}"`);
  }

  const state = readReservationState({ repoDir, remote, branch: stateBranch, now }).state;
  const reservation = state.active;
  const candidatePayload = buildWaveEnqueueCandidatePayload({
    reservation,
    slug: betaSlug,
    version,
    sourceSha,
    bundleSha256,
    emdashVerified,
    npmVerified,
  });
  const syncReservationPayload = buildWaveSyncReservationPayload(reservation);
  return {
    reservation,
    syncReservationPayload,
    candidatePayload,
  };
}

async function defaultProbeDependency({ depRepo, depConfig, graph, fetchImpl = fetch }) {
  const reasons = [];
  let latestStable = null;

  if (depConfig.channels.includes("npm")) {
    const encoded = encodeURIComponent(depConfig.npmPackage);
    try {
      const resp = await fetchImpl(`https://registry.npmjs.org/${encoded}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (resp.status !== 200) {
        reasons.push(`prerequisite ${depConfig.npmPackage} npm probe returned HTTP ${resp.status}`);
      } else {
        const doc = await resp.json();
        const latest = doc["dist-tags"]?.latest;
        const parsed = parseSemver(latest);
        if (!parsed || parsed.releaseMode !== "stable") {
          reasons.push(`prerequisite ${depConfig.npmPackage} has no canonical stable dist-tag "latest"`);
        } else {
          latestStable = latest;
          const verMeta = doc.versions?.[latest];
          if (!verMeta?.dist?.attestations?.url) {
            reasons.push(`prerequisite ${depConfig.npmPackage}@${latest} lacks npm provenance attestation`);
          }
        }
      }
    } catch (err) {
      reasons.push(
        `prerequisite ${depConfig.npmPackage} npm probe error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (depConfig.channels.includes("emdash") && latestStable) {
    try {
      const publisherDid = depConfig.emdash?.publisherDid || graph.defaultPublisherDid;
      const pdsEndpoint = await resolvePdsEndpoint(publisherDid, fetchImpl);
      const record = await fetchReleaseRecord(
        pdsEndpoint,
        publisherDid,
        depConfig.emdash.stableSlug,
        latestStable,
        fetchImpl,
      );
      if (!record) {
        reasons.push(
          `prerequisite ${depConfig.emdash.stableSlug}@${latestStable} is not published on EmDash PDS`,
        );
      }
    } catch (err) {
      reasons.push(
        `prerequisite ${depConfig.emdash.stableSlug}@${latestStable} PDS probe error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    ok: reasons.length === 0,
    repository: depRepo,
    latestStable,
    reasons,
  };
}

async function defaultProbeBetaChannels({ repoConfig, graph, betaVersion, sourceSha, fetchImpl = fetch }) {
  const reasons = [];
  if (repoConfig.channels.includes("emdash")) {
    try {
      const publisherDid = repoConfig.emdash?.publisherDid || graph.defaultPublisherDid;
      const pdsEndpoint = await resolvePdsEndpoint(publisherDid, fetchImpl);
      const record = await fetchReleaseRecord(
        pdsEndpoint,
        publisherDid,
        repoConfig.emdash.betaSlug,
        betaVersion,
        fetchImpl,
      );
      if (!record) {
        reasons.push(`beta ${repoConfig.emdash.betaSlug}@${betaVersion} is not published on EmDash PDS`);
      }
    } catch (err) {
      reasons.push(
        `beta ${repoConfig.emdash.betaSlug}@${betaVersion} PDS probe error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (repoConfig.channels.includes("npm")) {
    const encoded = encodeURIComponent(repoConfig.npmPackage);
    try {
      const resp = await fetchImpl(`https://registry.npmjs.org/${encoded}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (resp.status !== 200) {
        reasons.push(`npm probe for ${repoConfig.npmPackage} returned HTTP ${resp.status}`);
      } else {
        const doc = await resp.json();
        const entry = doc.versions?.[betaVersion];
        if (!entry) {
          reasons.push(`beta ${repoConfig.npmPackage}@${betaVersion} is not published on npm`);
        } else {
          if (!entry.dist?.attestations?.url) {
            reasons.push(`beta ${repoConfig.npmPackage}@${betaVersion} lacks npm provenance attestation`);
          }
          if (entry.gitHead && sourceSha && entry.gitHead !== sourceSha) {
            reasons.push(
              `beta ${repoConfig.npmPackage}@${betaVersion} gitHead (${entry.gitHead}) != tag commit (${sourceSha})`,
            );
          }
        }
      }
    } catch (err) {
      reasons.push(
        `beta ${repoConfig.npmPackage}@${betaVersion} npm probe error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * D7 + D11 + OpenAI R4 #2 + R4 #3: Verifies attested wave receipt, rechecks reservation
 * generation under CAS serialization, checks beta channel & dependency readiness,
 * transitions reservation -> promoted, and pushes ONLY the stable tag `vX.Y.Z`.
 */
export async function verifyAndPromote({
  repoDir,
  repository,
  remote = "origin",
  betaVersion,
  waveReceipt,
  expectedBundleSha256 = "",
  expectedSuiteRepository = "dinkuskit/live-journeys",
  checkDependencies = true,
  checkBetaChannels = true,
  probeDependencyFn = defaultProbeDependency,
  probeBetaChannelsFn = defaultProbeBetaChannels,
  stateBranch = DEFAULT_RESERVATION_BRANCH,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  now = new Date().toISOString(),
}) {
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig || repoConfig.tier !== "tier1") {
    throw new Error(`Repository "${repository}" is not configured as tier1 in release-graph.json`);
  }
  const parsedBeta = parseSemver(betaVersion);
  if (!parsedBeta || parsedBeta.releaseMode !== "beta") {
    throw new Error(`promote requires canonical beta SemVer X.Y.Z-beta.N; got "${String(betaVersion)}"`);
  }
  const betaSlug = repoConfig.emdash?.betaSlug;
  if (!betaSlug) {
    throw new Error(`Repository "${repository}" has no emdash.betaSlug configured`);
  }

  const existingTags = listAllVersionTags(repoDir, remote);
  const stableTag = `v${parsedBeta.baseVersion}`;
  if (existingTags.includes(stableTag)) {
    throw new Error(`Stable tag ${stableTag} already exists (tags are immutable)`);
  }
  const betaTag = `v${betaVersion}`;
  const tagRev = git(repoDir, ["rev-parse", "--verify", `refs/tags/${betaTag}^{commit}`], { allowFailure: true });
  if (!tagRev.ok) {
    throw new Error(`Beta tag ${betaTag} does not exist in repository`);
  }
  const candidateSha = tagRev.stdout.trim();

  // Verify package version sync and optional 0.x guard at candidateSha.
  const packageDir = repoConfig.packageDirectory || ".";
  const pluginDir = repoConfig.pluginDirectory || packageDir;
  verifyVersionSyncAtRef(repoDir, candidateSha, {
    packageDir,
    pluginDir,
    expectedVersion: parsedBeta.baseVersion,
    maxMajor: repoConfig.maxMajor,
  });

  // Pre-check current reservation + full wave receipt integrity (OpenAI R4 #2 & #3).
  const initialState = readReservationState({ repoDir, remote, branch: stateBranch, now }).state;
  const eligibility = verifyPromotionEligibility({
    reservation: initialState.active,
    candidateSlug: betaSlug,
    candidateVersion: betaVersion,
    candidateSha,
    candidateDigestSha256: expectedBundleSha256 || undefined,
    waveReceipt,
    requireFullReceiptIntegrity: true,
    expectedSuiteRepository,
  });
  if (!eligibility.ok) {
    throw new Error(`Promotion gate rejected (${eligibility.code}): ${eligibility.reasons.join("; ")}`);
  }

  // Verify beta actually matches on EmDash PDS + npm before promoting.
  if (checkBetaChannels) {
    const channelCheck = await probeBetaChannelsFn({
      repoConfig,
      graph,
      betaVersion,
      sourceSha: candidateSha,
    });
    if (!channelCheck.ok) {
      throw new Error(`Beta channel verification failed: ${channelCheck.reasons.join("; ")}`);
    }
  }

  // D11: Verify prerequisite repositories in release-graph.json are published stable.
  if (checkDependencies && Array.isArray(repoConfig.dependsOn) && repoConfig.dependsOn.length > 0) {
    const depFailures = [];
    for (const depRepo of repoConfig.dependsOn) {
      const depConfig = graph.repositories[depRepo];
      if (!depConfig || depConfig.private) continue;
      const depCheck = await probeDependencyFn({ depRepo, depConfig, graph });
      if (!depCheck.ok) {
        depFailures.push(...depCheck.reasons);
      }
    }
    if (depFailures.length > 0) {
      throw new Error(`Dependency-ordered promotion gate blocked: ${depFailures.join("; ")}`);
    }
  }

  // Atomically re-verify generation & active candidate under CAS lock BEFORE pushing vX.Y.Z!
  const cas = updateReservationStateCas({
    repoDir,
    remote,
    branch: stateBranch,
    now,
    mutate: (state) => {
      const recheck = verifyPromotionEligibility({
        reservation: state.active,
        candidateSlug: betaSlug,
        candidateVersion: betaVersion,
        candidateSha,
        candidateDigestSha256: expectedBundleSha256 || undefined,
        waveReceipt,
        requireFullReceiptIntegrity: true,
        expectedSuiteRepository,
      });
      if (!recheck.ok) {
        throw new Error(
          `Promotion CAS recheck rejected (${recheck.code}): ${recheck.reasons.join("; ")}`,
        );
      }
      const { reservation: promoted, tombstone } = promoteReservation(state.active, {
        waveId: waveReceipt.waveId,
        waveRunId: waveReceipt.run?.runId ?? null,
        candidateSlug: betaSlug,
        stableTag,
        promotedSha: candidateSha,
        now,
      });
      state.active = null;
      state.history.push(promoted);
      state.tombstones.push(tombstone);
      return {
        changed: true,
        state,
        commitMessage: `release-reservation: promote ${betaVersion} -> ${stableTag} via wave ${waveReceipt.waveId}`,
        result: { reservation: promoted, tombstone },
      };
    },
  });

  // Only creates the stable tag vX.Y.Z (leaving npm's blank environment intact).
  createAndPushTag({
    repoDir,
    remote,
    tagName: stableTag,
    targetSha: candidateSha,
    message: `Promote ${betaVersion} -> ${stableTag} (wave ${waveReceipt.waveId}, gen ${cas.result.reservation.generation})`,
  });

  return {
    status: "promoted",
    stableTag,
    targetSha: candidateSha,
    waveId: waveReceipt.waveId,
    reservation: cas.result.reservation,
    tombstone: cas.result.tombstone,
    syncReservationPayload: buildWaveSyncReservationPayload(cas.result.reservation),
  };
}

/**
 * D7 + OpenAI R4 #3: Abandons an active Tier 1 reservation via a reviewed PR reference
 * and emits an abandoned tombstone to prevent queue resurrection.
 */
export async function abandonActiveReservation({
  repoDir,
  repository,
  remote = "origin",
  reviewedPr,
  reason = "reviewed abandonment",
  stateBranch = DEFAULT_RESERVATION_BRANCH,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  now = new Date().toISOString(),
}) {
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig || repoConfig.tier !== "tier1") {
    throw new Error(`Repository "${repository}" is not configured as tier1 in release-graph.json`);
  }
  const cas = updateReservationStateCas({
    repoDir,
    remote,
    branch: stateBranch,
    now,
    mutate: (state) => {
      if (!state.active || state.active.status !== RESERVATION_STATUS.ACTIVE) {
        throw new Error(`No active reservation to abandon for ${repository}`);
      }
      const { reservation: abandoned, tombstone } = abandonReservation(state.active, {
        reviewedPr,
        reason,
        now,
      });
      if (repoConfig.emdash?.betaSlug) {
        tombstone.slug = repoConfig.emdash.betaSlug;
      }
      state.active = null;
      state.history.push(abandoned);
      state.tombstones.push(tombstone);
      return {
        changed: true,
        state,
        commitMessage: `release-reservation: abandon ${abandoned.reservationId}`,
        result: { reservation: abandoned, tombstone },
      };
    },
  });

  return {
    status: "abandoned",
    reservation: cas.result.reservation,
    tombstone: cas.result.tombstone,
    syncReservationPayload: buildWaveSyncReservationPayload(cas.result.reservation),
  };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

function asBool(value, defaultValue = false) {
  if (value === undefined) return defaultValue;
  if (typeof value === "boolean") return value;
  const s = String(value).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  throw new Error(`Invalid boolean flag value: "${String(value)}"`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const repoDir = resolve(String(flags["repo-dir"] || process.cwd()));
  const repository = String(flags.repo || process.env.GITHUB_REPOSITORY || "");
  const remote = String(flags.remote || "origin");
  const stateBranch = String(flags["state-branch"] || DEFAULT_RESERVATION_BRANCH);
  const graphPath = flags.graph ? resolve(String(flags.graph)) : join(TOOLKIT_ROOT, "release-graph.json");
  const githubOutput = flags["github-output"] || process.env.GITHUB_OUTPUT;
  const now = typeof flags.now === "string" ? flags.now : new Date().toISOString();

  if (command === "check-version-bump") {
    const graph = await loadReleaseGraph(graphPath);
    const packageDir = flags["package-dir"] || graph.repositories[repository]?.packageDirectory || ".";
    const res = detectVersionBump({ repoDir, ref: String(flags.ref || "HEAD"), packageDir });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        "version-bumped": res.versionBumped ? "true" : "false",
        version: res.version || "",
        "previous-version": res.previousVersion || "",
        "head-sha": res.headSha,
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "reserve-on-merge") {
    const res = await reserveOnMerge({
      repoDir,
      repository,
      remote,
      ref: String(flags.ref || "HEAD"),
      stateBranch,
      graphPath,
      now,
    });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        status: res.status,
        "reservation-id": res.reservation?.reservationId || "",
        version: res.version || "",
        "beta-version": res.betaVersion || "",
        "tag-name": res.tagName || "",
        generation: res.reservation ? String(res.reservation.generation) : "",
        "target-sha": res.targetSha || res.headSha || "",
        "sync-reservation-json": res.syncReservationPayload ? JSON.stringify(res.syncReservationPayload) : "",
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "cut-beta") {
    const res = await cutBeta({
      repoDir,
      repository,
      remote,
      mainRef: String(flags.ref || "HEAD"),
      requestedVersion: String(flags.version || ""),
      fixCommit: String(flags["fix-commit"] || ""),
      reason: String(flags.reason || "in-flight fix"),
      requireChangelogSection: asBool(flags["require-changelog"], true),
      allowInitialReserve: asBool(flags["allow-initial-reserve"], true),
      stateBranch,
      graphPath,
      now,
    });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        status: res.status,
        "reservation-id": res.reservation.reservationId,
        version: res.version,
        "beta-version": res.betaVersion,
        "tag-name": res.tagName,
        generation: String(res.reservation.generation),
        "target-branch": res.targetBranch,
        "target-sha": res.targetSha,
        "used-release-branch": res.usedReleaseBranch ? "true" : "false",
        "sync-reservation-json": JSON.stringify(res.syncReservationPayload),
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "prepare-wave-enqueue") {
    const res = await prepareWaveEnqueue({
      repoDir,
      repository,
      remote,
      version: String(flags.version || ""),
      sourceSha: String(flags["source-sha"] || process.env.GITHUB_SHA || ""),
      bundleSha256: String(flags["bundle-sha256"] || ""),
      emdashVerified: asBool(flags["emdash-verified"], false),
      npmVerified: asBool(flags["npm-verified"], false),
      stateBranch,
      graphPath,
      now,
    });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        "reservation-id": res.reservation.reservationId,
        generation: String(res.reservation.generation),
        "sync-reservation-json": JSON.stringify(res.syncReservationPayload),
        "enqueue-candidate-json": JSON.stringify(res.candidatePayload),
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "verify-and-promote") {
    if (!flags["wave-receipt-file"]) {
      throw new Error("verify-and-promote requires --wave-receipt-file");
    }
    const waveReceipt = JSON.parse(readFileSync(resolve(String(flags["wave-receipt-file"])), "utf8"));
    if (flags["wave-id"] && !isValidWaveId(String(flags["wave-id"]))) {
      throw new Error(`Invalid --wave-id: "${String(flags["wave-id"])}"`);
    }
    if (flags["wave-id"] && waveReceipt.waveId !== String(flags["wave-id"])) {
      throw new Error(
        `Wave receipt waveId "${String(waveReceipt.waveId)}" does not match requested --wave-id "${String(flags["wave-id"])}"`,
      );
    }
    const res = await verifyAndPromote({
      repoDir,
      repository,
      remote,
      betaVersion: String(flags["beta-version"] || ""),
      waveReceipt,
      expectedBundleSha256: String(flags["expected-bundle-sha256"] || ""),
      expectedSuiteRepository: String(flags["wave-repo"] || "dinkuskit/live-journeys"),
      checkDependencies: asBool(flags["check-dependencies"], true),
      checkBetaChannels: asBool(flags["check-beta-channels"], true),
      stateBranch,
      graphPath,
      now,
    });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        status: res.status,
        "stable-tag": res.stableTag,
        "target-sha": res.targetSha,
        "wave-id": res.waveId,
        "reservation-id": res.reservation.reservationId,
        generation: String(res.reservation.generation),
        "sync-reservation-json": JSON.stringify(res.syncReservationPayload),
        "tombstone-json": JSON.stringify(res.tombstone),
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "abandon") {
    const res = await abandonActiveReservation({
      repoDir,
      repository,
      remote,
      reviewedPr: String(flags["reviewed-pr"] || ""),
      reason: String(flags.reason || "reviewed abandonment"),
      stateBranch,
      graphPath,
      now,
    });
    if (githubOutput) {
      await appendGithubOutputs(githubOutput, {
        status: res.status,
        "reservation-id": res.reservation.reservationId,
        generation: String(res.reservation.generation),
        "sync-reservation-json": JSON.stringify(res.syncReservationPayload),
        "tombstone-json": JSON.stringify(res.tombstone),
      });
    }
    console.log(JSON.stringify(res));
  } else if (command === "status") {
    const current = readReservationState({ repoDir, remote, branch: stateBranch, now });
    console.log(JSON.stringify(current.state, null, 2));
  } else {
    throw new Error(
      "Usage: tier1-orchestrator.mjs (check-version-bump|reserve-on-merge|cut-beta|prepare-wave-enqueue|verify-and-promote|abandon|status) [options]",
    );
  }
}

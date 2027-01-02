# DinkusKit Unified Release Pipeline (Phase 1 Toolkit)

This document describes the centralized release toolkit, composite actions,
canonical `release.yml` template, and drift enforcement living in
`dinkuskit/.github`.

## Architecture overview

DinkusKit keeps independent repositories and independent SemVer versions across
two release tiers declared in [`release-graph.json`](../release-graph.json):

- **Tier 1 (`commerce`, `payments`, `inventory`, `ship`)**: Trunk-reserved
  `X.Y.Z` version -> verified beta on EmDash Registry and npm -> exact-version
  `live-journeys` storefront wave proof -> human promotion gate ->
  dependency-ordered stable tag and publish.
- **Tier 2 (`email`, `accounts`, `reviews`, `coupons`, `tax`, `courier`, `host`,
  `canvas`, `create`)**: Reviewed Changesets Version PR merge -> automated
  stable tag and publish (with optional beta channel on the same engine).
- **Starter (`template-store`)**: Private starter repository tracked by starter
  revision and manifest, receiving grouped exact-version stable npm updates.

## Core components

| Path | Role |
| --- | --- |
| [`release-graph.json`](../release-graph.json) | Single reviewed release-graph manifest (tiers, subdirectories, `emdash.distDir` / `emdash.buildScript` / `emdash.testScript`, `installIgnoreScripts`, package managers (`npm`/`pnpm`), optional build/verify scripts, beta-tag opt-in, slugs, channels, accepted signer workflows, optional Tier 1 `postRelease` hooks, dependency edges). |
| [`scripts/release/manifest.mjs`](../scripts/release/manifest.mjs) | Hashing (`sha256`, `sha512` SRI, multihash), JSONC parsing, SemVer comparison, path confinement, and **pre-attestation byte verification**. |
| [`scripts/release/prepare-emdash-release.mjs`](../scripts/release/prepare-emdash-release.mjs) | Isolated EmDash bundle preparation supporting configurable `--dist-dir` (e.g. `dist/sandbox`), generic `confinedPath` staging of all declared `sections.*.file` and `release.artifacts.*` listing files, MCP metadata restoration, version-sync checks, and pilot size reserve budgets. |
| [`scripts/release/registry-release-media.mjs`](../scripts/release/registry-release-media.mjs) | Symlink-safe validation and staging for optional listing images (`icon`, `banner`, `screenshots`) plus canonical media-manifest SHA-256 digesting. |
| [`scripts/release/verify-registry-release.mjs`](../scripts/release/verify-registry-release.mjs) | PDS release record and blob verifier with hardened byte-accurate PAX `x`/`g` parsing, optional remote attestation gating before tar fallback, and beta-to-stable payload diff verification. |
| [`scripts/release/channel-probe.mjs`](../scripts/release/channel-probe.mjs) | 5-state fail-closed channel probe (`absent`, `pending_approval`, `matching`, `mismatched`, `unknown`) for EmDash and npm. |
| [`scripts/release/reservation-and-wave.mjs`](../scripts/release/reservation-and-wave.mjs) | Tier 1 reservation generation / active-candidate lock, trunk vs on-demand release-branch beta eligibility, wave receipt cryptographic self-consistency verifier, and coordinated wave-slot anti-resurrection schemas. |
| [`scripts/release/tier1-orchestrator.mjs`](../scripts/release/tier1-orchestrator.mjs) | Tier 1 Git orphan-branch CAS reservation store and CLI (`reserve-on-merge`, `cut-beta`, `prepare-wave-enqueue`, `verify-and-promote`, `abandon`, `status`) with on-demand `release/X.Y.Z` cherry-pick escape hatch and dependency-ordered promotion checks. |
| [`scripts/release/check-release-drift.mjs`](../scripts/release/check-release-drift.mjs) | Canonical Tier 1 and Tier 2 `release.yml` template renderer (supporting per-channel `emdash.buildScript` and `emdash.testScript` overrides) and CI drift checker (fails closed on template drift, unpinned toolkit refs, or banned local script copies). |
| [`.github/actions/emdash-pack/action.yml`](../.github/actions/emdash-pack/action.yml) | Read-only pack composite action (no OIDC write permission). |
| [`.github/actions/emdash-publish/action.yml`](../.github/actions/emdash-publish/action.yml) | Clean-runner privileged publish composite action (no checkout, verifies bytes before attestation, 5-state probe, submits, verifies PDS). |
| [`.github/actions/tier1-orchestrate/action.yml`](../.github/actions/tier1-orchestrate/action.yml) | Tier 1 reservation, trunk/on-demand-branch beta cutting, and reviewed abandonment composite action with `live-journeys` sync. |
| [`.github/actions/tier1-wave-enqueue/action.yml`](../.github/actions/tier1-wave-enqueue/action.yml) | Post-dual-channel beta verification composite action dispatching lossless `sync-reservation` and `enqueue` intake runs into `dinkuskit/live-journeys`. |
| [`.github/actions/tier1-promote/action.yml`](../.github/actions/tier1-promote/action.yml) | Promotion gate composite action fetching `receipts/<waveId>.json` from private `dinkuskit/live-journeys` using `live-journeys-token` (`contents:read`, `attestations:read`, `actions:write`), verifying its Sigstore attestation via `gh attestation verify`, rechecking generation lock + dependencies under CAS, and pushing only `vX.Y.Z`. |
| [`.github/actions/release-drift-check/action.yml`](../.github/actions/release-drift-check/action.yml) | Required CI check enforcing canonical `release.yml` conformance. |
| [`templates/release.yml.tmpl`](../templates/release.yml.tmpl) | Canonical thin caller workflow template for Tier 2 repositories preserving caller signer identity and npm OIDC `release.yml` binding. |
| [`templates/release-tier1.yml.tmpl`](../templates/release-tier1.yml.tmpl) | Canonical Tier 1 caller workflow template adding trunk-first reservation, `cut-beta` / `promote` / `abandon` / `retry-publish` dispatch, `release-promotion` reviewer gate, and `live-journeys` wave enqueue while keeping `publish-npm` unbound to any environment. |

## Security and custody invariants

### 1. Pre-attestation byte verification (read-only pack -> privileged publish)

1. The read-only `pack-emdash` job (`permissions: contents: read` only) builds,
   tests, packs the EmDash bundle, stages optional listing media, uploads
   `.emdash-release` as a workflow artifact (14-day retention exceeding worst-case
   approval windows), and emits `bundle_sha256`, `bundle_size`,
   `bundle_checksum`, and `media_manifest_sha256` as trusted workflow outputs.
2. The privileged `publish-emdash` job runs on a clean runner with **no
   repository checkout** and **no lifecycle scripts**.
3. `emdash-publish` downloads the artifact and runs `manifest.mjs
   --verify-pack-outputs` to verify every downloaded bundle and media byte
   strictly against `needs.pack-emdash.outputs.*` **before** calling
   `actions/attest-build-provenance`. Any byte substitution fails closed before
   minting an attestation.

### 2. Reservation generation lock (Tier 1 beta promotion safety)

- Merging a Changesets Version PR reserves `X.Y.Z` at commit `S` with
  `generation = 1` and `activeCandidate = X.Y.Z-beta.1`.
- Accepting any in-flight release fix atomically increments `generation` and
  invalidates all earlier candidates (`beta.1` cannot be promoted after a fix
  for `beta.2` lands).
- Cutting `beta.N+1` checks commit eligibility and monotonic tag absence — never
  tree-equality against `main`. If unrelated changesets landed on `main`,
  fixes route cleanly onto an on-demand `release/X.Y.Z` branch rooted at `S`.
- Promotion rechecks `reservation.status`, `generation`, `activeCandidate`, and
  exact attested wave-receipt member identity immediately before creating
  `vX.Y.Z`.

### 3. Versioned wave slots and anti-resurrection

- Coordinated wave declarations explicitly bind every slot to
  `(slug, repository, targetVersion, reservationId)` with a deterministic
  selection rule (`highest_eligible_beta` or `exact_beta`).
- Terminal tombstones (`abandoned`, `superseded`, `failed`, `promoted`) are
  persisted alongside attested proofs so scheduled reconciliation sweeps never
  resurrect closed or older-version beta candidates into a newer wave.

### 4. Hardened tar/PAX verification

- `verify-registry-release.mjs` prefers exact multihash + size + media equality.
- When gzip compression headers differ, decompressed entry comparison parses
  `ustar`, GNU `L`, and PAX `x`/`g` headers byte-accurately using strict benign
  key allowlists, failing closed on PAX `size`, `linkpath`, `GNU.sparse.*`,
  base-256 sizes, duplicate entries, symlinks, unsafe paths, stacked/dangling
  overrides, or malformed records.
- Remote archive attestation verification can be required before tar-content
  fallback is permitted.

## Empirical gates status

| Gate | Status | Evidence / Remaining verification |
| --- | --- | --- |
| **Prebuilt artifact submission without checkout/build in privileged job** | **Proven (source inspection)** | `emdash-cms/emdash/apps/release-action@45b542c016d35c7a88a590dce8e600e2384c13a9` (`apps/release-action/src/prepare.ts`) skips `runBundleCommand` completely when `bundle-file` is provided and reads bundle + optional listing media solely from `bundle-file` and `plugin-directory` inside `$GITHUB_WORKSPACE`. |
| **Caller workflow identity binding mechanics** | **Proven (source inspection); live canary needed per legacy Core 4 repo** | `prepare.ts` binds `builderId` to `https://github.com/${GITHUB_WORKFLOW_REF}` and requires it to match `${repository}/.github/workflows/...`. Running `emdash-publish` as a composite action inside the caller workflow preserves exact caller signer identity and npm OIDC `release.yml` binding. Before migrating Core 4 repos currently registered under `emdash-release.yml`, run a live canary to confirm each repo's accepted signer workflow. |
| **npm OIDC first-package onboarding** | **Proven live on `accounts`, `reviews`, `coupons`** | Staged bootstrap + npm OIDC Trusted Publishing (`release.yml` binding) with Sigstore provenance succeeded live on `@dinkuskit/accounts`, `@dinkuskit/reviews`, and `@dinkuskit/coupons`. `@dinkuskit/tax` remains visibly blocked until onboarded. |
| **Beta vs stable payload diff** | **Verifier implemented; live canary in Phase 2/3** | `compareBetaToStableTarballs` enforces byte-identical code/assets and strictly allowlisted metadata diffs (`id`/`slug`, `name`, `version`, `channel`). Confirm against a live Core 4 beta-to-stable cut during Phase 3. |
| **Store exact inventory control (`live-journeys`)** | **Deferred to Phase 2** | Confirm target beta store admin API enforces and reports exact installed plugin inventory when implementing the Phase 2 wave worker. |

## Usage

Render the canonical `release.yml` for any repository in `release-graph.json`:

```bash
node scripts/release/check-release-drift.mjs \
  --render \
  --repo dinkuskit/coupons \
  --toolkit-sha <40-char-dinkuskit-.github-sha>
```

Check a repository checkout for template drift or banned local script copies:

```bash
node scripts/release/check-release-drift.mjs \
  --check \
  --repo dinkuskit/coupons \
  --toolkit-sha <40-char-dinkuskit-.github-sha> \
  --root-dir /path/to/repo
```

Run the full toolkit test suite:

```bash
node --test tests/release/*.test.mjs
```

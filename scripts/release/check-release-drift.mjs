import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLKIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FULL_SHA_RE = /^[0-9a-f]{40}$/;
const SCRIPT_NAME_RE = /^[A-Za-z0-9:_-]+$/;
const RELATIVE_DIR_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DEFAULT_APP_TOKEN_SHA = "64ab729a6294000f5aa4a4bc0b73d1f32bc45510";

function validateOptionalScriptName(value, fieldName, repository) {
  if (value === "" || value === undefined || value === null) return "";
  if (typeof value !== "string" || !SCRIPT_NAME_RE.test(value)) {
    throw new Error(`Invalid ${fieldName} "${String(value)}" for "${repository}"`);
  }
  return value;
}

function validateRelativeDir(value, fieldName, repository) {
  if (value === "" || value === undefined || value === null) return "dist";
  if (typeof value !== "string" || !RELATIVE_DIR_RE.test(value) || value.split("/").includes("..")) {
    throw new Error(`Invalid ${fieldName} "${String(value)}" for "${repository}"`);
  }
  return value;
}

function validateOptionalSlug(value, fieldName, repository) {
  if (value === "" || value === undefined || value === null) return "";
  if (typeof value !== "string" || !SLUG_RE.test(value)) {
    throw new Error(`Invalid ${fieldName} "${String(value)}" for "${repository}"`);
  }
  return value;
}

function formatBuildAndVerifyCommand(buildScript, testScript) {
  const parts = [];
  if (buildScript) parts.push(`npm run ${buildScript}`);
  if (testScript) {
    parts.push(testScript === "test" ? "npm test" : `npm run ${testScript}`);
  }
  if (parts.length === 0) {
    throw new Error("EmDash pack requires at least one of emdash.buildScript or emdash.testScript");
  }
  return parts.join(" && ");
}

// Legacy per-repo script copies banned once a repository migrates to the centralized toolkit.
export const BANNED_LOCAL_SCRIPTS = Object.freeze([
  ".github/scripts/prepare-emdash-release.mjs",
  ".github/scripts/verify-registry-release.mjs",
  "scripts/registry-release-media.mjs",
  "plugin/scripts/bundle-and-verify.mjs",
  "plugin/scripts/verify-pds-release.mjs",
]);

export async function loadReleaseGraph(graphPath = join(TOOLKIT_ROOT, "release-graph.json")) {
  const graph = JSON.parse(await readFile(graphPath, "utf8"));
  if (graph?.schema !== 1 || !graph.repositories || typeof graph.repositories !== "object") {
    throw new Error(`Invalid release graph manifest at ${graphPath}`);
  }
  return graph;
}

/**
 * Renders the canonical thin `release.yml` workflow for a repository listed in `release-graph.json`.
 */
export async function renderCanonicalReleaseWorkflow({
  repository,
  toolkitSha,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  templatePath = join(TOOLKIT_ROOT, "templates/release.yml.tmpl"),
  tier1TemplatePath = join(TOOLKIT_ROOT, "templates/release-tier1.yml.tmpl"),
  checkoutSha = "9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0",
  setupNodeSha = "820762786026740c76f36085b0efc47a31fe5020",
  appTokenSha = DEFAULT_APP_TOKEN_SHA,
}) {
  if (!FULL_SHA_RE.test(String(toolkitSha || ""))) {
    throw new Error(`toolkitSha must be a full 40-character lowercase git SHA; got "${String(toolkitSha)}"`);
  }
  const graph = await loadReleaseGraph(graphPath);
  const repoConfig = graph.repositories[repository];
  if (!repoConfig) {
    throw new Error(`Repository "${repository}" is not declared in release-graph.json`);
  }
  if (!Array.isArray(repoConfig.channels) || repoConfig.channels.length === 0) {
    throw new Error(`Repository "${repository}" has no published release channels in release-graph.json`);
  }

  const isTier1 = repoConfig.tier === "tier1";
  const hasEmDash = repoConfig.channels.includes("emdash");
  const hasNpm = repoConfig.channels.includes("npm");
  const supportsBeta =
    isTier1 ||
    Boolean(repoConfig.allowBeta) ||
    Boolean(repoConfig.emdash?.betaSlug);
  const tagGlob = supportsBeta ? '["v*.*.*"]' : '["v[0-9]+.[0-9]+.[0-9]+"]';
  const pluginDir = repoConfig.pluginDirectory || repoConfig.packageDirectory || ".";
  const pkgDir = repoConfig.packageDirectory || ".";
  const packageManager = repoConfig.packageManager || "npm";
  if (packageManager !== "npm" && packageManager !== "pnpm") {
    throw new Error(`Unsupported packageManager "${packageManager}" for "${repository}"`);
  }
  const buildScript = validateOptionalScriptName(repoConfig.buildScript ?? "build", "buildScript", repository);
  const verifyScript = validateOptionalScriptName(repoConfig.verifyScript || "", "verifyScript", repository);
  const emdashBuildScript = validateOptionalScriptName(
    repoConfig.emdash?.buildScript !== undefined ? repoConfig.emdash.buildScript : buildScript,
    "emdash.buildScript",
    repository,
  );
  const emdashTestScript = validateOptionalScriptName(
    repoConfig.emdash?.testScript !== undefined ? repoConfig.emdash.testScript : "test",
    "emdash.testScript",
    repository,
  );
  const emdashDistDir = validateRelativeDir(repoConfig.emdash?.distDir, "emdash.distDir", repository);
  const installIgnoreScripts = repoConfig.installIgnoreScripts !== false;
  const npmInstallCmd = installIgnoreScripts
    ? "npm ci --ignore-scripts --no-audit --no-fund"
    : "npm ci --no-audit --no-fund";
  const postReleasePlayground = Boolean(repoConfig.postRelease?.playgroundPlugins);
  const postReleaseDocsPlugin = validateOptionalSlug(
    repoConfig.postRelease?.websiteDocsPlugin,
    "postRelease.websiteDocsPlugin",
    repository,
  );
  const nodeVersionFile = repoConfig.nodeVersionFile || graph.defaultNodeVersionFile || ".nvmrc";
  const retentionDays = String(graph.artifactRetentionDays || 14);
  const publisherDid = repoConfig.emdash?.publisherDid || graph.defaultPublisherDid;
  const serviceUrl = repoConfig.emdash?.serviceUrl || graph.defaultEmDashServiceUrl;
  const reservationBranch = repoConfig.reservationBranch || graph.defaultReservationBranch || "release-reservation-state";
  const waveRepository = graph.defaultWaveRepository || "dinkuskit/live-journeys";
  const waveWorkflow = graph.defaultWaveWorkflow || "wave-worker.yml";
  const waveStateBranch = graph.defaultWaveStateBranch || "wave-queue-state";
  const promotionEnvironment = repoConfig.promotionEnvironment || graph.defaultPromotionEnvironment || "release-promotion";

  let tier1OrchestrateJob = "";
  let tier1PromoteJob = "";
  if (isTier1) {
    const pkgJsonPath = pkgDir === "." ? "package.json" : `${pkgDir}/package.json`;
    const cacheDepPath = pluginDir === "." ? "package-lock.json" : `${pluginDir}/package-lock.json`;
    const buildAndVerifyCmd = formatBuildAndVerifyCommand(emdashBuildScript, emdashTestScript);

    tier1OrchestrateJob = [
      "  detect:",
      "    name: Detect version bump on main or manual cut-beta",
      "    if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && inputs.action == 'cut-beta'))",
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 5",
      "    permissions:",
      "      contents: read",
      "    outputs:",
      "      should_run: ${{ steps.check.outputs.should_run }}",
      "    steps:",
      "      - name: Shallow checkout for version-bump detection",
      `        uses: actions/checkout@${checkoutSha} # v7.0.0`,
      "        with:",
      "          fetch-depth: 2",
      "          persist-credentials: false",
      "",
      "      - name: Check whether push to main bumped package version",
      "        id: check",
      "        env:",
      "          EVENT_NAME: ${{ github.event_name }}",
      `          PKG_PATH: ${pkgJsonPath}`,
      "        run: |",
      "          set -euo pipefail",
      '          if [ "$EVENT_NAME" != "push" ]; then',
      '            echo "should_run=true" >> "$GITHUB_OUTPUT"',
      "            exit 0",
      "          fi",
      '          CUR_VER="$(git show "HEAD:${PKG_PATH}" | node -e \'const p=JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(String(p.version || ""));\')"',
      '          PREV_VER=""',
      '          if git rev-parse --verify "HEAD~1^{commit}" >/dev/null 2>&1; then',
      '            PREV_VER="$(git show "HEAD~1:${PKG_PATH}" 2>/dev/null | node -e \'const s=require("fs").readFileSync(0,"utf8"); if (s.trim()) { const p=JSON.parse(s); process.stdout.write(String(p.version || "")); }\' || true)"',
      "          fi",
      '          if [ -n "$CUR_VER" ] && [ "$CUR_VER" != "$PREV_VER" ]; then',
      '            echo "should_run=true" >> "$GITHUB_OUTPUT"',
      "          else",
      '            echo "should_run=false" >> "$GITHUB_OUTPUT"',
      "          fi",
      "",
      "  orchestrate:",
      "    name: Reserve version on main merge or cut next beta",
      "    needs: [detect]",
      "    if: needs.detect.outputs.should_run == 'true'",
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 30",
      "    concurrency:",
      "      group: release-reservation-${{ github.repository }}",
      "      cancel-in-progress: false",
      "    permissions:",
      "      contents: read",
      "    steps:",
      "      - name: Checkout repository",
      `        uses: actions/checkout@${checkoutSha} # v7.0.0`,
      "        with:",
      "          fetch-depth: 0",
      "          persist-credentials: false",
      "",
      "      - name: Setup Node.js",
      `        uses: actions/setup-node@${setupNodeSha} # v7.0.0`,
      "        with:",
      `          node-version-file: ${nodeVersionFile}`,
      "          cache: npm",
      `          cache-dependency-path: ${cacheDepPath}`,
      "",
      "      - name: Install dependencies",
      `        working-directory: ${pluginDir}`,
      `        run: ${npmInstallCmd}`,
      "",
      "      - name: Build and verify package",
      `        working-directory: ${pluginDir}`,
      `        run: ${buildAndVerifyCmd}`,
      "",
      "      - name: Mint release GitHub App token",
      "        id: app-token",
      `        uses: actions/create-github-app-token@${appTokenSha} # v3.3.0`,
      "        with:",
      "          app-id: ${{ secrets.RELEASE_APP_ID }}",
      "          private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
      "          permission-contents: write",
      "",
      "      - name: Run Tier 1 reservation and beta tagging",
      `        uses: dinkuskit/.github/.github/actions/tier1-orchestrate@${toolkitSha}`,
      "        with:",
      "          action: ${{ github.event_name == 'push' && 'reserve-on-merge' || 'cut-beta' }}",
      "          release-token: ${{ steps.app-token.outputs.token }}",
      "          live-journeys-token: ${{ secrets.DINKUS_LIVE_JOURNEYS_TOKEN }}",
      "          beta-version: ${{ inputs.beta_version }}",
      "          fix-commit: ${{ inputs.fix_commit }}",
      "          reason: ${{ inputs.reason }}",
      `          state-branch: ${reservationBranch}`,
      `          wave-repository: ${waveRepository}`,
      `          wave-workflow: ${waveWorkflow}`,
      "",
    ].join("\n");

    tier1PromoteJob = [
      "  promote:",
      "    name: Promote verified beta to stable tag or abandon reservation",
      "    if: github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && (inputs.action == 'promote' || inputs.action == 'abandon')",
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 15",
      `    environment: ${promotionEnvironment}`,
      "    concurrency:",
      "      group: release-reservation-${{ github.repository }}",
      "      cancel-in-progress: false",
      "    permissions:",
      "      contents: read",
      "    steps:",
      "      - name: Checkout repository",
      `        uses: actions/checkout@${checkoutSha} # v7.0.0`,
      "        with:",
      "          fetch-depth: 0",
      "          persist-credentials: false",
      "",
      "      - name: Setup Node.js",
      `        uses: actions/setup-node@${setupNodeSha} # v7.0.0`,
      "        with:",
      `          node-version-file: ${nodeVersionFile}`,
      "",
      "      - name: Mint release GitHub App token",
      "        id: app-token",
      `        uses: actions/create-github-app-token@${appTokenSha} # v3.3.0`,
      "        with:",
      "          app-id: ${{ secrets.RELEASE_APP_ID }}",
      "          private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
      "          permission-contents: write",
      "",
      "      - name: Verify attested wave receipt, generation lock, and push stable tag",
      "        if: inputs.action == 'promote'",
      `        uses: dinkuskit/.github/.github/actions/tier1-promote@${toolkitSha}`,
      "        with:",
      "          beta-version: ${{ inputs.beta_version }}",
      "          wave-id: ${{ inputs.wave_id }}",
      "          release-token: ${{ steps.app-token.outputs.token }}",
      "          live-journeys-token: ${{ secrets.DINKUS_LIVE_JOURNEYS_TOKEN }}",
      `          state-branch: ${reservationBranch}`,
      `          wave-repository: ${waveRepository}`,
      `          wave-workflow: ${waveWorkflow}`,
      `          wave-state-branch: ${waveStateBranch}`,
      "",
      "      - name: Abandon active reservation with tombstone",
      "        if: inputs.action == 'abandon'",
      `        uses: dinkuskit/.github/.github/actions/tier1-orchestrate@${toolkitSha}`,
      "        with:",
      "          action: abandon",
      "          release-token: ${{ steps.app-token.outputs.token }}",
      "          live-journeys-token: ${{ secrets.DINKUS_LIVE_JOURNEYS_TOKEN }}",
      "          reviewed-pr: ${{ inputs.reviewed_pr }}",
      "          reason: ${{ inputs.reason }}",
      `          state-branch: ${reservationBranch}`,
      `          wave-repository: ${waveRepository}`,
      `          wave-workflow: ${waveWorkflow}`,
      "",
    ].join("\n");
  }

  let emdashPackJob = "";
  let emdashPublishJob = "";
  if (hasEmDash) {
    const em = repoConfig.emdash;
    const distDirLine = emdashDistDir !== "dist" ? `          dist-dir: ${emdashDistDir}\n` : "";
    const betaSlugLine = em.betaSlug ? `          beta-slug: ${em.betaSlug}\n` : "";
    const betaNameLine = em.betaName ? `          beta-name: "${em.betaName}"\n` : "";
    const reserveLine = em.reserveBudgetBytes
      ? `          reserve-budget-bytes: "${em.reserveBudgetBytes}"\n`
      : "";
    const packIf = isTier1
      ? "    if: startsWith(github.ref, 'refs/tags/v') && (github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && inputs.action == 'retry-publish'))"
      : "    if: startsWith(github.ref, 'refs/tags/v')";
    const buildAndVerifyCmd = formatBuildAndVerifyCommand(emdashBuildScript, emdashTestScript);

    emdashPackJob = [
      "  pack-emdash:",
      `    name: Build, test, and pack ${em.stableSlug} EmDash bundle`,
      packIf,
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 20",
      "    permissions:",
      "      contents: read",
      "    outputs:",
      "      version: ${{ steps.meta.outputs.version }}",
      "      release_mode: ${{ steps.meta.outputs.release_mode }}",
      "      artifact_name: ${{ steps.pack.outputs.artifact-name }}",
      "      bundle_name: ${{ steps.pack.outputs.bundle-name }}",
      "      bundle_sha256: ${{ steps.pack.outputs.bundle-sha256 }}",
      "      bundle_size: ${{ steps.pack.outputs.bundle-size }}",
      "      bundle_checksum: ${{ steps.pack.outputs.bundle-checksum }}",
      "      media_manifest_sha256: ${{ steps.pack.outputs.media-manifest-sha256 }}",
      "      publisher_did: ${{ steps.pack.outputs.publisher-did }}",
      "      selector: ${{ steps.pack.outputs.selector }}",
      "    steps:",
      "      - name: Checkout tagged commit",
      `        uses: actions/checkout@${checkoutSha} # v7.0.0`,
      "        with:",
      "          fetch-depth: 1",
      "          persist-credentials: false",
      "",
      "      - name: Setup Node.js",
      `        uses: actions/setup-node@${setupNodeSha} # v7.0.0`,
      "        with:",
      `          node-version-file: ${nodeVersionFile}`,
      "          cache: npm",
      `          cache-dependency-path: ${pluginDir === "." ? "package-lock.json" : `${pluginDir}/package-lock.json`}`,
      "",
      "      - name: Resolve release version and channel mode from tag",
      "        id: meta",
      "        env:",
      "          TAG_NAME: ${{ github.ref_name }}",
      `          ALLOW_BETA: "${supportsBeta ? "true" : "false"}"`,
      "        run: |",
      "          set -euo pipefail",
      '          VERSION="${TAG_NAME#v}"',
      '          if [[ "$VERSION" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then',
      '            MODE="stable"',
      '          elif [[ "$ALLOW_BETA" == "true" && "$VERSION" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+-beta\\.[0-9]+$ ]]; then',
      '            MODE="beta"',
      "          else",
      '            echo "::error::Unsupported release tag ${TAG_NAME}"',
      "            exit 1",
      "          fi",
      '          echo "version=${VERSION}" >> "$GITHUB_OUTPUT"',
      '          echo "release_mode=${MODE}" >> "$GITHUB_OUTPUT"',
      "",
      "      - name: Install dependencies",
      `        working-directory: ${pluginDir}`,
      `        run: ${npmInstallCmd}`,
      "",
      "      - name: Build and verify package",
      `        working-directory: ${pluginDir}`,
      `        run: ${buildAndVerifyCmd}`,
      "",
      "      - name: Pack EmDash release bundle and emit custody digests",
      "        id: pack",
      `        uses: dinkuskit/.github/.github/actions/emdash-pack@${toolkitSha}`,
      "        with:",
      `          working-directory: ${pluginDir}`,
      distDirLine.trimEnd(),
      `          slug: ${em.stableSlug}`,
      betaSlugLine.trimEnd(),
      `          plugin-name: "${em.stableName}"`,
      betaNameLine.trimEnd(),
      "          version: ${{ steps.meta.outputs.version }}",
      `          allow-beta: "${supportsBeta ? "true" : "false"}"`,
      `          restore-mcp-from-manifest: "${em.restoreMcpFromManifest ? "true" : "false"}"`,
      reserveLine.trimEnd(),
      `          artifact-retention-days: "${retentionDays}"`,
      "",
    ]
      .filter((line) => line !== "")
      .join("\n")
      .replace(/\n      - /g, "\n\n      - ") + "\n";

    emdashPublishJob = [
      "  publish-emdash:",
      `    name: Attest and publish ${em.stableSlug} to EmDash Registry`,
      "    needs: [pack-emdash]",
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 60",
      "    permissions:",
      "      contents: read",
      "      id-token: write",
      "      attestations: write",
      "    outputs:",
      "      status: ${{ steps.publish.outputs.status }}",
      "      state: ${{ steps.publish.outputs.state }}",
      "    steps:",
      "      - name: Verify pre-attestation bytes, attest, submit, and verify EmDash release",
      "        id: publish",
      `        uses: dinkuskit/.github/.github/actions/emdash-publish@${toolkitSha}`,
      "        with:",
      "          artifact-name: ${{ needs.pack-emdash.outputs.artifact_name }}",
      "          bundle-name: ${{ needs.pack-emdash.outputs.bundle_name }}",
      "          expected-bundle-sha256: ${{ needs.pack-emdash.outputs.bundle_sha256 }}",
      "          expected-bundle-size: ${{ needs.pack-emdash.outputs.bundle_size }}",
      "          expected-bundle-checksum: ${{ needs.pack-emdash.outputs.bundle_checksum }}",
      "          expected-media-manifest-sha256: ${{ needs.pack-emdash.outputs.media_manifest_sha256 }}",
      `          publisher-did: ${publisherDid}`,
      "          selector: ${{ needs.pack-emdash.outputs.selector }}",
      `          service-url: ${serviceUrl}`,
      '          wait-for-approval: "true"',
      "",
    ].join("\n");
  }

  let npmMetaJob = "";
  let npmPublishJob = "";
  if (hasNpm) {
    if (!hasEmDash) {
      npmMetaJob = [
        "  release-tag:",
        "    name: Resolve release version and channel mode from tag",
        "    if: startsWith(github.ref, 'refs/tags/v')",
        "    runs-on: ubuntu-24.04",
        "    timeout-minutes: 5",
        "    permissions:",
        "      contents: read",
        "    outputs:",
        "      version: ${{ steps.meta.outputs.version }}",
        "      release_mode: ${{ steps.meta.outputs.release_mode }}",
        "    steps:",
        "      - name: Parse version tag",
        "        id: meta",
        "        env:",
        "          TAG_NAME: ${{ github.ref_name }}",
        `          ALLOW_BETA: "${supportsBeta ? "true" : "false"}"`,
        "        run: |",
        "          set -euo pipefail",
        '          VERSION="${TAG_NAME#v}"',
        '          if [[ "$VERSION" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then',
        '            MODE="stable"',
        '          elif [[ "$ALLOW_BETA" == "true" && "$VERSION" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+-beta\\.[0-9]+$ ]]; then',
        '            MODE="beta"',
        "          else",
        '            echo "::error::Unsupported release tag ${TAG_NAME}"',
        "            exit 1",
        "          fi",
        '          echo "version=${VERSION}" >> "$GITHUB_OUTPUT"',
        '          echo "release_mode=${MODE}" >> "$GITHUB_OUTPUT"',
        "",
      ].join("\n");
    }

    const npmNeeds = hasEmDash ? "[pack-emdash, publish-emdash]" : "[release-tag]";
    const npmIf = hasEmDash
      ? "    if: needs.publish-emdash.outputs.state == 'matching' || needs.publish-emdash.outputs.status == 'published'\n"
      : "";
    const versionExpr = hasEmDash ? "${{ needs.pack-emdash.outputs.version }}" : "${{ needs.release-tag.outputs.version }}";
    const modeExpr = hasEmDash
      ? "${{ needs.pack-emdash.outputs.release_mode }}"
      : "${{ needs.release-tag.outputs.release_mode }}";

    const packageManagerLine =
      packageManager === "npm" ? "" : `      package_manager: ${packageManager}`;
    const buildScriptValue = buildScript === "" ? '""' : buildScript;
    const verifyScriptLine = verifyScript ? `      verify_script: ${verifyScript}` : "";

    npmPublishJob = [
      "  publish-npm:",
      `    name: Publish ${repoConfig.npmPackage} to npm (OIDC)`,
      `    needs: ${npmNeeds}`,
      npmIf.trimEnd(),
      `    uses: dinkuskit/.github/.github/workflows/npm-publish.yml@${toolkitSha}`,
      "    permissions:",
      "      contents: read",
      "      id-token: write",
      "    with:",
      `      version: ${versionExpr}`,
      `      release_mode: ${modeExpr}`,
      packageManagerLine,
      `      build_script: ${buildScriptValue}`,
      verifyScriptLine,
      `      node_version_file: ${nodeVersionFile}`,
      `      working_directory: ${pkgDir}`,
      "",
    ]
      .filter((line) => line !== "")
      .join("\n");
  }

  let tier1WaveEnqueueJob = "";
  if (isTier1 && hasEmDash && hasNpm) {
    tier1WaveEnqueueJob = [
      "",
      "  enqueue-wave:",
      `    name: Enqueue verified ${repoConfig.emdash.betaSlug} beta into live-journeys wave`,
      "    needs: [pack-emdash, publish-emdash, publish-npm]",
      "    if: needs.pack-emdash.outputs.release_mode == 'beta' && (needs.publish-emdash.outputs.state == 'matching' || needs.publish-emdash.outputs.status == 'published') && (needs.publish-npm.outputs.status == 'published' || needs.publish-npm.outputs.status == 'already-published')",
      "    runs-on: ubuntu-24.04",
      "    timeout-minutes: 10",
      "    permissions:",
      "      contents: read",
      "    steps:",
      "      - name: Checkout repository metadata",
      `        uses: actions/checkout@${checkoutSha} # v7.0.0`,
      "        with:",
      "          fetch-depth: 1",
      "          persist-credentials: false",
      "",
      "      - name: Setup Node.js",
      `        uses: actions/setup-node@${setupNodeSha} # v7.0.0`,
      "        with:",
      `          node-version-file: ${nodeVersionFile}`,
      "",
      "      - name: Enqueue dual-channel verified beta into live-journeys wave queue",
      `        uses: dinkuskit/.github/.github/actions/tier1-wave-enqueue@${toolkitSha}`,
      "        with:",
      "          version: ${{ needs.pack-emdash.outputs.version }}",
      "          source-sha: ${{ github.sha }}",
      "          bundle-sha256: ${{ needs.pack-emdash.outputs.bundle_sha256 }}",
      '          emdash-verified: "true"',
      '          npm-verified: "true"',
      "          live-journeys-token: ${{ secrets.DINKUS_LIVE_JOURNEYS_TOKEN }}",
      `          state-branch: ${reservationBranch}`,
      `          wave-repository: ${waveRepository}`,
      `          wave-workflow: ${waveWorkflow}`,
      "",
    ].join("\n");
  }

  let tier1PostReleaseJobs = "";
  if (isTier1 && hasEmDash && hasNpm && (postReleasePlayground || postReleaseDocsPlugin)) {
    const stableGateIf =
      "    if: needs.pack-emdash.outputs.release_mode == 'stable' && (needs.publish-emdash.outputs.state == 'matching' || needs.publish-emdash.outputs.status == 'published') && (needs.publish-npm.outputs.status == 'published' || needs.publish-npm.outputs.status == 'already-published')";
    const postJobs = [];
    if (postReleasePlayground) {
      postJobs.push(
        [
          "",
          "  playground-plugins:",
          "    name: Move the playground to this stable release",
          "    needs: [pack-emdash, publish-emdash, publish-npm]",
          stableGateIf,
          "    runs-on: ubuntu-24.04",
          "    timeout-minutes: 5",
          "    permissions: {}",
          "    steps:",
          "      - name: Mint release GitHub App token for template-store",
          "        id: app-token",
          "        continue-on-error: true",
          `        uses: actions/create-github-app-token@${appTokenSha} # v3.3.0`,
          "        with:",
          "          app-id: ${{ secrets.RELEASE_APP_ID }}",
          "          private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
          "          owner: dinkuskit",
          "          repositories: template-store",
          "          permission-actions: write",
          "",
          "      - name: Press Update playground plugins in dinkuskit/template-store",
          "        env:",
          "          GH_TOKEN: ${{ steps.app-token.outputs.token }}",
          `          RELEASE: ${repoConfig.emdash.stableSlug} \${{ needs.pack-emdash.outputs.version }}`,
          "        run: |",
          "          set -euo pipefail",
          '          if [ -z "$GH_TOKEN" ] || ! gh workflow run update-playground-plugins.yml --repo dinkuskit/template-store --ref main; then',
          '            echo "::warning title=Playground not moved::$RELEASE is published, but the release app could not press dinkuskit/template-store\'s Update playground plugins button. Press it by hand, and allow the release app on template-store."',
          "            exit 0",
          "          fi",
          "          {",
          '            echo "## Playground update started for $RELEASE"',
          '            echo "A PR moving the playground to the latest stable releases opens in dinkuskit/template-store: https://github.com/dinkuskit/template-store/actions/workflows/update-playground-plugins.yml"',
          '          } >> "$GITHUB_STEP_SUMMARY"',
          "",
        ].join("\n"),
      );
    }
    if (postReleaseDocsPlugin) {
      postJobs.push(
        [
          "",
          "  website-docs:",
          "    name: Publish the reference article to dinkuskit.com",
          "    needs: [pack-emdash, publish-emdash, publish-npm]",
          stableGateIf,
          "    runs-on: ubuntu-24.04",
          "    timeout-minutes: 5",
          "    permissions: {}",
          "    steps:",
          "      - name: Mint release GitHub App token for dinkuskit",
          "        id: app-token",
          "        continue-on-error: true",
          `        uses: actions/create-github-app-token@${appTokenSha} # v3.3.0`,
          "        with:",
          "          app-id: ${{ secrets.RELEASE_APP_ID }}",
          "          private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
          "          owner: dinkuskit",
          "          repositories: dinkuskit",
          "          permission-actions: write",
          "",
          "      - name: Press Docs from a plugin release in dinkuskit/dinkuskit",
          "        env:",
          "          GH_TOKEN: ${{ steps.app-token.outputs.token }}",
          `          DOCS_PLUGIN: ${postReleaseDocsPlugin}`,
          "          TAG: v${{ needs.pack-emdash.outputs.version }}",
          "        run: |",
          "          set -euo pipefail",
          '          if [ -z "$GH_TOKEN" ] || ! gh workflow run docs-plugin-release.yml --repo dinkuskit/dinkuskit --ref main -f plugin="$DOCS_PLUGIN" -f tag="$TAG"; then',
          '            echo "::warning title=Docs not published::$DOCS_PLUGIN $TAG is published, but the release app could not press dinkuskit/dinkuskit\'s Docs from a plugin release button. Press it by hand with plugin $DOCS_PLUGIN and tag $TAG, and allow the release app on dinkuskit."',
          "            exit 0",
          "          fi",
          "          {",
          '            echo "## Reference article publishing for $DOCS_PLUGIN $TAG"',
          '            echo "dinkuskit/dinkuskit copies docs/website/reference/${DOCS_PLUGIN}.md from $TAG and publishes it: https://github.com/dinkuskit/dinkuskit/actions/workflows/docs-plugin-release.yml"',
          '          } >> "$GITHUB_STEP_SUMMARY"',
          "",
        ].join("\n"),
      );
    }
    tier1PostReleaseJobs = postJobs.join("\n");
  }

  const jobsBlock = [
    tier1OrchestrateJob,
    tier1PromoteJob,
    emdashPackJob,
    emdashPublishJob,
    npmMetaJob,
    npmPublishJob,
    tier1WaveEnqueueJob,
    tier1PostReleaseJobs,
  ]
    .filter(Boolean)
    .join("\n")
    .trimEnd();

  const resolvedTemplatePath = isTier1 ? tier1TemplatePath : templatePath;
  const template = await readFile(resolvedTemplatePath, "utf8");
  return template
    .replaceAll("{{REPOSITORY}}", repository)
    .replaceAll("{{TIER}}", repoConfig.tier)
    .replaceAll("{{TOOLKIT_SHA}}", toolkitSha)
    .replaceAll("{{TAG_GLOB}}", tagGlob)
    .replaceAll("{{JOBS}}", jobsBlock);
}

/**
 * Checks a target repository checkout against the canonical template and drift rules:
 * 1. `.github/workflows/release.yml` must exactly match the rendered canonical template.
 * 2. None of the banned local release script copies may exist.
 * 3. No unpinned `uses: dinkuskit/.github/...` refs may exist in `release.yml`.
 */
export async function checkReleaseDrift({
  repository,
  toolkitSha,
  repoRoot,
  graphPath = join(TOOLKIT_ROOT, "release-graph.json"),
  templatePath = join(TOOLKIT_ROOT, "templates/release.yml.tmpl"),
}) {
  const resolvedRoot = resolve(repoRoot);
  const findings = [];

  const expectedWorkflow = await renderCanonicalReleaseWorkflow({
    repository,
    toolkitSha,
    graphPath,
    templatePath,
  });

  const workflowPath = join(resolvedRoot, ".github/workflows/release.yml");
  let actualWorkflow = null;
  try {
    actualWorkflow = await readFile(workflowPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      findings.push({
        code: "MISSING_RELEASE_WORKFLOW",
        file: ".github/workflows/release.yml",
        message: "Missing canonical .github/workflows/release.yml",
      });
    } else {
      throw error;
    }
  }

  if (actualWorkflow !== null) {
    if (actualWorkflow !== expectedWorkflow) {
      findings.push({
        code: "TEMPLATE_DRIFT",
        file: ".github/workflows/release.yml",
        message: `release.yml drifted from canonical template for ${repository} @ toolkit ${toolkitSha}`,
      });
    }
    const unpinnedMatch = actualWorkflow.match(/uses:\s*dinkuskit\/\.github\/[^\s@]+@(?!([0-9a-f]{40})\b)[^\s]+/g);
    if (unpinnedMatch) {
      findings.push({
        code: "UNPINNED_TOOLKIT_REF",
        file: ".github/workflows/release.yml",
        message: `Unpinned toolkit reference(s) found: ${unpinnedMatch.join(", ")}`,
      });
    }
  }

  for (const banned of BANNED_LOCAL_SCRIPTS) {
    const info = await stat(join(resolvedRoot, banned)).catch(() => null);
    if (info) {
      findings.push({
        code: "LOCAL_SCRIPT_COPY",
        file: banned,
        message: `Banned local release script copy "${banned}" must be deleted in favor of dinkuskit/.github composite actions`,
      });
    }
  }

  return {
    ok: findings.length === 0,
    repository,
    toolkitSha,
    findings,
    expectedWorkflow,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: "check",
    repository: undefined,
    toolkitSha: undefined,
    repoRoot: process.cwd(),
    graphPath: join(TOOLKIT_ROOT, "release-graph.json"),
    templatePath: join(TOOLKIT_ROOT, "templates/release.yml.tmpl"),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--check") opts.mode = "check";
    else if (arg === "--render") opts.mode = "render";
    else if (arg === "--repo") opts.repository = next();
    else if (arg === "--toolkit-sha") opts.toolkitSha = next();
    else if (arg === "--root-dir") opts.repoRoot = next();
    else if (arg === "--graph") opts.graphPath = next();
    else if (arg === "--template") opts.templatePath = next();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.repository || !opts.toolkitSha) {
    throw new Error("Usage: check-release-drift.mjs (--check|--render) --repo <owner/repo> --toolkit-sha <40-hex> [--root-dir <dir>]");
  }
  if (opts.mode === "render") {
    const rendered = await renderCanonicalReleaseWorkflow({
      repository: opts.repository,
      toolkitSha: opts.toolkitSha,
      graphPath: opts.graphPath,
      templatePath: opts.templatePath,
    });
    process.stdout.write(rendered);
  } else {
    const result = await checkReleaseDrift({
      repository: opts.repository,
      toolkitSha: opts.toolkitSha,
      repoRoot: opts.repoRoot,
      graphPath: opts.graphPath,
      templatePath: opts.templatePath,
    });
    if (!result.ok) {
      for (const finding of result.findings) {
        console.error(`::error file=${finding.file},title=${finding.code}::${finding.message}`);
      }
      process.exit(1);
    }
    console.log(`release-drift-check passed for ${opts.repository} @ toolkit ${opts.toolkitSha}`);
  }
}

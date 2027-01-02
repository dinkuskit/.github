import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLKIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FULL_SHA_RE = /^[0-9a-f]{40}$/;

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
  checkoutSha = "9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0",
  setupNodeSha = "820762786026740c76f36085b0efc47a31fe5020",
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

  const hasEmDash = repoConfig.channels.includes("emdash");
  const hasNpm = repoConfig.channels.includes("npm");
  const supportsBeta =
    repoConfig.tier === "tier1" ||
    Boolean(repoConfig.allowBeta) ||
    Boolean(repoConfig.emdash?.betaSlug);
  const tagGlob = supportsBeta ? '["v*.*.*"]' : '["v[0-9]+.[0-9]+.[0-9]+"]';
  const pluginDir = repoConfig.pluginDirectory || repoConfig.packageDirectory || ".";
  const pkgDir = repoConfig.packageDirectory || ".";
  const packageManager = repoConfig.packageManager || "npm";
  if (packageManager !== "npm" && packageManager !== "pnpm") {
    throw new Error(`Unsupported packageManager "${packageManager}" for "${repository}"`);
  }
  const buildScript = repoConfig.buildScript ?? "build";
  const verifyScript = repoConfig.verifyScript || "";
  const nodeVersionFile = repoConfig.nodeVersionFile || graph.defaultNodeVersionFile || ".nvmrc";
  const retentionDays = String(graph.artifactRetentionDays || 14);
  const publisherDid = repoConfig.emdash?.publisherDid || graph.defaultPublisherDid;
  const serviceUrl = repoConfig.emdash?.serviceUrl || graph.defaultEmDashServiceUrl;

  let emdashPackJob = "";
  let emdashPublishJob = "";
  if (hasEmDash) {
    const em = repoConfig.emdash;
    const betaSlugLine = em.betaSlug ? `          beta-slug: ${em.betaSlug}\n` : "";
    const betaNameLine = em.betaName ? `          beta-name: "${em.betaName}"\n` : "";
    const reserveLine = em.reserveBudgetBytes
      ? `          reserve-budget-bytes: "${em.reserveBudgetBytes}"\n`
      : "";
    emdashPackJob = [
      "  pack-emdash:",
      `    name: Build, test, and pack ${em.stableSlug} EmDash bundle`,
      "    if: startsWith(github.ref, 'refs/tags/v')",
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
      "        run: npm ci --ignore-scripts --no-audit --no-fund",
      "",
      "      - name: Build and verify package",
      `        working-directory: ${pluginDir}`,
      `        run: ${buildScript ? `npm run ${buildScript} && npm test` : "npm test"}`,
      "",
      "      - name: Pack EmDash release bundle and emit custody digests",
      "        id: pack",
      `        uses: dinkuskit/.github/.github/actions/emdash-pack@${toolkitSha}`,
      "        with:",
      `          working-directory: ${pluginDir}`,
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

  const jobsBlock = [emdashPackJob, emdashPublishJob, npmMetaJob, npmPublishJob]
    .filter(Boolean)
    .join("\n")
    .trimEnd();

  const template = await readFile(templatePath, "utf8");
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

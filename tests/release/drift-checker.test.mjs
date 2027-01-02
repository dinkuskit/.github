import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BANNED_LOCAL_SCRIPTS,
  checkReleaseDrift,
  loadReleaseGraph,
  renderCanonicalReleaseWorkflow,
} from "../../scripts/release/check-release-drift.mjs";

const TOOLKIT_SHA = "1b1e99ef7b68b84ad34db8780ce6c7a9e0b22eb1";

test("release-graph.json declares all core Tier 1, Tier 2, canvas plugin subdir, and starter entries", async () => {
  const graph = await loadReleaseGraph();
  for (const repo of [
    "dinkuskit/commerce",
    "dinkuskit/payments",
    "dinkuskit/inventory",
    "dinkuskit/ship",
    "dinkuskit/coupons",
    "dinkuskit/canvas",
    "dinkuskit/host",
    "dinkuskit/create",
    "dinkuskit/template-store",
  ]) {
    assert.ok(graph.repositories[repo], `missing ${repo} in release-graph.json`);
  }
  assert.equal(graph.repositories["dinkuskit/canvas"].pluginDirectory, "plugin");
});

test("canonical template enforces read-only pack, clean-runner publish, canvas plugin dir, and npm-only repos", async () => {
  const commerceYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/commerce",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.match(commerceYml, /pack-emdash:/);
  assert.match(commerceYml, /publish-emdash:/);
  assert.match(commerceYml, /publish-npm:/);
  assert.match(commerceYml, /reserve-budget-bytes: "122880"/);
  // publish-emdash MUST NOT check out the repository (clean runner D5 invariant)
  const publishEmDashSection = commerceYml.split("  publish-emdash:")[1].split("  publish-npm:")[0];
  assert.doesNotMatch(publishEmDashSection, /actions\/checkout/);
  assert.match(publishEmDashSection, /expected-bundle-sha256:/);

  // Canvas uses `plugin` working-directory with distinct emdash.buildScript/testScript while root npm publish has empty build_script
  const canvasYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/canvas",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.match(canvasYml, /working-directory: plugin/);
  assert.match(canvasYml, /cache-dependency-path: plugin\/package-lock\.json/);
  assert.match(canvasYml, /run: npm run build && npm run typecheck/);
  const canvasNpmSection = canvasYml.split("  publish-npm:")[1];
  assert.match(canvasNpmSection, /build_script: ""/);
  assert.match(canvasNpmSection, /working_directory: \./);

  // Tier 1 (inventory, commerce, payments, ship) renders lossless detect -> orchestrate, promotion gate, clean-runner publish, blank-env npm, and wave enqueue
  const inventoryYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/inventory",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.match(inventoryYml, /branches: \[main\]/);
  // Push to main keys workflow concurrency on github.sha so rapid non-bump pushes never evict a Version PR
  assert.match(
    inventoryYml,
    /group: release-\$\{\{ github\.repository \}\}-\$\{\{ github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && github\.sha \|\| github\.ref \}\}/,
  );
  assert.match(inventoryYml, /  detect:/);
  const detectSection = inventoryYml.split("  detect:")[1].split("  orchestrate:")[0];
  assert.match(detectSection, /fetch-depth: 2/);
  assert.doesNotMatch(detectSection, /concurrency:/);
  const orchestrateSection = inventoryYml.split("  orchestrate:")[1].split("  promote:")[0];
  assert.match(orchestrateSection, /needs: \[detect\]/);
  assert.match(orchestrateSection, /if: needs\.detect\.outputs\.should_run == 'true'/);
  assert.match(orchestrateSection, /group: release-reservation-\$\{\{ github\.repository \}\}/);
  assert.match(inventoryYml, /tier1-orchestrate@/);
  assert.match(inventoryYml, /promote:/);
  assert.match(inventoryYml, /environment: release-promotion/);
  assert.match(inventoryYml, /tier1-promote@/);
  assert.match(inventoryYml, /enqueue-wave:/);
  assert.match(inventoryYml, /tier1-wave-enqueue@/);
  // publish-npm MUST keep blank environment for npm OIDC Trusted Publishing
  const inventoryNpmSection = inventoryYml.split("  publish-npm:")[1].split("  enqueue-wave:")[0];
  assert.doesNotMatch(inventoryNpmSection, /environment:/);
  // enqueue-wave MUST wait for both publish-emdash AND publish-npm
  const inventoryWaveSection = inventoryYml.split("  enqueue-wave:")[1];
  assert.match(inventoryWaveSection, /needs: \[pack-emdash, publish-emdash, publish-npm\]/);
  assert.match(inventoryWaveSection, /needs\.publish-npm\.outputs\.status == 'published'/);

  // tier1-promote MUST require live-journeys-token for private dinkuskit/live-journeys receipt fetch & attestation verify
  const tier1PromoteAction = await readFile(
    new URL("../../.github/actions/tier1-promote/action.yml", import.meta.url),
    "utf8",
  );
  assert.match(tier1PromoteAction, /live-journeys-token:[\s\S]*?required: true/);
  assert.match(tier1PromoteAction, /GH_TOKEN: \$\{\{ inputs\.live-journeys-token \}\}/);
  assert.doesNotMatch(tier1PromoteAction, /GH_TOKEN: \$\{\{ github\.token \}\}/);

  // inventory omits postRelease and dist-dir and keeps --ignore-scripts
  assert.doesNotMatch(inventoryYml, /playground-plugins:/);
  assert.doesNotMatch(inventoryYml, /website-docs:/);
  assert.doesNotMatch(inventoryYml, /dist-dir:/);
  assert.match(inventoryYml, /npm ci --ignore-scripts --no-audit --no-fund/);

  // commerce uses installIgnoreScripts: false (better-sqlite3), dist-dir: dist/sandbox, and stable-only postRelease hooks
  assert.match(commerceYml, /dist-dir: dist\/sandbox/);
  assert.doesNotMatch(commerceYml, /npm ci --ignore-scripts/);
  assert.match(commerceYml, /run: npm ci --no-audit --no-fund/);
  assert.match(commerceYml, /  playground-plugins:/);
  assert.match(commerceYml, /  website-docs:/);
  assert.match(commerceYml, /DOCS_PLUGIN: commerce/);
  const commercePostSection = commerceYml.split("  playground-plugins:")[1];
  assert.match(commercePostSection, /needs\.pack-emdash\.outputs\.release_mode == 'stable'/);

  // payments uses dist-dir: dist/sandbox, keeps --ignore-scripts, and includes stable-only postRelease hooks
  const paymentsYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/payments",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.match(paymentsYml, /dist-dir: dist\/sandbox/);
  assert.match(paymentsYml, /npm ci --ignore-scripts --no-audit --no-fund/);
  assert.match(paymentsYml, /  playground-plugins:/);
  assert.match(paymentsYml, /DOCS_PLUGIN: payments/);

  // ship keeps default dist dir (omits dist-dir) and includes stable-only postRelease hooks
  const shipYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/ship",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.doesNotMatch(shipYml, /dist-dir:/);
  assert.match(shipYml, /  playground-plugins:/);
  assert.match(shipYml, /DOCS_PLUGIN: ship/);

  // npm-only pnpm repo (host) has no EmDash pack/publish jobs and passes pnpm + verify_script + beta tags
  const hostYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/host",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.doesNotMatch(hostYml, /pack-emdash:/);
  assert.match(hostYml, /tags: \["v\*\.\*\.\*"\]/);
  assert.match(hostYml, /ALLOW_BETA: "true"/);
  assert.match(hostYml, /release-tag:/);
  assert.match(hostYml, /publish-npm:/);
  assert.match(hostYml, /package_manager: pnpm/);
  assert.match(hostYml, /build_script: build/);
  assert.match(hostYml, /verify_script: verify:consumer/);

  // npm-only repo with no build script (courier) renders explicit empty build_script and omits default package_manager
  const courierYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/courier",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.doesNotMatch(courierYml, /pack-emdash:/);
  assert.doesNotMatch(courierYml, /package_manager:/);
  assert.doesNotMatch(courierYml, /verify_script:/);
  assert.match(courierYml, /tags: \["v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+"\]/);
  assert.match(courierYml, /build_script: ""/);

  // npm-only repo preserving beta-tag publishing (create) renders v*.*.* and ALLOW_BETA: "true"
  const createYml = await renderCanonicalReleaseWorkflow({
    repository: "dinkuskit/create",
    toolkitSha: TOOLKIT_SHA,
  });
  assert.doesNotMatch(createYml, /pack-emdash:/);
  assert.match(createYml, /tags: \["v\*\.\*\.\*"\]/);
  assert.match(createYml, /ALLOW_BETA: "true"/);
  assert.match(createYml, /build_script: build/);
});

test("checkReleaseDrift passes on clean canonical repo and fails closed on drift, unpinned refs, or banned scripts", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "drift-repo-"));
  try {
    await mkdir(join(repoDir, ".github/workflows"), { recursive: true });
    const canonical = await renderCanonicalReleaseWorkflow({
      repository: "dinkuskit/coupons",
      toolkitSha: TOOLKIT_SHA,
    });
    await writeFile(join(repoDir, ".github/workflows/release.yml"), canonical, "utf8");

    // 1. Clean repo passes
    const clean = await checkReleaseDrift({
      repository: "dinkuskit/coupons",
      toolkitSha: TOOLKIT_SHA,
      repoRoot: repoDir,
    });
    assert.equal(clean.ok, true);
    assert.deepEqual(clean.findings, []);

    // 2. Local banned script copy fails closed
    await mkdir(join(repoDir, ".github/scripts"), { recursive: true });
    await writeFile(join(repoDir, BANNED_LOCAL_SCRIPTS[0]), "// legacy copy\n", "utf8");
    const withCopy = await checkReleaseDrift({
      repository: "dinkuskit/coupons",
      toolkitSha: TOOLKIT_SHA,
      repoRoot: repoDir,
    });
    assert.equal(withCopy.ok, false);
    assert.ok(withCopy.findings.some((f) => f.code === "LOCAL_SCRIPT_COPY"));
    await rm(join(repoDir, BANNED_LOCAL_SCRIPTS[0]));

    // 3. Template drift + unpinned @main ref fails closed
    await writeFile(
      join(repoDir, ".github/workflows/release.yml"),
      canonical.replaceAll(TOOLKIT_SHA, "main"),
      "utf8",
    );
    const drifted = await checkReleaseDrift({
      repository: "dinkuskit/coupons",
      toolkitSha: TOOLKIT_SHA,
      repoRoot: repoDir,
    });
    assert.equal(drifted.ok, false);
    assert.ok(drifted.findings.some((f) => f.code === "TEMPLATE_DRIFT"));
    assert.ok(drifted.findings.some((f) => f.code === "UNPINNED_TOOLKIT_REF"));
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("rendered canonical workflows pass actionlint syntax validation when actionlint is available", async (t) => {
  let actionlintBin = null;
  try {
    actionlintBin = execFileSync("which", ["actionlint"], { encoding: "utf8" }).trim();
  } catch {
    t.skip("actionlint is not installed in this environment");
    return;
  }

  const tmp = await mkdtemp(join(tmpdir(), "actionlint-render-"));
  try {
    await mkdir(join(tmp, ".github/workflows"), { recursive: true });
    for (const repo of [
      "dinkuskit/commerce",
      "dinkuskit/payments",
      "dinkuskit/inventory",
      "dinkuskit/ship",
      "dinkuskit/coupons",
      "dinkuskit/canvas",
      "dinkuskit/courier",
      "dinkuskit/host",
      "dinkuskit/create",
    ]) {
      const yml = await renderCanonicalReleaseWorkflow({ repository: repo, toolkitSha: TOOLKIT_SHA });
      const filename = `${repo.replace("/", "__")}.yml`;
      const wfPath = join(tmp, ".github/workflows", filename);
      await writeFile(wfPath, yml, "utf8");
      execFileSync(actionlintBin, [wfPath], { stdio: "pipe" });
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("renderCanonicalReleaseWorkflow fails closed on unsafe emdash.testScript or emdash.buildScript", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "bad-script-graph-"));
  try {
    const graphPath = join(tmp, "release-graph.json");
    await writeFile(
      graphPath,
      JSON.stringify({
        schema: 1,
        defaultPublisherDid: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        defaultEmDashServiceUrl: "https://releases.emdashcms.com",
        repositories: {
          "dinkuskit/example": {
            tier: "tier2",
            packageDirectory: ".",
            npmPackage: "@dinkuskit/example",
            buildScript: "",
            channels: ["emdash", "npm"],
            emdash: {
              stableSlug: "dinkus-example",
              stableName: "DinkusKit Example",
              buildScript: "build",
              testScript: "test; rm -rf /",
            },
          },
        },
      }),
      "utf8",
    );
    await assert.rejects(
      () =>
        renderCanonicalReleaseWorkflow({
          repository: "dinkuskit/example",
          toolkitSha: TOOLKIT_SHA,
          graphPath,
        }),
      /Invalid emdash\.testScript/,
    );

    // Unsafe distDir and websiteDocsPlugin must also fail closed
    await writeFile(
      graphPath,
      JSON.stringify({
        schema: 1,
        defaultPublisherDid: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        defaultEmDashServiceUrl: "https://releases.emdashcms.com",
        repositories: {
          "dinkuskit/example": {
            tier: "tier1",
            packageDirectory: ".",
            npmPackage: "@dinkuskit/example",
            channels: ["emdash", "npm"],
            emdash: {
              stableSlug: "dinkus-example",
              betaSlug: "dinkus-example-beta",
              stableName: "DinkusKit Example",
              distDir: "../escape",
            },
          },
        },
      }),
      "utf8",
    );
    await assert.rejects(
      () => renderCanonicalReleaseWorkflow({ repository: "dinkuskit/example", toolkitSha: TOOLKIT_SHA, graphPath }),
      /Invalid emdash\.distDir/,
    );

    await writeFile(
      graphPath,
      JSON.stringify({
        schema: 1,
        defaultPublisherDid: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        defaultEmDashServiceUrl: "https://releases.emdashcms.com",
        repositories: {
          "dinkuskit/example": {
            tier: "tier1",
            packageDirectory: ".",
            npmPackage: "@dinkuskit/example",
            channels: ["emdash", "npm"],
            emdash: {
              stableSlug: "dinkus-example",
              betaSlug: "dinkus-example-beta",
              stableName: "DinkusKit Example",
            },
            postRelease: {
              websiteDocsPlugin: "ship; rm -rf /",
            },
          },
        },
      }),
      "utf8",
    );
    await assert.rejects(
      () => renderCanonicalReleaseWorkflow({ repository: "dinkuskit/example", toolkitSha: TOOLKIT_SHA, graphPath }),
      /Invalid postRelease\.websiteDocsPlugin/,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("renderCanonicalReleaseWorkflow fails closed on unsupported packageManager", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "bad-pm-graph-"));
  try {
    const graphPath = join(tmp, "release-graph.json");
    await writeFile(
      graphPath,
      JSON.stringify({
        schema: 1,
        repositories: {
          "dinkuskit/example": {
            tier: "tier2",
            packageDirectory: ".",
            npmPackage: "@dinkuskit/example",
            packageManager: "yarn",
            channels: ["npm"],
          },
        },
      }),
      "utf8",
    );
    await assert.rejects(
      () =>
        renderCanonicalReleaseWorkflow({
          repository: "dinkuskit/example",
          toolkitSha: TOOLKIT_SHA,
          graphPath,
        }),
      /Unsupported packageManager "yarn"/,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

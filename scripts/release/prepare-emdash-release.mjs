import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  appendGithubOutputs,
  compareSemver,
  computeMediaManifestDigest,
  computePackageChecksum,
  computeSha256Hex,
  confinedPath,
  parseJsonc,
  parseSelector,
  parseSemver,
} from "./manifest.mjs";

export const DEFAULT_MAX_PLUGIN_BYTES = 131_072;

export async function confinedReleaseDir(rootDir, outDir) {
  return confinedPath(rootDir, outDir, { allowMissingTail: true });
}

async function copyOptionalDirectory(sourceRoot, targetRoot, directory, required) {
  const sourcePath = resolve(sourceRoot, directory);
  const info = await stat(sourcePath).catch(() => null);
  if (!info?.isDirectory()) {
    if (required) throw new Error(`Missing required listing directory: ${directory}`);
    return false;
  }
  await mkdir(dirname(join(targetRoot, directory)), { recursive: true });
  await cp(sourcePath, join(targetRoot, directory), { recursive: true });
  return true;
}

function collectDeclaredManifestFiles(pluginConfig) {
  const files = [];
  const sections = pluginConfig.sections;
  if (sections && typeof sections === "object") {
    for (const entry of Object.values(sections)) {
      if (typeof entry?.file === "string" && entry.file.trim()) {
        files.push(entry.file.trim());
      }
    }
  }
  const artifacts = pluginConfig.release?.artifacts ?? {};
  if (typeof artifacts.icon?.file === "string" && artifacts.icon.file.trim()) {
    files.push(artifacts.icon.file.trim());
  }
  if (typeof artifacts.banner?.file === "string" && artifacts.banner.file.trim()) {
    files.push(artifacts.banner.file.trim());
  }
  if (Array.isArray(artifacts.screenshots)) {
    for (const shot of artifacts.screenshots) {
      if (typeof shot?.file === "string" && shot.file.trim()) {
        files.push(shot.file.trim());
      }
    }
  }
  return [...new Set(files)];
}

async function copyConfinedFiles(sourceRoot, targetRoot, relFiles) {
  for (const relFile of relFiles) {
    const src = await confinedPath(sourceRoot, relFile, { expectFile: true });
    const dst = await confinedPath(targetRoot, relFile, { allowMissingTail: true });
    await mkdir(dirname(dst), { recursive: true });
    await copyFile(src, dst);
  }
}

function defaultRunPluginCli({ cliPath, selector, tempDir, receiptPath }) {
  execFileSync(
    process.execPath,
    [cliPath, "release", "prepare", selector, "--dir", tempDir, "--out-dir", ".emdash-release"],
    {
      cwd: tempDir,
      env: { ...process.env, GITHUB_OUTPUT: receiptPath },
      stdio: "inherit",
    },
  );
}

/**
 * Prepares an EmDash Registry release bundle inside an isolated temp staging directory
 * so beta version/slug stamping never mutates the checked-out repository tree.
 *
 * Emits both legacy outputs (`bundle-file`, `package-slug`, `version`, `publisher-did`, `selector`)
 * and trusted pre-attestation custody outputs (`bundle-name`, `bundle-sha256`, `bundle-size`,
 * `bundle-checksum`, `media-manifest-sha256`).
 */
export async function prepareEmDashRelease({
  rootDir,
  outDir = ".emdash-release",
  distDir = "dist",
  version: requestedVersion,
  slug: requestedSlug,
  betaSlug,
  name: requestedName,
  betaName,
  allowBeta = false,
  requireListingDocs = false,
  restoreMcpFromManifest = false,
  maxPluginBytes = DEFAULT_MAX_PLUGIN_BYTES,
  reserveBudgetBytes = null,
  cliPath,
  githubOutput,
  runPluginCli = defaultRunPluginCli,
}) {
  const resolvedRoot = resolve(rootDir);
  const releaseDir = await confinedReleaseDir(resolvedRoot, outDir);

  const rootPackage = JSON.parse(await readFile(resolve(resolvedRoot, "package.json"), "utf8"));
  const pluginConfig = parseJsonc(await readFile(resolve(resolvedRoot, "emdash-plugin.jsonc"), "utf8"));

  const normalizedDistDir = String(distDir || "dist").replace(/\/+$/, "");
  const resolvedDistDir = await confinedPath(resolvedRoot, normalizedDistDir, { allowMissingTail: true });
  const builtPluginRel = `${normalizedDistDir}/plugin.mjs`;
  const builtManifestRel = `${normalizedDistDir}/manifest.json`;

  const builtPluginPath = await confinedPath(resolvedRoot, builtPluginRel, { expectFile: true }).catch((err) => {
    // Preserve clear build-first message when the dist artifact simply hasn't been built yet,
    // while failing closed on path escapes / symlinks.
    const candidate = resolve(resolvedRoot, builtPluginRel);
    if (!candidate.startsWith(`${resolvedDistDir}/`) && candidate !== resolvedDistDir) throw err;
    return null;
  });
  const pluginStats = builtPluginPath ? await stat(builtPluginPath).catch(() => null) : null;
  if (!pluginStats?.isFile()) {
    throw new Error(
      `Missing ${builtPluginRel}. Run the package build before preparing the EmDash Registry release bundle.`,
    );
  }
  if (pluginStats.size >= maxPluginBytes) {
    throw new Error(
      `${builtPluginRel} is ${pluginStats.size} bytes, which exceeds the ${maxPluginBytes}-byte EmDash Registry limit.`,
    );
  }
  if (reserveBudgetBytes !== null && pluginStats.size > reserveBudgetBytes) {
    throw new Error(
      `${builtPluginRel} is ${pluginStats.size} bytes, which exceeds the configured ${reserveBudgetBytes}-byte release reserve budget.`,
    );
  }

  const builtManifestPath = await confinedPath(resolvedRoot, builtManifestRel, { expectFile: true });
  const builtManifest = JSON.parse(await readFile(builtManifestPath, "utf8"));
  const releaseVersion = (requestedVersion || rootPackage.version || "").trim();
  const parsed = parseSemver(releaseVersion);
  if (!parsed) {
    throw new Error(`Invalid release version "${releaseVersion}". Expected X.Y.Z or X.Y.Z-beta.N.`);
  }

  // Enforce version sync between package.json, package-lock.json (when present), and dist/manifest.json.
  if (builtManifest.version !== rootPackage.version) {
    throw new Error(
      `Built manifest version (${builtManifest.version}) does not match package.json (${rootPackage.version}). Rebuild before packing.`,
    );
  }
  const lockfilePath = resolve(resolvedRoot, "package-lock.json");
  const lockStats = await stat(lockfilePath).catch(() => null);
  if (lockStats?.isFile()) {
    const lockfile = JSON.parse(await readFile(lockfilePath, "utf8"));
    const lockVersion = lockfile.packages?.[""]?.version ?? lockfile.version;
    if (lockVersion && lockVersion !== rootPackage.version) {
      throw new Error(
        `package-lock.json version (${lockVersion}) does not match package.json (${rootPackage.version}).`,
      );
    }
  }

  const isBeta = parsed.releaseMode === "beta";
  if (isBeta && !allowBeta && !betaSlug) {
    throw new Error(
      `Beta release "${releaseVersion}" is not enabled for ${pluginConfig.slug || rootPackage.name}.`,
    );
  }
  if (!isBeta && releaseVersion !== rootPackage.version) {
    throw new Error(
      `Stable release version "${releaseVersion}" must match package.json version "${rootPackage.version}".`,
    );
  }
  if (isBeta && parseSemver(rootPackage.version) && compareSemver(parsed.baseVersion, rootPackage.version) < 0) {
    throw new Error(
      `Beta base version "${parsed.baseVersion}" cannot be lower than package.json version "${rootPackage.version}".`,
    );
  }

  const stableSlug = pluginConfig.slug;
  if (!stableSlug || typeof stableSlug !== "string") {
    throw new Error("emdash-plugin.jsonc is missing a valid slug.");
  }
  const expectedSlug = isBeta ? betaSlug || `${stableSlug}-beta` : stableSlug;
  const releaseSlug = (requestedSlug || expectedSlug).trim();
  if (releaseSlug !== expectedSlug) {
    throw new Error(
      `Release slug "${releaseSlug}" does not match version "${releaseVersion}" (expected "${expectedSlug}").`,
    );
  }

  const stableDisplayName = pluginConfig.name || releaseSlug;
  const releaseName = (requestedName || (isBeta ? betaName || `${stableDisplayName} (Beta)` : stableDisplayName)).trim();
  const selector = `${releaseSlug}@${releaseVersion}`;

  const stagedPluginConfig = {
    ...pluginConfig,
    slug: releaseSlug,
    name: releaseName,
    version: releaseVersion,
  };

  const stagedPackageJson = {
    name: rootPackage.name,
    version: releaseVersion,
    description: rootPackage.description,
    type: "module",
    license: rootPackage.license,
    repository: rootPackage.repository,
  };

  const tempDir = await mkdtemp(join(await realpath(tmpdir()), "emdash-release-"));
  try {
    await mkdir(join(tempDir, "src"), { recursive: true });
    if (restoreMcpFromManifest && Array.isArray(builtManifest.mcp?.tools)) {
      const tools = Object.fromEntries(
        builtManifest.mcp.tools.map(({ name, description, route, destructive, inputSchema, outputSchema }) => [
          name,
          { description, route, destructive, input: inputSchema, output: outputSchema },
        ]),
      );
      await copyFile(builtPluginPath, join(tempDir, "src/backend.mjs"));
      await writeFile(
        join(tempDir, "src/plugin.ts"),
        `import backend from "./backend.mjs";\nexport default { ...backend, mcp: ${JSON.stringify({ tools })} };\n`,
        "utf8",
      );
    } else {
      await copyFile(builtPluginPath, join(tempDir, "src/plugin.ts"));
    }

    const declaredManifestFiles = collectDeclaredManifestFiles(pluginConfig);
    await copyConfinedFiles(resolvedRoot, tempDir, declaredManifestFiles);
    const hasListingDocs = await copyOptionalDirectory(resolvedRoot, tempDir, "docs/registry-listing", requireListingDocs);
    const hasListingAssets = await copyOptionalDirectory(resolvedRoot, tempDir, "assets/listing", false);

    for (const filename of ["README.md", "LICENSE"]) {
      const sourcePath = resolve(resolvedRoot, filename);
      const info = await stat(sourcePath).catch(() => null);
      if (info?.isFile()) {
        await copyFile(sourcePath, join(tempDir, filename));
      }
    }

    await writeFile(
      join(tempDir, "emdash-plugin.jsonc"),
      `${JSON.stringify(stagedPluginConfig, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      join(tempDir, "package.json"),
      `${JSON.stringify(stagedPackageJson, null, 2)}\n`,
      "utf8",
    );

    const receiptPath = join(tempDir, "github-output");
    const resolvedCliPath = cliPath
      ? resolve(cliPath)
      : resolve(resolvedRoot, "node_modules/@emdash-cms/plugin-cli/dist/index.mjs");

    runPluginCli({
      cliPath: resolvedCliPath,
      selector,
      tempDir,
      receiptPath,
      expectedBundleRel: `.emdash-release/${releaseSlug}-${releaseVersion}.tar.gz`,
      stagedPluginConfig,
    });

    const receiptLines = (await readFile(receiptPath, "utf8")).trim().split("\n").filter(Boolean);
    const fields = Object.fromEntries(
      receiptLines.map((line) => {
        const separator = line.indexOf("=");
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
    );

    const expectedBundle = `.emdash-release/${releaseSlug}-${releaseVersion}.tar.gz`;
    if (
      fields["package-slug"] !== releaseSlug ||
      fields.version !== releaseVersion ||
      fields["publisher-did"] !== pluginConfig.publisher ||
      fields["plugin-directory"] !== "." ||
      fields["bundle-file"] !== expectedBundle
    ) {
      throw new Error("Official EmDash release preparation returned unexpected metadata.");
    }

    await rm(releaseDir, { recursive: true, force: true });
    await mkdir(releaseDir, { recursive: true });
    await copyConfinedFiles(tempDir, releaseDir, declaredManifestFiles);
    if (hasListingDocs) {
      await copyOptionalDirectory(tempDir, releaseDir, "docs/registry-listing", true);
    }
    if (hasListingAssets) {
      await copyOptionalDirectory(tempDir, releaseDir, "assets/listing", true);
    }

    const bundleFilename = basename(expectedBundle);
    const outputBundlePath = resolve(releaseDir, bundleFilename);
    await copyFile(join(tempDir, expectedBundle), outputBundlePath);
    await writeFile(
      resolve(releaseDir, "emdash-plugin.jsonc"),
      `${JSON.stringify(stagedPluginConfig, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      resolve(releaseDir, "package.json"),
      `${JSON.stringify(stagedPackageJson, null, 2)}\n`,
      "utf8",
    );

    const bundleBytes = await readFile(outputBundlePath);
    const bundleSha256 = computeSha256Hex(bundleBytes);
    const bundleChecksum = computePackageChecksum(bundleBytes);
    const mediaDigest = await computeMediaManifestDigest(releaseDir);

    const outputs = {
      ...fields,
      "bundle-file": outputBundlePath,
      "bundle-name": bundleFilename,
      "bundle-sha256": bundleSha256,
      "bundle-size": String(bundleBytes.byteLength),
      "bundle-checksum": bundleChecksum,
      "media-manifest-sha256": mediaDigest.digest,
      selector,
      "release-mode": parsed.releaseMode,
    };

    if (githubOutput) {
      await appendGithubOutputs(githubOutput, outputs);
    }

    return {
      releaseDir,
      bundlePath: outputBundlePath,
      bundleName: bundleFilename,
      bundleSha256,
      bundleSize: bundleBytes.byteLength,
      bundleChecksum,
      mediaManifestSha256: mediaDigest.digest,
      builtPluginBytes: pluginStats.size,
      selector,
      slug: releaseSlug,
      version: releaseVersion,
      releaseMode: parsed.releaseMode,
      publisherDid: pluginConfig.publisher,
      outputs,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const options = {
    rootDir: process.cwd(),
    outDir: ".emdash-release",
    distDir: "dist",
    version: undefined,
    slug: undefined,
    betaSlug: undefined,
    name: undefined,
    betaName: undefined,
    selector: undefined,
    allowBeta: false,
    requireListingDocs: false,
    restoreMcpFromManifest: false,
    maxPluginBytes: DEFAULT_MAX_PLUGIN_BYTES,
    reserveBudgetBytes: null,
    cliPath: undefined,
    githubOutput: process.env.GITHUB_OUTPUT,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--root-dir") options.rootDir = next();
    else if (arg === "--out-dir") options.outDir = next();
    else if (arg === "--dist-dir") options.distDir = next();
    else if (arg === "--version") options.version = next();
    else if (arg === "--slug") options.slug = next();
    else if (arg === "--beta-slug") options.betaSlug = next();
    else if (arg === "--name") options.name = next();
    else if (arg === "--beta-name") options.betaName = next();
    else if (arg === "--allow-beta") options.allowBeta = true;
    else if (arg === "--require-listing-docs") options.requireListingDocs = true;
    else if (arg === "--restore-mcp-from-manifest") options.restoreMcpFromManifest = true;
    else if (arg === "--max-plugin-bytes") options.maxPluginBytes = Number.parseInt(next(), 10);
    else if (arg === "--reserve-budget-bytes") {
      const val = next();
      options.reserveBudgetBytes = val ? Number.parseInt(val, 10) : null;
    } else if (arg === "--cli-path") options.cliPath = next();
    else if (arg === "--github-output") options.githubOutput = next();
    else if (!arg.startsWith("-") && !options.selector) options.selector = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (options.selector) {
    const parsed = parseSelector(options.selector);
    if (!parsed) {
      throw new Error(`Invalid release selector "${options.selector}". Expected <slug>@<version>.`);
    }
    options.slug = options.slug ?? parsed.slug;
    options.version = options.version ?? parsed.version;
  }

  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  const result = await prepareEmDashRelease(options);
  console.log(
    `Prepared EmDash Registry release bundle ${result.bundleName} for ${result.selector} ` +
      `(sha256=${result.bundleSha256}, size=${result.bundleSize} B, built_plugin=${result.builtPluginBytes} B).`,
  );
}

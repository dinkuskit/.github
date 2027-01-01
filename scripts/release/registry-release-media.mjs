import { copyFile, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  appendGithubOutputs,
  computeMediaManifestDigest,
  confinedPath,
  parseJsonc,
  parseSemver,
} from "./manifest.mjs";

const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_SCREENSHOTS = 8;

async function boundedFile(root, candidate, maximum) {
  const base = await realpath(root);
  const confined = await confinedPath(root, candidate, { expectFile: true });
  const file = await realpath(confined);
  const rel = relative(base, file);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Artifact path leaves its allowed root");
  }
  const size = (await stat(file)).size;
  if (size < 1 || size > maximum) throw new Error("Artifact size is outside the supported range");
  const bytes = await readFile(file);
  if (bytes.length !== size) throw new Error("Artifact changed during read");
  return { path: file, rel, bytes };
}

export function checkImageBytes(pathLabel, bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new Error(`Unsupported image bytes: ${pathLabel}`);
}

/**
 * Validates and stages any optional listing images declared in `emdash-plugin.jsonc`
 * beside the release manifest inside `.emdash-release`, verifying tag/version/slug
 * alignment and rejecting symlinks, path traversal, or unsupported image formats.
 *
 * When a plugin has no listing media declared yet, this still validates the manifest
 * and computes `media-manifest-sha256` cleanly.
 */
export async function prepareListingMedia({
  root = process.cwd(),
  manifestFile = ".emdash-release/emdash-plugin.jsonc",
  expectedSlug,
  ref,
  allowBeta = false,
  githubOutput,
}) {
  const resolvedRoot = resolve(root);
  const manifestPath = await confinedPath(resolvedRoot, manifestFile, { expectFile: true });
  const listingDirectory = dirname(manifestPath);
  const config = parseJsonc(await readFile(manifestPath, "utf8"));

  const parsedVersion = parseSemver(config.version);
  if (!parsedVersion) {
    throw new Error(`Invalid manifest version "${String(config.version)}"`);
  }
  if (parsedVersion.releaseMode === "beta" && !allowBeta) {
    throw new Error(`Beta manifest version "${config.version}" requires allowBeta=true`);
  }
  if (ref && ref !== `refs/tags/v${config.version}`) {
    throw new Error(`Release version "${config.version}" does not match ref "${ref}"`);
  }
  if (expectedSlug && config.slug !== expectedSlug) {
    throw new Error(`Unexpected listing identity "${String(config.slug)}" (expected "${expectedSlug}")`);
  }

  const artifacts = config.release?.artifacts ?? {};
  const screenshots = artifacts.screenshots ?? [];
  if (!Array.isArray(screenshots) || screenshots.length > MAX_SCREENSHOTS) {
    throw new Error(`Too many listing screenshots (max ${MAX_SCREENSHOTS})`);
  }

  const entries = [artifacts.icon, artifacts.banner, ...screenshots].filter(Boolean);
  const images = [];
  for (const entry of entries) {
    if (!entry || typeof entry.file !== "string" || entry.file.length === 0) {
      throw new Error("Invalid listing artifact entry");
    }
    const image = await boundedFile(resolvedRoot, entry.file, MAX_IMAGE_BYTES);
    checkImageBytes(image.rel, image.bytes);
    const to = await confinedPath(listingDirectory, entry.file, { allowMissingTail: true });
    images.push({ from: image.path, to });
  }

  for (const { from, to } of images) {
    if (from === to) continue;
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }

  const pluginDirectory = relative(resolvedRoot, listingDirectory) || ".";
  if (
    pluginDirectory === ".." ||
    pluginDirectory.startsWith(`..${sep}`) ||
    isAbsolute(pluginDirectory) ||
    /[\0\r\n]/.test(pluginDirectory)
  ) {
    throw new Error("Plugin directory leaves the repository");
  }

  const mediaDigest = await computeMediaManifestDigest(listingDirectory);
  if (githubOutput) {
    await appendGithubOutputs(githubOutput, {
      "plugin-directory": pluginDirectory,
      "media-manifest-sha256": mediaDigest.digest,
    });
  }

  return {
    pluginDirectory,
    mediaManifestSha256: mediaDigest.digest,
    images: images.map(({ to }) => relative(resolvedRoot, to)),
  };
}

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    manifestFile: ".emdash-release/emdash-plugin.jsonc",
    expectedSlug: undefined,
    ref: process.env.GITHUB_REF,
    allowBeta: false,
    githubOutput: process.env.GITHUB_OUTPUT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--root-dir") opts.root = next();
    else if (arg === "--manifest-file") opts.manifestFile = next();
    else if (arg === "--slug") opts.expectedSlug = next();
    else if (arg === "--ref") opts.ref = next();
    else if (arg === "--allow-beta") opts.allowBeta = true;
    else if (arg === "--github-output") opts.githubOutput = next();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const result = await prepareListingMedia(opts);
  console.log(
    `Prepared listing media in ${result.pluginDirectory} (${result.images.length} images, media_manifest_sha256=${result.mediaManifestSha256}).`,
  );
}

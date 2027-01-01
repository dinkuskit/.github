import { createHash } from "node:crypto";
import { appendFile, lstat, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const STABLE_SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const BETA_SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)-beta\.(\d+)$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const FULL_GIT_SHA_RE = /^[0-9a-f]{40}$/;

export function computeSha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function computeSha512Sri(bytes) {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

/**
 * Computes the base32-encoded sha2-256 multihash (`b...`) used by EmDash PDS
 * package and listing media records.
 */
export function computePackageChecksum(bytes) {
  const digest = createHash("sha256").update(bytes).digest();
  const multihash = Buffer.concat([Buffer.from([0x12, 0x20]), digest]);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of multihash) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return `b${out}`;
}

/**
 * Parses JSONC while ignoring full-line `//` comments and block comments outside strings.
 */
export function stripJsoncComments(raw) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      if (i < raw.length) out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

export function parseJsonc(raw) {
  return JSON.parse(stripJsoncComments(raw));
}

export function parseSelector(selector) {
  if (typeof selector !== "string") return null;
  const at = selector.lastIndexOf("@");
  if (at <= 0 || at === selector.length - 1) return null;
  return { slug: selector.slice(0, at), version: selector.slice(at + 1) };
}

export function parseSemver(version) {
  if (typeof version !== "string") return null;
  const stable = STABLE_SEMVER_RE.exec(version);
  if (stable) {
    return {
      raw: version,
      major: Number(stable[1]),
      minor: Number(stable[2]),
      patch: Number(stable[3]),
      beta: null,
      releaseMode: "stable",
      baseVersion: `${stable[1]}.${stable[2]}.${stable[3]}`,
    };
  }
  const beta = BETA_SEMVER_RE.exec(version);
  if (beta) {
    return {
      raw: version,
      major: Number(beta[1]),
      minor: Number(beta[2]),
      patch: Number(beta[3]),
      beta: Number(beta[4]),
      releaseMode: "beta",
      baseVersion: `${beta[1]}.${beta[2]}.${beta[3]}`,
    };
  }
  return null;
}

export function compareSemver(a, b) {
  const pa = typeof a === "string" ? parseSemver(a) : a;
  const pb = typeof b === "string" ? parseSemver(b) : b;
  if (!pa || !pb) throw new Error(`Cannot compare invalid SemVer: ${String(a)} vs ${String(b)}`);
  for (const field of ["major", "minor", "patch"]) {
    if (pa[field] !== pb[field]) return pa[field] > pb[field] ? 1 : -1;
  }
  if (pa.beta === null && pb.beta === null) return 0;
  if (pa.beta === null) return 1;
  if (pb.beta === null) return -1;
  if (pa.beta === pb.beta) return 0;
  return pa.beta > pb.beta ? 1 : -1;
}

/**
 * Confines a relative path strictly inside rootDir without crossing symlinks or `..`.
 */
export async function confinedPath(rootDir, candidate, { allowMissingTail = false, expectFile = false } = {}) {
  const errMsg = `Path leaves allowed root: ${String(candidate)}`;
  if (
    typeof rootDir !== "string" ||
    rootDir.length === 0 ||
    typeof candidate !== "string" ||
    candidate.length === 0 ||
    /[\0\r\n]/.test(candidate) ||
    isAbsolute(candidate)
  ) {
    throw new Error(errMsg);
  }
  const segments = [];
  for (const part of candidate.split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") throw new Error(errMsg);
    segments.push(part);
  }
  if (segments.length === 0) throw new Error(errMsg);

  const rootReal = await realpath(rootDir);
  let cursor = rootReal;
  for (let i = 0; i < segments.length; i += 1) {
    const next = join(cursor, segments[i]);
    let info;
    try {
      info = await lstat(next);
    } catch (error) {
      if (error?.code === "ENOENT" && allowMissingTail) {
        const target = join(rootReal, ...segments);
        const rel = relative(rootReal, target);
        if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
          throw new Error(errMsg);
        }
        return join(rootDir, ...segments);
      }
      throw new Error(errMsg);
    }
    if (info.isSymbolicLink()) throw new Error(errMsg);
    const last = i === segments.length - 1;
    if (!last && !info.isDirectory()) throw new Error(errMsg);
    if (last && expectFile && !info.isFile()) throw new Error(errMsg);
    cursor = next;
  }

  const resolved = join(rootReal, ...segments);
  const rel = relative(rootReal, resolved);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(errMsg);
  }
  return join(rootDir, ...segments);
}

/**
 * Computes a deterministic SHA-256 over the prepared emdash-plugin.jsonc manifest
 * and every declared listing image file (sorted by slot) so the privileged publish
 * job can verify downloaded media bytes against pack job outputs before uploading.
 */
export async function computeMediaManifestDigest(releaseDir, manifestFilename = "emdash-plugin.jsonc") {
  const manifestPath = await confinedPath(releaseDir, manifestFilename, { expectFile: true });
  const manifestRaw = await readFile(manifestPath);
  const config = parseJsonc(manifestRaw.toString("utf8"));
  const artifacts = config.release?.artifacts ?? {};
  const entries = [];
  if (artifacts.icon?.file) entries.push({ slot: "icon", file: artifacts.icon.file });
  if (artifacts.banner?.file) entries.push({ slot: "banner", file: artifacts.banner.file });
  const screenshots = Array.isArray(artifacts.screenshots) ? artifacts.screenshots : [];
  for (let i = 0; i < screenshots.length; i += 1) {
    if (screenshots[i]?.file) {
      entries.push({ slot: `screenshots[${i}]`, file: screenshots[i].file });
    }
  }

  const files = [];
  for (const entry of entries) {
    const filePath = await confinedPath(releaseDir, entry.file, { expectFile: true });
    const bytes = await readFile(filePath);
    files.push({
      slot: entry.slot,
      file: entry.file,
      size: bytes.byteLength,
      sha256: computeSha256Hex(bytes),
      checksum: computePackageChecksum(bytes),
    });
  }

  const canonical = JSON.stringify({
    manifestSha256: computeSha256Hex(manifestRaw),
    files,
  });
  return {
    digest: computeSha256Hex(Buffer.from(canonical, "utf8")),
    manifestSha256: computeSha256Hex(manifestRaw),
    files,
  };
}

/**
 * Builds the immutable pack-output record emitted by the read-only pack job.
 */
export function buildPackManifest({
  repository,
  sha,
  tag,
  releaseMode,
  packRunId,
  packRunAttempt = "1",
  artifactName,
  channels,
}) {
  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error(`Invalid repository: ${String(repository)}`);
  }
  if (!FULL_GIT_SHA_RE.test(String(sha || ""))) {
    throw new Error(`Invalid commit SHA: ${String(sha)}`);
  }
  if (!tag || !/^v\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(tag)) {
    throw new Error(`Invalid release tag: ${String(tag)}`);
  }
  if (releaseMode !== "stable" && releaseMode !== "beta") {
    throw new Error(`Invalid releaseMode: ${String(releaseMode)}`);
  }
  if (!artifactName || /[\0\r\n]/.test(artifactName)) {
    throw new Error(`Invalid artifactName: ${String(artifactName)}`);
  }
  return {
    schema: 1,
    repository,
    sha,
    tag,
    releaseMode,
    packRunId: String(packRunId || ""),
    packRunAttempt: String(packRunAttempt || "1"),
    artifactName,
    channels,
  };
}

/**
 * Verifies downloaded artifact bytes in the privileged publish job strictly
 * against trusted workflow outputs (`needs.pack.outputs.*`) BEFORE calling
 * `actions/attest-build-provenance` or publishing to any channel.
 *
 * Fails closed on any byte digest mismatch, size mismatch, multihash mismatch,
 * media digest mismatch, missing file, or path escape.
 */
export async function verifyDownloadedPackArtifact({
  artifactDir,
  bundleName,
  expectedSha256,
  expectedSize,
  expectedChecksum,
  expectedMediaManifestSha256,
  expectedManifestSlug,
  expectedManifestVersion,
  expectedPublisherDid,
}) {
  const reasons = [];

  if (!bundleName || bundleName.includes("/") || bundleName.includes("\\") || bundleName.includes("..")) {
    throw new Error(`Invalid bundle filename: ${String(bundleName)}`);
  }
  if (!SHA256_HEX_RE.test(String(expectedSha256 || ""))) {
    throw new Error(`Invalid expected SHA-256 digest: ${String(expectedSha256)}`);
  }
  const numericSize = Number(expectedSize);
  if (!Number.isSafeInteger(numericSize) || numericSize <= 0) {
    throw new Error(`Invalid expected bundle size: ${String(expectedSize)}`);
  }

  const bundlePath = await confinedPath(artifactDir, bundleName, { expectFile: true });
  const info = await stat(bundlePath);
  const bytes = await readFile(bundlePath);
  if (bytes.byteLength !== info.size) {
    reasons.push("bundle file changed during read");
  }
  if (bytes.byteLength !== numericSize) {
    reasons.push(`bundle size mismatch: expected ${numericSize}, got ${bytes.byteLength}`);
  }
  const actualSha256 = computeSha256Hex(bytes);
  if (actualSha256 !== expectedSha256) {
    reasons.push(`bundle SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
  }
  const actualChecksum = computePackageChecksum(bytes);
  if (expectedChecksum && actualChecksum !== expectedChecksum) {
    reasons.push(`bundle multihash checksum mismatch: expected ${expectedChecksum}, got ${actualChecksum}`);
  }

  let actualMediaDigest = null;
  if (expectedMediaManifestSha256) {
    if (!SHA256_HEX_RE.test(String(expectedMediaManifestSha256))) {
      throw new Error(`Invalid expected media manifest SHA-256: ${String(expectedMediaManifestSha256)}`);
    }
    const media = await computeMediaManifestDigest(artifactDir);
    actualMediaDigest = media.digest;
    if (actualMediaDigest !== expectedMediaManifestSha256) {
      reasons.push(
        `media manifest SHA-256 mismatch: expected ${expectedMediaManifestSha256}, got ${actualMediaDigest}`,
      );
    }
  }

  if (expectedManifestSlug || expectedManifestVersion || expectedPublisherDid) {
    const manifestPath = await confinedPath(artifactDir, "emdash-plugin.jsonc", { expectFile: true });
    const manifest = parseJsonc(await readFile(manifestPath, "utf8"));
    if (expectedManifestSlug && manifest.slug !== expectedManifestSlug) {
      reasons.push(`manifest slug mismatch: expected ${expectedManifestSlug}, got ${String(manifest.slug)}`);
    }
    if (expectedManifestVersion && manifest.version !== expectedManifestVersion) {
      reasons.push(`manifest version mismatch: expected ${expectedManifestVersion}, got ${String(manifest.version)}`);
    }
    if (expectedPublisherDid && manifest.publisher !== expectedPublisherDid) {
      reasons.push(
        `manifest publisher mismatch: expected ${expectedPublisherDid}, got ${String(manifest.publisher)}`,
      );
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
    bundlePath,
    sha256: actualSha256,
    size: bytes.byteLength,
    checksum: actualChecksum,
    mediaManifestSha256: actualMediaDigest,
  };
}

export async function appendGithubOutputs(outputFile, entries) {
  if (!outputFile) return;
  const lines = [];
  for (const [key, value] of Object.entries(entries)) {
    const str = String(value ?? "");
    if (/[\0\r\n]/.test(key) || /[\0\r\n]/.test(str)) {
      throw new Error(`Refusing to write unsafe GITHUB_OUTPUT entry for ${key}`);
    }
    lines.push(`${key}=${str}\n`);
  }
  await appendFile(outputFile, lines.join(""), "utf8");
}

function parseCliArgs(argv) {
  const opts = {
    mode: null,
    artifactDir: ".emdash-release",
    bundleName: undefined,
    expectedSha256: undefined,
    expectedSize: undefined,
    expectedChecksum: undefined,
    expectedMediaManifestSha256: undefined,
    expectedSlug: undefined,
    expectedVersion: undefined,
    expectedPublisherDid: undefined,
    githubOutput: process.env.GITHUB_OUTPUT,
    manifestOut: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--verify-pack-outputs") opts.mode = "verify";
    else if (arg === "--compute-media-digest") opts.mode = "media-digest";
    else if (arg === "--artifact-dir") opts.artifactDir = next();
    else if (arg === "--bundle-name") opts.bundleName = next();
    else if (arg === "--expected-sha256") opts.expectedSha256 = next();
    else if (arg === "--expected-size") opts.expectedSize = next();
    else if (arg === "--expected-checksum") opts.expectedChecksum = next();
    else if (arg === "--expected-media-manifest-sha256") opts.expectedMediaManifestSha256 = next();
    else if (arg === "--expected-slug") opts.expectedSlug = next();
    else if (arg === "--expected-version") opts.expectedVersion = next();
    else if (arg === "--expected-publisher-did") opts.expectedPublisherDid = next();
    else if (arg === "--github-output") opts.githubOutput = next();
    else if (arg === "--manifest-out") opts.manifestOut = next();
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.mode === "verify") {
    const result = await verifyDownloadedPackArtifact({
      artifactDir: resolve(opts.artifactDir),
      bundleName: opts.bundleName,
      expectedSha256: opts.expectedSha256,
      expectedSize: opts.expectedSize,
      expectedChecksum: opts.expectedChecksum,
      expectedMediaManifestSha256: opts.expectedMediaManifestSha256,
      expectedManifestSlug: opts.expectedSlug,
      expectedManifestVersion: opts.expectedVersion,
      expectedPublisherDid: opts.expectedPublisherDid,
    });
    if (!result.ok) {
      console.error(
        `::error title=Pre-attestation artifact verification failed::${result.reasons.join("; ")}`,
      );
      process.exit(1);
    }
    if (opts.githubOutput) {
      await appendGithubOutputs(opts.githubOutput, {
        "verified-bundle-path": result.bundlePath,
        "verified-bundle-sha256": result.sha256,
        "verified-bundle-checksum": result.checksum,
        "verified-bundle-size": String(result.size),
      });
    }
    console.log(
      `Pre-attestation custody verified: ${opts.bundleName} sha256=${result.sha256} size=${result.size}`,
    );
  } else if (opts.mode === "media-digest") {
    const media = await computeMediaManifestDigest(resolve(opts.artifactDir));
    if (opts.manifestOut) {
      await writeFile(opts.manifestOut, `${JSON.stringify(media, null, 2)}\n`, "utf8");
    }
    if (opts.githubOutput) {
      await appendGithubOutputs(opts.githubOutput, {
        "media-manifest-sha256": media.digest,
      });
    }
    console.log(`media_manifest_sha256=${media.digest} files=${media.files.length}`);
  } else {
    throw new Error("Usage: manifest.mjs (--verify-pack-outputs | --compute-media-digest) [options]");
  }
}

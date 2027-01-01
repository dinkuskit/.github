import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { computePackageChecksum, parseJsonc, parseSelector } from "./manifest.mjs";

export const DEFAULT_REGISTRY_URL = "https://emdash-registry.pages.dev";
export const RELEASE_COLLECTION = "com.emdashcms.experimental.package.release";

export { computePackageChecksum, parseSelector };

export function recordMatches(value, expected) {
  const reasons = [];
  if (!value || typeof value !== "object") return { ok: false, reasons: ["record is not an object"] };
  if (value.package !== expected.slug) reasons.push(`package is ${JSON.stringify(value.package)}`);
  if (value.version !== expected.version) reasons.push(`version is ${JSON.stringify(value.version)}`);
  const artifact = value.artifacts?.package;
  if (!artifact || typeof artifact !== "object") {
    reasons.push("artifacts.package is missing");
  } else {
    if (artifact.checksum !== expected.checksum) reasons.push("package checksum differs");
    if (artifact.blob?.size !== expected.size) reasons.push("package blob size differs");
    if (artifact.blob?.mimeType !== "application/gzip") reasons.push("package blob is not gzip");
  }
  if (expected.media) {
    for (const [slot, images] of Object.entries(expected.media)) {
      const published =
        slot === "screenshots"
          ? value.artifacts?.screenshots ?? []
          : value.artifacts?.[slot]
            ? [value.artifacts[slot]]
            : [];
      if (published.length !== images.length) reasons.push(`${slot} count differs`);
      for (let index = 0; index < images.length; index += 1) {
        const actual = published[index];
        const image = images[index];
        if (
          !actual ||
          actual.checksum !== image.checksum ||
          actual.blob?.size !== image.size ||
          actual.blob?.mimeType !== image.contentType
        ) {
          reasons.push(`${slot}[${index}] media differs`);
        }
      }
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export async function expectedListingMedia(manifestPath) {
  const manifestDir = dirname(resolve(manifestPath));
  const manifest = parseJsonc(await readFile(manifestPath, "utf8"));
  const media = {};
  for (const slot of ["icon", "banner", "screenshots"]) {
    const entries =
      slot === "screenshots"
        ? manifest.release?.artifacts?.screenshots ?? []
        : manifest.release?.artifacts?.[slot]
          ? [manifest.release.artifacts[slot]]
          : [];
    media[slot] = await Promise.all(
      entries.map(async ({ file }) => {
        const filePath = resolve(manifestDir, file);
        const bytes = await readFile(filePath);
        const contentType = /\.webp$/i.test(file)
          ? "image/webp"
          : /\.png$/i.test(file)
            ? "image/png"
            : "image/jpeg";
        return { checksum: computePackageChecksum(bytes), size: bytes.length, contentType };
      }),
    );
  }
  return media;
}

export async function resolvePdsEndpoint(publisherDid, fetchImpl = fetch) {
  const url = publisherDid.startsWith("did:plc:")
    ? `https://plc.directory/${publisherDid}`
    : publisherDid.startsWith("did:web:")
      ? `https://${publisherDid.slice("did:web:".length).split(":").join("/")}/.well-known/did.json`
      : null;
  if (!url) throw new Error(`unsupported publisher DID method: ${publisherDid}`);
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`DID resolution failed with HTTP ${response.status}`);
  const document = await response.json();
  const service = document?.service?.find(
    (entry) => entry?.id === "#atproto_pds" || entry?.id === `${publisherDid}#atproto_pds`,
  );
  if (!service?.serviceEndpoint) throw new Error("publisher DID has no #atproto_pds service");
  return service.serviceEndpoint;
}

export async function fetchReleaseRecord(pds, publisherDid, slug, version, fetchImpl = fetch) {
  const url = new URL(`${pds.replace(/\/$/, "")}/xrpc/com.atproto.repo.getRecord`);
  url.searchParams.set("repo", publisherDid);
  url.searchParams.set("collection", RELEASE_COLLECTION);
  url.searchParams.set("rkey", `${slug}:${version}`);
  const response = await fetchImpl(url);
  if (response.status === 400) {
    const body = await response.json().catch(() => null);
    if (body?.error === "RecordNotFound") return null;
  }
  if (!response.ok) throw new Error(`getRecord failed with HTTP ${response.status}`);
  const record = await response.json();
  const expectedUri = `at://${publisherDid}/${RELEASE_COLLECTION}/${slug}:${version}`;
  if (record?.uri !== expectedUri) throw new Error("getRecord returned an unexpected record URI");
  return record;
}

export async function fetchReleaseBlob(pds, publisherDid, cid, fetchImpl = fetch) {
  const url = new URL(`${pds.replace(/\/$/, "")}/xrpc/com.atproto.sync.getBlob`);
  url.searchParams.set("did", publisherDid);
  url.searchParams.set("cid", cid);
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`getBlob failed with HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function readTarString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const zero = slice.indexOf(0);
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString("utf8");
}

// Hardened byte-accurate PAX allowlists (ported from dinkuskit/ship#158):
// Fails closed on `size`, `linkpath`, `GNU.sparse.*`, unknown keys, or malformed records.
export const BENIGN_LOCAL_PAX_KEYS = new Set([
  "path",
  "mtime",
  "atime",
  "ctime",
  "uid",
  "gid",
  "uname",
  "gname",
  "LIBARCHIVE.creationtime",
]);

export const BENIGN_GLOBAL_PAX_KEYS = new Set([
  "mtime",
  "atime",
  "ctime",
  "uid",
  "gid",
  "uname",
  "gname",
  "comment",
]);

export function parsePaxHeader(data, headerType) {
  const allowedKeys = headerType === "g" ? BENIGN_GLOBAL_PAX_KEYS : BENIGN_LOCAL_PAX_KEYS;
  let offset = 0;
  let path = null;
  while (offset < data.byteLength) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) throw new Error(`malformed PAX ${headerType} header: missing length delimiter`);
    const lenText = data.subarray(offset, space).toString("ascii");
    if (!/^[1-9]\d*$/u.test(lenText)) {
      throw new Error(`malformed PAX ${headerType} header: invalid length ${JSON.stringify(lenText)}`);
    }
    const byteLen = Number.parseInt(lenText, 10);
    const recordEnd = offset + byteLen;
    if (byteLen <= space - offset + 1 || recordEnd > data.byteLength || data[recordEnd - 1] !== 0x0a) {
      throw new Error(`malformed PAX ${headerType} header: invalid record length ${byteLen}`);
    }
    const record = data.subarray(space + 1, recordEnd - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq <= 0) throw new Error(`malformed PAX ${headerType} header: missing key=value separator`);
    const key = record.slice(0, eq);
    const value = record.slice(eq + 1);
    if (!allowedKeys.has(key)) {
      throw new Error(`unsupported PAX ${headerType} header field: ${key}`);
    }
    if (key === "path") {
      if (path !== null) throw new Error(`duplicate PAX ${headerType} path override`);
      path = value;
    }
    offset = recordEnd;
  }
  return { path };
}

/**
 * Decompresses a gzip tar archive and extracts a map of normalized file path -> raw Buffer
 * (or sha256 hex when `hashesOnly` is true), enforcing strict PAX/ustar safety invariants.
 */
export function extractTarEntriesRaw(gzipBytes) {
  const tar = gunzipSync(gzipBytes);
  if (tar.byteLength % 512 !== 0) throw new Error("tar archive is not 512-byte aligned");
  const entries = new Map();
  let offset = 0;
  let nextPathOverride = null;
  while (offset + 512 <= tar.byteLength) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    if ((header[124] & 0x80) !== 0) throw new Error("unsupported base-256 tar entry size");
    const rawSize = readTarString(header, 124, 12).trim();
    if (rawSize && !/^[0-7]+$/u.test(rawSize)) throw new Error(`invalid tar entry size: ${rawSize}`);
    const size = rawSize ? Number.parseInt(rawSize, 8) : 0;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`invalid tar entry size: ${rawSize}`);
    const typeflag = String.fromCharCode(header[156]);
    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.byteLength) throw new Error("truncated tar entry");
    const payload = Buffer.from(tar.subarray(dataStart, dataEnd));
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (typeflag === "x") {
      const parsed = parsePaxHeader(payload, "x");
      if (parsed.path !== null) {
        if (nextPathOverride !== null) throw new Error("stacked extended path override in tar archive");
        nextPathOverride = parsed.path;
      }
      continue;
    }
    if (typeflag === "g") {
      parsePaxHeader(payload, "g");
      continue;
    }
    if (typeflag === "L") {
      if (nextPathOverride !== null) throw new Error("stacked extended path override in tar archive");
      nextPathOverride = payload.toString("utf8").replace(/\0+$/u, "");
      continue;
    }
    const rawPath = nextPathOverride ?? (prefix ? `${prefix}/${name}` : name);
    nextPathOverride = null;
    if (typeflag === "5") continue;
    if (typeflag !== "0" && typeflag !== "\0") {
      throw new Error(`unsupported tar entry type ${JSON.stringify(typeflag)} for ${rawPath}`);
    }
    const normalized = rawPath.replace(/^(?:\.\/)+/u, "");
    if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) {
      throw new Error(`unsafe tar entry path: ${rawPath}`);
    }
    if (entries.has(normalized)) throw new Error(`duplicate tar entry: ${normalized}`);
    entries.set(normalized, payload);
  }
  if (nextPathOverride !== null) throw new Error("dangling extended path header at end of tar archive");
  return entries;
}

export function extractTarEntries(gzipBytes) {
  const raw = extractTarEntriesRaw(gzipBytes);
  const hashed = new Map();
  for (const [entryPath, payload] of raw.entries()) {
    hashed.set(entryPath, createHash("sha256").update(payload).digest("hex"));
  }
  return hashed;
}

export function tarballContentsMatch(localGzipBytes, remoteGzipBytes) {
  let localEntries;
  let remoteEntries;
  try {
    localEntries = extractTarEntries(localGzipBytes);
    remoteEntries = extractTarEntries(remoteGzipBytes);
  } catch (error) {
    return {
      ok: false,
      reasons: [`could not inspect tar contents: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  const localPaths = [...localEntries.keys()].sort();
  const remotePaths = [...remoteEntries.keys()].sort();
  if (localPaths.length === 0) return { ok: false, reasons: ["prepared tarball is empty"] };
  const reasons = [];
  for (const entryPath of localPaths) {
    if (!remoteEntries.has(entryPath)) reasons.push(`missing in published tarball: ${entryPath}`);
    else if (remoteEntries.get(entryPath) !== localEntries.get(entryPath)) {
      reasons.push(`entry contents differ: ${entryPath}`);
    }
  }
  for (const entryPath of remotePaths) {
    if (!localEntries.has(entryPath)) reasons.push(`extra in published tarball: ${entryPath}`);
  }
  return { ok: reasons.length === 0, reasons };
}

const ALLOWLISTED_BETA_TO_STABLE_JSON_FILES = new Map([
  ["manifest.json", new Set(["id", "slug", "name", "version", "channel"])],
  ["package.json", new Set(["version"])],
  ["emdash-plugin.jsonc", new Set(["slug", "name", "version", "channel"])],
]);

function stripAllowlistedFields(obj, allowedKeys) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const clone = {};
  for (const key of Object.keys(obj).sort()) {
    if (allowedKeys.has(key)) continue;
    clone[key] = obj[key];
  }
  return clone;
}

/**
 * Verifies D7/D17 #2: a stable archive cut from a proven beta SHA must match the
 * attested beta archive byte-for-byte on every code/asset file and differ strictly
 * within allowlisted version/slug/name/channel metadata fields.
 */
export function compareBetaToStableTarballs(betaGzipBytes, stableGzipBytes) {
  let betaEntries;
  let stableEntries;
  try {
    betaEntries = extractTarEntriesRaw(betaGzipBytes);
    stableEntries = extractTarEntriesRaw(stableGzipBytes);
  } catch (error) {
    return {
      ok: false,
      reasons: [`could not inspect tarballs: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  const reasons = [];
  const allPaths = new Set([...betaEntries.keys(), ...stableEntries.keys()]);
  if (allPaths.size === 0) return { ok: false, reasons: ["tarballs are empty"] };

  for (const entryPath of [...allPaths].sort()) {
    const betaBuf = betaEntries.get(entryPath);
    const stableBuf = stableEntries.get(entryPath);
    if (!betaBuf) {
      reasons.push(`extra file in stable archive: ${entryPath}`);
      continue;
    }
    if (!stableBuf) {
      reasons.push(`missing file in stable archive: ${entryPath}`);
      continue;
    }
    if (betaBuf.equals(stableBuf)) continue;

    const normalizedName = entryPath.startsWith("package/") ? entryPath.slice("package/".length) : entryPath;
    const allowlisted = ALLOWLISTED_BETA_TO_STABLE_JSON_FILES.get(normalizedName);
    if (!allowlisted) {
      reasons.push(`non-metadata file differs between beta and stable: ${entryPath}`);
      continue;
    }

    try {
      const betaJson = parseJsonc(betaBuf.toString("utf8"));
      const stableJson = parseJsonc(stableBuf.toString("utf8"));
      const betaStripped = JSON.stringify(stripAllowlistedFields(betaJson, allowlisted));
      const stableStripped = JSON.stringify(stripAllowlistedFields(stableJson, allowlisted));
      if (betaStripped !== stableStripped) {
        reasons.push(`metadata file differs outside allowlisted fields: ${entryPath}`);
      }
    } catch {
      reasons.push(`metadata file could not be parsed as JSON/JSONC: ${entryPath}`);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function hasPublishedVersion(payload, version) {
  if (!payload || typeof payload !== "object") return false;
  const root = payload.plugin && typeof payload.plugin === "object" ? payload.plugin : payload;
  if (root.version === version || root.latestVersion === version || root.latest_version === version) return true;
  const candidates = [root.versions, root.releases, payload.versions, payload.releases];
  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (typeof entry === "string" && entry === version) return true;
      if (entry && typeof entry === "object" && entry.version === version) return true;
    }
  }
  return false;
}

/**
 * Verifies a published EmDash release on the publisher PDS.
 *
 * Prefers exact digest equality. Falls back to decompressed tar content comparison
 * only when checksum/size differ, and when `requireRemoteAttestation` is true (D12),
 * refuses decompressed comparison unless `verifyRemoteAttestation` succeeds first.
 */
export async function verifyPdsRelease({
  publisherDid,
  slug,
  version,
  bundleFile,
  mediaManifest,
  attempts = 20,
  delayMs = 15000,
  requireRemoteAttestation = false,
  verifyRemoteAttestation = null,
  fetchImpl = fetch,
}) {
  const bytes = await readFile(bundleFile);
  const expected = {
    slug,
    version,
    checksum: computePackageChecksum(bytes),
    size: bytes.byteLength,
    ...(mediaManifest ? { media: await expectedListingMedia(mediaManifest) } : {}),
  };
  const pds = await resolvePdsEndpoint(publisherDid, fetchImpl);

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const record = await fetchReleaseRecord(pds, publisherDid, slug, version, fetchImpl);
    if (record) {
      const result = recordMatches(record.value, expected);
      if (result.ok) {
        return {
          ok: true,
          match: "exact",
          uri: record.uri,
          cid: record.cid,
          checksum: expected.checksum,
        };
      }
      const checksumOrSizeOnly = result.reasons.every(
        (reason) => reason === "package checksum differs" || reason === "package blob size differs",
      );
      const artifact = record.value?.artifacts?.package;
      const blobCid = artifact?.blob?.ref?.$link;
      if (checksumOrSizeOnly && typeof blobCid === "string" && blobCid.length > 0) {
        const remoteBytes = await fetchReleaseBlob(pds, publisherDid, blobCid, fetchImpl);
        if (
          computePackageChecksum(remoteBytes) !== artifact.checksum ||
          remoteBytes.byteLength !== artifact.blob.size
        ) {
          return {
            ok: false,
            reasons: ["remote PDS blob checksum or size does not match PDS record metadata"],
          };
        }
        if (requireRemoteAttestation) {
          if (typeof verifyRemoteAttestation !== "function") {
            return {
              ok: false,
              reasons: ["remote attestation verification is required before tar-content fallback"],
            };
          }
          const att = await verifyRemoteAttestation({ remoteBytes, record, slug, version });
          if (!att?.ok) {
            return {
              ok: false,
              reasons: [
                `remote archive attestation failed: ${att?.reason || "unverified"}`,
              ],
            };
          }
        }
        const contentMatch = tarballContentsMatch(bytes, remoteBytes);
        if (contentMatch.ok) {
          return {
            ok: true,
            match: "tarball-contents",
            uri: record.uri,
            cid: record.cid,
            checksum: artifact.checksum,
          };
        }
        return { ok: false, reasons: contentMatch.reasons };
      }
      return { ok: false, reasons: result.reasons };
    }
    if (attempt < attempts) {
      await sleep(delayMs);
    }
  }

  return {
    ok: false,
    reasons: [`Registry record for ${slug}@${version} did not appear within ${attempts} attempts.`],
  };
}

export async function verifyRegistryHttp({
  registryUrl = DEFAULT_REGISTRY_URL,
  slug,
  version,
  attempts = 20,
  delayMs = 15000,
  fetchImpl = fetch,
}) {
  const normalizedBaseUrl = registryUrl.replace(/\/+$/, "");
  const pluginUrl = `${normalizedBaseUrl}/api/v1/plugins/${encodeURIComponent(slug)}`;

  let lastStatus = "no-response";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(pluginUrl, {
        headers: { accept: "application/json" },
      });
      lastStatus = `HTTP ${response.status}`;
      if (response.ok) {
        const payload = await response.json();
        if (hasPublishedVersion(payload, version)) {
          return { ok: true, pluginUrl, attempt };
        }
        lastStatus = `HTTP 200 (version ${version} not yet listed)`;
      }
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }

    if (attempt < attempts) {
      await sleep(delayMs);
    }
  }

  return {
    ok: false,
    reasons: [
      `Timed out waiting for ${slug}@${version} at ${pluginUrl} after ${attempts} attempts (last status: ${lastStatus}).`,
    ],
  };
}

function parseArgs(argv) {
  const options = {
    registryUrl: process.env.EMDASH_REGISTRY_URL || DEFAULT_REGISTRY_URL,
    slug: process.env.EMDASH_PLUGIN_SLUG || undefined,
    version: process.env.RELEASE_VERSION || undefined,
    publisherDid: process.env.PUBLISHER_DID || undefined,
    selector: process.env.EMDASH_RELEASE_SELECTOR || undefined,
    bundleFile: process.env.BUNDLE_FILE || undefined,
    mediaManifest: undefined,
    attempts: Number.parseInt(process.env.VERIFY_ATTEMPTS || "20", 10),
    delayMs: Number.parseInt(process.env.VERIFY_DELAY_MS || "15000", 10),
  };

  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === "--registry-url") options.registryUrl = next();
    else if (arg.startsWith("--registry-url=")) options.registryUrl = arg.slice("--registry-url=".length);
    else if (arg === "--slug") options.slug = next();
    else if (arg.startsWith("--slug=")) options.slug = arg.slice("--slug=".length);
    else if (arg === "--version") options.version = next();
    else if (arg.startsWith("--version=")) options.version = arg.slice("--version=".length);
    else if (arg === "--publisher-did") options.publisherDid = next();
    else if (arg.startsWith("--publisher-did=")) options.publisherDid = arg.slice("--publisher-did=".length);
    else if (arg === "--selector") options.selector = next();
    else if (arg.startsWith("--selector=")) options.selector = arg.slice("--selector=".length);
    else if (arg === "--bundle-file") options.bundleFile = next();
    else if (arg.startsWith("--bundle-file=")) options.bundleFile = arg.slice("--bundle-file=".length);
    else if (arg === "--media-manifest") options.mediaManifest = next();
    else if (arg === "--attempts") options.attempts = Number.parseInt(next(), 10);
    else if (arg.startsWith("--attempts=")) options.attempts = Number.parseInt(arg.slice("--attempts=".length), 10);
    else if (arg === "--delay-ms") options.delayMs = Number.parseInt(next(), 10);
    else if (arg.startsWith("--delay-ms=")) options.delayMs = Number.parseInt(arg.slice("--delay-ms=".length), 10);
    else if (!arg.startsWith("-")) positionals.push(arg);
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (positionals.length === 3) {
    [options.publisherDid, options.selector, options.bundleFile] = positionals;
  } else if (positionals.length > 0) {
    throw new Error(
      "Usage: verify-registry-release.mjs <publisher-did> <slug@version> <bundle-file> (or --slug <slug> --version <version>)",
    );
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
  const { registryUrl, slug, version, publisherDid, bundleFile, mediaManifest, attempts, delayMs } = parseArgs(
    process.argv.slice(2),
  );
  if (!slug || !version) {
    throw new Error("Both --slug and --version (or <publisher-did> <slug@version> <bundle-file>) are required.");
  }

  if (publisherDid && bundleFile) {
    const result = await verifyPdsRelease({
      publisherDid,
      slug,
      version,
      bundleFile,
      mediaManifest,
      attempts,
      delayMs,
    });
    if (!result.ok) {
      console.error(`::error::Registry verification failed for ${slug}@${version}: ${result.reasons.join("; ")}`);
      process.exit(1);
    }
    const suffix = result.match === "tarball-contents" ? " match=tarball-contents" : "";
    console.log(
      `registry_release_verified=${slug}@${version} uri=${result.uri} cid=${result.cid} checksum=${result.checksum}${suffix}`,
    );
  } else {
    const result = await verifyRegistryHttp({ registryUrl, slug, version, attempts, delayMs });
    if (!result.ok) {
      console.error(`::error::${result.reasons.join("; ")}`);
      process.exit(1);
    }
    console.log(`Verified ${slug}@${version} in EmDash Registry (${result.pluginUrl}) on attempt ${result.attempt}.`);
  }
}

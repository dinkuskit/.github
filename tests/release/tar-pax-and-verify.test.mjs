import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { computePackageChecksum } from "../../scripts/release/manifest.mjs";
import {
  compareBetaToStableTarballs,
  extractTarEntries,
  parsePaxHeader,
  tarballContentsMatch,
  verifyPdsRelease,
} from "../../scripts/release/verify-registry-release.mjs";

function makeTarHeader({ name, size = 0, typeflag = "0", prefix = "", rawSizeBytes = null }) {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name)), "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  if (rawSizeBytes) {
    rawSizeBytes.copy(header, 124);
  } else {
    header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  }
  header.write("00000000000\0", 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = typeflag.charCodeAt(0);
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  if (prefix) {
    header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix)), "utf8");
  }
  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

function makePaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (Buffer.byteLength(`${len}${body}`) !== len) {
    len = Buffer.byteLength(`${len}${body}`);
  }
  return Buffer.from(`${len}${body}`, "utf8");
}

function buildTar(entries) {
  const chunks = [];
  for (const entry of entries) {
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content ?? "", "utf8");
    const header = makeTarHeader({
      name: entry.name,
      size: entry.overrideSize ?? content.byteLength,
      typeflag: entry.typeflag ?? "0",
      prefix: entry.prefix ?? "",
      rawSizeBytes: entry.rawSizeBytes ?? null,
    });
    chunks.push(header);
    if (content.byteLength > 0) {
      chunks.push(content);
      const rem = content.byteLength % 512;
      if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

function buildGzipTar(entries, { mtimeByte = 0, osByte = 3 } = {}) {
  const gz = Buffer.from(gzipSync(buildTar(entries)));
  // Flip gzip header mtime / OS byte to simulate different archiver gzip wrappers.
  gz[4] = mtimeByte;
  gz[9] = osByte;
  return gz;
}

test("parsePaxHeader accepts benign x/g keys including multi-byte UTF-8 paths", () => {
  const utf8Path = "package/docs/café-notes.txt";
  const localData = Buffer.concat([
    makePaxRecord("path", utf8Path),
    makePaxRecord("mtime", "1735689600.123456"),
    makePaxRecord("LIBARCHIVE.creationtime", "1735689600"),
  ]);
  assert.deepEqual(parsePaxHeader(localData, "x"), { path: utf8Path });

  const globalData = Buffer.concat([
    makePaxRecord("comment", "reproducible build"),
    makePaxRecord("mtime", "1735689600"),
  ]);
  assert.deepEqual(parsePaxHeader(globalData, "g"), { path: null });
});

test("parsePaxHeader fails closed on dangerous or malformed PAX records", () => {
  assert.throws(() => parsePaxHeader(makePaxRecord("size", "999999"), "x"), /unsupported PAX x header field: size/);
  assert.throws(() => parsePaxHeader(makePaxRecord("linkpath", "/etc/passwd"), "x"), /unsupported PAX x header field: linkpath/);
  assert.throws(() => parsePaxHeader(makePaxRecord("GNU.sparse.major", "1"), "x"), /unsupported PAX x header field: GNU\.sparse\.major/);
  assert.throws(() => parsePaxHeader(makePaxRecord("path", "global-override"), "g"), /unsupported PAX g header field: path/);
  assert.throws(
    () => parsePaxHeader(Buffer.concat([makePaxRecord("path", "a"), makePaxRecord("path", "b")]), "x"),
    /duplicate PAX x path override/,
  );
  assert.throws(() => parsePaxHeader(Buffer.from("00 path=a\n"), "x"), /invalid length/);
  assert.throws(() => parsePaxHeader(Buffer.from("12 path=a"), "x"), /invalid record length/);
  assert.throws(() => parsePaxHeader(Buffer.from("10 badrec\n"), "x"), /missing key=value separator/);
});

test("extractTarEntries rejects PAX tampering, base-256 sizes, symlinks, duplicates, and traversal", () => {
  // Base-256 size marker (high bit set at offset 124)
  const base256 = Buffer.alloc(12, 0);
  base256[0] = 0x80;
  base256[11] = 4;
  assert.throws(
    () => extractTarEntries(gzipSync(buildTar([{ name: "a.txt", content: "test", rawSizeBytes: base256 }]))),
    /unsupported base-256 tar entry size/,
  );

  // PAX size override embedded in archive
  assert.throws(
    () =>
      extractTarEntries(
        buildGzipTar([
          { name: "PaxHeader", typeflag: "x", content: makePaxRecord("size", "1024") },
          { name: "backend.js", content: "export default {};" },
        ]),
      ),
    /unsupported PAX x header field: size/,
  );

  // Symlink entry
  assert.throws(
    () => extractTarEntries(buildGzipTar([{ name: "evil", typeflag: "2", content: "" }])),
    /unsupported tar entry type/,
  );

  // Path traversal
  assert.throws(
    () => extractTarEntries(buildGzipTar([{ name: "../escape.js", content: "x" }])),
    /unsafe tar entry path/,
  );

  // Duplicate normalized path
  assert.throws(
    () =>
      extractTarEntries(
        buildGzipTar([
          { name: "package/backend.js", content: "a" },
          { name: "./package/backend.js", content: "b" },
        ]),
      ),
    /duplicate tar entry/,
  );

  // Stacked extended path overrides
  assert.throws(
    () =>
      extractTarEntries(
        buildGzipTar([
          { name: "pax1", typeflag: "x", content: makePaxRecord("path", "a.js") },
          { name: "pax2", typeflag: "x", content: makePaxRecord("path", "b.js") },
          { name: "ignored", content: "x" },
        ]),
      ),
    /stacked extended path override/,
  );

  // Dangling extended path override
  assert.throws(
    () => extractTarEntries(buildGzipTar([{ name: "pax", typeflag: "x", content: makePaxRecord("path", "a.js") }])),
    /dangling extended path header/,
  );
});

test("tarballContentsMatch accepts gzip-header variants with identical entries and rejects content diffs", () => {
  const entries = [
    { name: "package/manifest.json", content: '{"id":"dinkus-demo","version":"1.0.0"}' },
    { name: "package/backend.js", content: "export default { ok: true };" },
  ];
  const local = buildGzipTar(entries, { mtimeByte: 1, osByte: 3 });
  const remoteVariant = buildGzipTar(entries, { mtimeByte: 99, osByte: 19 });
  assert.notEqual(computePackageChecksum(local), computePackageChecksum(remoteVariant));
  assert.equal(tarballContentsMatch(local, remoteVariant).ok, true);

  const tampered = buildGzipTar([
    { name: "package/manifest.json", content: '{"id":"dinkus-demo","version":"1.0.0"}' },
    { name: "package/backend.js", content: "export default { ok: false };" },
  ]);
  const diffResult = tarballContentsMatch(local, tampered);
  assert.equal(diffResult.ok, false);
  assert.match(diffResult.reasons.join("; "), /entry contents differ: package\/backend\.js/);
});

test("compareBetaToStableTarballs allows only allowlisted metadata diffs and fails on code or permission diffs", () => {
  const beta = buildGzipTar([
    {
      name: "package/manifest.json",
      content: JSON.stringify({
        id: "dinkus-ship-beta",
        name: "DinkusKit Ship (Beta)",
        version: "0.6.0-beta.2",
        channel: "beta",
        permissions: ["orders:read"],
      }),
    },
    { name: "package/backend.js", content: "export const ship = 1;" },
  ]);
  const stableOk = buildGzipTar([
    {
      name: "package/manifest.json",
      content: JSON.stringify({
        id: "dinkus-ship",
        name: "DinkusKit Ship",
        version: "0.6.0",
        channel: "stable",
        permissions: ["orders:read"],
      }),
    },
    { name: "package/backend.js", content: "export const ship = 1;" },
  ]);
  assert.equal(compareBetaToStableTarballs(beta, stableOk).ok, true);

  const stablePermDrift = buildGzipTar([
    {
      name: "package/manifest.json",
      content: JSON.stringify({
        id: "dinkus-ship",
        name: "DinkusKit Ship",
        version: "0.6.0",
        channel: "stable",
        permissions: ["orders:read", "orders:write"],
      }),
    },
    { name: "package/backend.js", content: "export const ship = 1;" },
  ]);
  const permRes = compareBetaToStableTarballs(beta, stablePermDrift);
  assert.equal(permRes.ok, false);
  assert.match(permRes.reasons[0], /outside allowlisted fields/);

  const stableCodeDrift = buildGzipTar([
    {
      name: "package/manifest.json",
      content: JSON.stringify({
        id: "dinkus-ship",
        name: "DinkusKit Ship",
        version: "0.6.0",
        channel: "stable",
        permissions: ["orders:read"],
      }),
    },
    { name: "package/backend.js", content: "export const ship = 2;" },
  ]);
  const codeRes = compareBetaToStableTarballs(beta, stableCodeDrift);
  assert.equal(codeRes.ok, false);
  assert.match(codeRes.reasons[0], /non-metadata file differs/);
});

test("verifyPdsRelease gates decompressed tar fallback on remote attestation when required", async () => {
  const dir = await mkdtemp(join(tmpdir(), "verify-pds-"));
  try {
    const entries = [{ name: "package/backend.js", content: "export default 1;" }];
    const localGz = buildGzipTar(entries, { mtimeByte: 1 });
    const remoteGz = buildGzipTar(entries, { mtimeByte: 42 });
    const bundlePath = join(dir, "dinkus-demo-1.0.0.tar.gz");
    await writeFile(bundlePath, localGz);

    const did = "did:plc:testpublisher123";
    const remoteChecksum = computePackageChecksum(remoteGz);
    const mockFetch = async (url) => {
      const s = String(url);
      if (s.includes("plc.directory")) {
        return new Response(
          JSON.stringify({ service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.example" }] }),
          { status: 200 },
        );
      }
      if (s.includes("com.atproto.repo.getRecord")) {
        return new Response(
          JSON.stringify({
            uri: `at://${did}/com.emdashcms.experimental.package.release/dinkus-demo:1.0.0`,
            cid: "bafyrecord",
            value: {
              package: "dinkus-demo",
              version: "1.0.0",
              artifacts: {
                package: {
                  checksum: remoteChecksum,
                  blob: { size: remoteGz.byteLength, mimeType: "application/gzip", ref: { $link: "bafyblob" } },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (s.includes("com.atproto.sync.getBlob")) {
        return new Response(remoteGz, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    // Fails closed when attestation is required and fails
    const denied = await verifyPdsRelease({
      publisherDid: did,
      slug: "dinkus-demo",
      version: "1.0.0",
      bundleFile: bundlePath,
      attempts: 1,
      delayMs: 1,
      requireRemoteAttestation: true,
      verifyRemoteAttestation: async () => ({ ok: false, reason: "unexpected signer workflow" }),
      fetchImpl: mockFetch,
    });
    assert.equal(denied.ok, false);
    assert.match(denied.reasons[0], /remote archive attestation failed/);

    // Succeeds when attestation passes and decompressed contents match
    const allowed = await verifyPdsRelease({
      publisherDid: did,
      slug: "dinkus-demo",
      version: "1.0.0",
      bundleFile: bundlePath,
      attempts: 1,
      delayMs: 1,
      requireRemoteAttestation: true,
      verifyRemoteAttestation: async () => ({ ok: true }),
      fetchImpl: mockFetch,
    });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.match, "tarball-contents");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

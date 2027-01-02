import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { verifyDownloadedPackArtifact } from "../../scripts/release/manifest.mjs";
import { confinedReleaseDir, prepareEmDashRelease } from "../../scripts/release/prepare-emdash-release.mjs";
import { prepareListingMedia } from "../../scripts/release/registry-release-media.mjs";

const PNG_HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

async function createPluginFixture(root, { version = "0.2.0", lockVersion = version, withMedia = false, withMcp = false } = {}) {
  await mkdir(join(root, "dist"), { recursive: true });
  await mkdir(join(root, "docs/registry-listing"), { recursive: true });
  await writeFile(join(root, "docs/registry-listing/README.md"), "# Listing\n");
  await writeFile(join(root, "dist/plugin.mjs"), "export default { id: 'demo' };\n");
  await writeFile(
    join(root, "dist/manifest.json"),
    JSON.stringify({
      version,
      ...(withMcp
        ? {
            mcp: {
              tools: [
                {
                  name: "quote_label",
                  description: "Quote a shipping label",
                  route: "/quote",
                  destructive: false,
                  inputSchema: { type: "object" },
                  outputSchema: { type: "object" },
                },
              ],
            },
          }
        : {}),
    }),
  );
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ name: "@dinkuskit/demo", version, type: "module", license: "MIT" }),
  );
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({ name: "@dinkuskit/demo", version: lockVersion, packages: { "": { version: lockVersion } } }),
  );
  const pluginConfig = {
    slug: "dinkus-demo",
    name: "DinkusKit Demo",
    version,
    publisher: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
    ...(withMedia
      ? {
          release: {
            artifacts: {
              icon: { file: "assets/listing/icon.png" },
            },
          },
        }
      : {}),
  };
  await writeFile(
    join(root, "emdash-plugin.jsonc"),
    `// Leading comment\n${JSON.stringify(pluginConfig, null, 2)}\n`,
  );
  if (withMedia) {
    await mkdir(join(root, "assets/listing"), { recursive: true });
    await writeFile(join(root, "assets/listing/icon.png"), PNG_HEADER);
  }
}

function fakePluginCliSync({ selector, tempDir, receiptPath, expectedBundleRel, stagedPluginConfig }) {
  const [slug, version] = selector.split("@");
  mkdirSync(join(tempDir, ".emdash-release"), { recursive: true });
  writeFileSync(join(tempDir, expectedBundleRel), gzipSync(Buffer.from(`bundle:${slug}:${version}`)));
  writeFileSync(
    receiptPath,
    [
      `package-slug=${slug}`,
      `version=${version}`,
      `publisher-did=${stagedPluginConfig.publisher}`,
      "plugin-directory=.",
      `bundle-file=${expectedBundleRel}`,
    ].join("\n") + "\n",
  );
}

test("prepareEmDashRelease handles optional listing media, beta MCP staging, and version sync", async () => {
  const root = await mkdtemp(join(tmpdir(), "prep-emdash-"));
  try {
    await createPluginFixture(root, { version: "0.3.0", withMedia: false, withMcp: true });

    // Stable release without listing images succeeds
    const stable = await prepareEmDashRelease({
      rootDir: root,
      version: "0.3.0",
      restoreMcpFromManifest: true,
      runPluginCli: fakePluginCliSync,
    });
    assert.equal(stable.slug, "dinkus-demo");
    assert.equal(stable.version, "0.3.0");
    assert.match(stable.bundleSha256, /^[0-9a-f]{64}$/);
    assert.match(stable.mediaManifestSha256, /^[0-9a-f]{64}$/);

    // Beta release stamps beta slug/version in staging without mutating root package.json
    const beta = await prepareEmDashRelease({
      rootDir: root,
      version: "0.3.0-beta.1",
      betaSlug: "dinkus-demo-beta",
      betaName: "DinkusKit Demo (Beta)",
      allowBeta: true,
      restoreMcpFromManifest: true,
      runPluginCli: fakePluginCliSync,
    });
    assert.equal(beta.slug, "dinkus-demo-beta");
    assert.equal(beta.releaseMode, "beta");
    const rootPkgAfter = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    assert.equal(rootPkgAfter.version, "0.3.0");

    // Reserve budget enforcement fails closed when exceeded
    await assert.rejects(
      () =>
        prepareEmDashRelease({
          rootDir: root,
          version: "0.3.0",
          reserveBudgetBytes: 5,
          runPluginCli: fakePluginCliSync,
        }),
      /exceeds the configured 5-byte release reserve budget/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prepareEmDashRelease rejects lockfile version drift and symlinked out-dir", async () => {
  const root = await mkdtemp(join(tmpdir(), "prep-drift-"));
  const outside = await mkdtemp(join(tmpdir(), "prep-outside-"));
  try {
    await createPluginFixture(root, { version: "0.3.0", lockVersion: "0.2.9" });
    await assert.rejects(
      () =>
        prepareEmDashRelease({
          rootDir: root,
          version: "0.3.0",
          runPluginCli: fakePluginCliSync,
        }),
      /package-lock\.json version \(0\.2\.9\) does not match package\.json \(0\.3\.0\)/,
    );

    await symlink(outside, join(root, "symlink-out"));
    await assert.rejects(() => confinedReleaseDir(root, "symlink-out"), /Path leaves allowed root/);
    await assert.rejects(() => confinedReleaseDir(root, "../escape"), /Path leaves allowed root/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("OpenAI R4 #1: verifyDownloadedPackArtifact refuses tampered bundle or media BEFORE attestation", async () => {
  const root = await mkdtemp(join(tmpdir(), "custody-"));
  try {
    await createPluginFixture(root, { version: "0.4.0", withMedia: true });
    const packed = await prepareEmDashRelease({
      rootDir: root,
      version: "0.4.0",
      runPluginCli: fakePluginCliSync,
    });
    const media = await prepareListingMedia({
      root,
      manifestFile: ".emdash-release/emdash-plugin.jsonc",
      expectedSlug: "dinkus-demo",
      ref: "refs/tags/v0.4.0",
    });
    assert.equal(media.images.length, 1);

    // 1. Untampered artifact passes pre-attestation check
    const okResult = await verifyDownloadedPackArtifact({
      artifactDir: packed.releaseDir,
      bundleName: packed.bundleName,
      expectedSha256: packed.bundleSha256,
      expectedSize: packed.bundleSize,
      expectedChecksum: packed.bundleChecksum,
      expectedMediaManifestSha256: media.mediaManifestSha256,
      expectedManifestSlug: "dinkus-demo",
      expectedManifestVersion: "0.4.0",
      expectedPublisherDid: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
    });
    assert.equal(okResult.ok, true);

    // 2. Tamper 1 byte of the downloaded bundle -> MUST fail closed before attestation!
    const origBytes = await readFile(packed.bundlePath);
    const tampered = Buffer.from(origBytes);
    tampered[tampered.length - 1] ^= 0xff;
    await writeFile(packed.bundlePath, tampered);

    const badBundle = await verifyDownloadedPackArtifact({
      artifactDir: packed.releaseDir,
      bundleName: packed.bundleName,
      expectedSha256: packed.bundleSha256,
      expectedSize: packed.bundleSize,
      expectedChecksum: packed.bundleChecksum,
      expectedMediaManifestSha256: media.mediaManifestSha256,
    });
    assert.equal(badBundle.ok, false);
    assert.match(badBundle.reasons.join("; "), /bundle SHA-256 mismatch/);

    // Restore bundle, tamper listing image -> MUST fail closed before attestation!
    await writeFile(packed.bundlePath, origBytes);
    await writeFile(join(packed.releaseDir, "assets/listing/icon.png"), Buffer.concat([PNG_HEADER, Buffer.from([1])]));
    const badMedia = await verifyDownloadedPackArtifact({
      artifactDir: packed.releaseDir,
      bundleName: packed.bundleName,
      expectedSha256: packed.bundleSha256,
      expectedSize: packed.bundleSize,
      expectedChecksum: packed.bundleChecksum,
      expectedMediaManifestSha256: media.mediaManifestSha256,
    });
    assert.equal(badMedia.ok, false);
    assert.match(badMedia.reasons.join("; "), /media manifest SHA-256 mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prepareListingMedia rejects invalid image bytes and supports empty optional media", async () => {
  const root = await mkdtemp(join(tmpdir(), "media-check-"));
  try {
    await createPluginFixture(root, { version: "0.5.0", withMedia: false });
    await prepareEmDashRelease({ rootDir: root, version: "0.5.0", runPluginCli: fakePluginCliSync });

    const empty = await prepareListingMedia({
      root,
      manifestFile: ".emdash-release/emdash-plugin.jsonc",
      expectedSlug: "dinkus-demo",
      ref: "refs/tags/v0.5.0",
    });
    assert.deepEqual(empty.images, []);

    // Corrupt image bytes must be rejected
    await mkdir(join(root, "assets/listing"), { recursive: true });
    await writeFile(join(root, "assets/listing/bad.png"), Buffer.from("not-a-png"));
    await writeFile(
      join(root, ".emdash-release/emdash-plugin.jsonc"),
      JSON.stringify({
        slug: "dinkus-demo",
        version: "0.5.0",
        publisher: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        release: { artifacts: { icon: { file: "assets/listing/bad.png" } } },
      }),
    );
    await assert.rejects(
      () =>
        prepareListingMedia({
          root,
          manifestFile: ".emdash-release/emdash-plugin.jsonc",
          expectedSlug: "dinkus-demo",
          ref: "refs/tags/v0.5.0",
        }),
      /Unsupported image bytes/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prepareEmDashRelease supports custom distDir and generic confinedPath staging of sections and registry media", async () => {
  const root = await mkdtemp(join(tmpdir(), "prep-sandbox-dist-"));
  try {
    await mkdir(join(root, "dist/sandbox"), { recursive: true });
    await mkdir(join(root, "docs/registry"), { recursive: true });
    await mkdir(join(root, "assets/registry"), { recursive: true });
    await writeFile(join(root, "dist/sandbox/plugin.mjs"), "export default { id: 'payments' };\n");
    await writeFile(join(root, "dist/sandbox/manifest.json"), JSON.stringify({ version: "0.8.0" }));
    await writeFile(join(root, "docs/registry/description.md"), "# Payments\n");
    await writeFile(join(root, "assets/registry/payments.png"), PNG_HEADER);
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ name: "@dinkuskit/payments", version: "0.8.0", type: "module", license: "MIT" }),
    );
    await writeFile(
      join(root, "package-lock.json"),
      JSON.stringify({ name: "@dinkuskit/payments", version: "0.8.0", packages: { "": { version: "0.8.0" } } }),
    );
    await writeFile(
      join(root, "emdash-plugin.jsonc"),
      JSON.stringify({
        slug: "dinkus-payments",
        name: "DinkusKit Payments",
        publisher: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        sections: {
          description: { file: "./docs/registry/description.md" },
        },
        release: {
          artifacts: {
            icon: { file: "./assets/registry/payments.png" },
          },
        },
      }),
    );

    const packed = await prepareEmDashRelease({
      rootDir: root,
      distDir: "dist/sandbox",
      version: "0.8.0",
      runPluginCli: ({ selector, tempDir, receiptPath, expectedBundleRel, stagedPluginConfig }) => {
        // Verify declared section docs and media were staged into isolated tempDir
        assert.equal(readFileSync(join(tempDir, "docs/registry/description.md"), "utf8"), "# Payments\n");
        assert.deepEqual(readFileSync(join(tempDir, "assets/registry/payments.png")), PNG_HEADER);
        return fakePluginCliSync({ selector, tempDir, receiptPath, expectedBundleRel, stagedPluginConfig });
      },
    });
    assert.equal(packed.slug, "dinkus-payments");
    assert.deepEqual(await readFile(join(packed.releaseDir, "assets/registry/payments.png")), PNG_HEADER);
    assert.equal(await readFile(join(packed.releaseDir, "docs/registry/description.md"), "utf8"), "# Payments\n");

    const media = await prepareListingMedia({
      root,
      manifestFile: ".emdash-release/emdash-plugin.jsonc",
      expectedSlug: "dinkus-payments",
      ref: "refs/tags/v0.8.0",
    });
    assert.equal(media.images.length, 1);

    const verified = await verifyDownloadedPackArtifact({
      artifactDir: packed.releaseDir,
      bundleName: packed.bundleName,
      expectedSha256: packed.bundleSha256,
      expectedSize: packed.bundleSize,
      expectedChecksum: packed.bundleChecksum,
      expectedMediaManifestSha256: media.mediaManifestSha256,
    });
    assert.equal(verified.ok, true);

    // Path traversal on distDir fails closed
    await assert.rejects(
      () => prepareEmDashRelease({ rootDir: root, distDir: "../escape", version: "0.8.0", runPluginCli: fakePluginCliSync }),
      /Path leaves allowed root/,
    );

    // Path traversal in declared sections.*.file fails closed
    await writeFile(
      join(root, "emdash-plugin.jsonc"),
      JSON.stringify({
        slug: "dinkus-payments",
        name: "DinkusKit Payments",
        publisher: "did:plc:ekk4pjmkh3k3ql2kfoex3qt4",
        sections: {
          description: { file: "../outside.md" },
        },
      }),
    );
    await assert.rejects(
      () => prepareEmDashRelease({ rootDir: root, distDir: "dist/sandbox", version: "0.8.0", runPluginCli: fakePluginCliSync }),
      /Path leaves allowed root/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

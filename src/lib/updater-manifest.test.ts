import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addUpdaterPlatform,
  buildUpdaterManifest,
  LINUX_UPDATER_PLATFORM,
  linuxUpdaterAsset,
  MACOS_UPDATER_PLATFORM,
  macosUpdaterAsset,
  releaseAssetUrl,
  UPDATER_MANIFEST_URL,
} from "./updater-manifest.mjs";

const signature = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==";

describe("releaseAssetUrl", () => {
  it("points at that version's asset", () => {
    expect(releaseAssetUrl("1.2.0", macosUpdaterAsset("1.2.0"))).toBe(
      "https://github.com/jordanpapaleo/forge/releases/download/v1.2.0/Forge_1.2.0_aarch64.app.tar.gz",
    );
    expect(releaseAssetUrl("v1.2.0", linuxUpdaterAsset("v1.2.0"))).toBe(
      "https://github.com/jordanpapaleo/forge/releases/download/v1.2.0/Forge_1.2.0_amd64.AppImage",
    );
  });
});

describe("buildUpdaterManifest", () => {
  it("embeds the signature and a versioned download url", () => {
    const manifest = buildUpdaterManifest({
      version: "v1.2.0",
      notes: "Forge 1.2.0",
      pubDate: "2026-11-04T00:00:00Z",
      platforms: {
        [MACOS_UPDATER_PLATFORM]: {
          signature: `${signature}\n`,
          url: releaseAssetUrl("1.2.0", macosUpdaterAsset("1.2.0")),
        },
      },
    });
    expect(manifest).toEqual({
      version: "1.2.0",
      notes: "Forge 1.2.0",
      pub_date: "2026-11-04T00:00:00Z",
      platforms: {
        "darwin-aarch64": {
          signature,
          url: "https://github.com/jordanpapaleo/forge/releases/download/v1.2.0/Forge_1.2.0_aarch64.app.tar.gz",
        },
      },
    });
  });

  it("rejects a platform with no signature", () => {
    expect(() =>
      buildUpdaterManifest({
        version: "1.2.0",
        pubDate: "2026-11-04T00:00:00Z",
        platforms: { [MACOS_UPDATER_PLATFORM]: { signature: "  ", url: "https://example.com" } },
      }),
    ).toThrow(/signature/);
  });
});

describe("addUpdaterPlatform", () => {
  it("keeps platforms already on the manifest", () => {
    const mac = buildUpdaterManifest({
      version: "1.2.0",
      notes: "Forge 1.2.0",
      pubDate: "2026-11-04T00:00:00Z",
      platforms: {
        [MACOS_UPDATER_PLATFORM]: {
          signature,
          url: releaseAssetUrl("1.2.0", macosUpdaterAsset("1.2.0")),
        },
      },
    });
    const merged = addUpdaterPlatform(mac, LINUX_UPDATER_PLATFORM, {
      signature: "linux-sig",
      url: releaseAssetUrl("1.2.0", linuxUpdaterAsset("1.2.0")),
    });
    expect(merged.platforms[MACOS_UPDATER_PLATFORM]?.url).toContain("/v1.2.0/");
    expect(merged.platforms[LINUX_UPDATER_PLATFORM]?.signature).toBe("linux-sig");
    expect(merged.version).toBe("1.2.0");
  });
});

describe("updater config and release publishing", () => {
  const config = JSON.parse(readFileSync(`${process.cwd()}/src-tauri/tauri.conf.json`, "utf8")) as {
    plugins: { updater: { pubkey: string; endpoints: string[] } };
  };
  const releaseSh = readFileSync(`${process.cwd()}/release.sh`, "utf8");
  const workflow = readFileSync(`${process.cwd()}/.github/workflows/release.yml`, "utf8");

  it("points the app at the latest.json endpoint and embeds a minisign public key", () => {
    expect(config.plugins.updater.endpoints).toEqual([UPDATER_MANIFEST_URL]);
    const decoded = atob(config.plugins.updater.pubkey);
    expect(decoded.startsWith("untrusted comment: minisign public key:")).toBe(true);
  });

  it("publishes the manifest for the new release and does not delete older ones", () => {
    expect(releaseSh).toContain("latest.json");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: matches a shell variable
    expect(releaseSh).toContain('UPDATER_ASSET="Forge_${NEW_VERSION}_aarch64.app.tar.gz"');
    expect(releaseSh).not.toMatch(/gh release delete/);
    expect(releaseSh).not.toMatch(/releases\/delete/);
    expect(workflow).not.toMatch(/gh release delete/);
  });

  it("puts the version in every release file name", () => {
    for (const unversioned of ["Forge_aarch64.dmg", "Forge.app.tar.gz"]) {
      expect(releaseSh).not.toContain(unversioned);
    }
    expect(releaseSh).toContain('RELEASE_ASSETS=("$DMG_ASSET")');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: matches a shell variable
    expect(workflow).toContain('VERSION="${TAG#v}"');
    expect(workflow).not.toMatch(/Forge_amd64/);
  });

  it("keeps the Node CLI out of the module the app imports", () => {
    const manifest = readFileSync(`${process.cwd()}/src/lib/updater-manifest.mjs`, "utf8");
    const checker = readFileSync(`${process.cwd()}/src/lib/check-for-updates.ts`, "utf8");
    expect(manifest).not.toMatch(/node:fs|node:url|process\.argv/);
    expect(checker).not.toMatch(/node:fs|write-updater-manifest/);
    expect(releaseSh).toContain("scripts/write-updater-manifest.mjs");
    expect(releaseSh).not.toContain("node src/lib/updater-manifest.mjs");
    expect(workflow).toContain("scripts/write-updater-manifest.mjs");
  });
});

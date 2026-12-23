#!/usr/bin/env node
// 更新源解析自测：版本比较、渠道过滤、文件名与校验值绑定。
// 用法：node web/scripts/update-selftest.mjs

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const webSrc = path.join(repoRoot, "web", "src");
const tsc = path.join(repoRoot, "web", "node_modules", "typescript", "bin", "tsc");

let pass = 0;
let fail = 0;
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log("  PASS  " + name);
  } catch (error) {
    fail++;
    console.log("  FAIL  " + name + "\n        " + (error && error.message));
  }
}

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-update-"));
try {
  const outDir = path.join(tmpRoot, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), '{ "type": "commonjs" }\n');
  const res = spawnSync(
    process.execPath,
    [
      tsc,
      path.join(webSrc, "lib/updateFeed.ts"),
      "--outDir", outDir,
      "--module", "commonjs",
      "--target", "ES2022",
      "--moduleResolution", "node10",
      "--skipLibCheck",
    ],
    { stdio: "inherit" },
  );
  if (res.status !== 0) throw new Error("tsc 编译失败，无法运行自测");
  const require = createRequire(path.join(outDir, "noop.cjs"));
  const { compareVersions, selectUpdate } = require("./lib/updateFeed.js");

  const sha = "a".repeat(64);
  const digest = "sha256:" + sha;
  const asset = (name, url, extra = {}) => ({
    name,
    size: 123456789,
    digest,
    browser_download_url:
      url || "https://github.com/NorthOpen/4E-NEXT/releases/download/" + encodeURIComponent(extra.tag || "4E-NEXT-Desktop-V0.6.0") + "/" + name,
    ...extra,
  });
  const release = (tag, assets, extra = {}) => ({
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets,
    ...extra,
  });
  const desktopAsset = (version) => "4E-NEXT-" + version + "-setup.exe";
  const desktopRelease = (version, extra = {}) => {
    const tag = "4E-NEXT-Desktop-V" + version;
    return release(tag, [asset(desktopAsset(version), null, { tag })], extra);
  };

  test("语义版本比较：数值比较与预发布顺序", () => {
    assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
    assert.equal(compareVersions("0.6.0", "0.6.0-rc.1"), 1);
    assert.equal(compareVersions("0.6.0-rc.2", "0.6.0-rc.1"), 1);
    assert.equal(compareVersions("0.5.0", "0.5.0"), 0);
  });

  test("桌面渠道：忽略草稿、预发布、其他平台和不合规附件", () => {
    const releases = [
      desktopRelease("0.5.0"),
      release("4E-NEXT-Desktop-V0.7.0", [asset(desktopAsset("0.7.0"))], { prerelease: true }),
      release("4E-NEXT-Desktop-V0.8.0", [asset(desktopAsset("0.8.0"))], { draft: true }),
      release("4E-NEXT-Android-V0.9.0", [asset("4E-NEXT-0.9.0-android.apk")]),
      release("4E-NEXT-Desktop-V0.6.1", [{ ...asset(desktopAsset("0.6.1")), digest: null }]),
      desktopRelease("0.6.0"),
    ];
    const picked = selectUpdate(releases, "windows-installer", "0.5.0");
    assert.equal(picked.latestVersion, "0.6.0");
    assert.equal(picked.update.version, "0.6.0");
    assert.equal(picked.update.assetName, "4E-NEXT-0.6.0-setup.exe");
    assert.equal(picked.update.sha256, sha);
    assert.match(picked.update.downloadUrl, /NorthOpen\/4E-NEXT\/releases\/download\/4E-NEXT-Desktop-V0\.6\.0\//);
    assert.equal(picked.update.releaseUrl, "https://github.com/NorthOpen/4E-NEXT/releases/tag/4E-NEXT-Desktop-V0.6.0");
  });

  test("已是最新版本时不提供更新包", () => {
    const picked = selectUpdate([desktopRelease("0.5.0")], "windows-installer", "0.5.0");
    assert.equal(picked.latestVersion, "0.5.0");
    assert.equal(picked.update, null);
  });

  test("下载地址必须指向本仓库正式 GitHub Release", () => {
    const tag = "4E-NEXT-Desktop-V0.6.0";
    const badHost = asset(desktopAsset("0.6.0"), "https://example.com/" + tag + "/" + desktopAsset("0.6.0"));
    const badRepo = asset(desktopAsset("0.6.0"), "https://github.com/other/repo/releases/download/" + tag + "/" + desktopAsset("0.6.0"));
    const wrongTag = asset(
      desktopAsset("0.6.0"),
      "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.1/" + desktopAsset("0.6.0"),
    );
    const picked = selectUpdate(
      [release(tag, [badHost, badRepo, wrongTag]), desktopRelease("0.5.0")],
      "windows-installer",
      "0.5.0",
    );
    assert.equal(picked.latestVersion, "0.5.0");
    assert.equal(picked.update, null);
  });

  test("Android 与 Linux 只选择各自的精确附件", () => {
    const androidTag = "4E-NEXT-Android-V0.6.0";
    const androidName = "4E-NEXT-0.6.0-android.apk";
    const linuxTag = "4E-NEXT-Linux-V0.6.0";
    const linuxName = "4E-NEXT-0.6.0-linux-x64.AppImage";
    const releases = [
      release(androidTag, [asset(androidName, null, { tag: androidTag })]),
      release(linuxTag, [asset(linuxName, null, { tag: linuxTag })]),
    ];
    assert.equal(selectUpdate(releases, "android-apk", "0.5.0").update.assetName, androidName);
    assert.equal(selectUpdate(releases, "linux-appimage", "0.5.0").update.assetName, linuxName);
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

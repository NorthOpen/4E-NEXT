#!/usr/bin/env node
// 桌面端更新安装参数校验自测（不启动 Electron）。
// 用法：node desktop/scripts/updater-selftest.mjs

import { createRequire } from "node:module";
import Module from "node:module";
import assert from "node:assert/strict";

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

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") {
    return { app: { isPackaged: true, getPath: () => "unused" }, net: { fetch: async () => { throw new Error("unused"); } } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const require = createRequire(import.meta.url);
const { validateRequest } = require("../main/updater.js");
Module._load = originalLoad;

const sha = "A".repeat(64);
function valid(overrides = {}) {
  return {
    version: "0.6.0",
    assetName: "4E-NEXT-0.6.0-setup.exe",
    sha256: sha,
    size: 123456,
    url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/4E-NEXT-0.6.0-setup.exe",
    ...overrides,
  };
}

test("接受仓库正式发布的 Windows 安装包", () => {
  const req = validateRequest(valid(), "windows-installer");
  assert.equal(req.sha256, sha.toLowerCase());
  assert.equal(req.version, "0.6.0");
  assert.equal(req.assetName, "4E-NEXT-0.6.0-setup.exe");
});

test("接受仓库正式发布的 Linux AppImage", () => {
  const req = validateRequest(
    valid({
      version: "0.6.0",
      assetName: "4E-NEXT-0.6.0-linux-x64.AppImage",
      url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Linux-V0.6.0/4E-NEXT-0.6.0-linux-x64.AppImage",
    }),
    "linux-appimage",
  );
  assert.equal(req.assetName, "4E-NEXT-0.6.0-linux-x64.AppImage");
});

test("拒绝外站、非 HTTPS、其他仓库和路径不精确的地址", () => {
  const urls = [
    valid({ url: "http://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/4E-NEXT-0.6.0-setup.exe" }).url,
    valid({ url: "https://github.com.evil.test/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/4E-NEXT-0.6.0-setup.exe" }).url,
    valid({ url: "https://github.com/other/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/4E-NEXT-0.6.0-setup.exe" }).url,
    valid({ url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/other.exe" }).url,
    valid({ url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.1/4E-NEXT-0.6.0-setup.exe" }).url,
    "not-a-url",
  ];
  for (const url of urls) {
    assert.throws(() => validateRequest(valid({ url }), "windows-installer"));
  }
});

test("拒绝错误文件名、校验值、版本、大小与类型", () => {
  for (const patch of [
    { assetName: "other.exe" },
    { sha256: "1234" },
    { sha256: "z".repeat(64) },
    { version: "0.6.0/../../x" },
    { size: 0 },
    { size: -1 },
    { size: 600 * 1024 * 1024 },
  ]) {
    assert.throws(() => validateRequest(valid(patch), "windows-installer"));
  }
});

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

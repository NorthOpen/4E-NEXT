#!/usr/bin/env node
// 自动更新服务自测：每日首次启动门控、手动检查、调用原生安装。
// 用法：node web/scripts/update-service-selftest.mjs

import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
let esbuildEntry;
try {
  const vitePkg = realpathSync(path.join(repoRoot, "web", "node_modules", "vite", "package.json"));
  esbuildEntry = createRequire(vitePkg).resolve("esbuild");
} catch {
  console.error("无法解析 Vite 使用的 esbuild，无法运行更新服务自测。");
  process.exit(1);
}
if (!existsSync(esbuildEntry)) {
  console.error("找不到 esbuild（" + esbuildEntry + "），无法运行更新服务自测。");
  process.exit(1);
}

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log("  PASS  " + name);
  } catch (error) {
    fail++;
    console.log("  FAIL  " + name + "\n        " + (error && error.message));
  }
}

const sha = "a".repeat(64);
const assetName = "4E-NEXT-0.6.0-setup.exe";
const nextRelease = [{
  tag_name: "4E-NEXT-Desktop-V0.6.0",
  draft: false,
  prerelease: false,
  assets: [{
    name: assetName,
    size: 1000,
    digest: "sha256:" + sha,
    browser_download_url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.6.0/" + assetName,
  }],
}];

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-update-service-"));
const stubPlatform = path.join(tmpRoot, "test-platform.mjs");
const outFile = path.join(tmpRoot, "update-service.mjs");
let generation = 0;

writeFileSync(
  stubPlatform,
  [
    'const test = globalThis.__updateTest;',
    'if (!test) throw new Error("更新服务自测尚未初始化");',
    'export const platform = {',
    '  kind: "desktop",',
    '  version: "0.5.0",',
    '  nativeTransport: true,',
    '  fonts: { sansStylesheet: null },',
    '  storage: {',
    '    label: "测试存储",',
    '    getItem: (key) => test.store.has(key) ? test.store.get(key) : null,',
    '    setItem: (key, value) => { test.store.set(String(key), String(value)); },',
    '    removeItem: (key) => { test.store.delete(key); },',
    '    keys: () => [...test.store.keys()],',
    '    usage: () => ({ used: 0, total: 0, keys: test.store.size }),',
    '  },',
    '  files: { async saveText() { return { ok: true }; }, async saveBlob() { return { ok: true }; } },',
    '  updates: {',
    '    target: "windows-installer",',
    '    supported: test.supported !== false,',
    '    reason: test.supported === false ? "测试中不支持自安装" : undefined,',
    '    async install(req) {',
    '      test.installRequests.push(req);',
    '      if (test.installError) throw new Error(test.installError);',
    '      return { message: "installer-started" };',
    '    },',
    '  },',
    '  async http() { throw new Error("unused"); },',
    '};',
    '',
  ].join("\n"),
);

const esbuild = await import(pathToFileURL(esbuildEntry).href);
await esbuild.build({
  entryPoints: [path.join(repoRoot, "web", "src", "lib", "updateService.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  outfile: outFile,
  alias: { "@platform": stubPlatform },
  logLevel: "silent",
});

function localDate() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return now.getFullYear() + "-" + p(now.getMonth() + 1) + "-" + p(now.getDate());
}

async function loadFresh() {
  generation += 1;
  return import(pathToFileURL(outFile).href + "?v=" + generation);
}

function resetTest(extra = {}) {
  const testState = {
    store: new Map(),
    releases: nextRelease,
    fetchCalls: 0,
    fetchError: null,
    installRequests: [],
    installError: null,
    supported: true,
  };
  Object.assign(testState, extra);
  globalThis.__updateTest = testState;
  globalThis.fetch = async () => {
    testState.fetchCalls++;
    if (testState.fetchError) throw new Error(testState.fetchError);
    return { ok: true, status: 200, json: async () => testState.releases };
  };
  return testState;
}

async function waitFor(predicate, timeout = 4000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("等待更新服务状态超时");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

try {
  await test("每日首次启动自动检查，同日再次启动不重复请求", async () => {
    const state = resetTest();
    const mod = await loadFresh();
    mod.initAutomaticUpdateCheck();
    await waitFor(() => mod.getAppUpdateSnapshot().status === "available");
    assert.equal(state.fetchCalls, 1);
    assert.equal(state.store.get("4enext.updateCheck.v1"), localDate());
    assert.equal(mod.getAppUpdateSnapshot().update.version, "0.6.0");

    const again = await loadFresh();
    assert.equal(again.getAppUpdateSnapshot().status, "available");
    assert.equal(again.getAppUpdateSnapshot().latestVersion, "0.6.0");
    assert.equal(again.getAppUpdateSnapshot().update.version, "0.6.0");
    again.initAutomaticUpdateCheck();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(state.fetchCalls, 1);
  });

  await test("跨天后下一次启动会重新自动检查", async () => {
    const state = resetTest({ store: new Map([["4enext.updateCheck.v1", "2000-01-01"]]), releases: [] });
    state.releases = [{
      tag_name: "4E-NEXT-Desktop-V0.5.0",
      draft: false,
      prerelease: false,
      assets: [{
        name: "4E-NEXT-0.5.0-setup.exe",
        size: 1000,
        digest: "sha256:" + sha,
        browser_download_url: "https://github.com/NorthOpen/4E-NEXT/releases/download/4E-NEXT-Desktop-V0.5.0/4E-NEXT-0.5.0-setup.exe",
      }],
    }];
    const mod = await loadFresh();
    mod.initAutomaticUpdateCheck();
    await waitFor(() => mod.getAppUpdateSnapshot().status === "current");
    assert.equal(state.fetchCalls, 1);
    assert.equal(state.store.get("4enext.updateCheck.v1"), localDate());
    assert.equal(mod.getAppUpdateSnapshot().latestVersion, "0.5.0");
  });

  await test("自动检查失败只记录提示，同日启动不再轰炸网络", async () => {
    const state = resetTest({ fetchError: "Failed to fetch" });
    const mod = await loadFresh();
    mod.initAutomaticUpdateCheck();
    await waitFor(() => mod.getAppUpdateSnapshot().status === "error");
    assert.match(mod.getAppUpdateSnapshot().error, /检查网络/);
    assert.equal(state.fetchCalls, 1);
    const again = await loadFresh();
    again.initAutomaticUpdateCheck();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(state.fetchCalls, 1);
  });

  await test("手动检查到新版本后调用原生安装并传递校验信息", async () => {
    const state = resetTest();
    const mod = await loadFresh();
    await mod.checkForUpdates();
    assert.equal(mod.getAppUpdateSnapshot().status, "available");
    assert.equal(mod.getAppUpdateSnapshot().latestVersion, "0.6.0");
    await mod.installUpdate();
    assert.equal(state.installRequests.length, 1);
    assert.equal(state.installRequests[0].sha256, sha);
    assert.equal(state.installRequests[0].version, "0.6.0");
    assert.equal(state.installRequests[0].size, 1000);
    assert.equal(mod.getAppUpdateSnapshot().notice, "installer-started");
  });

  await test("安装失败保留已发现版本并允许重试", async () => {
    const state = resetTest({ installError: "simulated-install-error" });
    const mod = await loadFresh();
    await mod.checkForUpdates();
    await mod.installUpdate();
    assert.equal(mod.getAppUpdateSnapshot().status, "available");
    assert.equal(mod.getAppUpdateSnapshot().error, "simulated-install-error");
    assert.equal(mod.getAppUpdateSnapshot().update.version, "0.6.0");
    state.installError = null;
    await mod.installUpdate();
    assert.equal(mod.getAppUpdateSnapshot().notice, "installer-started");
    assert.equal(mod.getAppUpdateSnapshot().error, undefined);
  });

  await test("不支持自安装的构建不会自动检查", async () => {
    const state = resetTest({ supported: false });
    const mod = await loadFresh();
    mod.initAutomaticUpdateCheck();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.equal(state.fetchCalls, 0);
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

#!/usr/bin/env node
// 网页端凭据存储策略自测：跑的是真正的 ai/config.ts 与 sync/config.ts。
//
// 用法：node web/scripts/credentials-selftest.mjs
//
// 必须钉住的行为：
//   · 网页端保存 AI Key / WebDAV 应用密码后，持久存储里不出现它们的值；
//   · 旧版曾写入 localStorage 的明文，在加载时被接进当前会话内存并从存储清除；
//   · 模块重新加载（模拟刷新）后，网页端凭据消失，但非敏感配置还在；
//   · 桌面端仍允许 device 持久化，也仍支持 session 不落盘。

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
  // esbuild 是 Vite 的依赖，pnpm 严格布局下不在 web/node_modules 顶层。
  const vitePkg = realpathSync(path.join(repoRoot, "web", "node_modules", "vite", "package.json"));
  esbuildEntry = createRequire(vitePkg).resolve("esbuild");
} catch {
  console.error("无法解析 Vite 使用的 esbuild，无法运行真实配置模块自测。");
  process.exit(1);
}
if (!existsSync(esbuildEntry)) {
  console.error("找不到 esbuild（" + esbuildEntry + "），无法运行真实配置模块自测。");
  process.exit(1);
}

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log("  PASS  " + name);
  } catch (e) {
    fail++;
    console.log("  FAIL  " + name + "\n        " + (e && e.message));
  }
}

const AI_KEY = "4enext.ai.v1";
const WEBDAV_KEY = "4enext.webdav.v1";
const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-credentials-"));
const stubPlatform = path.join(tmpRoot, "test-platform.mjs");
const outFile = path.join(tmpRoot, "credentials.mjs");
let generation = 0;

/** 给临时 bundle 用的平台替身；持久存储放在 globalThis，跨模块重新加载仍然存在。 */
writeFileSync(
  stubPlatform,
  [
    'const state = globalThis.__credTestState;',
    'if (!(state instanceof Map)) throw new Error("凭据自测的存储尚未初始化");',
    'export const platform = {',
    '  kind: globalThis.__credTestKind,',
    '  version: "test",',
    '  nativeTransport: false,',
    '  fonts: { sansStylesheet: null },',
    '  storage: {',
    '    label: "测试存储",',
    '    getItem(key) { return state.has(key) ? state.get(key) : null; },',
    '    setItem(key, value) { state.set(String(key), String(value)); },',
    '    removeItem(key) { state.delete(key); },',
    '    keys() { return [...state.keys()]; },',
    '    usage() { return { used: 0, total: 0, keys: state.size }; },',
    '  },',
    '  files: {',
    '    async saveText() { return { ok: true }; },',
    '    async saveBlob() { return { ok: true }; },',
    '  },',
    '  async http() { throw new Error("凭据自测不发起网络请求"); },',
    '};',
    '',
  ].join("\n"),
);

const esbuild = await import(pathToFileURL(esbuildEntry).href);
await esbuild.build({
  stdin: {
    contents: [
      'export { loadAiConfig, saveAiConfig, AI_KEY_SESSION_ONLY } from "./web/src/lib/ai/config.ts";',
      'export { loadSyncConfig, saveSyncConfig, SYNC_PASSWORD_SESSION_ONLY } from "./web/src/lib/sync/config.ts";',
    ].join("\n"),
    resolveDir: repoRoot,
    sourcefile: "credentials-selftest-entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  outfile: outFile,
  alias: { "@platform": stubPlatform },
  logLevel: "silent",
});

/** 每次调用获得全新的模块状态，模拟一次页面刷新；storage Map 可以跨刷新保留。 */
async function importFresh(kind, initial = {}) {
  globalThis.__credTestKind = kind;
  globalThis.__credTestState = new Map(Object.entries(initial));
  generation += 1;
  return import(pathToFileURL(outFile).href + "?v=" + generation);
}

/** 保留当前模拟的持久存储，只重新求值模块；等价于真实浏览器刷新页面。 */
async function reloadWithSameStorage(kind) {
  globalThis.__credTestKind = kind;
  generation += 1;
  return import(pathToFileURL(outFile).href + "?v=" + generation);
}

function storedJson(store, key) {
  const raw = store.get(key);
  assert.equal(typeof raw, "string", key + " 应已写入");
  return JSON.parse(raw);
}

try {
  await test("网页端 AI：旧明文迁移到内存并从 localStorage 清除", async () => {
    const mod = await importFresh("web", {
      [AI_KEY]: JSON.stringify({
        providerId: "deepseek",
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-flash",
        apiKey: "legacy-current-key",
        apiKeys: { deepseek: "legacy-current-key", openai: "legacy-other-key" },
        keyStorage: "device",
      }),
    });
    assert.equal(mod.AI_KEY_SESSION_ONLY, true);
    const cfg = mod.loadAiConfig();
    assert.equal(cfg.keyStorage, "session");
    assert.equal(cfg.apiKey, "legacy-current-key");
    assert.equal(cfg.apiKeys.openai, "legacy-other-key");
    const stored = storedJson(globalThis.__credTestState, AI_KEY);
    assert.equal(stored.keyStorage, "session");
    assert.equal(stored.apiKey, "");
    assert.deepEqual(stored.apiKeys, {});
    const raw = globalThis.__credTestState.get(AI_KEY);
    assert.equal(raw.includes("legacy-current-key"), false);
    assert.equal(raw.includes("legacy-other-key"), false);
    assert.equal(stored.baseUrl, "https://api.deepseek.com");
  });

  await test("网页端 AI：保存新 Key 不落盘，刷新后凭据消失而配置仍在", async () => {
    const mod = await importFresh("web", {
      [AI_KEY]: JSON.stringify({
        providerId: "deepseek",
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-flash",
        keyStorage: "session",
        apiKey: "",
        apiKeys: {},
      }),
    });
    const cfg = mod.loadAiConfig();
    assert.equal(cfg.keyStorage, "session");
    assert.equal(
      mod.saveAiConfig({
        ...cfg,
        apiKey: "new-web-key",
        apiKeys: { deepseek: "new-web-key" },
        keyStorage: "device",
      }),
      true,
    );
    const stored = storedJson(globalThis.__credTestState, AI_KEY);
    assert.equal(stored.keyStorage, "session");
    assert.equal(stored.apiKey, "");
    assert.deepEqual(stored.apiKeys, {});
    assert.equal(globalThis.__credTestState.get(AI_KEY).includes("new-web-key"), false);
    assert.equal(mod.loadAiConfig().apiKey, "new-web-key");

    const refreshed = (await reloadWithSameStorage("web")).loadAiConfig();
    assert.equal(refreshed.apiKey, "");
    assert.equal(refreshed.apiKeys.deepseek, undefined);
    assert.equal(refreshed.baseUrl, "https://api.deepseek.com");
  });

  await test("网页端 AI：只存一把旧 apiKey 也会被清除", async () => {
    const mod = await importFresh("web", {
      [AI_KEY]: JSON.stringify({ providerId: "openai", apiKey: "single-legacy-key", keyStorage: "device" }),
    });
    assert.equal(mod.loadAiConfig().apiKey, "single-legacy-key");
    assert.equal(globalThis.__credTestState.get(AI_KEY).includes("single-legacy-key"), false);
    assert.equal(storedJson(globalThis.__credTestState, AI_KEY).apiKey, "");
  });

  await test("网页端 WebDAV：旧明文迁移到内存并从 localStorage 清除", async () => {
    const mod = await importFresh("web", {
      [WEBDAV_KEY]: JSON.stringify({
        url: "https://dav.example/",
        username: "tester",
        password: "legacy-dav-password",
        dir: "4enext",
        enabled: true,
      }),
    });
    assert.equal(mod.SYNC_PASSWORD_SESSION_ONLY, true);
    const cfg = mod.loadSyncConfig();
    assert.equal(cfg.password, "legacy-dav-password");
    assert.equal(cfg.url, "https://dav.example/");
    assert.equal(cfg.enabled, true);
    const stored = storedJson(globalThis.__credTestState, WEBDAV_KEY);
    assert.equal(stored.password, "");
    assert.equal(globalThis.__credTestState.get(WEBDAV_KEY).includes("legacy-dav-password"), false);
  });

  await test("网页端 WebDAV：保存新密码不落盘，刷新后需重填", async () => {
    const mod = await importFresh("web");
    const cfg = { ...mod.loadSyncConfig(), url: "https://dav.example/", username: "tester", password: "new-dav-password" };
    assert.equal(mod.saveSyncConfig(cfg), true);
    const stored = storedJson(globalThis.__credTestState, WEBDAV_KEY);
    assert.equal(stored.password, "");
    assert.equal(stored.username, "tester");
    assert.equal(globalThis.__credTestState.get(WEBDAV_KEY).includes("new-dav-password"), false);
    assert.equal(mod.loadSyncConfig().password, "new-dav-password");

    const refreshed = (await reloadWithSameStorage("web")).loadSyncConfig();
    assert.equal(refreshed.password, "");
    assert.equal(refreshed.username, "tester");
  });

  await test("桌面端：device 继续持久化，session 仍然只存内存", async () => {
    const mod = await importFresh("desktop");
    assert.equal(mod.AI_KEY_SESSION_ONLY, false);
    assert.equal(mod.SYNC_PASSWORD_SESSION_ONLY, false);
    const cfg = {
      ...mod.loadAiConfig(),
      providerId: "deepseek",
      apiKey: "desktop-key",
      apiKeys: { deepseek: "desktop-key" },
      keyStorage: "device",
    };
    assert.equal(mod.saveAiConfig(cfg), true);
    assert.equal(storedJson(globalThis.__credTestState, AI_KEY).apiKey, "desktop-key");

    const reloaded = await reloadWithSameStorage("desktop");
    assert.equal(reloaded.loadAiConfig().apiKey, "desktop-key");

    const dav = { ...reloaded.loadSyncConfig(), url: "https://dav.example/", username: "tester", password: "desktop-dav-password" };
    assert.equal(reloaded.saveSyncConfig(dav), true);
    assert.equal(storedJson(globalThis.__credTestState, WEBDAV_KEY).password, "desktop-dav-password");

    assert.equal(reloaded.saveAiConfig({ ...cfg, keyStorage: "session", apiKey: "desktop-session-key" }), true);
    assert.equal(storedJson(globalThis.__credTestState, AI_KEY).apiKey, "");
  });
} finally {
  // 清理临时 bundle；动态 import 已完成，不影响断言结果。
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

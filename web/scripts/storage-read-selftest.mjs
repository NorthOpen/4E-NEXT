#!/usr/bin/env node
// 人物卡存档读取的自测：把「空存档」与「读取失败」钉成两件不同的事。
//
//   用法：node web/scripts/storage-read-selftest.mjs
//
// 背景（2026-12 手机版用户测试）：导出图片/JSON 时会拉起安卓分享面板，App 切后台，
// 页面若被系统回收后重新加载，安卓桥可能在首屏脚本执行时尚未就绪。此时 `storageGetItem`
// 曾经静默返回 null，旧逻辑把它当成「一张卡都没有」，随后自动保存把内存里的空白默认卡写回，
// 真实存档就被清空。修复的关键是：空/读失败必须可区分，读失败绝不触发覆盖或同步删除。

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
  } catch (e) {
    fail++;
    console.log("  FAIL  " + name + "\n        " + (e && e.message));
  }
}

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-storage-read-"));
try {
  const outDir = path.join(tmpRoot, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), '{ "type": "commonjs" }\n');
  const res = spawnSync(
    process.execPath,
    [
      tsc,
      path.join(webSrc, "lib/cardStore.ts"),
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
  const { parseStoredCards } = require("./lib/cardStore.js");

  test("首次使用（raw=null）：空存档，ok=true", () => {
    const r = parseStoredCards(null);
    assert.equal(r.ok, true);
    assert.deepEqual(r.cards, []);
  });
  test("合法的空数组：空存档，ok=true", () => {
    const r = parseStoredCards("[]");
    assert.equal(r.ok, true);
    assert.deepEqual(r.cards, []);
  });
  test("JSON 损坏：读取失败，不得当成空存档", () => {
    const r = parseStoredCards("[{\"id\":");
    assert.equal(r.ok, false);
    assert.match(r.reason, /解析失败/);
  });
  test("顶层不是数组：读取失败", () => {
    const r = parseStoredCards("{\"cards\":[]}");
    assert.equal(r.ok, false);
  });
  test("非空数组里没有任何有效人物卡：读取失败（不是空存档）", () => {
    const r = parseStoredCards("[{\"oops\":1},null]");
    assert.equal(r.ok, false);
  });
  test("正常人物卡数组：返回合法卡并保留 char", () => {
    const r = parseStoredCards(JSON.stringify([{ id: "a", name: "A", char: { name: "A" }, updatedAt: 1 }]));
    assert.equal(r.ok, true);
    assert.equal(r.cards.length, 1);
    assert.equal(r.cards[0].char.name, "A");
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

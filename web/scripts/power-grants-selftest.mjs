#!/usr/bin/env node
// 威能授予 / 删除 / 替换的回归自测。
//
//   用法：node web/scripts/power-grants-selftest.mjs
//
// 钉死 2026-12 用户测试的两个问题及其底层规则：
//   ① 「删除自动授予的威能后刷新又回来」「替换型专长换不掉旧种族威能」——
//      自动补入必须尊重玩家的删除墓碑，替换必须可随专长移除而恢复；
//   ② 「10 级杀手自动获得 16 级辅助」——职业特性授予只能吃剥离层级表、按等级门控后的同一份分段
//      （不再有直接读原始 sourceText 的第二套兜底扫描）。
//
// 不参与构建（web/scripts 不在 web/tsconfig.json 的 include 内）。

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// 把入口 .ts 编译成 commonjs（tsc 会连带编译它 import 的模块），再 require 回来。
function compile(tmpRoot, entries) {
  const outDir = path.join(tmpRoot, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), '{ "type": "commonjs" }\n');
  const res = spawnSync(
    process.execPath,
    [
      tsc,
      ...entries.map((entry) => path.join(webSrc, entry)),
      "--outDir", outDir,
      "--module", "commonjs",
      "--target", "ES2022",
      "--moduleResolution", "node10",
      "--skipLibCheck",
    ],
    { stdio: "inherit" },
  );
  if (res.status !== 0) throw new Error("tsc 编译失败，无法运行自测");
  return createRequire(path.join(outDir, "noop.cjs"));
}

function power(id, extra) {
  return { id, name: id.split(" ")[0], category: "power", ...extra };
}

const POWERS = {
  "地狱之怒 Infernal Wrath": power("地狱之怒 Infernal Wrath", { usage: "encounter", powerKind: "racial" }),
  "圣武士之怒 Paladin's Wrath": power("圣武士之怒 Paladin's Wrath", { usage: "encounter", powerKind: "utility" }),
  "治愈真言 Healing Word": power("治愈真言 Healing Word", { usage: "encounter", powerKind: "feature" }),
};

function slots(extra = {}) {
  return { atWill: [], encounter: [], daily: [], utility: [], special: ["", ""], ...extra };
}
function character(extra = {}) {
  return {
    powerSlots: slots(),
    classGrantedPowerIds: [],
    raceGrantedPowerIds: [],
    raceAutoGrantedPowerIds: [],
    themeGrantedPowerIds: [],
    paragonGrantedPowerIds: [],
    featGrantedPowerIds: {},
    featChoices: {},
    dismissedGrantedPowerIds: [],
    featReplacedPowerIds: {},
    featSlots: [],
    ...extra,
  };
}

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-power-grants-"));
try {
  const require = compile(tmpRoot, ["sheet/powerGrants.ts", "sheet/transitions.ts", "sheet/classFeatures.ts"]);
  const PG = require("./sheet/powerGrants.js");
  const TR = require("./sheet/transitions.js");
  const CF = require("./sheet/classFeatures.js");
  const { placeGrantedPowers, clearPowerInSlot, selectPowerInSlot, fillFeatReplacementInSlot, removeFeatSlotGrants, suppressedGrantedPowerIds } = PG;

  // ------------------------------------------------ ① 删除 / 刷新复活
  test("清掉一个自动授予的威能：写墓碑，自动补入不再把它塞回来", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const c = character({
      powerSlots: slots({ special: [infernal.id, ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
      raceGrantedPowerIds: [infernal.id],
    });
    const cleared = clearPowerInSlot(c, "special", 0);
    assert.deepEqual(cleared.powerSlots.special, ["", ""]);
    assert.ok(cleared.dismissedGrantedPowerIds.includes(infernal.id));
    // 模拟刷新后种族特性重新把「应授予集合」补进面板：不得复活。
    const afterReconcile = placeGrantedPowers(cleared, [infernal], () => "special");
    assert.deepEqual(afterReconcile.powerSlots.special, ["", ""]);
  });
  test("玩家从选择器重新亲手选回被删掉的威能：解除墓碑", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const c = character({ dismissedGrantedPowerIds: [infernal.id] });
    const picked = selectPowerInSlot(c, "special", 0, infernal.id);
    assert.deepEqual(picked.powerSlots.special, [infernal.id, ""]);
    assert.equal(picked.dismissedGrantedPowerIds.includes(infernal.id), false);
  });
  test("手动覆盖自动授予的旧威能也会留下墓碑（不只是点 ×）", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const healing = POWERS["治愈真言 Healing Word"];
    const c = character({
      powerSlots: slots({ special: [infernal.id, ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
    });
    const picked = selectPowerInSlot(c, "special", 0, healing.id);
    assert.deepEqual(picked.powerSlots.special, [healing.id, ""]);
    assert.ok(picked.dismissedGrantedPowerIds.includes(infernal.id));
  });

  // ------------------------------------------------ ① 替换型专长（圣武士之怒 ↔ 地狱之怒）
  test("替换型专长填入：旧威能被摘掉并由 featReplacedPowerIds 暂时抑制", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const paladin = POWERS["圣武士之怒 Paladin's Wrath"];
    const c = character({
      powerSlots: slots({ special: [infernal.id, ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
      raceGrantedPowerIds: [infernal.id],
    });
    const r = fillFeatReplacementInSlot(c, 0, paladin.id, "special", 0, infernal.id);
    assert.deepEqual(r.powerSlots.special, [paladin.id, ""]);
    assert.equal(r.featReplacedPowerIds[0], infernal.id);
    assert.equal(r.featGrantedPowerIds[0][0], paladin.id);
    // 刷新后种族自动授予再跑：地狱之怒仍被抑制，面板只剩圣武士之怒。
    const afterReconcile = placeGrantedPowers(r, [infernal], () => "special");
    assert.deepEqual(afterReconcile.powerSlots.special, [paladin.id, ""]);
  });
  test("移除替换型专长：新威能退出，旧威能回到原格（替换可逆）", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const paladin = POWERS["圣武士之怒 Paladin's Wrath"];
    const c = character({
      powerSlots: slots({ special: [infernal.id, ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
      raceGrantedPowerIds: [infernal.id],
    });
    const withFeat = fillFeatReplacementInSlot(c, 0, paladin.id, "special", 0, infernal.id);
    const removed = removeFeatSlotGrants(withFeat, 0);
    assert.deepEqual(removed.powerSlots.special, [infernal.id, ""]);
    assert.equal(removed.featGrantedPowerIds[0], undefined);
    assert.equal(removed.featReplacedPowerIds[0], undefined);
    assert.equal(suppressedGrantedPowerIds(removed).has(infernal.id), false);
    // 再次自动补入也不会重复
    const again = placeGrantedPowers(removed, [infernal], () => "special");
    assert.deepEqual(again.powerSlots.special, [infernal.id, ""]);
  });
  test("旧威能本来就被玩家删掉时：移除替换型专长不会把它复活", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const paladin = POWERS["圣武士之怒 Paladin's Wrath"];
    const c = character({
      powerSlots: slots({ special: ["", ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
      dismissedGrantedPowerIds: [infernal.id],
    });
    const withFeat = fillFeatReplacementInSlot(c, 0, paladin.id, "special", 0, infernal.id);
    assert.deepEqual(withFeat.powerSlots.special, [paladin.id, ""]);
    assert.ok(withFeat.dismissedGrantedPowerIds.includes(infernal.id));
    const removed = removeFeatSlotGrants(withFeat, 0);
    assert.deepEqual(removed.powerSlots.special, ["", ""]);
    assert.ok(removed.dismissedGrantedPowerIds.includes(infernal.id));
  });
  test("被替换的不是逐项点名的威能时，按用户选中的格子（当前格）记录旧威能并可恢复", () => {
    const healing = POWERS["治愈真言 Healing Word"];
    const paladin = POWERS["圣武士之怒 Paladin's Wrath"];
    const c = character({ powerSlots: slots({ special: [healing.id, ""] }) });
    const withFeat = fillFeatReplacementInSlot(c, 2, paladin.id, "special", 0); // 未给 explicitOldPowerId
    assert.equal(withFeat.featReplacedPowerIds[2], healing.id);
    assert.deepEqual(withFeat.powerSlots.special, [paladin.id, ""]);
    const removed = removeFeatSlotGrants(withFeat, 2);
    assert.deepEqual(removed.powerSlots.special, [healing.id, ""]);
  });

  // ------------------------------------------------ 共用落子层（AI / 抽卡 / 人物页）
  test("transitions.applyPowerPick 与手点同一套：覆盖旧自动授予写墓碑、再选回解除", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const healing = POWERS["治愈真言 Healing Word"];
    const c = character({
      powerSlots: slots({ special: [infernal.id, ""] }),
      raceAutoGrantedPowerIds: [infernal.id],
    });
    const maps = { classById: new Map(), powerById: new Map() };
    const picked = TR.applyPowerPick(c, "special", 0, healing.id, maps);
    assert.deepEqual(picked.powerSlots.special, [healing.id, ""]);
    assert.ok(picked.dismissedGrantedPowerIds.includes(infernal.id));
    const back = TR.applyPowerPick(picked, "special", 0, infernal.id, maps);
    assert.deepEqual(back.powerSlots.special, [infernal.id, ""]);
    assert.equal(back.dismissedGrantedPowerIds.includes(infernal.id), false);
  });
  test("transitions.applyFeatPick 换专长时清掉旧专长效果并恢复被替换旧威能", () => {
    const infernal = POWERS["地狱之怒 Infernal Wrath"];
    const paladin = POWERS["圣武士之怒 Paladin's Wrath"];
    const feat = { id: "深红军团之怒", name: "深红军团之怒", category: "feat", benefit: "你的[[地狱之怒 Infernal Wrath]]替换为[[圣武士之怒 Paladin's Wrath]]" };
    const lookup = (t) => (t.trim() === infernal.id ? infernal : t.trim() === paladin.id ? paladin : undefined);
    const c = character({ powerSlots: slots({ special: [infernal.id, ""] }), featSlots: ["", ""] });
    const out = TR.applyFeatPick(c, 0, feat, lookup);
    assert.equal(out.needsReplacement, true);
    // 用户补上替换格
    const filled = fillFeatReplacementInSlot(out.char, 0, paladin.id, "special", 0, infernal.id);
    const out2 = TR.applyFeatPick(filled, 0, { id: "别的专长", name: "别的专长", category: "feat" }, lookup);
    assert.deepEqual(out2.char.powerSlots.special, [infernal.id, ""]);
    assert.equal(out2.char.featReplacedPowerIds[0], undefined);
  });

  // ------------------------------------------------ ② 10 级杀手 / 16 级辅助
  test("职业特性分段：10 级杀手拿不到 16 级「无畏推进」，16 级才拿得到", () => {
    const classes = JSON.parse(readFileSync(path.join(repoRoot, "web/public/data/categories/class.json"), "utf8"));
    const arr = Array.isArray(classes) ? classes : classes.entries || classes.items || [];
    const slayer = arr.find((e) => e.id.includes("Fighter (Slayer)"));
    assert.ok(slayer, "找不到战士（杀手）职业数据");
    const at10 = CF.classGrantableSections(slayer, 10);
    const at16 = CF.classGrantableSections(slayer, 16);
    assert.equal(at10.some((s) => /Relentless Advance|无畏推进/.test((s.title ?? "") + (s.body ?? ""))), false, "10 级分段里不应有 16 级无畏推进");
    assert.equal(at16.some((s) => /无畏推进 Relentless Advance/.test(s.title)), true, "16 级分段应包含无畏推进");
    // 这个回归的本质：原始 sourceText 的「10级：辅助威能」小节后面贴着「杀手典范层级」表，
    // 表里有 16 级[[无畏推进]]。统一入口必须先剥掉层级表，再做等级门控。
    const raw = slayer.sourceText;
    const tenIdx = raw.indexOf("!! 10级：辅助威能");
    const elevenIdx = raw.indexOf("!! 11级", tenIdx);
    assert.ok(tenIdx >= 0 && elevenIdx > tenIdx);
    assert.match(raw.slice(tenIdx, elevenIdx), /无畏推进 Relentless Advance/);
    const stripped = CF.classFeatureSource(slayer);
    const tenIdx2 = stripped.indexOf("!! 10级：辅助威能");
    const elevenIdx2 = stripped.indexOf("!! 11级", tenIdx2);
    assert.equal(tenIdx2 >= 0 && elevenIdx2 > tenIdx2, true);
    assert.doesNotMatch(stripped.slice(tenIdx2, elevenIdx2), /无畏推进 Relentless Advance/);
  });
  test("10 级杀手的全部可及特性里没有来自层级表的 16 级威能链接", () => {
    const classes = JSON.parse(readFileSync(path.join(repoRoot, "web/public/data/categories/class.json"), "utf8"));
    const arr = Array.isArray(classes) ? classes : classes.entries || classes.items || [];
    const slayer = arr.find((e) => e.id.includes("Fighter (Slayer)"));
    const bodies = CF.classGrantableSections(slayer, 10).map((s) => s.body ?? "").join("\n");
    assert.equal(bodies.includes("Relentless Advance"), false);
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

#!/usr/bin/env node
// 专长效果自测：赠送 / 替换威能的正文解析（纯函数 sheet/featEffects.ts）。
//
//   用法：node web/scripts/feat-effects-selftest.mjs
//
// 为什么值得单独留着：专长的效果写在正文里，解析靠句式匹配 —— 一种句式没覆盖，
// 用户看到的就是「拿了专长却没有威能」「替换型专长不弹选格子的面板」，
// 而且不报错、只有玩到那张卡才看得见。这里把已知句式与两个真实 bug 钉死。
// 不参与构建（web/scripts 不在 web/tsconfig.json 的 include 内）。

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

// 把入口 .ts 编译成 commonjs（tsc 会连带编译它 import 的模块），再 require 回来。
function compile(tmpRoot, entry) {
  const outDir = path.join(tmpRoot, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "package.json"), '{ "type": "commonjs" }\n');
  const res = spawnSync(
    process.execPath,
    [
      tsc,
      path.join(webSrc, entry),
      "--outDir", outDir,
      "--module", "commonjs",
      "--target", "ES2022",
      "--moduleResolution", "node10",
      "--skipLibCheck",
    ],
    // stdio 用 inherit 而不是默认的管道：编译器报错能直接看到，
    // 同时也避开「受限环境下不允许管道 stdio」的限制。
    { stdio: "inherit" },
  );
  if (res.status !== 0) throw new Error("tsc 编译失败，无法运行自测");
  return createRequire(path.join(outDir, "noop.cjs"));
}

// —— 假条目：解析器只看正文/名称，不碰数据文件 ——
function power(id, extra) {
  const [name, nameEn] = id.split(" ");
  return { id, name, nameEn, category: "power", ...extra };
}
const POWERS = {
  "暗影护罩 Shroud of Shadow": power("暗影护罩 Shroud of Shadow", { usage: "encounter", powerKind: "utility", grantedBy: "圣武士" }),
  "正义光辉 Righteous Radiance": power("正义光辉 Righteous Radiance", { usage: "at-will", powerKind: "attack", grantedBy: "圣武士" }),
  "防御者灵气 Defender Aura": power("防御者灵气 Defender Aura", { usage: "at-will", powerKind: "utility", grantedBy: "圣武士" }),
  "地狱之怒 Infernal Wrath": power("地狱之怒 Infernal Wrath", { usage: "encounter", powerKind: "racial", grantedBy: "提夫林" }),
  "圣武士之怒 Paladin's Wrath": power("圣武士之怒 Paladin's Wrath", { usage: "encounter", powerKind: "utility", grantedBy: "专长" }),
  "崇高之言 Majestic Word": power("崇高之言 Majestic Word", { usage: "encounter", powerKind: "feature", grantedBy: "诗人" }),
  "吟唱诗人灵气 Skald's Aura": power("吟唱诗人灵气 Skald's Aura", { usage: "encounter", powerKind: "utility", grantedBy: "诗人" }),
  "黑暗消磨 Darkness Consumes": power("黑暗消磨 Darkness Consumes", { usage: "encounter", powerKind: "feature", grantedBy: "专长" }),
  "神圣幸运 Divine Fortune": power("神圣幸运 Divine Fortune", { usage: "encounter", powerKind: "feature", grantedBy: "专长" }),
  "驱散不死 Turn Undead": power("驱散不死 Turn Undead", { usage: "encounter", powerKind: "feature", grantedBy: "专长" }),
  "巨化魔宠 Enlarge Familiar": power("巨化魔宠 Enlarge Familiar", { usage: "encounter", powerKind: "utility", grantedBy: "专长" }),
  "冰刺击 Ice Spike": power("冰刺击 Ice Spike", { usage: "encounter", powerKind: "attack", grantedBy: "专长" }),
};
const lookup = (t) => POWERS[t.trim()];

function feat(rows) {
  return Object.assign({ id: "x", name: "x", category: "feat" }, rows);
}

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-feat-effects-"));
try {
  const require = compile(tmpRoot, "sheet/featEffects.ts");
  const FE = require("./sheet/featEffects.js");
  const { featGrantedPowers, featGrantedPowerSlot, featReplacementInfo } = FE;
  const names = (f) => featGrantedPowers(f, lookup).map((p) => p.name);

  // ------------------------------------------------ bug：晦途行者拿不到暗影护罩
  test("「你可以使用[[X]]作为每日威能」算赠送（晦途行者 → 暗影护罩）", () => {
    const f = feat({ benefit: "每遭遇一次，当你对一个给你提供战斗优势的敌人进行武器攻击时，该敌人受到等同于你魅力调整值的额外伤害。<br>你可以使用[[暗影护罩 Shroud of Shadow]]作为每日威能" });
    assert.deepEqual(names(f), ["暗影护罩"]);
  });
  test("「作为X威能」授予的额外威能不占标准空位（进「种族/职业威能」）", () => {
    const f = feat({ benefit: "你获得[[防御者灵气 Defender Aura]]威能。你可以使用[[正义光辉 Righteous Radiance]]作为遭遇威能" });
    assert.deepEqual(names(f), ["防御者灵气", "正义光辉"]);
    // 正义光辉自身写作随意攻击威能，若按威能自身数据归类会错落到随意空位
    assert.equal(featGrantedPowerSlot(f, POWERS["正义光辉 Righteous Radiance"]), "special");
    assert.equal(featGrantedPowerSlot(f, POWERS["暗影护罩 Shroud of Shadow"]), "special");
  });

  // ------------------------------------------------ bug：深红军团之怒换不掉地狱之怒
  test("「你的[[旧]]替换为[[新]]威能」算替换（深红军团之怒 → 圣武士之怒）", () => {
    const f = feat({ prerequisite: "提夫林，圣武士", benefit: "当你进行近战基本攻击时，你可以使用魅力代替力量来计算攻击骰和伤害骰。另外，你的[[地狱之怒 Infernal Wrath]]替换为[[圣武士之怒 Paladin's Wrath]]" });
    const r = featReplacementInfo(f, lookup);
    assert.ok(r, "应当识别为替换型专长");
    assert.equal(r.newPower.name, "圣武士之怒");
    assert.equal(r.targetCat, "special"); // 被替换的是种族威能，弹窗只显示「种族/职业威能」
    assert.match(r.hint, /地狱之怒/);
  });
  test("替换型专长不再被同时算作「赠送」（否则面板会多出一个威能）", () => {
    const f = feat({ benefit: "你将你的[[崇高之言 Majestic Word]]替换为[[吟唱诗人灵气 Skald's Aura]]威能。" });
    assert.equal(featReplacementInfo(f, lookup).newPower.name, "吟唱诗人灵气");
    assert.deepEqual(names(f), []);
  });
  test("「[[新]]威能替换你的一个N级或更高级的辅助威能」（魔宠）", () => {
    const f = feat({ benefit: "[[巨化魔宠 Enlarge Familiar]]威能替换你的一个16级或更高级的辅助威能。" });
    const r = featReplacementInfo(f, lookup);
    assert.equal(r.newPower.name, "巨化魔宠");
    assert.equal(r.targetCat, "utility");
    assert.match(r.hint, /16级或更高级的辅助威能/);
  });

  // ------------------------------------------------ 其余已知句式
  test("「你获得引导神力威能[[X]]」算赠送", () => {
    const f = feat({ prerequisite: "「引导神力」职业特性", benefit: "你可以引导你神祗的力量来使用威能。你获得引导神力威能[[黑暗消磨 Darkness Consumes]]。" });
    assert.deepEqual(names(f), ["黑暗消磨"]);
    assert.equal(featGrantedPowerSlot(f, POWERS["黑暗消磨 Darkness Consumes"]), "special");
  });
  test("一句赠送多个威能：「…威能[[A]]和[[B]]」", () => {
    const f = feat({ prerequisite: "「引导神力」职业特性", benefit: "你获得牧师（圣殿武士）的引导神力威能[[神圣幸运 Divine Fortune]]和[[驱散不死 Turn Undead]]。" });
    assert.deepEqual(names(f), ["神圣幸运", "驱散不死"]);
  });
  test("原有句式仍然生效：「你获得[[X]]威能。」", () => {
    const f = feat({ benefit: "你获得[[防御者灵气 Defender Aura]]威能。你可以使用[[正义光辉 Righteous Radiance]]作为遭遇威能" });
    assert.equal(featGrantedPowers(f, lookup)[0].name, "防御者灵气");
  });
  test("否定句不赠送：「你不会获得[[X]]威能」", () => {
    const f = feat({ benefit: "你不会获得[[冰刺击 Ice Spike]]威能。" });
    assert.deepEqual(names(f), []);
  });
  test("被动引用不算赠送：「获得[[X]]的通常效果」", () => {
    const f = feat({ benefit: "当你获得[[冰刺击 Ice Spike]]的通常效果时，你恢复1点生命值。" });
    assert.deepEqual(names(f), []);
  });
  test("只是提到威能名字（使用 / 消耗 / 命中）不算赠送或替换", () => {
    const f = feat({ benefit: "当你使用你的[[地狱之怒 Infernal Wrath]]种族威能命中一个敌人时，你获得+2伤害加值。" });
    assert.deepEqual(names(f), []);
    assert.equal(featReplacementInfo(f, lookup), undefined);
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

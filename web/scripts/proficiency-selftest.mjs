#!/usr/bin/env node
// 擅长判定的纯函数自测：混职的护甲/盾牌取交集，武器/法器取并集（sheet/proficiency.ts）。
//
//   用法：node web/scripts/proficiency-selftest.mjs
//
// 为什么值得单独留着：混职规则写的是「护甲擅长只包括两个职业同时拥有的那些」。
// 这里此前把两个职业的护甲行直接并在一起，装备选择器会把只属于其中一个职业的护甲
// 也标成擅长；而且「防具擅长：…；轻盾」的分号写法没被拆开，盾牌永远判不出来。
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
function compile(tmpRoot, entry, outName = "out") {
  const outDir = path.join(tmpRoot, outName);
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
    { stdio: "inherit" },
  );
  if (res.status !== 0) throw new Error("tsc 编译失败，无法运行自测");
  return createRequire(path.join(outDir, "noop.cjs"));
}

// 真实职业数据（只在自测里读，不参与构建）
const classes = JSON.parse(readFileSync(path.join(repoRoot, "web", "public", "data", "categories", "class.json"), "utf8"));
const byName = (name) => {
  const c = classes.find((e) => e.name === name);
  if (!c) throw new Error("找不到职业数据：" + name);
  return c;
};
const sorted = (set) => [...set].sort();

const tmpRoot = mkdtempSync(path.join(tmpdir(), "kcc-proficiency-"));
try {
  const require = compile(tmpRoot, "sheet/proficiency.ts");
  const P = require("./sheet/proficiency.js");
  const { collectArmorTokens, collectShieldTokens, collectProficiencySources, armorProficient } = P;
  const hRequire = compile(tmpRoot, "lib/hybrid.ts", "out-hybrid");
  const H = hRequire("./lib/hybrid.js");

  // 规则原文：护甲擅长「只包括你的两个职业同时拥有的那些」，例子是战士/游荡者 → 布甲、皮甲。
  // 两个职业都是真实的混职职业条目（条目里的护甲列的是各自原职业的完整列表）。
  const fighter = byName("混职战士（武器大师）");
  const rogue = byName("混职游荡者（恶棍）");
  const paladin = byName("混职圣武士（圣骑兵）");
  const assassin = byName("混职刺客");
  const bard = byName("混职诗人");

  test("单职业：护甲与盾牌都能从「防具擅长：…；轻盾，重盾」里拆出来", () => {
    const armor = collectArmorTokens(fighter.sourceText, undefined, undefined, []);
    const shield = collectShieldTokens(fighter.sourceText, undefined, undefined, []);
    assert.deepEqual(sorted(armor), ["布甲", "皮甲", "链甲", "革甲", "鳞甲"]);
    assert.deepEqual(sorted(shield), ["轻盾", "重盾"]);
  });

  test("混职战士/游荡者：护甲只取交集 → 布甲、皮甲（规则书例子）", () => {
    const armor = collectArmorTokens(fighter.sourceText, rogue.sourceText, undefined, []);
    assert.deepEqual(sorted(armor), ["布甲", "皮甲"]);
    // 盾牌也只有两个职业都有才给：游荡者没有盾牌
    assert.deepEqual(sorted(collectShieldTokens(fighter.sourceText, rogue.sourceText, undefined, [])), []);
  });

  test("混职战士/圣武士：板甲只在圣武士那边 → 不算；轻盾、重盾两边都有 → 都算", () => {
    const armor = collectArmorTokens(fighter.sourceText, paladin.sourceText, undefined, []);
    const shield = collectShieldTokens(fighter.sourceText, paladin.sourceText, undefined, []);
    assert.deepEqual(sorted(armor), ["布甲", "皮甲", "链甲", "革甲", "鳞甲"]);
    assert.ok(!armor.has("板甲"), "板甲只属于混职圣武士，不能叠加给混职角色");
    assert.deepEqual(sorted(shield), ["轻盾", "重盾"]);
  });

  test("混职刺客/诗人：革甲、链甲不共享 → 不算；轻盾共享 → 算", () => {
    const armor = collectArmorTokens(assassin.sourceText, bard.sourceText, undefined, []);
    const shield = collectShieldTokens(assassin.sourceText, bard.sourceText, undefined, []);
    assert.deepEqual(sorted(armor), ["布甲", "皮甲"]);
    assert.deepEqual(sorted(shield), ["轻盾"]);
  });

  test("混职后仍然能叠加种族与专长授予的擅长（玩家挑选的部分不受影响）", () => {
    // 种族/亚种增益给的盾牌擅长走「盾牌擅长：」单独一行
    const raceText = "''盾牌擅长：''轻盾";
    const armor = collectArmorTokens(fighter.sourceText, rogue.sourceText, raceText, ["盔甲擅长：鳞甲"]);
    const shield = collectShieldTokens(fighter.sourceText, rogue.sourceText, raceText, ["盾牌擅长：重盾"]);
    assert.deepEqual(sorted(armor), ["布甲", "皮甲", "鳞甲"]);
    assert.deepEqual(sorted(shield), ["轻盾", "重盾"]);
  });

  test("armorProficient 用交集后的 token 判定：链甲不再被当成擅长", () => {
    const armor = collectArmorTokens(fighter.sourceText, rogue.sourceText, undefined, []);
    const shield = collectShieldTokens(fighter.sourceText, rogue.sourceText, undefined, []);
    assert.equal(armorProficient(armor, shield, "布甲"), true);
    assert.equal(armorProficient(armor, shield, "皮甲"), true);
    assert.equal(armorProficient(armor, shield, "链甲"), false);
    assert.equal(armorProficient(armor, shield, "重盾"), false);
  });

  test("擅长总览：混职合并成一条「混职：A / B」，护甲取交集、武器取并集", () => {
    const sources = collectProficiencySources({
      className: "混职战士（武器大师）",
      className2: "混职游荡者（恶棍）",
      classText: fighter.sourceText,
      classText2: rogue.sourceText,
      raceName: "人类",
      raceText: "",
      featNames: [],
    });
    const cls = sources.find((s) => s.source.startsWith("混职："));
    assert.ok(cls, "应有一条混职来源");
    assert.equal(cls.source, "混职：战士（武器大师） / 游荡者（恶棍）");
    const armor = cls.groups.find((g) => g.cat === "防具");
    assert.deepEqual(armor?.items, ["布甲", "皮甲"]);
    const weapon = cls.groups.find((g) => g.cat === "武器");
    assert.ok(weapon?.items.includes("军用近战"), "武器应保留战士的全部武器");
    assert.ok(weapon?.items.includes("短剑"), "武器应并上混职游荡者的武器");
    assert.ok(!armor?.items.includes("链甲"));
  });

  test("擅长总览：单职业仍按原职业名展示，且盾牌不再和上一项粘在一起", () => {
    const sources = collectProficiencySources({
      className: "战士（武器大师）",
      classText: fighter.sourceText,
      raceName: "人类",
      raceText: "",
      featNames: [],
    });
    assert.equal(sources[0].source, "战士（武器大师）");
    const armor = sources[0].groups.find((g) => g.cat === "防具");
    assert.deepEqual(armor?.items, ["布甲", "皮甲", "革甲", "链甲", "鳞甲", "轻盾", "重盾"]);
  });

  test("混职天赋选项「诗人护甲擅长」仍能被玩家挑选，并把革甲/链甲/轻盾追加到交集之上", () => {
    // 混职刺客 / 混职诗人的交集只有 布甲、皮甲、轻盾；革甲、链甲要靠「混职天赋」专长选的选项给
    const opt = H.parseHybridTalentOptions(bard.sourceText).options.find((o) => o.title.startsWith("诗人护甲擅长"));
    assert.ok(opt, "应能解析出混职诗人的「诗人护甲擅长」选项");
    const granted = H.hybridTalentProfTokens(opt.body);
    assert.ok(granted.armor.includes("革甲"));
    assert.ok(granted.armor.includes("链甲"));
    assert.ok(granted.shield.includes("轻盾"));
    const armor = collectArmorTokens(assassin.sourceText, bard.sourceText, undefined, []);
    const shield = collectShieldTokens(assassin.sourceText, bard.sourceText, undefined, []);
    for (const t of granted.armor) armor.add(t);
    for (const t of granted.shield) shield.add(t);
    assert.ok(armorProficient(armor, shield, "革甲"));
    assert.ok(armorProficient(armor, shield, "链甲"));
  });

  test("全部混职护甲型天赋选项（含逗号列表）都能解析出护甲或盾牌", () => {
    let checked = 0;
    for (const c of classes) {
      if (!c.name.startsWith("混职")) continue;
      for (const o of H.parseHybridTalentOptions(c.sourceText).options) {
        if (!/护甲擅长|载甲/.test(o.title)) continue;
        const g = H.hybridTalentProfTokens(o.body);
        assert.ok(g.armor.length + g.shield.length > 0, c.name + " / " + o.title + " 没解析出护甲擅长");
        checked++;
      }
    }
    assert.ok(checked >= 10, "至少应检查到 10 个混职护甲型选项，实际 " + checked);
  });
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("\n通过 " + pass + " 项，失败 " + fail + " 项");
process.exit(fail === 0 ? 0 : 1);

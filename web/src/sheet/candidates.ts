// AI 车卡：候选层（纯函数）。
//
// 这里是「AI 看到的候选 = 用户看到的候选」的结构保证：
//   · 槽位等级由升级表推导（powerSlotLevels，原先私有在 CharacterSheet 内部）
//   · 职业/种族授予的威能 id 集合（classPowerIds / racePowerIds，原先散在三个选择器里各写一遍）
//   · 候选集合 = 选择器默认视图的同一条筛选链
// 选择器与 AI 共用这些函数：任何一侧改了规则，另一侧自动跟随，不会出现「AI 选得出、用户点不到」。
//
// 注意：专长前提（prerequisite）在这里**刻意不校验** —— 现有 UI 也不校验，
// 前提只是显示给用户读的一段文字。AI 与用户对等：读原文自行判断。

import type { Entry } from "../data/types";
import { powerCategory, type PowerCategoryKey } from "../lib/colors";
import {
  ABILITY_KEYS,
  baseClassName,
  BUY_POINTS,
  buyPointsUsed,
  DAILY_SLOT_LEVELS,
  ENCOUNTER_SLOT_LEVELS,
  LEGENDARY_SLOT_LEVEL,
  PARAGON_SLOT_LEVELS,
  UTILITY_SLOT_LEVELS,
  purchaseAbilities,
  type Character,
  type PowerSlots,
  type SlotLevel,
} from "./character";
import { abilityBoostCounts, LEVELS } from "./leveling";

/** relations.json 的形状（职业/种族 → 授予的威能 id） */
export interface Relations {
  powerByGrantedBy: Record<string, string[]>;
}

function lv(e: Entry): number {
  return parseInt(String(e.level ?? "0"), 10) || 0;
}

// —— 槽位等级：由升级表推导 ——

/**
 * 由升级表推导各「等级槽位」应填充的威能等级。
 * 遭遇/每日最多 3 个不同等级（取 3 个最近获得的等级）+ 1 个典范槽位；辅助逐个递增（2/6/10/…）再加典范/传奇。
 * 返回数组第 i 项 = 第 i 个该类别威能空位的标签等级（"paragon"/"legendary" 为无等级数字的典范/传奇槽位）。
 */
export function powerSlotLevels(cat: "atWill" | "encounter" | "daily" | "utility", level: number): SlotLevel[] {
  if (cat === "atWill") return [1, 1];
  const points = cat === "encounter" ? ENCOUNTER_SLOT_LEVELS : cat === "daily" ? DAILY_SLOT_LEVELS : UTILITY_SLOT_LEVELS;
  const leveled = points.filter((p) => p <= level).reverse(); // 从高到低
  let arr: SlotLevel[] = cat === "utility" ? leveled : leveled.slice(0, 3); // 遭遇/每日最多 3 个不同等级
  if (cat === "encounter" && level >= PARAGON_SLOT_LEVELS.encounter) arr = ["paragon", ...arr];
  if (cat === "daily" && level >= PARAGON_SLOT_LEVELS.daily) arr = ["paragon", ...arr];
  if (cat === "utility") {
    if (level >= PARAGON_SLOT_LEVELS.utility) arr = ["paragon", ...arr];
    if (level >= LEGENDARY_SLOT_LEVEL) arr = ["legendary", ...arr];
  }
  return arr;
}

// 注意：候选的等级上限是**角色等级**，不是槽位标签等级。
// 人物页的槽位选择器默认就是「当前及以下」（PowerSlotPicker 的 levelMode="current"，
// fixedLevel 只用来标注典范/传奇槽位），槽位上的数字只是「这一格是升级表哪一步给的」的说明。
// 这里若按槽位等级卡死，就会出现「AI 选得出、用户点不到」的不对等 —— 与专长前提同理。

// —— 来源集合：职业 / 种族授予的威能 ——

/** 职业授予的威能 id 集合（混职时合并两个职业；都为空的职业名/全名/id 三种键都查）。 */
export function classPowerIds(classes: (Entry | undefined)[], relations: Relations): Set<string> | null {
  const list = classes.filter((x): x is Entry => !!x);
  if (list.length === 0) return null;
  const ids = new Set<string>();
  for (const ce of list) {
    for (const key of [baseClassName(ce.name), ce.name, ce.id]) {
      for (const id of relations.powerByGrantedBy[key] ?? []) ids.add(id);
    }
  }
  return ids;
}

/** 种族授予的威能 id 集合（转写链接 + 授予表两处来源）。 */
export function racePowerIds(race: Entry | undefined, relations: Relations): Set<string> | null {
  if (!race) return null;
  const ids = new Set<string>(race.wiki.transclusions);
  for (const id of relations.powerByGrantedBy[race.name] ?? []) ids.add(id);
  return ids;
}

/** 典范之道声称授予/提供的威能 id（键是典范名，与授予表一致）。 */
export function paragonPowerIds(path: Entry | undefined, relations: Relations): Set<string> {
  if (!path) return new Set();
  return new Set(relations.powerByGrantedBy[path.name] ?? []);
}

export interface ParagonAutoPowers {
  encounter?: Entry;
  utility?: Entry;
  daily?: Entry;
}

/**
 * 典范之道的固定三件套（11 级遭遇攻击 / 12 级辅助 / 20 级每日攻击）。
 *
 * 只有某一类**恰好一个**候选时才自动授予；像「选一个 N 级法师遭遇威能」这类选择池
 * 会有多个候选，保持为空，交给玩家在槽位选择器里挑。
 */
export function paragonAutoPowers(path: Entry, relations: Relations, powerById: Map<string, Entry>): ParagonAutoPowers {
  const buckets: Record<keyof ParagonAutoPowers, Entry[]> = { encounter: [], utility: [], daily: [] };
  for (const id of relations.powerByGrantedBy[path.name] ?? []) {
    const p = powerById.get(id);
    if (!p) continue;
    const level = lv(p);
    if (p.powerKind === "attack" && p.usage === "encounter" && level === 11) buckets.encounter.push(p);
    else if (p.powerKind === "utility" && level === 12) buckets.utility.push(p);
    else if (p.powerKind === "attack" && p.usage === "daily" && level === 20) buckets.daily.push(p);
  }
  const one = (arr: Entry[]) => (arr.length === 1 ? arr[0] : undefined);
  return { encounter: one(buckets.encounter), utility: one(buckets.utility), daily: one(buckets.daily) };
}

/** 威能应落入的典范/常规槽位类别（辅助一律进 utility，与自动授予的用法一致）。 */
export function powerSlotCatOf(p: Entry): "encounter" | "daily" | "utility" | undefined {
  if (p.powerKind === "utility") return "utility";
  if (p.powerKind === "attack" && p.usage === "encounter") return "encounter";
  if (p.powerKind === "attack" && p.usage === "daily") return "daily";
  return undefined;
}

// —— 候选集合 ——

export interface PowerQuery {
  entries: Entry[];
  relations: Relations;
  classes?: (Entry | undefined)[];
  race?: Entry;
  category: PowerCategoryKey;
  /** 等级上限（通常 = 该槽位的等级上限） */
  maxLevel: number;
}

/**
 * 某一类威能在某槽位下的合法候选。
 * 与 PowerSlotPicker 的默认视图同源：类别 → 等级 ≤ 上限 → 来源（职业/种族授予）。
 */
export function powerCandidates(q: PowerQuery): Entry[] {
  const classIds = classPowerIds(q.classes ?? [], q.relations);
  const raceIds = racePowerIds(q.race, q.relations);
  const wantClass = !!classIds;
  const wantRace = !!raceIds;
  return q.entries
    .filter((p) => {
      if (powerCategory(p.usage, p.powerKind) !== q.category) return false;
      if (lv(p) > q.maxLevel) return false;
      const inClass = classIds ? classIds.has(p.id) : false;
      const inRace = raceIds ? raceIds.has(p.id) : false;
      if (wantClass && wantRace && !inClass && !inRace) return false;
      if (wantClass && !wantRace && !inClass) return false;
      if (!wantClass && wantRace && !inRace) return false;
      return true;
    })
    .sort((a, b) => lv(a) - lv(b));
}

/** 专长阶层（与 FeatSlotPicker 的默认阶层一致）。 */
export function featTierOf(level: number): "英雄" | "典范" | "传奇" {
  if (level <= 10) return "英雄";
  if (level <= 20) return "典范";
  return "传奇";
}

/** 某一阶层的专长候选（不校验前提，与 UI 对等）。 */
export function featCandidates(entries: Entry[], tier: string): Entry[] {
  return entries.filter((f) => !tier || f.tierZh === tier);
}

/**
 * 第 index 个专长槽位是**在哪一级获得的**（0 基下标）。
 * 依据升级表的「已知专长」列：1 级 1 个、2 级第 2 个、4 级第 3 个……11 级第 7 个（典范）、21 级第 13 个（传奇）。
 * 超出该等级应有的槽位数（人类奖励专长、或手动扩容）返回 undefined。
 */
export function featSlotLevel(index: number, level: number): number | undefined {
  const lv = Math.max(1, Math.min(30, level));
  for (let l = 1; l <= lv; l++) {
    if ((LEVELS[l - 1]?.feats ?? 0) >= index + 1) return l;
  }
  return undefined;
}

/**
 * 该专长槽位应当在哪个阶层挑（英雄 / 典范 / 传奇）。
 *
 * 规则依据：专长分英雄（1–10 级）、典范（11–20 级）、传奇（21–30 级）三个阶层，
 * 一个槽位是在哪一级获得的，就该在那个阶层里挑 —— 所以 12 级角色的第 1 个专长槽（1 级获得）
 * 仍然只能挑英雄专长，而不是跟着角色等级去挑典范专长。
 * 额外槽位（人类奖励专长等）无从判断获得等级，回落到角色当前阶层。
 */
export function featSlotTier(index: number, level: number): "英雄" | "典范" | "传奇" {
  const at = featSlotLevel(index, level);
  return at === undefined ? featTierOf(level) : featTierOf(at);
}

// —— 决策清单 ——

export type DecisionKind = "abilities" | "race" | "class" | "skills" | "power" | "feat" | "paragon" | "epic" | "equipment" | "ritual";

export interface Decision {
  /** 稳定标识，如 power:encounter:0 / feat:2 / race */
  id: string;
  kind: DecisionKind;
  label: string;
  /** empty = 还没有选；filled = 已选（可以在改卡模式里替换） */
  status: "empty" | "filled";
  /** 已选内容（id 或名称） */
  current?: string;
  /** 威能槽位等级（决定候选的等级上限） */
  slotLevel?: SlotLevel;
  slotIndex?: number;
  slotCat?: keyof PowerSlots;
  detail?: string;
}

const POWER_SLOT_LABEL: Record<keyof PowerSlots, string> = {
  atWill: "随意威能",
  encounter: "遭遇威能",
  daily: "每日威能",
  utility: "辅助威能",
  special: "种族/职业威能",
};

const SLOT_ORDER: (keyof PowerSlots)[] = ["atWill", "encounter", "daily", "utility"];

/**
 * 当前卡（或目标等级下的一张新卡）还差哪些决定。
 *
 * 只做「该有什么」的推导，不做合法性判断 —— 合法性由升级表与槽位常量本身保证。
 *
 * 顺序：种族 → 职业 → 属性 → 典范 → 传奇 → 受训技能 → 威能 → 专长 → 装备 → 仪式。
 * 主题不在其中：它不进 AI 的候选，也不出现在清单里，玩家在人物页自行挑选。
 */
export function decisionList(char: Character, opts: { targetLevel?: number } = {}): Decision[] {
  const level = Math.max(1, Math.min(30, opts.targetLevel ?? char.level ?? 1));
  const out: Decision[] = [];

  out.push({
    id: "race",
    kind: "race",
    label: "种族",
    status: char.raceId ? "filled" : "empty",
    current: char.raceId,
  });
  out.push({
    id: "class",
    kind: "class",
    label: char.hybrid ? "职业（混职）" : "职业",
    status: char.classId ? "filled" : "empty",
    current: char.classId,
  });

  // 属性排在种族/职业之后：分配时要用到种族加值与职业定位，提示词里会一并给出。
  // 购点只按「购点基础值」计算（升级成长单独记录），所以这里可以重新显示「已用 N/22」。
  const buy = purchaseAbilities(char);
  const points = buyPointsUsed(buy);
  const boost = abilityBoostCounts(level);
  const boostTotal = boost.twoPlus * 2 + boost.allPlus * 6;
  const curAbil = ABILITY_KEYS.map((k) => buy[k] ?? 10).join("/");
  out.push({
    id: "abilities",
    kind: "abilities",
    label: "属性分配（22 点购买）",
    status: points > 0 ? "filled" : "empty",
    detail:
      "购点已用 " + points + "/" + BUY_POINTS + " · 基础 " + curAbil +
      (boostTotal
        ? " · 升级提升 " + boostTotal + " 点（" +
          [boost.allPlus ? boost.allPlus + " 次全体 +1" : "", boost.twoPlus ? boost.twoPlus + " 次两项 +1" : ""].filter(Boolean).join("、") +
          "）"
        : ""),
  });

  // 主题不在 AI 车卡范围内（玩家自行在人物页挑选），因此这里不产生主题决策项

  if (level >= 11) {
    out.push({
      id: "paragon",
      kind: "paragon",
      label: "典范之道",
      status: char.paragonPathId ? "filled" : "empty",
      current: char.paragonPathId,
    });
  }
  if (level >= 21) {
    out.push({
      id: "epic",
      kind: "epic",
      label: "传奇命运",
      status: char.epicDestinyId ? "filled" : "empty",
      current: char.epicDestinyId,
    });
  }

  out.push({
    id: "skills",
    kind: "skills",
    label: "受训技能",
    status: char.trainedSkills.length > 0 ? "filled" : "empty",
    detail: "已选 " + char.trainedSkills.length + " 项",
  });

  for (const cat of SLOT_ORDER) {
    const levels = powerSlotLevels(cat as "atWill", level);
    for (let i = 0; i < levels.length; i++) {
      const slot = levels[i];
      const cur = char.powerSlots?.[cat]?.[i];
      out.push({
        id: "power:" + cat + ":" + i,
        kind: "power",
        label:
          POWER_SLOT_LABEL[cat] +
          (typeof slot === "number" ? "（" + slot + " 级槽位）" : slot === "paragon" ? "（典范槽位）" : "（传奇槽位）"),
        status: cur ? "filled" : "empty",
        current: cur,
        slotLevel: slot,
        slotIndex: i,
        slotCat: cat,
      });
    }
  }

  const info = LEVELS[level - 1];
  const featCount = info ? info.feats : 0;
  for (let i = 0; i < featCount; i++) {
    const cur = char.featSlots?.[i];
    // 阶层看「这个槽位是哪一级获得的」，不是角色当前等级：12 级卡的第 1 个专长槽仍属英雄阶层
    const tier = featSlotTier(i, level);
    const at = featSlotLevel(i, level);
    out.push({
      id: "feat:" + i,
      kind: "feat",
      label: "专长 " + (i + 1) + "（" + tier + "）",
      status: cur ? "filled" : "empty",
      current: cur,
      slotIndex: i,
      detail: tier + "阶层" + (at ? " · " + at + " 级获得" : "（额外槽位）"),
    });
  }

  const equipped = (char.equipmentSlots ?? []).filter(Boolean).length;
  out.push({
    id: "equipment",
    kind: "equipment",
    label: "装备",
    status: equipped > 0 ? "filled" : "empty",
    detail: "已装备 " + equipped + " 件",
  });

  const rituals = (char.ritualSlots ?? []).filter(Boolean).length;
  out.push({
    id: "ritual",
    kind: "ritual",
    label: "仪式",
    status: rituals > 0 ? "filled" : "empty",
    detail: "已选 " + rituals + " 项",
  });

  return out;
}

/** 待填（empty）的决定数——用于界面上的「还差几步」。 */
export function countPending(list: Decision[]): number {
  return list.filter((d) => d.status === "empty").length;
}

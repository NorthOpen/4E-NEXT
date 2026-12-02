import type { AbilityKey } from "./character";

export interface PowerCounts {
  atWill: number;
  encounter: number;
  daily: number;
  utility: number;
}

export interface LevelInfo {
  level: number;
  xp: number;
  abilityBoost: string;
  gains: string[];
  feats: number;
  powers: PowerCounts;
  replacedPower: boolean;
}

function L(level: number, xp: number, abilityBoost: string, gains: string, feats: number, pw: [number, number, number, number], replaced: boolean): LevelInfo {
  return {
    level,
    xp,
    abilityBoost,
    gains: gains.split(/[；,，]/).map((s) => s.trim()).filter(Boolean),
    feats,
    powers: { atWill: pw[0], encounter: pw[1], daily: pw[2], utility: pw[3] },
    replacedPower: replaced,
  };
}

// 官方升级表：XP总值 / 属性值 / 威能与特性 / 已知专长 / 已知威能合计（随意/遭遇/每日/辅助）
export const LEVELS: LevelInfo[] = [
  L(1, 0, "参见种族", "职业特技；种族特性；获得 1 个专长；习得起始技能；获得 2 个随意攻击威能；获得 1 个遭遇攻击威能；获得 1 个每日攻击威能", 1, [2, 1, 1, 0], false),
  L(2, 1000, "-", "获得 1 个辅助威能；获得 1 个专长", 2, [2, 1, 1, 1], false),
  L(3, 2250, "-", "获得 1 个遭遇攻击威能", 2, [2, 2, 1, 1], false),
  L(4, 3750, "两个 +1", "获得 1 个专长", 3, [2, 2, 1, 1], false),
  L(5, 5500, "-", "获得 1 个每日攻击威能", 3, [2, 2, 2, 1], false),
  L(6, 7500, "-", "获得 1 个辅助威能；获得 1 个专长", 4, [2, 2, 2, 2], false),
  L(7, 10000, "-", "获得 1 个遭遇攻击威能", 4, [2, 3, 2, 2], false),
  L(8, 13000, "两个 +1", "获得 1 个专长", 5, [2, 3, 2, 2], false),
  L(9, 16500, "-", "获得 1 个每日攻击威能", 5, [2, 3, 3, 2], false),
  L(10, 20500, "-", "获得 1 个辅助威能；获得 1 个专长", 6, [2, 3, 3, 3], false),
  L(11, 26000, "全部 +1", "典范之道特技；获得 1 个专长；获得 1 个典范之道的遭遇攻击威能", 7, [2, 4, 3, 3], false),
  L(12, 32000, "-", "获得 1 个典范之道的辅助威能，获得 1 个专长", 8, [2, 4, 3, 4], false),
  L(13, 39000, "-", "替换 1 个遭遇攻击威能", 8, [2, 4, 3, 4], true),
  L(14, 47000, "两个 +1", "获得 1 个专长", 9, [2, 4, 3, 4], false),
  L(15, 57000, "-", "替换 1 个每日攻击威能", 9, [2, 4, 3, 4], true),
  L(16, 69000, "-", "典范之道特技；获得 1 个辅助威能；获得 1 个专长", 10, [2, 4, 3, 5], false),
  L(17, 83000, "-", "替换 1 个遭遇攻击威能", 10, [2, 4, 3, 5], true),
  L(18, 99000, "两个 +1", "获得 1 个专长", 11, [2, 4, 3, 5], false),
  L(19, 119000, "-", "替换 1 个每日攻击威能", 11, [2, 4, 3, 5], true),
  L(20, 143000, "-", "获得 1 个典范之道的每日攻击威能；获得 1 个专长", 12, [2, 4, 4, 5], false),
  L(21, 175000, "全部 +1", "传奇命运特技；获得 1 个专长", 13, [2, 4, 4, 5], false),
  L(22, 210000, "-", "获得 1 个辅助威能；获得 1 个专长", 14, [2, 4, 4, 6], false),
  L(23, 255000, "-", "替换 1 个遭遇攻击威能", 14, [2, 4, 4, 6], true),
  L(24, 310000, "两个 +1", "传奇命运特技；获得 1 个专长", 15, [2, 4, 4, 6], false),
  L(25, 375000, "-", "替换 1 个每日攻击威能", 15, [2, 4, 4, 6], true),
  L(26, 450000, "-", "获得 1 个传奇命运的辅助威能；获得 1 个专长", 16, [2, 4, 4, 7], false),
  L(27, 550000, "-", "替换 1 个遭遇攻击威能", 16, [2, 4, 4, 7], true),
  L(28, 675000, "两个 +1", "获得 1 个专长", 17, [2, 4, 4, 7], false),
  L(29, 825000, "-", "替换 1 个每日攻击威能", 17, [2, 4, 4, 7], true),
  L(30, 1000000, "-", "传奇命运特技；获得 1 个专长", 18, [2, 4, 4, 7], false),
];

// —— 等级属性成长（升级增值） ——
//
// 4/8/14/18/24/28 级「两个 +1」：由玩家点选两项，各 +1；
// 11/21 级「全部 +1」：六项自动各 +1，无需记录。
// 成长记录是**持久化**的：abilities 不再靠一次性 +1 写入，而是由
// 「购点基础值 abilityBase + 成长记录」推导，导入/升级/降级都能重新算对。

export const ABILITY_CAP = 30;
export const ABILITY_FLOOR = 8;
/** 六项属性的固定顺序（与人物页属性表一致），弹窗与推导都按它排列 */
export const ABILITY_KEYS: AbilityKey[] = ["str", "con", "dex", "int", "wis", "cha"];

export type AbilityScores = Record<AbilityKey, number>;
/** 等级 → 该级点选的两项属性（只记录「两个 +1」的等级） */
export type AbilityGrowth = Partial<Record<number, AbilityKey[]>>;

export interface GrowthTier {
  level: number;
  kind: "two" | "all";
  /** 升级表原文：两个 +1 / 全部 +1 */
  label: string;
}

/** 所有会赋予属性提升的等级（按等级升序），弹窗与推导共用 */
const GROWTH_TIERS: GrowthTier[] = LEVELS.filter((l) => l.abilityBoost === "两个 +1" || l.abilityBoost === "全部 +1").map((l) => ({
  level: l.level,
  kind: l.abilityBoost === "全部 +1" ? "all" : "two",
  label: l.abilityBoost,
}));

export function abilityGrowthTiers(): GrowthTier[] {
  return GROWTH_TIERS;
}

/** 等级统一收敛到 1–30 的整数；非法值按 1 处理（等级 0 不是有效角色等级） */
export function clampLevel(level: unknown): number {
  const n = typeof level === "number" ? level : Number(level);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(30, Math.floor(n)));
}

/** 属性值统一收敛到 8–30 的整数 */
export function clampAbilityScore(score: unknown, fallback = 10): number {
  const n = typeof score === "number" ? score : Number(score);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(ABILITY_FLOOR, Math.min(ABILITY_CAP, Math.round(n)));
}

export function normAbilityScores(raw: unknown, fallback: AbilityScores): AbilityScores {
  const src = raw && typeof raw === "object" ? (raw as Partial<Record<AbilityKey, unknown>>) : {};
  const out = {} as AbilityScores;
  for (const k of ABILITY_KEYS) out[k] = clampAbilityScore(src[k], fallback[k]);
  return out;
}

/**
 * 规范化成长记录：
 * - 只接受升级表里真实存在的「两个 +1」等级；
 * - 每级最多两项、不可重复、属性键合法；
 * - 「全部 +1」等级不存记录（永远自动生效）。
 * 非法内容一律丢弃，避免旧存档 / 手改 JSON 把属性算花。
 */
export function normAbilityGrowth(raw: unknown): AbilityGrowth {
  const out: AbilityGrowth = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const src = raw as Record<string, unknown>;
  for (const t of GROWTH_TIERS) {
    if (t.kind !== "two") continue;
    const v = src[String(t.level)];
    if (!Array.isArray(v)) continue;
    const picks: AbilityKey[] = [];
    for (const item of v) {
      if (typeof item !== "string" || !ABILITY_KEYS.includes(item as AbilityKey)) continue;
      const k = item as AbilityKey;
      if (!picks.includes(k)) picks.push(k);
      if (picks.length === 2) break;
    }
    if (picks.length > 0) out[t.level] = picks;
  }
  return out;
}

/**
 * 某等级下成长记录带来的属性加值合计。
 * 只累计已解锁等级：低于当前等级的记录不生效（但仍保留，升级回来自动恢复）。
 */
export function growthTotals(growth: AbilityGrowth | undefined, level: number): AbilityScores {
  const out = { str: 0, con: 0, dex: 0, int: 0, wis: 0, cha: 0 } as AbilityScores;
  const lv = clampLevel(level);
  const g = normAbilityGrowth(growth);
  for (const t of GROWTH_TIERS) {
    if (t.level > lv) break;
    if (t.kind === "all") {
      for (const k of ABILITY_KEYS) out[k] += 1;
    } else {
      for (const k of g[t.level] ?? []) out[k] += 1;
    }
  }
  return out;
}

/** 最终属性（不含种族加值）= 购点基础值 + 等级成长，封顶 30 */
export function deriveAbilityScores(base: AbilityScores, growth: AbilityGrowth | undefined, level: number): AbilityScores {
  const totals = growthTotals(growth, level);
  const out = {} as AbilityScores;
  for (const k of ABILITY_KEYS) out[k] = clampAbilityScore((base?.[k] ?? 10) + totals[k], 10);
  return out;
}

/** 已解锁等级的成长点预算 / 已分配 / 待分配（「全部 +1」是自动的，永远算已分配） */
export function growthSummary(growth: AbilityGrowth | undefined, level: number): {
  expected: number;
  assigned: number;
  pending: number;
  pendingLevels: number[];
} {
  const lv = clampLevel(level);
  const g = normAbilityGrowth(growth);
  let expected = 0;
  let assigned = 0;
  const pendingLevels: number[] = [];
  for (const t of GROWTH_TIERS) {
    if (t.level > lv) break;
    if (t.kind === "all") {
      expected += ABILITY_KEYS.length;
      assigned += ABILITY_KEYS.length;
      continue;
    }
    const picks = g[t.level] ?? [];
    expected += 2;
    assigned += picks.length;
    if (picks.length < 2) pendingLevels.push(t.level);
  }
  return { expected, assigned, pending: expected - assigned, pendingLevels };
}

/**
 * 旧存档 / 外部导入的反推：abilities 已经是「含成长」的最终值，
 * 这里在不改变数值的前提下拆出购点基础值与成长记录。
 *
 * 规则：
 * - 先扣掉「全部 +1」（规则上自动生效，必然被计入过）；
 * - 「两个 +1」按当前属性从高到低补两项，且不会把基础值压到 8 以下；
 * - 拆不出来的等级保持未分配（不会凭空改数值）。
 */
export function inferAbilityGrowth(abilities: AbilityScores, level: number): AbilityGrowth {
  const lv = clampLevel(level);
  const allPlus = GROWTH_TIERS.filter((t) => t.level <= lv && t.kind === "all").length;
  const working = {} as AbilityScores;
  for (const k of ABILITY_KEYS) working[k] = clampAbilityScore(abilities?.[k] ?? 10) - allPlus;
  const out: AbilityGrowth = {};
  for (const t of GROWTH_TIERS) {
    if (t.level > lv) break;
    if (t.kind !== "two") continue;
    const picks = [...ABILITY_KEYS]
      .filter((k) => working[k] > ABILITY_FLOOR)
      .sort((a, b) => working[b] - working[a] || ABILITY_KEYS.indexOf(a) - ABILITY_KEYS.indexOf(b))
      .slice(0, 2);
    if (picks.length === 0) continue;
    out[t.level] = picks;
    for (const k of picks) working[k] -= 1;
  }
  return out;
}

/**
 * 反推「购点基础值」与成长记录，使 base + 成长 = 传入的最终值。
 * growth 不给时先按 inferAbilityGrowth 反推。
 */
export function reconcileAbilities(abilities: AbilityScores, level: number, growth?: AbilityGrowth): {
  base: AbilityScores;
  growth: AbilityGrowth;
  abilities: AbilityScores;
} {
  const lv = clampLevel(level);
  const g = growth ? normAbilityGrowth(growth) : inferAbilityGrowth(abilities, lv);
  const totals = growthTotals(g, lv);
  const base = {} as AbilityScores;
  for (const k of ABILITY_KEYS) base[k] = clampAbilityScore((abilities?.[k] ?? 10) - totals[k], 10);
  return { base, growth: g, abilities: deriveAbilityScores(base, g, lv) };
}

export function levelFromXp(xp: number): LevelInfo {
  let best = LEVELS[0];
  for (const l of LEVELS) {
    if (xp >= l.xp) best = l;
  }
  return best;
}

/**
 * 该等级累计获得的**属性提升**次数。
 * 升级表里 4/8/14/18/24/28 级是「两个 +1」（任选两项各 +1），11/21 级是「全部 +1」。
 * 属性分配的提示词与校验都要用它：购点（基础值）之外，这些提升也必须分配完。
 */
export function abilityBoostCounts(level: number): { twoPlus: number; allPlus: number } {
  const lv = Math.max(1, Math.min(30, level));
  let twoPlus = 0;
  let allPlus = 0;
  for (const l of LEVELS) {
    if (l.level > lv) break;
    if (l.abilityBoost === "两个 +1") twoPlus++;
    else if (l.abilityBoost === "全部 +1") allPlus++;
  }
  return { twoPlus, allPlus };
}

export function xpForLevel(level: number): number {
  const l = LEVELS.find((x) => x.level === level);
  return l ? l.xp : 0;
}

// 官方升级表备注
export const NOTE_HP = "除此表所列之外，你每获得一个等级，总是可以得到更多的生命值。详情请查看你的职业描述。";
export const NOTE_REPLACE = "在这些等级，你可以用新等级的一个新威能替换一个已知威能。";
export const NOTE_HUMAN_FEAT = "人类在 1 级时获得一个额外专长。某些职业也允许你获得额外专长。";

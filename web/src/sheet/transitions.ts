// 角色落子：把「选中某个 id」变成对 Character 的一次纯更新。
//
// 为什么必须有这一层：AI 落子必须与用户点选产生**逐字段相同**的结果，
// 否则「AI 改的卡」与「手点的卡」会长得不一样，出问题时无从对照。
// 目前威能槽位、专长、属性、职业、种族、典范/传奇的落子都在这里；自动授予的删除墓碑与
// 专长替换裁决在 sheet/powerGrants.ts（人物页与 AI 共用同一个纯函数模块）。

import type { Entry } from "../data/types";
import { isHybridTalentFeat } from "../lib/hybrid";
import { applyCharacterLevel, purchaseAbilities, setFeatSlot, setPowerSlot, syncAbilityScores, type Character, type PowerSlots } from "./character";
import { paragonAutoPowers, powerSlotCatOf, powerSlotLevels, type Relations } from "./candidates";
import { parseSubraceInfo } from "../lib/wikirender";
import { featGrantedPowers, featGrantedPowerSlot, featReplacementInfo } from "./featEffects";
import { hybridPowerPoints, psionicPowerPoints } from "./powerpoints";
import { featChoiceInfo } from "./proficiency";
import { abilityBoostCounts, clampLevel, normAbilityGrowth, normAbilityScores, reconcileAbilities, xpForLevel } from "./leveling";
import {
  forgetDismissedGrants,
  placeGrantedPowers,
  removeFeatSlotGrants,
  selectPowerInSlot,
  suppressedGrantedPowerIds,
} from "./powerGrants";

export type PowerCat = "atWill" | "encounter" | "daily" | "utility";

export interface EntryMaps {
  classById: Map<string, Entry>;
  powerById: Map<string, Entry>;
}

/** 选中一个威能（与人物页 PowerSlotPicker.onSelect 的行为一致，含混职灵能点重算）。 */
export function applyPowerPick(char: Character, cat: PowerCat, index: number, id: string, maps: EntryMaps): Character {
  // 手点 / AI / 抽卡共用：覆盖掉自动授予的旧威能时记墓碑，亲手选中的威能解除墓碑（见 powerGrants.ts）。
  const picked = selectPowerInSlot(char, cat, index, id);
  const powerSlots: PowerSlots = picked.powerSlots;
  // 混职灵能职业的每日灵能点随随意威能变化，选完必须重算 —— 与人物页同一处逻辑
  const rec =
    cat === "atWill"
      ? hybridPowerPoints({ ...picked, powerSlots }, (i) => maps.classById.get(i), (i) => maps.powerById.get(i))
      : undefined;
  return { ...picked, powerSlots, ...(rec !== undefined ? { powerPoints: rec } : {}) };
}

/**
 * 属性分配落子（AI / 引导共用）。
 *
 * AI 给出的是「含升级提升的最终值」。这里统一折回成长模型：
 *   · 已有成长记录 → 从最终值里扣掉成长，得到购点基础值；
 *   · 还没有记录且当前等级确有「两个 +1」→ 反推一份成长记录，避免面板里少算；
 *   · 最终属性始终 = 基础值 + 成长，数值与 AI 给出的保持一致（封顶 30）。
 */
export function applyAbilityScores(char: Character, abilities: Record<string, number>): Character {
  const normalized = normAbilityScores(abilities, purchaseAbilities(char));
  const existing = normAbilityGrowth(char.abilityGrowth);
  const hasGrowth = Object.keys(existing).length > 0 || abilityBoostCounts(char.level).twoPlus === 0;
  const rec = reconcileAbilities(normalized, char.level, hasGrowth ? existing : undefined);
  return syncAbilityScores({ ...char, abilities: rec.abilities, abilityBase: rec.base, abilityGrowth: rec.growth });
}

export interface FeatPickOutcome {
  char: Character;
  /** 实际加入威能面板的赠送威能 id */
  granted: string[];
  /** 这条专长还需要你在人物页补一个选择（武器 / 法器 / 混职天赋选项） */
  needsChoice: boolean;
  /** 这条专长是替换型：需要你在人物页指定替换哪一个槽位 */
  needsReplacement: boolean;
}

/** 威能面板的全部槽位（顺序与人物页的 SLOT_CATS 一致） */
const SLOT_KEYS: (keyof PowerSlots)[] = ["atWill", "encounter", "daily", "utility", "special"];

/**
 * 选中一个专长（与人物页 FeatSlotPicker.onSelect 的行为一致）：
 *   ① 先摘掉该槽位旧专长赠送的威能（否则换专长会把旧威能留在面板上）
 *   ② 写入专长、清掉该槽位旧的选择型选项
 *   ③ 替换型专长不自动加威能（由用户在人物页挑替换哪个槽位）；
 *      其余按人物页同一套规则把赠送威能放进面板（featGrantedPowerSlot：额外威能进「种族/职业威能」）
 * 需要玩家补选项（武器/法器/混职天赋）时只提示、不猜 —— 那是玩家的选择。
 */
export function applyFeatPick(char: Character, index: number, feat: Entry, lookup: (t: string) => Entry | undefined): FeatPickOutcome {
  // 先摘掉旧专长的全部连带效果（含恢复被它替换的旧威能）——与人物页 removeFeatGrantedPowers 同源。
  const cleared = removeFeatSlotGrants(char, index);
  const featGrantedPowerIds: Record<number, string[]> = cleared.featGrantedPowerIds;
  const powerSlots: PowerSlots = cleared.powerSlots;

  const featChoices = { ...cleared.featChoices };
  delete featChoices[index];
  const featSlots = setFeatSlot(cleared.featSlots, index, feat.id);

  const needsChoice = !!featChoiceInfo(feat) || isHybridTalentFeat(feat);
  const base: Character = { ...cleared, powerSlots, featSlots, featChoices, featGrantedPowerIds };

  if (featReplacementInfo(feat, lookup)) {
    return { char: base, granted: [], needsChoice, needsReplacement: true };
  }

  const powers = featGrantedPowers(feat, lookup);
  if (powers.length === 0) return { char: base, granted: [], needsChoice, needsReplacement: false };

  // 与人物页同一份落位 + 删除墓碑规则：被玩家删掉、仍被其它来源授予的威能不会被这一条新专长硬塞回来。
  const placed = placeGrantedPowers(base, powers, (pw) => featGrantedPowerSlot(feat, pw));
  const granted = powers
    .filter((pw) => SLOT_KEYS.some((c) => (placed.powerSlots[c] ?? []).includes(pw.id)))
    .map((pw) => pw.id);
  return {
    char: { ...placed, featGrantedPowerIds: { ...featGrantedPowerIds, [index]: powers.map((x) => x.id) } },
    granted,
    needsChoice,
    needsReplacement: false,
  };
}

// —— 种族 / 职业 / 主题 / 典范 / 传奇 ——
//
// 这四项与前两类不同：换掉它们会**作废已经做过的选择**（职业授予的威能要退出面板、种族威能要清掉……）。
// 人物页把这套连带清理写在各自的事件处理里，本阶段先不搬（搬错一步就是把用户的卡改乱）。
// 取而代之的是一道**空白卡守卫**：只有当卡上还没有任何会被作废的选择时才允许代选 ——
// 此时清理步骤天然是空操作，落子结果与手点完全一致；有内容时按钮不给点，并说明原因。
// 下一阶段把连带清理整体提取到本文件，再放开这个限制（改卡模式要用）。

/** 空白卡：还没有任何「换职业/种族/主题时会被作废」的选择。 */
export function isBlankBuild(char: Character): boolean {
  return (
    SLOT_KEYS.every((c) => (char.powerSlots?.[c] ?? []).every((id) => !id)) &&
    (char.featSlots ?? []).every((id) => !id) &&
    (char.trainedSkills ?? []).length === 0 &&
    (char.classTrainedSkills ?? []).length === 0 &&
    (char.classGrantedPowerIds ?? []).length === 0 &&
    (char.classGrantedFeatIds ?? []).length === 0 &&
    (char.classGrantedRitualIds ?? []).length === 0 &&
    (char.raceGrantedPowerIds ?? []).length === 0 &&
    (char.raceAutoGrantedPowerIds ?? []).length === 0 &&
    (char.themeGrantedPowerIds ?? []).length === 0 &&
    Object.keys(char.classFeatureChoices ?? {}).length === 0 &&
    Object.keys(char.featGrantedPowerIds ?? {}).length === 0 &&
    Object.keys(char.featChoices ?? {}).length === 0
  );
}

/**
 * 换职业（与人物页 ClassPickerModal.onSelect 同一套结果）。
 * ids = [主职] 或 [主职, 混职职]；isHybrid 由选择器给出。
 * 「旧职业授予的威能随职业走」在这里一并摘除 —— 换了职业还留着上一个职业送的威能是不对的。
 */
export function applyClassPick(char: Character, ids: string[], isHybrid: boolean, maps: EntryMaps): Character {
  // 旧职业带来的删除墓碑随职业一起作废；新职业重新获得同 id 的威能时应按新来源重新授予。
  const cleaned = forgetDismissedGrants(char, char.classGrantedPowerIds ?? []);
  const gone = new Set(cleaned.classGrantedPowerIds ?? []);
  const powerSlots: PowerSlots = { ...cleaned.powerSlots };
  for (const c of SLOT_KEYS) powerSlots[c] = powerSlots[c].map((id) => (id && gone.has(id) ? "" : id));
  return {
    ...cleaned,
    hybrid: isHybrid,
    classId: ids[0],
    classId2: ids[1],
    classTrainedSkills: [],
    classGrantedPowerIds: [],
    classGrantedFeatIds: [],
    classGrantedRitualIds: [],
    classGrantedRitualSources: {},
    // 换职业后旧的混职防御选择不再适用：清空，按新职业的第一项选项重新计算
    hybridDefenseChoices: {},
    powerSlots,
    powerPoints:
      hybridPowerPoints({ classId: ids[0], classId2: ids[1], powerSlots }, (i) => maps.classById.get(i), (i) => maps.powerById.get(i)) ??
      psionicPowerPoints(ids[0], char.level) ??
      cleaned.powerPoints,
  };
}

/** 换种族（与人物页种族选择分支同一套结果）：条目本身是亚种时，落到父种族并带上亚种增益。 */
export function applyRacePick(char: Character, race: Entry, allRaces: Entry[]): Character {
  // 换种族：旧种族产生的删除墓碑不再适用于新种族。
  const cleaned = forgetDismissedGrants(char, [...(char.raceAutoGrantedPowerIds ?? []), ...(char.raceGrantedPowerIds ?? [])]);
  const subInfo = parseSubraceInfo(race.sourceText);
  const baseRace = subInfo ? allRaces.find((x) => (x.name + " " + (x.nameEn ?? "")).trim() === subInfo.baseRaceName) : undefined;
  if (subInfo && baseRace) {
    const applied: Record<string, boolean> = {};
    for (const b of subInfo.benefits) applied[b.title] = true;
    return {
      ...cleaned,
      raceId: baseRace.id,
      subraceId: race.id,
      subraceBenefits: applied,
      raceSwaps: {},
      vision: baseRace.vision,
      size: baseRace.size ?? char.size,
    };
  }
  return {
    ...cleaned,
    raceId: race.id,
    subraceId: undefined,
    subraceBenefits: {},
    raceSwaps: {},
    vision: race.vision,
    size: race.size ?? char.size,
  };
}

/**
 * 改等级（与人物页 setLevel 同一套结果）：写等级与 XP、低于 11/21 级时清掉典范/传奇、重算灵能点。
 * 属性成长也在这里一起重算：升级只解锁新的成长等级，降级只让高等级成长暂不生效。
 */
export function applyLevel(char: Character, level: number, maps: EntryMaps): Character {
  const lv = clampLevel(level);
  const belowParagon = lv < 11;
  // 等级变化时先按成长模型重算属性（升级只解锁等级，降级保留记录但不生效）
  const leveled = applyCharacterLevel(char, lv);
  const next: Character = {
    ...leveled,
    xp: String(xpForLevel(lv)),
    powerSlots: belowParagon ? dropGrantedPowers(char.powerSlots, char.paragonGrantedPowerIds ?? []) : char.powerSlots,
    paragonPathId: belowParagon ? undefined : char.paragonPathId,
    paragonGrantedPowerIds: belowParagon ? [] : char.paragonGrantedPowerIds,
    epicDestinyId: lv < 21 ? undefined : char.epicDestinyId,
    powerPoints:
      hybridPowerPoints(char, (i) => maps.classById.get(i), (i) => maps.powerById.get(i)) ??
      psionicPowerPoints(char.classId, lv) ??
      char.powerPoints,
  };
  return syncParagonPowers(next, maps.powerById);
}

// —— 典范之道：固定三件套自动入槽 / 换典范与降级清理 ——

export interface ParagonDeps {
  relations: Relations;
  powerById: Map<string, Entry>;
}

const PARAGON_SLOT_CATS = ["encounter", "daily", "utility"] as const;

/** 把记录在案的「自动授予」威能从槽位里摘掉（只摘自己放进去的，不碰玩家手选的）。 */
function dropGrantedPowers(slots: PowerSlots, ids: string[]): PowerSlots {
  if (ids.length === 0) return slots;
  const drop = new Set(ids);
  const out: PowerSlots = { ...slots };
  for (const c of SLOT_KEYS) out[c] = out[c].map((id) => (id && drop.has(id) ? "" : id));
  return out;
}

/**
 * 选中/更换/清空典范之道（UI 与 AI 共用）。
 *
 * 若该典范是「固定三件套」（11 遭遇 / 12 辅助 / 20 每日各恰好一个候选），
 * 自动写进对应的典范槽位；选择池型（多个候选）保持为空，留给玩家手选。
 * 换典范时先摘掉上一条典范自动放进槽位的威能，再放新的。
 */
export function applyParagonPick(char: Character, path: Entry | undefined, deps: ParagonDeps): Character {
  // 换典范：旧典范的删除墓碑随典范一起作废。
  const cleaned = forgetDismissedGrants(char, char.paragonGrantedPowerIds ?? []);
  const powerSlots = dropGrantedPowers(cleaned.powerSlots, cleaned.paragonGrantedPowerIds ?? []);
  if (!path) {
    return { ...cleaned, paragonPathId: undefined, paragonGrantedPowerIds: [], powerSlots };
  }
  const auto = paragonAutoPowers(path, deps.relations, deps.powerById);
  const slots: PowerSlots = { ...powerSlots };
  const granted: string[] = [];
  const suppressed = suppressedGrantedPowerIds(cleaned);
  for (const cat of PARAGON_SLOT_CATS) {
    const p = auto[cat];
    if (!p) continue;
    granted.push(p.id);
    if (suppressed.has(p.id)) continue; // 玩家删过或正被专长替换：不要再自动塞回来
    const idx = powerSlotLevels(cat, char.level).indexOf("paragon");
    if (idx >= 0) slots[cat] = setPowerSlot(slots, cat, idx, p.id)[cat];
  }
  return { ...cleaned, paragonPathId: path.id, paragonGrantedPowerIds: granted, powerSlots: slots };
}

/**
 * 升级后补齐典范槽位：11 级选典范时 12/20 级槽位还不存在，
 * 到 12/20 级时按记录把对应威能补进空槽（不覆盖玩家手选的内容）。
 */
export function syncParagonPowers(char: Character, powerById: Map<string, Entry>): Character {
  const ids = char.paragonGrantedPowerIds ?? [];
  if (ids.length === 0) return char;
  const powerSlots: PowerSlots = { ...char.powerSlots };
  let changed = false;
  const suppressed = suppressedGrantedPowerIds(char);
  for (const id of ids) {
    if (suppressed.has(id)) continue; // 玩家亲手删掉 / 正被专长替换的典范威能不再被升级补回
    const p = powerById.get(id);
    if (!p) continue;
    const cat = powerSlotCatOf(p);
    if (!cat) continue;
    const idx = powerSlotLevels(cat, char.level).indexOf("paragon");
    if (idx < 0) continue;
    if (!powerSlots[cat][idx]) {
      powerSlots[cat] = setPowerSlot(powerSlots, cat, idx, id)[cat];
      changed = true;
    }
  }
  return changed ? { ...char, powerSlots } : char;
}

/** 玩家手动清空某个典范槽位后，忘掉对应的自动授予记录（避免升级时又被补回来）。 */
export function forgetParagonGrant(char: Character, powerId: string): Character {
  const ids = char.paragonGrantedPowerIds ?? [];
  if (!ids.includes(powerId)) return char;
  return { ...char, paragonGrantedPowerIds: ids.filter((x) => x !== powerId) };
}

/** 典范之道 / 传奇命运：人物页就是直接置 id（清空同理）。 */
export function applyPathPick(char: Character, id: string, kind: "paragon" | "epic"): Character {
  return kind === "paragon" ? { ...char, paragonPathId: id } : { ...char, epicDestinyId: id };
}

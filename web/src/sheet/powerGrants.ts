// 威能授予的「玩家意图」账本 —— 自动授予与手动改卡之间唯一的裁决层。
//
// 背景（2026-12 用户测试）：
//   · 提夫林的地狱之怒删掉后，刷新会被种族特性的自动授予补回来；
//   · 圣武士之怒的替换只把新威能写进槽位，旧威能仍留在「自动授予」名单里，下一次挂载又冒出来。
// 根因不是某条 if 写错了：威能同时存放在 powerSlots 与好几份“授予 id”名单里，各处的 useEffect
// 一挂载就拿名单把缺失的威能补回槽位，却不记得“玩家已经删掉/换掉它了”。于是删掉只是暂时离开槽位，
// 任何一次重新挂载或数据加载都会让它复活。
//
// 这里用一份显式的账本记住玩家的决定：
//   · dismissedGrantedPowerIds：玩家从槽位里清掉/覆盖掉的威能。自动授予不得把它补回，直到玩家
//     亲手再次选择它。它不区分来源，因此种族、职业、专长、主题、典范/传奇与后续新增的来源都适用；
//   · featReplacedPowerIds：替换型专长换掉的旧威能。专长还在时旧威能被抑制（不是删除），
//     移除专长时旧威能恢复 —— 这样“替换”才是可逆的规则效果，而不是把玩家原本的威能弄丢。
//
// 所有「自动补入威能」的路径都必须经过 placeGrantedPowers；所有「玩家亲手清空 / 改选 / 替换」的路径
// 都必须经过 clearPowerInSlot / selectPowerInSlot / fillFeatReplacementInSlot。这样人物页、AI 车卡、
// 导引抽卡、刷新后重挂载共用同一套裁决，不会各写一遍 useEffect、也不会各自忘掉一边。

import type { Entry } from "../data/types";
import { clearPowerSlot, setPowerSlot, type Character, type PowerSlots } from "./character";

export const POWER_SLOT_KEYS: (keyof PowerSlots)[] = ["atWill", "encounter", "daily", "utility", "special"];

/** 出现在任意一份「自动/赠送」名单里的威能 id（不含玩家手选的普通槽位）。 */
export function autoRecordedPowerIds(c: Character): Set<string> {
  const out = new Set<string>();
  const add = (ids?: string[]) => {
    for (const id of ids ?? []) if (id) out.add(id);
  };
  add(c.classGrantedPowerIds);
  add(c.raceGrantedPowerIds);
  add(c.raceAutoGrantedPowerIds);
  add(c.themeGrantedPowerIds);
  add(c.paragonGrantedPowerIds);
  for (const ids of Object.values(c.featGrantedPowerIds ?? {})) add(ids);
  return out;
}

/**
 * 自动授予不得补进槽位的 id：
 *   玩家删掉的（dismissedGrantedPowerIds） + 正被替换型专长接管、暂时让位的旧威能。
 */
export function suppressedGrantedPowerIds(c: Character): Set<string> {
  const out = new Set(c.dismissedGrantedPowerIds ?? []);
  for (const id of Object.values(c.featReplacedPowerIds ?? {})) if (id) out.add(id);
  return out;
}

export function isGrantSuppressed(c: Character, id: string): boolean {
  if (!id) return false;
  if ((c.dismissedGrantedPowerIds ?? []).includes(id)) return true;
  return Object.values(c.featReplacedPowerIds ?? {}).includes(id);
}

/** 把一组「当前应当授予」的威能放进槽位（自动补入与玩家显式加入共用同一份落位规则）。 */
export function placeGrantedPowers(
  char: Character,
  powers: (Entry | undefined)[],
  slotOf: (p: Entry) => keyof PowerSlots | undefined,
  opts: { explicit?: boolean } = {},
): Character {
  const slots: PowerSlots = { ...char.powerSlots };
  const used = new Set<string>();
  for (const c of POWER_SLOT_KEYS) for (const id of slots[c] ?? []) if (id) used.add(id);
  const dismissed = new Set(char.dismissedGrantedPowerIds ?? []);
  const suppressed = suppressedGrantedPowerIds(char);
  let slotsChanged = false;
  let dismissedChanged = false;
  for (const pw of powers) {
    if (!pw) continue;
    if (!opts.explicit && suppressed.has(pw.id)) continue;
    if (opts.explicit && dismissed.delete(pw.id)) dismissedChanged = true;
    if (used.has(pw.id)) continue;
    const cat = slotOf(pw);
    if (!cat) continue;
    const arr = [...(slots[cat] ?? [])];
    const idx = arr.findIndex((x) => !x);
    if (idx >= 0) arr[idx] = pw.id;
    else arr.push(pw.id);
    slots[cat] = arr;
    used.add(pw.id);
    slotsChanged = true;
  }
  if (!slotsChanged && !dismissedChanged) return char;
  return { ...char, powerSlots: slots, dismissedGrantedPowerIds: [...dismissed] };
}

/** 玩家把某个威能选进格子：盖掉的旧威能记入删除名单；亲手选中的威能解除删除名单。 */
export function selectPowerInSlot(char: Character, cat: keyof PowerSlots, index: number, id: string): Character {
  const prev = char.powerSlots[cat]?.[index] ?? "";
  const powerSlots = setPowerSlot(char.powerSlots, cat, index, id);
  const dismissed = new Set(char.dismissedGrantedPowerIds ?? []);
  if (prev && prev !== id) dismissed.add(prev);
  if (id) dismissed.delete(id);
  return { ...char, powerSlots, dismissedGrantedPowerIds: [...dismissed] };
}

/**
 * 玩家亲手清空一个格子：
 *   · 清掉的威能记入删除名单 —— 任何自动补入（包括刷新后的重新挂载）都不会把它带回来；
 *   · 若它是典范之道的自动授予，同时忘掉这条自动授予记录，升级时也不会被补进新出现的典范槽。
 */
export function clearPowerInSlot(char: Character, cat: keyof PowerSlots, index: number): Character {
  const prev = char.powerSlots[cat]?.[index] ?? "";
  if (!prev) return char;
  const powerSlots = clearPowerSlot(char.powerSlots, cat, index);
  const dismissed = new Set(char.dismissedGrantedPowerIds ?? []);
  dismissed.add(prev);
  const paragonGrantedPowerIds = (char.paragonGrantedPowerIds ?? []).filter((id) => id !== prev);
  return { ...char, powerSlots, dismissedGrantedPowerIds: [...dismissed], paragonGrantedPowerIds };
}

/**
 * 替换型专长选定格子：把旧威能从面板里摘掉（无论它在哪一格），新威能放进所选格子；
 * 旧威能记入 featReplacedPowerIds —— 在专长存续期间保持被抑制，但不等同于玩家永久删除，
 * 移除专长时 removeFeatSlotGrants 会把它恢复到新威能所在的那一格。
 */
export function fillFeatReplacementInSlot(
  char: Character,
  featIndex: number,
  newPowerId: string,
  cat: keyof PowerSlots,
  slotIndex: number,
  explicitOldPowerId?: string,
): Character {
  const oldAtTarget = char.powerSlots[cat]?.[slotIndex] ?? "";
  const oldId =
    explicitOldPowerId && explicitOldPowerId !== newPowerId
      ? explicitOldPowerId
      : oldAtTarget && oldAtTarget !== newPowerId
        ? oldAtTarget
        : "";
  const slots: PowerSlots = { ...char.powerSlots };
  if (oldId) {
    for (const c of POWER_SLOT_KEYS) slots[c] = (slots[c] ?? []).map((id) => (id === oldId ? "" : id));
  }
  slots[cat] = setPowerSlot(slots, cat, slotIndex, newPowerId)[cat];
  const dismissed = new Set(char.dismissedGrantedPowerIds ?? []);
  dismissed.delete(newPowerId);
  // 旧威能本身若早已被玩家删掉（墓碑还在），不要因为这条替换专长替玩家“撤销删除”：
  // featReplacedPowerIds 只负责专长存续期间的抑制，原删除墓碑保持原样。
  const featGrantedPowerIds = { ...(char.featGrantedPowerIds ?? {}), [featIndex]: [newPowerId] };
  const featReplacedPowerIds = { ...(char.featReplacedPowerIds ?? {}) };
  if (oldId) featReplacedPowerIds[featIndex] = oldId;
  else delete featReplacedPowerIds[featIndex];
  return {
    ...char,
    powerSlots: slots,
    dismissedGrantedPowerIds: [...dismissed],
    featGrantedPowerIds,
    featReplacedPowerIds,
  };
}

/**
 * 移除某个专长槽位带来的全部威能变化（换专长 / 清专长共用；人物页、AI、抽卡都走这一份）：
 *   ① 摘掉该专长赠送的新威能；
 *   ② 如果它是替换型，把被替换的旧威能放回原格（新威能所在位置）；
 *   ③ 删除该专长的赠送 / 替换记录；
 *   ④ 清理只属于这条专长的删除墓碑 —— 否则把同一条专长重新选回来时，之前删掉的赠送威能永远回不来。
 */
export function removeFeatSlotGrants(char: Character, featIndex: number): Character {
  const ids = char.featGrantedPowerIds?.[featIndex] ?? [];
  const oldId = char.featReplacedPowerIds?.[featIndex] ?? "";
  if (ids.length === 0 && !oldId) return char;
  // 替换专长生效前旧威能若已被玩家删掉，移除专长只回到“删掉”的原状，而不是把它复活。
  const oldWasDismissed = !!oldId && (char.dismissedGrantedPowerIds ?? []).includes(oldId);
  const idSet = new Set(ids);
  const slots: PowerSlots = { ...char.powerSlots };
  let restoreAt: { cat: keyof PowerSlots; index: number } | undefined;
  for (const c of POWER_SLOT_KEYS) {
    const arr = [...(slots[c] ?? [])];
    for (let i = 0; i < arr.length; i++) {
      const id = arr[i];
      if (!id || !idSet.has(id)) continue;
      if (!restoreAt) restoreAt = { cat: c, index: i };
      arr[i] = "";
    }
    slots[c] = arr;
  }
  if (oldId && !oldWasDismissed && restoreAt) slots[restoreAt.cat] = setPowerSlot(slots, restoreAt.cat, restoreAt.index, oldId)[restoreAt.cat];

  const featGrantedPowerIds = { ...(char.featGrantedPowerIds ?? {}) };
  delete featGrantedPowerIds[featIndex];
  const featReplacedPowerIds = { ...(char.featReplacedPowerIds ?? {}) };
  delete featReplacedPowerIds[featIndex];

  // 清除只由这条专长产生的墓碑（仍被别的来源授予的 id 保留墓碑，避免误把玩家的删除决定解除）。
  const remainingAuto = autoRecordedPowerIds({
    ...char,
    featGrantedPowerIds,
    featReplacedPowerIds,
  });
  let dismissed = char.dismissedGrantedPowerIds ?? [];
  const clearTombstone = new Set<string>();
  for (const id of ids) if (!remainingAuto.has(id)) clearTombstone.add(id);
  if (oldId && !oldWasDismissed) clearTombstone.add(oldId);
  if (clearTombstone.size) dismissed = dismissed.filter((id) => !clearTombstone.has(id));

  return {
    ...char,
    powerSlots: slots,
    featGrantedPowerIds,
    featReplacedPowerIds,
    dismissedGrantedPowerIds: dismissed,
  };
}

/** 换来源（种族 / 职业 / 主题 / 典范）时，把旧来源产生的删除墓碑一并清掉，让新选择从干净状态开始。 */
export function forgetDismissedGrants(char: Character, ids: Iterable<string>): Character {
  const drop = new Set(ids);
  drop.delete("");
  if (drop.size === 0) return char;
  const next = (char.dismissedGrantedPowerIds ?? []).filter((id) => !drop.has(id));
  if (next.length === (char.dismissedGrantedPowerIds ?? []).length) return char;
  return { ...char, dismissedGrantedPowerIds: next };
}

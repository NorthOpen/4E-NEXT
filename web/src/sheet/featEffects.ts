// 专长的「效果解析」：从正文里读出它赠送/替换了哪些威能。
//
// 从 CharacterSheet.tsx 原样搬来（那两处用法与 AI 车卡必须共用同一份判断）：
// 选择专长时人物页据此把赠送威能加入面板、把替换型专长送去选槽位，
// AI 代选专长时走的是同一条路 —— 否则「AI 选的专长」与「手点的专长」效果会不一样。
//
// 全部是纯函数：只读 Entry 文本 + 一个 id/名称解析器，不碰 React 状态。

import type { Entry } from "../data/types";
import { grantedPowerSlot, type PowerSlots } from "./character";

/** 专长正文（前提 + 增益 + 特殊）拼接，用于扫描其中赠送/替换威能的表述 */
export function featBodyText(f: Entry): string {
  return [f.prerequisite, f.benefit, (f as { fields?: { special?: string } }).fields?.special].filter(Boolean).join("\n");
}

// 赠送句里跟在威能链接后面的并列链接（「获得引导神力威能[[弃绝亡灵]]和[[神圣指引]]」）
const CHAIN_LINK = /^(?:和|与|、)\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/;

// 按一种赠送句式扫描正文：跳过否定语境（不会 / 没有 / 未曾…），
// 并连带吃掉紧跟其后的「和[[X]]」「与[[X]]」并列链接（一条句子赠送多个威能）。
function scanGrants(text: string, re: RegExp, onTarget: (target: string) => void): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 3), m.index);
    if (/(不|不会|不再|没有|未曾|并非)$/.test(before)) continue;
    onTarget(m[1]);
    let rest = text.slice(m.index + m[0].length);
    let c: RegExpMatchArray | null;
    while ((c = rest.match(CHAIN_LINK)) !== null) {
      onTarget(c[1]);
      rest = rest.slice(c[0].length);
    }
  }
}

// 专长赠送的威能，覆盖三种赠送句式：
//  ① 「你获得[[威能]]威能」——链接后必须收句，排除「获得[[X]]的通常效果」这类被动引用；
//  ② 「你获得引导神力威能[[威能]]」——动词与威能名之间夹着「引导神力 / 种族 / 职业威能」之类限定语；
//  ③ 「你可以使用[[威能]]作为每日威能」——兼职专长授予额外威能的句式。
// 替换型专长（单独用 featReplacementInfo 处理）不在此列，避免同一句话又被当成赠送。
export function featGrantedPowers(f: Entry, lookup: (t: string) => Entry | undefined): Entry[] {
  const text = featBodyText(f);
  const out: Entry[] = [];
  const push = (target: string) => {
    const e = lookup(target.trim());
    if (e && e.category === "power" && !out.some((x) => x.id === e.id)) out.push(e);
  };
  scanGrants(text, /获得\[\[([^\]|]+)(?:\|[^\]]+)?\]\](?:威能)?(?![^。！？!?.,，、\n])/g, push);
  scanGrants(text, /获得[^。！？\n]{0,16}威能\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, push);
  scanGrants(text, /使用\[\[([^\]|]+)(?:\|[^\]]+)?\]\]作为[^。！？\n]{0,8}威能/g, push);
  return out;
}

// 专长赠送的威能落进哪个威能面板空位。
//
// 「你可以使用[[X]]作为遭遇/每日威能」授予的是额外威能，不占用玩家从职业威能表里挑的标准空位
// （例：公理侍卫的「正义光辉」本身写作随意攻击威能，按威能自身数据归类会错落到随意空位），
// 因此与「引导神力」类专长的赠送威能一样，一律进「种族/职业威能」；其余按威能自身数据归类。
export function featGrantedPowerSlot(f: Entry, power: Entry): keyof PowerSlots {
  if (featPrereqClassFeature(f)) return "special";
  const text = featBodyText(f);
  const re = /使用\[\[([^\]|]+)(?:\|[^\]]+)?\]\]作为[^。！？\n]{0,8}威能/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1].trim() === power.id) return "special";
  }
  return grantedPowerSlot(power.usage, power.powerKind, power.name);
}

// 专长前提是否与「职业特性」相关：前提中出现「」引用的职业特性名或「职业特性」字样（如「引导神力」职业特性）。
// 相关时，该专长赠送的威能应送入「种族/职业威能」（special），而非标准攻击/辅助空位。
export function featPrereqClassFeature(f: Entry): boolean {
  const p = f.prerequisite ?? "";
  if (!p) return false;
  return /「[^」]+」/.test(p) || /职业特性/.test(p);
}

export interface FeatReplacement {
  newPower: Entry;
  /** 若正文点名了被替换的旧威能（「你的[[旧]]替换为[[新]]」），一并带出，供精确移除与专长移除时恢复。 */
  oldPower?: Entry;
  hint: string; // 目标说明文字（如「替换你的一个16级或更高级的辅助威能」）
  targetCat?: keyof PowerSlots; // 被替换威能所在的槽位类别（供替换弹窗只显示相关槽位）
}

// 从目标说明片段解析被替换威能的槽位类别
function replTargetCat(fragment: string): keyof PowerSlots | undefined {
  if (/辅助/.test(fragment)) return "utility";
  if (/遭遇攻击|遭遇/.test(fragment)) return "encounter";
  if (/每日攻击|每日/.test(fragment)) return "daily";
  if (/种族威能/.test(fragment)) return "special";
  return undefined;
}

// 专长将旧威能替换为新威能：识别五类替换表述，返回新威能与目标说明（供选择后弹面板询问填入哪个格子）。
//  - 「获得[[新]]专长威能，它会替换你的N级辅助威能」
//  - 「[[新]]专长威能替换你的一个N级或更高级的辅助威能」（含魔宠：「[[新]]威能替换你的一个6级或更高级的辅助威能」）
//  - 「[[新]]威能替换一个你的辅助威能」
//  - 「将你的[[旧]]种族威能替换成[[新]]威能」
//  - 「你的[[旧]]替换为[[新]]威能」（提夫林种族威能的替换：地狱之怒→圣武士之怒 / 恶魔化形 / 法师怒火 / 邪术师之怒）
export function featReplacementInfo(f: Entry, lookup: (t: string) => Entry | undefined): FeatReplacement | undefined {
  const text = featBodyText(f);
  const resolve = (t: string): Entry | undefined => {
    const e = lookup(t.trim());
    return e && e.category === "power" ? e : undefined;
  };
  let m: RegExpMatchArray | null;
  // 「将一个N级或更高级的X威能替换成[[新]]威能」/「你将一个N级或更高级的X威能替换成[[新]]威能」
  m = text.match(/(?:你可以)?将一个(\d+)级或更高级的(辅助|遭遇攻击|每日攻击)威能替换成\[\[([^\]]+)\]\](?:威能)?/);
  if (m) {
    const np = resolve(m[3]);
    if (np) {
      const cat = m[2] === "辅助" ? "utility" : m[2] === "遭遇攻击" ? "encounter" : "daily";
      return { newPower: np, hint: "替换你的" + m[1] + "级或更高级的" + m[2] + "威能", targetCat: cat };
    }
  }
  // 「[[新]]威能替换你的一个N级或更高级的X威能」/「[[新]]威能替换一个你的X威能」（魔宠、龙裔热忱）
  m = text.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]威能替换(?:你的)?一个(?:(\d+)级或更高级的)?(?:你的)?(辅助|遭遇攻击|每日攻击)威能/);
  if (m) {
    const np = resolve(m[1]);
    if (np) {
      const hint = m[2] ? "替换你的" + m[2] + "级或更高级的" + m[3] + "威能" : "替换你的一个" + m[3] + "威能";
      return { newPower: np, hint, targetCat: replTargetCat(m[3]) };
    }
  }
  // 「获得[[新]]专长威能，它会替换你的N级辅助威能」
  m = text.match(/获得\[\[([^\]]+)\]\](?:专长威能)?，?\s*它会替换你的([^。！？\n]+)/);
  if (m) { const np = resolve(m[1]); if (np) return { newPower: np, hint: "替换你的" + m[2].trim(), targetCat: replTargetCat(m[2]) }; }
  m = text.match(/\[\[([^\]]+)\]\](?:专长威能)?替换你的([^。！？\n]+)/);
  if (m) { const np = resolve(m[1]); if (np) return { newPower: np, hint: "替换你的" + m[2].trim(), targetCat: replTargetCat(m[2]) }; }
  m = text.match(/将你的\[\[([^\]]+)\]\][^。！？\n]{0,12}?替换成\[\[([^\]]+)\]\][^。！？\n]{0,8}?威能/);
  if (m) {
    const np = resolve(m[2]);
    const old = lookup(m[1].trim());
    if (np) return { newPower: np, oldPower: old?.category === "power" ? old : undefined, hint: "替换你的" + m[1].trim() + "威能", targetCat: "special" };
  }
  // 「你的[[旧]]替换为[[新]]威能」：被替换的是种族/职业威能，按旧威能自身归类的槽位定位
  m = text.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\](?:威能)?替换为\[\[([^\]|]+)(?:\|[^\]]+)?\]\](?:威能)?/);
  if (m) {
    const np = resolve(m[2]);
    if (np) {
      const old = lookup(m[1].trim());
      const cat = old ? grantedPowerSlot(old.usage, old.powerKind, old.name) : "special";
      return { newPower: np, oldPower: old?.category === "power" ? old : undefined, hint: "替换你的" + (old?.name ?? m[1].trim()) + "威能", targetCat: cat };
    }
  }
  // 「你失去该威能，且获得[[新]]威能」（如游荡者专长「背刺」）
  m = text.match(/你失去该威能，?\s*且获得\[\[([^\]]+)\]\](?:威能)?/);
  if (m) { const np = resolve(m[1]); if (np) return { newPower: np, hint: "替换一个你已有的相关攻击威能", targetCat: replTargetCat(text) }; }
  return undefined;
}

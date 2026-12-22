// 职业特性正文的「唯一入口」：层级表剥离 + 分段 + 等级门控。
//
// 为什么必须只有一个入口（2026-12 用户测试）：
//   自动授予曾经有两套读法 —— 职业面板读的是 stripLevelTables() 后的正文（正确），
//   而「面板没挂载时」的兜底扫描直接读原始 sourceText。10 级杀手的「10级：辅助威能 Utility Power」
//   小节后面紧跟着「杀手典范层级」表；原始正文里这张表的 16 级行带 [[无畏推进 Relentless Advance]]，
//   兜底扫描不认识层级表，于是把 16 级辅助威能当成 10 级职业特性赠送的威能自动塞进面板。
//
// 现在层级表剥离、分段、等级可见性只有这一份。任何调用方（职业面板、无面板时的同步、
// 自测、后续的 AI/改卡逻辑）拿到的都是同一批、按同一等级门控过的特性段。

import type { Entry } from "../data/types";
import { classFeaturesHtml, parseFeatureSections, type FeatureSection } from "../lib/wikirender";

/** 提取该职业所有层级的层级表（英雄/典范/传奇，caption 含「层级」），供折叠展示。 */
export function extractLevelTables(src: string): string[] {
  const out: string[] = [];
  // 层级表的 <caption>…层级…</caption> 直接跟在 <table> 开头标签之后，才能从该表自身起始匹配，
  // 避免从前一个无关 <table>（如「偷袭额外伤害」表）开始截取，把中间的英雄内容错当层级表。
  const re = /<table[^>]*>\s*<caption>[^<]*层级[^<]*<\/caption>[\s\S]*?<\/table>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push(m[0]);
  return out;
}

/** 从源码中剥离所有层级表及其相邻分隔线，避免其在正文/自动授予里被当成规则内容。 */
export function stripLevelTables(src: string): string {
  return src.replace(/[ \t]*---[ \t]*\r?\n?<table[^>]*>\s*<caption>[^<]*层级[^<]*<\/caption>[\s\S]*?<\/table>[ \t]*(?:\r?\n---[ \t]*)?/g, "");
}

/** 职业特性的正文来源：一律是剥离层级表之后的版本（与职业面板看到的一致）。 */
export function classFeatureSource(entry: Entry): string {
  return stripLevelTables(entry.sourceText ?? "");
}

/** 某职业的原始特性分段（层级表已剥离，等级门控由调用方按需使用 classGrantableSections）。 */
export function classFeatureSections(entry: Entry): FeatureSection[] {
  const html = classFeaturesHtml(classFeatureSource(entry));
  return html ? parseFeatureSections(html).sections : [];
}

/** 从特性标题提取前提等级：「N级：标题」→ N；无前缀的 1 级基础特性 → 1 */
export function featureLevel(title: string): number {
  const m = title.trim().match(/^(\d+)级[：:]\s*/);
  return m ? parseInt(m[1], 10) : 1;
}

const hasLevelPrefix = (title: string) => /^\d+级[：:]/.test(title.trim());

/** 职业特性是否在 `level` 级可用：无等级前缀恒可用；带「X级：」前缀且 X ≤ level 才可用。 */
export function featureReachable(title: string, level: number): boolean {
  return !hasLevelPrefix(title) || featureLevel(title) <= level;
}

/** 当前等级已经解锁的职业特性分段（所有自动授予路径都必须吃这一份，而不是自己按标题/原文猜）。 */
export function classGrantableSections(entry: Entry, level: number): FeatureSection[] {
  return classFeatureSections(entry).filter((s) => featureReachable(s.title, level));
}

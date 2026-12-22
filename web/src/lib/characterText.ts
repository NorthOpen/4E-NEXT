// 人物卡文字导出：把当前人物页的全部内容（角色信息 / 数值 / 技能 / 命中伤害 / 威能 / 专长 /
// 种族 / 职业 / 典范 / 天命 / 主题 / 装备 / 金钱 / 仪式 / 备注）整理成一份可读文档，
// 按调用方选择渲染为 Markdown 或纯文本。
//
// 设计要点：
//   · 数值一律走 overview/derive.ts 的 deriveGlance —— 与人物卡、速览页同一套公式，
//     文档里的数字和界面上的数字永远一致；
//   · 条目的描述文本来自词条数据（威能 details、专长 benefit、仪式正文、装备 details），
//     而不是界面上渲染后的 HTML，输出因此干净、可检索、不依赖 DOM；
//   · 两种格式共用同一份「文档块」模型（Block[]），只是渲染器不同 ——
//     新增内容只需要在组装层加一个块，不用分别改两套输出。
import type { Entry, PowerBlock } from "../data/types";
import { loadCategory } from "../data/loaders";
import type { Character } from "../sheet/character";
import { ABILITY_LABELS, cleanDisplayName, fmtResist, fmtSaveBonus, isItemFree, isRitualFree } from "../sheet/character";
import { deriveGlance, type GlanceData, type GlanceSource } from "../overview/derive";
import {
  classFeaturesHtml,
  classTraitHtml,
  parseFeatureSections,
  parseRaceTraitLines,
  parseSubraceInfo,
  raceBodyHtml,
  raceTraitHtml,
  splitClassLore,
  splitRaceLore,
} from "./wikirender";
import { findBaseItem, traitsText } from "./baseitems";
import { parseCreatureBlock, parsePowerDetails, type CreatureBlock } from "./homebrewSchema";
import { ritualMarketPrice, ritualParts } from "./ritual";
import { itemLevels, priceForLevel, enhancementBonusForLevel } from "./levelprices";
import { standardWealthGp } from "../sheet/standardWealth";

export type TextExportFormat = "markdown" | "txt";

// ====================================================================
// —— 文档块模型 ——
//
// 只保留导出真正需要的几种结构：标题 / 段落 / 标签行 / 列表 / 表格 / 引用 / 分割线。
// 结构先于格式：Markdown 与纯文本两个渲染器都从这里取数据。
// ====================================================================
type Align = "left" | "right";

type Block =
  | { t: "h"; level: 1 | 2 | 3 | 4 | 5; text: string }
  | { t: "p"; text: string }
  | { t: "label"; label: string; text: string }
  | { t: "ul"; items: string[] }
  | { t: "table"; head: string[]; rows: string[][]; align?: Align[] }
  | { t: "quote"; text: string }
  | { t: "hr" };

/** 文档块（组装结果）。暴露类型是为了让测试 / 其他导出目标复用同一份排版结果。 */
export type TextExportBlock = Block;

// ====================================================================
// —— 渲染层 ——
// ====================================================================

/** 东亚宽字符按 2 列计算，纯文本表格才能对齐。 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    // 零宽连接符与变体选择符不占位
    if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) continue;
    width += isWideCodePoint(cp) ? 2 : 1;
  }
  return width;
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function padTo(text: string, width: number): string {
  const pad = width - displayWidth(text);
  return pad > 0 ? text + " ".repeat(pad) : text;
}

/** Markdown 表格单元格：竖线转义、换行压成一行。 */
function mdCell(text: string): string {
  return String(text ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n+/g, " / ")
    .trim();
}

/** Markdown 里的硬换行：行尾两个空格，段内换行不会被吃掉。 */
function mdLines(text: string): string {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.map((line, i) => (i + 1 < lines.length ? line + "  " : line)).join("\n");
}

function renderMarkdownTable(head: string[], rows: string[][], align?: Align[]): string {
  const cols = Math.max(head.length, ...rows.map((r) => r.length), 1);
  const line = (cells: string[]) =>
    "| " + Array.from({ length: cols }, (_, i) => mdCell(cells[i] ?? "")).join(" | ") + " |";
  const sep =
    "| " +
    Array.from({ length: cols }, (_, i) => (align?.[i] === "right" ? "---:" : "---")).join(" | ") +
    " |";
  return [line(head), sep, ...rows.map(line)].join("\n");
}

function renderTextTable(head: string[], rows: string[][]): string {
  const cols = Math.max(head.length, ...rows.map((r) => r.length), 1);
  const widths = Array.from({ length: cols }, (_, i) =>
    Math.max(displayWidth(head[i] ?? ""), ...rows.map((r) => displayWidth(r[i] ?? "")), 2),
  );
  const line = (cells: string[]) =>
    Array.from({ length: cols }, (_, i) => padTo(String(cells[i] ?? ""), widths[i])).join("  ").replace(/\s+$/, "");
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [head.length ? line(head) : "", sep, ...rows.map(line)].filter((l) => l !== "").join("\n");
}

function renderMarkdown(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.t) {
      case "h":
        out.push("#".repeat(b.level) + " " + b.text);
        break;
      case "p":
        out.push(mdLines(b.text));
        break;
      case "label":
        out.push("**" + b.label + "：** " + mdLines(b.text));
        break;
      case "ul":
        out.push(
          b.items
            .map((item) => {
              const lines = item.replace(/\r?\n/g, "\n").split("\n");
              return "- " + lines.map((l, i) => (i === 0 ? l : "  " + l)).join("\n");
            })
            .join("\n"),
        );
        break;
      case "table":
        out.push(renderMarkdownTable(b.head, b.rows, b.align));
        break;
      case "quote":
        out.push(mdLines(b.text).replace(/^/gm, "> "));
        break;
      case "hr":
        out.push("---");
        break;
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function renderText(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.t) {
      case "h": {
        if (b.level === 1) {
          out.push(b.text, "═".repeat(Math.max(24, Math.min(60, displayWidth(b.text)))));
        } else if (b.level === 2) {
          out.push("【" + b.text + "】");
        } else if (b.level === 3) {
          out.push("▌" + b.text);
        } else if (b.level === 4) {
          out.push("· " + b.text);
        } else {
          out.push("  ▸ " + b.text);
        }
        break;
      }
      case "p":
        out.push(b.text);
        break;
      case "label": {
        const prefix = b.label + "：";
        const indent = " ".repeat(displayWidth(prefix));
        const lines = String(b.text ?? "").replace(/\r\n/g, "\n").split("\n");
        out.push(lines.map((line, i) => (i === 0 ? prefix + line : indent + line)).join("\n"));
        break;
      }
      case "ul":
        out.push(b.items.map((item) => "· " + item.replace(/\r?\n/g, "\n  ")).join("\n"));
        break;
      case "table":
        out.push(renderTextTable(b.head, b.rows));
        break;
      case "quote":
        out.push(b.text.replace(/^/gm, "  ｜ "));
        break;
      case "hr":
        out.push("─".repeat(56));
        break;
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

// ====================================================================
// —— HTML / wikitext → 可读文本 ——
// 词条正文来自官方 wiki：details 是 HTML，sourceText 是 wikitext，
// 两者的清理规则不同，但目标一致：留下人能读的段落，去掉标记与宏。
// ====================================================================

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** 展开 `{{!!字段}}` 宏；其余 {{转写}} 引用在正文里不再有意义，一并剔除。 */
function expandFields(text: string | undefined, fields?: Record<string, string>): string {
  if (!text) return "";
  const values = fields ?? {};
  return text
    .replace(/\{\{!!([^}]+)\}\}/g, (_m, key: string) => String(values[key] ?? ""))
    .replace(/\{\{[^}]+\}\}/g, "")
    // 管线里的 <<item-level-13>> / <<power-format>> 是排版宏，留着会把 "<" 当标签吃掉半个表格
    .replace(/<<[^>]+>>/g, "");
}

/**
 * HTML → 纯文本。
 * `<br>` / 块级标签转换行，表格单元格用「 · 」……不，用「 | 」分隔（保留表头行结构），
 * 最后逐行清理空白与表格残留的分隔符。
 */
function htmlToText(html: string): string {
  if (!html) return "";
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(th|td)>/gi, " | ")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n· ")
    .replace(/<\/(p|div|li|h[1-6]|caption|table|blockquote|section|article|header|footer|dl|dt|dd)>/gi, "\n")
    // 官方正文里混着 wikitext 链接（details / benefit 都有），先还原成别名再剥标签
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  const lines: string[] = [];
  for (const raw of s.split("\n")) {
    const line = raw
      .replace(/[ \t\u00a0]+/g, " ")
      .trim()
      .replace(/^(\|\s*)+/, "")
      .replace(/(\s*\|)+$/, "")
      .trim();
    if (!line) {
      if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
      continue;
    }
    lines.push(line);
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/** 清掉 wikitext / TiddlyWiki 标记，但保留 HTML 标签与表格结构（供后续按块解析）。 */
function cleanWikiMarkup(text: string | undefined, fields?: Record<string, string>): string {
  if (!text) return "";
  return expandFields(text, fields)
    .replace(/<\$[^>]*\/?>/g, "")
    .replace(/^\s*<\$[^\n]*$/gm, "")
    .replace(/\^\^[^\n]{0,140}?\^\^/g, "")
    .replace(/\^\^/g, "")
    .replace(/<<[^>]+>>/g, "")
    .replace(/^@@\.\w+\s*/gm, "")
    .replace(/^@@\s*$/gm, "")
    .replace(/^\s*"""[ \t]*$/gm, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/''/g, "")
    .replace(/\/\//g, "")
    .replace(/^!{1,6}\s*/gm, "")
    .replace(/^[-]{4,}\s*$/gm, "");
}

/** wikitext → 纯文本。 */
function wikiToText(text: string | undefined, fields?: Record<string, string>): string {
  return htmlToText(cleanWikiMarkup(text, fields));
}

// —— HTML 表格 → 文档表格块 ——
// 仪式正文、专长收益里都嵌着真正的 <table>；直接拍平会让「检定结果 / 减值」两列挤成一段，
// 先在 HTML 层把表格摘出来，再交给块模型渲染成对齐的表格。
interface HtmlTableData {
  head: string[];
  rows: string[][];
}

function parseHtmlTable(inner: string): HtmlTableData | null {
  const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  if (rows.length === 0) return null;
  let head: string[] = [];
  const body: string[][] = [];
  for (const row of rows) {
    const isHead = /<th\b/i.test(row);
    const cells = [...row.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map((m) =>
      htmlToText(m[1]).replace(/\n+/g, " ").trim(),
    );
    if (cells.length === 0) continue;
    if (isHead && head.length === 0) head = cells;
    else body.push(cells);
  }
  // 没有表头的表（纯 td）：首行当表头，至少不会把列语义丢掉
  if (head.length === 0 && body.length > 0) head = body.shift() ?? [];
  return head.length || body.length ? { head, rows: body } : null;
}

/** HTML → 文档块：段落在前，表格原位保留。 */
function htmlToBlocks(html: string): Block[] {
  if (!html) return [];
  const tables: HtmlTableData[] = [];
  const marked = html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_m, inner: string) => {
    tables.push(parseHtmlTable(inner) ?? { head: [], rows: [] });
    return "\n\u0001" + (tables.length - 1) + "\u0001\n";
  });
  const out: Block[] = [];
  let buffer: string[] = [];
  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body) out.push({ t: "p", text: body });
    buffer = [];
  };
  for (const line of htmlToText(marked).split("\n")) {
    const hit = /^\u0001(\d+)\u0001$/.exec(line.trim());
    if (hit) {
      flush();
      const table = tables[Number(hit[1])];
      if (table && (table.head.length || table.rows.length)) {
        out.push({ t: "table", head: table.head.length ? table.head : ["—"], rows: table.rows });
      }
    } else {
      buffer.push(line);
    }
  }
  flush();
  return out;
}

/** wikitext（可含 HTML 表格）→ 文档块。 */
function wikiToBlocks(text: string | undefined, fields?: Record<string, string>): Block[] {
  return htmlToBlocks(cleanWikiMarkup(text, fields));
}

// ====================================================================
// —— 数据加载 ——
// ====================================================================

export interface TextExportData {
  glance: GlanceData;
  race?: Entry;
  subrace?: Entry;
  classEntry?: Entry;
  classEntry2?: Entry;
  paragon?: Entry;
  epic?: Entry;
  theme?: Entry;
  powerMap: Map<string, Entry>;
  featMap: Map<string, Entry>;
  itemMap: Map<string, Entry>;
  ritualMap: Map<string, Entry>;
  creatureMap: Map<string, Entry>;
}

/** 文字导出需要的全部分类。loaders 内部按 URL 缓存，人物页已经加载过就不会再取一次。 */
async function loadTextExportData(char: Character): Promise<TextExportData> {
  const [races, classes, paragons, epics, themes, feats, powers, equipment, gear, rituals, creatures] =
    await Promise.all([
      loadCategory("race"),
      loadCategory("class"),
      loadCategory("paragon-path"),
      loadCategory("epic-destiny"),
      loadCategory("theme"),
      loadCategory("feat"),
      loadCategory("power"),
      loadCategory("equipment"),
      loadCategory("gear"),
      loadCategory("ritual"),
      loadCategory("creature"),
    ]);

  // 装备与冒险装备合并（与人物页 items 的顺序一致）
  const items = [...equipment, ...gear];
  const src: GlanceSource = {
    ready: true,
    races,
    classes,
    feats,
    items,
    powers,
    powerMap: new Map(powers.map((p) => [p.id, p])),
    featMap: new Map(feats.map((f) => [f.id, f])),
    itemMap: new Map(items.map((i) => [i.id, i])),
    classMap: new Map(classes.map((c) => [c.id, c])),
  };

  return {
    glance: deriveGlance(char, src),
    race: races.find((r) => r.id === char.raceId),
    subrace: char.subraceId ? races.find((r) => r.id === char.subraceId) : undefined,
    classEntry: classes.find((c) => c.id === char.classId),
    classEntry2: char.hybrid ? classes.find((c) => c.id === char.classId2) : undefined,
    paragon: paragons.find((p) => p.id === char.paragonPathId),
    epic: epics.find((d) => d.id === char.epicDestinyId),
    theme: themes.find((t) => t.id === char.themeId),
    powerMap: src.powerMap,
    featMap: src.featMap,
    itemMap: src.itemMap,
    ritualMap: new Map(rituals.map((r) => [r.id, r])),
    creatureMap: new Map(creatures.map((c) => [c.id, c])),
  };
}

// ====================================================================
// —— 组装层 ——
// ====================================================================

function fmtSigned(n: number): string {
  return n >= 0 ? "+" + n : String(n);
}

function fmtGp(n: number): string {
  return n.toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + " gp";
}

function h(level: 1 | 2 | 3 | 4 | 5, text: string): Block {
  return { t: "h", level, text };
}

function p(text: string): Block {
  return { t: "p", text };
}

function label(name: string, text: string): Block {
  const value = String(text ?? "").trim();
  return { t: "label", label: name, text: value };
}

/** 条目详情块：优先私设的结构化标签块，其次官方 details 的标签表，最后回退到正文。 */
function entryBodyBlocks(entry: Entry): Block[] {
  const fields = entry.fields ?? {};
  const detailsHtml = expandFields(entry.details, fields);
  const pushBlock = (block: PowerBlock): Block => {
    const name = String(block.label ?? "").replace(/[：:]\s*$/, "").trim();
    const text = String(block.text ?? "").trim();
    if (!name) return { t: "p", text };
    return { t: "label", label: (block.indent ? "└ " : "") + name, text };
  };

  if (entry.powerBlocks?.length) return entry.powerBlocks.map(pushBlock);
  const parsed = detailsHtml ? parsePowerDetails(detailsHtml) : null;
  if (parsed?.length) return parsed.map(pushBlock);
  if (detailsHtml) return htmlToBlocks(detailsHtml);
  return wikiToBlocks(entry.sourceText, fields);
}

/** 专长收益：可能带表格，首段挂「收益」标签，其余（含表格）原样接在后面。 */
function benefitBlocks(entry: Entry): Block[] {
  if (!entry.benefit) return [];
  const parsed = wikiToBlocks(entry.benefit, entry.fields);
  if (parsed.length === 0) return [];
  const [first, ...rest] = parsed;
  if (first.t === "p") return [{ t: "label", label: "收益", text: first.text }, ...rest];
  return [{ t: "label", label: "收益", text: "" }, ...parsed];
}

/** 威能的抬头信息：等级 / 频率 / 类型 / 动作 / 范围 / 关键词 / 来源。 */
function powerMeta(entry: Entry): string {
  const parts: string[] = [];
  if (entry.level) parts.push("等级 " + entry.level);
  if (entry.usageZh) parts.push(entry.usageZh);
  if (entry.powerType) parts.push(entry.powerType);
  if (entry.actionType) parts.push(entry.actionType);
  if (entry.range) parts.push("范围 " + entry.range);
  if (entry.keywords) parts.push("关键词 " + entry.keywords);
  if (entry.grantedBy) parts.push("授予 " + entry.grantedBy);
  if (entry.source) parts.push("来源 " + entry.source);
  if (entry.tierZh) parts.push(entry.tierZh);
  return parts.join(" · ");
}

function featMeta(entry: Entry): string {
  const parts: string[] = [];
  if (entry.tierZh) parts.push(entry.tierZh + "专长");
  else if (entry.tier) parts.push(entry.tier);
  if (entry.source) parts.push("来源 " + entry.source);
  return parts.join(" · ");
}

function itemMeta(entry: Entry): string {
  const parts: string[] = [];
  if (entry.itemLevel) parts.push("物品等级 " + entry.itemLevel);
  if (entry.itemCategory) parts.push(entry.itemCategory);
  if (entry.itemSuitable) parts.push(entry.itemSuitable);
  if (entry.rarity) parts.push(entry.rarity);
  if (entry.enh) parts.push("增强 " + entry.enh);
  if (entry.enhTarget) parts.push("增强对象 " + entry.enhTarget);
  if (entry.source) parts.push("来源 " + entry.source);
  return parts.join(" · ");
}

/** 基础物品（武器 / 护甲 / 盾牌 / 法器）摘要。 */
function baseItemText(id: string | undefined): string {
  if (!id) return "";
  const found = findBaseItem(id);
  if (!found) return id;
  if (found.weapon) {
    const w = found.weapon;
    return w.name + "（" + w.dice + " · " + w.category + " · 熟练 +" + w.prof + "）";
  }
  if (found.armor) {
    const a = found.armor;
    const extra = [a.speed ? "速度 " + a.speed : "", a.check ? "检定 " + a.check : ""].filter(Boolean).join("，");
    return a.name + "（AC +" + a.ac + " · " + a.category + (extra ? " · " + extra : "") + "）";
  }
  if (found.shield) return found.shield.name + "（AC +" + found.shield.ac + "）";
  if (found.implement) return found.implement.name + "（" + found.implement.category + "法器）";
  return id;
}

/** 装备槽位当前物品 id：魔法物品优先，基础件兜底。 */
function slotItemId(c: Character, index: number): string {
  return c.equipmentSlots[index] ?? c.baseItems[index] ?? "";
}

/** 固定槽位的档位文案（魔法物品按多等级表选中的那一档）。 */
function enhanceText(entry: Entry | undefined, slot: number, map: Record<string, number> | undefined, key?: string): string {
  if (!entry) return "";
  const levels = itemLevels(entry.itemLevel);
  if (!levels.length) return "";
  const raw = key ? map?.[key] : map?.[slot];
  const tier = Math.min(raw ?? 1, levels.length);
  const level = levels[tier - 1];
  return "L" + level + " · 增强 +" + enhancementBonusForLevel(level) + "（第 " + tier + " 档）";
}

/** 自动花销：与人物页金钱面板同一口径（基础物品 + 附魔 + 补充槽位 + 冒险装备 + 已学仪式）。 */
function autoSpendItems(char: Character, itemMap: Map<string, Entry>, ritualMap: Map<string, Entry>): { label: string; cost: number }[] {
  const list: { label: string; cost: number }[] = [];

  // 基础物品：已附魔的槽位不再重复计入基础价（附魔价含基础物）
  for (const idxStr of Object.keys(char.baseItems)) {
    const idx = parseInt(idxStr, 10);
    if (isItemFree(char, slotItemId(char, idx))) continue;
    const magicId = char.equipmentSlots[idx];
    if (magicId) {
      const magic = itemMap.get(magicId);
      if (magic && itemLevels(magic.itemLevel).length) continue;
    }
    const found = findBaseItem(char.baseItems[idx]);
    if (!found) continue;
    const name = found.weapon?.name ?? found.armor?.name ?? found.shield?.name ?? found.implement?.name ?? "";
    const price = found.weapon?.price ?? found.armor?.price ?? found.shield?.price ?? found.implement?.price ?? 0;
    if (name) list.push({ label: "基础·" + name, cost: price });
  }

  // 固定槽位的魔法物品：按选中档位的物品等级计价
  char.equipmentSlots.forEach((id, idx) => {
    if (!id || isItemFree(char, id)) return;
    const entry = itemMap.get(id);
    if (!entry) return;
    const levels = itemLevels(entry.itemLevel);
    if (!levels.length) return;
    const tier = Math.min(char.equipmentEnhance[idx] ?? 1, levels.length);
    const level = levels[tier - 1];
    list.push({ label: entry.name + " +" + enhancementBonusForLevel(level), cost: priceForLevel(level) });
  });

  // 补充槽位（奇物 / 其他 / 消耗品 / 伙伴装备）：多等级物品按档位，消耗品按份数
  const extraGroups: { kind: "wondrous" | "other" | "consumable" | "companion"; slots: (string | undefined)[] }[] = [
    { kind: "wondrous", slots: char.wondrousSlots },
    { kind: "other", slots: char.otherSlots },
    { kind: "consumable", slots: char.consumableSlots },
    { kind: "companion", slots: char.companionSlots },
  ];
  for (const { kind, slots } of extraGroups) {
    slots.forEach((id, idx) => {
      if (!id || isItemFree(char, id)) return;
      const entry = itemMap.get(id);
      if (!entry) return;
      const baseLabel = (entry.itemCategory ? entry.itemCategory + "·" : "") + entry.name;
      const qty = kind === "consumable" ? Math.max(1, char.consumableQty?.[idx] ?? 1) : 1;
      const qtyLabel = qty > 1 ? " ×" + qty : "";
      const levels = itemLevels(entry.itemLevel);
      if (levels.length) {
        const tier = Math.min(char.extraSlotEnhance?.[kind + ":" + idx] ?? 1, levels.length);
        const level = levels[tier - 1];
        list.push({ label: baseLabel + (levels.length > 1 ? " L" + level : "") + qtyLabel, cost: priceForLevel(level) * qty });
        return;
      }
      if (typeof entry.costCp === "number" && entry.costCp > 0) {
        list.push({ label: baseLabel + qtyLabel, cost: (entry.costCp / 100) * qty });
      }
    });
  }

  // 冒险装备（含自定义条目）：铜币精度，免费获得的不计入
  for (const item of char.adventureItems) {
    if (item.free) continue;
    const gp = typeof item.costCp === "number" ? item.costCp / 100 : item.cost;
    if (item.name && gp > 0) list.push({ label: item.name, cost: gp });
  }

  // 已学仪式：职业赠送的也算入，标记为免费获得的不计
  const freeRituals = new Set(char.ritualFreeIds ?? []);
  const ritualIds = new Set<string>([
    ...(char.ritualSlots ?? []).filter((x): x is string => !!x),
    ...(char.classGrantedRitualIds ?? []),
  ]);
  for (const id of ritualIds) {
    if (!id || freeRituals.has(id)) continue;
    const ritual = ritualMap.get(id);
    if (!ritual) continue;
    const cost = ritualMarketPrice(ritual);
    if (cost > 0) list.push({ label: "仪式·" + ritual.name, cost });
  }

  return list;
}

/** 种族特性行：展开字段后按 `''名称：''正文` 切开。 */
function raceTraits(entry: Entry): { name: string; body: string; replaces?: string }[] {
  const body = raceTraitHtml(entry.sourceText);
  if (!body) return [];
  const expanded = expandFields(body, entry.fields);
  return parseRaceTraitLines(expanded);
}

function subraceInfo(entry?: Entry) {
  return entry ? parseSubraceInfo(entry.sourceText) : undefined;
}

function choiceText(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.filter(Boolean).join("、");
  return typeof value === "string" ? value : "";
}

/** 条目名：中文名 + 英文名（两者不同时）。 */
function entryTitle(entry: Entry): string {
  const name = entry.name || entry.id;
  return entry.nameEn && entry.nameEn !== entry.name ? name + " " + entry.nameEn : name;
}

// —— 各板块 ——

function identityBlocks(char: Character, data: TextExportData): Block[] {
  const classNames = [data.classEntry, data.classEntry2]
    .filter((e): e is Entry => !!e)
    .map((e) => cleanDisplayName(e.name));
  const rows: [string, string][] = [];
  const add = (key: string, value: string | undefined) => {
    const text = String(value ?? "").trim();
    if (text) rows.push([key, text]);
  };

  add("姓名", char.name);
  add("等级", String(char.level));
  add("种族", (data.race ? cleanDisplayName(data.race.name) : "") + (data.subrace ? "（" + cleanDisplayName(data.subrace.name) + "）" : ""));
  add("职业", classNames.length ? (char.hybrid ? "混职：" + classNames.join(" / ") : classNames[0]) : "");
  add("典范之道", data.paragon ? cleanDisplayName(data.paragon.name) : "");
  add("传奇天命", data.epic ? cleanDisplayName(data.epic.name) : "");
  add("主题", data.theme ? cleanDisplayName(data.theme.name) : "");
  add("阵营", char.alignment);
  add("体型", char.size || data.race?.size);
  add("视觉", char.vision || data.race?.vision);
  add("语言", char.languages.filter((x) => x.trim()).join("、"));
  add("经验值", char.xp);
  add("性别", char.gender);
  add("年龄", char.age);
  add("身高", char.height);
  add("体重", char.weight);
  add("信仰", char.faith);
  add("所属组织", char.organization);

  return [h(2, "角色信息"), { t: "table", head: ["项目", "内容"], rows }];
}

function statsBlocks(char: Character, data: TextExportData): Block[] {
  const g = data.glance;
  const rows: [string, string][] = [
    ["先攻", fmtSigned(g.initiative)],
    ["移动力", g.speedText],
    ["被动侦查", String(g.passivePerception)],
    ["被动洞察", String(g.passiveInsight)],
    ["生命值", g.maxHp + (char.hpNow?.max !== undefined ? "（当前 " + char.hpNow.max + "）" : "")],
    ["重伤值", String(g.bloodied)],
    ["回复力值", String(g.surgeValue)],
    ["回复力次数", g.surges + (char.hpNow?.surges !== undefined ? "（当前 " + char.hpNow.surges + "）" : "")],
    ["行动点", String(char.actionPoints)],
    ["里程碑", String(char.milestones ?? 0)],
  ];
  if (char.tempHp) rows.push(["临时生命", String(char.tempHp)]);
  if (char.powerPoints) rows.push(["灵能点", String(char.powerPoints)]);
  if (char.hpBonus) rows.push(["额外生命", fmtSigned(char.hpBonus)]);
  if (char.surgeBonus) rows.push(["额外回复力", fmtSigned(char.surgeBonus)]);
  if (char.surgeValueBonus) rows.push(["额外回复值", fmtSigned(char.surgeValueBonus)]);
  // 抗力 / 豁免：人物页「生命」板块里玩家手记的两组条目，与面板同一套写法（fmtResist / fmtSaveBonus）
  const resists = (char.resistances ?? []).filter((r) => r.type.trim());
  const saves = (char.saveBonuses ?? []).filter((s) => s.label.trim());
  if (resists.length) rows.push(["抗力", resists.map(fmtResist).join("、")]);
  if (saves.length) rows.push(["豁免", saves.map(fmtSaveBonus).join("、")]);

  const abilityRows = (Object.keys(ABILITY_LABELS) as (keyof typeof ABILITY_LABELS)[]).map((key) => [
    ABILITY_LABELS[key].zh,
    String(g.abilities[key]),
    fmtSigned(g.mods[key]),
  ]);

  const defenseRows = g.defenses.map((line) => {
    const parts = line.parts
      .map((part) => part.label + " " + (part.label === "基础" ? String(part.value) : fmtSigned(part.value)))
      .join(" + ");
    return [line.label, String(line.value), parts];
  });

  return [
    h(2, "核心数值"),
    { t: "table", head: ["项目", "数值"], rows },
    h(3, "属性"),
    { t: "table", head: ["属性", "数值", "调整值"], rows: abilityRows, align: ["left", "right", "right"] },
    h(3, "防御"),
    { t: "table", head: ["防御", "数值", "构成"], rows: defenseRows, align: ["left", "right", "left"] },
  ];
}

function skillBlocks(data: TextExportData): Block[] {
  const rows = data.glance.skills.map((skill) => [
    skill.name,
    ABILITY_LABELS[skill.ability].zh,
    fmtSigned(skill.total),
    skill.trained ? "✓" : "",
  ]);
  return [h(2, "技能"), { t: "table", head: ["技能", "属性", "加值", "受训"], rows, align: ["left", "left", "right", "left"] }];
}

function combatBlocks(char: Character, data: TextExportData): Block[] {
  const g = data.glance;
  const blocks: Block[] = [];

  if (g.attacks.length > 0) {
    const rows = g.attacks.map((line, i) => [
      line.label || char.combatMods.attacks[i]?.label || "攻击 " + (i + 1),
      ABILITY_LABELS[line.ability].zh,
      fmtSigned(line.total),
    ]);
    blocks.push(h(2, "命中"), { t: "table", head: ["名称", "属性", "总加值"], rows, align: ["left", "left", "right"] });
  }

  if (g.damages.length > 0) {
    const rows = g.damages.map((line, i) => {
      const label = line.label || char.combatMods.attacks[i]?.label || "伤害 " + (i + 1);
      const total = fmtSigned(line.total);
      return [label, line.dice || "—", total, (line.dice || "") + total];
    });
    blocks.push(h(2, "伤害"), { t: "table", head: ["名称", "伤害骰", "加值", "伤害"], rows, align: ["left", "left", "right", "right"] });
  }

  return blocks;
}

const POWER_GROUPS: { key: keyof Character["powerSlots"]; label: string }[] = [
  { key: "atWill", label: "随意威能" },
  { key: "encounter", label: "遭遇威能" },
  { key: "daily", label: "每日威能" },
  { key: "utility", label: "辅助威能" },
  { key: "special", label: "种族 / 职业 / 专长威能" },
];

function powerBlocks(char: Character, data: TextExportData): Block[] {
  const blocks: Block[] = [];
  for (const group of POWER_GROUPS) {
    const ids = (char.powerSlots[group.key] ?? []).filter((id) => !!id);
    if (ids.length === 0) continue;
    blocks.push(h(3, group.label));
    for (const id of ids) {
      const entry = data.powerMap.get(id);
      if (!entry) {
        blocks.push(p("（未找到威能条目：" + id + "）"));
        continue;
      }
      blocks.push(h(4, entryTitle(entry)));
      const meta = powerMeta(entry);
      if (meta) blocks.push(p(meta));
      if (entry.flavorText) blocks.push({ t: "quote", text: htmlToText(expandFields(entry.flavorText, entry.fields)) });
      blocks.push(...entryBodyBlocks(entry));
    }
  }
  return blocks.length ? [h(2, "威能"), ...blocks] : [];
}

function featBlocks(char: Character, data: TextExportData): Block[] {
  const blocks: Block[] = [];
  const slots = char.featSlots.map((id, index) => ({ id, index })).filter((slot) => !!slot.id);
  for (const { id, index } of slots) {
    const entry = data.featMap.get(id);
    if (!entry) {
      blocks.push(p("（未找到专长条目：" + id + "）"));
      continue;
    }
    blocks.push(h(3, entryTitle(entry)));
    const meta = [featMeta(entry), "第 " + (index + 1) + " 个专长"].filter(Boolean).join(" · ");
    if (meta) blocks.push(p(meta));
    if (entry.prerequisite) blocks.push(label("前提", wikiToText(entry.prerequisite, entry.fields)));
    if (entry.benefit) blocks.push(...benefitBlocks(entry));
    else blocks.push(...entryBodyBlocks(entry));
    const choice = char.featChoices?.[index];
    if (choice) blocks.push(label("选择", String(choice)));
  }

  for (const id of char.classGrantedFeatIds ?? []) {
    const entry = data.featMap.get(id);
    if (!entry) continue;
    blocks.push(h(3, entryTitle(entry)));
    const meta = [featMeta(entry), "职业赠送"].filter(Boolean).join(" · ");
    if (meta) blocks.push(p(meta));
    if (entry.prerequisite) blocks.push(label("前提", wikiToText(entry.prerequisite, entry.fields)));
    blocks.push(...benefitBlocks(entry));
  }

  return blocks.length ? [h(2, "专长"), ...blocks] : [];
}

function raceBlocks(char: Character, data: TextExportData): Block[] {
  const race = data.race;
  if (!race) return [];
  const blocks: Block[] = [h(2, "种族"), h(3, entryTitle(race))];

  const summary: string[] = [];
  if (race.size) summary.push("体型 " + race.size);
  if (race.speed) summary.push("速度 " + race.speed);
  if (race.vision) summary.push("视觉 " + race.vision);
  if (race.abilityOne) summary.push("属性加值 +2 " + race.abilityOne);
  if (race.abilityTwo) summary.push("或 +2 " + race.abilityTwo);
  if (summary.length) blocks.push(p(summary.join(" · ")));

  const subrace = data.subrace;
  const sub = subraceInfo(subrace);
  const selectedBenefits = sub ? sub.benefits.filter((b) => char.subraceBenefits?.[b.title]) : [];
  const replaced = new Set(selectedBenefits.map((b) => b.replaces).filter((x): x is string => !!x));

  if (subrace) {
    blocks.push(h(4, "亚种：" + entryTitle(subrace)));
    if (selectedBenefits.length === 0) {
      blocks.push(p("（未启用亚种增益）"));
    } else {
      for (const benefit of selectedBenefits) {
        blocks.push(label(benefit.title + (benefit.replaces ? "（替代 " + benefit.replaces + "）" : ""), wikiToText(benefit.body, subrace.fields)));
      }    }
  }

  const traits = raceTraits(race).filter((trait) => !replaced.has(trait.name));
  if (traits.length) {
    blocks.push(h(4, "种族特性"));
    for (const trait of traits) {
      const name = trait.name + (trait.replaces ? "（可替代 " + trait.replaces + "）" : "");
      blocks.push(label(name, wikiToText(trait.body, race.fields)));
    }
  }

  const choices: string[] = [];
  for (const [key, value] of Object.entries(char.raceChoices ?? {})) {
    if (value) choices.push(key + "：" + value);
  }
  if (char.raceElementalSoul) choices.push("元素显能：" + char.raceElementalSoul);
  if (choices.length) blocks.push(h(4, "种族选择"), { t: "ul", items: choices });

  const lore = raceBodyHtml(race.sourceText);
  if (lore) {
    blocks.push(h(4, "种族背景"));
    for (const section of splitRaceLore(lore)) {
      if (section.title && section.title !== "种族背景") blocks.push(h(5, section.title));
      const body = wikiToText(section.body, race.fields);
      if (body) blocks.push(p(body));
    }
  }
  if (sub && sub.loreSections.length) {
    blocks.push(h(4, "亚种背景"));
    for (const section of sub.loreSections) {
      if (section.title && section.title !== "种族背景") blocks.push(h(5, section.title));
      const body = wikiToText(section.body, subrace?.fields);
      if (body) blocks.push(p(body));
    }
  }

  return blocks;
}

function classBlocks(char: Character, data: TextExportData): Block[] {
  const blocks: Block[] = [];
  const classes = [data.classEntry, data.classEntry2].filter((e): e is Entry => !!e);
  if (classes.length === 0) return [];

  blocks.push(h(2, "职业"));
  for (const entry of classes) {
    blocks.push(h(3, entryTitle(entry)));

    const trait = classTraitHtml(entry.sourceText);
    if (trait) {
      blocks.push(h(4, "职业数据"));
      for (const rawLine of wikiToText(trait, entry.fields).split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        const m = line.match(/^([^：:]{1,12})[：:]\s*(.+)$/);
        if (m) blocks.push(label(m[1].trim(), m[2].trim()));
        else blocks.push(p(line));
      }
    }

    const featuresHtml = classFeaturesHtml(entry.sourceText);
    const featureSections = featuresHtml ? parseFeatureSections(featuresHtml).sections : [];
    if (featureSections.length) {
      blocks.push(h(4, "职业特性"));
      for (const section of featureSections) {
        const levelMatch = section.title.match(/^(\d+)级/);
        const level = levelMatch ? parseInt(levelMatch[1], 10) : undefined;
        const locked = level !== undefined && level > char.level;
        blocks.push(h(5, section.title + (locked ? "（" + level + " 级解锁）" : "")));
        if (section.body) blocks.push(...wikiToBlocks(section.body, entry.fields));
        const choice = char.classFeatureChoices?.[entry.id + "::" + section.title];
        const text = choiceText(choice);
        if (text) blocks.push(label("选择", text));
      }
    }

    const lore = splitClassLore(entry.sourceText);
    if (lore.length) {
      blocks.push(h(4, "职业背景"));
      for (const section of lore) {
        if (section.title && section.title !== "职业背景") blocks.push(h(5, section.title));
        const body = wikiToText(section.body, entry.fields);
        if (body) blocks.push(p(body));
      }
    }
  }

  if (char.hybrid && Object.keys(char.hybridDefenseChoices ?? {}).length > 0) {
    const rows = Object.entries(char.hybridDefenseChoices ?? {}).map(([id, key]) => {
      const entry = [data.classEntry, data.classEntry2].find((e) => e?.id === id);
      return [entry ? entry.name : id, key === "fort" ? "强韧" : key === "ref" ? "反射" : "意志"];
    });
    blocks.push(h(4, "混职防御加值"), { t: "table", head: ["混职职业", "加值"], rows });
  }

  return blocks;
}

/** 把「!! 特性标题」之前、不属于特性的叙述正文取出来（典范 / 天命 / 主题的背景）。 */
function loreBeforeFeatures(entry: Entry): string {
  const index = entry.sourceText.search(/^!!\s/m);
  const head = index >= 0 ? entry.sourceText.slice(0, index) : entry.sourceText;
  return wikiToText(head, entry.fields);
}

function featureListBlocks(char: Character, entry: Entry, heading: string): Block[] {
  const parsed = parseFeatureSections(entry.sourceText);
  if (parsed.sections.length === 0) return [];
  const blocks: Block[] = [h(4, heading)];
  for (const section of parsed.sections) {
    const levelMatch = section.title.match(/^(\d+)级/);
    const level = levelMatch ? parseInt(levelMatch[1], 10) : undefined;
    const locked = level !== undefined && level > char.level;
    blocks.push(h(5, section.title + (locked ? "（" + level + " 级解锁）" : "")));
    if (section.body) blocks.push(p(wikiToText(section.body, entry.fields)));
    const choice = char.classFeatureChoices?.[entry.id + "::" + section.title];
    const text = choiceText(choice);
    if (text) blocks.push(label("选择", text));
  }
  return blocks;
}

function pathBlocks(char: Character, entry: Entry | undefined, title: string): Block[] {
  if (!entry) return [];
  const blocks: Block[] = [h(2, title), h(3, entryTitle(entry))];
  if (entry.source) blocks.push(p("来源 " + entry.source));
  blocks.push(...featureListBlocks(char, entry, "特性"));
  const lore = loreBeforeFeatures(entry);
  if (lore) blocks.push(h(4, "背景"), p(lore));
  return blocks;
}

function themeBlocks(char: Character, data: TextExportData): Block[] {
  const entry = data.theme;
  if (!entry) return [];
  const blocks: Block[] = [h(2, "主题"), h(3, entryTitle(entry))];
  if (entry.source) blocks.push(p("来源 " + entry.source));
  const lore = loreBeforeFeatures(entry);
  if (lore) blocks.push(p(lore));
  blocks.push(...featureListBlocks(char, entry, "主题特性"));
  return blocks;
}

const FIXED_SLOTS: { name: string; index: number }[] = [
  { name: "主手", index: 0 },
  { name: "副手", index: 1 },
  { name: "护甲", index: 5 },
  { name: "臂部", index: 7 },
  { name: "头部", index: 3 },
  { name: "颈部", index: 4 },
  { name: "腰部", index: 6 },
  { name: "佩戴", index: 2 },
  { name: "手部", index: 8 },
  { name: "足部", index: 11 },
  { name: "戒指 1", index: 9 },
  { name: "戒指 2", index: 10 },
];

function equipmentBlocks(char: Character, data: TextExportData): Block[] {
  const blocks: Block[] = [];
  const usedItems: Entry[] = [];
  const usedBaseIds = new Set<string>();

  const fixedRows: string[][] = [];
  for (const slot of FIXED_SLOTS) {
    const magicId = char.equipmentSlots[slot.index];
    const baseId = char.baseItems[slot.index];
    if (!magicId && !baseId) continue;
    const magic = magicId ? data.itemMap.get(magicId) : undefined;
    if (magic) usedItems.push(magic);
    if (baseId) usedBaseIds.add(baseId);
    const free = magicId && isItemFree(char, magicId) ? "（免费获得）" : "";
    fixedRows.push([
      slot.name,
      magic ? magic.name + free : "—",
      baseId ? baseItemText(baseId) : "",
      magic ? enhanceText(magic, slot.index, char.equipmentEnhance) : "",
    ]);
  }
  if (fixedRows.length) {
    blocks.push(h(3, "穿戴部位"), { t: "table", head: ["部位", "魔法物品", "基础件", "增强"], rows: fixedRows });
  }

  const extraGroups: { kind: "wondrous" | "other" | "consumable" | "companion"; label: string; slots: (string | undefined)[] }[] = [
    { kind: "wondrous", label: "奇物", slots: char.wondrousSlots },
    { kind: "other", label: "其他", slots: char.otherSlots },
    { kind: "consumable", label: "消耗品", slots: char.consumableSlots },
    { kind: "companion", label: "伙伴装备", slots: char.companionSlots },
  ];
  for (const group of extraGroups) {
    const rows: string[][] = [];
    group.slots.forEach((id, index) => {
      if (!id) return;
      const entry = data.itemMap.get(id);
      if (entry) usedItems.push(entry);
      const qty = group.kind === "consumable" ? Math.max(1, char.consumableQty?.[index] ?? 1) : 1;
      rows.push([
        String(index + 1),
        (entry ? entry.name : id) + (isItemFree(char, id) ? "（免费获得）" : ""),
        entry ? enhanceText(entry, index, char.extraSlotEnhance, group.kind + ":" + index) : "",
        qty > 1 ? "×" + qty : "",
      ]);
    });
    if (rows.length) blocks.push(h(3, group.label), { t: "table", head: ["序号", "物品", "增强", "数量"], rows });
  }

  // 冒险装备
  const adventureRows = char.adventureItems
    .filter((item) => item.name.trim())
    .map((item) => {
      const gp = typeof item.costCp === "number" ? item.costCp / 100 : item.cost;
      return [
        item.name,
        gp > 0 ? fmtGp(gp) : "",
        typeof item.weightLb === "number" && item.weightLb > 0 ? item.weightLb + " 磅" : "",
        item.free ? "免费获得" : "",
      ];
    });
  if (adventureRows.length) {
    blocks.push(h(3, "冒险装备"), { t: "table", head: ["名称", "价格", "重量", "备注"], rows: adventureRows });
  }

  // 魔宠与坐骑：直接渲染生物数据卡
  const beasts = (char.companionBeastSlots ?? [])
    .filter((id): id is string => !!id)
    .map((id) => data.creatureMap.get(id))
    .filter((e): e is Entry => !!e);
  if (beasts.length) {
    blocks.push(h(3, "魔宠与坐骑"));
    for (const beast of beasts) blocks.push(...creatureBlocks(beast));
  }

  // 基础件明细
  const baseLines: string[] = [];
  for (const id of usedBaseIds) {
    const found = findBaseItem(id);
    if (!found) continue;
    const summary = baseItemText(id);
    const traits = found.weapon ? traitsText(found.weapon.traits) : "";
    baseLines.push(summary + (traits ? "\n" + traits : ""));
  }
  if (baseLines.length) blocks.push(h(3, "基础物品"), { t: "ul", items: baseLines });

  // 魔法物品详情（同一件物品只展开一次）
  const seen = new Set<string>();
  const details: Block[] = [];
  for (const entry of usedItems) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    details.push(h(4, entryTitle(entry)));
    const meta = itemMeta(entry);
    if (meta) details.push(p(meta));
    if (entry.flavorText) details.push({ t: "quote", text: htmlToText(expandFields(entry.flavorText, entry.fields)) });
    details.push(...entryBodyBlocks(entry));
  }
  if (details.length) blocks.push(h(3, "魔法物品详情"), ...details);

  // 什么都没装备的空白卡不占一个空标题
  return blocks.length ? [h(2, "装备"), ...blocks] : [];
}

/** 生物数据卡（魔宠 / 坐骑 / 伙伴）。 */
function creatureBlocks(entry: Entry): Block[] {
  const block: CreatureBlock | null = parseCreatureBlock(entry.sourceText);
  const blocks: Block[] = [h(4, entryTitle(entry))];
  if (!block) {
    const text = wikiToText(entry.sourceText, entry.fields);
    if (text) blocks.push(p(text));
    return blocks;
  }
  const head = [block.role, block.subtitleLabel].filter(Boolean).join(" · ");
  if (head) blocks.push(p(head));
  if (block.rows.length) {
    const lines = block.rows
      .map((row) => {
        const left = [row.leftLabel, row.leftValue].filter(Boolean).join(" ");
        const right = [row.rightLabel, row.rightValue].filter(Boolean).join(" ");
        return [left, right].filter(Boolean).join(" · ");
      })
      .filter(Boolean);
    if (lines.length) blocks.push({ t: "ul", items: lines });
  }
  for (const action of block.actions) {
    const meta = [action.action, action.freq, action.qualifier].filter(Boolean).join(" · ");
    const description = htmlToText(action.description);
    if (action.name) {
      blocks.push(label(action.name + (meta ? "（" + meta + "）" : ""), description));
    } else {
      if (meta) blocks.push(p(meta));
      if (description) blocks.push(p(description));
    }
  }
  return blocks;
}

function ritualBlocks(char: Character, data: TextExportData): Block[] {
  const entries: { entry?: Entry; id: string; granted: boolean; source?: string }[] = [
    ...(char.ritualSlots ?? []).filter((id): id is string => !!id).map((id) => ({ id, granted: false })),
    ...(char.classGrantedRitualIds ?? []).map((id) => ({
      id,
      granted: true,
      source: char.classGrantedRitualSources?.[id],
    })),
  ]
    .map((item) => ({ ...item, entry: data.ritualMap.get(item.id) }))
    .filter((item) => !!item.id);

  if (entries.length === 0) return [];
  const blocks: Block[] = [h(2, "仪式")];
  for (const item of entries) {
    if (!item.entry) {
      blocks.push(p("（未找到仪式条目：" + item.id + "）"));
      continue;
    }
    const entry = item.entry;
    blocks.push(h(3, entryTitle(entry)));
    const flags = [
      item.granted ? "职业赠送" + (item.source ? "（" + item.source + "）" : "") : "",
      isRitualFree(char, item.id) ? "免费获得" : "",
    ].filter(Boolean);
    if (flags.length) blocks.push(p(flags.join(" · ")));

    const parts = ritualParts(entry);
    if (parts.data.length) blocks.push({ t: "table", head: ["项目", "内容"], rows: parts.data.map((row) => [row.label, row.value]) });
    if (parts.flavor) blocks.push({ t: "quote", text: parts.flavor });
    const bodyBlocks = parts.bodyIsWiki
      ? wikiToBlocks(parts.body, entry.fields)
      : htmlToBlocks(expandFields(parts.body, entry.fields));
    blocks.push(...bodyBlocks);
  }
  return blocks;
}

function moneyBlocks(char: Character, data: TextExportData): Block[] {
  const autoCosts = autoSpendItems(char, data.itemMap, data.ritualMap);
  const autoTotal = autoCosts.reduce((sum, item) => sum + item.cost, 0);
  const standardIncome = char.standardShopping ? standardWealthGp(char.standardShopping.level) : 0;
  const manualSpent = char.money.spent + (char.money.spentEntries ?? []).reduce((sum, item) => sum + (item.amount || 0), 0);
  const balance = char.money.earned + standardIncome - manualSpent - autoTotal;

  const rows: [string, string][] = [
    ["收入", fmtGp(char.money.earned + standardIncome)],
    ["手动花销", fmtGp(manualSpent)],
    ["自动花销", fmtGp(autoTotal)],
    ["余额", fmtGp(balance)],
  ];
  if (char.standardShopping) {
    const level = char.standardShopping.level;
    rows.push(["标准起始装备总值", level + " 级 · " + fmtGp(standardWealthGp(level))]);
  }

  const blocks: Block[] = [h(2, "金钱"), { t: "table", head: ["项目", "金额"], rows, align: ["left", "right"] }];

  if (char.money.spentEntries?.length) {
    blocks.push(h(3, "花销明细"));
    blocks.push({
      t: "table",
      head: ["备注", "金额"],
      rows: char.money.spentEntries.map((item) => [item.label || "—", fmtGp(item.amount || 0)]),
      align: ["left", "right"],
    });
  }
  if (autoCosts.length) {
    blocks.push(h(3, "自动花销明细"));
    blocks.push({
      t: "table",
      head: ["项目", "金额"],
      rows: autoCosts.map((item) => [item.label, fmtGp(item.cost)]),
      align: ["left", "right"],
    });
  }
  return blocks;
}

function noteBlocks(char: Character): Block[] {
  const notes = (char.glanceNotes ?? []).filter((note) => note.trim());
  if (notes.length === 0) return [];
  return [h(2, "备注"), { t: "ul", items: notes }];
}

/** 组装箱：按人物页板块顺序输出（与设置页的默认板块顺序一致）。 */
export function buildCharacterDocument(char: Character, data: TextExportData): Block[] {
  const title = (char.name || "未命名角色").trim();
  const summaryParts = [
    "等级 " + char.level,
    data.race ? cleanDisplayName(data.race.name) : "",
    data.classEntry ? cleanDisplayName(data.classEntry.name) : "",
    data.paragon ? "典范 " + cleanDisplayName(data.paragon.name) : "",
    data.epic ? "天命 " + cleanDisplayName(data.epic.name) : "",
  ].filter(Boolean);

  return [
    h(1, title),
    { t: "quote", text: summaryParts.join(" · ") },
    p("导出时间：" + new Date().toLocaleString("zh-CN", { hour12: false })),
    ...identityBlocks(char, data),
    ...statsBlocks(char, data),
    ...skillBlocks(data),
    ...combatBlocks(char, data),
    ...powerBlocks(char, data),
    ...featBlocks(char, data),
    ...raceBlocks(char, data),
    ...classBlocks(char, data),
    ...pathBlocks(char, data.paragon, "典范之道"),
    ...pathBlocks(char, data.epic, "传奇天命"),
    ...themeBlocks(char, data),
    ...equipmentBlocks(char, data),
    ...moneyBlocks(char, data),
    ...ritualBlocks(char, data),
    ...noteBlocks(char),
  ];
}

// ====================================================================
// —— 对外入口 ——
// ====================================================================

/** 导出文件名：`角色名-角色卡.md` / `.txt`。 */
export function characterTextFileName(char: Character, format: TextExportFormat): string {
  const base = (char.name || "角色").replace(/[\\/:*?"<>|]/g, "_").trim() || "角色";
  return base + "-角色卡." + (format === "markdown" ? "md" : "txt");
}

/** 把组装好的文档块渲染为最终文本（Markdown / TXT）。 */
export function renderTextExportDocument(blocks: TextExportBlock[], format: TextExportFormat): string {
  return format === "markdown" ? renderMarkdown(blocks) : renderText(blocks);
}

/**
 * 生成文字导出内容。
 * 数据加载失败（离线且无缓存）时抛出，由调用方给出可读的错误提示。
 */
export async function buildCharacterTextExport(char: Character, format: TextExportFormat): Promise<string> {
  const data = await loadTextExportData(char);
  return renderTextExportDocument(buildCharacterDocument(char, data), format);
}

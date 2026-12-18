// 前提条件判定（典范之道 / 传奇天命共用）。
//
// 目标：把「前提里写了什么」翻译成三档结论 —— 满足 / 明确不满足 / 无法自动核对。
// 选择器只隐藏「明确不满足」的条目；专长、受训、擅长、信仰、阵营这类无法核对的前提
// 一律保留并标注「需确认」，交给玩家读原文判断。
//
// 规则要点（与万律 FAQ 一致）：
//   · 兼职专长（英雄阶、名字形如「X <兼职Y>」）让角色在 Y 职业的典范/传奇前提上算作该职业成员；
//   · 兼职**不给职位**：前提写「防御者职位」时只看主职业与混职第二职业的职位；
//   · 混职算两个职业，两个职业名都参与匹配。

import type { Entry } from "../data/types";
import { classFeaturesHtml, parseFeatureSections, parseClassFeatureOptions } from "../lib/wikirender";
import { baseClassName, cleanDisplayName, zhName } from "./character";

const ROLE_WORDS = ["防御者", "打击者", "控制者", "领导者", "游击者"];
const SOURCE_WORDS = ["神术", "奥术", "武术", "原力", "灵能", "影能", "暗影", "元素"];
// 这些字样出现时说明前提里还有无法用名字/职位判断的内容（专长、受训、擅长、信仰、阵营……）
const CONFIRM_MARKERS = [
  "专长", "受训", "擅长", "信仰", "神祇", "阵营", "威能", "职业特性", "主题",
  "法痕", "血统", "传承", "龙纹", "契约", "兼职", "必须拥有", "超过一个的职业",
];
// 判定词边界：汉字以外的字符、常见标点与并列连词都算边界。
// 这样「神导士或牧师」里的「或」不会挡住匹配，「半精灵」里的「精灵」也不会被误判成独立词。
const BOUNDARY = /[\s，,、；;。：:（）()「」『』《》·\/或和与及]/;

function isBoundary(ch: string): boolean {
  if (ch === "") return true;
  return !/[\u4e00-\u9fff]/.test(ch) || BOUNDARY.test(ch);
}

/** 独立词匹配（避免「半精灵」误匹配「精灵」、「邪术师」误匹配「术士」）。 */
export function containsWord(text: string, word: string): boolean {
  if (!word) return false;
  let idx = text.indexOf(word);
  while (idx >= 0) {
    const before = idx > 0 ? text[idx - 1] : "";
    const after = idx + word.length < text.length ? text[idx + word.length] : "";
    if (isBoundary(before) && isBoundary(after)) return true;
    idx = text.indexOf(word, idx + 1);
  }
  return false;
}

function splitList(s: string): string[] {
  return s
    .split(/[，,、；;]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

/** 一个条目在前提里可能出现的全部写法（原名、点号变体、纯中文名、去变体基础名）。 */
function entryNames(e: Entry): string[] {
  const name = e.name ?? "";
  return uniq([name, cleanDisplayName(name), zhName(name), baseClassName(name)].filter((n) => n.length >= 2));
}

export interface PrereqCtx {
  featureNames?: Set<string>;
  featureOptions?: Set<string>;
  level: number;
  /** 角色当前算作成员的名字（种族 + 主职业 + 混职 + 兼职职业） */
  myNames: string[];
  /** 名字 → 来源标签（种族 / 主职业 / 混职 / 兼职X） */
  nameLabels: Record<string, string[]>;
  /** 角色职位（只来自主职业与混职第二职业，兼职不参与） */
  myRoles: string[];
  /** 角色威能来源（职业的 powerSource，含兼职职业） */
  mySources: string[];
  /** 数据里出现的全部种族名 / 职业名，用于识别前提在说什么 */
  raceNames: string[];
  classNames: string[];
}

export interface PrereqBuildInput {
  classFeatureChoices?: Record<string, string | string[]>;
  level: number;
  raceId?: string;
  subraceId?: string;
  classIds: (string | undefined)[];
  featIds: (string | undefined)[];
  races: Entry[];
  classes: Entry[];
  feats: Entry[];
}

/** 由当前角色与数据表构造判定上下文。UI 与 AI 共用这一份。 */
export function buildPrereqCtx(input: PrereqBuildInput): PrereqCtx {
  const raceNames = uniq(input.races.flatMap(entryNames));
  const classNames = uniq(input.classes.flatMap(entryNames));
  const myNames = new Set<string>();
  const nameLabels: Record<string, string[]> = {};
  const myRoles = new Set<string>();
  const mySources = new Set<string>();

  const add = (name: string, label: string) => {
    if (!name) return;
    myNames.add(name);
    const arr = (nameLabels[name] ??= []);
    if (!arr.includes(label)) arr.push(label);
  };

  const race = input.races.find((r) => r.id === input.raceId);
  if (race) for (const n of entryNames(race)) add(n, "种族");
  // 亚种（人物卡存的是基础种族 + subraceId）：亚种名也算作角色身份，前提写亚种名时不会误判
  const subrace = input.subraceId ? input.races.find((r) => r.id === input.subraceId) : undefined;
  if (subrace) for (const n of entryNames(subrace)) add(n, "种族·亚种");

  const classEntries = input.classIds
    .map((id) => (id ? input.classes.find((c) => c.id === id) : undefined))
    .filter((c): c is Entry => !!c);
  const featureNames = new Set<string>();
  const featureOptions = new Set<string>();
  classEntries.forEach((c, i) => {
    const body = classFeaturesHtml(c.sourceText ?? "");
    if (body && input.classFeatureChoices) {
      for (const s of parseFeatureSections(body).sections) {
        featureNames.add(zhName(s.title));
        const selected = input.classFeatureChoices[c.id + "::" + s.title];
        const choices = Array.isArray(selected) ? selected : [selected];
        const parsed = parseClassFeatureOptions(s.body);
        if (parsed.selectable) for (const option of parsed.options) {
          featureOptions.add(zhName(option.label));
          if (choices.includes(option.label)) featureNames.add(zhName(option.label));
        }
      }
    }
    const label = i === 0 ? "主职业" : "混职";
    for (const n of entryNames(c)) add(n, label);
    for (const r of splitList(c.role ?? c.fields?.role ?? "")) myRoles.add(r);
    for (const s of splitList(c.powerSource ?? "")) if (s) mySources.add(s);
  });

  // 兼职专长：只认英雄阶、且后缀确实是某个职业（排除 <兼职捕网>、<兼职每日> 这类非职业条目）
  const featById = new Map(input.feats.map((f) => [f.id, f]));
  for (const id of input.featIds) {
    if (!id) continue;
    const f = featById.get(id);
    if (!f) continue;
    const heroic = f.tier === "heroic" || f.tierZh === "英雄";
    if (!heroic) continue;
    const m = (f.name ?? "").match(/<兼职([^<>]*)>/);
    if (!m) continue;
    // 「潜能觉醒 <兼职炽念使，战魂或心灵术士>」这类多选一兼职：把每个候选职业都算进来
    const parts = m[1].split(/[，,或/]/).map((s) => s.trim()).filter(Boolean);
    const matched = input.classes.filter(
      (c) => parts.includes(zhName(c.name)) || parts.includes(baseClassName(c.name)) || parts.some((p) => entryNames(c).includes(p)),
    );
    if (matched.length === 0) continue; // 不是职业，忽略
    const validParts = parts.filter((p) => matched.some((c) => zhName(c.name) === p || baseClassName(c.name) === p || entryNames(c).includes(p)));
    const label = "兼职" + validParts.join("/");
    // 只把兼职写明的那几个职业名算进来：兼职「战士」不该满足「战士（骑士）」之类的变体前提
    for (const p of validParts) {
      for (const n of uniq([p, cleanDisplayName(p), zhName(p), baseClassName(p)])) add(n, label);
    }
    // 兼职算作该职业成员（威能来源也随之计入），但不提供职位
    for (const c of matched) for (const s of splitList(c.powerSource ?? "")) if (s) mySources.add(s);
  }

  return {
    level: input.level,
    featureNames, featureOptions,
    myNames: [...myNames],
    nameLabels,
    myRoles: [...myRoles],
    mySources: [...mySources],
    raceNames,
    classNames,
  };
}

/** 在文本里出现的名字；若一个名字被另一个更长的命中名字包含，只保留更长的那个。 */
function foundNames(names: string[], text: string): string[] {
  const hit = uniq(names.filter((n) => n.length >= 2 && containsWord(text, n)));
  return hit.filter((n) => !hit.some((m) => m !== n && m.includes(n)));
}

/** 去掉 wiki 链接（链接里的兼职专长名等不应参与职业/种族匹配）。 */
function stripLinks(text: string): string {
  return text.replace(/\[\[[^\]]*\]\]/g, " ");
}

export type PrereqVerdict = "ok" | "blocked" | "confirm";

/** 判定一条前提对当前角色是否成立。 */
export function checkPrereq(pre: string, ctx: PrereqCtx): PrereqVerdict {
  const raw = (pre ?? "").trim();
  if (!raw) return "ok";
  let text = stripLinks(raw);
  if (!/或|任选|任一/.test(text)) {
    for (const m of text.matchAll(/「([^」]+)」职业特性/g)) {
      if (ctx.featureNames?.has(m[1])) text = text.replace(m[0], "");
      else if (ctx.featureOptions?.has(m[1])) return "blocked";
    }
  }

  // 等级前提：如「21级」
  const lvM = text.match(/(\d+)级/);
  if (lvM && ctx.level < parseInt(lvM[1], 10)) return "blocked";

  // 职位前提：只看主职业/混职第二职业的职位，兼职不算
  if (text.includes("职位")) {
    const wanted = ROLE_WORDS.filter((r) => text.includes(r));
    if (wanted.length && ctx.myRoles.length && !wanted.some((r) => ctx.myRoles.includes(r))) return "blocked";
  }

  // 「任意X职业」：按威能来源核对
  const sourceRe = /任意([^，,。；;]+?)职业/g;
  let sm: RegExpExecArray | null;
  while ((sm = sourceRe.exec(text)) !== null) {
    const wanted = splitList(sm[1].replace(/或/g, "，")).filter((s) => SOURCE_WORDS.includes(s));
    if (wanted.length && ctx.mySources.length && !wanted.some((s) => ctx.mySources.includes(s))) return "blocked";
  }

  // 种族 / 职业名
  const allNames = [...ctx.raceNames, ...ctx.classNames];
  const excluded = text.match(/除([^，,。；;]+?)之外/);
  if (excluded) {
    const ex = foundNames(allNames, excluded[1]);
    if (ex.some((n) => ctx.myNames.includes(n))) return "blocked";
  } else {
    // 单独列出的种族、职业是并列要求。带“或”的复杂选择仍沿用宽松规则。
    if (!/或|任选|任一|[、/]/.test(text)) {
      const parts = text.split(/[,，]/).map(s => s.trim());
      const race = parts.filter(s => ctx.raceNames.includes(s));
      const cls = parts.filter(s => ctx.classNames.includes(s));
      if (race.length === 1 && cls.length === 1 &&
          (!ctx.myNames.includes(race[0]) || !ctx.myNames.includes(cls[0]))) return "blocked";
    }
    const found = foundNames(allNames, text);
    if (found.length && !found.some((n) => ctx.myNames.includes(n))) return "blocked";
  }

  // 仍含无法自动核对的前提 → 保留，但标注需确认
  if (CONFIRM_MARKERS.some((k) => text.includes(k))) return "confirm";
  return "ok";
}

/** 当前角色满足这条前提所依赖的来源标签（主职业 / 混职 / 兼职X / 种族）。 */
export function matchedSupport(pre: string, ctx: PrereqCtx): string[] {
  const text = stripLinks(pre ?? "");
  const found = foundNames([...ctx.raceNames, ...ctx.classNames], text).filter((n) => ctx.myNames.includes(n));
  const out: string[] = [];
  for (const n of found) for (const label of ctx.nameLabels[n] ?? []) if (!out.includes(label)) out.push(label);
  return out;
}

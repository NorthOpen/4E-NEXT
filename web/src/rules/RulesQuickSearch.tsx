import { loadManual, manualBody, type Book } from "./Manual";
import { createPortal } from "react-dom";
import { useIsMobile } from "../lib/media";
import { useRef, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { BookSearch } from "../components/BookControls";
import { AssistChip, FilledButton, FilledTonalButton, IconButton, List, ListItem, TextButton } from "../components/md";
import SheetDialog from "../components/SheetDialog";
import { platform } from "@platform";
import { safeSetItem } from "../lib/storage";
import type { RuleEntry, RulesPayload } from "./types";
import { buildDocs, highlightHtml, searchRules, suggestEntries, termsOf, type RuleDoc } from "./rulesSearch";
import { renderRule, type RuleContext } from "./rulesWiki";
import { safeHtml } from "../lib/sanitize";

const DATA_URL = import.meta.env.BASE_URL + "data/rules.json";

/** 桌面阅读页的目录栏开合偏好：记住用户上次的选择（localStorage，缺省展开）。 */
const TOC_PREF_KEY = "4enext-reader-toc";

/** 常用入口：给出新手也点得动的第一批关键词 */
const HOT_TERMS = ["冲锋", "借机攻击", "濒死与死亡", "豁免检定", "战斗优势", "困难地形", "威能格式", "行动点"];

const KIND_LABEL: Record<string, string> = {
  rule: "规则",
  sidebar: "边栏",
  power: "威能样例",
  item: "物品样例",
  feat: "专长样例",
  disease: "疾病",
  glossary: "术语",
  faq: "问答",
};

let cache: Promise<RulesPayload> | null = null;

function loadRules(): Promise<RulesPayload> {
  if (!cache) {
    cache = fetch(DATA_URL, { cache: "no-cache" }).then((res) => {
      if (!res.ok) throw new Error("万律书数据加载失败（" + res.status + "）");
      return res.json() as Promise<RulesPayload>;
    });
    cache.catch(() => {
      cache = null;
    });
  }
  return cache;
}

/** 词条标题本身已含英文名（如「火球术 Fireball」）时不再重复展示 */
function showEn(e: RuleEntry): boolean {
  return Boolean(e.titleEn && !e.title.toLowerCase().includes(e.titleEn.toLowerCase()));
}

function normalizeKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, "");
}

interface Prepared {
  ctx: RuleContext;
  docs: RuleDoc[];
  byId: Map<string, RuleEntry>;
}

function prepare(payload: RulesPayload): Prepared {
  const byId = new Map<string, RuleEntry>();
  const alias = new Map<string, string>();
  for (const e of payload.entries) {
    byId.set(e.id, e);
    alias.set(normalizeKey(e.id), e.id);
    alias.set(normalizeKey(e.title), e.id);
  }
  const resolve = (target: string): string | undefined => {
    const key = normalizeKey(target.replace(/\|.*$/, ""));
    return alias.get(key) ?? alias.get(key.split(/[（(]/)[0]) ?? byId.get(target.trim())?.id;
  };
  return { ctx: { byId, resolve }, docs: buildDocs(payload.entries), byId };
}

export default function RulesQuickSearch({ sharedQuery, book = "万律书" }: { sharedQuery?: string; book?: Book }) {
  const [payload, setPayload] = useState<RulesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localQuery, setQuery] = useState("");
  const query = sharedQuery ?? localQuery;
  const [openChapter, setOpenChapter] = useState<string | null>(null);
  const [stack, setStack] = useState<RuleEntry[]>([]);

  useEffect(() => {
    let alive = true;
    (book === "万律书" ? loadRules() : loadManual(book))
      .then((p) => {
        if (alive) setPayload(p);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [book]);

  const prepared = useMemo(() => (payload ? prepare(payload) : null), [payload]);
  const docs = prepared?.docs ?? [];
  const terms = useMemo(() => termsOf(query), [query]);
  const outcome = useMemo(() => (query.trim() && docs.length ? searchRules(docs, query) : null), [docs, query]);
  const suggestions = useMemo(
    () => (outcome && outcome.hits.length === 0 ? suggestEntries(docs, query) : []),
    [docs, outcome, query],
  );

  const reader = sharedQuery === undefined;
  const mobile = useIsMobile();
  const [drawer, setDrawer] = useState(false);
  // 桌面端目录栏可收起：窄屏桌面（1024 一档）上目录占掉近三分之一宽度，正文被压成 600px；
  // 收起来后正文独占整行。偏好存本地，下次进还是上次的样子。
  const [tocOpen, setTocOpen] = useState(() => {
    try { return platform.storage.getItem(TOC_PREF_KEY) !== "0"; } catch { return true; }
  });
  function toggleToc() {
    const next = !tocOpen;
    setTocOpen(next);
    safeSetItem(TOC_PREF_KEY, next ? "1" : "0");
  }
  const page = useRef<HTMLElement>(null);
  const chapters = useMemo(() => {
    if (!payload || !reader) return [];
    return payload.chapters.map(chapter => {
      if (chapter.sections.length) return chapter;
      const groups = new Map<string, string[]>();
      for (const entry of payload.entries) {
        if (entry.chapter !== chapter.title) continue;
        const key = entry.termCategory || entry.section || "其他";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(entry.id);
      }
      return { ...chapter, sections: Array.from(groups, ([title, entries]) => ({title, entries})) };
    });
  }, [reader, payload]);
  const order = useMemo(() => chapters.flatMap(c => c.sections.flatMap(s => s.entries))
    .map(id => prepared?.byId.get(id)).filter((e): e is RuleEntry => !!e), [chapters, prepared]);
  const current = stack[stack.length - 1] ?? order[0];
  const position = order.findIndex(e => e.id === current?.id);
  useEffect(() => {
    if (!reader || !current) return;
    setOpenChapter(current.chapter ?? null);
    if (page.current) {
      page.current.scrollTop = 0;
      if (page.current.getBoundingClientRect().top < 0) page.current.scrollIntoView();
    }
  }, [reader, current]);
  useEffect(() => {
    if (!mobile) setDrawer(false);
  }, [mobile]);
  const detailHtml = useMemo(() => {
    if (!current || !prepared) return "";
    return book === "万律书" ? renderRule(current, prepared.ctx) : "";
  }, [current, prepared, book]);
  const body = useMemo(() => current && book !== "万律书" ? manualBody(current.text) : null, [current, book]);

  // 本页小标题（h2–h6）：收进目录栏的「本页」分组，不再在正文标题下横铺一行——
  // 那一行长的能折成两三排、把正文整体顶下去，而左侧目录本来就该管导航。
  const [subheads, setSubheads] = useState<{ label: string; level: number }[]>([]);
  // 「本页」分组默认展开，但条目一多（> 8 条）就默认收起，免得把章节树挤没。
  const [onpageOpen, setOnpageOpen] = useState(true);
  useEffect(() => { setOnpageOpen(subheads.length <= 8); }, [subheads]);
  useEffect(() => {
    if (!reader || mobile) return;
    const nodes = page.current?.querySelectorAll(".rules-body :is(h2,h3,h4,h5,h6)") ?? [];
    setSubheads(Array.from(nodes, node => ({ label: node.textContent ?? "", level: Number(node.tagName.slice(1)) })));
  }, [reader, mobile, detailHtml, body]);

  /** 跳到正文里的第 i 个小标题（目录栏「本页」分组点击时用）。 */
  function jumpToSubhead(index: number) {
    const node = page.current?.querySelectorAll(".rules-body :is(h2,h3,h4,h5,h6)")[index];
    if (node && page.current) {
      page.current.scrollTop += node.getBoundingClientRect().top - page.current.getBoundingClientRect().top - 16;
    }
  }

  const related = useMemo(() => {
    if (!current || !prepared) return [];
    const ids = new Set<string>();
    for (const link of current.links) {
      const id = prepared.ctx.resolve(link.target);
      if (id && id !== current.id) ids.add(id);
    }
    for (const t of current.transclusions) {
      const id = prepared.ctx.resolve(t);
      if (id && id !== current.id) ids.add(id);
    }
    return [...ids].map((id) => prepared.byId.get(id)).filter((e): e is RuleEntry => Boolean(e)).slice(0, 12);
  }, [current, prepared]);

  function openEntry(e: RuleEntry) {
    if (reader) {
      setDrawer(false);
      if (current?.id === e.id) return;
    }
    setStack(prev => prev[prev.length - 1]?.id === e.id ? prev :
      [...(prev.length || !current ? prev : [current]), e]);
  }

  function onDetailClick(ev: ReactMouseEvent<HTMLDivElement>) {
    const el = (ev.target as HTMLElement).closest("a[data-rule]");
    if (!el || !prepared) return;
    ev.preventDefault();
    const id = el.getAttribute("data-rule");
    const target = id ? prepared.byId.get(id) : undefined;
    if (target) openEntry(target);
  }

  const searching = query.trim().length > 0;
  const hits = outcome?.hits ?? [];

  const detail = current && (
          <div className="rules-detail">
            <div className="rules-detail-meta">
              <span className="rules-result-kind">{KIND_LABEL[current.kind] ?? current.kind}</span>
              {showEn(current) && <span className="rules-detail-en">{current.titleEn}</span>}
              {current.source && <span className="rules-detail-en">出处 {current.source}</span>}
              {current.tags.map((t) => (
                <span key={t} className="rules-detail-tag">{t}</span>
              ))}
            </div>
            {body ? <div className="rules-body">{body}</div> : <div className="rules-body" onClick={onDetailClick} dangerouslySetInnerHTML={safeHtml(detailHtml)} />}
            {related.length > 0 && (
              <div className="rules-related">
                <div className="rules-related-title">相关词条</div>
                <div className="rules-hot">
                  {related.map((r) => (
                    <TextButton key={r.id} onClick={() => openEntry(r)}>{r.title}</TextButton>
                  ))}
                </div>
              </div>
            )}
          </div>
  );
  const directory = (
    <div className="rules-quick">
      {/* 搜索框放进目录栏（桌面在侧栏顶部、手机在抽屉顶部）：
          原来桌面那行「书名 + 搜索框」既和顶栏的当前书签重复、又白占 56px 的正文上方高度。 */}
      {reader && <BookSearch label={"搜索" + book} value={query} change={setQuery}
        submit={() => { if (hits[0]) openEntry(hits[0].entry); }} />}
      {reader && !mobile && !searching && subheads.length > 0 && (
        <nav className="reader-onpage" aria-label="本页目录">
          {/* 有的词条（如「战斗中的动作」）有五六十个小标题：整列铺开会把下面的章节树
              整个挤出目录栏，所以默认只在条目不多（≤8）时展开，长的先收起来。 */}
          <button type="button" className="reader-onpage-head" aria-expanded={onpageOpen}
            title={onpageOpen ? "收起本页小标题" : "展开本页小标题"} onClick={() => setOnpageOpen(v => !v)}>
            <span className="reader-onpage-title">本页</span>
            <span className="reader-onpage-count">{subheads.length}</span>
            <span className="material-symbols-outlined reader-onpage-chev" aria-hidden="true">
              {onpageOpen ? "expand_more" : "chevron_right"}
            </span>
          </button>
          {onpageOpen && subheads.map((s, i) => (
            <button key={i} type="button" className="reader-onpage-item" data-level={s.level}
              onClick={() => jumpToSubhead(i)}>{s.label}</button>
          ))}
        </nav>
      )}
      {error && (
        <p className="rules-note rules-error">
          {error}
          <br />
          请重新打开{book}。
        </p>
      )}
      {!payload && !error && <p className="rules-note">正在载入{book}…</p>}

      {payload && (
        <div className="rules-quick-meta">
          收录 {payload.total} 条 · {payload.chapters.length} 章
          {searching ? " · 命中 " + hits.length + " 条" + (outcome?.loose ? "（未找到全部关键词同时命中的词条，以下为部分命中）" : "") : ""}
        </div>
      )}

      {!searching && payload && (
        <>
          <div className="rules-hot">
            <span className="rules-hot-label">常查</span>
            {(book === "城主手册1" ? ["技能挑战", "陷阱", "经验值", "创建怪物"] : HOT_TERMS).map((t) => (
              <AssistChip key={t} label={t} onClick={() => setQuery(t)} />
            ))}
          </div>
          <div className="rules-chapters">
            {chapters.map((c) => {
              const open = openChapter === c.title;
              return (
                <div key={c.title} className={"rules-chapter" + (open ? " open" : "")}>
                  <ListItem type="button" tabIndex={0} aria-expanded={open} className="chapter-toggle" onClick={() => setOpenChapter(open ? null : c.title)}>
                    <span slot="start" className="material-symbols-outlined">{open ? "expand_more" : "chevron_right"}</span>
                    <span className="rules-chapter-title">{c.title}</span>
                    <span slot="end" className="rules-chapter-count">{c.sections.length} 节</span>
                  </ListItem>
                  {open && (
                    <List className="chapter-pages">
                      {c.sections.map((s) => (
                        <div key={s.title} className="book-section">
                          {s.entries.length > 1 && !s.entries.some(id => prepared?.byId.get(id)?.title.trim() === s.title.trim()) &&
                            <strong>{s.title}</strong>}
                          {s.entries.map(id => {
                            const entry = prepared?.byId.get(id);
                            return entry && <ListItem type="button" key={id} aria-current={current?.id === id ? "page" : undefined}
                              onClick={() => openEntry(entry)}>{entry.title}</ListItem>;
                          })}
                        </div>
                      ))}
                    </List>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {searching && (
        <div className="rules-results">
          {hits.map((h) => (
            <button key={h.entry.id} type="button" className="rules-result" onClick={() => openEntry(h.entry)}>
              <span className="rules-result-head">
                <span className="rules-result-title" dangerouslySetInnerHTML={safeHtml(highlightHtml(h.entry.title, terms))} />
                <span className="rules-result-kind">{KIND_LABEL[h.entry.kind] ?? h.entry.kind}</span>
              </span>
              <span className="rules-result-path">
                {[h.entry.chapter, h.entry.section].filter(Boolean).join(" › ")}
                {showEn(h.entry) ? " · " + h.entry.titleEn : ""}
              </span>
              {h.snippet && (
                <span className="rules-result-snippet" dangerouslySetInnerHTML={safeHtml(highlightHtml(h.snippet, terms))} />
              )}
            </button>
          ))}
          {hits.length === 0 && (
            <div className="rules-empty">
              <p className="rules-note">没有找到「{query}」相关的词条。</p>
              {suggestions.length > 0 && (
                <>
                  <p className="rules-note">你是不是想找：</p>
                  <div className="rules-hot">
                    {suggestions.map((s) => (
                      <AssistChip key={s.id} label={s.title} onClick={() => openEntry(s)} />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );

  if (!reader) return <>
    {directory}
      {current && (
        <SheetDialog
          open
          xwide
          headline={current.title}
          sub={[current.chapter, current.section].filter(Boolean).join(" › ")}
          onClose={() => setStack([])}
          actions={
            stack.length > 1 ? (
              <TextButton onClick={() => setStack((prev) => prev.slice(0, -1))}>返回上一条</TextButton>
            ) : undefined
          }
        >
          {detail}
        </SheetDialog>
      )}
  </>;

  const previous = <FilledTonalButton disabled={position <= 0} onClick={() => openEntry(order[position - 1])}>{!mobile && "← "}上一条</FilledTonalButton>;
  const next = <FilledTonalButton disabled={position < 0 || position + 1 >= order.length} onClick={() => openEntry(order[position + 1])}>下一条{!mobile && " →"}</FilledTonalButton>;
  // 桌面端：目录栏收起后正文独占整行（toc-collapsed）。
  const tocCollapsed = !mobile && !tocOpen;
  return <div className={"rule-reader" + (tocCollapsed ? " toc-collapsed" : "")}>
    {mobile ? <>
      {createPortal(<nav className="reader-controls" aria-label={book + "翻页"}>
        {previous}
        <span>{position >= 0 ? (position + 1) + " / " + order.length : "—"}</span>
        {next}
        <FilledButton className="reader-fab" onClick={() => setDrawer(true)}>
          <span aria-hidden="true" slot="icon" className="material-symbols-outlined">menu_book</span>目录
        </FilledButton>
      </nav>, document.body)}
      {drawer && <SheetDialog open headline={book + "目录"} onClose={() => setDrawer(false)}>
        {directory}
      </SheetDialog>}
    </> : tocOpen && <aside id="reader-toc" aria-label={book + "目录"}>{directory}</aside>}
    <article ref={page}>
      {current ? <>
        {/* 标题行兼做阅读器的工具栏：目录开合 + 上一条 / 下一条。
            原先「上一条 / 下一条」是一条 sticky 在正文头顶的 48px 横条，滚动时一直在；
            现在并进标题行右侧（不另占高度、不吸顶），翻页的整行按钮挪到正文末尾。 */}
        <header className="reader-heading">
          <div className="reader-heading-main">
            <div className="reader-path">
              {[current.chapter, mobile || current.section !== current.title ? current.section : null].filter(Boolean).join(" › ")}
              {stack.length > 1 && <TextButton onClick={() => setStack(prev => prev.slice(0,-1))}>返回上条</TextButton>}
            </div>
            <h2>{current.title}</h2>
          </div>
          {!mobile && (
            <div className="reader-heading-actions">
              <IconButton className="reader-heading-btn" aria-label={tocOpen ? "收起目录" : "展开目录"}
                aria-expanded={tocOpen} aria-controls="reader-toc"
                title={tocOpen ? "收起目录，让正文铺满整行" : "展开目录"} onClick={toggleToc}>
                <span className="material-symbols-outlined">format_list_bulleted</span>
              </IconButton>
              <IconButton className="reader-heading-btn" aria-label="上一条"
                title={position > 0 ? "上一条：" + order[position - 1].title : "上一条"} disabled={position <= 0}
                onClick={() => openEntry(order[position - 1])}>
                <span className="material-symbols-outlined">chevron_left</span>
              </IconButton>
              <IconButton className="reader-heading-btn" aria-label="下一条"
                title={position >= 0 && position + 1 < order.length ? "下一条：" + order[position + 1].title : "下一条"}
                disabled={position < 0 || position + 1 >= order.length}
                onClick={() => openEntry(order[position + 1])}>
                <span className="material-symbols-outlined">chevron_right</span>
              </IconButton>
            </div>
          )}
        </header>
        {detail}
        {!mobile && <nav className="reader-pager" aria-label={book + "翻页"}>{previous}{next}</nav>}
      </> : error || ("正在载入" + book + "…")}
    </article>
  </div>;
}

import { loadManual, manualBody, type Book } from "./Manual";
import { createPortal } from "react-dom";
import { useIsMobile } from "../lib/media";
import { useRef, useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { FilledTextField, TextButton } from "../components/md";
import SheetDialog from "../components/SheetDialog";
import type { RuleEntry, RulesPayload } from "./types";
import { buildDocs, highlightHtml, searchRules, suggestEntries, termsOf, type RuleDoc } from "./rulesSearch";
import { renderRule, type RuleContext } from "./rulesWiki";
import { safeHtml } from "../lib/sanitize";

const DATA_URL = import.meta.env.BASE_URL + "data/rules.json";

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
    cache = fetch(DATA_URL).then((res) => {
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

  const [subheads, setSubheads] = useState<string[]>([]);
  useEffect(() => {
    if (!reader || mobile) return;
    const nodes = page.current?.querySelectorAll(".rules-body :is(h2,h3,h4,h5,h6)") ?? [];
    setSubheads(Array.from(nodes, node => node.textContent ?? ""));
  }, [reader, mobile, detailHtml, body]);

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
                    <button key={r.id} type="button" className="chip" onClick={() => openEntry(r)}>{r.title}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
  );
  const directory = (
    <div className="rules-quick">
      {reader && mobile && <div className="rules-quick-bar">
        <div
          className="rules-quick-field"
          onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
            if (e.key === "Enter" && hits.length > 0) openEntry(hits[0].entry);
            if (e.key === "Escape") setQuery("");
          }}
        >
          <FilledTextField
            value={query}
            label={"搜索" + book}
            placeholder="输入规则关键词"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value ?? "")}
          />
        </div>
        {searching && <TextButton onClick={() => setQuery("")}>清除</TextButton>}
      </div>}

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
              <button key={t} type="button" className="chip" onClick={() => setQuery(t)}>{t}</button>
            ))}
          </div>
          <div className="rules-chapters">
            {chapters.map((c) => {
              const open = openChapter === c.title;
              return (
                <div key={c.title} className={"rules-chapter" + (open ? " open" : "")}>
                  <button type="button" className="rules-chapter-head" onClick={() => setOpenChapter(open ? null : c.title)}>
                    <span className="material-symbols-outlined">{open ? "expand_more" : "chevron_right"}</span>
                    <span className="rules-chapter-title">{c.title}</span>
                    <span className="rules-chapter-count">{c.sections.length} 节</span>
                  </button>
                  {open && (
                    <div className="rules-sections">
                      {c.sections.map((s) => (
                        <div key={s.title} className="book-section">
                          {s.entries.length > 1 && !s.entries.some(id => prepared?.byId.get(id)?.title.trim() === s.title.trim()) &&
                            <strong>{s.title}</strong>}
                          {s.entries.map(id => {
                            const entry = prepared?.byId.get(id);
                            return entry && <button key={id} aria-current={current?.id === id ? "page" : undefined}
                              onClick={() => openEntry(entry)}>{entry.title}</button>;
                          })}
                        </div>
                      ))}
                    </div>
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
                      <button key={s.id} type="button" className="chip" onClick={() => openEntry(s)}>{s.title}</button>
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

  const previous = <button className="chip" disabled={position <= 0} onClick={() => openEntry(order[position - 1])}>{!mobile && "← "}上一条</button>;
  const next = <button className="chip" disabled={position < 0 || position + 1 >= order.length} onClick={() => openEntry(order[position + 1])}>下一条{!mobile && " →"}</button>;
  return <div className="rule-reader">
    {!mobile && <div className="reader-search">
      <strong>{book}</strong>
      <input type="search" aria-label={"搜索" + book} placeholder={"搜索" + book + "规则"}
        value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && hits.length) openEntry(hits[0].entry);
        }} />
    </div>}
    {mobile ? <>
      {createPortal(<nav className="reader-controls" aria-label={book + "翻页"}>
        {previous}
        <span>{position >= 0 ? (position + 1) + " / " + order.length : "—"}</span>
        {next}
        <button className="reader-fab" onClick={() => setDrawer(true)}>
          <span aria-hidden="true" className="material-symbols-outlined">menu_book</span>目录
        </button>
      </nav>, document.body)}
      {drawer && <SheetDialog open headline={book + "目录"} onClose={() => setDrawer(false)}>
        {directory}
      </SheetDialog>}
    </> : <aside aria-label={book + "目录"}>{directory}</aside>}
    <article ref={page}>
      {current ? <>
        {!mobile && <nav className="reader-turn" aria-label={book + "翻页"}>{previous}{next}</nav>}
        <header className="reader-heading">
          <div className="reader-path">
            {[current.chapter, mobile || current.section !== current.title ? current.section : null].filter(Boolean).join(" › ")}
            {stack.length > 1 && <TextButton onClick={() => setStack(prev => prev.slice(0,-1))}>返回上条</TextButton>}
          </div>
          <h2>{current.title}</h2>
        </header>
        {!mobile && subheads.length > 0 && <div className="reader-subheads">
          子条目
          {subheads.map((label, i) => <button className="chip" key={i} onClick={() => {
            const node = page.current?.querySelectorAll(".rules-body :is(h2,h3,h4,h5,h6)")[i];
            if (node && page.current) page.current.scrollTop += node.getBoundingClientRect().top - page.current.getBoundingClientRect().top - 60;
          }}>{label}</button>)}
        </div>}
        {detail}
      </> : error || ("正在载入" + book + "…")}
    </article>
  </div>;
}

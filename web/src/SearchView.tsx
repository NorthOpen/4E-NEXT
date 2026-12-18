import { useEffect, useMemo, useState } from "react";
import { FilledTextField, FilledTonalButton } from "./components/md";
import { loadSearchIndex, loadCategory } from "./data/loaders";
import type { SearchEntry, Entry } from "./data/types";
import { CATEGORY_LABELS } from "./data/labels";
import { loadMonsters, type MonsterBlock } from "./data/monsters";
import SheetDialog from "./components/SheetDialog";
import EntryCard from "./sheet/EntryCard";
import MonsterCard from "./components/MonsterCard";
import { addMonster } from "./data/encounter";
import { useIsMobile } from "./lib/media";

const CAT_ORDER = [
  "race", "class", "paragon-path", "epic-destiny", "feat", "power", "equipment",
  "item-set", "ritual", "theme", "domain", "magic-school", "pact", "vice",
  "virtue", "bloodline", "creature", "reference", "dictionary",
];

// 怪物手册来源（927 条）不是维基词条，单独作为一个检索分类挂进词条页。
// 转成 Entry 形态即可完全复用现有的列表与卡片：category 取 "creature"，
// EntryCard 会走「生物数据卡」那条分支，与主持页的怪物块同一套样式与数据。
const MONSTER_CAT = "monster";
const BOOK_LABELS: Record<string, string> = { MM1: "图鉴 1", MM2: "图鉴 2", MM3: "图鉴 3" };

// 分类条顺序：维基 19 类原样，把「怪物」插在【译名字典】之前
// （怪物手册是独立来源、不属于维基分类体系，但排在末位比排在最前更好找）
const CAT_CHIPS: string[] = CAT_ORDER.flatMap((k) => (k === "dictionary" ? [MONSTER_CAT, k] : [k]));
const chipLabel = (k: string): string => (k === MONSTER_CAT ? "怪物" : (CATEGORY_LABELS[k] ?? k));

function monsterToEntry(m: MonsterBlock): Entry {
  const book = BOOK_LABELS[m.book] ?? m.book;
  return {
    id: m.id,
    name: m.name,
    nameEn: m.nameEn,
    category: "creature",
    // tags 不渲染，只参与检索：章节 / 类别 / 种群 / 职能 / 类型 / 界域 / 等级都塞进来，
    // 列表右侧只留书名与等级，保持一行的可读性。
    tags: [
      m.section, book, m.creatureType, m.creatureGroup, m.role, m.rank, m.origin,
      m.level !== undefined ? "LV" + m.level : "",
    ].filter((x): x is string => Boolean(x)),
    origin: "official",
    source: book + (m.level !== undefined ? " · LV" + m.level : ""),
    sourceText: m.creatureText,
    fields: {},
    wiki: { transclusions: [], links: [], macros: [], headings: [] },
  };
}

export default function SearchView({ sharedQuery }: { sharedQuery?: string }) {
  // 主持模式只在桌面开放（App 在手机端会把 appMode 退回玩家），遭遇面板也就只在桌面存在。
  // 手机上这个按钮点了只会显示「已加入遭遇 ✓」，而那只怪物永远看不到 —— 干脆不显示。
  const isMobile = useIsMobile();
  const [cat, setCat] = useState<string>(sharedQuery === undefined ? "race" : "all");
  const [localQuery, setQuery] = useState("");
  const query = sharedQuery ?? localQuery;
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(80);
  useEffect(() => { setLimit(80); }, [query, cat]);
  const [detail, setDetail] = useState<Entry | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [index, setIndex] = useState<SearchEntry[]>([]);
  // 映射成 Entry 后 level/hp/bloodied 这些就丢了，「加入遭遇」要用原始块，所以另存一份
  const [blocks, setBlocks] = useState<Map<string, MonsterBlock>>(new Map());
  const [justAdded, setJustAdded] = useState("");
  // 载入中：空态提示要等数据回来再判断，否则切分类的瞬间会闪一下「没有匹配的词条」
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // 快速切换分类时，上一类的请求可能更晚回来；用一个开关挡住它的 done()，
    // 免得还没载完就把空态放出来
    let alive = true;
    setDetail(null);
    setJustAdded("");
    setLoading(true);
    setFailed(false);
    setEntries([]);
    const done = () => { if (alive) setLoading(false); };
    if (cat === "all") {
      setEntries([]);
      void Promise.allSettled([loadSearchIndex(), loadMonsters()]).then(([items, monsters]) => {
        if (!alive) return;
        if (items.status === "fulfilled") setIndex(items.value);
        if (monsters.status === "fulfilled") {
          setBlocks(new Map(monsters.value.map(m => [m.id, m])));
          setEntries(monsters.value.map(monsterToEntry));
        }
        setFailed(items.status === "rejected" || monsters.status === "rejected");
      }).finally(done);
    } else if (cat === MONSTER_CAT) {
      // 与主持页共用同一份缓存（data/monsters.ts 里做了单例），来回切不会重复下载
      setIndex([]);
      void loadMonsters()
        .then((list) => {
          if (!alive) return;
          setBlocks(new Map(list.map((m) => [m.id, m])));
          setEntries(list.map(monsterToEntry));
        })
        .catch(() => { if (alive) setFailed(true); })
        .finally(done);
    } else {
      setIndex([]);
      void loadCategory(cat).then((list) => { if (alive) setEntries(list); }).catch(() => { if (alive) setFailed(true); }).finally(done);
    }
    return () => { alive = false; };
  }, [cat]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (cat === "all") {
      if (!q) return [];
      return [
        ...entries.filter(e => [e.name, e.nameEn, ...e.tags].join(" ").toLowerCase().includes(q)),
        ...index.filter(e => e.text.toLowerCase().includes(q)),
      ].sort((a,b) => Number(b.name === q) - Number(a.name === q));
    }
    if (!q) return entries;
    return entries.filter((e) => (e.name + " " + (e.nameEn ?? "") + " " + e.tags.join(" ") + " " + (e.source ?? "")).toLowerCase().includes(q));
  }, [cat, query, entries, index]);

  async function open(e: Entry | SearchEntry) {
    try {
      if (cat === "all" && !("sourceText" in e)) {
        const list = await loadCategory(e.category);
        setDetail(list.find((x) => x.id === e.id) ?? null);
      } else {
        setDetail(e as Entry);
      }
    } catch (err) {
      console.error(err);
    }
  }

  const catLabel = cat === MONSTER_CAT ? "怪物" : (CATEGORY_LABELS[cat] ?? cat);

  const monster = cat === MONSTER_CAT || (cat === "all" && detail && blocks.has(detail.id));
  const renderList = () => (
    <div className="search-view">
      {sharedQuery === undefined && <>
      <div className="search-row">
        <FilledTextField value={query} label={cat === "all" ? "全局搜索（名称/关键词/出处）" : "搜索" + catLabel} onInput={(e) => setQuery((e.target as any).value ?? "")} />
      </div>
      <div className="cat-chips">
        {CAT_CHIPS.map((k) => (
          <button key={k} type="button" className={cat === k ? "chip active" : "chip"} onClick={() => setCat(k)}>{chipLabel(k)}</button>
        ))}
        <button type="button" className={cat === "all" ? "chip active" : "chip"} onClick={() => setCat("all")}>全部分类</button>
      </div>
      </>}
      {failed && <p role="alert">部分资料加载失败，请重新打开目录。</p>}
      <div className="meta">
        {cat === "all"
          ? (loading ? "正在载入资料…" : query ? "结果 " + results.length + " 条" : "输入关键词开始搜索")
          : catLabel + " 共 " + entries.length + " 条" + (query ? " · 匹配 " + results.length : "")}
      </div>
      <div className={sharedQuery === undefined ? "split" : "book-matches"}>
        <div className="result-list">
          {!loading && results.length === 0 && (
            <div className="empty-hint">
              <span className="material-symbols-outlined">search_off</span>
              <span>
                {cat === "all" && !query.trim()
                  ? "输入关键词开始全局搜索"
                  : query.trim() ? "没有匹配的词条，换个关键词试试" : "这个类别下还没有词条"}
              </span>
            </div>
          )}
          {results.slice(0, cat === "all" ? limit : undefined).map((r) => (
            <button key={r.id} type="button" className="result-item" onClick={() => open(r)}>
              <span className="result-name">{r.name}{r.nameEn ? " " + r.nameEn : ""}</span>
              <span className="result-cat">{(CATEGORY_LABELS[r.category] ?? r.category)}{r.source ? " · " + r.source : ""}</span>
            </button>
          ))}
          {cat === "all" && results.length > limit &&
            <button className="result-item" onClick={() => setLimit(n => n + 80)}>加载更多（剩余 {results.length - limit} 条）</button>}
        </div>
        {sharedQuery === undefined && panel}
      </div>
    </div>
  );
  const panel = (
        <div className={"entry-detail" + (detail ? "" : " is-empty")}>
          {/* 空态：详情面板在没有选中词条时是一块大空框，补一句「从列表选」比纯底色清楚。
              手机端单列时这块会一直垫在列表下面（见 styles.mobile.css 的 .entry-detail.is-empty），
              没有内容就整块收起来，别占掉一屏。 */}
          {!detail && (
            <div className="empty-hint empty-hint-detail">
              <span className="material-symbols-outlined">menu_book</span>
              <span>从列表中选择一条词条查看详情</span>
            </div>
          )}
          {/* 怪物数据本身就是一张完整卡片，直接用 MonsterCard，不再套 GenericCard 外壳。
              详情上方给一个「加入遭遇」：检索与筛选在词条页做，选中后一步落到主持模式的遭遇面板。
              只在桌面显示 —— 见组件顶部 isMobile 的说明。 */}
          {detail && monster && !isMobile && (
            <div className="detail-actions">
              <FilledTonalButton
                disabled={!blocks.has(detail.id)}
                onClick={() => {
                  const block = blocks.get(detail.id);
                  if (!block) return;
                  addMonster(block);
                  setJustAdded(detail.id);
                  window.setTimeout(() => setJustAdded(""), 1600);
                }}
              >
                {justAdded === detail.id ? "已加入遭遇 ✓" : "加入遭遇"}
              </FilledTonalButton>
            </div>
          )}
          {detail && (monster
            ? <MonsterCard text={detail.sourceText} />
            : <EntryCard entry={detail} />)}
        </div>
  );
  return <>
    {renderList()}
    {sharedQuery !== undefined && detail && (
      <SheetDialog open xwide headline={detail.name} onClose={() => setDetail(null)}>{panel}</SheetDialog>
    )}
  </>;
}

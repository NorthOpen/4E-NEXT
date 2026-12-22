import { useMemo, useState } from "react";
import { useIncremental } from "../lib/incremental";
import { createPortal } from "react-dom";
import EntryCard, { formatPriceCp, GearCard } from "./EntryCard";
import { SmartHover } from "./SmartHover";
import type { Entry } from "../data/types";
import { DeepSearchField, DeepSearchInput, matchByName, matchDeep } from "./DeepSearch";
import { itemLevels, enhancementBonusForLevel } from "../lib/levelprices";
import { useIsMobile } from "../lib/media";
import { PickerFilterBar, PickerFilterSheet, PickerSwitchRow } from "./PickerFilters";

// 等级筛选模式（与 PowerSlotPicker / RitualPicker 同一套约定）：
//   当前及以下 / 指定等级 / 全部等级；「指定等级」时用区间输入。
const LEVEL_MODES = [
  { key: "current", label: "当前及以下" },
  { key: "range", label: "指定等级" },
  { key: "all", label: "全部等级" },
] as const;

// 魔法物品增强加值筛选项（+1 ~ +6）。等级 → 加值由 levelprices 权威推导。
const ENH_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

// 某件物品可能的增强加值集合：
//   优先按等级列表推导（4E 一条魔法物品含多个等级版本，各版本对应不同加值）；
//   对无等级列表但 enh 字段明确写了 +N（如「+2」或「+1/+2/+3」）的条目，直接解析 enh 文本兜底。
function enhBonusesOf(e: Entry): Set<number> {
  const out = new Set<number>();
  for (const lv of itemLevels(e.itemLevel)) out.add(enhancementBonusForLevel(lv));
  if (out.size === 0 && e.enh) {
    for (const part of String(e.enh).split("/")) {
      const m = part.match(/[+−-]?\s*(\d+)/);
      if (m) out.add(parseInt(m[1], 10));
    }
  }
  return out;
}

// 槽位 → 允许出现在该位置的物品种类（依据 4e 规则；空数组 = 不限即「其他」）。
//   主手/副手 = 武器 + 法器（法器持握于手，盾牌独立走「臂部」槽）；
//   佩戴 = 不占具体身体槽的奇物类（奇物/另类奖励/龙晶强化/机关附件）；其他 = 全部。
const SLOT_CATEGORY: Record<string, string[]> = {
  主手: ["武器", "法器"], 副手: ["武器", "法器"],
  佩戴: ["奇物", "另类奖励", "龙晶强化", "机关附件", "法器"],
  头部: ["头部"], 颈部: ["颈部"], 护甲: ["护甲"], 腰部: ["腰部"], 臂部: ["臂部"],
  手部: ["手部"], 戒指: ["戒指"], 足部: ["足部"], 奇物: ["奇物"],
  消耗品: ["消耗品", "炼金物品", "弹药", "刺客毒药"],
  其他: [], 冒险装备: ["冒险装备"],
  // 魔宠与坐骑：不限类别（魔宠/坐骑/伙伴的魔法物品排在最前，其余物品也能放进来）
  魔宠与坐骑: [],
};

// 武器「分类」依据全书兵种组（近战13组 / 远程4组）
const WEAPON_MELEE = ["斧", "硬头锤", "轻刃", "重刃", "徒手", "连枷", "锤", "矛", "镐", "长武器", "杖", "鞭", "绞索"];
const WEAPON_RANGED = ["弓", "弩", "投石索", "吹箭筒"];

// 全书规范的类别展示顺序（「其他/不限」槽根一级 chips 用此排序；未列类别沉底按码位排）。
const CATEGORY_ORDER = [
  "武器", "护甲", "法器", "臂部", "头部", "颈部", "手部", "戒指", "腰部", "足部",
  "奇物", "另类奖励", "龙晶强化", "机关附件", "套装",
  "消耗品", "炼金物品", "弹药", "刺客毒药",
  "冒险装备", "伙伴", "坐骑", "魔宠",
];

// —— 分级钻取树 ——
// 节点：中间节点有 children（可下钻）；叶子用 tokens（itemSuitable 命中）或 cats（纯类别命中）作为过滤值。
// fallback 叶子（「未分类」）：命中的是「整个槽位树里没有任何具名分类命中」的条目（如缺「适合」值的奇物），
// 用于兜底，避免这类条目被「必须命中叶子」的规则静默滤掉。
type DrillItem = { label: string; children?: DrillItem[]; tokens?: string[]; cats?: string[]; fallback?: true };

// 次级分类按「类别」规范化：杂散 itemSuitable token → 全书规整分类。
//   武器：巨剑/长剑/弯刀→重刃、匕首→轻刃、矮人重锤→锤、
//        任意单手近战/任意单手武器/除触及武器以外→任意近战、任意/任意投掷→任意武器 等
//   护甲/臂部不做 token 缩放：实际材甲（布/革/皮/链/鳞/板）与盾牌/护腕原样保留。
const SUBTYPE_NORMALIZE: Record<string, Record<string, string>> = {
  武器: {
    斧: "斧", "斧（只能单手）": "斧",
    硬头锤: "硬头锤",
    轻刃: "轻刃", 匕首: "轻刃",
    重刃: "重刃", 巨剑: "重刃", 长剑: "重刃", 弯刀: "重刃",
    连枷: "连枷", 三头连枷: "连枷",
    锤: "锤", 矮人重锤: "锤",
    矛: "矛", 镐: "镐", 杖: "杖", 长武器: "长武器",
    带刺铁手套: "徒手", 多头鞭: "鞭", 长鞭: "鞭",
    弓: "弓", 长弓: "弓", 短弓: "弓", 弩: "弩", 投石索: "投石索",
    任意: "任意武器", 任意投掷: "任意武器",
    任意单手近战: "任意近战", 任意单手武器: "任意近战", "除触及武器以外": "任意近战",
  },
};

// 某件物品的 itemSuitable 能匹配到的（规整/原样）分类集合。
function groupsOfSuitable(category: string | undefined, suitable: unknown): string[] {
  const norm = SUBTYPE_NORMALIZE[category ?? ""] ?? {};
  const out = new Set<string>();
  for (const t of String(suitable ?? "").split(/[，,、]/)) {
    const s = t.trim();
    if (!s) continue;
    out.add(norm[s] ?? s);
  }
  return [...out];
}

const leaf = (label: string, tokens?: string[]): DrillItem => (tokens ? { label, tokens } : { label });

// 「未分类」兜底叶子的统一 label（根层 chip 与「未分类」筛选共用）
const FALLBACK_LABEL = "未分类";
const fallbackLeaf = (): DrillItem => ({ label: FALLBACK_LABEL, fallback: true });

// 各类别的子树配置（叶子 label == 匹配 token，作为「其他」等跨类槽的一级下钻内容）。
const CAT_DRILL: Record<string, DrillItem[]> = {
  武器: [
    { label: "近战", children: WEAPON_MELEE.map((g) => leaf(g, [g])) },
    { label: "远程", children: WEAPON_RANGED.map((g) => leaf(g, [g])) },
    { label: "任意", children: ["任意近战", "任意远程", "任意武器"].map((t) => leaf(t, [t])) },
  ],
  护甲: ["布甲", "革甲", "皮甲", "链甲", "鳞甲", "板甲", "任意"].map((t) => leaf(t, [t])),
  臂部: [
    { label: "盾牌", children: ["任意盾牌", "轻盾", "重盾"].map((t) => leaf(t, [t])) },
    { label: "护腕", tokens: ["护腕"] },
  ],
  法器: ["圣徽", "法珠", "法杖", "权杖", "魔杖", "气印", "图腾", "魔典"].map((t) => leaf(t, [t])),
  奇物: ["基地物品", "军旗", "异能小雕像", "荒神碎片", "魔术袋", "纹身"].map((t) => leaf(t, [t])),
  另类奖励: ["元素赠礼", "妖精魔法赠礼", "失落符文", "神圣恩赐", "大师特训"].map((t) => leaf(t, [t])),
  消耗品: ["药剂及灵药", "试剂", "磨刀石", "毒药"].map((t) => leaf(t, [t])),
  炼金物品: ["其他", "爆弹", "油膏", "药物", "毒药"].map((t) => leaf(t, [t])),
};

// 单个类别的根节点：有细分子树（武器/护甲/…）就下钻，否则作为纯类别叶子。
function catNode(cat: string): DrillItem {
  return CAT_DRILL[cat] ? { label: cat, children: CAT_DRILL[cat] } : { label: cat, cats: [cat] };
}

// 槽位 → 根子树（一级 chips）。
function slotRoot(slotName: string, presentCats: string[]): DrillItem[] {
  switch (slotName) {
    case "主手":
    case "副手":
      return [
        { label: "近战", children: CAT_DRILL.武器[0].children },
        { label: "远程", children: CAT_DRILL.武器[1].children },
        { label: "任意", children: CAT_DRILL.武器[2].children },
        { label: "法器", children: CAT_DRILL.法器 },
      ];
    case "护甲":
      return CAT_DRILL.护甲;
    case "臂部":
      return CAT_DRILL.臂部;
    case "奇物":
      return CAT_DRILL.奇物;
    case "消耗品":
      return [...CAT_DRILL.消耗品, { label: "炼金物品", children: CAT_DRILL.炼金物品 }];
    case "佩戴":
      return [
        { label: "奇物", children: CAT_DRILL.奇物 },
        { label: "另类奖励", children: CAT_DRILL.另类奖励 },
        { label: "法器", children: [leaf("圣徽", ["圣徽"]), leaf("气印", ["气印"])] },
        { label: "龙晶强化", cats: ["龙晶强化"] },
        { label: "机关附件", cats: ["机关附件"] },
      ];
    case "其他":
      return presentCats.map(catNode);
    case "魔宠与坐骑": {
      // 不限类别：魔宠 / 坐骑 / 伙伴排在最前（这三类的魔法物品就是本槽位的主力），其余类别照常可选
      const pinned = ["魔宠", "坐骑", "伙伴"];
      return [...pinned.map((cat) => ({ label: cat, cats: [cat] })), ...presentCats.filter((cat) => !pinned.includes(cat)).map(catNode)];
    }
    default:
      return []; // 头部/颈部/腰部/手部/戒指/足部/冒险装备：无细分 → 无筛选行
  }
}

function isDrillLeaf(node: DrillItem): boolean {
  return !node.children || node.children.length === 0;
}

// 叶子是否命中该物品。named 传入「同槽位的全部具名叶子」，供 fallback 叶子判定「这些具名叶子全都没命中」。
function matchLeaf(e: Entry, node: DrillItem, named: DrillItem[] = []): boolean {
  if (node.fallback) return named.length > 0 && !named.some((l) => matchLeaf(e, l));
  if (node.tokens && node.tokens.length) {
    const gs = groupsOfSuitable(e.itemCategory, e.itemSuitable);
    return node.tokens.some((t) => gs.includes(t));
  }
  if (node.cats && node.cats.length) {
    return node.cats.includes(e.itemCategory ?? "");
  }
  return true;
}

// 收集某节点子树下所有叶子（中间节点递归下钻）。
function collectLeaves(node: DrillItem): DrillItem[] {
  if (isDrillLeaf(node)) return [node];
  const out: DrillItem[] = [];
  for (const it of node.children ?? []) out.push(...collectLeaves(it));
  return out;
}

interface Props {
  entries: Entry[];
  loading?: boolean;
  slotName: string;
  currentId?: string;
  currentLevel?: number; // 角色当前等级；供「当前及以下」等级筛选使用。缺省时不约束（如背包等通用用法）。
  onSelect: (id: string) => void;
  onClear?: () => void;
  onClose: () => void;
}

export default function ItemSlotPicker({ entries, loading, slotName, currentId, currentLevel, onSelect, onClear, onClose }: Props) {
  const allowed = useMemo(() => SLOT_CATEGORY[slotName] ?? [], [slotName]);
  const presentCats = useMemo(
    () => [...new Set(entries.map((e) => e.itemCategory).filter((v): v is string => !!v))].sort((a, b) => {
      const ra = CATEGORY_ORDER.indexOf(a);
      const rb = CATEGORY_ORDER.indexOf(b);
      const ia = ra === -1 ? CATEGORY_ORDER.length : ra;
      const ib = rb === -1 ? CATEGORY_ORDER.length : rb;
      if (ia !== ib) return ia - ib;
      return a.localeCompare(b, "zh");
    }),
    [entries]
  );
  // 根子树（注意：依赖 presentCats 仅「其他」槽需要，其余槽用固定树）。
  // 若槽位内存在「任何具名分类都命中不上」的条目（如官方数据里缺「适合」值的奇物），在根层补一个「未分类」兜底叶子：
  // 否则这些条目会被「必须命中叶子」的规则整条滤掉、在任何槽位都选不到（次元袋、便利袋即为此类）。
  const root = useMemo(() => {
    const base = slotRoot(slotName, presentCats);
    const named = base.flatMap(collectLeaves).filter((l) => !l.fallback);
    if (named.length === 0) return base; // 无分类树的槽位：不做兜底
    const scoped = allowed.length ? entries.filter((e) => allowed.includes(e.itemCategory ?? "")) : entries;
    return scoped.some((e) => !named.some((l) => matchLeaf(e, l))) ? [...base, fallbackLeaf()] : base;
  }, [slotName, presentCats, entries, allowed]);
  // 整个槽位树的叶子：具名叶子用于「未分类」判定（根层兜底）
  const slotLeaves = useMemo(() => root.flatMap(collectLeaves), [root]);
  const namedSlotLeaves = useMemo(() => slotLeaves.filter((l) => !l.fallback), [slotLeaves]);

  const [path, setPath] = useState<string[]>([]); // 下钻路径（中间节点 label）
  const [sel, setSel] = useState<string[]>([]); // 当前层级多选叶子 label
  const [query, setQuery] = useState("");
  const [deep, setDeep] = useState(false); // 全文搜索开关
  // 等级筛选：当前及以下 / 指定等级 / 全部等级（对齐 PowerSlotPicker / RitualPicker）
  const [levelMode, setLevelMode] = useState<"current" | "range" | "all">("current");
  const [minLevel, setMinLevel] = useState(currentLevel && currentLevel >= 1 ? currentLevel : 1);
  const [maxLevel, setMaxLevel] = useState(currentLevel && currentLevel >= 1 ? currentLevel : 30);
  // 增强加值筛选："" = 全部，否则为选中的 +N
  const [enhSel, setEnhSel] = useState<number | null>(null);
  // 冒险装备：等级/增强对日常物品无意义，改用「分组」筛选（工具包是原子商品，单独一档）
  const isGear = slotName === "冒险装备";
  const [gearGroup, setGearGroup] = useState<string>("全部");
  // 手机端：等级 / 增强 / 全文搜索收进底部卡片，顶部只留搜索 + 分类下钻一行（见 PickerFilters.tsx）
  const mobile = useIsMobile();
  const [filterSheet, setFilterSheet] = useState(false);

  // 根据 path 定位当前节点；path 为空即虚拟根。
  const currentNode = useMemo(() => {
    let node: DrillItem | null = null;
    let children: DrillItem[] = root;
    for (const label of path) {
      const found = children.find((it) => it.label === label);
      if (!found || isDrillLeaf(found)) return null;
      node = found;
      children = found.children ?? [];
    }
    return { node, children };
  }, [root, path]);
  const currentChildren = currentNode?.children ?? (path.length ? [] : root);
  const subtreeLeaves = useMemo(
    () => currentChildren.flatMap((it) => collectLeaves(it)),
    [currentChildren]
  );

  function pushNode(item: DrillItem) {
    if (!isDrillLeaf(item)) {
      setPath((p) => [...p, item.label]);
      setSel([]);
    }
  }
  function toggleLeaf(label: string) {
    setSel((prev) => (prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]));
  }
  function reset() {
    setPath([]);
    setSel([]);
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selLeaves = currentChildren.filter(isDrillLeaf).filter((it) => sel.includes(it.label));
    return entries.filter((e) => {
      if (allowed.length && !allowed.includes(e.itemCategory ?? "")) return false;
      // 「未分类」条目：整个槽位树里没有任何具名分类命中（如缺「适合」值的奇物）——它们不属于任何具名分类，
      // 故仅在根层保留在视野内（配合根层的「未分类」chip）；一旦下钻到具体分类，仍按该层具名分类收窄，避免污染无关分类。
      const unclassified = path.length === 0 && namedSlotLeaves.length > 0 && !namedSlotLeaves.some((l) => matchLeaf(e, l));
      // 命中当前子树任一叶子（下钻即收窄视野）
      const inView = subtreeLeaves.length === 0 || unclassified || subtreeLeaves.some((l) => matchLeaf(e, l, namedSlotLeaves));
      if (!inView) return false;
      // 多选叶子：命中任一选中叶子
      if (sel.length) {
        if (!selLeaves.some((l) => matchLeaf(e, l, namedSlotLeaves))) return false;
      }
      // 冒险装备分组筛选：工具包按 kit 判定，其余按 group
      if (isGear && gearGroup !== "全部") {
        if (gearGroup === "工具包") { if (e.kit !== true) return false; }
        else if ((e.group ?? "杂项") !== gearGroup) return false;
      }
      // 等级筛选：无等级条目（冒险装备/部分消耗品）不被等级筛选排除；有等级则任一等级落在筛选范围即命中
      const levels = itemLevels(e.itemLevel);
      if (levels.length) {
        if (levelMode === "current" && currentLevel && !levels.some((lv) => lv <= currentLevel)) return false;
        if (levelMode === "range" && !levels.some((lv) => lv >= minLevel && lv <= maxLevel)) return false;
      }
      // 增强加值筛选：物品任一增强加值命中选中值才保留
      if (enhSel !== null && !enhBonusesOf(e).has(enhSel)) return false;
      if (q && !(deep ? matchDeep(e, q) : matchByName(e, q))) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, allowed, subtreeLeaves, namedSlotLeaves, sel, currentChildren, query, deep, levelMode, minLevel, maxLevel, currentLevel, enhSel, isGear, gearGroup]);
  const { visible, sentinelRef, done } = useIncremental(filtered, 90);

  const showFilter = root.length > 0;
  const scrollCls = "slot-filter-row" + (mobile ? " slot-filter-row-scroll" : "");
  const defaultMinLevel = currentLevel && currentLevel >= 1 ? currentLevel : 1;
  const defaultMaxLevel = currentLevel && currentLevel >= 1 ? currentLevel : 30;
  const activeFilters =
    (deep ? 1 : 0) +
    (isGear ? (gearGroup !== "全部" ? 1 : 0) : (levelMode !== "current" ? 1 : 0) + (enhSel !== null ? 1 : 0));
  function resetFilters() {
    setLevelMode("current");
    setMinLevel(defaultMinLevel);
    setMaxLevel(defaultMaxLevel);
    setEnhSel(null);
    setGearGroup("全部");
    setDeep(false);
  }

  const crumbRow = path.length > 0 && (
    <div className={"slot-filter-row sf-path-row" + (mobile ? " slot-filter-row-scroll" : "")}>
      <span className="sf-label">路径</span>
      <button type="button" className="sf-crumb" onClick={reset}>全部</button>
      {path.map((label, i) => (
        <span key={label + i} className="sf-crumb-chain">
          <span className="sf-crumb-sep">›</span>
          {i === path.length - 1
            ? <span className="sf-crumb-cur">{label}</span>
            : <button type="button" className="sf-crumb" onClick={() => { setPath(path.slice(0, i + 1)); setSel([]); }}>{label}</button>}
        </span>
      ))}
    </div>
  );

  const drillRow = showFilter ? (
    <div className={scrollCls}>
      {currentChildren.map((it) => (
        isDrillLeaf(it)
          ? <button key={it.label} type="button" className={sel.includes(it.label) ? "sf-chip active" : "sf-chip"} onClick={() => toggleLeaf(it.label)}>{it.label}</button>
          : <button key={it.label} type="button" className="sf-chip sf-drill" onClick={() => pushNode(it)}>▸ {it.label}</button>
      ))}
    </div>
  ) : null;

  // 冒险装备：按分组筛选（等级/增强对日常物品无意义，隐藏那两行）
  const gearGroupRow = isGear ? (
    <div className={scrollCls}>
      <span className="sf-label">分组</span>
      {["全部", "杂项", "弹药", "奥术法器", "乐器", "工具包"].map((g) => (
        <button key={g} type="button" className={gearGroup === g ? "sf-chip active" : "sf-chip"} onClick={() => setGearGroup(g)}>{g}</button>
      ))}
    </div>
  ) : null;

  // 等级筛选：当前及以下 / 指定等级 / 全部等级（对齐威能、仪式选择器）
  const levelRow = !isGear ? (
    <div className="slot-filter-row">
      <span className="sf-label">等级</span>
      {LEVEL_MODES.map((m) => (
        <button key={m.key} type="button" className={levelMode === m.key ? "sf-chip active" : "sf-chip"} onClick={() => setLevelMode(m.key)}>{m.label}</button>
      ))}
      {levelMode === "range" && (
        <span className="sf-range">
          <input type="number" min={1} max={30} value={minLevel} onChange={(e) => setMinLevel(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
          <span>—</span>
          <input type="number" min={1} max={30} value={maxLevel} onChange={(e) => setMaxLevel(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
        </span>
      )}
    </div>
  ) : null;

  // 增强加值筛选：+1 ~ +6（魔法物品各等级版本的增强加值）
  const enhRow = !isGear ? (
    <div className="slot-filter-row">
      <span className="sf-label">增强</span>
      <button type="button" className={enhSel === null ? "sf-chip active" : "sf-chip"} onClick={() => setEnhSel(null)}>全部</button>
      {ENH_OPTIONS.map((b) => (
        <button key={b} type="button" className={enhSel === b ? "sf-chip active" : "sf-chip"} onClick={() => setEnhSel(b)}>+{b}</button>
      ))}
    </div>
  ) : null;

  const results = isGear ? (
    // 冒险装备：模仿官方物品表——横向栏 + 双色隔行（#ebebe2 / #d2d1ba，深色模式另取暗色对）
    <div className="gear-table">
      <div className="gear-thead">
        <span>物品</span>
        <span className="gt-price">价格</span>
        <span className="gt-weight">重量</span>
      </div>
      {loading && entries.length === 0 && <p className="hint">正在加载装备数据…</p>}
      {!loading && visible.map((e) => (
        <SmartHover
          key={e.id}
          as="button"
          className={"gear-row" + (e.id === currentId ? " selected" : "")}
          popClass="wiki-ref-pop gear-kit-pop"
          portal
          // 工具包是原子商品：悬停才展开内含清单（价格/重量仍取包本身）。
          // title 是兜底：窄窗口/触屏下 SmartHover 走长按卡片，原生提示仍能给出内容。
          title={e.kit === true && Array.isArray(e.contents) ? "包含：" + e.contents.join("、") : undefined}
          pop={e.kit === true ? <GearCard entry={e} /> : undefined}
          onClick={() => { onSelect(e.id); onClose(); }}
        >
          <span className="gr-name">
            <span className="gr-zh">{e.name}</span>
            {e.nameEn && <span className="gr-en">{e.nameEn}</span>}
            {e.kit === true && <span className="gear-badge">工具包</span>}
          </span>
          <span className="gr-price">{formatPriceCp(e.costCp) ?? e.cost ?? "—"}</span>
          <span className="gr-weight">{e.weight && e.weight !== "—" ? e.weight : "—"}</span>
        </SmartHover>
      ))}
      {!loading && filtered.length === 0 && <p className="hint">无匹配装备。</p>}
      {!done && !loading && <div ref={sentinelRef} className="incremental-sentinel">滚动加载更多…</div>}
    </div>
  ) : (
    <div className="picker-cards">
      {loading && entries.length === 0 && <p className="hint">正在加载装备数据…</p>}
      {!loading && visible.map((e) => (
        <button key={e.id} type="button" className={e.id === currentId ? "picker-card selected" : "picker-card"} onClick={() => { onSelect(e.id); onClose(); }}>
          <EntryCard entry={e} />
        </button>
      ))}
      {!loading && filtered.length === 0 && <p className="hint">无匹配装备。</p>}
      {!done && !loading && <div ref={sentinelRef} className="incremental-sentinel">滚动加载更多…</div>}
    </div>
  );

  return createPortal(
    <div className="picker-overlay" onClick={onClose}>
      <div className={"picker-dialog" + (mobile ? " picker-cards-dialog" : "")} onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <span className="picker-title">选择{slotName.endsWith("装备") ? slotName : slotName + "装备"}</span>
          <div className="picker-head-btns">
            {currentId && onClear && <button type="button" className="crop-btn" onClick={() => { onClear(); onClose(); }}>清空槽位</button>}
            <button type="button" className="crop-btn" onClick={onClose}>关闭</button>
          </div>
        </div>
        {mobile ? <>
          {/* 手机端：整屏选卡弹窗，顶部只留 搜索 → 分类下钻 → 筛选/条数 */}
          <DeepSearchInput value={query} onChange={setQuery} />
          {crumbRow}
          {drillRow}
          {gearGroupRow}
          <PickerFilterBar count={filtered.length} active={activeFilters} onOpen={() => setFilterSheet(true)} />
          {results}
          <PickerFilterSheet open={filterSheet} onClose={() => setFilterSheet(false)} onReset={resetFilters}>
            {levelRow}
            {enhRow}
            <PickerSwitchRow label="全文搜索" checked={deep} onChange={() => setDeep((d) => !d)} />
          </PickerFilterSheet>
        </> : <>
          {crumbRow}
          {drillRow}
          {gearGroupRow}
          {levelRow}
          {enhRow}
          <DeepSearchField value={query} deep={deep} onChange={setQuery} onToggleDeep={() => setDeep((d) => !d)} />
          <div className="meta">显示 {filtered.length} 条</div>
          {results}
        </>}
      </div>
    </div>,
    document.body
  );
}
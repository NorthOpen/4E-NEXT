import { useMemo, useState } from "react";
import { useIncremental } from "../lib/incremental";
import { createPortal } from "react-dom";
import EntryCard from "./EntryCard";
import { POWER_CATEGORIES, powerCategory, type PowerCategoryKey } from "../lib/colors";
import { classPowerIds, racePowerIds } from "./candidates";
import { baseClassName, zhName } from "./character";
import type { Entry } from "../data/types";
import { DeepSearchField, DeepSearchInput, matchByName, matchDeep } from "./DeepSearch";
import { useIsMobile } from "../lib/media";
import { PickerFilterBar, PickerFilterSheet, PickerSwitchRow, useListScrollReset } from "./PickerFilters";

const LEVEL_MODES = [
  { key: "current", label: "当前及以下" },
  { key: "range", label: "指定等级" },
  { key: "all", label: "全部等级" },
] as const;

interface Props {
  entries: Entry[];
  loading?: boolean;
  relations: { powerByGrantedBy: Record<string, string[]> };
  classEntry?: Entry;
  classEntry2?: Entry;
  raceEntry?: Entry;
  /** 已选典范之道：它提供的威能作为「典范之道」来源，供选择池型典范手选 */
  pathEntry?: Entry;
  pathPowerIds?: Set<string>;
  /** 该来源池的显示名（典范之道 / 传奇天命），默认「典范之道」 */
  poolLabel?: string;
  category: PowerCategoryKey;
  currentLevel: number;
  fixedLevel?: number; // 指定该空位应填充的威能等级（由升级表推导）；提供时强制只显示该等级
  currentId?: string;
  onSelect: (id: string) => void;
  onClear?: () => void;
  onClose: () => void;
}

function lv(e: Entry): number {
  return parseInt(String(e.level ?? "0"), 10) || 0;
}

export default function PowerSlotPicker({ entries, loading, relations, classEntry, classEntry2, raceEntry, pathEntry, pathPowerIds, poolLabel = "典范之道", category, currentLevel, fixedLevel, currentId, onSelect, onClear, onClose }: Props) {
  // 手机端：筛选收进底部卡片，顶部只留搜索 + 类别一行（见 PickerFilters.tsx 的说明）
  const mobile = useIsMobile();
  const [filterSheet, setFilterSheet] = useState(false);
  // 典范/传奇槽位：等级已由升级表锁定，类别也随槽位定死（不再允许切到随意/辅助等）
  const lockCategory = fixedLevel !== undefined;
  const hasPath = !!pathEntry && !!pathPowerIds && pathPowerIds.size > 0;
  const [cat, setCat] = useState<PowerCategoryKey>(category);
  // 空位等级已由升级表推导时，锁定「指定等级」模式并固定为该等级
  const [minLevel, setMinLevel] = useState(fixedLevel ?? Math.max(1, currentLevel));
  const [maxLevel, setMaxLevel] = useState(fixedLevel ?? Math.max(1, currentLevel));
  const [levelMode, setLevelMode] = useState<"current" | "range" | "all">(fixedLevel !== undefined ? "range" : "current");
  const [sourceMode, setSourceMode] = useState<"default" | "class" | "class1" | "class2" | "race" | "path" | "all">(hasPath ? "path" : "default");
  const [query, setQuery] = useState("");
  const [deep, setDeep] = useState(false); // 全文搜索开关

  const conf = POWER_CATEGORIES.find((c) => c.key === cat);

  // 来源集合走 sheet/candidates 的同源实现（AI 车卡也用这一份，避免两边规则分叉）
  // 混职：合并两个职业（含基础职业名/全名/id 的授予表）
  const classIds = useMemo(() => classPowerIds([classEntry, classEntry2], relations), [classEntry, classEntry2, relations]);

  // 混职：两个职业各自的授予集合，供「来源」按单个职业筛选（如 刺客 / 炽念使 分开看）
  const hybrid = !!classEntry && !!classEntry2;
  const classIds1 = useMemo(() => (hybrid ? classPowerIds([classEntry], relations) : null), [hybrid, classEntry, relations]);
  const classIds2 = useMemo(() => (hybrid ? classPowerIds([classEntry2], relations) : null), [hybrid, classEntry2, relations]);
  const className1 = hybrid ? zhName(baseClassName(classEntry!.name)) : "";
  const className2 = hybrid ? zhName(baseClassName(classEntry2!.name)) : "";

  const raceIds = useMemo(() => racePowerIds(raceEntry, relations), [raceEntry, relations]);

  const hasSourceFilter = !!classIds || !!raceIds;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries
      .filter((p) => {
        if (powerCategory(p.usage, p.powerKind) !== cat) return false;
        const level = lv(p);
        if (levelMode === "current" && level > currentLevel) return false;
        if (levelMode === "range" && (level < minLevel || level > maxLevel)) return false;
        if (sourceMode === "path") {
          if (!pathPowerIds || !pathPowerIds.has(p.id)) return false;
        } else if (sourceMode !== "all") {
          const inClass = classIds ? classIds.has(p.id) : false;
          const inRace = raceIds ? raceIds.has(p.id) : false;
          if (sourceMode === "class" && !inClass) return false;
          if (sourceMode === "class1" && !classIds1?.has(p.id)) return false;
          if (sourceMode === "class2" && !classIds2?.has(p.id)) return false;
          if (sourceMode === "race" && !inRace) return false;
          if (sourceMode === "default") {
            const wantClass = !!classIds;
            const wantRace = !!raceIds;
            if (wantClass && wantRace && !inClass && !inRace) return false;
            if (wantClass && !wantRace && !inClass) return false;
            if (!wantClass && wantRace && !inRace) return false;
          }
        }
        if (q && !(deep ? matchDeep(p, q) : matchByName(p, q))) return false;
        return true;
      })
      .sort((a, b) => lv(a) - lv(b));
  }, [entries, cat, levelMode, minLevel, maxLevel, currentLevel, sourceMode, classIds, classIds1, classIds2, raceIds, pathPowerIds, query, deep]);


  const { visible, sentinelRef, done } = useIncremental(filtered, 90);
  const listRef = useListScrollReset(filtered);

  // 手机端筛选卡片里的「重置」：回到这个槽位刚打开时的默认筛选
  const defaultSourceMode = hasPath ? "path" : "default";
  const defaultLevelMode = fixedLevel !== undefined ? "range" : "current";
  const activeFilters =
    (sourceMode !== defaultSourceMode ? 1 : 0) +
    (fixedLevel === undefined && levelMode !== defaultLevelMode ? 1 : 0) +
    (deep ? 1 : 0);
  function resetFilters() {
    setSourceMode(defaultSourceMode);
    setLevelMode(defaultLevelMode);
    setMinLevel(fixedLevel ?? Math.max(1, currentLevel));
    setMaxLevel(fixedLevel ?? Math.max(1, currentLevel));
    setDeep(false);
  }

  const categoryChips = lockCategory ? (
    <span className="sf-chip active">{conf?.label ?? "威能"}</span>
  ) : (
    POWER_CATEGORIES.map((c) => (
      <button key={c.key} type="button" className={cat === c.key ? "sf-chip active" : "sf-chip"} onClick={() => setCat(c.key)}>{c.label}</button>
    ))
  );

  const sourceChips = (
    <>
      {hasPath && (
        <button type="button" className={sourceMode === "path" ? "sf-chip active" : "sf-chip"} onClick={() => setSourceMode("path")}>
          {poolLabel}（默认）
        </button>
      )}
      {hasSourceFilter && !hasPath && (
        <button type="button" className={sourceMode === "default" ? "sf-chip active" : "sf-chip"} onClick={() => setSourceMode("default")}>
          {classIds && raceIds ? "职业+种族（默认）" : classIds ? "本职业（默认）" : "种族威能（默认）"}
        </button>
      )}
      {classIds && <button type="button" className={sourceMode === "class" ? "sf-chip active" : "sf-chip"} onClick={() => setSourceMode("class")}>仅职业</button>}
      {hybrid && classIds1 && <button type="button" className={sourceMode === "class1" ? "sf-chip active" : "sf-chip"} title={"只看" + className1 + "的威能"} onClick={() => setSourceMode("class1")}>仅{className1}</button>}
      {hybrid && classIds2 && <button type="button" className={sourceMode === "class2" ? "sf-chip active" : "sf-chip"} title={"只看" + className2 + "的威能"} onClick={() => setSourceMode("class2")}>仅{className2}</button>}
      {raceIds && <button type="button" className={sourceMode === "race" ? "sf-chip active" : "sf-chip"} onClick={() => setSourceMode("race")}>仅种族</button>}
      <button type="button" className={sourceMode === "all" ? "sf-chip active" : "sf-chip"} onClick={() => setSourceMode("all")}>全部</button>
      {!hasSourceFilter && !hasPath && <span className="sf-hint">未选择职业/种族</span>}
    </>
  );

  const levelChips = fixedLevel !== undefined ? (
    <span className="sf-chip active">{fixedLevel}级</span>
  ) : (
    <>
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
    </>
  );

  const cards = (
    <div className="picker-cards" ref={listRef}>
      {loading && entries.length === 0 && <p className="hint">正在加载威能数据…</p>}
      {!loading && visible.map((p) => (
        <button key={p.id} type="button" className={p.id === currentId ? "picker-card selected" : "picker-card"} onClick={() => { onSelect(p.id); onClose(); }}>
          <EntryCard entry={p} />
        </button>
      ))}
      {!loading && filtered.length === 0 && <p className="hint">无匹配威能。</p>}
      {!done && !loading && <div ref={sentinelRef} className="incremental-sentinel">滚动加载更多…</div>}
    </div>
  );

  return createPortal(
    <div className="picker-overlay" onClick={onClose}>
      <div className={"picker-dialog" + (mobile ? " mobile-full-dialog" : "")} onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <span className="picker-title">选择{fixedLevel !== undefined ? fixedLevel + "级" : ""}{conf?.label ?? "威能"}</span>
          <div className="picker-head-btns">
            {currentId && onClear && <button type="button" className="crop-btn" onClick={() => { onClear(); onClose(); }}>清空槽位</button>}
            <button type="button" className="crop-btn" onClick={onClose}>关闭</button>
          </div>
        </div>
        {mobile ? <>
          {/* 手机端（MD3 compact）：整屏选卡弹窗，顶部只剩 搜索 → 类别 → 筛选/条数 三行 */}
          <DeepSearchInput value={query} onChange={setQuery} />
          {!lockCategory && <div className="slot-filter-row slot-filter-row-scroll" role="group" aria-label="类别">{categoryChips}</div>}
          <PickerFilterBar count={filtered.length} active={activeFilters} onOpen={() => setFilterSheet(true)} />
          {cards}
          <PickerFilterSheet open={filterSheet} onClose={() => setFilterSheet(false)} onReset={resetFilters}>
            <div className="slot-filter-row"><span className="sf-label">来源</span>{sourceChips}</div>
            <div className="slot-filter-row"><span className="sf-label">等级</span>{levelChips}</div>
            <PickerSwitchRow label="全文搜索" checked={deep} onChange={() => setDeep((d) => !d)} />
          </PickerFilterSheet>
        </> : <>
          <div className="slot-filter">
            <div className="slot-filter-row">
              <span className="sf-label">类别</span>
              {categoryChips}
            </div>
            <div className="slot-filter-row">
              <span className="sf-label">来源</span>
              {sourceChips}
            </div>
            <div className="slot-filter-row">
              <span className="sf-label">等级</span>
              {levelChips}
            </div>
          </div>
          <DeepSearchField value={query} deep={deep} onChange={setQuery} onToggleDeep={() => setDeep((d) => !d)} />
          <div className="meta">显示 {filtered.length} 条</div>
          {cards}
        </>}
      </div>
    </div>,
    document.body
  );
}

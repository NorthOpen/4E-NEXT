import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ABILITY_LABELS, ABILITY_KEYS } from "./character";
import type { Entry } from "../data/types";
import { useIncremental } from "../lib/incremental";
import { DeepSearchField, DeepSearchInput, matchByName, matchDeep } from "./DeepSearch";
import { checkPrereq, matchedSupport, type PrereqCtx } from "./prereq";
import { useIsMobile } from "../lib/media";
import { PickerFilterBar, PickerFilterSheet, PickerSwitchRow, useListScrollReset } from "./PickerFilters";

interface Props {
  title: string;
  entries: Entry[];
  loading?: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onClear?: () => void; // 提供时在头部显示「清除选择」按钮（仅在已选择时）
  renderSub?: (e: Entry) => string | undefined;
  abilityFilter?: boolean;
  /** 前提判定上下文（传了才按前提过滤：明确不满足的隐藏，无法核对的保留并标注） */
  prereq?: PrereqCtx;
}

// 种族属性增益是否包含指定属性（abilityTwo 为「或」列表）
function raceGrants(entry: Entry, ability: string): boolean {
  if (entry.abilityOne === ability) return true;
  const two = (entry.abilityTwo ?? "").split(/或|\//).map((s) => s.trim());
  return two.includes(ability);
}

export default function PickerModal({ title, entries, loading, selectedId, onSelect, onClose, onClear, renderSub, abilityFilter, prereq }: Props) {
  const [query, setQuery] = useState("");
  const [deep, setDeep] = useState(false); // 全文搜索开关
  const [abilFilter, setAbilFilter] = useState<string[]>([]);
  const [ignorePrereq, setIgnorePrereq] = useState(false); // 无视前提：显示被前提过滤掉的条目

  function toggleAbility(a: string) {
    setAbilFilter((sel) => {
      if (sel.includes(a)) return sel.filter((x) => x !== a);
      if (sel.length >= 2) return sel; // 已选两个，提示用户取消一个
      return [...sel, a];
    });
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (abilFilter.length > 0 && !abilFilter.every((a) => raceGrants(e, a))) return false;
      if (prereq && !ignorePrereq && checkPrereq(e.prerequisite ?? "", prereq) === "blocked") return false;
      if (q && !(deep ? matchDeep(e, q) : matchByName(e, q))) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, query, deep, abilFilter, prereq, ignorePrereq]);

  const { visible, sentinelRef, done } = useIncremental(filtered, 80);
  const listRef = useListScrollReset(filtered);
  // 手机端：整屏选卡弹窗；属性 / 前提 / 全文搜索进「筛选设置」底部卡片
  const mobile = useIsMobile();
  const [filterSheet, setFilterSheet] = useState(false);
  const activeFilters = (abilFilter.length ? 1 : 0) + (deep ? 1 : 0) + (ignorePrereq ? 1 : 0);
  function resetFilters() {
    setAbilFilter([]);
    setDeep(false);
    setIgnorePrereq(false);
  }
  const abilityChips = ABILITY_KEYS.map((k) => (
    <button key={k} type="button" className={abilFilter.includes(ABILITY_LABELS[k].zh) ? "sf-chip active" : "sf-chip"} onClick={() => toggleAbility(ABILITY_LABELS[k].zh)}>
      {ABILITY_LABELS[k].zh}
    </button>
  ));
  const table = (
    <div className="picker-table" ref={listRef}>
      {loading && entries.length === 0 && <p className="hint">正在加载数据…</p>}
      {!loading && visible.map((e) => {
        const verdict = prereq ? checkPrereq(e.prerequisite ?? "", prereq) : "ok";
        const support = prereq ? matchedSupport(e.prerequisite ?? "", prereq) : [];
        return (
          <button key={e.id} type="button" className={e.id === selectedId ? "picker-row selected" : "picker-row"} onClick={() => { onSelect(e.id); onClose(); }}>
            <span className="picker-row-name">{e.name}{e.nameEn ? " " + e.nameEn : ""}</span>
            {renderSub && <span className="picker-row-sub">{renderSub(e)}</span>}
            {support.length > 0 && <span className="picker-row-sub">来源：{support.join(" / ")}</span>}
            {verdict === "confirm" && <span className="picker-row-sub">前提需自行确认</span>}
            {ignorePrereq && verdict === "blocked" && <span className="picker-row-sub picker-row-warn">前提不满足</span>}
          </button>
        );
      })}
      {!done && <div ref={sentinelRef} className="incremental-sentinel">滚动加载更多…</div>}
      {filtered.length === 0 && <p className="hint">无匹配条目。</p>}
    </div>
  );
  return createPortal(
    <div className="picker-overlay" onClick={onClose}>
      <div className={"picker-dialog" + (mobile ? " mobile-full-dialog" : "")} onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <span className="picker-title">{title}</span>
          <div className="picker-head-btns">
            {onClear && selectedId && (
              <button type="button" className="crop-btn" onClick={() => { onClear(); onClose(); }}>清除选择</button>
            )}
            <button type="button" className="crop-btn" onClick={onClose}>关闭</button>
          </div>
        </div>
        {mobile ? <>
          <DeepSearchInput value={query} onChange={setQuery} />
          <PickerFilterBar count={filtered.length} active={activeFilters} onOpen={() => setFilterSheet(true)} />
          {table}
          <PickerFilterSheet open={filterSheet} onClose={() => setFilterSheet(false)} onReset={resetFilters}>
            {abilityFilter && (
              <div className="slot-filter-row">
                <span className="sf-label">属性</span>
                {abilityChips}
              </div>
            )}
            {prereq && <PickerSwitchRow label="无视前提" checked={ignorePrereq} onChange={() => setIgnorePrereq((v) => !v)} />}
            <PickerSwitchRow label="全文搜索" checked={deep} onChange={() => setDeep((d) => !d)} />
          </PickerFilterSheet>
        </> : <>
          {abilityFilter && (
            <div className="slot-filter">
              <div className="slot-filter-row">
                <span className="sf-label">属性筛选</span>
                {abilityChips}
              </div>
              <div className="slot-filter-row">
                <span className="sf-hint">
                  {abilFilter.length === 2 ? "最多只能同时选择两个属性，点击已选属性可取消一个" : abilFilter.length === 1 ? "已选「" + abilFilter[0] + "」，可再选一个（共两个）" : "点选一至两个属性，筛选可获得对应属性增益的种族"}
                </span>
              </div>
            </div>
          )}
          <DeepSearchField
            value={query}
            deep={deep}
            onChange={setQuery}
            onToggleDeep={() => setDeep((d) => !d)}
            extra={
              prereq ? (
                <div
                  className={"deep-search-toggle" + (ignorePrereq ? " active" : "")}
                  title={ignorePrereq ? "已显示全部条目（包括不满足前提的）；点击恢复按前提过滤" : "显示被前提过滤掉的条目，选不选由你自行判断"}
                >
                  <span className="deep-search-label">无视前提</span>
                  <label className="deep-search-switch">
                    <input type="checkbox" checked={ignorePrereq} onChange={() => setIgnorePrereq((v) => !v)} />
                    <span className="deep-search-slider" />
                  </label>
                </div>
              ) : undefined
            }
          />
          {table}
        </>}
      </div>
    </div>,
    document.body
  );
}

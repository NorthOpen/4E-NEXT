import { useEffect, useRef } from "react";
import { ABILITY_LABELS, type AbilityKey } from "./character";
import SheetDialog from "../components/SheetDialog";
import {
  ABILITY_CAP,
  ABILITY_KEYS,
  abilityGrowthTiers,
  deriveAbilityScores,
  growthSummary,
  normAbilityGrowth,
  type AbilityGrowth,
  type GrowthTier,
} from "./leveling";

/**
 * 升级增值管理（MD3 对话框）。
 *
 * 一行一个会赋予属性提升的等级：
 * - 已解锁的「两个 +1」：点选两项，改动立即写回成长记录并重算属性；
 * - 「全部 +1」：规则自动生效，只展示；
 * - 未解锁：整行黑色、锁定，不可调整。
 *
 * 不写说明文案：等级、类型、计数、选中态本身承担全部解释。
 */

const TIER_GROUPS: { title: string; from: number; to: number }[] = [
  { title: "英雄层", from: 1, to: 10 },
  { title: "典范层", from: 11, to: 20 },
  { title: "传奇层", from: 21, to: 30 },
];

export interface AbilityGrowthDialogProps {
  /** 当前角色等级（决定哪些等级已解锁） */
  level: number;
  /** 购点基础值（不含成长） */
  base: Record<AbilityKey, number>;
  growth: AbilityGrowth;
  /** 渲染模式 / 只读时关闭一切编辑 */
  editable: boolean;
  /** 切换某级的一项属性（父级用函数式更新合并，避免连点时互相覆盖） */
  onToggle: (level: number, key: AbilityKey) => void;
  onClose: () => void;
}

export default function AbilityGrowthDialog({
  level,
  base,
  growth,
  editable,
  onToggle,
  onClose,
}: AbilityGrowthDialogProps) {
  const tiers = abilityGrowthTiers();
  const normalized = normAbilityGrowth(growth);
  // 当前最终值（已含全部已生效成长）：用于判断属性是否已达上限 30
  const scores = deriveAbilityScores(base, normalized, level);
  const summary = growthSummary(normalized, level);
  const pct = summary.expected > 0 ? Math.round((summary.assigned / summary.expected) * 100) : 0;
  // md-dialog 默认聚焦第一个可交互元素（首个属性块），打开时会像被选中。
  // 把初始焦点放到第一个分节标题上，属性块只在用户 Tab / 点击后才获得焦点。
  const startRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => startRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, []);

  function toggle(tier: GrowthTier, k: AbilityKey) {
    if (!editable || tier.kind !== "two" || tier.level > level) return;
    const picks = normalized[tier.level] ?? [];
    if (!picks.includes(k)) {
      // 校验：每级最多两项、同一项不能重复；已达上限 30 的属性不能再加点
      if (picks.length >= 2 || scores[k] >= ABILITY_CAP) return;
    }
    onToggle(tier.level, k);
  }

  const row = (tier: GrowthTier) => {
    const unlocked = tier.level <= level;
    const isTwo = tier.kind === "two";
    const picks = isTwo ? (normalized[tier.level] ?? []) : ABILITY_KEYS;
    const state = !unlocked ? "lock" : isTwo ? picks.length + "/2" : "check";

    return (
      <div
        key={tier.level}
        className={"ag-row" + (unlocked ? "" : " locked") + (isTwo ? "" : " auto")}
        data-level={tier.level}
      >
        <div className="ag-row-meta">
          <span className="ag-lv">{tier.level}</span>
          <span className="ag-kind">{tier.label}</span>
          <span
            className={"ag-state" + (unlocked ? (isTwo && picks.length < 2 ? " pending" : "") : " locked")}
            aria-label={!unlocked ? "未解锁" : isTwo ? picks.length + " / 2" : "自动生效"}
          >
            {state === "lock" || state === "check" ? (
              <span className="material-symbols-outlined" aria-hidden="true">{state}</span>
            ) : (
              state
            )}
          </span>
        </div>
        <div className="ag-chips" role="group" aria-label={tier.level + " 级属性成长"}>
          {ABILITY_KEYS.map((k) => {
            const selected = picks.includes(k);
            const atCap = scores[k] >= ABILITY_CAP && !selected;
            const disabled = !editable || !unlocked || !isTwo || atCap;
            const label = ABILITY_LABELS[k].zh;
            const title = !unlocked
              ? tier.level + " 级尚未解锁"
              : !isTwo
                ? "「全部 +1」由规则自动生效"
                : atCap
                  ? label + "已达上限 " + ABILITY_CAP
                  : (selected ? "取消 " : "点选 ") + label + " +1";
            const content = (
              <>
                <span className="ag-chip-name">{label}</span>
                <span className="ag-chip-val">{scores[k]}</span>
              </>
            );
            if (!isTwo) {
              return (
                <span key={k} className="ag-chip static on" title={title}>
                  {content}
                </span>
              );
            }
            return (
              <button
                key={k}
                type="button"
                className={"ag-chip" + (selected ? " on" : "") + (atCap ? " capped" : "")}
                aria-pressed={selected}
                aria-label={title}
                disabled={disabled}
                onClick={() => toggle(tier, k)}
              >
                {content}
                {selected ? <span className="ag-chip-mark material-symbols-outlined" aria-hidden="true">check</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <SheetDialog open headline="升级增值管理" sub={"当前 " + level + " 级"} extraClass="sheet-dialog-growth" onClose={onClose}>
      {summary.expected > 0 && (
        <div
          className="ag-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={summary.expected}
          aria-valuenow={summary.assigned}
          aria-label="等级成长点分配进度"
        >
          <div className="ag-progress-head">
            <span className="ag-progress-count">
              {summary.assigned}
              <span className="ag-progress-total"> / {summary.expected}</span>
            </span>
            {summary.pending > 0 ? (
              <span className="ag-progress-pending" aria-label={"待分配 " + summary.pending + " 点"}>{summary.pending}</span>
            ) : (
              <span className="material-symbols-outlined ag-progress-done" aria-hidden="true">check</span>
            )}
          </div>
          <div className={"ag-progress-track" + (summary.pending > 0 ? " has-pending" : "")}>
            <div className="ag-progress-fill" style={{ width: pct + "%" }} />
          </div>
        </div>
      )}

      {TIER_GROUPS.map((group) => {
        const rows = tiers.filter((t) => t.level >= group.from && t.level <= group.to);
        if (rows.length === 0) return null;
        return (
          <section className="ag-section" key={group.title} aria-label={group.title}>
            <div className="ag-section-head">
              <span
                className="ag-section-title"
                tabIndex={group.title === TIER_GROUPS[0].title ? -1 : undefined}
                ref={group.title === TIER_GROUPS[0].title ? startRef : undefined}
              >
                {group.title}
              </span>
              <span className="ag-section-line" aria-hidden="true" />
            </div>
            <div className="ag-list">{rows.map(row)}</div>
          </section>
        );
      })}
    </SheetDialog>
  );
}

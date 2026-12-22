// 生命板块里的「抗力与豁免」分栏：外面只放两行简略胶囊，点开在对话框里逐条编辑。
//
// 数据是 Character.resistances / Character.saveBonuses —— 人物页生命板块、文字导出
// 与（后续的）速览页读的都是这一份，不存在第二份副本；这里不做任何数值推导，
// 「火焰抗力 5」「对毒素的豁免 +5」都由玩家按桌面上的实际效果手记（见 sheet/character.ts 的说明）。
//
// 版式约束：这一栏挂在「生命」板块末尾（额外生命值下面），双栏时整列只有 ~200px 宽，
// 所以外面只放「标签 + 可换行的胶囊」，逐条编辑全部收进对话框：
//   抗力  火焰 5 · 寒冰 10
//   豁免  毒素 +5
// 对话框里一条一行（类型 / 值 / 删除），下面是「添加」与 4E 标准十种伤害类型的快捷胶囊 ——
// 桌面上临时记一条，点两下就完事，不用在窄格子里抠键盘。
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import {
  RESIST_TYPES,
  fmtResist,
  fmtSaveBonus,
  type Character,
  type ResistEntry,
  type SaveEntry,
} from "../sheet/character";
import { AssistChip, ChipSet, Divider, FilledButton, IconButton } from "./md";
import SheetDialog from "./SheetDialog";

/** 新增抗力的缺省减免值：4E 里最常见的抗力档位（5 / 10 / 15 三档里的第一档）。 */
const RESIST_DEFAULT = 5;
/** 新增豁免的缺省加值：4E 种族 / 物品给出的小额豁免加值多为 +2。 */
const SAVE_DEFAULT = 2;

function fmtMod(n: number): string {
  return n >= 0 ? "+" + n : String(n);
}

/** 输入框取整并夹到区间内：清空输入框时回退到 0，而不是让 NaN 落进存档。 */
function clampInt(value: string, lo: number, hi: number): number {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return 0;
  return Math.max(lo, Math.min(hi, n));
}

/**
 * 简略展示：两行胶囊（抗力 / 豁免），空的显示「—」。
 * 单独导出来，速览页以后要用同一块「简略版本」，不必抄一份渲染逻辑。
 *
 * 没有类型 / 对象的条目是编辑中的草稿（对话框关掉时会清掉），这里不显示 ——
 * 否则「其他 5」这种没头没尾的胶囊会跟着出现。
 */
export function ResistSaveRows(props: { resists: ResistEntry[]; saves: SaveEntry[] }) {
  const resists = props.resists.filter((r) => r.type.trim() !== "");
  const saves = props.saves.filter((s) => s.label.trim() !== "");
  return (
    <div className="rs-rows">
      <div className="rs-row">
        <span className="rs-key">抗力</span>
        <div className="rs-tags">
          {resists.length === 0 ? (
            <span className="rs-none">—</span>
          ) : (
            resists.map((r, i) => (
              <span key={i} className="rs-pill" title={"伤害抗力：" + fmtResist(r)}>
                <span className="rs-pill-k">{r.type}</span>
                <b>{r.value}</b>
              </span>
            ))
          )}
        </div>
      </div>
      <div className="rs-row">
        <span className="rs-key">豁免</span>
        <div className="rs-tags">
          {saves.length === 0 ? (
            <span className="rs-none">—</span>
          ) : (
            saves.map((s, i) => (
              <span key={i} className="rs-pill save" title={"豁免检定：" + fmtSaveBonus(s)}>
                <span className="rs-pill-k">{s.label}</span>
                <b>{fmtMod(s.value)}</b>
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface Props {
  char: Character;
  setChar: Dispatch<SetStateAction<Character>>;
}

/** 生命板块的这一栏：标题行 + 简略展示 + 编辑对话框（数据直接写回人物卡，随卡自动保存）。 */
export default function ResistSavePanel({ char, setChar }: Props) {
  const [open, setOpen] = useState(false);
  const resists = char.resistances ?? [];
  const saves = char.saveBonuses ?? [];
  return (
    <>
      <section className="rs-panel">
        <div className="rs-head">
          <span className="rs-title">抗力与豁免</span>
          <button
            type="button"
            className="def-detail-btn"
            onClick={() => setOpen(true)}
            title="点开编辑抗力与豁免记录"
            aria-haspopup="dialog"
          >
            {/* 撑大命中范围（手机手指标不中 20dp 的胶囊），不改变外观 */}
            <span className="rs-edit-hit" aria-hidden="true" />
            编辑
          </button>
        </div>
        <ResistSaveRows resists={resists} saves={saves} />
      </section>
      <ResistSaveEditor
        open={open}
        resists={resists}
        saves={saves}
        onChangeResists={(next) => setChar((p) => ({ ...p, resistances: next }))}
        onChangeSaves={(next) => setChar((p) => ({ ...p, saveBonuses: next }))}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/**
 * 编辑对话框：抗力一组「一行一条 + 添加 + 标准伤害类型快捷胶囊」，豁免一组「一行一条 + 添加」。
 *
 * 受控组件：调用方只管 open 状态，这里负责内容、写回与关闭时清草稿 ——
 * 编辑动作集中在人物页这一处，速览页只读展示同一份数据（见 overview/GlanceVitals）。
 *
 * 编辑即时写回（与人物页其它输入框一致，App 侧 400ms 防抖落盘），所以没有「保存 / 取消」，
 * 只有「完成」——关掉就是结束编辑，不存在丢掉一屏修改的可能。
 */
function ResistSaveEditor(props: {
  open: boolean;
  resists: ResistEntry[];
  saves: SaveEntry[];
  onChangeResists: (next: ResistEntry[]) => void;
  onChangeSaves: (next: SaveEntry[]) => void;
  onClose: () => void;
}) {
  const { open, resists, saves, onChangeResists, onChangeSaves, onClose } = props;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // 刚添加的那一行要在下一帧拿到焦点：kind + 下标 + 落到哪个输入框（类型已预填时直接跳到数值）。
  const pendingFocus = useRef<{ kind: "resist" | "save"; index: number; field: "name" | "value" } | null>(null);

  // 关闭（「完成」/ 点遮罩 / Esc）时清掉「加了行却没填类型」的草稿：
  // 它在两页的简略展示里都不显示，留着只会让存档里多两条空记录。
  // 放在关闭这一步而不是每次输入时 —— 输入到一半不能被中途抹掉。
  const close = () => {
    const draftResists = resists.some((r) => !r.type.trim());
    const draftSaves = saves.some((s) => !s.label.trim());
    if (draftResists) onChangeResists(resists.filter((r) => r.type.trim() !== ""));
    if (draftSaves) onChangeSaves(saves.filter((s) => s.label.trim() !== ""));
    onClose();
  };

  // 打开时把焦点交给内容容器本身。
  // md-dialog 打开后会聚焦第一个可聚焦子元素，空态时那是「添加抗力」胶囊 ——
  // 焦点环画在胶囊 shadow DOM 里的 <button> 上，外面的 CSS 改不到，一打开就顶着一圈粗黑框。
  // 给容器标 autofocus（md-dialog 会优先聚焦它）后视觉上什么都不会出现，Tab 依旧从第一项开始。
  useLayoutEffect(() => {
    if (!open) return;
    bodyRef.current?.setAttribute("autofocus", "");
  }, [open]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const input = bodyRef.current?.querySelector<HTMLInputElement>(
      `input[data-rs="${target.kind}"][data-rs-i="${target.index}"][data-rs-f="${target.field}"]`,
    );
    input?.focus();
    input?.select();
  });

  const patchResist = (index: number, patch: Partial<ResistEntry>) =>
    onChangeResists(resists.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const addResist = (type = "") => {
    pendingFocus.current = { kind: "resist", index: resists.length, field: type ? "value" : "name" };
    onChangeResists([...resists, { type, value: RESIST_DEFAULT }]);
  };
  const patchSave = (index: number, patch: Partial<SaveEntry>) =>
    onChangeSaves(saves.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const addSave = () => {
    pendingFocus.current = { kind: "save", index: saves.length, field: "name" };
    onChangeSaves([...saves, { label: "", value: SAVE_DEFAULT }]);
  };

  // 快捷胶囊只给「还没有记录」的类型：同类型抗力在 4E 里不叠加，重复的入口只会多出两行一样的胶囊。
  const quickResists = RESIST_TYPES.filter((t) => !resists.some((r) => r.type === t));

  if (!open) return null;

  return createPortal(
    <SheetDialog
      open
      headline="抗力与豁免"
      sub="生命板块 · 自动保存"
      extraClass="rs-dialog"
      noCloseButton
      onClose={close}
      actions={<FilledButton onClick={close}>完成</FilledButton>}
    >
      <div className="rs-ed" ref={bodyRef} tabIndex={-1}>
        <section className="rs-ed-sec">
          <div className="rs-ed-head">
            <span className="rs-ed-title">抗力</span>
            <span className="rs-ed-hint">伤害类型 → 减免值</span>
          </div>
          <div className="rs-ed-list">
            {resists.length === 0 && <div className="rs-ed-empty">暂无抗力记录</div>}
            {resists.map((r, i) => (
              <div className="rs-ed-row" key={i}>
                <input
                  className="rs-in rs-in-name"
                  data-rs="resist"
                  data-rs-i={i}
                  data-rs-f="name"
                  value={r.type}
                  placeholder="伤害类型，如「火焰」"
                  maxLength={12}
                  aria-label={"第 " + (i + 1) + " 条抗力的伤害类型"}
                  onChange={(e) => patchResist(i, { type: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addResist();
                    }
                  }}
                />
                <input
                  className="rs-in rs-in-val"
                  data-rs="resist"
                  data-rs-i={i}
                  data-rs-f="value"
                  type="number"
                  min={0}
                  max={999}
                  inputMode="numeric"
                  value={r.value}
                  title="减免的生命值（≥0）"
                  aria-label={"第 " + (i + 1) + " 条抗力的减免值"}
                  onChange={(e) => patchResist(i, { value: clampInt(e.target.value, 0, 999) })}
                />
                <IconButton
                  className="rs-del"
                  aria-label={"删除第 " + (i + 1) + " 条抗力"}
                  title="删除该抗力"
                  onClick={() => onChangeResists(resists.filter((_, idx) => idx !== i))}
                >
                  <span className="material-symbols-outlined">delete</span>
                </IconButton>
              </div>
            ))}
          </div>
          <div className="rs-ed-actions">
            <AssistChip className="rs-add" title="添加一条抗力" onClick={() => addResist()}>
              <span slot="icon" className="material-symbols-outlined">add</span>
              添加抗力
            </AssistChip>
          </div>
          {quickResists.length > 0 && (
            <div className="rs-quick">
              <span className="rs-quick-label">常用</span>
              <ChipSet>
                {quickResists.map((t) => (
                  <AssistChip key={t} className="rs-quick-chip" title={"添加「" + t + "」抗力"} onClick={() => addResist(t)}>
                    {t}
                  </AssistChip>
                ))}
              </ChipSet>
            </div>
          )}
        </section>

        <Divider />

        <section className="rs-ed-sec">
          <div className="rs-ed-head">
            <span className="rs-ed-title">豁免</span>
            <span className="rs-ed-hint">对抗对象 → 加值</span>
          </div>
          <div className="rs-ed-list">
            {saves.length === 0 && <div className="rs-ed-empty">暂无豁免记录</div>}
            {saves.map((s, i) => (
              <div className="rs-ed-row" key={i}>
                <input
                  className="rs-in rs-in-name"
                  data-rs="save"
                  data-rs-i={i}
                  data-rs-f="name"
                  value={s.label}
                  placeholder="对抗对象，如「毒素」"
                  maxLength={12}
                  aria-label={"第 " + (i + 1) + " 条豁免的对抗对象"}
                  onChange={(e) => patchSave(i, { label: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSave();
                    }
                  }}
                />
                <input
                  className="rs-in rs-in-val"
                  data-rs="save"
                  data-rs-i={i}
                  data-rs-f="value"
                  type="number"
                  min={-99}
                  max={99}
                  inputMode="numeric"
                  value={s.value}
                  title="豁免检定加值（可为负）"
                  aria-label={"第 " + (i + 1) + " 条豁免的加值"}
                  onChange={(e) => patchSave(i, { value: clampInt(e.target.value, -99, 99) })}
                />
                <IconButton
                  className="rs-del"
                  aria-label={"删除第 " + (i + 1) + " 条豁免"}
                  title="删除该豁免"
                  onClick={() => onChangeSaves(saves.filter((_, idx) => idx !== i))}
                >
                  <span className="material-symbols-outlined">delete</span>
                </IconButton>
              </div>
            ))}
          </div>
          <div className="rs-ed-actions">
            <AssistChip className="rs-add" title="添加一条豁免" onClick={() => addSave()}>
              <span slot="icon" className="material-symbols-outlined">add</span>
              添加豁免
            </AssistChip>
          </div>
          {/* 豁免没有「常用」胶囊：4E 没有统一的豁免对象表（对抗什么写在种族 / 专长 / 物品的正文里），
              列一排猜出来的选项反而会诱导玩家往里塞不存在的条目。 */}
        </section>
      </div>
    </SheetDialog>,
    document.body,
  );
}

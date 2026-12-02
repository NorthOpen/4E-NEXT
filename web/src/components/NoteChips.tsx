// 备注胶囊：玩家自己写下的短条记录（当前条件、临时加值、DM 的现场裁定……）。
//
// 速览页与人物页共用这一块 —— 两边读写的都是 Character.glanceNotes，同一份数组：
// 哪一页添加 / 修改 / 删除，另一页立刻看到同样的内容，不存在两份副本需要对齐。
// 每条备注是一枚 MD3 input chip（自带删除按钮），末尾「添加备注」是 assist chip；
// 胶囊的形状、描边、状态层都由官方组件负责，这里只管数据与编辑对话框。
//
// 空态不写说明文字：末尾那枚「＋ 添加备注」胶囊本身就是动作入口，版面自己说话。
// 短休 / 长休也不会清空它：休息清的是规则上的临时状态，备注是玩家自己写下的东西。
import { useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import type { Character } from "../sheet/character";
import { AssistChip, ChipSet, FilledButton, InputChip, OutlinedTextField, TextButton } from "./md";
import SheetDialog from "./SheetDialog";

interface Props {
  char: Character;
  setChar: Dispatch<SetStateAction<Character>>;
}

export default function NoteChips({ char, setChar }: Props) {
  const notes = char.glanceNotes ?? [];
  // null = 没在编辑；index -1 = 新建，其余为要编辑的那条
  const [draft, setDraft] = useState<{ index: number; text: string } | null>(null);

  function commit() {
    if (!draft) return;
    const value = draft.text.trim();
    if (value) {
      setChar((p) => {
        const list = p.glanceNotes ?? [];
        const next = draft.index < 0 ? [...list, value] : list.map((n, i) => (i === draft.index ? value : n));
        return { ...p, glanceNotes: next };
      });
    }
    setDraft(null);
  }

  function remove(index: number) {
    setChar((p) => ({ ...p, glanceNotes: (p.glanceNotes ?? []).filter((_, i) => i !== index) }));
  }

  return (
    <>
      <ChipSet className="note-chips">
        {notes.map((note, i) => (
          <InputChip
            key={i}
            label={note}
            title={note}
            // 组件自带的删除按钮默认按英文「Remove <内容>」播报，这里换成中文（aria-label-remove 原样生效）
            ariaLabelRemove={"删除备注：" + note}
            onRemove={(e) => {
              // md-input-chip 收到 remove 事件后默认会自己 this.remove() 摘掉节点；
              // 这里是 React 受控列表，阻止默认动作、交给 state 删，否则两边各删一个、会多掉一条。
              e.preventDefault();
              remove(i);
            }}
            onClick={() => setDraft({ index: i, text: note })}
          />
        ))}
        <AssistChip className="note-add" title="添加一条备注" onClick={() => setDraft({ index: -1, text: "" })}>
          <span slot="icon" className="material-symbols-outlined">add</span>
          添加备注
        </AssistChip>
      </ChipSet>

      {draft &&
        createPortal(
          <SheetDialog
            open
            headline={draft.index < 0 ? "添加备注" : "编辑备注"}
            sub="人物卡备注"
            extraClass="note-dialog"
            noCloseButton
            onClose={() => setDraft(null)}
            actions={
              <>
                <TextButton onClick={() => setDraft(null)}>取消</TextButton>
                <FilledButton disabled={!draft.text.trim()} onClick={commit}>
                  {draft.index < 0 ? "添加" : "保存"}
                </FilledButton>
              </>
            }
          >
            <OutlinedTextField
              className="note-edit"
              label="内容"
              value={draft.text}
              placeholder="例如：被震慑（至下回合结束）"
              onInput={(e) => {
                const value = (e.target as unknown as { value: string }).value ?? "";
                setDraft((d) => (d ? { ...d, text: value } : d));
              }}
              // 单行输入，回车即提交（与「添加 / 保存」同一个出口）
              onKeyDown={(e) => {
                if (e.key === "Enter" && draft.text.trim()) {
                  e.preventDefault();
                  commit();
                }
              }}
            />
          </SheetDialog>,
          document.body
        )}
    </>
  );
}

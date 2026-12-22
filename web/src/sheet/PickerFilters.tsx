import { useEffect, useRef, type ReactNode } from "react";
import { FilledTonalButton, TextButton } from "../components/md";
import PreviewSheet from "../components/PreviewSheet";

// 手机端选卡弹窗（威能 / 专长 / 物品 ……）的筛选入口。
//
// 手机竖屏只有 390px 宽：桌面那套「类别 / 来源 / 等级 / 全文搜索」整块摊在弹窗顶部时，
// 光筛选就吃掉半屏，卡片区只剩 274px —— 一张威能卡（约 280–330px）都看不全。
// 按 MD3 的窄屏做法：弹窗用 full-screen dialog，主筛选留一行横向滚动的筛选片，
// 其余筛选收进模态底部卡片（modal bottom sheet）；顶部只剩「搜索 / 主筛选 / 筛选 + 条数」。
// 桌面版继续用原来那套整块铺开的 .slot-filter，不受影响。

/** 筛选/下钻条件变化后把卡片列表滚回顶部：换一组筛选就该从头看，
    否则列表会停在上一组筛选滚到的位置，看起来像「内容没变/不对」。 */
export function useListScrollReset(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = 0; }, [dep]);
  return ref;
}

/** 搜索框下面的一行：左边「筛选」入口（带已选数量），右边「显示 N 条」。 */
export function PickerFilterBar({ count, active, onOpen }: { count: number; active: number; onOpen: () => void }) {
  return (
    <div className="picker-filter-bar">
      <button type="button" className="picker-filter-trigger" aria-haspopup="dialog" onClick={onOpen}>
        <span className="material-symbols-outlined" aria-hidden="true">tune</span>
        <span>筛选设置</span>
        {active > 0 && <span className="picker-filter-badge" aria-label={"已选 " + active + " 项筛选设置"}>{active}</span>}
      </button>
      <span className="picker-filter-count">显示 {count} 条</span>
    </div>
  );
}

/** 底部筛选卡片：内容由调用方给（沿用桌面 .slot-filter-row 的那些筛选片）。 */
export function PickerFilterSheet({
  open,
  onClose,
  onReset,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onReset?: () => void;
  children: ReactNode;
}) {
  return (
    <PreviewSheet open={open} onClose={onClose} title="筛选设置" closeLabel="关闭筛选设置">
      <div className="picker-filter-sheet">
        {children}
        <div className="picker-filter-actions">
          {onReset && <TextButton onClick={onReset}>重置</TextButton>}
          <FilledTonalButton onClick={onClose}>完成</FilledTonalButton>
        </div>
      </div>
    </PreviewSheet>
  );
}

/** 筛选卡片里的一整行开关（整行可点，和桌面那枚小滑块的样式同源）。 */
export function PickerSwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="picker-filter-switch">
      <span className="picker-filter-switch-label">{label}</span>
      <span className="deep-search-switch">
        <input type="checkbox" checked={checked} onChange={onChange} />
        <span className="deep-search-slider" />
      </span>
    </label>
  );
}

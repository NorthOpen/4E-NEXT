import { ChipSet, FilterChip, IconButton, OutlinedTextField } from "./md";

export function BookSearch({ label, value, change, submit }: {
  label: string; value: string; change: (text: string) => void; submit?: () => void;
}) {
  return <OutlinedTextField className="book-search" label={label} value={value}
    onInput={e => change((e.target as HTMLInputElement).value)}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter") submit?.();
      if (e.key === "Escape") change("");
    }}>
    <span slot="leading-icon" aria-hidden="true" className="material-symbols-outlined">search</span>
    {value && <IconButton slot="trailing-icon" aria-label="清空搜索" onClick={() => change("")}>
      <span className="material-symbols-outlined">close</span>
    </IconButton>}
  </OutlinedTextField>;
}

export function BookFilter({ label, options, selected, change }: {
  label: string; options: string[]; selected: number; change: (index: number) => void;
}) {
  return <ChipSet className="book-filter" aria-label={label}>
    {options.map((name, i) => <FilterChip key={name} label={name} selected={i === selected}
      onClick={event => {
        if (selected === i) event.preventDefault();
        else change(i);
      }} />)}
  </ChipSet>;
}

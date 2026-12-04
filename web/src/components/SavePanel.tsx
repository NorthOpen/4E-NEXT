import { useMemo, useRef, useState } from "react";
import { Divider, FilledButton, LinearProgress, Radio, TextButton } from "./md";
import type { ExportFormat } from "../lib/exportImage";
import type { Character } from "../sheet/character";
import type { CharacterExportMode } from "../lib/characterExport";
import { summarizeCharacterResources } from "../lib/characterExport";
import type { TextExportFormat } from "../lib/characterText";
import type { SavedCard } from "../lib/storage";

interface Props {
  cards: SavedCard[];
  activeId: string;
  char: Character;
  /** 切换到某张卡 */
  onSwitch: (id: string) => void;
  /** 把当前编辑内容写回某张卡 */
  onSaveCard: (id: string) => void;
  /** 重命名某张卡 */
  onRename: (id: string, name: string) => void;
  /** 删除某张卡 */
  onDelete: (id: string) => void;
  /** 新建一张空白人物卡 */
  onNewCard: () => void;
  /** 导入 JSON 存档（App 负责解析与校验） */
  onImportFile: (file: File) => void;
  /** 导出当前人物卡为图片 / PDF（App 负责渲染与下载） */
  onExportImage: (format: ExportFormat) => Promise<void>;
  /** 导出当前人物卡的 JSON 存档；full 模式附带资源条目 */
  onExportJson: (mode: CharacterExportMode) => Promise<void>;
  /** 导出当前人物卡为文字文档（Markdown / TXT，App 负责生成与保存） */
  onExportText: (format: TextExportFormat) => Promise<void>;
}

const IMAGE_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "jpg", label: "JPG" },
  { value: "pdf", label: "PDF" },
];

const TEXT_FORMATS: { value: TextExportFormat; label: string }[] = [
  { value: "markdown", label: "Markdown" },
  { value: "txt", label: "TXT" },
];

export default function SavePanel(props: Props) {
  const { cards, activeId, char, onSwitch, onSaveCard, onRename, onDelete, onNewCard, onImportFile, onExportImage, onExportJson, onExportText } = props;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("png");
  const [exporting, setExporting] = useState(false);
  const [textFormat, setTextFormat] = useState<TextExportFormat>("markdown");
  const [textBusy, setTextBusy] = useState(false);
  const [textError, setTextError] = useState("");
  const [jsonMode, setJsonMode] = useState<CharacterExportMode>("standard");
  const [jsonBusy, setJsonBusy] = useState(false);
  const [jsonError, setJsonError] = useState("");
  const importRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => summarizeCharacterResources(char), [char]);

  function confirmRename() {
    const name = renameText.trim();
    if (renamingId && name) onRename(renamingId, name);
    setRenamingId(null);
  }

  async function runExport() {
    setExporting(true);
    try {
      await onExportImage(exportFormat);
    } finally {
      setExporting(false);
    }
  }

  async function runTextExport() {
    setTextBusy(true);
    setTextError("");
    try {
      await onExportText(textFormat);
    } catch (e) {
      setTextError(e instanceof Error ? e.message : "导出失败，请重试。");
    } finally {
      setTextBusy(false);
    }
  }

  function chooseTextFormat(format: TextExportFormat) {
    if (textBusy) return;
    setTextFormat(format);
    setTextError("");
  }

  async function runJsonExport() {
    setJsonBusy(true);
    setJsonError("");
    try {
      await onExportJson(jsonMode);
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : "导出失败，请重试。");
    } finally {
      setJsonBusy(false);
    }
  }

  function chooseMode(mode: CharacterExportMode) {
    if (jsonBusy) return;
    setJsonMode(mode);
    setJsonError("");
  }

  return (
    <div className="dialog-save-layout">
      <div className="dialog-save-list">
        <div className="save-panel-toolbar">
          <span className="save-panel-count">{cards.length} 张人物卡</span>
          <div className="save-panel-actions">
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportFile(f);
                e.target.value = "";
              }}
            />
            <TextButton onClick={() => importRef.current?.click()}>导入存档（.json 文件）</TextButton>
            <TextButton onClick={onNewCard}>新建人物卡</TextButton>
          </div>
        </div>
        <div className="preset-list">
          {cards.map((c) => (
            <div key={c.id} className={c.id === activeId ? "card-row active" : "card-row"}>
              <div className="card-row-main">
                {renamingId === c.id ? (
                  <input
                    className="card-rename-input"
                    value={renameText}
                    autoFocus
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") confirmRename();
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setRenamingId(null);
                      }
                    }}
                    onBlur={() => setRenamingId(null)}
                  />
                ) : (
                  <button type="button" className="card-row-name" onClick={() => onSwitch(c.id)} title="切换到这张卡">
                    <span className="preset-name">{c.name}{c.id === activeId ? "（当前）" : ""}</span>
                    <span className="preset-label">Lv{c.char.level} · {new Date(c.updatedAt).toLocaleString("zh-CN")}</span>
                  </button>
                )}
              </div>
              <div className="card-row-btns">
                <button type="button" className="crop-btn" onClick={() => onSaveCard(c.id)}>保存</button>
                <button type="button" className="crop-btn" onClick={() => { setRenamingId(c.id); setRenameText(c.name); }}>重命名</button>
                {cards.length > 1 && <button type="button" className="crop-btn crop-danger" onClick={() => onDelete(c.id)}>删除</button>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="dialog-save-export">
        <div className="export-heading">
          <span className="material-symbols-outlined export-heading-icon">download</span>
          <div className="export-heading-text">
            <div className="dialog-save-export-title">导出人物卡</div>
          </div>
        </div>

        <div className="export-group">
          <div className="export-group-head">
            <span className="material-symbols-outlined">add_photo_alternate</span>
            <span className="export-group-label">图片 / PDF</span>
          </div>
          <div className="md3-seg export-format-seg" role="group" aria-label="图片格式">
            {IMAGE_FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                className={"md3-seg-btn" + (exportFormat === f.value ? " on" : "")}
                aria-pressed={exportFormat === f.value}
                onClick={() => setExportFormat(f.value)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <FilledButton disabled={exporting} onClick={() => void runExport()}>
            <span className="material-symbols-outlined" slot="icon">download</span>
            {exporting ? "导出中…" : "导出图片"}
          </FilledButton>
        </div>

        <Divider />

        <div className="export-group">
          <div className="export-group-head">
            <span className="material-symbols-outlined">description</span>
            <span className="export-group-label">文字文档</span>
          </div>
          <div className="md3-seg export-format-seg" role="group" aria-label="文字文档格式">
            {TEXT_FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                className={"md3-seg-btn" + (textFormat === f.value ? " on" : "")}
                aria-pressed={textFormat === f.value}
                onClick={() => chooseTextFormat(f.value)}
              >
                {f.label}
              </button>
            ))}
          </div>
          {textError && <p className="export-error" role="alert">{textError}</p>}
          <FilledButton disabled={textBusy} onClick={() => void runTextExport()}>
            <span className="material-symbols-outlined" slot="icon">download</span>
            {textBusy ? "正在生成…" : "导出文字文档"}
          </FilledButton>
        </div>

        <Divider />

        <div className="export-group">
          <div className="export-group-head">
            <span className="material-symbols-outlined">save</span>
            <span className="export-group-label">JSON 存档</span>
          </div>

          <div className="export-mode-list" role="radiogroup" aria-label="存档导出模式">
            <label className={"export-mode" + (jsonMode === "standard" ? " selected" : "")} onClick={() => chooseMode("standard")}>
              <Radio name="export-mode" value="standard" aria-label="标准存档" checked={jsonMode === "standard"} disabled={jsonBusy} onChange={() => chooseMode("standard")} />
              <span className="export-mode-text">
                <span className="export-mode-title">标准存档</span>
                <span className="export-mode-desc">只含人物数据，资源由 Next Core 解析。</span>
              </span>
            </label>
            <label className={"export-mode" + (jsonMode === "full" ? " selected" : "")} onClick={() => chooseMode("full")}>
              <Radio name="export-mode" value="full" aria-label="全量存档" checked={jsonMode === "full"} disabled={jsonBusy} onChange={() => chooseMode("full")} />
              <span className="export-mode-text">
                <span className="export-mode-title">全量存档</span>
                <span className="export-mode-desc">附带所引用的资源条目，无需 Next Core 也能读取。</span>
              </span>
            </label>
          </div>

          {jsonMode === "full" && (
            <div className="export-resource-summary" aria-live="polite">
              <span className="export-resource-total">
                {summary.total > 0 ? "将附带 " + summary.total + " 项资源数据" : "当前人物卡尚未引用资源"}
              </span>
              {summary.items.length > 0 && (
                <span className="export-resource-breakdown">
                  {summary.items.map((item) => item.label + " " + item.count).join(" · ")}
                </span>
              )}
            </div>
          )}

          {jsonBusy && <LinearProgress className="export-progress" aria-label="正在读取资源数据" indeterminate />}
          {jsonError && <p className="export-error" role="alert">{jsonError}</p>}

          <FilledButton disabled={jsonBusy} onClick={() => void runJsonExport()}>
            <span className="material-symbols-outlined" slot="icon">download</span>
            {jsonBusy ? "正在打包…" : jsonMode === "full" ? "导出全量存档" : "导出存档"}
          </FilledButton>
        </div>
      </div>
    </div>
  );
}

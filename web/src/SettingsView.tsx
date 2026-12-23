import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from "react";
import { HexColorPicker } from "react-colorful";
import { useTheme, type BgMode } from "./ThemeProvider";
import { Switch, FilledButton, Slider, FilledSelect, SelectOption } from "./components/md";
import { readFileAsDataUrl } from "./lib/image";
import { COLOR_VARIANTS, NORD_PRESETS, variantPreviews, type SeedMode } from "./theme";
import { getSkin, SKINS, type Skin } from "./lab/skins";
import { shouldWarnOversize, prepareImageForStore, IMAGE_SIZE_HINT } from "./lib/settings";
import PanelLayoutEditor from "./components/PanelLayoutEditor";
import SyncSettings from "./components/SyncSettings";
import StorageSettings from "./components/StorageSettings";
import ReloadResourcesSettings from "./components/ReloadResourcesSettings";
import AppUpdateSettings from "./components/AppUpdateSettings";
import { platform } from "@platform";

/**
 * 数据录入时间：构建期注入的是 ISO 串，界面上只用到「哪一天」。
 * 按本地时区换算 —— 跑管线的人看的是自己那天的日期，直接显示 UTC 会差一天。
 */
function fmtDataDate(iso: string): string {
  if (!iso) return "未知";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未知";
  const p = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/** 皮肤选项的迷你预览：用皮肤自己的配色画一屏终端或一块玻璃，不加载图片。 */
function SkinPreview({ skin }: { skin: Skin }) {
  const style = {
    "--sk-base": skin.swatch.base,
    "--sk-ink": skin.swatch.ink,
    "--sk-accent": skin.swatch.accent,
    "--sk-signal": skin.swatch.signal,
  } as CSSProperties;
  const glass = skin.preview === "glass";
  return (
    <span className={"lab-skin-preview" + (glass ? " is-glass" : "")} style={style} aria-hidden="true">
      {glass ? (
        <>
          <span className="lsp-glass-orb" />
          <span className="lsp-glass-sheen" />
        </>
      ) : (
        <>
          <span className="lsp-tape" />
          <span className="lsp-dot" />
          <span className="lsp-lines">
            <i />
            <i />
          </span>
        </>
      )}
    </span>
  );
}

export default function SettingsView({ layout, onStartTutorial, onStartGuide }: { layout: "single" | "double"; onStartTutorial: () => void; onStartGuide: () => void }) {
  const { seedMode, seedHex, presetHex, isDark, activeHex, variant, setSeedMode, setSeedHex, setPresetHex, setDark, setVariant, bgMode, setBgMode, setBgCustom, bgImage, bgBlur, bgFeather, setBgBlur, setBgFeather, fontMode, setFontMode, labFx, labSkin, skinId, skinMode, skinFontId, setLabFx, setLabSkin, setSkinId, setSkinMode, setSkinFont } = useTheme();
  const activeSkin = getSkin(skinId);
  const bgFileRef = useRef<HTMLInputElement>(null);
  const [oversize, setOversize] = useState<File | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [hexInput, setHexInput] = useState(seedHex);

  // 自选色变化（选色器/外部）时同步 HEX 输入框
  useEffect(() => setHexInput(seedHex), [seedHex]);

  // 四种取色模式的实时小色板：用当前生效的种子与明暗现算，选之前就能看到效果
  const previews = useMemo(() => variantPreviews(activeHex, isDark), [activeHex, isDark]);

  async function applyBg(f: File, compress: boolean) {
    const url = await readFileAsDataUrl(f);
    setBgCustom(compress ? await prepareImageForStore(url) : url);
  }

  async function onBgFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = "";
    // 背景图过大：提醒用户选择「取消 / 由网站自动压缩」后再继续
    if (shouldWarnOversize(f.size)) {
      setOversize(f);
      return;
    }
    await applyBg(f, false);
  }

  return (
    <div className={"settings" + (layout === "double" ? " double" : "")}>
      <div className="settings-col">
      {!labSkin && (
      <>
      <section className="block">
        <h3 className="block-title">外观设置</h3>
        <div className="settings-row">
          <span className="field-label">深浅模式</span>
          <Switch selected={isDark} onChange={(e) => setDark((e.target as any).selected)} />
          <span className="label">{isDark ? "深色" : "浅色"}</span>
        </div>
        <div className="settings-row">
          <span className="field-label">全局字体</span>
          <div className="md3-seg" role="radiogroup" aria-label="全局字体">
            <button type="button" role="radio" aria-checked={fontMode === "serif"} className={"md3-seg-btn" + (fontMode === "serif" ? " on" : "")} onClick={() => setFontMode("serif")}>
              {fontMode === "serif" && <span className="material-symbols-outlined md3-seg-check">check</span>}
              衬线体
            </button>
            <button type="button" role="radio" aria-checked={fontMode === "sans"} className={"md3-seg-btn" + (fontMode === "sans" ? " on" : "")} onClick={() => setFontMode("sans")}>
              {fontMode === "sans" && <span className="material-symbols-outlined md3-seg-check">check</span>}
              无衬线体
            </button>
          </div>
        </div>
        <div className="settings-row">
          <span className="field-label">动态取色种子</span>
          <div className="md3-seg" role="radiogroup" aria-label="动态取色种子">
            {(["preset", "picker", "portrait", "background"] as SeedMode[]).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={seedMode === m} className={"md3-seg-btn" + (seedMode === m ? " on" : "")} onClick={() => setSeedMode(m)}>
                {seedMode === m && <span className="material-symbols-outlined md3-seg-check">check</span>}
                {({ preset: "预设", picker: "自选", portrait: "跟随立绘", background: "跟随背景" } as Record<SeedMode, string>)[m]}
              </button>
            ))}
          </div>
        </div>
        {seedMode === "preset" && (
          <div className="settings-row">
            {/* 与上方各行同样带 field-label：色板左缘才会跟「深浅模式」「取色种子」的控件对齐 */}
            <span className="field-label">预设色板</span>
            <div className="swatch-row">
              {NORD_PRESETS.map((p) => (
                <button key={p.color} type="button" className={presetHex === p.color ? "swatch active" : "swatch"} style={{ background: p.color }} title={p.name} onClick={() => setPresetHex(p.color)} />
              ))}
            </div>
          </div>
        )}
        {seedMode === "picker" && (
          <div className="picker-color">
            <div className="settings-row">
              <span className="field-label">种子色</span>
              <button type="button" className={presetHex === seedHex ? "swatch active" : "swatch"} style={{ background: seedHex }} title="点击切换选色器" onClick={() => setColorOpen((v) => !v)} />
              <input
                className="hex-input"
                value={hexInput}
                aria-label="HEX 颜色值"
                onChange={(e) => {
                  setHexInput(e.target.value);
                  const v = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{6}$/.test(v)) setSeedHex(v.toLowerCase());
                }}
                onKeyDown={(e) => { if (e.key === "Enter") setColorOpen(false); }}
              />
            </div>
            {colorOpen && (
              <div className="color-picker-pop">
                <HexColorPicker color={seedHex} onChange={setSeedHex} />
              </div>
            )}
          </div>
        )}
        {seedMode === "portrait" && <p className="hint">取色来自车卡页上传的立绘原图（非裁切版本）。</p>}
        {seedMode === "background" && !bgImage && <p className="hint">尚未设置背景图，将回退到默认色。请先在下方「背景」中开启。</p>}
        <div className="settings-row variant-row">
          <span className="field-label">取色模式</span>
          <div className="variant-grid" role="radiogroup" aria-label="取色模式">
            {COLOR_VARIANTS.map((v) => {
              const c = previews[v.key];
              const on = variant === v.key;
              return (
                <button
                  key={v.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={"variant-card" + (on ? " on" : "")}
                  onClick={() => setVariant(v.key)}
                >
                  <span className="variant-preview" style={{ background: c.surface, borderColor: c.outlineVariant }}>
                    <i className="pill" style={{ background: c.primary }} />
                    <i style={{ background: c.primaryContainer }} />
                    <i style={{ background: c.secondaryContainer }} />
                    <i style={{ background: c.tertiary }} />
                    <i style={{ background: c.tertiaryContainer }} />
                    <span className="variant-aa" style={{ color: c.onSurface }}>Aa</span>
                  </span>
                  <span className="variant-name">
                    {on && <span className="material-symbols-outlined md3-seg-check">check</span>}
                    {v.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>


      <section className="block">
        <h3 className="block-title">背景</h3>
        <div className="settings-row">
          <span className="field-label">背景图</span>
          <Switch selected={bgMode !== "off"} onChange={(e) => setBgMode((e.target as any).selected ? "portrait" : "off")} />
          <span className="label">{bgMode !== "off" ? "开启" : "关闭（默认）"}</span>
        </div>
        {bgMode !== "off" && (
          <>
            <div className="settings-row">
              <span className="field-label">背景来源</span>
              <div className="md3-seg" role="radiogroup" aria-label="背景来源">
                {([["portrait", "与立绘同步"], ["custom", "自行上传"]] as [BgMode, string][]).map(([m, label]) => (
                  <button key={m} type="button" role="radio" aria-checked={bgMode === m} className={"md3-seg-btn" + (bgMode === m ? " on" : "")} onClick={() => setBgMode(m)}>
                    {bgMode === m && <span className="material-symbols-outlined md3-seg-check">check</span>}
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {bgMode === "portrait" && <p className="hint">与立绘同步：使用车卡页上传的立绘原图（非裁切版本）作为背景。</p>}
            {bgMode === "custom" && (
              <div className="settings-row">
                <span className="field-label">上传背景</span>
                <FilledButton onClick={() => bgFileRef.current?.click()}>选择图片</FilledButton>
                <input ref={bgFileRef} type="file" accept="image/*" onChange={onBgFile} style={{ display: "none" }} />
              </div>
            )}
            {bgMode === "custom" && <p className="hint">建议横向图片、比例约 16:9 为佳。</p>}
            <div className="settings-row">
              <span className="field-label">模糊强度</span>
              <Slider min={0} max={16} step={1} value={bgBlur} onInput={(e) => setBgBlur((e.target as any).value)} />
              <span className="label">{bgBlur}px</span>
            </div>
            <div className="settings-row">
              <span className="field-label">羽化强度</span>
              <Slider min={50} max={90} step={1} value={bgFeather} onInput={(e) => setBgFeather((e.target as any).value)} />
              <span className="label">{bgFeather}%</span>
            </div>

          </>
        )}

      </section>
      </>
      )}

      {labSkin && (
        <section className="block">
          <h3 className="block-title">实验性外观设置</h3>
          {activeSkin.appearance.modes.length > 1 && (
            <div className="settings-row">
              <span className="field-label">深浅模式</span>
              <Switch selected={skinMode === "dark"} onChange={(e) => setSkinMode((e.target as any).selected ? "dark" : "light")} />
              <span className="label">{skinMode === "dark" ? "深色" : "浅色"}</span>
            </div>
          )}
          {activeSkin.appearance.fonts.length > 1 && (
            <div className="settings-row">
              <span className="field-label">字体</span>
              {activeSkin.appearance.fonts.length <= 3 ? (
                <div className="md3-seg" role="radiogroup" aria-label="皮肤字体">
                  {activeSkin.appearance.fonts.map((f) => {
                    const on = skinFontId === f.id;
                    return (
                      <button key={f.id} type="button" role="radio" aria-checked={on} className={"md3-seg-btn" + (on ? " on" : "")} onClick={() => setSkinFont(f.id)}>
                        {on && <span className="material-symbols-outlined md3-seg-check">check</span>}
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <FilledSelect className="lab-skin-font-select" label="皮肤字体" value={skinFontId} onChange={(e) => setSkinFont((e.target as any).value)}>
                  {activeSkin.appearance.fonts.map((f) => (
                    <SelectOption key={f.id} value={f.id}>{f.label}</SelectOption>
                  ))}
                </FilledSelect>
              )}
            </div>
          )}
        </section>
      )}

      <section className="block">
        <h3 className="block-title">自定义人物板块</h3>
        <PanelLayoutEditor defaultMode={layout} />
      </section>

      <SyncSettings />
      </div>

      <div className="settings-col">
      {/* 应用更新（桌面/安卓）或资源重新加载（网页）与本地存储放在右栏顶部。 */}
      {platform.kind === "web" ? <ReloadResourcesSettings /> : <AppUpdateSettings />}
      <StorageSettings onStartTutorial={onStartTutorial} onStartGuide={onStartGuide} />

      <section className="block">
        <h3 className="block-title">致谢</h3>
        <div className="settings-row settings-row-start">
          <span className="field-label">数据支持</span>
          {/* 两个来源各占一行、互相左对齐：并排时「（现任维护者：风之守护）」一长就会折行，
              而 .settings-row 是 flex + wrap，折下来的那一截会顶到最左边、跟字段名错开 */}
          <div className="settings-links">
            <a className="settings-link" href="https://leonspace.site/" target="_blank" rel="noreferrer">4eWiki（现任维护者：风之守护）</a>
            <a className="settings-link" href="https://leonspace.site/rules" target="_blank" rel="noreferrer">4e万律（现任维护者：风之守护）</a>
          </div>
        </div>
        <div className="settings-row settings-row-start">
          <span className="field-label">最后录入日期</span>
          <div className="settings-links">
            <span className="label">4eWiki：{fmtDataDate(__DATA_WIKI_AT__)}</span>
            <span className="label">4e万律：{fmtDataDate(__DATA_RULES_AT__)}</span>
          </div>
        </div>
        <div className="settings-row settings-row-start">
          <span className="field-label">特别感谢</span>
          <span className="label">所有历代的4E全书维护者、所有的4E中文译者</span>
        </div>
      </section>

      <section className="block">
        <h3 className="block-title">源码仓库</h3>
        <div className="settings-row">
          <span className="field-label">地址</span>
          <a className="settings-link" href="https://github.com/NorthOpen/4E-NEXT" target="_blank" rel="noreferrer">github.com/NorthOpen/4E-NEXT</a>
        </div>
        <div className="settings-row">
          <span className="field-label">作者</span>
          <a className="settings-link" href="https://banque.ltd/" target="_blank" rel="noreferrer">北开 KitaAkeru</a>
        </div>
        <div className="settings-row">
          <span className="field-label">贡献者</span>
          <span className="label">灵霜</span>
        </div>
        <div className="settings-row">
          <span className="field-label">当前版本</span>
          <span className="label">{__APP_VERSION__}</span>
        </div>
        {/* 赞助入口：整栏宽度的胶囊按钮，点开爱发电页面（新窗口） */}
        <a className="settings-sponsor" href="https://afdian.com/a/banque" target="_blank" rel="noreferrer">赞助4E-Next的运转</a>
      </section>

      <section className="block">
        <h3 className="block-title">漏洞提交</h3>
        <div className="settings-row">
          <span className="field-label">邮箱</span>
          <a className="settings-link" href="mailto:kitahard@outlook.com">kitahard@outlook.com</a>
        </div>
        <div className="settings-row">
          <span className="field-label">群聊</span>
          <span className="label">1064444761</span>
        </div>
      </section>

      <section className="block">
        <h3 className="block-title">法律声明与版权信息</h3>
        <p className="hint">
          4E NEXT的开发目标是制作一个基于网页的数据处理、自动计算与表格排版工具。4E NEXT不涉及对于龙与地下城四版规则内容与对海岸巫师威世智所持版权内容的二次分发。为了方便用户使用，项目内部封装了由中文译者提供，中文开发者维护的4eWiki作为数据来源。
        </p>
        <p className="hint">
          《龙与地下城》（DUNGEONS &amp; DRAGONS）、DUNGEONS &amp; DRAGONS 兼容性标志、D&amp;D、《玩家手册》（PLAYER&rsquo;S HANDBOOK）、《地下城主指南》（DUNGEON MASTER&rsquo;S GUIDE）和《怪物图鉴》（MONSTER MANUAL）是 Wizards of the Coast, Inc. 在美国和其他国家的商标。
        </p>
        <p className="hint">
          《龙与地下城》第 4 版《玩家手册》，由 Rob Heinsoo、Andy Collins 和 James Wyatt 撰写；《地下城主指南》，由 James Wyatt 撰写；《怪物图鉴》，由 Mike Mearls、Stephen Schubert 和 James Wyatt 撰写 &copy; 2008 Wizards of the Coast, Inc. 保留所有权利。
        </p>
        <p className="hint">
          4E NEXT Logo基于CC-BY-NC4.0协议提供，作者@KitaAkeru
        </p>
      </section>

      <section className="block">
        <h3 className="block-title">实验室</h3>
        <div className="settings-row">
          <span className="field-label">实验性动效</span>
          <Switch selected={labFx} onChange={(e) => setLabFx((e.target as any).selected)} />
          <span className="label">{labFx ? "已开启" : "已关闭"}</span>
        </div>
        <div className="settings-row">
          <span className="field-label">实验性全局皮肤</span>
          <Switch selected={labSkin} onChange={(e) => setLabSkin((e.target as any).selected)} />
          <span className="label">{labSkin ? "已开启" : "已关闭"}</span>
        </div>
        {labSkin && (
          <>
            <div className="lab-skin-group" role="radiogroup" aria-labelledby="lab-skin-label">
              <span className="lab-skin-label" id="lab-skin-label">皮肤</span>
              {SKINS.map((s) => {
                const on = skinId === s.id;
                return (
                  <label key={s.id} className={"lab-skin-option" + (on ? " on" : "")}>
                    <input
                      className="lab-skin-input"
                      type="radio"
                      name="global-skin"
                      value={s.id}
                      checked={on}
                      onChange={() => setSkinId(s.id)}
                    />
                    <SkinPreview skin={s} />
                    <span className="lab-skin-text">
                      <span className="lab-skin-name">{s.name}</span>
                    </span>
                    <span className="lab-skin-radio" aria-hidden="true" />
                  </label>
                );
              })}
            </div>
          </>
        )}
      </section>
      </div>

      {oversize && (
        <div className="crop-overlay" onClick={() => setOversize(null)}>
          <div className="crop-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="crop-dialog-body">
              <p className="crop-dialog-title">背景图过大（{Math.ceil(oversize.size / 1024)} KB）</p>
              <p className="hint">为节省本地存储空间，背景图片建议小于 {Math.ceil(IMAGE_SIZE_HINT / 1024)} KB。请选择：</p>
            </div>
            <div className="crop-controls">
              <button type="button" className="crop-btn" onClick={() => setOversize(null)}>取消，自行压缩上传</button>
              <button type="button" className="crop-btn primary" onClick={() => { const f = oversize; setOversize(null); void applyBg(f, true); }}>自动压缩</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

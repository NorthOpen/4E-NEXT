import { useState } from "react";
import { FilledButton } from "./md";
import { clearAll as clearDataCache } from "../boot/cacheStore";
import { activeDataVersion, peekManifest } from "../boot/manifest";

function versionLabel(): string {
  const raw = activeDataVersion() ?? peekManifest()?.generatedAt ?? "";
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const p = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

export default function ReloadResourcesSettings() {
  const [busy, setBusy] = useState(false);
  const [version] = useState(versionLabel);

  async function reload() {
    if (busy) return;
    setBusy(true);
    await clearDataCache();
    window.location.reload();
  }

  return (
    <section className="block">
      <h3 className="block-title">重新加载</h3>
      <div className="settings-row">
        <span className="field-label">服务器资源</span>
        <FilledButton onClick={() => void reload()} disabled={busy}>
          <span className="material-symbols-outlined" slot="icon">sync</span>
          {busy ? "正在重新加载…" : "重新加载"}
        </FilledButton>
        {version && <span className="label">当前版本 {version}</span>}
      </div>
    </section>
  );
}

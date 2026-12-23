import { useSyncExternalStore } from "react";
import { platform } from "@platform";
import { FilledButton, LinearProgress, OutlinedButton, TextButton } from "./md";
import {
  checkForUpdates,
  getAppUpdateSnapshot,
  installUpdate,
  openUpdateReleasePage,
  subscribeAppUpdate,
} from "../lib/updateService";

export default function AppUpdateSettings() {
  const state = useSyncExternalStore(subscribeAppUpdate, getAppUpdateSnapshot, getAppUpdateSnapshot);
  const updates = platform.updates;
  if (!updates) return null;

  const update = state.update;
  const hasUpdate = !!update;
  const checking = state.status === "checking";
  const downloading = state.status === "downloading";
  const busy = checking || downloading;
  const unsupported = hasUpdate && !updates.supported;

  let tone = "idle";
  let icon = "info";
  let text = "尚未检查更新";
  if (checking) {
    tone = "progress";
    icon = "sync";
    text = "正在检查更新…";
  } else if (downloading) {
    tone = "progress";
    icon = "download";
    text = "正在下载并校验更新…";
  } else if (state.error) {
    tone = "error";
    icon = "error";
    text = state.error;
  } else if (update && state.notice) {
    tone = "ok";
    icon = "check_circle";
    text = state.notice;
  } else if (update && unsupported) {
    tone = "idle";
    icon = "info";
    text = updates.reason || "当前安装方式请前往发布页手动更新";
  } else if (update) {
    tone = "available";
    icon = "download";
    text = "发现新版本";
  } else if (state.status === "current") {
    tone = "ok";
    icon = "check_circle";
    text = "已是最新版本";
  }

  return (
    <section className="block app-update">
      <h3 className="block-title">应用更新</h3>
      <div className="app-update-versions" aria-label="应用版本">
        <div className="app-update-version">
          <span className="app-update-version-label">当前版本</span>
          <span className="app-update-version-value">{state.currentVersion}</span>
        </div>
        <span className="material-symbols-outlined app-update-flow" aria-hidden="true">chevron_right</span>
        <div className={"app-update-version" + (hasUpdate ? " has-update" : "")}>
          <span className="app-update-version-label">最新版本</span>
          <span className="app-update-version-value">{state.latestVersion ?? "—"}</span>
        </div>
      </div>

      <div className={"app-update-status is-" + tone} role="status" aria-live="polite">
        <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
        <span>{text}</span>
      </div>
      {busy && <LinearProgress className="app-update-progress" indeterminate aria-label={text} />}

      <div className="app-update-actions">
        {hasUpdate && (
          <TextButton disabled={busy} onClick={() => void checkForUpdates()}>
            重新检查
          </TextButton>
        )}
        {hasUpdate && updates.supported && (
          <FilledButton disabled={busy} onClick={() => void installUpdate()}>
            <span className="material-symbols-outlined" slot="icon">download</span>
            {downloading ? "正在下载…" : "更新到 " + (update?.version ?? "")}
          </FilledButton>
        )}
        {unsupported && update && (
          <OutlinedButton onClick={() => openUpdateReleasePage(update)}>
            <span className="material-symbols-outlined" slot="icon">chevron_right</span>
            前往发布页
          </OutlinedButton>
        )}
        {!hasUpdate && (
          <FilledButton disabled={busy} onClick={() => void checkForUpdates()}>
            <span className="material-symbols-outlined" slot="icon">sync</span>
            {checking ? "正在检查…" : "检查更新"}
          </FilledButton>
        )}
      </div>
    </section>
  );
}

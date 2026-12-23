import { platform } from "@platform";
import { safeSetItem } from "./storage";
import {
  UPDATE_RELEASES_URL,
  compareVersions,
  selectUpdate,
  type AvailableUpdate,
} from "./updateFeed";

export const UPDATE_CHECK_KEY = "4enext.updateCheck.v1";
const UPDATE_CACHE_KEY = "4enext.update.v1";

export type AppUpdateStatus = "idle" | "checking" | "current" | "available" | "downloading" | "error";

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  latestVersion?: string;
  update?: AvailableUpdate;
  error?: string;
  notice?: string;
  checkedAt?: number;
}

function readCachedState(): Partial<AppUpdateState> | null {
  const updates = platform.updates;
  if (!updates) return null;
  try {
    const raw = platform.storage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Record<string, unknown>;
    if (typeof cached.latestVersion !== "string" || typeof cached.checkedAt !== "number") return null;
    let update: AvailableUpdate | undefined;
    if (cached.update && typeof cached.update === "object") {
      const u = cached.update as Record<string, unknown>;
      const checked = selectUpdate(
        [{
          tag_name: u.tag,
          draft: false,
          prerelease: false,
          assets: [{
            name: u.assetName,
            size: u.size,
            digest: "sha256:" + String(u.sha256 || ""),
            browser_download_url: u.downloadUrl,
          }],
        }],
        updates.target,
        platform.version,
      );
      if (checked.latestVersion === cached.latestVersion) update = checked.update ?? undefined;
    }
    return {
      latestVersion: cached.latestVersion,
      checkedAt: cached.checkedAt,
      update,
    };
  } catch {
    return null;
  }
}

function initialState(): AppUpdateState {
  const cached = readCachedState();
  if (!cached || !cached.latestVersion) return { status: "idle", currentVersion: platform.version };
  if (cached.update) {
    return { ...cached, status: "available", currentVersion: platform.version };
  }
  return {
    ...cached,
    status: compareVersions(cached.latestVersion, platform.version) <= 0 ? "current" : "idle",
    currentVersion: platform.version,
  };
}

let state: AppUpdateState = initialState();
const listeners = new Set<() => void>();
let autoScheduled = false;

export function getAppUpdateSnapshot(): AppUpdateState {
  return state;
}

export function subscribeAppUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(patch: Partial<AppUpdateState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/Failed to fetch|NetworkError|Load failed|network request failed/i.test(message)) {
    return "无法连接更新服务，请检查网络后重试。";
  }
  return message || "更新失败，请稍后重试。";
}

function todayKey(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return now.getFullYear() + "-" + p(now.getMonth() + 1) + "-" + p(now.getDate());
}

async function fetchReleases(): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(UPDATE_RELEASES_URL, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error("检查更新失败（HTTP " + res.status + "）。请稍后重试。");
    return await res.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("检查更新超时，请稍后重试。");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdates(): Promise<void> {
  const updates = platform.updates;
  if (!updates || state.status === "checking" || state.status === "downloading") return;
  publish({ status: "checking", error: undefined, notice: undefined });
  try {
    const releases = await fetchReleases();
    const result = selectUpdate(releases, updates.target, platform.version);
    if (!result.latestVersion) throw new Error("没有找到适用于当前版本的安装包。");
    const checkedAt = Date.now();
    safeSetItem(
      UPDATE_CACHE_KEY,
      JSON.stringify({ checkedAt, latestVersion: result.latestVersion, update: result.update ?? null }),
    );
    if (result.update) {
      publish({
        status: "available",
        latestVersion: result.latestVersion,
        update: result.update,
        checkedAt,
      });
    } else {
      publish({
        status: "current",
        latestVersion: result.latestVersion,
        update: undefined,
        checkedAt,
      });
    }
  } catch (error) {
    publish({
      status: state.update ? "available" : "error",
      error: errorText(error),
    });
  }
}

export async function installUpdate(): Promise<void> {
  const updates = platform.updates;
  const update = state.update;
  if (!updates || !updates.supported || !update || state.status === "downloading" || state.status === "checking") return;
  publish({ status: "downloading", error: undefined, notice: undefined });
  try {
    const result = await updates.install({
      url: update.downloadUrl,
      sha256: update.sha256,
      version: update.version,
      assetName: update.assetName,
      size: update.size,
    });
    publish({
      status: "available",
      notice: result.message || "已启动安装程序，请按提示完成更新。",
    });
  } catch (error) {
    publish({ status: "available", error: errorText(error) });
  }
}

/** 每个自然日首次进入应用时检查一次；网络请求延后，避免抢启动资源。 */
export function initAutomaticUpdateCheck(): void {
  if (autoScheduled) return;
  autoScheduled = true;
  const updates = platform.updates;
  if (!updates || !updates.supported) return;
  try {
    if (platform.storage.getItem(UPDATE_CHECK_KEY) === todayKey()) return;
  } catch {
    /* 存储不可用时仍尝试检查，下一次启动会再次尝试 */
  }
  safeSetItem(UPDATE_CHECK_KEY, todayKey());
  setTimeout(() => {
    void checkForUpdates();
  }, 1800);
}

export function openUpdateReleasePage(update: AvailableUpdate | undefined): void {
  if (!update) return;
  window.open(update.releaseUrl, "_blank", "noopener,noreferrer");
}

import type { UpdateTarget } from "../platform/types";

export const UPDATE_REPOSITORY = "NorthOpen/4E-NEXT";
export const UPDATE_RELEASES_URL =
  "https://api.github.com/repos/" + UPDATE_REPOSITORY + "/releases?per_page=30";

const TAG_PREFIX: Record<UpdateTarget, string> = {
  "android-apk": "4E-NEXT-Android-V",
  "windows-installer": "4E-NEXT-Desktop-V",
  "linux-appimage": "4E-NEXT-Linux-V",
};

const ASSET_NAME: Record<UpdateTarget, (version: string) => string> = {
  "android-apk": (version) => "4E-NEXT-" + version + "-android.apk",
  "windows-installer": (version) => "4E-NEXT-" + version + "-setup.exe",
  "linux-appimage": (version) => "4E-NEXT-" + version + "-linux-x64.AppImage",
};

export interface AvailableUpdate {
  version: string;
  tag: string;
  assetName: string;
  downloadUrl: string;
  sha256: string;
  size: number;
  releaseUrl: string;
}

export interface UpdateSelection {
  latestVersion: string | null;
  update: AvailableUpdate | null;
  releaseUrl: string | null;
}

interface ParsedVersion {
  core: [number, number, number];
  prerelease: string[];
}

interface ReleaseAsset {
  name?: unknown;
  size?: unknown;
  digest?: unknown;
  browser_download_url?: unknown;
}

interface ReleaseLike {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

function parseVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(value.trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return Number(x) > Number(y) ? 1 : -1;
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

function trustedDownloadUrl(value: unknown, tag: string, assetName: string): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "github.com" ||
      url.pathname !== "/" + UPDATE_REPOSITORY + "/releases/download/" + tag + "/" + assetName
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function latestReleaseUrl(tag: string): string {
  return "https://github.com/" + UPDATE_REPOSITORY + "/releases/tag/" + encodeURIComponent(tag);
}

/**
 * 从 GitHub Releases 中选出当前安装渠道的最高稳定版本。
 * 只接受精确匹配文件名、带 sha256 digest 且下载地址属于本仓库正式附件的条目。
 */
export function selectUpdate(
  releases: unknown,
  target: UpdateTarget,
  currentVersion: string,
): UpdateSelection {
  if (!Array.isArray(releases)) throw new Error("更新服务返回了无法识别的数据。");
  const prefix = TAG_PREFIX[target];
  const assetNameFor = ASSET_NAME[target];
  const current = parseVersion(currentVersion);
  let best: AvailableUpdate | null = null;

  for (const raw of releases) {
    if (!raw || typeof raw !== "object") continue;
    const release = raw as ReleaseLike;
    if (release.draft !== false || release.prerelease !== false || typeof release.tag_name !== "string") continue;
    if (!release.tag_name.startsWith(prefix)) continue;
    const version = release.tag_name.slice(prefix.length);
    const parsed = parseVersion(version);
    if (!parsed || parsed.prerelease.length > 0) continue;

    const wantedAsset = assetNameFor(version);
    const assets: ReleaseAsset[] = Array.isArray(release.assets) ? (release.assets as ReleaseAsset[]) : [];
    const asset = assets.find((a) => a && a.name === wantedAsset);
    if (!asset) continue;
    const digest = typeof asset.digest === "string" ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest) : null;
    const downloadUrl = trustedDownloadUrl(asset.browser_download_url, release.tag_name, wantedAsset);
    if (!digest || !downloadUrl || typeof asset.size !== "number" || !Number.isFinite(asset.size) || asset.size <= 0) continue;

    const candidate: AvailableUpdate = {
      version,
      tag: release.tag_name,
      assetName: wantedAsset,
      downloadUrl,
      sha256: digest[1].toLowerCase(),
      size: asset.size,
      releaseUrl: latestReleaseUrl(release.tag_name),
    };
    if (!best || compareVersions(candidate.version, best.version) > 0) best = candidate;
  }

  if (!best) return { latestVersion: null, update: null, releaseUrl: null };
  const hasUpdate = current ? compareVersions(best.version, currentVersion) > 0 : false;
  return {
    latestVersion: best.version,
    update: hasUpdate ? best : null,
    releaseUrl: best.releaseUrl,
  };
}

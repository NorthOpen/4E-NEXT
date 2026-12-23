"use strict";

const { app, net } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const REPO = "NorthOpen/4E-NEXT";
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

function updateCapability(portableMode) {
  if (process.platform === "win32") {
    return {
      target: "windows-installer",
      supported: app.isPackaged && !portableMode,
      reason: !app.isPackaged
        ? "开发模式不支持应用内更新。"
        : portableMode
          ? "便携版不写入安装目录，请前往发布页下载新版本。"
          : undefined,
    };
  }
  if (process.platform === "linux") {
    const supported = app.isPackaged && !!process.env.APPIMAGE;
    return {
      target: "linux-appimage",
      supported,
      reason: !app.isPackaged
        ? "开发模式不支持应用内更新。"
        : supported
          ? undefined
          : "当前运行方式不支持自替换，请前往发布页下载新的 AppImage。",
    };
  }
  return null;
}

function expectedAssetName(target, version) {
  if (target === "windows-installer") return "4E-NEXT-" + version + "-setup.exe";
  if (target === "linux-appimage") return "4E-NEXT-" + version + "-linux-x64.AppImage";
  throw new Error("当前平台不支持应用内更新。");
}

function validateRequest(req, target) {
  if (!req || typeof req !== "object") throw new Error("更新参数无效。");
  const version = String(req.version || "");
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error("版本号无效。");
  const assetName = expectedAssetName(target, version);
  if (req.assetName !== assetName) throw new Error("安装包文件名与当前平台不匹配。");
  if (!/^[0-9a-f]{64}$/i.test(String(req.sha256 || ""))) throw new Error("更新校验值无效。");
  const size = Number(req.size);
  if (!Number.isInteger(size) || size <= 0 || size > MAX_DOWNLOAD_BYTES) throw new Error("更新包大小无效。");
  let url;
  try {
    url = new URL(String(req.url));
  } catch {
    throw new Error("更新地址无效。");
  }
  const tag = target === "windows-installer" ? "4E-NEXT-Desktop-V" + version : "4E-NEXT-Linux-V" + version;
  const expectedPath = "/" + REPO + "/releases/download/" + tag + "/" + assetName;
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.pathname !== expectedPath) {
    throw new Error("更新地址不是本项目的正式发布附件。");
  }
  return { version, assetName, sha256: String(req.sha256).toLowerCase(), size, url: url.href };
}

async function downloadVerified(url, partFile, expectedSize, expectedSha256) {
  fs.rmSync(partFile, { force: true });
  const res = await net.fetch(url, {
    headers: { Accept: "application/octet-stream" },
    redirect: "follow",
  });
  if (!res.ok || !res.body) throw new Error("下载更新失败（HTTP " + res.status + "）。");
  const contentLength = Number(res.headers.get("content-length") || 0);
  const encoded = !!res.headers.get("content-encoding");
  if (!encoded && contentLength > 0 && contentLength !== expectedSize) throw new Error("更新包大小与发布记录不符。");

  const hash = crypto.createHash("sha256");
  let received = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (received > expectedSize || received > MAX_DOWNLOAD_BYTES) {
        callback(new Error("更新包大小与发布记录不符。"));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(partFile));
    if (received !== expectedSize) throw new Error("更新包大小与发布记录不符。");
    if (hash.digest("hex") !== expectedSha256) throw new Error("更新包校验失败，已停止安装。");
  } catch (error) {
    fs.rmSync(partFile, { force: true });
    throw error;
  }
}

function launchInstaller(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, ["/S", "--updated", "--force-run"], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
    child.once("error", reject);
  });
}

function launchAppImageAfterExit(file, oldPid) {
  return new Promise((resolve, reject) => {
    const script = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; exec "$2"';
    const child = spawn("/bin/sh", ["-c", script, "4enext-update", String(oldPid), file], {
      detached: true,
      stdio: "ignore",
    });
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
    child.once("error", reject);
  });
}

async function installDesktopUpdate(rawReq, portableMode) {
  const capability = updateCapability(portableMode);
  if (!capability || !capability.supported) {
    throw new Error((capability && capability.reason) || "当前安装方式不支持应用内更新。");
  }
  const req = validateRequest(rawReq, capability.target);

  if (capability.target === "windows-installer") {
    const dir = path.join(app.getPath("userData"), "updates");
    fs.mkdirSync(dir, { recursive: true });
    const installer = path.join(dir, req.assetName);
    const part = installer + ".part";
    try {
      await downloadVerified(req.url, part, req.size, req.sha256);
      fs.renameSync(part, installer);
      await launchInstaller(installer);
    } catch (error) {
      fs.rmSync(part, { force: true });
      throw error;
    }
    setTimeout(() => app.quit(), 700);
    return { message: "正在启动安装程序，应用即将退出。" };
  }

  const appImagePath = process.env.APPIMAGE;
  if (!appImagePath) throw new Error("当前运行方式不支持自替换，请前往发布页下载新的 AppImage。");
  const target = fs.realpathSync(appImagePath);
  const dir = path.dirname(target);
  const part = path.join(dir, "." + path.basename(target) + ".update-" + process.pid + ".part");
  try {
    await downloadVerified(req.url, part, req.size, req.sha256);
    fs.chmodSync(part, 0o755);
    fs.renameSync(part, target);
    await launchAppImageAfterExit(target, process.pid);
  } catch (error) {
    fs.rmSync(part, { force: true });
    throw error;
  }
  setTimeout(() => app.quit(), 500);
  return { message: "新版本已就绪，应用即将重新启动。" };
}

module.exports = {
  downloadVerified,
  installDesktopUpdate,
  updateCapability,
  validateRequest,
};

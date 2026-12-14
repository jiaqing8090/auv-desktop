"use strict";
/**
 * AUV Browser 桌面版 — 主进程
 * 职责：窗口与标签宿主、广告拦截、下载接管、云端 API 代理、密钥安全存储、设置持久化。
 * 页面渲染全部在 electron/../renderer 里，主进程不碰 DOM。
 */
const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell,
  safeStorage,
  Menu,
  clipboard,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const DEFAULT_CLOUD = "https://auv.1108.top";
const USER_DIR = app.getPath("userData");
const STORE_FILE = path.join(USER_DIR, "auv-desktop.json");
const AUTH_FILE = path.join(USER_DIR, "auth.bin");

// ---------------------------------------------------------------- 设置存储

const DEFAULTS = {
  cloudBase: DEFAULT_CLOUD,
  adblock: true,
  homepage: "https://www.bing.com",
  searchTemplate: "https://www.bing.com/search?q=%s",
  aiEndpoint: "",
  aiModel: "",
  aiApiKeyEnc: "",
  adblockExtra: "",
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
}

let settings = Object.assign({}, DEFAULTS, readJson(STORE_FILE, {}));

function saveSettings(patch) {
  settings = Object.assign({}, settings, patch || {});
  writeJson(STORE_FILE, settings);
  applyAdblock();
  return settings;
}

function publicSettings() {
  const copy = Object.assign({}, settings);
  delete copy.aiApiKeyEnc;
  copy.hasAiKey = Boolean(settings.aiApiKeyEnc);
  return copy;
}

// ---------------------------------------------------------------- 账号令牌（加密落盘）

function saveAuth(token, user) {
  const payload = Buffer.from(
    JSON.stringify({ token, user, at: Date.now() }),
    "utf8",
  );
  if (!safeStorage.isEncryptionAvailable()) throw Error("系统加密不可用");
  const blob = safeStorage.encryptString(payload.toString("utf8"));
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(AUTH_FILE, blob, { mode: 0o600 });
}

function loadAuth() {
  try {
    const raw = fs.readFileSync(AUTH_FILE);
    const text = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString("utf8");
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function clearAuth() {
  try {
    fs.unlinkSync(AUTH_FILE);
  } catch {
    /* 不存在就算了 */
  }
}

// ---------------------------------------------------------------- 广告拦截

let blockedHosts = new Set();

function loadBlockedHosts() {
  const set = new Set();
  const file = path.join(__dirname, "..", "assets", "adblock_hosts.txt");
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const host = line.trim().toLowerCase();
      if (
        !host ||
        host.startsWith("#") ||
        host.startsWith("!") ||
        host.includes(" ")
      )
        continue;
      set.add(host.replace(/^0\.0\.0\.0\s+/, ""));
    }
  } catch {
    /* 规则文件缺失时不影响启动 */
  }
  for (const line of String(settings.adblockExtra || "").split(/\r?\n/)) {
    const host = line.trim().toLowerCase();
    if (host && !host.startsWith("#")) set.add(host);
  }
  blockedHosts = set;
}

function hostBlocked(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  for (const rule of blockedHosts) {
    if (host === rule || host.endsWith("." + rule)) return true;
  }
  return false;
}

function installAdblock(ses) {
  if (!ses.__auvAdblock) {
    ses.__auvAdblock = true;
    ses.webRequest.onBeforeRequest(
      { urls: ["*://*/*"] },
      (details, callback) => {
        if (!settings.adblock) return callback({});
        let hostname = "";
        try {
          hostname = new URL(details.url).hostname;
        } catch {
          return callback({});
        }
        callback({ cancel: hostBlocked(hostname) });
      },
    );
  }
}

function applyAdblock() {
  loadBlockedHosts();
  installAdblock(session.fromPartition("persist:browser"));
  for (const tabSession of session.getAllSessions?.() || [])
    installAdblock(tabSession);
}

// ---------------------------------------------------------------- 云端 API 代理（主进程发请求，绕开渲染层 CORS）

async function cloudRequest(opts) {
  const {
    method = "GET",
    path: apiPath = "/",
    body = null,
    token = null,
    base = null,
  } = opts || {};
  const root = String(base || settings.cloudBase || DEFAULT_CLOUD).replace(
    /\/+$/,
    "",
  );
  if (!apiPath.startsWith("/")) throw Error("路径无效");
  const headers = { Accept: "application/json" };
  if (body !== null) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    apiPath.includes("sandbox")
      ? 300000
      : apiPath.includes("completions")
        ? 120000
        : 40000,
  );
  try {
    const resp = await fetch(root + apiPath, {
      redirect: "error",
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await resp.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 400) };
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- 窗口

const windows = new Set();

function createWindow(opts = {}) {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: "#101216",
    title: "AUV Browser",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
    },
  });

  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-attach-webview", (event, prefs, params) => {
    if (!/^https?:\/\//i.test(params.src)) event.preventDefault();
    delete prefs.preload;
    Object.assign(prefs, {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
    });
  });
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"), {
    query: { private: opts.private ? "1" : "0" },
  });

  // 页面里 window.open / target=_blank 一律转成新标签，不在系统里乱开窗
  win.webContents.on("did-attach-webview", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) {
        win.webContents.send("open-tab", { url, background: true });
      }
      return { action: "deny" };
    });
    contents.on("context-menu", (_e, params) => {
      buildContextMenu(win, contents, params);
    });
  });

  win.on("page-title-updated", () => {});
  win.on("closed", () => windows.delete(win));
  windows.add(win);
  return win;
}

function buildContextMenu(win, contents, params) {
  const items = [];
  if (params.linkURL) {
    items.push({
      label: "在新标签页打开链接",
      click: () =>
        win.webContents.send("open-tab", {
          url: params.linkURL,
          background: true,
        }),
    });
    items.push({
      label: "复制链接地址",
      click: () => clipboard.writeText(params.linkURL),
    });
    items.push({ type: "separator" });
  }
  if (params.selectionText) {
    items.push({ label: "复制", role: "copy" });
    items.push({
      label: "问 AI",
      click: () =>
        win.webContents.send("ask-ai", {
          text: params.selectionText.slice(0, 4000),
        }),
    });
    items.push({ type: "separator" });
  }
  if (params.mediaType === "image" && params.srcURL) {
    items.push({
      label: "下载图片",
      click: () => contents.downloadURL(params.srcURL),
    });
    items.push({
      label: "复制图片地址",
      click: () => clipboard.writeText(params.srcURL),
    });
    items.push({ type: "separator" });
  }
  items.push({
    label: "后退",
    enabled: contents.navigationHistory.canGoBack(),
    click: () => contents.navigationHistory.goBack(),
  });
  items.push({
    label: "前进",
    enabled: contents.navigationHistory.canGoForward(),
    click: () => contents.navigationHistory.goForward(),
  });
  items.push({ label: "刷新", click: () => contents.reload() });
  items.push({ type: "separator" });
  items.push({
    label: "检查元素",
    click: () => contents.inspectElement(params.x, params.y),
  });
  Menu.buildFromTemplate(items).popup({ window: win });
}

// ---------------------------------------------------------------- IPC

ipcMain.handle("settings:get", () => publicSettings());
ipcMain.handle("settings:set", (_e, patch) => {
  const clean = Object.assign({}, patch || {});
  delete clean.hasAiKey;
  saveSettings(clean);
  return publicSettings();
});
ipcMain.handle("settings:setAiKey", (_e, key) => {
  const value = String(key || "");
  if (!value) {
    saveSettings({ aiApiKeyEnc: "" });
    return publicSettings();
  }
  if (!safeStorage.isEncryptionAvailable()) throw Error("系统加密不可用");
  const enc = safeStorage.encryptString(value).toString("base64");
  saveSettings({ aiApiKeyEnc: enc });
  return publicSettings();
});
function aiKey() {
  if (!settings.aiApiKeyEnc) return "";
  try {
    const raw = Buffer.from(settings.aiApiKeyEnc, "base64");
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString("utf8");
  } catch {
    return "";
  }
}
require("./ai").register({
  ipcMain,
  safeStorage,
  settings: () => settings,
  key: aiKey,
  fs,
  path,
  userDir: USER_DIR,
});

ipcMain.handle("cloud:request", (_e, opts) => cloudRequest(opts));
ipcMain.handle("auth:load", () => loadAuth());
ipcMain.handle("auth:save", (_e, payload) => {
  saveAuth(payload.token, payload.user);
  return true;
});
ipcMain.handle("auth:clear", () => {
  clearAuth();
  return true;
});

ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  platform: process.platform,
  userData: USER_DIR,
}));

ipcMain.handle("app:openExternal", (_e, url) => {
  if (/^https?:/i.test(url)) shell.openExternal(url);
});

ipcMain.handle("app:newWindow", (_e, opts) => {
  createWindow({ private: Boolean(opts && opts.private) });
});

ipcMain.handle("app:blockedCount", () => blockedHosts.size);

// 下载：统一落系统下载目录，渲染层只负责提示
const watched = new WeakSet();
app.on("web-contents-created", (_event, contents) => {
  if (watched.has(contents.session)) return;
  watched.add(contents.session);
  contents.session.on("will-download", (event, item) => {
    for (const win of windows) {
      win.webContents.send("download", {
        filename: item.getFilename(),
        total: item.getTotalBytes(),
        state: "start",
      });
    }
    item.once("done", (_e, state) => {
      for (const win of windows) {
        win.webContents.send("download", {
          filename: item.getFilename(),
          path: item.getSavePath(),
          state,
        });
      }
    });
  });
});

// ---------------------------------------------------------------- 生命周期

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = [...windows][0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    loadBlockedHosts();
    applyAdblock();
    Menu.setApplicationMenu(null);
    createWindow({});
    app.on("activate", () => {
      if (windows.size === 0) createWindow({});
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

module.exports = { createWindow };

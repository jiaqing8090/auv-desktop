"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("auv", {
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (patch) => ipcRenderer.invoke("settings:set", patch),
    setAiKey: (key) => ipcRenderer.invoke("settings:setAiKey", key),
  },
  ai: {
    run: (opts) => ipcRenderer.invoke("ai:run", opts),
    stop: () => ipcRenderer.invoke("ai:stop"),
    history: (id, rows) => ipcRenderer.invoke("ai:history", id, rows),
    listen: (fn) => ipcRenderer.on("ai:chunk", (_, id, s) => fn(id, s)),
  },
  cloud: (opts) => ipcRenderer.invoke("cloud:request", opts),
  auth: {
    load: () => ipcRenderer.invoke("auth:load"),
    save: (payload) => ipcRenderer.invoke("auth:save", payload),
    clear: () => ipcRenderer.invoke("auth:clear"),
  },
  app: {
    info: () => ipcRenderer.invoke("app:info"),
    openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
    newWindow: (opts) => ipcRenderer.invoke("app:newWindow", opts),
    blockedCount: () => ipcRenderer.invoke("app:blockedCount"),
  },
  on: {
    openTab: (fn) => ipcRenderer.on("open-tab", (_e, payload) => fn(payload)),
    askAi: (fn) => ipcRenderer.on("ask-ai", (_e, payload) => fn(payload)),
    download: (fn) => ipcRenderer.on("download", (_e, payload) => fn(payload)),
  },
});

"use strict";
const $ = (s) => document.querySelector(s),
  api = window.auv,
  views = [],
  downloads = [],
  panel = $("#panel");
let current,
  settings,
  auth,
  cloudAI = {},
  quota,
  chat = [],
  timer,
  syncing,
  runResult;
const read = (k) => JSON.parse(localStorage.getItem(k) || "[]"),
  write = (k, x) => localStorage.setItem(k, JSON.stringify(x));
const key = () => `books:${auth?.user.id ?? "guest"}`,
  books = () => read(key()).filter((x) => !x.deleted);
function el(tag, text, parent = panel) {
  const n = document.createElement(tag);
  n.textContent = text ?? "";
  parent.append(n);
  return n;
}
function toast(text) {
  const o = $("output");
  o.textContent = text;
  o.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (o.hidden = true), 4500);
}
function safe(fn) {
  return async function (...args) {
    try {
      await fn.apply(this, args);
    } catch (e) {
      toast(e.message);
    }
  };
}
function btn(text, action, parent) {
  const b = el("button", text, parent);
  b.onclick = safe(async () => {
    b.disabled = true;
    try {
      await action();
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
function field(label, val = "", type = "text") {
  const n = el(type === "area" ? "textarea" : "input");
  n.placeholder = label;
  n.setAttribute("aria-label", label);
  if (type !== "area") n.type = type;
  n.value = val;
  return n;
}
function web(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
function navigate(url) {
  if (!web(url)) throw Error("仅支持 HTTP 和 HTTPS");
  const t = current;
  if (t.view) return t.view.loadURL(url);
  const v = document.createElement("webview");
  v.partition = "persist:browser";
  t.view = v;
  t.url = url;
  v.addEventListener("page-title-updated", (e) => {
    t.label.textContent = e.title || t.url;
    if (current === t) document.title = t.label.textContent + " · AUV";
  });
  function changed(e) {
    t.url = e.url;
    if (current === t) paint();
  }
  v.addEventListener("did-navigate", changed);
  v.addEventListener("did-navigate-in-page", changed);
  v.addEventListener("did-finish-load", () => {
    if (web(t.url))
      write(
        "history",
        [
          { url: t.url, title: v.getTitle() || t.url, at: Date.now() },
          ...read("history").filter((x) => x.url !== t.url),
        ].slice(0, 500),
      );
  });
  v.addEventListener("did-fail-load", (e) => {
    if (e.isMainFrame && e.errorCode !== -3) toast(e.errorDescription);
  });
  v.src = url;
  $("#pages").append(v);
  paint();
}
function paint() {
  for (const t of views) {
    t.node.classList.toggle("active", t === current);
    if (t.view) t.view.hidden = t !== current;
  }
  $("#start").hidden = !!current.view;
  $("#address").value = current.url;
  $("#star").textContent = books().some((x) => x.url === current.url)
    ? "★"
    : "☆";
  document.title = current.label.textContent + " · AUV";
  const q = $("#quick");
  q.replaceChildren();
  btn("主页", () => navigate(settings.homepage), q);
  for (const x of books().slice(0, 5))
    btn(x.title || x.url, () => navigate(x.url), q);
}
function select(t) {
  current = t;
  paint();
  t.node.scrollIntoView({ block: "nearest" });
  if (!t.view) $("#search").focus();
}
function remove(t) {
  const i = views.indexOf(t);
  views.splice(i, 1);
  t.node.remove();
  t.view?.remove();
  if (!views.length) add();
  else if (current === t) select(views[Math.max(i - 1, 0)]);
}
function add(url, background = false) {
  if (url && !web(url)) return;
  const node = el("div", "", $("#tabs")),
    t = { node, url: "" };
  node.className = "tab";
  views.push(t);
  t.label = btn("新标签页", () => select(t), node);
  btn("×", () => remove(t), node);
  const old = current;
  select(t);
  if (url) navigate(url);
  if (background && old) select(old);
}
for (const n of [$("#search"), $("#address")])
  n.onkeydown = safe((e) => {
    const s = n.value.trim();
    if (e.key !== "Enter" || !s) return;
    if (n.id === "search") n.value = "";
    return navigate(
      web(s)
        ? s
        : /^(localhost|[^\s/]+\.[^\s/]+)([:/]|$)/i.test(s)
          ? "https://" + s
          : settings.searchTemplate.replace("%s", encodeURIComponent(s)),
    );
  });
$("#add").onclick = () => add();
$("#back").onclick = () => current.view?.goBack();
$("#forward").onclick = () => current.view?.goForward();
$("#reload").onclick = () => current.view?.reload();
$("#close").onclick = () => ($("aside").hidden = true);
document.onkeydown = (e) => {
  if (e.key === "Escape") $("#close").click();
  if (!e.ctrlKey && !e.metaKey) return;
  const action = {
    t: () => add(),
    w: () => remove(current),
    l: () => $("#address").select(),
    r: () => current.view?.reload(),
    d: () => $("#star").click(),
    h: () => show("历史"),
  }[e.key];
  if (action) {
    e.preventDefault();
    action();
  }
};
async function request(path, body, session = auth) {
  const r = await api.cloud({
    path: "/api/" + path,
    body,
    method: body ? "POST" : "GET",
    token: session?.token,
  });
  if (!r.ok || !r.data || r.data.raw)
    throw Error(r.error || r.data?.error || "服务异常 " + r.status);
  return r.data;
}
async function sync() {
  if (!auth) return;
  if (syncing) return syncing;
  const session = auth,
    k = key();
  syncing = syncBookmarks(
    () => read(k),
    (rows) => write(k, rows),
    (body) => request("sync", body, session),
  );
  try {
    const count = await syncing;
    paint();
    refresh("书签");
    return count;
  } finally {
    syncing = null;
  }
}
function change(x) {
  const rows = read(key());
  write(key(), [
    { ...x, at: Math.max(Date.now(), (x.at || 0) + 1), dirty: true },
    ...rows.filter((y) => y.uid !== x.uid),
  ]);
  paint();
  refresh("书签");
  if (auth)
    safe(async () => {
      if (syncing) await syncing;
      await sync();
    })();
}
$("#star").onclick = safe(() => {
  if (!web(current.url)) return;
  const x = books().find((x) => x.url === current.url);
  change(
    x
      ? { ...x, deleted: true }
      : {
          uid: crypto.randomUUID(),
          url: current.url,
          title: current.label.textContent,
          deleted: false,
        },
  );
});
function refresh(name) {
  if (!$("aside").hidden && $("#title").textContent === name) show(name);
}
async function profile() {
  const session = auth;
  if (!session) return;
  const data = await request("me");
  if (session !== auth) return;
  quota = data.sandbox;
  cloudAI = data.ai || {};
  refresh("账号");
  await sync();
}
function account() {
  if (auth) {
    el("b", auth.user.username);
    if (quota)
      el(
        "div",
        `空间 ${(quota.used_bytes / 1048576).toFixed(2)} / ${quota.total_mb} MB`,
      );
    btn("同步书签", async () => toast(`已同步 ${await sync()} 条书签`));
    btn("退出登录", async () => {
      const old = auth;
      await api.auth.clear();
      auth = null;
      chat = [];
      quota = runResult = null;
      cloudAI = {};
      paint();
      show("账号");
      await request("logout", {}, old);
    });
    return;
  }
  el("div", "登录 AUV 同步手机书签。访客收藏和历史记录仅保存在本机。");
  const u = field("用户名"),
    p = field("密码", "", "password");
  let busy = false;
  for (const [label, path] of [
    ["登录", "login"],
    ["注册", "register"],
  ])
    btn(label, async () => {
      if (busy) return;
      busy = true;
      try {
        const d = await request(path, {
          username: u.value.trim(),
          password: p.value,
          device: "AUV Desktop",
        });
        if (!d.token || !d.user?.id) throw Error("登录响应异常");
        await api.auth.save({ token: d.token, user: d.user });
        auth = { token: d.token, user: d.user };
        cloudAI = d.ai || {};
        chat = [];
        paint();
        show("账号");
        await profile();
      } finally {
        busy = false;
      }
    });
}
function ai(text) {
  const history = chat;
  for (const m of chat)
    el("pre", (m.role === "user" ? "我　" : "AUV　") + m.content);
  const q = field("输入问题，或在网页选中文字后右键提问", text, "area");
  btn("发送", async () => {
    const endpoint = settings.aiEndpoint || cloudAI.endpoint,
      model = settings.aiModel || cloudAI.model;
    if (!model || !endpoint) throw Error("请先登录或在设置中填写模型和接口");
    if (!settings.aiEndpoint && cloudAI.enabled === false)
      throw Error("云端 AI 未开启");
    if (!endpoint.startsWith("https://")) throw Error("AI 接口需使用 HTTPS");
    if (!q.value.trim()) return;
    const msg = { role: "user", content: q.value.trim() };
    const messages = [...history.slice(-20), msg];
    if (cloudAI.system_prompt)
      messages.unshift({ role: "system", content: cloudAI.system_prompt });
    const r = await api.cloud({
      base: endpoint,
      path: "/chat/completions",
      method: "POST",
      token: settings.aiEndpoint ? await api.settings.getAiKey() : "",
      body: { model, messages },
    });
    const reply = r.data?.choices?.[0]?.message?.content;
    if (!reply)
      throw Error(r.error || r.data?.error?.message || "模型未返回内容");
    history.push(msg, { role: "assistant", content: reply });
    refresh("AI 助手");
  });
  btn("清空对话", () => {
    chat = [];
    show("AI 助手");
  });
  q.focus();
}
function sandbox() {
  if (!auth) {
    btn("登录后使用云沙盒", () => show("账号"));
    return;
  }
  const session = auth,
    code = field(
      "输入代码，服务器自动选择运行环境",
      runResult?.code || "",
      "area",
    ),
    files = field("附件", "", "file");
  files.multiple = true;
  const out = el("pre", runResult?.text || "运行结果将显示在这里");
  function artifacts(result) {
    for (const f of result?.artifacts || [])
      btn("保存 " + f.name, () => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))]),
        );
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      });
  }
  btn("运行", async () => {
    if (!code.value.trim()) return;
    const items = [...files.files];
    if (
      quota &&
      items.reduce((n, f) => n + f.size, 0) > quota.upload_mb * 1048576
    )
      throw Error("附件超过账号额度");
    out.textContent = "正在执行…";
    try {
      const input = [];
      for (const f of items) {
        const data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result.split(",")[1]);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(f);
        });
        input.push({ name: f.name, data });
      }
      if (session !== auth) return;
      const src = code.value,
        d = await request("sandbox/run", {
          code: src,
          runtime: "auto",
          files: input,
        });
      if (session !== auth) return;
      runResult = {
        code: src,
        text: `${d.runtime} · 退出码 ${d.exit_code}\n${d.stdout || ""}\n${d.stderr || ""}`,
        artifacts: d.artifacts,
      };
      refresh("沙盒");
    } catch (e) {
      out.textContent = e.message;
      throw e;
    }
  });
  artifacts(runResult);
}
function preferences() {
  const home = field("主页", settings.homepage),
    search = field("搜索地址，%s 代表关键词", settings.searchTemplate);
  const box = el("label", "拦截广告 "),
    check = el("input", "", box);
  check.type = "checkbox";
  check.checked = settings.adblock;
  const extra = field("额外拦截域名，每行一个", settings.adblockExtra, "area");
  el("b", "自定义 AI（留空使用云配置）");
  const endpoint = field("HTTPS 接口地址", settings.aiEndpoint),
    model = field("模型名称", settings.aiModel),
    secret = field(
      settings.hasAiKey ? "密钥已保存，留空保留" : "API 密钥",
      "",
      "password",
    );
  btn("保存设置", async () => {
    if (!web(home.value) || !web(search.value) || !search.value.includes("%s"))
      throw Error("请检查主页与搜索模板");
    const base = endpoint.value.trim();
    if ((base && !/^https:\/\//.test(base)) || (secret.value && !base))
      throw Error("请指定 HTTPS 模型接口");
    if (base !== settings.aiEndpoint || secret.value)
      await api.settings.setAiKey(secret.value);
    settings = await api.settings.set({
      homepage: home.value,
      searchTemplate: search.value,
      adblock: check.checked,
      adblockExtra: extra.value,
      aiEndpoint: base,
      aiModel: model.value.trim(),
    });
    show("设置");
    toast("已保存");
  });
  if (settings.hasAiKey)
    btn("移除密钥", async () => {
      settings = await api.settings.setAiKey("");
      show("设置");
    });
}
function show(name, text = "") {
  $("#title").textContent = name;
  $("aside").hidden = false;
  panel.replaceChildren();
  $("#account").textContent = auth ? "账号" : "登录";
  if (name === "账号") account();
  else if (name === "设置") preferences();
  else if (name === "AI 助手") ai(text);
  else if (name === "沙盒") sandbox();
  else if (name === "下载") {
    if (!downloads.length) el("div", "本次会话暂无下载");
    for (const d of downloads)
      el("pre", d.filename + " · " + d.state + "\n" + (d.path || ""));
  } else {
    const saved = name === "书签",
      rows = saved ? books() : read("history");
    if (saved && auth)
      btn("同步手机书签", async () => toast(`已同步 ${await sync()} 条书签`));
    if (!saved && rows.length)
      btn("清空本机历史", () => {
        write("history", []);
        show(name);
      });
    if (!rows.length) el("div", "暂无" + name);
    for (const x of rows) {
      const row = el("div");
      btn((x.title || x.url) + "\n" + x.url, () => navigate(x.url), row);
      if (saved) btn("移除", () => change({ ...x, deleted: true }), row);
    }
  }
  $("aside").scrollTop = name === "AI 助手" ? 999999 : 0;
}
for (const b of document.querySelectorAll("[data-page]"))
  b.onclick = () => show(b.dataset.page);
safe(async () => {
  settings = await api.settings.get();
  auth = await api.auth.load();
  $("#account").textContent = auth ? "账号" : "登录";
  add();
  api.on.openTab((x) => add(x.url, x.background));
  api.on.askAi((x) => show("AI 助手", x.text));
  api.on.download((d) => {
    downloads.unshift(d);
    refresh("下载");
    toast(d.filename + " · " + d.state);
  });
  setInterval(() => {
    if (auth && !syncing) safe(sync)();
  }, 120000);
  if (auth) await profile();
})();

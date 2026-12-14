"use strict";
function endpoint(base, path) {
  const url = new URL(base);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("请填写 HTTPS 模型接口地址");
  url.pathname =
    url.pathname
      .replace(/\/+$/, "")
      .replace(/\/(chat\/completions|images\/generations)$/, "") + path;
  return url.href;
}
async function decode(response, emit) {
  const fail = (d) => {
    throw Error(
      String(
        d?.error?.message ||
          d?.message ||
          `模型请求失败 HTTP ${response.status}`,
      ).slice(0, 380),
    );
  };
  if (!response.ok) fail(await response.json().catch(() => null));
  if (!response.headers.get("content-type")?.includes("event-stream")) {
    const data = await response.json();
    const m = data.choices?.[0]?.message;
    if (!m) fail(data);
    return m;
  }
  const decoder = new TextDecoder();
  let buffer = "",
    content = "",
    calls = [],
    done = false;
  function line(s) {
    if (!s.startsWith("data:")) return;
    const raw = s.slice(5).trim();
    if (!raw) return;
    if (raw === "[DONE]") {
      done = true;
      return;
    }
    const d = JSON.parse(raw);
    if (d.error) fail(d);
    const choice = d.choices?.[0],
      delta = choice?.delta;
    if (choice?.finish_reason) done = true;
    if (!delta) return;
    if (typeof delta.content === "string") {
      content += delta.content;
      emit(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      const i = part.index ?? 0;
      if (!Number.isInteger(i) || i < 0 || i > 7) throw Error("工具序号异常");
      const c = (calls[i] ??= {
        id: "",
        type: "function",
        function: { name: "", arguments: "" },
      });
      c.id += part.id || "";
      c.function.name += part.function?.name || "";
      c.function.arguments += part.function?.arguments || "";
    }
  }
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    lines.forEach(line);
  }
  line(buffer + decoder.decode());
  if (!done) throw Error("回复中断，请重试");
  return { role: "assistant", content, tool_calls: calls.filter(Boolean) };
}
async function model(opts, signal, emit, send = fetch) {
  const { base, key, kind, body } = opts;
  const headers = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const request = (path, data) =>
    send(endpoint(base, path), {
      method: "POST",
      redirect: "error",
      headers,
      signal,
      body: JSON.stringify(data),
    });
  if (kind === "image") {
    const r = await request("/images/generations", {
      model: body.model,
      prompt: body.prompt,
      n: 1,
    });
    const d = await r.json();
    const pic = d.data?.[0];
    if (!r.ok || !pic)
      throw Error(d.error?.message || "图片生成失败，请核对绘图模型");
    if (pic.b64_json) return { image: pic.b64_json };
    if (/^https:\/\//.test(pic.url)) return { url: pic.url };
    throw Error("不支持的图片格式");
  }
  const payload = { model: body.model, messages: body.messages, stream: true };
  if (body.tools?.length) payload.tools = body.tools;
  for (let i = 0; i < 3; i++) {
    const r = await request("/chat/completions", payload);
    if ([400, 422].includes(r.status) && i < 2) {
      const why = (await r.clone().text()).slice(0, 1500);
      if (payload.tools && /tool|function.call/i.test(why)) {
        delete payload.tools;
        continue;
      }
      if (payload.stream && /stream/i.test(why)) {
        payload.stream = false;
        continue;
      }
    }
    return decode(r, emit);
  }
}
function register({ ipcMain, safeStorage, settings, key, fs, path, userDir }) {
  const jobs = new Map();
  const mcp = require("./mcp")(() => settings().mcpUrl);
  ipcMain.handle("ai:stop", (e) => jobs.get(e.sender.id)?.abort());
  ipcMain.handle("ai:run", async (e, opts) => {
    const id = e.sender.id;
    if (jobs.has(id)) return { error: "已有任务正在运行" };
    const ctrl = new AbortController();
    jobs.set(id, ctrl);
    const abort = () => ctrl.abort();
    e.sender.once("destroyed", abort);
    try {
      if (opts.kind === "mcp")
        return { result: await mcp(opts.method, opts.args, ctrl.signal) };
      const custom = settings().aiEndpoint;
      return await model(
        { ...opts, base: custom || opts.base, key: custom ? key() : "" },
        AbortSignal.any([ctrl.signal, AbortSignal.timeout(240000)]),
        (text) => {
          if (!e.sender.isDestroyed()) e.sender.send("ai:chunk", opts.id, text);
        },
      );
    } catch (err) {
      return { error: ctrl.signal.aborted ? "已停止" : err.message };
    } finally {
      jobs.delete(id);
      e.sender.removeListener("destroyed", abort);
    }
  });
  ipcMain.handle("ai:history", (_, id, items) => {
    if (!/^(guest|\d+)$/.test(String(id))) throw Error("账号无效");
    const file = path.join(userDir, `chat-${id}.bin`);
    if (items === undefined && !fs.existsSync(file)) return [];
    if (!safeStorage.isEncryptionAvailable())
      throw Error("系统加密不可用，聊天记录仅保留在内存中");
    if (items === undefined)
      return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    const temp = file + ".tmp";
    fs.mkdirSync(userDir, { recursive: true });
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(items)), {
      mode: 0o600,
    });
    fs.renameSync(temp, file);
  });
}
module.exports = { endpoint, decode, model, register };

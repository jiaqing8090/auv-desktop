"use strict";
function connect(getUrl, send = fetch) {
  let session = "",
    base = "",
    seq = 0,
    protocol = "2025-03-26";
  async function rpc(method, params, signal) {
    const url = new URL(base);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("MCP 仅支持不含凭据的 HTTPS 接口");
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (session) headers["Mcp-Session-Id"] = session;
    if (method !== "initialize") headers["MCP-Protocol-Version"] = protocol;
    const id = method.startsWith("notifications/") ? undefined : ++seq;
    const r = await send(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    });
    if (!r.ok) throw Error("MCP HTTP " + r.status);
    if (!id) return;
    if (method === "initialize")
      session = r.headers.get("mcp-session-id") || "";
    function unpack(d) {
      if (d.id !== id) throw Error("MCP 请求编号不匹配");
      if (d.error) throw Error(d.error.message);
      return d.result;
    }
    if (!r.headers.get("content-type")?.includes("event-stream"))
      return unpack(await r.json());
    let buf = "";
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const l of lines) {
        if (!l.startsWith("data:")) continue;
        const d = JSON.parse(l.slice(5));
        if (d.id === id) return unpack(d);
      }
    }
    throw Error("MCP 响应中断");
  }
  return async (method, args, signal) => {
    if (method === "list") {
      base = getUrl();
      session = "";
      const info = await rpc(
        "initialize",
        {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "auv-desktop", version: "0.2.0" },
        },
        signal,
      );
      protocol = info.protocolVersion;
      await rpc("notifications/initialized", {}, signal);
      return (await rpc("tools/list", {}, signal)).tools.slice(0, 16);
    }
    if (method !== "call" || !base || getUrl() !== base)
      throw Error("请重新连接 MCP");
    return rpc("tools/call", args, signal);
  };
}
module.exports = connect;

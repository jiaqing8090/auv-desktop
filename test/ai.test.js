const test = require("node:test"),
  assert = require("node:assert/strict");
const { model, decode, endpoint } = require("../electron/ai"),
  connect = require("../electron/mcp");
const stream = (s) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const b of Buffer.from(s)) c.enqueue(Uint8Array.of(b));
        c.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
const line = (delta) =>
  "data: " + JSON.stringify({ choices: [{ delta }] }) + "\r\n\r\n";
test("SSE split UTF-8 and tool arguments", async () => {
  let text = "";
  const m = await decode(
    stream(
      line({ content: "你好" }) +
        line({
          tool_calls: [
            {
              index: 0,
              id: "a",
              function: { name: "open_", arguments: '{"url":' },
            },
          ],
        }) +
        line({
          tool_calls: [
            {
              index: 0,
              function: { name: "page", arguments: '"https://example.org"}' },
            },
          ],
        }) +
        "data: [DONE]",
    ),
    (s) => (text += s),
  );
  assert.equal(text, "你好");
  assert.equal(m.tool_calls[0].function.name, "open_page");
  assert.equal(
    JSON.parse(m.tool_calls[0].function.arguments).url,
    "https://example.org",
  );
});
test("incomplete streams fail visibly", () =>
  assert.rejects(
    decode(stream(line({ content: "半句" })), () => {}),
    /中断/,
  ));
test("OpenAI path and unsafe URL rejection", () => {
  assert.equal(
    endpoint("https://a.test/v1/chat/completions", "/images/generations"),
    "https://a.test/v1/images/generations",
  );
  assert.throws(() => endpoint("http://a.test", "/"));
  assert.throws(() => endpoint("https://a.test/?secret=1", "/"));
});
test("chat retries unsupported streaming and tools only on explicit error", async () => {
  const calls = [];
  const m = await model(
    {
      base: "https://a.test/v1",
      body: { tools: [{}], messages: [], model: "demo" },
    },
    new AbortController().signal,
    () => {},
    async (_, opts) => {
      const b = JSON.parse(opts.body);
      calls.push(b);
      return b.tools
        ? new Response("tools unsupported", { status: 400 })
        : b.stream
          ? new Response("stream unsupported", { status: 422 })
          : Response.json({ choices: [{ message: { content: "完成" } }] });
    },
  );
  assert.equal(m.content, "完成");
  assert.equal(calls.length, 3);
});
test("image response", async () => {
  const img = await model(
    {
      base: "https://a.test",
      kind: "image",
      body: { prompt: "sea", model: "img" },
    },
    null,
    null,
    async (url) => {
      assert.match(url, /images\/generations/);
      return Response.json({ data: [{ b64_json: "YQ==" }] });
    },
  );
  assert.equal(img.image, "YQ==");
});
test("MCP initialize, notification, list and call", async () => {
  const methods = [];
  const call = connect(
    () => "https://example.org/mcp",
    async (url, opts) => {
      const { id, method } = JSON.parse(opts.body);
      methods.push(method);
      if (!id) return new Response(null, { status: 202 });
      return Response.json({
        id,
        result: {
          tools: [{ name: "demo" }],
          content: "ok",
          protocolVersion: "2025-03-26",
        },
      });
    },
  );
  const sig = new AbortController().signal;
  assert.equal((await call("list", {}, sig))[0].name, "demo");
  assert.equal((await call("call", { name: "demo" }, sig)).content, "ok");
  assert.deepEqual(methods, [
    "initialize",
    "notifications/initialized",
    "tools/list",
    "tools/call",
  ]);
});

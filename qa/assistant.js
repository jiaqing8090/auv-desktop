const { JSDOM } = require("jsdom"),
  fs = require("fs"),
  assert = require("node:assert/strict");
const w = new JSDOM(fs.readFileSync("renderer/index.html", "utf8"), {
  url: "https://localhost",
  runScripts: "outside-only",
}).window;
w.HTMLElement.prototype.scrollIntoView = () => {};
let listen,
  storage = {},
  calls = 0,
  stop,
  block = false;
w.auv = {
  settings: {
    get: () => ({
      homepage: "https://example.com",
      aiEndpoint: "https://mock.test",
      aiModel: "demo",
      imageModel: "picture",
    }),
  },
  auth: { load: () => null },
  on: { openTab() {}, askAi() {}, download() {} },
  ai: {
    listen: (f) => (listen = f),
    history: async (id, rows) =>
      rows ? (storage[id] = rows) : storage[id] || [],
    stop: () => stop?.({ error: "stopped" }),
    run: async (o) => {
      calls++;
      if (block) return new Promise((r) => (stop = r));
      if (o.kind === "image") return { image: "YQ==" };
      if (o.body.tools.length && o.body.messages.at(-1).role === "user")
        return {
          tool_calls: [
            {
              id: "test",
              function: {
                name: "open_page",
                arguments: '{"url":"https://example.org"}',
              },
            },
          ],
        };
      listen(o.id, "你好");
      return { content: "你好" };
    },
  },
};
w.eval(
  ["sync", "app", "assistant"]
    .map((f) => fs.readFileSync("renderer/" + f + ".js", "utf8"))
    .join("\n;") +
    '\nwindow.switchUser=()=>{auth={user:{id:2}};assistant.reset();show("AI 助手")}',
);
const q = (s) => w.document.querySelector(s),
  tick = () => new Promise((r) => setTimeout(r, 25));
async function click(label) {
  const b = [...w.document.querySelectorAll("button")].find(
    (x) => x.textContent === label,
  );
  assert(b, label + " missing " + q("body").textContent.slice(-180));
  b.click();
  await tick();
}
async function ask(text, label = "发送") {
  q("textarea").value = text;
  q("textarea").oninput();
  await click(label);
}
(async () => {
  await tick();
  await click("✦ AI");
  await ask("hi");
  assert.equal(q(".assistant pre").textContent, "你好");
  assert.equal(storage.guest.length, 1);
  await click("助手");
  await ask("open");
  assert.equal(q("#tabs").children.length, 1);
  await click("允许一次");
  assert.equal(q("#tabs").children.length, 2);
  await click("绘图");
  await ask("pic", "生成图片");
  assert(q("img"));
  await click("聊天");
  block = true;
  await ask("cancel");
  await click("停止生成");
  assert.equal(q("textarea").value, "cancel");
  w.switchUser();
  await tick();
  assert(!q(".assistant"));
  console.log(
    "PASS chat, consent, tool, image, stop and account isolation",
    calls,
  );
  w.close();
})().catch((e) => {
  console.error(e);
  w.close();
  process.exitCode = 1;
});

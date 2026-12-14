const { app } = require("electron");
const path = require("node:path");
app.setPath(
  "userData",
  require("node:fs").mkdtempSync(
    path.join(require("node:os").tmpdir(), "auv-check-"),
  ),
);
global.fetch = async (url, opts) => {
  if (url !== "https://mock.invalid/v1/chat/completions")
    throw Error("Unexpected network call");
  return new Response(
    'data: {"choices":[{"delta":{"content":"AUV OK"}}]}\n\ndata: [DONE]\n\n',
    { headers: { "content-type": "text/event-stream" } },
  );
};
app.once("browser-window-created", (_, win) => {
  win.webContents.once("did-finish-load", async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async()=>{
 for(let i=0;i<50&&!document.querySelector('.tab');i++)await new Promise(r=>setTimeout(r,100));
 document.querySelector('#add').click();
 document.querySelector('#account').click();
 const account=!!document.querySelector('input[type=password]');
 await window.auv.settings.set({aiEndpoint:'https://mock.invalid/v1',aiModel:'test'});
 const answer=await window.auv.ai.run({id:'check',body:{messages:[],model:'test'}});
 document.querySelector('[data-page="AI 助手"]').click();
 for(let i=0;i<40&&!document.querySelector('#panel textarea');i++)await new Promise(r=>setTimeout(r,100));
 return [document.querySelectorAll('.tab').length,account,answer.content,!!document.querySelector('#panel textarea')];
 })()`);
      console.log(result);
      app.exit(
        result[0] === 2 && result[1] && result[2] === "AUV OK" && result[3]
          ? 0
          : 1,
      );
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
  });
});
setTimeout(() => app.exit(2), 30000);
require("../electron/main");

const { app } = require("electron");
const path = require("node:path");
app.setPath(
  "userData",
  require("node:fs").mkdtempSync(
    path.join(require("node:os").tmpdir(), "auv-check-"),
  ),
);
app.once("browser-window-created", (_, win) => {
  win.webContents.once("did-finish-load", async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async()=>{
 for(let i=0;i<50&&!document.querySelector('.tab');i++)await new Promise(r=>setTimeout(r,100));
 document.querySelector('#add').click();
 document.querySelector('#account').click();
 return [document.querySelectorAll('.tab').length,!!document.querySelector('input[type=password]')];
 })()`);
      console.log(result);
      app.exit(result[0] === 2 && result[1] ? 0 : 1);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
  });
});
setTimeout(() => app.exit(2), 30000);
require("../electron/main");

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-dir-test-"));
const outJson = path.join(root, "screenshots", "sidebar-dir-test.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const report = {};
  try {
    const mod = await import(pathToFileURL(path.join(root, "packages/core/dist-bundle/index.js")).href);
    const server = await mod.startPlumeServer({ host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true });
    const win = new BrowserWindow({ width: 1280, height: 820, show: false, webPreferences: { offscreen: true } });
    await win.loadURL(server.url);
    await sleep(2000);

    const origSettings = await (await fetch(`${server.url}/api/settings`)).json();
    report.origDir = origSettings.downloadDir;

    // 点击侧栏「修改」按钮
    report.clickEdit = await win.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.classList.contains('sidebar-dir-edit-btn') || x.textContent.trim() === '修改');
      if (b) { b.click(); return true; } return false;
    })()`);
    await sleep(300);
    report.editorShown = await win.webContents.executeJavaScript(`Boolean(document.querySelector('.sidebar-dir-input'))`);

    // 修改输入框值（触发 React onChange）并点击「保存」
    const newDir = path.join(tmp, "自定义下载目录_test");
    report.newDir = newDir;
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('.sidebar-dir-input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(newDir)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    report.clickSave = await win.webContents.executeJavaScript(`(() => {
      const wrap = document.querySelector('.sidebar-dir-editor-btns');
      const b = wrap ? [...wrap.querySelectorAll('button')].find(x => x.textContent.includes('保存')) : null;
      if (b) { b.click(); return true; } return false;
    })()`);
    await sleep(1500);

    const afterSettings = await (await fetch(`${server.url}/api/settings`)).json();
    report.savedDir = afterSettings.downloadDir;
    report.dirCreatedOnDisk = fs.existsSync(newDir);
    report.editorClosedAfterSave = await win.webContents.executeJavaScript(`!document.querySelector('.sidebar-dir-input')`);
    report.ok = report.clickEdit && report.editorShown && report.clickSave && report.savedDir === newDir && report.editorClosedAfterSave;

    win.destroy();
    await server.close();
  } catch (e) {
    report.error = e?.stack || String(e);
  }
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), "utf8");
  process.exit(0);
});

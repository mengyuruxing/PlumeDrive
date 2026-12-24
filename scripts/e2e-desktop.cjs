const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "screenshots");
fs.mkdirSync(outDir, { recursive: true });
const resultFile = path.join(outDir, "e2e-results.json");
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "plume-e2e-data-"));
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function finishReport(report, exitCode) {
  try {
    fs.writeFileSync(resultFile, JSON.stringify(report, null, 2), "utf8");
  } catch {}
  process.exit(exitCode);
}

app.on("window-all-closed", (e) => e.preventDefault());
app.setPath("userData", path.join(tmpData, "electron-userdata"));

app.whenReady().then(async () => {
  try {
    const coreEntry = path.join(root, "packages", "core", "dist", "index.js");
    const mod = await import(pathToFileURL(coreEntry).href);
    const server = await mod.startPlumeServer({ host: "127.0.0.1", port: 0, dataDir: tmpData, isElectron: true });

    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      show: false,
      backgroundColor: "#0b0c12",
      webPreferences: { contextIsolation: true, nodeIntegration: false, paintWhenInitiallyHidden: true, backgroundThrottling: false },
    });
    win.webContents.on("console-message", (evOrEvent, levelArg, messageArg) => {
      if (typeof evOrEvent === "object" && evOrEvent.level !== undefined) {
        if (evOrEvent.level >= 3) errors.push(evOrEvent.message || String(evOrEvent));
      } else if (levelArg >= 3) {
        errors.push(String(messageArg));
      }
    });
    win.webContents.on("render-process-gone", (_e, details) => {
      errors.push("render-process-gone: " + JSON.stringify(details));
    });

    await win.loadURL(`${server.url}/?desktop=1`);
    await sleep(2000);

    const results = [];
    const navTargets = [
      ["概览", "概览"],
      ["极速解析", "极速解析"],
      ["网盘文件", "网盘文件"],
      ["账号中心", "账号中心"],
      ["批量转存与任务", "批量转存与任务"],
      ["下载管理", "下载管理"],
      ["AI · MCP 接入", "AI"],
      ["扩展与设置", "扩展与设置"],
    ];
    for (const [label, key] of navTargets) {
      const r = await win.webContents.executeJavaScript(`(() => {
        const b = [...document.querySelectorAll('button.nav-item')].find(x => x.textContent.includes(${JSON.stringify(key)}));
        if (b) b.click();
        return !!b;
      })()`);
      await sleep(700);
      const info = await win.webContents.executeJavaScript(`(() => ({
        activeNav: document.querySelector('.nav-item.active .nav-item-label')?.textContent || '',
        title: document.querySelector('.page-title')?.textContent || document.querySelector('.hero-title')?.textContent || '',
        toolCards: document.querySelectorAll('.tool-card').length,
        glassCards: document.querySelectorAll('.glass').length,
      }))()`);
      results.push({ target: label, clicked: r, ...info });
      if (label === "AI · MCP 接入") {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(outDir, "electron-mcp-center.png"), img.toPNG());
        } catch (e) { errors.push("mcp shot: " + e.message); }
      }
    }

    await win.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('button.nav-item')].find(x => x.textContent.includes('账号中心'));
      if (b) b.click();
    })()`);
    await sleep(700);
    const openModal = await win.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => /添加.*账号/.test(x.textContent));
      if (b) { b.click(); return b.textContent.trim(); }
      return 'no-add-btn';
    })()`);
    await sleep(900);
    const modalState = await win.webContents.executeJavaScript(`(() => {
      const p = document.querySelector('.modal-panel');
      return { open: !!p, preview: p ? p.innerText.replace(/\\n+/g, ' | ').slice(0, 300) : null };
    })()`);
    try {
      const mimg = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, "electron-add-account.png"), mimg.toPNG());
    } catch (e) { errors.push("modal shot: " + e.message); }

    try { win.destroy(); } catch {}
    try { await server.close(); } catch {}
    finishReport({ ok: true, results, openModal, modalState, consoleErrors: errors }, errors.length ? 2 : 0);
  } catch (e) {
    finishReport({ ok: false, fatal: e?.stack || String(e), consoleErrors: errors }, 1);
  }
});

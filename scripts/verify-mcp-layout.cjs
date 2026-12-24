const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-mcp-layout-"));
const outJson = path.join(root, "screenshots", "mcp-layout-metrics.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const report = {};
  try {
    const mod = await import(pathToFileURL(path.join(root, "release/PlumeDrive/resources/core-dist/index.js")).href);
    const server = await mod.startPlumeServer({
      host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true,
      webDistDir: path.join(root, "release/PlumeDrive/resources/web-dist"),
    });
    const win = new BrowserWindow({ width: 1280, height: 860, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    await win.loadURL(server.url);
    await sleep(2200);

    await win.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('button.nav-item')].find(x => x.textContent.includes('MCP'));
      if (b) b.click();
    })()`);
    await sleep(1600);

    Object.assign(report, await win.webContents.executeJavaScript(`(() => {
      const stepTitles = [...document.querySelectorAll('.mcp-step-title')].map(el => ({ text: el.textContent, height: Math.round(el.getBoundingClientRect().height), width: Math.round(el.getBoundingClientRect().width) }));
      const cards = [...document.querySelectorAll('.mcp-step-card')].map(el => Math.round(el.getBoundingClientRect().width));
      const navMcp = [...document.querySelectorAll('button.nav-item')].find(x => x.textContent.includes('MCP'));
      const pageTitle = document.querySelector('.mcp-page .page-title')?.textContent || document.querySelector('.page-title')?.textContent || '';
      return {
        pageTitle,
        navMcpText: navMcp ? navMcp.innerText.replace(/\\n/g, ' ') : null,
        hasDuplicateAIBadge: Boolean(navMcp && navMcp.querySelector('.nav-badge.ai')),
        stepTitles,
        stepCardWidths: cards,
        hasBanner: Boolean(document.querySelector('.mcp-banner')),
        toolItemsCount: document.querySelectorAll('.mcp-tool-item').length,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`));
    await win.destroy();
    await server.close();
  } catch (e) {
    report.error = e?.stack || String(e);
  }
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), "utf8");
  process.exit(0);
});

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-perf-check-"));
const outFile = path.join(root, "screenshots", "perf-css-check.json");

app.whenReady().then(async () => {
  try {
    const mod = await import(pathToFileURL(path.join(root, "packages/core/dist/index.js")).href);
    const server = await mod.startPlumeServer({ host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true });
    const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { backgroundThrottling: false, offscreen: true } });
    await win.loadURL(server.url);
    await new Promise((r) => setTimeout(r, 2000));
    const res = await win.webContents.executeJavaScript(`(() => {
      const card = document.querySelector('.provider-card');
      const soft = document.querySelector('.glass-soft');
      const orb = document.querySelector('.orb');
      const cs = card ? getComputedStyle(card) : null;
      return {
        cardTransitionProperty: cs?.transitionProperty,
        cardTransitionDuration: cs?.transitionDuration,
        softBackdropFilter: soft ? getComputedStyle(soft).backdropFilter : 'no .glass-soft on dash',
        orbFilter: orb ? getComputedStyle(orb).filter : null,
        orbAnimation: orb ? getComputedStyle(orb).animationName : null,
        mouseGlowBefore: card ? getComputedStyle(card, '::before').display : null,
        scriptsCount: performance.getEntriesByType('resource').filter(r => r.initiatorType === 'script' || r.name.endsWith('.js')).length,
      };
    })()`);
    fs.writeFileSync(outFile, JSON.stringify(res, null, 2));
    win.destroy();
    await server.close();
    process.exit(0);
  } catch (e) {
    fs.writeFileSync(outFile, JSON.stringify({ error: String(e) }));
    process.exit(1);
  }
});

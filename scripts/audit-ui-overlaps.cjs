const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-ui-audit-"));
const outDir = path.join(root, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const report = {};
  try {
    const mod = await import(pathToFileURL(path.join(root, "packages/core/dist-bundle/index.js")).href);
    const server = await mod.startPlumeServer({
      host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true,
      webDistDir: path.join(root, "packages/web/dist"),
    });
    const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    await win.loadURL(server.url);
    await sleep(2500);

    const navs = await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].map(b => b.innerText.replace(/\\n/g,' ').trim())`);
    console.log("navs:", navs);

    for (let idx = 0; idx < navs.length; idx++) {
      await win.webContents.executeJavaScript(`(() => {
        const b = [...document.querySelectorAll('button.nav-item')][${idx}];
        if (b) b.click();
      })()`);
      await sleep(1500);
      const info = await win.webContents.executeJavaScript(`(() => {
        const vis = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
        };
        const overlap = (a, b) => {
          const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
          const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
          return x * y;
        };
        const btns = [...document.querySelectorAll('button, a, [role="button"]')].filter(el => vis(el) && !el.closest('[aria-hidden="true"]'));
        const overlaps = [];
        for (let i = 0; i < btns.length; i++) {
          for (let j = i + 1; j < btns.length; j++) {
            const a = btns[i], b = btns[j];
            if (a.contains(b) || b.contains(a)) continue;
            const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            const ov = overlap(ra, rb);
            const minA = Math.min(ra.width * ra.height, rb.width * rb.height);
            if (ov > minA * 0.2 && ov > 16) {
              overlaps.push({
                a: (a.innerText || a.title || a.className).toString().trim().replace(/\\s+/g, ' ').slice(0, 40),
                b: (b.innerText || b.title || b.className).toString().trim().replace(/\\s+/g, ' ').slice(0, 40),
                aRect: [Math.round(ra.x), Math.round(ra.y), Math.round(ra.width), Math.round(ra.height)],
                bRect: [Math.round(rb.x), Math.round(rb.y), Math.round(rb.width), Math.round(rb.height)],
                pct: Math.round(ov / minA * 100),
              });
            }
          }
        }
        // 卡片/面板按钮列表与卡片标题概览（看功能重叠）
        const cards = [...document.querySelectorAll('.glass-card, .glass-soft, .page-card, section')].filter(vis).slice(0, 25).map(c => {
          const titleEl = c.querySelector('h1,h2,h3,.card-title,.section-title,[class*="title"]');
          const bs = [...c.querySelectorAll('button')].filter(vis).map(b => (b.innerText || b.title || '').trim().replace(/\\s+/g,' ').slice(0,24)).filter(Boolean);
          return { title: titleEl ? titleEl.innerText.trim().slice(0,30) : '', buttons: [...new Set(bs)].slice(0, 10) };
        });
        return {
          h1: document.querySelector('h1')?.innerText || '',
          overlaps,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          cards,
          allButtonLabels: [...new Set(btns.map(b => (b.innerText || b.title || '').trim().replace(/\\s+/g,' ')).filter(t => t && t.length < 30))],
        };
      })()`);
      report[navs[idx]] = info;
      const png = path.join(outDir, `audit-page-${idx}.png`);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(png, img.toPNG());
    }
    win.destroy();
    await server.close();
  } catch (e) {
    report.error = e?.stack || String(e);
  }
  fs.writeFileSync(path.join(outDir, "ui-audit.json"), JSON.stringify(report, null, 2), "utf8");
  process.exit(0);
});

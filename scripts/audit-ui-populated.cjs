const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-ui-audit2-"));
const outDir = path.join(root, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 写一个 preload 拦截 API 返回模拟数据，以便渲染真实按钮卡片
const preloadPath = path.join(tmp, "mock-preload.cjs");
fs.writeFileSync(preloadPath, `
window.addEventListener('DOMContentLoaded', () => {});
const origFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('/api/accounts') && (!init || !init.method || init.method === 'GET')) {
    const providers = ['quark','baidu','pan123','ilanzou'];
    const accs = providers.map((p,i) => ({
      id: 'acc'+i, provider: p, label: '测试主账号超长备注名称'+i, nickname: '用户昵称'+i,
      maskedCredential: '••••••••••••abcd', authMethod: 'cookie', createdAt: Date.now(), updatedAt: Date.now(),
      lastVerifiedAt: Date.now(), status: i===2 ? 'expired' : 'active', statusMessage: i===2 ? '123 校验未通过：api.123278.com code=401 cookie token is empty' : undefined,
      capabilities: { parseShare:true, saveShare:true, listOwnFiles:true, getDownloadLink:true }
    }));
    return new Response(JSON.stringify(accs), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return origFetch(input, init);
};
`, "utf8");

const DETECT_JS = `(() => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' && r.bottom > 0 && r.top < window.innerHeight;
  };
  const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  // 检测按钮之间，以及按钮与其它文本/输入框容器之间的重叠
  const els = [...document.querySelectorAll('button, a, [role="button"], input, .pill, .account-name, .topbar > *')].filter(el => vis(el) && !el.closest('[aria-hidden="true"]'));
  const overlaps = [];
  for (let i = 0; i < els.length; i++) {
    for (let j = i + 1; j < els.length; j++) {
      const a = els[i], b = els[j];
      if (a.contains(b) || b.contains(a)) continue;
      // 忽略纯容器包含关系：只报叶级控件之间的碰撞
      if (a.tagName !== 'BUTTON' && b.tagName !== 'BUTTON' && (a.querySelector('button') || b.querySelector('button'))) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const ov = overlap(ra, rb);
      const minA = Math.min(ra.width * ra.height, rb.width * rb.height);
      if (ov > minA * 0.15 && ov > 16) {
        overlaps.push({
          a: (a.innerText || a.title || a.className).toString().trim().replace(/\\s+/g, ' ').slice(0, 36),
          b: (b.innerText || b.title || b.className).toString().trim().replace(/\\s+/g, ' ').slice(0, 36),
          aRect: [Math.round(ra.x), Math.round(ra.y), Math.round(ra.width), Math.round(ra.height)],
          bRect: [Math.round(rb.x), Math.round(rb.y), Math.round(rb.width), Math.round(rb.height)],
          pct: Math.round(ov / minA * 100),
        });
      }
    }
  }
  // 也检查卡片内部横向 flex 溢出（按钮超出卡片右边界）
  const overflowBtns = [];
  document.querySelectorAll('.account-card, .glass-card, .glass-soft, .topbar').forEach(card => {
    const cr = card.getBoundingClientRect();
    if (cr.width < 10) return;
    card.querySelectorAll('button').forEach(b => {
      if (!vis(b)) return;
      const br = b.getBoundingClientRect();
      if (br.right > cr.right + 2 || br.left < cr.left - 2) {
        overflowBtns.push({ card: card.className.slice(0,30), btn: (b.innerText||b.title||'').trim().slice(0,20), overflowRight: Math.round(br.right - cr.right) });
      }
    });
  });
  return { overlaps, overflowBtns };
})()`;

app.whenReady().then(async () => {
  const report = {};
  try {
    const mod = await import(pathToFileURL(path.join(root, "packages/core/dist-bundle/index.js")).href);
    const server = await mod.startPlumeServer({
      host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true,
      webDistDir: path.join(root, "packages/web/dist"),
    });
    for (const w of [1280, 1080]) {
      const win = new BrowserWindow({ width: w, height: 860, show: false, webPreferences: { offscreen: true, backgroundThrottling: false, preload: preloadPath } });
      await win.loadURL(server.url);
      await sleep(2200);
      // 账号中心
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b=>b.textContent.includes('账号中心'))?.click()`);
      await sleep(1200);
      report[`accounts_${w}`] = await win.webContents.executeJavaScript(DETECT_JS);
      fs.writeFileSync(path.join(outDir, `audit2-accounts-${w}.png`), (await win.webContents.capturePage()).toPNG());

      // 添加网盘账号弹窗
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('添加网盘账号'))?.click()`);
      await sleep(800);
      report[`addModal_${w}`] = await win.webContents.executeJavaScript(DETECT_JS);
      fs.writeFileSync(path.join(outDir, `audit2-modal-${w}.png`), (await win.webContents.capturePage()).toPNG());
      await win.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));`);
      await sleep(300);

      // 极速解析
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b=>b.textContent.includes('极速解析'))?.click()`);
      await sleep(1000);
      report[`parse_${w}`] = await win.webContents.executeJavaScript(DETECT_JS);

      // MCP
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b=>b.textContent.includes('MCP'))?.click()`);
      await sleep(1000);
      report[`mcp_${w}`] = await win.webContents.executeJavaScript(DETECT_JS);

      win.destroy();
    }
    await server.close();
  } catch (e) {
    report.error = e?.stack || String(e);
  }
  fs.writeFileSync(path.join(outDir, "ui-audit2.json"), JSON.stringify(report, null, 2), "utf8");
  process.exit(0);
});

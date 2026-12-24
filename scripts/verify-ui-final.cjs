const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, clipboard } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-verify-"));
const outDir = path.join(root, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHECK_OVERLAPS = `(rootSelector) => {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) return { err: 'root not found' };
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.bottom > 0 && r.top < window.innerHeight;
  };
  const btns = [...root.querySelectorAll('button, a')].filter(vis);
  const overlaps = [];
  for (let i = 0; i < btns.length; i++) {
    for (let j = i + 1; j < btns.length; j++) {
      const a = btns[i], b = btns[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const ox = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
      const oy = Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
      const ov = ox * oy, minA = Math.min(ra.width * ra.height, rb.width * rb.height);
      if (ov > minA * 0.15 && ov > 16) overlaps.push([(a.innerText||a.title||'').trim().slice(0,20), (b.innerText||b.title||'').trim().slice(0,20), Math.round(ov/minA*100)]);
    }
  }
  return { count: overlaps.length, overlaps: overlaps.slice(0, 8) };
}`;

app.whenReady().then(async () => {
  const report = {};
  const snap = async (win, file) => {
    for (let i = 0; i < 4; i++) {
      try {
        await sleep(500);
        const img = await win.webContents.capturePage();
        if (!img.isEmpty()) { fs.writeFileSync(path.join(outDir, file), img.toPNG()); return; }
      } catch (e) { report["shot_" + file] = String(e.message || e); }
    }
  };
  try {
    const mod = await import(pathToFileURL(path.join(root, "release/PlumeDrive/resources/core-dist/index.js")).href);
    const server = await mod.startPlumeServer({
      host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true,
      webDistDir: path.join(root, "release/PlumeDrive/resources/web-dist"),
    });

    // 1) 验证 MCP HTTP initialize 响应包含 instructions
    const mcpCfg = await (await fetch(`${server.url}/api/mcp/config`)).json();
    report.mcpConfigHasInstructions = Boolean(mcpCfg.instructions && mcpCfg.instructions.length > 100);
    report.openCodeHasCodemodeFalse = mcpCfg.openCode?.mcp?.servers?.plumedrive?.codemode === false;
    report.claudeTypeHttp = mcpCfg.claudeDesktop?.mcpServers?.plumedrive?.type === "http";

    const initResp = await fetch(mcpCfg.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify", version: "1.0" } } }),
    });
    const initText = await initResp.text();
    const jsonLine = initText.split("\n").map((l) => l.replace(/^data:\s*/, "").trim()).filter(Boolean).map((s) => { try { return JSON.parse(s); } catch { return null; } }).find((j) => j && j.result);
    report.mcpInitializeInstructionsLen = jsonLine?.result?.instructions?.length || 0;

    // 2) 真实可见窗口 UI 检查
    const win = new BrowserWindow({ width: 1366, height: 860, show: true, webPreferences: { backgroundThrottling: false, preload: path.join(root, "packages/desktop/dist/preload.js") } });
    await win.loadURL(server.url);
    await sleep(2500);

    // 概览页
    report.dashboardOverlaps = await win.webContents.executeJavaScript(`(${CHECK_OVERLAPS})(null)`);
    report.dashboardHasOldPasteBox = await win.webContents.executeJavaScript(`Boolean(document.querySelector('.paste-textarea'))`);
    report.dashboardHasPromptBox = await win.webContents.executeJavaScript(`document.body.innerText.includes('AI 一句话接入')`);
    await snap(win, "verify-dash.png");

    // MCP 页 + 点击「复制连接配置+接入规范」
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b=>b.textContent.includes('MCP'))?.click()`);
    await sleep(1800);
    report.mcpPageOverlaps = await win.webContents.executeJavaScript(`(${CHECK_OVERLAPS})('.mcp-page')`);
    report.mcpPageHasOldPrompts = await win.webContents.executeJavaScript(`document.body.innerText.includes('示例话术')`);
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('复制「连接配置'))?.click()`);
    await sleep(600);
    const clipRaw = await win.webContents.executeJavaScript(`navigator.clipboard.readText()`).catch(() => "") || "";
    const clipText = String(clipRaw || clipboard.readText() || "");
    report.copiedHasConfig = clipText.includes("## 1. 连接配置") && clipText.includes("```json");
    report.copiedHasInstructions = clipText.includes("## 2. 工具调用规范") && clipText.includes("parse_share");
    report.copiedNoChitChat = !clipText.includes("帮我解析这个分享链接，列出里面的视频文件");
    report.copiedSample = clipText.slice(0, 320);
    await snap(win, "verify-mcp.png");

    // 账号中心 + 弹窗（真实可见窗口等动画完全结束）
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b=>b.textContent.includes('账号中心'))?.click()`);
    await sleep(1200);
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('添加网盘账号'))?.click()`);
    await sleep(2200);
    report.modalInternalOverlaps = await win.webContents.executeJavaScript(`(${CHECK_OVERLAPS})('.modal-panel')`);
    report.modalOverlapsViewportBounds = await win.webContents.executeJavaScript(`(() => { const r = document.querySelector('.modal-panel')?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height), withinViewport: r.right <= window.innerWidth && r.bottom <= window.innerHeight } : null; })()`);
    await snap(win, "verify-modal.png");

    win.destroy();
    await server.close();
  } catch (e) {
    report.error = e?.stack || String(e);
  }
  fs.writeFileSync(path.join(outDir, "verify-ui-report.json"), JSON.stringify(report, null, 2), "utf8");
  process.exit(0);
});

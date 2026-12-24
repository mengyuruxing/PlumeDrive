const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-dl-ui-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const report = {};
  const bufFast = require("node:crypto").randomBytes(3 * 1024 * 1024);
  const bufSlow = require("node:crypto").randomBytes(32 * 1024 * 1024);

  function serveRange(req, res, buf, throttleMs) {
    let start = 0, end = buf.length - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (m) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1; status = 206; }
    }
    const len = end - start + 1;
    res.writeHead(status, { "Content-Type": "application/octet-stream", "Content-Length": String(len), ...(status === 206 ? { "Content-Range": `bytes ${start}-${end}/${buf.length}` } : {}), "Accept-Ranges": "bytes" });
    if (req.method === "HEAD") { res.end(); return; }
    if (!throttleMs) { res.end(buf.subarray(start, end + 1)); return; }
    let pos = start;
    const timer = setInterval(() => {
      if (res.destroyed || res.writableEnded) { clearInterval(timer); return; }
      const next = Math.min(end + 1, pos + 128 * 1024);
      res.write(buf.subarray(pos, next));
      pos = next;
      if (pos >= end + 1) { clearInterval(timer); res.end(); }
    }, throttleMs);
    res.on("close", () => clearInterval(timer));
  }

  const fileSrv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/fast.bin") { serveRange(req, res, bufFast, 0); return; }
    if (u.pathname === "/slow.bin") { serveRange(req, res, bufSlow, 120); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => fileSrv.listen(0, "127.0.0.1", r));
  const fBase = `http://127.0.0.1:${fileSrv.address().port}`;

  let server;
  try {
    const mod = await import(pathToFileURL(path.join(root, "packages/core/dist-bundle/index.js")).href);
    server = await mod.startPlumeServer({ host: "127.0.0.1", port: 0, dataDir: tmp, isElectron: true, webDistDir: path.join(root, "packages/web/dist") });
    const win = new BrowserWindow({ width: 1366, height: 860, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    await win.loadURL(server.url);
    await sleep(2200);

    // 切到下载管理页（空状态）
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button.nav-item')].find(b => b.textContent.includes('下载管理'))?.click()`);
    await sleep(1000);
    report.emptyPageVisible = await win.webContents.executeJavaScript(`document.body.innerText.includes('下载管理')`);

    // 建 1 个快任务（完成）+ 1 个慢任务（下载中）
    const post = async (p, body) => (await fetch(server.url + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
    const d1 = await post("/api/download/url", { url: `${fBase}/fast.bin`, fileName: "演示-已完成的小文件.bin", targetDir: path.join(tmp, "ui-dl") });
    const d2 = await post("/api/download/url", { url: `${fBase}/slow.bin`, fileName: "演示-下载中的大文件.bin", targetDir: path.join(tmp, "ui-dl") });

    await sleep(3000);
    report.domTaskRowsBefore = await win.webContents.executeJavaScript(`(() => {
      const text = document.body.innerText;
      return { hasFastName: text.includes('演示-已完成的小文件.bin'), hasSlowName: text.includes('演示-下载中的大文件.bin'), hasCompletedTag: text.includes('已完成'), hasDownloadingTag: text.includes('下载中') || text.includes('进行中') };
    })()`);

    // 测试暂停按钮（精确锁定目标卡片内 title=暂停 的按钮）
    report.pauseClick = await win.webContents.executeJavaScript(`(() => {
      const card = [...document.querySelectorAll('.dl-card')].find(c => c.querySelector('.dl-name')?.textContent === '演示-下载中的大文件.bin');
      const btn = card ? card.querySelector('button[title="暂停"]') : null;
      if (btn) { btn.click(); return true; }
      return false;
    })()`);
    await sleep(1200);
    const listAfterPause = await (await fetch(`${server.url}/api/downloads`)).json();
    report.statusAfterPauseClick = listAfterPause.find((t) => t.id === d2.id)?.status;

    // 测试继续按钮
    report.resumeClick = await win.webContents.executeJavaScript(`(() => {
      const card = [...document.querySelectorAll('.dl-card')].find(c => c.querySelector('.dl-name')?.textContent === '演示-下载中的大文件.bin');
      const btn = card ? card.querySelector('button[title="继续下载"]') : null;
      if (btn) { btn.click(); return true; }
      return false;
    })()`);
    await sleep(1200);
    const listAfterResume = await (await fetch(`${server.url}/api/downloads`)).json();
    report.statusAfterResumeClick = listAfterResume.find((t) => t.id === d2.id)?.status;

    // 测试筛选标签页切换：再补一个暂停任务，验证切到「已完成」只显示已完成项
    const d3 = await post("/api/download/url", { url: `${fBase}/slow.bin`, fileName: "演示-被暂停的其他文件.bin", targetDir: path.join(tmp, "ui-dl") });
    await sleep(800);
    await post(`/api/downloads/${d3.id}/control`, { action: "pause" });
    await sleep(800);
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].filter(b => b.closest('.segmented')).find(b => b.textContent.trim().startsWith('已完成'))?.click()`);
    await sleep(700);
    report.completedFilterShowsOnlyCompleted = await win.webContents.executeJavaScript(`({ fast: document.body.innerText.includes('演示-已完成的小文件.bin'), slow: document.body.innerText.includes('演示-下载中的大文件.bin'), pausedHidden: !document.body.innerText.includes('演示-被暂停的其他文件.bin') })`);
    // 测试文件名搜索过滤（回到全部再搜索）
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button')].filter(b => b.closest('.segmented')).find(b => b.textContent.trim().startsWith('全部'))?.click()`);
    await sleep(300);
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('input[placeholder="搜索文件名…"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '已完成的小文件');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(500);
    report.searchFilterWorks = await win.webContents.executeJavaScript(`({ showsFast: document.body.innerText.includes('演示-已完成的小文件.bin'), hidesPaused: !document.body.innerText.includes('演示-被暂停的其他文件.bin') })`);
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('input[placeholder="搜索文件名…"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);

    // 回到全部截图
    await win.webContents.executeJavaScript(`[...document.querySelectorAll('button, .segmented-item')].find(b => b.textContent.trim().startsWith('全部'))?.click()`);
    await sleep(600);
    const png = path.join(root, "screenshots/downloads-e2e-page.png");
    for (let i = 0; i < 4; i++) {
      try { fs.writeFileSync(png, (await win.webContents.capturePage()).toPNG()); break; } catch { await sleep(400); }
    }

    // 清理慢任务并点「清空已完成」按钮
    await post(`/api/downloads/${d2.id}/control`, { action: "cancel" });
    await sleep(500);
    report.clearCompletedClick = await win.webContents.executeJavaScript(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('清空已完成'));
      if (b && !b.disabled) { b.click(); return true; } return false;
    })()`);
    await sleep(1200);
    const listAfterClear = await (await fetch(`${server.url}/api/downloads`)).json();
    report.fastRemovedAfterClear = !listAfterClear.some((t) => t.id === d1.id);

    report.ok =
      report.domTaskRowsBefore?.hasFastName && report.domTaskRowsBefore?.hasSlowName &&
      report.pauseClick && report.statusAfterPauseClick === "paused" &&
      report.resumeClick && ["downloading", "queued", "completed"].includes(report.statusAfterResumeClick) &&
      report.completedFilterShowsOnlyCompleted?.fast && report.completedFilterShowsOnlyCompleted?.slow && report.completedFilterShowsOnlyCompleted?.pausedHidden &&
      report.searchFilterWorks?.showsFast && report.searchFilterWorks?.hidesPaused &&
      report.clearCompletedClick && report.fastRemovedAfterClear;

    win.destroy();
  } catch (e) {
    report.error = e.stack || String(e);
  }
  fs.writeFileSync(path.join(root, "screenshots/downloads-e2e.json"), JSON.stringify(report, null, 2), "utf8");
  fileSrv.close();
  if (server) await server.close().catch(() => {});
  process.exit(0);
});

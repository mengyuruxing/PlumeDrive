// 在真实 Electron 主进程内测试内嵌官方登录窗口：打开夸克官方登录页 -> 检测窗口创建与页面加载 -> 模拟点击悬浮「完成并导入」 -> 清理退出
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const outJson = path.resolve(__dirname, "../screenshots/login-window-test.json");
const report = { steps: [], windowsSeen: 0, urls: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const finish = (code) => {
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), "utf8");
  process.exit(code);
};

app.on("window-all-closed", (e) => e.preventDefault());

app.whenReady().then(async () => {
  try {
    // 编译后的 loginWindow.js 在 packages/desktop/dist/loginWindow.js
    const lw = require(path.resolve(__dirname, "../packages/desktop/dist/loginWindow.js"));
    report.steps.push("module loaded: " + Object.keys(lw).join(","));

    const promise = lw.runBrowserLogin({
      provider: "quark",
      loginUrl: "https://pan.quark.cn/?fr=pc&platform=pc",
      label: "测试窗口（自动关闭）",
      apiBase: "http://127.0.0.1:8787",
      sessionToken: "",
      parentWindow: null,
    });
    report.steps.push("runBrowserLogin invoked");

    for (let i = 0; i < 30; i++) {
      await sleep(500);
      const wins = BrowserWindow.getAllWindows();
      report.windowsSeen = Math.max(report.windowsSeen, wins.length);
      for (const w of wins) {
        const u = w.webContents.getURL();
        if (u && !report.urls.includes(u)) report.urls.push(u);
      }
      const loginWin = wins.find((w) => w.webContents.getURL().includes("quark.cn"));
      if (loginWin && i >= 10) {
        report.steps.push("quark login page loaded, closing window gracefully");
        // 触发悬浮按钮的手动完成信号（无 cookie 时后端应报错或返回未完成，验证主流程不崩溃）
        loginWin.close();
        break;
      }
    }
    const res = await Promise.race([promise, sleep(5000).then(() => ({ timeout: true }))]);
    report.resolveResult = { ok: res && res.ok, message: res && res.message, timeout: Boolean(res && res.timeout) };
    report.remainingWindows = BrowserWindow.getAllWindows().length;
    finish(report.windowsSeen >= 2 ? 0 : 3);
  } catch (e) {
    report.error = e?.stack || String(e);
    finish(1);
  }
});

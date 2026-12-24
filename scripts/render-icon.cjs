// 在 Electron 渲染器中把 SVG 光栅化为高清 PNG 图标（窗口、托盘、网页 favicon、便携包共用）
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const root = path.resolve(__dirname, "..");
const buildDir = path.join(root, "packages/desktop/build");
const webPublic = path.join(root, "packages/web/public");
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(webPublic, { recursive: true });

const svg = fs.readFileSync(path.join(root, "packages/web/src/components/BrandLogo.tsx"), "utf8")
  .split("export const BRAND_SVG_RAW = `")[1].split("`")[0];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 256, height: 256, show: false, frame: false, transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true },
  });
  const html = `<html><body style="margin:0;padding:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 500));
  const img = await win.webContents.capturePage();
  const png = img.resize({ width: 256, height: 256, quality: "best" }).toPNG();
  fs.writeFileSync(path.join(buildDir, "icon.png"), png);
  fs.writeFileSync(path.join(webPublic, "icon.png"), png);
  console.log("icon.png written:", png.length, "bytes");
  win.destroy();
  process.exit(0);
});

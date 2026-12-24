(async () => {
  const t = await (await fetch("https://www.ilanzou.com/js/app.1787036885556.e3d2af16.js")).text();
  // 找 setCookie 调用点附近带 appToken 的位置
  const re = /setCookie\)?\("appToken|setCookie\("appToken|"appToken"\s*,/g;
  let m, n = 0;
  while ((m = re.exec(t)) && n < 8) {
    console.log("hit:", t.slice(Math.max(0, m.index - 80), m.index + 200).replace(/\s+/g, " "));
    n++;
  }
  const i2 = t.indexOf('getCookie)("appToken")');
  console.log("--- login SET appToken context ---");
  let p = 0;
  while ((p = t.indexOf('"appToken"', p)) !== -1) {
    const seg = t.slice(Math.max(0, p - 120), p + 160).replace(/\s+/g, " ");
    if (/setCookie|SET_APPTOKEN|SET_TOKEN/.test(seg)) console.log(seg);
    p += 9;
  }
})();
const fs = require("node:fs");
const base = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app/data/network";
const api = fs.readFileSync(`${base}/ILanzouApi.kt`, "utf8").split("\n");
for (let i = 0; i < api.length; i++) {
  if (/redirect|Redirect|downloadUrl|DownloadLink/.test(api[i]) && api[i].includes("fun ")) {
    console.log("=== fun at line", i + 1, "===");
    console.log(api.slice(i, i + 40).join("\n"));
  }
}

const fs = require("node:fs");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

(async () => {
  const r = await fetch("https://www.ilanzou.com/", { headers: { "User-Agent": UA } });
  const html = await r.text();
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
  console.log("scripts:", scripts);
  for (const s of scripts) {
    const u = s.startsWith("http") ? s : new URL(s, "https://www.ilanzou.com/").href;
    try {
      const t = await (await fetch(u, { headers: { "User-Agent": UA } })).text();
      console.log("bundle", u, "len", t.length);
      for (const kw of ["appToken", "localStorage.setItem", "Cookies.set"]) {
        let p = 0, hits = 0;
        while ((p = t.indexOf(kw, p)) !== -1 && hits < 5) {
          console.log(`  [${kw}]`, t.slice(Math.max(0, p - 70), p + 100).replace(/\s+/g, " "));
          p += kw.length; hits++;
        }
      }
      // 顺带找出 login 成功响应怎么存 token
      const li = t.indexOf("/unproved/login");
      if (li !== -1) console.log("  [login call]", t.slice(Math.max(0, li - 200), li + 300).replace(/\s+/g, " "));
    } catch (e) { console.log("err", u, e.message); }
  }
})();

const ref = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app/data/network/ILanzouApi.kt";
const lines = fs.readFileSync(ref, "utf8").split("\n");
const bi = lines.findIndex((l) => l.includes("fun buildUrl") || l.includes("private fun buildUrl"));
console.log("=== YunX buildUrl & commonHeaders ===");
console.log(lines.slice(Math.max(0, bi - 25), bi + 40).join("\n"));

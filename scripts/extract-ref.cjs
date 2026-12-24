const fs = require("fs");
const path = require("path");
const root = "D:/AI/开发/PlumeDrive";

function show(title, text) { console.log("\n=== " + title + " ===\n" + text); }

// 1. api client methods
const apiSrc = fs.readFileSync(root + "/packages/web/src/api.ts", "utf8").split("\n");
show("web api.ts 130-240", apiSrc.slice(129, 240).join("\n"));

// 2. manager methods
const mLines = fs.readFileSync(root + "/packages/core/src/downloader/manager.ts", "utf8").split("\n");
show("DownloadManager methods", mLines.map((l, i) => /^\s{2}(async\s+)?(resume|retry|remove|shutdown)\(/.test(l) ? `${i + 1}: ${l.trim()}` : null).filter(Boolean).join("\n"));

// 3. MCP registerTool
const mcpD = fs.readFileSync(root + "/packages/core/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.d.ts", "utf8").split("\n");
const rtIdx = mcpD.findIndex((l) => l.includes("registerTool"));
show("MCP registerTool around line " + rtIdx, mcpD.slice(Math.max(0, rtIdx - 5), rtIdx + 20).join("\n"));

// 4. CSS class selectors in styles.css (layout & common classes)
const css = fs.readFileSync(root + "/packages/web/src/styles.css", "utf8");
const cls = [...new Set([...css.matchAll(/^\.([a-zA-Z][\w-]*)/gm)].map((m) => m[1]))];
show("CSS classes (" + cls.length + ")", cls.join(", "));

// 5. Dashboard structure sample (JSX return top classes)
const dash = fs.readFileSync(root + "/packages/web/src/pages/DashboardPage.tsx", "utf8");
const retIdx = dash.indexOf("return (");
show("DashboardPage return snippet", dash.slice(retIdx, retIdx + 1800));

// 6. Quark endpoints
const qd = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/quark-mcp/quark";
if (fs.existsSync(qd)) {
  for (const f of fs.readdirSync(qd)) {
    if (f.endsWith(".go")) {
      const s = fs.readFileSync(qd + "/" + f, "utf8");
      const urls = [...new Set(s.match(/"[^"]*\/(?:file|share|task|member|auth)[^"]*"/g) || [])];
      if (urls.length) show("quark-mcp " + f, urls.join("\n"));
    }
  }
}
const kd = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app/data/network";
for (const f of ["QuarkConstants.kt", "BaiduConstants.kt"]) {
  show(f, fs.readFileSync(kd + "/" + f, "utf8"));
}
const ba = fs.readFileSync(kd + "/BaiduApi.kt", "utf8").split("\n");
show("BaiduApi.kt funs", ba.map((l, i) => /\sfun\s|"/.test(l) ? `${i + 1}: ${l.trim().slice(0, 160)}` : null).filter(Boolean).slice(0, 120).join("\n"));

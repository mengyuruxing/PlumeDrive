const fs = require("fs");
const base = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app/data/network";
const q = fs.readFileSync(base + "/QuarkApi.kt", "utf8").split("\n");
let out = [];
for (let i = 0; i < q.length; i++) {
  if (/suspend fun /.test(q[i])) out.push(q.slice(Math.max(0, i - 1), i + 42).join("\n"));
}
console.log("=== QuarkApi ===\n" + out.join("\n\n----\n\n").slice(0, 16000));
const uc = fs.readFileSync(base + "/UCConstants.kt", "utf8");
console.log("=== UC ===\n" + uc.slice(0, 3000));
const mcp = fs.readFileSync("D:/AI/开发/PlumeDrive/packages/core/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.d.ts", "utf8").split("\n");
const idx = mcp.findIndex((l) => l.includes("registerTool<"));
console.log("=== registerTool< ===\n" + mcp.slice(idx - 3, idx + 14).join("\n"));

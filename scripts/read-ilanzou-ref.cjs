const fs = require("fs");
const b = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app";
for (const f of ["ui/login/ILanzouLoginScreen.kt", "data/repository/ILanzouAccountRepository.kt"]) {
  const s = fs.readFileSync(`${b}/${f}`, "utf8").split("\n");
  console.log(`=== ${f} (${s.length} lines) ===`);
  s.forEach((l, i) => {
    if (/appToken|localStorage|cookie|Cookie|evaluateJavascript|accountMap|fetchAccount|nickName|tokenKey|TOKEN_KEY/i.test(l)) {
      console.log(`${i + 1}: ${l.trim()}`);
    }
  });
}
const api = fs.readFileSync(`${b}/data/network/ILanzouApi.kt`, "utf8").split("\n");
const idx = api.findIndex((l) => l.includes("ACCOUNT_MAP") || l.includes("account/map"));
console.log("=== ILanzouApi account map region ===");
console.log(api.slice(Math.max(0, idx - 5), idx + 45).join("\n"));

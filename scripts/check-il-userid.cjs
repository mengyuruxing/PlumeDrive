const fs = require("node:fs");
const base = "C:/Users/29846/AppData/Local/Temp/opencode/plume-refs/YunX-Desktop/desktop/src/main/kotlin/com/yunx/app/data";
for (const f of ["repository/ILanzouResolveRepository.kt", "network/ILanzouApi.kt"]) {
  const lines = fs.readFileSync(`${base}/${f}`, "utf8").split("\n");
  console.log(`=== ${f} ===`);
  lines.forEach((l, i) => {
    if (/userId|shareUserId|upUserId|uid/i.test(l)) console.log(`${i + 1}: ${l.trim()}`);
  });
}

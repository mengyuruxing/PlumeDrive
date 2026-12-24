const fs = require("fs");
const path = require("path");
function fixDir(dir, from, to) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) continue;
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    const p = path.join(dir, e.name);
    const s = fs.readFileSync(p, "utf8");
    if (s.includes(from)) {
      fs.writeFileSync(p, s.split(from).join(to), "utf8");
      console.log("fixed paths:", e.name);
    }
  }
}
fixDir("packages/web/src", "../../../core/src/types", "../../core/src/types");
fixDir("packages/web/src/pages", "../../../../core/src/types", "../../../core/src/types");
fixDir("packages/web/src/components", "../../../../core/src/types", "../../../core/src/types");

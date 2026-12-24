const fs = require("fs");
const m = fs.readFileSync("packages/desktop/src/main.ts", "utf8");
const p = fs.readFileSync("packages/desktop/src/preload.ts", "utf8");
const handles = [...m.matchAll(/ipcMain\.handle\(\s*["']([^"']+)["']/g)].map(x => x[1]);
const invokes = [...p.matchAll(/invoke\(\s*["']([^"']+)["']/g)].map(x => x[1]);
console.log("main handlers:", handles);
console.log("preload invokes:", invokes);
console.log("missing in main:", invokes.filter(i => !handles.includes(i)));

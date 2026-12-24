const ts = require("typescript");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "packages");
const files = [];
function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
}
walk(root);

let bad = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  const sf = ts.createSourceFile(
    f,
    src,
    ts.ScriptTarget.ES2022,
    true,
    f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const errs = sf.parseDiagnostics || [];
  if (errs.length) {
    bad++;
    const lines = src.slice(0, errs[0].start || 0).split("\n");
    console.log(`✗ ${path.relative(root, f)}  L${lines.length}: ${ts.flattenDiagnosticMessageText(errs[0].messageText, " ")}`);
  }
}
console.log(`Checked ${files.length} files, syntax errors: ${bad}`);
process.exit(bad ? 1 : 0);

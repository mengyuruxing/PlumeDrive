// 安全地短暂生成缺失模块的桩文件，用原生 tsc CLI 检查当前已落盘代码，结束后仅删除仍带桩标记的文件
const ts = require("typescript");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const coreDir = path.resolve(__dirname, "..", "packages", "core");
const coreSrc = path.join(coreDir, "src");
const MARK = "// __PLUME_VIRTUAL_STUB_DO_NOT_SHIP__";

const rootFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) rootFiles.push(p);
  }
})(coreSrc);

function resolveMissing(spec, fromFile) {
  if (!spec.startsWith(".")) return null;
  const dir = path.dirname(fromFile);
  const rel = spec.replace(/\.js$/, "");
  const targetTs = path.resolve(dir, rel + ".ts");
  const targetIdx = path.resolve(dir, rel, "index.ts");
  if (fs.existsSync(targetTs) || fs.existsSync(targetIdx)) return null;
  return targetTs;
}

const stubs = new Map(); // targetTs -> content
function addStub(target, fromImport) {
  let code = stubs.get(target) || MARK + "\n";
  const c = fromImport.importClause;
  if (!c) { stubs.set(target, code); return; }
  if (c.name && !code.includes("export default")) code += "declare const _def: any; export default _def;\n";
  if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
    for (const el of c.namedBindings.elements) {
      const nm = el.name.text;
      const isType = c.isTypeOnly || el.isTypeOnly;
      const line = isType ? `export type ${nm} = any;\n` : `export declare const ${nm}: any;\n`;
      if (!code.includes(isType ? `export type ${nm} =` : `export declare const ${nm}:`)) code += line;
    }
  }
  stubs.set(target, code);
}

function scanExportsFromCode(target, code) {
  // 同时用动态 import 场景补默认导出桩
  const sf = ts.createSourceFile(target, code, ts.ScriptTarget.Latest, true);
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const t = resolveMissing(st.moduleSpecifier.text, target);
      if (t) addStub(t, st);
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const t = resolveMissing(st.moduleSpecifier.text, target);
      if (t && !stubs.has(t)) stubs.set(t, MARK + "\nexport declare const _stub: any;\n");
    }
  }
}

for (const f of rootFiles) scanExportsFromCode(f, fs.readFileSync(f, "utf8"));
// 为动态 import("./x.js") 构造最小命名导出
for (const f of rootFiles) {
  const src = fs.readFileSync(f, "utf8");
  const re = /import\(["']([^"']+)["']\)\)\.(\w+)|import\(["']([^"']+)["']\)/g;
  let m;
  while ((m = re.exec(src))) {
    const spec = m[1] || m[3];
    const t = resolveMissing(spec, f);
    if (t) {
      let code = stubs.get(t) || MARK + "\n";
      if (m[2] && !code.includes(`export declare const ${m[2]}:`)) code += `export declare const ${m[2]}: any;\n`;
      if (!m[2] && !code.includes("export default")) code += "declare const _d: any; export default _d;\n";
      stubs.set(t, code);
    }
  }
}

const created = [];
try {
  for (const [target, code] of stubs) {
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, code, "utf8");
    created.push(target);
  }
  let out = "";
  try {
    out = execFileSync(process.execPath, [
      path.join(coreDir, "..", "..", "node_modules", "typescript", "bin", "tsc"),
      "--noEmit", "--strict", "--skipLibCheck", "--target", "ES2022",
      "--module", "ESNext", "--moduleResolution", "Bundler", "--esModuleInterop",
      "--resolveJsonModule", "--types", "node", ...rootFiles,
    ], { cwd: coreDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    out = String(e.stdout || "") + String(e.stderr || "");
  }
  const lines = out.split(/\r?\n/).filter((l) => {
    if (!l.trim()) return false;
    const filePart = l.split("(")[0].split(":")[0];
    return !created.some((c) => path.resolve(c) === path.resolve(filePart)) && !l.includes("__PLUME_VIRTUAL_STUB");
  });
  console.log(lines.join("\n"));
  console.log(`\nReal file TS errors: ${lines.length} (temporary stubs created: ${created.length})`);
} finally {
  for (const t of created) {
    try {
      if (fs.existsSync(t) && fs.readFileSync(t, "utf8").startsWith(MARK)) fs.unlinkSync(t);
    } catch {}
  }
}

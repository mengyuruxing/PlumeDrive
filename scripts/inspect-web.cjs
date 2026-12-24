const fs = require("fs");
const w = "D:/AI/开发/PlumeDrive/packages/web/src/";
const dash = fs.readFileSync(w + "pages/DashboardPage.tsx", "utf8");
const idx = dash.lastIndexOf("return (");
console.log("=== DashboardPage outer JSX ===\n" + dash.slice(idx, idx + 1400));

const acc = fs.readFileSync(w + "components/AddAccountModal.tsx", "utf8");
console.log("\n=== AddAccountModal props/exports ===\n" + acc.split("\n").filter(l => /^interface Props|^type Props|^export |onConnected/.test(l)).join("\n"));
const propsStart = acc.indexOf("interface Props");
if (propsStart >= 0) console.log(acc.slice(propsStart, propsStart + 500));

const side = fs.readFileSync(w + "components/Sidebar.tsx", "utf8");
console.log("\n=== Sidebar nav ===\n" + side.split("\n").filter(l => /id: "|label:|navigate\(|page ===/.test(l)).join("\n").slice(0, 1800));

const cp = fs.readFileSync(w + "components/CommandPalette.tsx", "utf8");
console.log("\n=== CommandPalette useApp destructure ===\n" + cp.slice(cp.indexOf("const {"), cp.indexOf("const {") + 400));

// Check store for navigate and providerMeta fallback behavior
const st = fs.readFileSync(w + "store.tsx", "utf8");
const navIdx = st.indexOf("const navigate =");
console.log("\n=== store navigate ===\n" + st.slice(navIdx, navIdx + 700));

// utils copyText/getDesktop signatures
const ut = fs.readFileSync(w + "utils.ts", "utf8");
console.log("\n=== utils ===\n" + ut.split("\n").filter(l => /^export (async )?function /.test(l)).join("\n"));

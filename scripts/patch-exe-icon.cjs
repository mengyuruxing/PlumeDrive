const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const pnpmDir = path.join(root, "node_modules", ".pnpm");
const reseditDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith("resedit@"));
const { NtExecutable, NtExecutableResource, Resource, Data } = require(path.join(pnpmDir, reseditDir, "node_modules", "resedit"));

const exePath = path.join(root, "release", "PlumeDrive", "PlumeDrive.exe");
const pngBuf = fs.readFileSync(path.join(root, "packages/desktop/build/icon.png"));
const pngAb = pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength);

const raw = fs.readFileSync(exePath);
const ntExe = NtExecutable.from(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const ntRes = NtExecutableResource.from(ntExe);
const existing = ntRes.entries.find((e) => e.type === 14);
const lang = existing ? existing.lang : 1033;
const gid = existing ? existing.id : 1;
const items = [Data.IconItem.from(pngAb)];
Resource.IconGroupEntry.replaceIconsForResource(ntRes.entries, gid, lang, items);
fs.writeFileSync(exePath, Buffer.from(ntExe.generate()));
console.log("EXE icon patched OK!");

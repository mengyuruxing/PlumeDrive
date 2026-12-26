// Embed the PlumeDrive 羽锋 icon into PlumeDrive.exe and set version strings, fully offline (resedit-js).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ResEdit = require("resedit");
const PE = require("pe-library");

function normalizeVersion(version) {
  const parts = String(version || "").trim().replace(/^v/i, "").split(/[.+-]/).map((x) => parseInt(x, 10));
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).map((n) => (Number.isFinite(n) && n >= 0 ? n : 0));
}

function readRootVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "package.json"), "utf8"));
    return String(pkg.version || "0.0.0");
  } catch {
    return "0.0.0";
  }
}

export function patchExeIcon(exePath, icoPath, version = readRootVersion()) {
  const data = fs.readFileSync(exePath);
  const exe = PE.NtExecutable.from(data, { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const group = groups[0] || { id: 1, lang: 1033 };
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group.id,
    group.lang,
    iconFile.icons.map((i) => i.data),
  );
  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (viList.length) {
    const vi = viList[0];
    const lang = vi.lang || group.lang || 1033;
    const ver = normalizeVersion(version);
    const verStr = ver.slice(0, 3).join(".");
    vi.setFileVersion(ver[0], ver[1], ver[2], ver[3], lang);
    vi.setProductVersion(ver[0], ver[1], ver[2], ver[3], lang);
    vi.setStringValues({ lang, codepage: 1200 }, {
      FileDescription: "PlumeDrive 云羽 - 开源多网盘聚合与 AI MCP 工作台",
      ProductName: "PlumeDrive 云羽",
      CompanyName: "PlumeDrive Contributors",
      LegalCopyright: "Copyright (C) 2026 PlumeDrive Contributors (AGPL-3.0-or-later)",
      OriginalFilename: "PlumeDrive.exe",
      InternalName: "PlumeDrive",
      FileVersion: verStr,
      ProductVersion: verStr,
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  const out = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, out);
  return { groupId: group.id, lang: group.lang, icons: iconFile.icons.length, size: out.length, versionEntries: viList.length, version: String(version).replace(/^v/i, "") };
}

if (process.argv[1] && process.argv[1].endsWith("patch-exe-icon.mjs")) {
  const [exePath, icoPath, version] = process.argv.slice(2);
  if (!exePath || !icoPath) throw new Error("usage: node tools/patch-exe-icon.mjs <exe> <icon.ico> [version]");
  console.log(JSON.stringify(patchExeIcon(exePath, icoPath, version || readRootVersion())));
}

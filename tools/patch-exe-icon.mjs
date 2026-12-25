// Embed the PlumeDrive 羽锋 icon into PlumeDrive.exe and set version strings, fully offline (resedit-js).
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ResEdit = require("resedit");
const PE = require("pe-library");

export function patchExeIcon(exePath, icoPath) {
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
    vi.setFileVersion(0, 1, 0, 0, lang);
    vi.setStringValues({ lang, codepage: 1200 }, {
      FileDescription: "PlumeDrive 云羽 - 开源多网盘聚合与 AI MCP 工作台",
      ProductName: "PlumeDrive 云羽",
      CompanyName: "PlumeDrive Contributors",
      LegalCopyright: "Copyright (C) 2026 PlumeDrive Contributors (AGPL-3.0-or-later)",
      OriginalFilename: "PlumeDrive.exe",
      InternalName: "PlumeDrive",
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  const out = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, out);
  return { groupId: group.id, lang: group.lang, icons: iconFile.icons.length, size: out.length, versionEntries: viList.length };
}

if (process.argv[1] && process.argv[1].endsWith("patch-exe-icon.mjs")) {
  const [exePath, icoPath] = process.argv.slice(2);
  if (!exePath || !icoPath) throw new Error("usage: node tools/patch-exe-icon.mjs <exe> <icon.ico>");
  console.log(JSON.stringify(patchExeIcon(exePath, icoPath)));
}

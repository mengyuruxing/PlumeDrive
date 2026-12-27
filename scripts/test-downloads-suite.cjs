/**
 * PlumeDrive 下载功能全场景自动化测试（隔离临时数据目录，不影响用户真实配置与账号）
 * 覆盖：多线程 Range、SHA-256 校验、重名冲突、默认目录、无 Range 回退、暂停/续传、取消/重试、并发上限、
 *       WebDAV 账号全流程与文件夹递归下载、OpenList 桥接全流程、真实 MCP Streamable HTTP 工具调用。
 */
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..");
/**
 * 默认使用刚打包出来的 dist-bundle；仅当显式设置 PLUME_SUITE_USE_PORTABLE=1 时才用便携包里的副本。
 * 原因：release/ 下的 core-dist 是发布产物快照，源码改动后不会自动刷新，直接用它测到的是旧内核。
 * 也支持 PLUME_CORE_BUNDLE 指定自定义内核路径（上游测试注入用）。
 */
const portableBundle = path.join(root, "release/PlumeDrive/resources/core-dist/index.js");
const builtBundle = path.join(root, "packages/core/dist-bundle/index.js");
const coreBundle = process.env.PLUME_CORE_BUNDLE
  ? path.resolve(process.env.PLUME_CORE_BUNDLE)
  : process.env.PLUME_SUITE_USE_PORTABLE === "1" && fs.existsSync(portableBundle)
    ? portableBundle
    : builtBundle;

if (!fs.existsSync(coreBundle)) {
  console.error(`找不到后端内核 bundle：${coreBundle}\n请先运行 pnpm build:bundle（或 node scripts/bundle-core.mjs）。`);
  process.exit(2);
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const xmlEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- 构造测试数据 ----------
const FILES = {
  "/files/rand-8mb.bin": crypto.randomBytes(8 * 1024 * 1024),
  "/files/rand-3mb.bin": crypto.randomBytes(3 * 1024 * 1024),
  "/files/norange.bin": crypto.randomBytes(5 * 1024 * 1024),
  "/files/slow-a.bin": crypto.randomBytes(24 * 1024 * 1024),
  "/files/slow-b.bin": crypto.randomBytes(24 * 1024 * 1024),
  "/files/flaky.bin": crypto.randomBytes(4 * 1024 * 1024),
  "/files/conc-1.bin": crypto.randomBytes(6 * 1024 * 1024),
  "/files/conc-2.bin": crypto.randomBytes(6 * 1024 * 1024),
  "/files/conc-3.bin": crypto.randomBytes(6 * 1024 * 1024),
  "/files/conc-4.bin": crypto.randomBytes(6 * 1024 * 1024),
  "/files/ol-sample.bin": crypto.randomBytes(3 * 1024 * 1024),
  "/files/ol-clip-a.bin": crypto.randomBytes(1024 * 1024),
  "/files/ol-note.txt": Buffer.from("PlumeDrive OpenList bridge test 中文内容\n", "utf8"),
  "/dav/hello-world.bin": crypto.randomBytes(4 * 1024 * 1024),
  "/dav/子目录 A/中文 文件 (1).bin": crypto.randomBytes(2.5 * 1024 * 1024),
  "/dav/子目录 A/深层/三层测试 & 数据.bin": crypto.randomBytes(1.2 * 1024 * 1024),
  "/dav/特殊 符号+文件.txt": Buffer.from("特殊字符路径测试 OK\n", "utf8"),
  // 阿里云盘 / 直链场景的合成数据（全部是本机 mock 生成，不含任何真实用户数据）
  "/files/ali-file1.bin": crypto.randomBytes(1024 * 1024 + 123),
  "/files/ali-file2.bin": crypto.randomBytes(2 * 1024 * 1024 + 7),
  "/files/ali-sub.bin": crypto.randomBytes(512 * 1024 + 11),
  // 国际网盘（Google Drive / OneDrive）场景的合成数据
  "/files/gd-file1.bin": crypto.randomBytes(1024 * 1024 + 77),
  "/files/gd-file2.bin": crypto.randomBytes(512 * 1024 + 33),
  "/files/od-file1.bin": crypto.randomBytes(1024 * 1024 + 55),
  "/files/od-file2.bin": crypto.randomBytes(512 * 1024 + 21),
};

// ---------- 阿里云盘 / 天翼云盘 mock 数据（synthetic） ----------
const PAGE_HTML = Buffer.from("<html><body><p>这不是文件，而是一个网页</p></body></html>", "utf8");
const ALI_SHARE = {
  shareId: "SyntheticShare01",
  shareToken: "synthetic-share-token-0001",
  passcode: "a1b2",
  rootName: "合成分享根",
  children: [
    { file_id: "ali-folder", name: "资料文件夹", type: "folder" },
    { file_id: "ali-file1", name: "报告 A.bin", type: "file", size: FILES["/files/ali-file1.bin"].length, category: "doc" },
    { file_id: "ali-file2", name: "安装包 B.bin", type: "file", size: FILES["/files/ali-file2.bin"].length, category: "zip" },
  ],
  folderChildren: [
    { file_id: "ali-sub", name: "子目录样本.bin", type: "file", size: FILES["/files/ali-sub.bin"].length, category: "others" },
  ],
};
const ALI_PATHS = {
  "ali-folder": "资料文件夹",
  "ali-file1": "报告 A.bin",
  "ali-file2": "安装包 B.bin",
  "ali-sub": "子目录样本.bin",
};

/** 拦截阿里云盘 / 天翼云盘 / 直链 mock 的请求，命中返回 true */
function handlePanCompatMock(pathname, req, res, helpers) {
  const { server, state } = helpers;
  const origin = `http://127.0.0.1:${server.address().port}`;
  const readBody = (cb) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => cb(body));
  };
  const sendJson = (status, obj) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(typeof obj === "string" ? obj : JSON.stringify(obj));
  };

  // ── 阿里云盘 ──
  if (pathname === "/adrive/v3/share_link/get_share_by_anonymous" || pathname === "/v2/share_link/get_share_by_anonymous") {
    return readBody(() => sendJson(200, {
      creator_name: "合成分享者",
      share_name: ALI_SHARE.rootName,
      drive_id: "synthetic-drive",
      file_count: ALI_SHARE.children.length,
    })), true;
  }
  if (pathname === "/v2/share_link/get_share_token") {
    return readBody((body) => {
      const j = (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
      if (j.share_id !== ALI_SHARE.shareId) return sendJson(404, { code: "NotFound.ShareLink", message: "not found" });
      if ((j["share_pwd"] || "") !== ALI_SHARE.passcode) return sendJson(400, { code: "SharePwdWrong", message: "wrong password" });
      sendJson(200, { share_token: ALI_SHARE.shareToken, expires_in: 7200 });
    }), true;
  }
  if (pathname === "/adrive/v2/file/list_by_share") {
    return readBody((body) => {
      if ((req.headers["x-share-token"] || "") !== ALI_SHARE.shareToken) {
        return sendJson(401, { code: "ShareLinkTokenInvalid", message: "invalid share token" });
      }
      const j = (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
      const items = j.parent_file_id === "ali-folder" ? ALI_SHARE.folderChildren : ALI_SHARE.children;
      sendJson(200, { items, next_marker: "", drive_id: "synthetic-drive" });
    }), true;
  }
  if (pathname === "/v2/file/get_share_link_download_url") {
    return readBody((body) => {
      if ((req.headers["x-share-token"] || "") !== ALI_SHARE.shareToken) {
        return sendJson(401, { code: "ShareLinkTokenInvalid", message: "invalid share token" });
      }
      const j = (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
      const rel = { "ali-file1": "/files/ali-file1.bin", "ali-file2": "/files/ali-file2.bin", "ali-sub": "/files/ali-sub.bin" }[j.file_id];
      if (!rel) return sendJson(404, { code: "NotFound.File", message: "no such file" });
      sendJson(200, { download_url: `${origin}${rel}`, url: `${origin}${rel}`, expire_sec: 900 });
    }), true;
  }
  if (pathname === "/v2/account/token") {
    return readBody((body) => {
      const j = (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
      // 只认合成 token，其它一律按无效 refresh_token 拒绝
      if (j.refresh_token !== "synthetic-refresh-token") return sendJson(400, { code: "InvalidParameter.RefreshToken", message: "refresh token invalid" });
      sendJson(200, { access_token: "synthetic-access-token", refresh_token: "synthetic-refresh-token", expires_in: 7200 });
    }), true;
  }
  if (pathname === "/v2/user/get") {
    if ((req.headers.authorization || "") !== "Bearer synthetic-access-token") return sendJson(401, { code: "AccessTokenInvalid" }), true;
    return sendJson(200, { nick_name: "合成用户", default_drive_id: "synthetic-drive" }), true;
  }
  if (pathname === "/v2/file/copy") {
    return readBody(() => sendJson(200, { file_id: "copied-synthetic", async_task_id: "task-synthetic" })), true;
  }

  // ── 天翼云盘 ──
  if (pathname === "/api/open/share/getShareInfoByCodeV2.action") {
    if (state.telecomLocked && !(req.headers.cookie || "").includes("COOKIE_LOGIN_USER")) {
      return sendJson(200, { res_code: 1, res_message: "请先登录" }), true;
    }
    return sendJson(200, { res_code: 0, shareId: "synthetic-189-id", fileName: "合成天翼分享", shareUser: "合成用户" }), true;
  }
  if (pathname === "/api/open/share/listShareDir.action") {
    return readBody((body) => {
      const form = new URLSearchParams(body || "");
      if (state.telecomLocked && !(req.headers.cookie || "").includes("COOKIE_LOGIN_USER")) {
        return sendJson(200, { res_code: 1, res_message: "请先登录" });
      }
      if ((form.get("accessCode") || "") !== "xy78") return sendJson(200, { res_code: 1, res_message: "访问码错误" });
      const isSub = form.get("fileId") === "t-sub";
      sendJson(200, {
        res_code: 0,
        fileListAO: isSub
          ? { count: 1, folderList: [], fileList: [{ id: "t-sub-file", name: "子目录文件.txt", size: FILES["/files/ali-sub.bin"].length, isFolder: 0 }] }
          : {
              count: 2,
              folderList: [{ id: "t-sub", name: "天翼子目录", isFolder: 1 }],
              fileList: [{ id: "t-file", name: "天翼样本.bin", size: FILES["/files/ali-file1.bin"].length, isFolder: 0 }],
            },
      });
    }), true;
  }
  if (pathname === "/api/open/user/getUserInfoForPortal.action") {
    if (!(req.headers.cookie || "").includes("COOKIE_LOGIN_USER")) {
      return sendJson(200, { res_code: 1, res_message: "请先登录" }), true;
    }
    return sendJson(200, { res_code: 0, userInfo: { loginName: "synthetic_user", nickName: "合成天翼用户" } }), true;
  }

  // ── 通用直链（含 Range） ──
  if (pathname === "/direct/sample.bin") {
    const { serveBuffer, FILES: F } = helpers;
    return serveBuffer(req, res, F["/files/ali-file2.bin"]), true;
  }
  if (pathname === "/direct/page.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": String(Buffer.byteLength(PAGE_HTML)) });
    return res.end(PAGE_HTML), true;
  }
  if (pathname === "/direct/noext/download") {
    const { serveBuffer, FILES: F } = helpers;
    return serveBuffer(req, res, F["/files/ali-sub.bin"]), true;
  }

  return false;
}

/** 生成 Google Drive 文件夹页面（内嵌 window['_DRIVE_ivd'] 转义 JSON），供离线 mock 使用 */
function driveFolderPage(title, entries) {
  const ivd = JSON.stringify(entries).replace(/"/g, "\\x22");
  return `<!doctype html><html><head><title>${title} - Google Drive</title></head><body><script>window['_DRIVE_ivd'] = '${ivd}';</script></body></html>`;
}

/**
 * 国际网盘（Google Drive / OneDrive）合成 mock：
 * 所有数据均由本测试脚本生成，不访问 Google / Microsoft 的真实服务，也不含任何真实账号或用户数据。
 */
function handleIntlMock(pathname, req, res, helpers) {
  const { server, serveBuffer, FILES: F } = helpers;
  const origin = `http://127.0.0.1:${server.address().port}`;

  // ── Google Drive 文件夹页面 ──
  if (pathname === "/drive/folders/gd-folder-root") {
    const html = driveFolderPage("Drive 合成文件夹", [
      ["gd-sub-folder", ["gd-folder-root"], "Drive 子目录", "application/vnd.google-apps.folder"],
      ["gdFile0001AbCdEf", ["gd-folder-root"], "Drive 样本 A.bin", "application/octet-stream"],
    ]);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(html), true;
  }
  if (pathname === "/drive/folders/gd-sub-folder") {
    const html = driveFolderPage("Drive 子目录", [
      ["gdFile0002AbCdEf", ["gd-sub-folder"], "Drive 子目录样本.bin", "application/octet-stream"],
    ]);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(html), true;
  }
  if (pathname.startsWith("/drive/folders/")) {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    return res.end("<html><title>404</title></html>"), true;
  }
  // ── Google Drive 下载端点（HEAD 取文件名/大小；GET 直接回文件，方便未来扩展） ──
  if (pathname === "/download") {
    const id = new URL(req.url, origin).searchParams.get("id");
    const map = {
      "gdFile0001AbCdEf": { rel: "/files/gd-file1.bin", name: "Drive 样本 A.bin" },
      "gdFile0002AbCdEf": { rel: "/files/gd-file2.bin", name: "Drive 子目录样本.bin" },
    };
    const hit = map[id];
    if (!hit) {
      res.writeHead(404);
      return res.end("not found"), true;
    }
    const buf = F[hit.rel];
    const headers = {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(buf.length),
      "Accept-Ranges": "bytes",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(hit.name)}`,
    };
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end(), true;
    return res.end(buf), true;
  }

  // ── OneDrive 短链：302 跳到一个「最终分享地址」，验证短链还原逻辑 ──
  if (pathname.startsWith("/od-short")) {
    res.writeHead(302, { Location: `${origin}/od-final/s!SyntheticOneDriveShare` });
    return res.end(), true;
  }
  if (pathname.startsWith("/od-final")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end("<html><body>onedrive share page</body></html>"), true;
  }

  // ── OneDrive Graph API ──
  if (pathname.startsWith("/v1.0/shares/") && pathname.endsWith("/driveItem")) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({
      id: "od-folder",
      name: "OneDrive 合成分享",
      folder: { childCount: 2 },
      parentReference: { driveId: "drive-od-1" },
      createdBy: { user: { displayName: "合成用户" } },
    })), true;
  }
  if (pathname === "/v1.0/drives/drive-od-1/items/od-folder/children") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({
      value: [
        { id: "od-sub", name: "OneDrive 子目录", folder: { childCount: 1 }, size: 0, parentReference: { driveId: "drive-od-1" } },
        {
          id: "od-file-1",
          name: "OneDrive 样本 A.bin",
          size: F["/files/od-file1.bin"].length,
          file: { mimeType: "application/octet-stream" },
          parentReference: { driveId: "drive-od-1" },
          "@microsoft.graph.downloadUrl": `${origin}/files/od-file1.bin`,
        },
      ],
    })), true;
  }
  if (pathname === "/v1.0/drives/drive-od-1/items/od-sub/children") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({
      value: [{
        id: "od-file-2",
        name: "OneDrive 子目录样本.bin",
        size: F["/files/od-file2.bin"].length,
        file: { mimeType: "application/octet-stream" },
        parentReference: { driveId: "drive-od-1" },
        "@microsoft.graph.downloadUrl": `${origin}/files/od-file2.bin`,
      }],
    })), true;
  }
  if (pathname.startsWith("/v1.0/")) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ error: { code: "itemNotFound", message: "synthetic not found" } })), true;
  }

  return false;
}


const OL_TREE = {
  "/": [
    { name: "videos", is_dir: true, size: 0, modified: "2026-12-24T10:00:00Z" },
    { name: "ol-sample.bin", is_dir: false, size: FILES["/files/ol-sample.bin"].length, modified: "2026-12-24T10:00:00Z" },
    { name: "ol-note.txt", is_dir: false, size: FILES["/files/ol-note.txt"].length, modified: "2026-12-24T10:00:00Z" },
  ],
  "/videos": [
    { name: "clip-a.bin", is_dir: false, size: FILES["/files/ol-clip-a.bin"].length, modified: "2026-12-24T10:00:00Z" },
  ],
};

function serveBuffer(req, res, buf, { allowRange = true, throttleMs = 0 } = {}) {
  let start = 0, end = buf.length - 1, status = 200;
  const range = allowRange ? req.headers.range : null;
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (m) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
      status = 206;
    }
  }
  if (start >= buf.length || start > end) {
    res.writeHead(416, { "Content-Range": `bytes */${buf.length}` });
    res.end();
    return;
  }
  const total = end - start + 1;
  const headers = {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(total),
    "Accept-Ranges": allowRange ? "bytes" : "none",
    "ETag": '"' + sha256(buf).slice(0, 16) + '"',
  };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${buf.length}`;
  res.writeHead(status, headers);
  if (req.method === "HEAD") { res.end(); return; }
  if (!throttleMs) { res.end(buf.subarray(start, end + 1)); return; }
  // 限速流：每 120ms 写 96KB（约 800KB/s 每连接）
  let pos = start;
  const step = () => {
    if (res.destroyed || res.writableEnded) return;
    const next = Math.min(end + 1, pos + 96 * 1024);
    const ok = res.write(buf.subarray(pos, next));
    pos = next;
    if (pos >= end + 1) { res.end(); return; }
    if (ok) setTimeout(step, throttleMs);
    else res.once("drain", () => setTimeout(step, throttleMs));
  };
  step();
}

function startMockServers() {
  const state = { flakyFailedOnce: false, olToken: "test-ol-token", davAuth: "Basic " + Buffer.from("davuser:davpass123").toString("base64") };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    let pathname = decodeURIComponent(u.pathname);

    // 新增网盘（阿里云盘 / 天翼云盘 / 通用直链）的合成 mock
    if (handlePanCompatMock(pathname, req, res, { server, state, serveBuffer, FILES })) return;
    // 国际网盘（Google Drive / OneDrive）的合成 mock
    if (handleIntlMock(pathname, req, res, { server, state, serveBuffer, FILES })) return;

    // OpenList mock API
    if (pathname.startsWith("/api/")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (pathname === "/api/me") {
          if ((req.headers.authorization || "") !== state.olToken) return res.end(JSON.stringify({ code: 401, message: "unauthorized" }));
          return res.end(JSON.stringify({ code: 200, data: { username: "tester" } }));
        }
        const j = (() => { try { return JSON.parse(body || "{}"); } catch { return {}; } })();
        if (pathname === "/api/fs/list") {
          const list = OL_TREE[j.path || "/"];
          if (!list) return res.end(JSON.stringify({ code: 500, message: "path not found" }));
          return res.end(JSON.stringify({ code: 200, data: { content: list } }));
        }
        if (pathname === "/api/fs/link") {
          const map = { "/ol-sample.bin": "/files/ol-sample.bin", "/ol-note.txt": "/files/ol-note.txt", "/videos/clip-a.bin": "/files/ol-clip-a.bin" };
          const rel = map[j.path];
          if (!rel) return res.end(JSON.stringify({ code: 500, message: "no link" }));
          // 模拟返回相对代理路径或绝对直链（交替测试两种解析）
          const useRelative = j.path === "/ol-note.txt";
          return res.end(JSON.stringify({ code: 200, data: { url: useRelative ? rel : `http://127.0.0.1:${server.address().port}${rel}`, content_length: FILES[rel].length } }));
        }
        res.end(JSON.stringify({ code: 404, message: "unknown api" }));
      });
      return;
    }

    // WebDAV
    if (pathname === "/dav" || pathname.startsWith("/dav/")) {
      if (req.headers.authorization !== state.davAuth) {
        res.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"' });
        res.end("Unauthorized");
        return;
      }
      if (req.method === "PROPFIND") {
        const norm = pathname.replace(/\/+$/, "") || "/dav";
        const dirs = {
          "/dav": [
            { name: "hello-world.bin", p: "/dav/hello-world.bin", dir: false },
            { name: "子目录 A", p: "/dav/子目录 A", dir: true },
            { name: "特殊 符号+文件.txt", p: "/dav/特殊 符号+文件.txt", dir: false },
          ],
          "/dav/子目录 A": [
            { name: "中文 文件 (1).bin", p: "/dav/子目录 A/中文 文件 (1).bin", dir: false },
            { name: "深层", p: "/dav/子目录 A/深层", dir: true },
          ],
          "/dav/子目录 A/深层": [
            { name: "三层测试 & 数据.bin", p: "/dav/子目录 A/深层/三层测试 & 数据.bin", dir: false },
          ],
        };
        if (!(norm in dirs)) { res.writeHead(404); res.end(); return; }
        const depth = req.headers.depth || "1";
        const items = [{ name: norm.split("/").pop() || "dav", p: norm, dir: true, self: true }];
        if (depth !== "0") items.push(...dirs[norm]);
        const xmlItems = items.map((it) => {
          const href = it.p.split("/").map(encodeURIComponent).join("/") + (it.dir ? "/" : "");
          const size = it.dir ? 0 : (FILES[it.p]?.length || 0);
          return `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:displayname>${xmlEscape(it.name)}</d:displayname><d:resourcetype>${it.dir ? "<d:collection/>" : ""}</d:resourcetype><d:getcontentlength>${size}</d:getcontentlength><d:getlastmodified>${new Date().toUTCString()}</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
        }).join("");
        const xml = `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${xmlItems}</d:multistatus>`;
        res.writeHead(207, { "Content-Type": "application/xml; charset=utf-8" });
        res.end(xml);
        return;
      }
      if (FILES[pathname]) return serveBuffer(req, res, FILES[pathname]);
      res.writeHead(404); res.end(); return;
    }

    // 普通文件端点
    if (pathname === "/files/norange.bin") {
      // 不支持 Range：忽略 Range 头一律 200 全量返回
      return serveBuffer(req, res, FILES[pathname], { allowRange: false });
    }
    if (pathname === "/files/slow-a.bin" || pathname === "/files/slow-b.bin") {
      return serveBuffer(req, res, FILES[pathname], { throttleMs: 120 });
    }
    if (pathname.startsWith("/files/conc-")) {
      return serveBuffer(req, res, FILES[pathname], { throttleMs: 60 });
    }
    if (pathname === "/files/flaky.bin") {
      if (!state.flakyFailedOnce) {
        // 前 2 秒全部返回 503，模拟临时故障
        res.writeHead(503, { "Content-Type": "text/plain" }); res.end("temporary overload"); return;
      }
      return serveBuffer(req, res, FILES[pathname]);
    }
    if (FILES[pathname]) return serveBuffer(req, res, FILES[pathname]);
    res.writeHead(404); res.end("not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state })));
}

/**
 * 把「公网网盘 API」请求改写到本机 mock：
 * 测试期间给后端内核注入 fetch 实现（setHttpContext），
 * 阿里云盘 API / 天翼云盘 API 的地址统一映射到 mock 服务器对应路径，绝不触网。
 */
const MOCK_ROUTES = {
  aliyun: {
    hosts: ["api.aliyundrive.com", "api.alipan.com"],
    paths: [
      "/adrive/v3/share_link/get_share_by_anonymous",
      "/adrive/v2/share_link/get_share_by_anonymous",
      "/v2/share_link/get_share_token",
      "/adrive/v2/file/list_by_share",
      "/v2/file/get_share_link_download_url",
      "/v2/account/token",
      "/v2/user/get",
      "/v2/file/copy",
      "/v2/file/get_download_url",
      "/adrive/v2/file/list",
    ],
  },
  aligo: {
    hosts: ["cloud.189.cn"],
    paths: [
      "/api/open/share/getShareInfoByCodeV2.action",
      "/api/open/share/listShareDir.action",
      "/api/open/file/listFiles.action",
      "/api/portal/getFileInfo.action",
      "/api/open/user/getUserInfoForPortal.action",
    ],
  },
  gdrive: {
    hosts: ["drive.google.com", "drive.usercontent.google.com", "docs.google.com"],
    prefixes: ["/drive/folders/", "/file/d/", "/download", "/document/", "/spreadsheets/", "/presentation/"],
  },
  onedrive: {
    hosts: ["graph.microsoft.com"],
    prefixes: ["/v1.0/shares/", "/v1.0/drives/"],
  },
};

function makeMockFetch(mockBase) {
  const mockPort = new URL(mockBase).port;
  return async (input, init) => {
    const raw = typeof input === "string" ? input : input.url;
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new Error(`测试拦截：无法解析的请求地址 ${raw}`);
    }
    const host = u.hostname.toLowerCase();
    // 直接访问本机 mock 服务器（http://127.0.0.1:mock端口/...）允许透传
    if ((host === "127.0.0.1" || host === "localhost") && u.protocol === "http:" && u.port === mockPort) {
      return fetch(raw, { ...init, redirect: "follow" });
    }
    // 直链适配器：https://127.0.0.1:T/<path> → mock 服务器同路径（只映射到 mock 本身，避免误伤其它地址）
    if (u.protocol === "https:" && (host === "127.0.0.1" || host === "localhost")) {
      return fetch(`${mockBase}${u.pathname}${u.search}`, { ...init, redirect: "follow" });
    }
    // OneDrive 短链：1drv.ms → mock 的短链跳转端点
    if (host === "1drv.ms" || host === "1drv.live.com") {
      return fetch(`${mockBase}/od-short${u.pathname}${u.search}`, { ...init, redirect: "follow" });
    }
    for (const conf of Object.values(MOCK_ROUTES)) {
      if (!conf.hosts.includes(host)) continue;
      const okPath = (conf.paths || []).some((p) => u.pathname === p) || (conf.prefixes || []).some((p) => u.pathname.startsWith(p));
      if (!okPath) {
        throw new Error(`测试拦截：未在 mock 中登记的网盘接口 ${raw}`);
      }
      return fetch(`${mockBase}${u.pathname}${u.search}`, { ...init, redirect: "follow" });
    }
    // 任何未登记的主机/接口一律拦截，绝不回退真实网络请求
    throw new Error(`测试拦截：未在 mock 中登记的请求 ${raw}`);
  };
}

/** 构造一个「https://127.0.0.1:mock端口/...」形式的直链（会被注入的 fetch 映射回本机 mock） */
function directUrl(origin, p) {
  return `https://${new URL(origin).host}${p}`;
}

async function api(base, method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, ok: r.ok, data };
}

let mcpId = 1;
async function mcpCall(mcpUrl, name, args) {
  const r = await fetch(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: mcpId++, method: "tools/call", params: { name, arguments: args || {} } }),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {
    for (const line of text.split("\n")) {
      const s = line.replace(/^data:\s*/, "").trim();
      if (!s) continue;
      try { const j = JSON.parse(s); if (j && (j.result || j.error)) { json = j; break; } } catch {}
    }
  }
  if (!json) throw new Error(`MCP ${name} 响应解析失败: ${text.slice(0, 200)}`);
  if (json.error) throw new Error(`MCP ${name} JSON-RPC error: ${JSON.stringify(json.error).slice(0, 200)}`);
  const res = json.result;
  const txt = (res?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  let parsed = txt;
  try { parsed = JSON.parse(txt); } catch {}
  return { isError: Boolean(res?.isError), parsed, rawText: txt };
}

async function waitTask(base, id, pred, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { data } = await api(base, "GET", "/api/downloads");
    const t = (data || []).find((x) => x.id === id);
    if (t && pred(t)) return t;
    await sleep(300);
  }
  const { data } = await api(base, "GET", "/api/downloads");
  const last = (data || []).find((x) => x.id === id);
  throw new Error(`任务 ${id} 等待超时，最后状态=${last?.status} 进度=${last?.receivedBytes}/${last?.totalBytes} 错误=${last?.error}`);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plume-dl-suite-"));
  const { server: mockServer, state: mockState } = await startMockServers();
  const mockBase = `http://127.0.0.1:${mockServer.address().port}`;

  const mod = await import(pathToFileURL(coreBundle).href);
  // 注入 fetch：公网网盘 API → 本机 mock，保证测试完全离线、可重复
  if (typeof mod.setHttpContext !== "function") {
    console.error("当前后端内核不支持 setHttpContext（请先 pnpm build:bundle 重新打包）");
    process.exit(2);
  }
  mod.setHttpContext({ fetchImpl: makeMockFetch(mockBase) });
  const plume = await mod.startPlumeServer({ host: "127.0.0.1", port: 0, dataDir: path.join(tmp, "vault"), isElectron: false });
  const base = plume.url;

  const results = [];
  const run = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({ name, ok: true, ms: Date.now() - t0, detail });
      console.log(`PASS  ${name}  (${Date.now() - t0}ms) ${detail ? "- " + JSON.stringify(detail).slice(0, 160) : ""}`);
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, error: String(e?.message || e) });
      console.log(`FAIL  ${name}: ${e?.message || e}`);
    }
  };

  // 配置隔离的默认下载目录与较低并发（用于并发上限测试）
  const defaultDir = path.join(tmp, "默认下载目录_默认");
  await api(base, "PUT", "/api/settings", { downloadDir: defaultDir, threadCount: 4, maxConcurrentTasks: 2, chunkSizeMb: 2, timeoutSeconds: 30, allowPrivateDirect: true });

  try {
    // 0. 设置保存生效校验
    await run("设置保存：默认下载目录与线程/并发参数持久化", async () => {
      const s = (await api(base, "GET", "/api/settings")).data;
      if (s.downloadDir !== defaultDir || s.threadCount !== 4 || s.maxConcurrentTasks !== 2) throw new Error(`设置未生效: ${JSON.stringify(s)}`);
      return { downloadDir: s.downloadDir };
    });

    const mcpCfg = (await api(base, "GET", "/api/mcp/config")).data;
    const mcpUrl = mcpCfg.url;

    // 1. 多线程 Range 下载
    await run("多线程 Range 下载：8MB 文件字节级 SHA-256 一致且清理断点文件", async () => {
      const tDir = path.join(tmp, "case1-range");
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/rand-8mb.bin`, fileName: "多线程测试.bin", targetDir: tDir });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.data)}`);
      const done = await waitTask(base, r.data.id, (t) => ["completed", "failed", "cancelled"].includes(t.status));
      if (done.status !== "completed") throw new Error(`下载未完成: status=${done.status} err=${done.error}`);
      const onDisk = fs.readFileSync(done.savePath);
      if (sha256(onDisk) !== sha256(FILES["/files/rand-8mb.bin"])) throw new Error("SHA-256 不一致！");
      if (fs.existsSync(done.savePath + ".plume.json")) throw new Error("完成后断点 sidecar 文件未清理");
      return { savePath: done.savePath, bytes: onDisk.length };
    });

    // 2. 重名冲突自动 (1)
    await run("重名冲突处理：重复下载同名文件自动生成 (1) 不覆盖旧文件", async () => {
      const tDir = path.join(tmp, "case1-range");
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/rand-8mb.bin`, fileName: "多线程测试.bin", targetDir: tDir });
      const done = await waitTask(base, r.data.id, (t) => ["completed", "failed"].includes(t.status));
      if (done.status !== "completed") throw new Error("重名任务下载失败: " + done.error);
      if (done.savePath === path.join(tDir, "多线程测试.bin")) throw new Error("同名文件被直接覆盖，未改名！");
      const allFiles = fs.readdirSync(tDir).filter((f) => f.endsWith(".bin"));
      if (allFiles.length !== 2) throw new Error("目录下应有 2 个 bin 文件，实际 " + allFiles.length);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/rand-8mb.bin"])) throw new Error("重命名文件内容不一致");
      return { secondName: path.basename(done.savePath), totalFilesInDir: allFiles.length };
    });

    // 3. 默认下载目录兜底
    await run("不传 targetDir 时自动使用默认下载目录（含中文路径）", async () => {
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/rand-3mb.bin`, fileName: "默认目录测试.bin" });
      const done = await waitTask(base, r.data.id, (t) => ["completed", "failed"].includes(t.status));
      if (done.status !== "completed") throw new Error(done.error);
      if (!path.resolve(done.savePath).startsWith(path.resolve(defaultDir) + path.sep)) throw new Error(`未存入默认目录: ${done.savePath}`);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/rand-3mb.bin"])) throw new Error("哈希不一致");
      return { savePath: done.savePath };
    });

    // 4. 无 Range 服务器回退
    await run("服务器不支持 Range（忽略 Range 头返回 200）时回退单流下载且字节完整", async () => {
      const tDir = path.join(tmp, "case4-norange");
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/norange.bin`, fileName: "无Range回退.bin", targetDir: tDir });
      const done = await waitTask(base, r.data.id, (t) => ["completed", "failed"].includes(t.status));
      if (done.status !== "completed") throw new Error(done.error);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/norange.bin"])) throw new Error("回退下载后字节不一致");
      return { bytes: done.receivedBytes, mode: "single-fallback-ok" };
    });

    // 5. 中文/特殊字符文件名
    await run("中文与特殊字符文件名落盘（空格、括号、+、&）", async () => {
      const tDir = path.join(tmp, "case5-special");
      const fname = "报告 & 汇总 (终版)+附件 v2.bin";
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/rand-3mb.bin`, fileName: fname, targetDir: tDir });
      const done = await waitTask(base, r.data.id, (t) => ["completed", "failed"].includes(t.status));
      if (done.status !== "completed") throw new Error(done.error);
      if (path.basename(done.savePath) !== fname) throw new Error(`文件名不一致: ${path.basename(done.savePath)}`);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/rand-3mb.bin"])) throw new Error("内容哈希不一致");
      return { fileName: path.basename(done.savePath) };
    });

    // 6. 暂停与断点续传（REST 控制 + sidecar 校验）
    await run("暂停 → 生成 .plume.json 断点文件 → 继续下载 → 最终 SHA-256 一致", async () => {
      const tDir = path.join(tmp, "case6-resume");
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/slow-a.bin`, fileName: "断点续传.bin", targetDir: tDir });
      const id = r.data.id;
      await waitTask(base, id, (t) => t.status === "downloading" && t.receivedBytes > 1024 * 1024, 30000);
      await api(base, "POST", `/api/downloads/${id}/control`, { action: "pause" });
      await sleep(600);
      const mid = (await api(base, "GET", "/api/downloads")).data.find((t) => t.id === id);
      if (mid.status !== "paused") throw new Error(`暂停后状态为 ${mid.status}`);
      const sidecars = fs.readdirSync(tDir).filter((f) => f.endsWith(".plume.json"));
      if (sidecars.length === 0) throw new Error("暂停后未生成 .plume.json 断点文件");
      const pausedBytes = mid.receivedBytes;
      await api(base, "POST", `/api/downloads/${id}/control`, { action: "resume" });
      const done = await waitTask(base, id, (t) => ["completed", "failed", "cancelled"].includes(t.status), 120000);
      if (done.status !== "completed") throw new Error(`续传失败: status=${done.status} err=${done.error}`);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/slow-a.bin"])) throw new Error("续传后 SHA-256 不一致！");
      return { pausedAtBytes: pausedBytes, finalBytes: done.receivedBytes };
    });

    // 7. MCP 控制取消 + 失败任务重试
    await run("MCP control_download_task 取消任务 → 状态变为 cancelled", async () => {
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/slow-b.bin`, fileName: "取消测试.bin", targetDir: path.join(tmp, "case7-cancel") });
      await waitTask(base, r.data.id, (t) => t.status === "downloading" && t.receivedBytes > 300 * 1024, 30000);
      const c = await mcpCall(mcpUrl, "control_download_task", { taskId: r.data.id, action: "cancel" });
      await sleep(600);
      const t = (await api(base, "GET", "/api/downloads")).data.find((x) => x.id === r.data.id);
      if (t.status !== "cancelled") throw new Error(`取消后状态为 ${t.status}（MCP 返回 isError=${c.isError}）`);
      return { finalStatus: t.status };
    });

    await run("下载失败后重试（flaky 接口先返回 503，恢复后 retry 成功且哈希一致）", async () => {
      const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/flaky.bin`, fileName: "重试测试.bin", targetDir: path.join(tmp, "case7-retry") });
      const failed = await waitTask(base, r.data.id, (t) => t.status === "failed", 30000);
      const firstErr = failed.error || "";
      // 确认第一次确实失败落终态后，先恢复服务端正常，再触发重试（无计时竞态）
      mockState.flakyFailedOnce = true;
      await api(base, "POST", `/api/downloads/${r.data.id}/control`, { action: "retry" });
      const done = await waitTask(base, r.data.id, (t) => t.status === "completed" || t.status === "failed", 60000);
      if (done.status !== "completed") throw new Error(`重试后未完成: status=${done.status} err=${done.error}`);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/flaky.bin"])) throw new Error("重试后文件哈希不一致");
      return { firstError: String(firstErr).slice(0, 60), finalStatus: done.status };
    });

    // 8. 并发任务上限
    await run("同时排队 4 个下载任务，同时处于 downloading 的数量不超过 maxConcurrentTasks(=2)", async () => {
      const ids = [];
      for (let i = 1; i <= 4; i++) {
        const r = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/conc-${i}.bin`, fileName: `并发${i}.bin`, targetDir: path.join(tmp, "case8-conc") });
        ids.push(r.data.id);
      }
      let maxSeen = 0;
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const list = (await api(base, "GET", "/api/downloads")).data.filter((t) => ids.includes(t.id));
        const running = list.filter((t) => t.status === "downloading").length;
        if (running > maxSeen) maxSeen = running;
        if (list.every((t) => t.status === "completed")) break;
        await sleep(150);
      }
      const list = (await api(base, "GET", "/api/downloads")).data.filter((t) => ids.includes(t.id));
      const doneCount = list.filter((t) => t.status === "completed").length;
      if (maxSeen > 2) throw new Error(`瞬时并发下载数 ${maxSeen} 超过了上限 2`);
      if (doneCount !== 4) throw new Error(`4 个任务未全部完成，完成数 ${doneCount}（maxSeen=${maxSeen}）`);
      for (const t of list) {
        const idx = Number(t.fileName.match(/\d+/)[0]);
        if (sha256(fs.readFileSync(t.savePath)) !== sha256(FILES[`/files/conc-${idx}.bin`])) throw new Error(`并发任务 ${t.fileName} 内容错误`);
      }
      return { maxConcurrentSeen: maxSeen, completedCount: doneCount };
    });

    // 9. WebDAV 全流程
    let davAccId = "";
    await run("WebDAV 正确账号密码建号 + 错误密码拒绝且不保存假账号", async () => {
      const good = await api(base, "POST", "/api/accounts/secret", {
        provider: "webdav", label: "本地WebDAV",
        secret: { url: `${mockBase}/dav`, username: "davuser", password: "davpass123" },
      });
      if (!good.ok) throw new Error(`正确密码建号失败: ${JSON.stringify(good.data)}`);
      davAccId = good.data.id;
      const beforeCount = (await api(base, "GET", "/api/accounts")).data.length;
      const bad = await api(base, "POST", "/api/accounts/secret", {
        provider: "webdav", label: "错误密码WebDAV",
        secret: { url: `${mockBase}/dav`, username: "davuser", password: "wrong-password" },
      });
      if (bad.ok) throw new Error("错误密码竟然建号成功了！");
      const afterCount = (await api(base, "GET", "/api/accounts")).data.length;
      if (afterCount !== beforeCount) throw new Error("失败账号被错误写入了库");
      return { goodId: davAccId, badStatus: bad.status };
    });

    await run("WebDAV 根目录与子目录列表（中文与 & + 特殊字符正确解码）", async () => {
      const rootRes = await api(base, "POST", "/api/drive/files", { accountId: davAccId, folderId: "/" });
      if (!rootRes.ok) throw new Error(JSON.stringify(rootRes.data));
      const names = rootRes.data.files.map((f) => f.name);
      if (!names.includes("hello-world.bin") || !names.includes("子目录 A") || !names.includes("特殊 符号+文件.txt")) {
        throw new Error("根目录文件名不匹配: " + names.join(","));
      }
      const sub = await api(base, "POST", "/api/drive/files", { accountId: davAccId, folderId: "子目录 A" });
      const subNames = sub.data.files.map((f) => f.name);
      if (!subNames.includes("中文 文件 (1).bin") || !subNames.includes("深层")) throw new Error("子目录不匹配: " + subNames.join(","));
      return { rootCount: names.length, subCount: subNames.length };
    });

    await run("MCP download_drive_files 下载 WebDAV 文件到指定目录（含本地路径返回）", async () => {
      const tDir = path.join(tmp, "case-webdav-mcp");
      const res = await mcpCall(mcpUrl, "download_drive_files", { accountId: davAccId, fileIds: ["hello-world.bin"], targetDir: tDir });
      if (res.isError) throw new Error("MCP 返回 isError: " + res.rawText.slice(0, 200));
      const data = res.parsed;
      const taskList = data?.tasks || (Array.isArray(data) ? data : []);
      if (!taskList.length || taskList[0].status !== "completed") throw new Error("下载未完成: " + JSON.stringify(data).slice(0, 200));
      const lp = taskList[0].localPath;
      if (!lp || !fs.existsSync(lp)) throw new Error(`本地路径不存在: ${lp}`);
      if (sha256(fs.readFileSync(lp)) !== sha256(FILES["/dav/hello-world.bin"])) throw new Error("哈希不一致");
      return { localPath: lp, allCompleted: data?.allCompleted };
    });

    await run("个人网盘文件夹递归下载（含中文、&、+、嵌套子目录）并保留目录层级", async () => {
      const tDir = path.join(tmp, "case-webdav-recurse");
      const r = await api(base, "POST", "/api/drive/download", { accountId: davAccId, fileIds: ["子目录 A"], targetDir: tDir });
      if (!r.ok) throw new Error(JSON.stringify(r.data));
      const ids = r.data.tasks.map((t) => t.id);
      if (ids.length !== 2) throw new Error(`应递归展开为 2 个文件，实际 ${ids.length}`);
      for (const id of ids) await waitTask(base, id, (t) => ["completed", "failed"].includes(t.status), 60000);
      const list = (await api(base, "GET", "/api/downloads")).data.filter((t) => ids.includes(t.id));
      for (const t of list) {
        if (t.status !== "completed") throw new Error(`${t.fileName} 下载失败: ${t.error}`);
        // 找到对应源文件
        const relKey = t.savePath.slice(path.resolve(tDir).length + 1);
        const expectedKey = "/dav/" + relKey.split(path.sep).join("/");
        if (!FILES[expectedKey]) throw new Error(`目录结构未保留！保存路径为 ${relKey}`);
        if (sha256(fs.readFileSync(t.savePath)) !== sha256(FILES[expectedKey])) throw new Error(`${relKey} 哈希不一致`);
      }
      return { files: list.map((t) => path.relative(tDir, t.savePath)) };
    });

    // 10. 新增网盘：阿里云盘 / 天翼云盘 / 通用直链（全部走本机合成 mock，不含真实账号与网络请求）
    await run("阿里云盘分享：链接+提取码解析 → 查看子目录 → 下载到本地（目录层级保留、SHA-256 一致）", async () => {
      const text = `合成分享 https://www.alipan.com/s/${ALI_SHARE.shareId} 提取码: ${ALI_SHARE.passcode}`;
      const parsed = await api(base, "POST", "/api/share/parse", { text });
      if (!parsed.ok) throw new Error(`解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "aliyun") throw new Error(`provider 应为 aliyun，实际 ${parsed.data.provider}`);
      if (parsed.data.title !== ALI_SHARE.rootName) throw new Error(`标题不符: ${parsed.data.title}`);
      const rootNames = parsed.data.files.map((f) => f.name);
      if (rootNames.join(",") !== "资料文件夹,报告 A.bin,安装包 B.bin") throw new Error(`根目录不符: ${rootNames.join(",")}`);

      const folder = parsed.data.files.find((f) => f.isDir);
      const sub = await api(base, "POST", "/api/share/children", { parseId: parsed.data.id, folderId: folder.id });
      if (!sub.ok || sub.data[0]?.name !== "子目录样本.bin") throw new Error(`子目录不符: ${JSON.stringify(sub.data).slice(0, 200)}`);

      const tDir = path.join(tmp, "case-aliyun");
      const dl = await api(base, "POST", "/api/share/download", {
        parseId: parsed.data.id,
        fileIds: [folder.id, parsed.data.files.find((f) => f.name === "报告 A.bin").id],
        targetDir: tDir,
      });
      if (!dl.ok) throw new Error(JSON.stringify(dl.data).slice(0, 300));
      const ids = dl.data.tasks.map((t) => t.id);
      if (ids.length !== 2) throw new Error(`应展开为 2 个下载任务，实际 ${ids.length}`);
      for (const id of ids) await waitTask(base, id, (t) => ["completed", "failed"].includes(t.status), 60000);
      const list = (await api(base, "GET", "/api/downloads")).data.filter((t) => ids.includes(t.id));

      const expect = {
        [path.join("资料文件夹", "子目录样本.bin")]: "/files/ali-sub.bin",
        "报告 A.bin": "/files/ali-file1.bin",
      };
      for (const t of list) {
        if (t.status !== "completed") throw new Error(`${t.fileName} 下载失败: ${t.error}`);
        const rel = path.relative(tDir, t.savePath);
        const key = FILES[expect[rel]] ? expect[rel] : FILES[expect[path.basename(rel)]];
        if (!key) throw new Error(`目录结构未保留: ${rel}`);
        if (sha256(fs.readFileSync(t.savePath)) !== sha256(FILES[key])) throw new Error(`${rel} 哈希不一致`);
      }
      return { files: list.map((t) => path.relative(tDir, t.savePath)) };
    });

    let aliAccId = "";
    await run("阿里云盘账号：refresh_token 建号（校验通过）与错误令牌拒绝且不落库", async () => {
      const ok = await api(base, "POST", "/api/accounts/secret", {
        provider: "aliyun", label: "合成阿里云盘", secret: { refreshToken: "synthetic-refresh-token" },
      });
      if (!ok.ok) throw new Error(`建号失败: ${JSON.stringify(ok.data).slice(0, 300)}`);
      aliAccId = ok.data.id;
      const before = (await api(base, "GET", "/api/accounts")).data.length;
      const bad = await api(base, "POST", "/api/accounts/secret", {
        provider: "aliyun", label: "错误令牌", secret: { refreshToken: "wrong-refresh-token" },
      });
      if (bad.ok) throw new Error("错误 refresh_token 竟然建号成功");
      const after = (await api(base, "GET", "/api/accounts")).data.length;
      if (after !== before) throw new Error("失败账号被写入了库");
      return { aliAccId, badStatus: bad.status };
    });

    await run("阿里云盘账号：Cookie 输入框粘贴 refresh_token=... 也能正确刷新令牌并建号", async () => {
      const res = await api(base, "POST", "/api/accounts/cookie", {
        provider: "aliyun", label: "Cookie粘贴阿里云盘", cookie: "refresh_token=synthetic-refresh-token",
      });
      if (!res.ok) throw new Error(`Cookie 粘贴建号失败: ${JSON.stringify(res.data).slice(0, 300)}`);
      if (res.data.provider !== "aliyun") throw new Error(`provider 不符: ${res.data.provider}`);
      return { accountId: res.data.id, nickname: res.data.nickname };
    });

    await run("跨网盘账号保护：用阿里云盘账号解析天翼云盘分享会被拒绝，凭证不会发往其它网盘", async () => {
      const res = await api(base, "POST", "/api/share/parse", {
        text: "https://cloud.189.cn/web/share?code=Synthetic189 提取码:xy78", accountId: aliAccId,
      });
      if (res.ok) throw new Error("跨网盘账号竟然解析成功");
      if (res.data?.error?.code !== "ACCOUNT_PROVIDER_MISMATCH") {
        throw new Error(`错误码不符: ${JSON.stringify(res.data).slice(0, 200)}`);
      }
      return { code: res.data.error.code };
    });

    await run("不存在的 accountId 不再静默按匿名解析：返回 ACCOUNT_NOT_FOUND", async () => {
      const res = await api(base, "POST", "/api/share/parse", {
        text: "https://pan.quark.cn/s/abc123456", accountId: "deleted-account-id",
      });
      if (res.ok) throw new Error("不存在的账号竟然解析成功");
      if (res.data?.error?.code !== "ACCOUNT_NOT_FOUND") {
        throw new Error(`错误码不符: ${JSON.stringify(res.data).slice(0, 200)}`);
      }
      return { code: res.data.error.code };
    });

    await run("阿里云盘转存：把分享内容保存到自己网盘（mock copy 接口）", async () => {
      const parsed = await api(base, "POST", "/api/share/parse", { text: `https://www.alipan.com/s/${ALI_SHARE.shareId} 提取码:${ALI_SHARE.passcode}` });
      const file = parsed.data.files.find((f) => !f.isDir);
      // 故意使用全应用默认的 targetDir="0"：阿里云盘适配器必须归一化为 "root"，不能把 "0" 发给官方接口
      const saved = await api(base, "POST", "/api/share/save", {
        parseId: parsed.data.id, fileIds: [file.id], targetAccountId: aliAccId, targetDir: "0",
      });
      if (!saved.ok) throw new Error(JSON.stringify(saved.data).slice(0, 300));
      if (!saved.data.ok || saved.data.savedCount !== 1) throw new Error(`转存结果异常: ${JSON.stringify(saved.data).slice(0, 200)}`);
      if (saved.data.targetDir !== "root") throw new Error(`targetDir 未归一化为 root: ${saved.data.targetDir}`);
      return { savedCount: saved.data.savedCount, targetDir: saved.data.targetDir, message: saved.data.message };
    });

    await run("天翼云盘分享：code= 当分享码、提取码错误有明确报错、正确提取码可浏览目录", async () => {
      const badPwd = await api(base, "POST", "/api/share/parse", { text: "https://cloud.189.cn/web/share?code=Synthetic189", pwd: "zz99" });
      if (badPwd.ok) throw new Error("错误提取码不应解析成功");

      const parsed = await api(base, "POST", "/api/share/parse", { text: "https://cloud.189.cn/web/share?code=Synthetic189 提取码:xy78" });
      if (!parsed.ok) throw new Error(`解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "aligo") throw new Error(`provider 应为 aligo，实际 ${parsed.data.provider}`);
      const names = parsed.data.files.map((f) => f.name).join(",");
      if (names !== "天翼子目录,天翼样本.bin") throw new Error(`目录不符: ${names}`);
      const sub = await api(base, "POST", "/api/share/children", { parseId: parsed.data.id, folderId: "t-sub" });
      if (!sub.ok || sub.data[0]?.name !== "子目录文件.txt") throw new Error("天翼子目录内容不符");

      // 分享文件直接下载当前未实现：必须给出明确提示，而不是拿个人盘接口硬取
      const dl = await api(base, "POST", "/api/share/download", { parseId: parsed.data.id, fileIds: [parsed.data.files.find((f) => !f.isDir).id] });
      if (dl.ok) throw new Error("天翼云盘分享文件直接下载不应被当作成功");
      const dlMsg = String(dl.data?.error?.message || "");
      if (!/暂不支持直接下载|转存/.test(dlMsg)) throw new Error(`分享下载错误提示不明确: ${dlMsg}`);
      return { files: names, pwdError: badPwd.data?.error?.code };
    });

    await run("天翼云盘：开启登录风控后，带账号 Cookie 仍能解析分享目录；无账号则提示需要登录", async () => {
      mockState.telecomLocked = true;
      try {
        // 此时尚未添加天翼云盘账号，未登录解析应被风控拒绝
        const anon = await api(base, "POST", "/api/share/parse", { text: "https://cloud.189.cn/web/share?code=Synthetic189 提取码:xy78" });
        if (anon.ok) throw new Error("风控开启时未登录解析不应成功");
        const acc = await api(base, "POST", "/api/accounts/secret", {
          provider: "aligo", label: "合成天翼账号", secret: { cookie: "COOKIE_LOGIN_USER=synthetic-user; JSESSIONID=synthetic-session" },
        });
        if (!acc.ok) throw new Error(`天翼账号建号失败: ${JSON.stringify(acc.data).slice(0, 300)}`);
        const withAcc = await api(base, "POST", "/api/share/parse", {
          text: "https://cloud.189.cn/web/share?code=Synthetic189 提取码:xy78", accountId: acc.data.id,
        });
        if (!withAcc.ok) throw new Error(`带账号 Cookie 解析失败: ${JSON.stringify(withAcc.data).slice(0, 300)}`);
        return { accountId: acc.data.id, files: withAcc.data.files.length };
      } finally {
        mockState.telecomLocked = false;
      }
    });

    await run("通用直链：混合文本中 magnet 排在前面时，合法 http 直链仍能走直链兜底解析", async () => {
      const parsed = await api(base, "POST", "/api/share/parse", {
        text: `magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567 ${directUrl(mockBase, "/direct/sample.bin")}`,
      });
      if (!parsed.ok) throw new Error(`混合文本直链解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "direct") throw new Error(`provider 应为 direct，实际 ${parsed.data.provider}`);
      return { provider: parsed.data.provider, fileName: parsed.data.files[0].name };
    });

    await run("通用直链：任意文件直链解析出真实文件名/大小（解析器离线、不触网）", async () => {
      // 故意构造「https://127.0.0.1:mock端口/...」：解析阶段由注入的 fetch 映射回本机 mock，绝不访问公网
      const parsed = await api(base, "POST", "/api/share/parse", { text: directUrl(mockBase, "/direct/sample.bin") });
      if (!parsed.ok) throw new Error(`解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "direct") throw new Error(`provider 应为 direct，实际 ${parsed.data.provider}`);
      const f = parsed.data.files[0];
      if (f.name !== "sample.bin") throw new Error(`文件名错误: ${f.name}`);
      if (f.size !== FILES["/files/ali-file2.bin"].length) throw new Error(`大小错误: ${f.size}`);
      return { fileName: f.name, size: f.size, canRange: f.meta?.canRange };
    });

    await run("通用直链：直链下载到本地（mock 端 Range 服务）并校验 SHA-256", async () => {
      const tDir = path.join(tmp, "case-direct-url");
      // 下载器与解析器都走真实 HTTP（mock 服务器），覆盖「探到大小 → 分片 Range 下载 → 哈希一致」全链路
      const task = await api(base, "POST", "/api/download/url", { url: `${mockBase}/files/ali-file2.bin`, fileName: "合成直链样本.bin", targetDir: tDir });
      if (!task.ok) throw new Error(JSON.stringify(task.data).slice(0, 300));
      const done = await waitTask(base, task.data.id, (t) => ["completed", "failed"].includes(t.status), 60000);
      if (done.status !== "completed") throw new Error(done.error);
      if (sha256(fs.readFileSync(done.savePath)) !== sha256(FILES["/files/ali-file2.bin"])) throw new Error("哈希不一致");
      return { fileName: path.basename(done.savePath), bytes: done.receivedBytes };
    });

    await run("通用直链边界：网页链接拒绝解析、无扩展名路径保留原名、带账号密码的链接直接拒绝", async () => {
      const html = await api(base, "POST", "/api/share/parse", { text: directUrl(mockBase, "/direct/page.html") });
      if (html.ok) throw new Error("HTML 页面不应被当成文件解析");
      const noext = await api(base, "POST", "/api/share/parse", { text: directUrl(mockBase, "/direct/noext/download") });
      if (!noext.ok) throw new Error(`无扩展名直链解析失败: ${JSON.stringify(noext.data).slice(0, 200)}`);
      if (noext.data.files[0].name !== "download") throw new Error(`无扩展名直链文件名: ${noext.data.files[0].name}`);
      const cred = await api(base, "POST", "/api/share/parse", { text: directUrl(mockBase, "/direct/sample.bin").replace("://", "://user:pass@") });
      if (cred.ok) throw new Error("带账号密码的链接应被拒绝");
      return { htmlCode: html.data?.error?.code, noext: noext.data.files[0].name, credCode: cred.data?.error?.code };
    });

    // 10.5 国际网盘：Google Drive / OneDrive（同样全部走本机合成 mock，不触网）
    await run("Google Drive 公开文件夹：解析 → 子目录 → 单文件 HEAD 元数据（离线合成 mock）", async () => {
      const parsed = await api(base, "POST", "/api/share/parse", { text: "https://drive.google.com/drive/folders/gd-folder-root?usp=sharing" });
      if (!parsed.ok) throw new Error(`解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "gdrive") throw new Error(`provider 应为 gdrive，实际 ${parsed.data.provider}`);
      if (parsed.data.title !== "Drive 合成文件夹") throw new Error(`标题不符: ${parsed.data.title}`);
      const names = parsed.data.files.map((f) => f.name).join(",");
      if (names !== "Drive 子目录,Drive 样本 A.bin") throw new Error(`目录不符: ${names}`);

      const folder = parsed.data.files.find((f) => f.isDir);
      const sub = await api(base, "POST", "/api/share/children", { parseId: parsed.data.id, folderId: folder.id });
      if (!sub.ok || sub.data[0]?.name !== "Drive 子目录样本.bin") throw new Error(`子目录不符: ${JSON.stringify(sub.data).slice(0, 200)}`);

      const single = await api(base, "POST", "/api/share/parse", { text: "https://drive.google.com/file/d/gdFile0001AbCdEf/view?usp=sharing" });
      if (!single.ok) throw new Error(`单文件解析失败: ${JSON.stringify(single.data).slice(0, 300)}`);
      const f = single.data.files[0];
      if (f.name !== "Drive 样本 A.bin") throw new Error(`单文件名称错误: ${f.name}`);
      if (f.size !== FILES["/files/gd-file1.bin"].length) throw new Error(`单文件大小错误: ${f.size}`);

      const detected = await api(base, "POST", "/api/links/detect", {
        text: "https://drive.google.com/file/d/gdFile0001AbCdEf/view https://1drv.ms/u/s!SyntheticOneDriveShare",
      });
      const providers = (detected.data || []).map((x) => x.provider).join(",");
      if (providers !== "gdrive,onedrive") throw new Error(`链接识别不符: ${providers}`);
      return { files: names, singleSize: f.size };
    });

    await run("OneDrive 公开分享：1drv.ms 短链解析 → 子目录 → 下载到本地（目录层级保留、SHA-256 一致）", async () => {
      const parsed = await api(base, "POST", "/api/share/parse", { text: "https://1drv.ms/f/s!SyntheticOneDriveShare" });
      if (!parsed.ok) throw new Error(`解析失败: ${JSON.stringify(parsed.data).slice(0, 300)}`);
      if (parsed.data.provider !== "onedrive") throw new Error(`provider 应为 onedrive，实际 ${parsed.data.provider}`);
      if (parsed.data.title !== "OneDrive 合成分享") throw new Error(`标题不符: ${parsed.data.title}`);
      const names = parsed.data.files.map((f) => f.name).join(",");
      if (names !== "OneDrive 子目录,OneDrive 样本 A.bin") throw new Error(`目录不符: ${names}`);

      const folder = parsed.data.files.find((f) => f.isDir);
      const sub = await api(base, "POST", "/api/share/children", { parseId: parsed.data.id, folderId: "od-sub" });
      if (!sub.ok || sub.data[0]?.name !== "OneDrive 子目录样本.bin") throw new Error(`子目录不符: ${JSON.stringify(sub.data).slice(0, 200)}`);

      const tDir = path.join(tmp, "case-onedrive");
      const dl = await api(base, "POST", "/api/share/download", {
        parseId: parsed.data.id,
        fileIds: [folder.id, parsed.data.files.find((f) => f.name === "OneDrive 样本 A.bin").id],
        targetDir: tDir,
      });
      if (!dl.ok) throw new Error(JSON.stringify(dl.data).slice(0, 300));
      const ids = dl.data.tasks.map((t) => t.id);
      if (ids.length !== 2) throw new Error(`应展开为 2 个下载任务，实际 ${ids.length}`);
      for (const id of ids) await waitTask(base, id, (t) => ["completed", "failed"].includes(t.status), 60000);
      const list = (await api(base, "GET", "/api/downloads")).data.filter((t) => ids.includes(t.id));
      const expect = {
        [path.join("OneDrive 子目录", "OneDrive 子目录样本.bin")]: "/files/od-file2.bin",
        "OneDrive 样本 A.bin": "/files/od-file1.bin",
      };
      for (const t of list) {
        if (t.status !== "completed") throw new Error(`${t.fileName} 下载失败: ${t.error}`);
        const rel = path.relative(tDir, t.savePath);
        const key = expect[rel] || expect[path.basename(rel)];
        if (!key) throw new Error(`目录结构未保留: ${rel}`);
        if (sha256(fs.readFileSync(t.savePath)) !== sha256(FILES[key])) throw new Error(`${rel} 哈希不一致`);
      }
      return { files: list.map((t) => path.relative(tDir, t.savePath)) };
    });

    // 11. OpenList 桥接全流程
    let olAccId = "";
    await run("OpenList 桥接建号与 Token 鉴权校验", async () => {
      const ok = await api(base, "POST", "/api/accounts/secret", {
        provider: "openlist", label: "本地OpenList",
        secret: { url: mockBase, token: "test-ol-token" },
      });
      if (!ok.ok) throw new Error(JSON.stringify(ok.data));
      olAccId = ok.data.id;
      const bad = await api(base, "POST", "/api/accounts/secret", {
        provider: "openlist", label: "坏TokenOpenList",
        secret: { url: mockBase, token: "wrong-token" },
      });
      if (bad.ok) throw new Error("错误 OpenList Token 竟然通过了 /api/me 鉴权？（服务端必须 401）");
      return { olAccId, badStatus: bad.status };
    });

    await run("OpenList 目录浏览（含相对代理链接与绝对直链两种返回）并通过 MCP 下载", async () => {
      const rootFiles = (await api(base, "POST", "/api/drive/files", { accountId: olAccId, folderId: "/" })).data.files;
      if (!rootFiles.some((f) => f.name === "ol-sample.bin")) throw new Error("OpenList 根目录列表缺文件");
      const tDir = path.join(tmp, "case-ol-dl");
      const r1 = await mcpCall(mcpUrl, "download_drive_files", { accountId: olAccId, fileIds: ["/ol-sample.bin"], targetDir: tDir });
      if (r1.isError) throw new Error(r1.rawText.slice(0, 200));
      const r2 = await mcpCall(mcpUrl, "download_drive_files", { accountId: olAccId, fileIds: ["/ol-note.txt"], targetDir: tDir });
      if (r2.isError) throw new Error(r2.rawText.slice(0, 200));
      const t1 = r1.parsed?.tasks?.[0], t2 = r2.parsed?.tasks?.[0];
      if (!t1 || t1.status !== "completed" || sha256(fs.readFileSync(t1.localPath)) !== sha256(FILES["/files/ol-sample.bin"])) throw new Error("ol-sample 下载内容不符");
      if (!t2 || t2.status !== "completed" || sha256(fs.readFileSync(t2.localPath)) !== sha256(FILES["/files/ol-note.txt"])) throw new Error("ol-note 下载内容不符");
      return { downloaded: [path.basename(t1.localPath), path.basename(t2.localPath)] };
    });

    // 11. 其余 MCP 下载相关工具
    await run("MCP download_direct + get_download_tasks 返回真实 localPath 与完成状态", async () => {
      const tDir = path.join(tmp, "case-mcp-direct");
      const d = await mcpCall(mcpUrl, "download_direct", { url: `${mockBase}/files/rand-3mb.bin`, fileName: "MCP直链.bin", targetDir: tDir });
      if (d.isError) throw new Error(d.rawText.slice(0, 200));
      if (!d.parsed.allCompleted) throw new Error("download_direct 未全部完成: " + JSON.stringify(d.parsed).slice(0, 200));
      const tasks = await mcpCall(mcpUrl, "get_download_tasks", { taskId: d.parsed.tasks[0].taskId });
      if (tasks.parsed[0]?.status !== "completed") throw new Error("get_download_tasks 未查到完成任务");
      if (sha256(fs.readFileSync(d.parsed.tasks[0].localPath)) !== sha256(FILES["/files/rand-3mb.bin"])) throw new Error("哈希不一致");
      return { localPath: d.parsed.tasks[0].localPath };
    });

    await run("MCP parse_share(mode=detect) / list_accounts(includeProviders) / get_account_help 辅助工具正常", async () => {
      const det = await mcpCall(mcpUrl, "parse_share", { text: "夸克 https://pan.quark.cn/s/abc123456 提取码: abcd 以及磁力 magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567", mode: "detect" });
      if (det.isError) throw new Error(det.rawText.slice(0, 150));
      if (det.parsed?.mode !== "detect" || !Array.isArray(det.parsed?.links) || det.parsed.links.length < 2) {
        throw new Error("parse_share(mode=detect) 未识别出文案链接: " + det.rawText.slice(0, 150));
      }
      const accounts = await mcpCall(mcpUrl, "list_accounts", { includeProviders: true });
      if (accounts.isError || !Array.isArray(accounts.parsed?.providers) || accounts.parsed.providers.length === 0) {
        throw new Error("list_accounts(includeProviders=true) 未返回网盘平台能力: " + accounts.rawText.slice(0, 150));
      }
      const help = await mcpCall(mcpUrl, "get_account_help", { provider: "quark" });
      if (help.isError || !Array.isArray(help.parsed) || !help.parsed.length) throw new Error("get_account_help 返回异常");
      return { detected: JSON.stringify(det.parsed.links).slice(0, 100), providers: accounts.parsed.providers.length };
    });

    await run("默认配置（allowPrivateDirect=false）下下载接口与直链解析拒绝本机/内网/IPv4-mapped 地址且不创建任务", async () => {
      await api(base, "PUT", "/api/settings", { allowPrivateDirect: false });
      try {
        const blockedUrls = [
          `${mockBase}/files/ali-file1.bin`,
          "http://[::ffff:7f00:1]/secret.bin",
          "http://169.254.169.254/latest/meta-data/",
        ];
        for (const url of blockedUrls) {
          const r = await api(base, "POST", "/api/download/url", {
            url, fileName: "blocked-by-ssrf.bin", targetDir: path.join(tmp, "case-blocked-ssrf"),
          });
          if (r.ok) throw new Error(`默认配置下下载接口竟然允许 ${url}`);
          if (r.data?.error?.code !== "DIRECT_BLOCKED_HOST") {
            throw new Error(`下载拦截错误码不符 ${url}: ${JSON.stringify(r.data).slice(0, 200)}`);
          }
        }
        const blockedTasks = (await api(base, "GET", "/api/downloads")).data.filter((t) => t.fileName === "blocked-by-ssrf.bin");
        if (blockedTasks.length !== 0) throw new Error("被拒绝的下载仍创建了任务");
        const parsed = await api(base, "POST", "/api/share/parse", { text: `${mockBase}/files/ali-file1.bin` });
        if (parsed.ok) throw new Error("默认配置下直链解析竟然允许本机地址");
        if (parsed.data?.error?.code !== "DIRECT_BLOCKED_HOST") {
          throw new Error(`直链解析拦截错误码不符: ${JSON.stringify(parsed.data).slice(0, 200)}`);
        }
        return { blockedDownloads: blockedUrls.length, parseCode: parsed.data.error.code };
      } finally {
        await api(base, "PUT", "/api/settings", { allowPrivateDirect: true });
      }
    });
  } finally {
    const reportDir = path.join(root, "screenshots");
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, "download-suite-local.json"), JSON.stringify({ baseUrl: base, results, pass: results.filter((r) => r.ok).length, total: results.length }, null, 2), "utf8");
    await plume.close().catch(() => {});
    mockServer.close();
  }

  console.log(`\n本地隔离下载测试汇总：${results.filter((r) => r.ok).length}/${results.length} 通过`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((e) => { console.error("SUITE FATAL:", e); process.exit(2); });

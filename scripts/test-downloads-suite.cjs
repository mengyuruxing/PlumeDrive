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
const portableBundle = path.join(root, "release/PlumeDrive/resources/core-dist/index.js");
const coreBundle = process.env.PLUME_CORE_BUNDLE
  ? path.resolve(process.env.PLUME_CORE_BUNDLE)
  : fs.existsSync(portableBundle)
    ? portableBundle
    : path.join(root, "packages/core/dist-bundle/index.js");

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
};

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
  await api(base, "PUT", "/api/settings", { downloadDir: defaultDir, threadCount: 4, maxConcurrentTasks: 2, chunkSizeMb: 2, timeoutSeconds: 30 });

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

    // 10. OpenList 桥接全流程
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

    await run("MCP detect_links / get_account_help 辅助下载工具正常", async () => {
      const det = await mcpCall(mcpUrl, "detect_links", { text: "夸克 https://pan.quark.cn/s/abc123456 提取码: abcd 以及磁力 magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" });
      if (det.isError) throw new Error(det.rawText.slice(0, 150));
      const help = await mcpCall(mcpUrl, "get_account_help", { provider: "quark" });
      if (help.isError || !Array.isArray(help.parsed) || !help.parsed.length) throw new Error("get_account_help 返回异常");
      return { detected: JSON.stringify(det.parsed).slice(0, 100) };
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

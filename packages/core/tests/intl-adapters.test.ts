/**
 * 国际网盘适配器契约测试：Google Drive 与 OneDrive
 * 全部使用 mock HttpClient 与合成数据，不访问真实网盘、不使用真实账号。
 * License: AGPL-3.0-or-later
 */
import { describe, expect, it } from "vitest";
import {
  GoogleDriveAdapter,
  extractDriveFolderEntries,
  extractDriveTitle,
  parseDriveFolderEntries,
  parseGoogleDriveUrl,
  unescapeJsString,
} from "../src/adapters/gdrive.js";
import {
  OneDriveAdapter,
  encodeOneDriveShareId,
  isOneDriveHost,
  normalizeOneDriveShareUrl,
} from "../src/adapters/onedrive.js";
import { createAdapterRegistry, listProviderMetas } from "../src/adapters/index.js";
import { detectLinks, stripToShareUrl } from "../src/detector.js";
import type { AdapterContext } from "../src/adapters/base.js";
import type { RemoteFile } from "../src/types.js";

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface MockHit {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
  finalUrl?: string;
}

type Route = (call: RecordedCall) => MockHit | undefined;

function makeHttp(routes: Route[]): { http: any; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const http = {
    async request(url: string, opts: any = {}) {
      const call: RecordedCall = {
        url,
        method: String(opts.method || "GET").toUpperCase(),
        headers: opts.headers || {},
        body: (() => {
          if (typeof opts.body !== "string") return opts.body;
          try {
            return JSON.parse(opts.body);
          } catch {
            return opts.body;
          }
        })(),
      };
      calls.push(call);
      for (const route of routes) {
        const hit = route(call);
        if (hit) {
          const status = hit.status ?? 200;
          return {
            status,
            ok: status >= 200 && status < 300,
            url: hit.finalUrl || url,
            headers: hit.headers || {},
            data: hit.json !== undefined ? hit.json : hit.text !== undefined ? hit.text : null,
          };
        }
      }
      throw new Error(`未预期的请求：${call.method} ${url}`);
    },
    async getJson(url: string, headers?: Record<string, string>, timeoutMs?: number) {
      const r = await http.request(url, { headers, timeoutMs, responseType: "json" });
      return r.data;
    },
    async postJson(url: string, payload: unknown, headers?: Record<string, string>, timeoutMs?: number) {
      const r = await http.request(url, { method: "POST", headers, body: JSON.stringify(payload), timeoutMs, responseType: "json" });
      return r.data;
    },
  };
  return { http, calls };
}

const ctxOf = (http: any): AdapterContext => ({ http });

// ─────────────────────────── Google Drive ───────────────────────────

const GDRIVE_FOLDER_ID = "1FolderAbCdEfGhIjKl";
const GDRIVE_SUB_ID = "1SubFolderXyZ12345";
const GDRIVE_FILE_ID = "1FileAbCdEfGhIjKlMn";
const GDRIVE_DOC_ID = "1DocAbCdEfGhIjKlMnOp";

/** 把 JSON 转成 Google 页面里那种 JS 单引号转义字符串（含 \x22 转义） */
function toDriveIvdLiteral(entries: unknown): string {
  const json = JSON.stringify(entries);
  return json.replace(/"/g, "\\x22").replace(/'/g, "\\x27");
}

function driveFolderHtml(title: string, entries: unknown[]): string {
  const ivd = toDriveIvdLiteral(entries);
  return `<!doctype html><html><head><title>${title} - Google Drive</title></head><body><script>window['_DRIVE_ivd'] = '${ivd}';</script></body></html>`;
}

describe("Google Drive 适配器（mock 契约）", () => {
  it("解析分享链接：文件 / 文件夹 / docs 文档 / open?id=，非法链接明确报错", () => {
    expect(parseGoogleDriveUrl(`https://drive.google.com/file/d/${GDRIVE_FILE_ID}/view?usp=sharing`)).toEqual({
      kind: "file",
      id: GDRIVE_FILE_ID,
    });
    expect(parseGoogleDriveUrl(`https://drive.google.com/drive/u/0/folders/${GDRIVE_FOLDER_ID}`)).toEqual({
      kind: "folder",
      id: GDRIVE_FOLDER_ID,
    });
    expect(parseGoogleDriveUrl(`https://docs.google.com/spreadsheets/d/${GDRIVE_DOC_ID}/edit#gid=0`)).toEqual({
      kind: "doc",
      id: GDRIVE_DOC_ID,
      docType: "spreadsheets",
    });
    expect(parseGoogleDriveUrl(`https://drive.google.com/open?id=${GDRIVE_FILE_ID}`)).toMatchObject({
      kind: "file",
      id: GDRIVE_FILE_ID,
      ambiguous: true,
    });
    expect(() => parseGoogleDriveUrl("https://example.com/file/d/abc")).toThrow();
    expect(() => parseGoogleDriveUrl("")).toThrow();
  });

  it("_DRIVE_ivd 解码：处理 JS 转义（\\xHH / 引号 / 中文）并还原条目", () => {
    expect(unescapeJsString("\\x5b\\x22ok\\x22\\x5d")).toBe('["ok"]');
    expect(unescapeJsString("a\\'b\\\"c\\\\d")).toBe("a'b\"c\\d");
    const entries = [
      [GDRIVE_SUB_ID, ["root"], "资料文件夹", "application/vnd.google-apps.folder"],
      [GDRIVE_FILE_ID, ["root"], "报告 2026.pdf", "application/pdf"],
      [GDRIVE_DOC_ID, ["root"], "会议纪要", "application/vnd.google-apps.document"],
    ];
    const html = driveFolderHtml("合成共享文件夹", entries);
    const parsed = extractDriveFolderEntries(html);
    expect(parsed).toHaveLength(3);
    expect(parsed[1][2]).toBe("报告 2026.pdf");
    expect(extractDriveTitle(html, "fallback")).toBe("合成共享文件夹");
  });

  it("解析文件夹分享：识别文件夹/文件/Google 文档，过滤非法条目，标题去掉 Google Drive 后缀", async () => {
    const html = driveFolderHtml("合成共享文件夹", [
      [GDRIVE_SUB_ID, ["root"], "资料文件夹", "application/vnd.google-apps.folder"],
      [GDRIVE_FILE_ID, ["root"], "报告 2026.pdf", "application/pdf"],
      [GDRIVE_DOC_ID, ["root"], "会议纪要", "application/vnd.google-apps.document"],
      [null, ["root"], "坏条目", "application/pdf"],
    ]);
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (/\/drive\/folders\/1FolderAbCdEfGhIjKl\?usp=sharing$/.test(url) ? { text: html } : undefined),
    ]);
    const ad = new GoogleDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}?usp=sharing`);

    expect(parsed.title).toBe("合成共享文件夹");
    expect(parsed.context.provider).toBe("gdrive");
    expect(parsed.context.shareKey).toBe(GDRIVE_FOLDER_ID);
    expect(parsed.context.raw).toMatchObject({ kind: "folder", folderId: GDRIVE_FOLDER_ID });
    expect(parsed.files.map((f) => [f.name, f.isDir, f.meta?.kind])).toEqual([
      ["资料文件夹", true, "folder"],
      ["报告 2026.pdf", false, "file"],
      ["会议纪要", false, "doc"],
    ]);
    expect(parsed.files[2].meta?.docType).toBe("document");
  });

  it("文件夹子目录：listShareChildren 用传入 folderId 重新拉取页面", async () => {
    const rootHtml = driveFolderHtml("根目录", [[GDRIVE_SUB_ID, ["root"], "子目录", "application/vnd.google-apps.folder"]]);
    const subHtml = driveFolderHtml("子目录", [["1InnerFileAbCdEfGh", [GDRIVE_SUB_ID], "内部文件.txt", "text/plain"]]);
    const { http, calls } = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/1FolderAbCdEfGhIjKl") ? { text: rootHtml } : undefined),
      ({ url }: RecordedCall) => (url.includes(`/drive/folders/${GDRIVE_SUB_ID}`) ? { text: subHtml } : undefined),
    ]);
    const ad = new GoogleDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`);
    const children = await ad.listShareChildren(ctxOf(http), parsed.context, GDRIVE_SUB_ID);
    expect(children.map((c) => c.name)).toEqual(["内部文件.txt"]);
    expect(children[0].parentId).toBe(GDRIVE_SUB_ID);
    expect(calls.some((c) => c.url.includes(`/drive/folders/${GDRIVE_SUB_ID}`))).toBe(true);
  });

  it("分享直链：普通文件走 drive.usercontent.google.com，Google 文档导出为 docx，文件夹跳过", async () => {
    const ad = new GoogleDriveAdapter();
    const items: RemoteFile[] = [
      { id: GDRIVE_FILE_ID, name: "报告 2026.pdf", isDir: false, size: 2048, provider: "gdrive", meta: { kind: "file", fileId: GDRIVE_FILE_ID } },
      { id: GDRIVE_DOC_ID, name: "会议纪要", isDir: false, size: 0, provider: "gdrive", meta: { kind: "doc", fileId: GDRIVE_DOC_ID, docType: "document" } },
      { id: GDRIVE_SUB_ID, name: "资料文件夹", isDir: true, size: 0, provider: "gdrive", meta: { kind: "folder", fileId: GDRIVE_SUB_ID } },
    ];
    const links = await ad.getShareDownloadLinks(ctxOf({}), { provider: "gdrive", shareKey: GDRIVE_FOLDER_ID, raw: {} }, items);
    expect(links).toHaveLength(2);
    expect(links[0].url).toBe(`https://drive.usercontent.google.com/download?id=${GDRIVE_FILE_ID}&export=download&confirm=t&authuser=0`);
    expect(links[0].headers?.Referer).toBe("https://drive.google.com/");
    expect(links[0].canRange).toBe(true);
    expect(links[1].url).toBe(`https://docs.google.com/document/d/${GDRIVE_DOC_ID}/export?format=docx`);
    expect(links[1].fileName).toBe("会议纪要");
  });

  it("单文件分享：优先 HEAD 下载端点拿真实文件名与大小", async () => {
    const { http, calls } = makeHttp([
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FILE_ID}`)
          ? {
              headers: {
                "content-length": "2048",
                "content-type": "application/pdf",
                "content-disposition": "attachment; filename*=UTF-8''%E6%8A%A5%E5%91%8A%202026.pdf",
              },
            }
          : undefined,
    ]);
    const ad = new GoogleDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), `https://drive.google.com/file/d/${GDRIVE_FILE_ID}/view`);
    expect(parsed.title).toBe("报告 2026.pdf");
    expect(parsed.files[0]).toMatchObject({ name: "报告 2026.pdf", size: 2048, mimeType: "application/pdf", isDir: false });
    expect(calls.some((c) => c.method === "HEAD")).toBe(true);
  });

  it("单文件分享：HEAD 被拒时回退查看页面标题，且不需要真实网络", async () => {
    const viewHtml = "<html><head><title>备用标题 - Google Drive</title></head><body>ok</body></html>";
    const { http } = makeHttp([
      ({ method }: RecordedCall) => (method === "HEAD" ? { status: 405 } : undefined),
      ({ url }: RecordedCall) => (url.includes(`/file/d/${GDRIVE_FILE_ID}/view`) ? { text: viewHtml } : undefined),
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/file/d/${GDRIVE_FILE_ID}`);
    expect(parsed.files[0].name).toBe("备用标题");
    expect(parsed.files[0].size).toBe(0);
  });

  it("open?id= 实际指向文件夹时回退按文件夹解析", async () => {
    const folderHtml = driveFolderHtml("其实是文件夹", [[GDRIVE_SUB_ID, ["root"], "子目录", "application/vnd.google-apps.folder"]]);
    const { http } = makeHttp([
      ({ method }: RecordedCall) => (method === "HEAD" ? { status: 403 } : undefined),
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: folderHtml } : undefined),
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/open?id=${GDRIVE_FOLDER_ID}`);
    expect(parsed.context.raw.kind).toBe("folder");
    expect(parsed.files.map((f) => f.name)).toEqual(["子目录"]);
  });

  it("错误映射：私有分享 / 不存在 / 登录页都给出明确错误码", async () => {
    const ad = new GoogleDriveAdapter();
    const notFound = makeHttp([({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { status: 404 } : undefined)]);
    await expect(ad.parseShare(ctxOf(notFound.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "SHARE_NOT_FOUND",
    });
    const signIn = makeHttp([
      ({ url }: RecordedCall) =>
        url.includes("/drive/folders/")
          ? { text: '<html><body><a href="https://accounts.google.com/ServiceLogin">Sign in</a></body></html>' }
          : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(signIn.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "SHARE_FORBIDDEN",
    });
    const forbidden = makeHttp([({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { status: 403 } : undefined)]);
    await expect(ad.parseShare(ctxOf(forbidden.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "SHARE_FORBIDDEN",
    });
  });

  it("validateAccount 无需账号直接通过", async () => {
    const res = await new GoogleDriveAdapter().validateAccount(ctxOf({}));
    expect(res.ok).toBe(true);
  });

  it("解析失败不静默返回空目录：缺少 _DRIVE_ivd / JSON 损坏 / 条目格式全不符都抛 GDRIVE_PARSE_FAILED", async () => {
    const ad = new GoogleDriveAdapter();
    const noIvd = makeHttp([
      ({ url }: RecordedCall) =>
        url.includes("/drive/folders/") ? { text: "<html><head><title>反爬验证页面</title></head><body>verify</body></html>" } : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(noIvd.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "GDRIVE_PARSE_FAILED",
    });
    expect(parseDriveFolderEntries("<html>no ivd</html>")).toEqual({ ok: false, entries: [] });

    const broken = makeHttp([
      ({ url }: RecordedCall) =>
        url.includes("/drive/folders/")
          ? { text: "<html><head><title>损坏页面 - Google Drive</title></head><body><script>window['_DRIVE_ivd'] = '{not json';</script></body></html>" }
          : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(broken.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "GDRIVE_PARSE_FAILED",
    });

    const badEntries = makeHttp([
      ({ url }: RecordedCall) =>
        url.includes("/drive/folders/")
          ? { text: "<html><head><title>格式变化 - Google Drive</title></head><body><script>window['_DRIVE_ivd'] = \"[[1,2,3]]\";</script></body></html>" }
          : undefined,
    ]);
    await expect(ad.parseShare(ctxOf(badEntries.http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`)).rejects.toMatchObject({
      code: "GDRIVE_PARSE_FAILED",
    });
  });

  it("合法空文件夹（_DRIVE_ivd 存在且为空数组）正常返回空列表", async () => {
    const emptyHtml = driveFolderHtml("空文件夹", []);
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyHtml } : undefined),
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}`);
    expect(parsed.title).toBe("空文件夹");
    expect(parsed.files).toEqual([]);
  });

  it("open?id= 指向文件时：先探测文件夹页面 404，再按单文件解析（HEAD 200 HTML / zip 都不会误判为文件夹）", async () => {
    // HEAD 返回 200 的 HTML 确认页（未声明 text/html 以外的正常文件头时也走回退），查看页面给出标题
    const htmlFile = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { status: 404 } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FILE_ID}`)
          ? { headers: { "content-type": "text/html; charset=utf-8", "content-length": "4096" } }
          : undefined,
      ({ url }: RecordedCall) =>
        url.includes(`/file/d/${GDRIVE_FILE_ID}/view`)
          ? { text: "<html><head><title>真实单文件.txt - Google Drive</title></head><body>ok</body></html>" }
          : undefined,
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(htmlFile.http), `https://drive.google.com/open?id=${GDRIVE_FILE_ID}`);
    expect(parsed.context.raw.kind).toBe("file");
    expect(parsed.files[0].name).toBe("真实单文件.txt");

    const zipFile = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { status: 404 } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FILE_ID}`)
          ? {
              headers: {
                "content-type": "application/zip",
                "content-length": "777",
                "content-disposition": "attachment; filename=\"archive.zip\"",
              },
            }
          : undefined,
    ]);
    const zipParsed = await new GoogleDriveAdapter().parseShare(ctxOf(zipFile.http), `https://drive.google.com/open?id=${GDRIVE_FILE_ID}`);
    expect(zipParsed.files[0]).toMatchObject({ name: "archive.zip", size: 777, isDir: false });
    expect(zipParsed.files).toHaveLength(1);
  });

  it("open?id= 文件时文件夹页面返回 200 + 空 _DRIVE_ivd：用下载端点强证据识别为单文件，而不是空文件夹", async () => {
    const emptyFolderHtml = driveFolderHtml("空的页面标题", []);
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FILE_ID}`)
          ? {
              headers: {
                "content-type": "application/pdf",
                "content-length": "4321",
                "content-disposition": "attachment; filename=\"folder-id-file.pdf\"",
              },
            }
          : undefined,
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/open?id=${GDRIVE_FILE_ID}`);
    expect(parsed.context.raw.kind).toBe("file");
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0]).toMatchObject({ name: "folder-id-file.pdf", size: 4321, isDir: false });
  });

  it("open?id= 真·空文件夹：文件夹页面空数组且下载端点无文件证据时仍返回空文件夹", async () => {
    const emptyFolderHtml = driveFolderHtml("真空白文件夹", []);
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FOLDER_ID}`)
          ? { headers: { "content-type": "text/html; charset=utf-8", "content-length": "2048" } }
          : undefined,
      ({ url }: RecordedCall) => (url.includes(`/file/d/${GDRIVE_FOLDER_ID}/view`) ? { status: 404 } : undefined),
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/open?id=${GDRIVE_FOLDER_ID}`);
    expect(parsed.context.raw.kind).toBe("folder");
    expect(parsed.files).toEqual([]);
    expect(parsed.title).toBe("真空白文件夹");
  });

  it("open?id= 空文件夹 + 下载端点返回 zip：不误判成单文件，保留空文件夹并给出提示（最终复核 3.2）", async () => {
    const emptyFolderHtml = driveFolderHtml("真空白文件夹", []);
    // 场景 A：未提供查看页（或查看页不可用）→ 无法确认真机行为时保守保留文件夹语义
    const noView = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FOLDER_ID}`)
          ? {
              headers: {
                "content-type": "application/zip",
                "content-length": "12345",
                "content-disposition": "attachment; filename=\"真空白文件夹.zip\"",
              },
            }
          : undefined,
    ]);
    const parsedA = await new GoogleDriveAdapter().parseShare(ctxOf(noView.http), `https://drive.google.com/open?id=${GDRIVE_FOLDER_ID}`);
    expect(parsedA.context.raw.kind).toBe("folder");
    expect(parsedA.files).toEqual([]);
    expect(parsedA.title).toBe("真空白文件夹");
    expect(parsedA.warnings?.[0]).toMatch(/zip|空文件夹/);

    // 场景 B：查看页也明确是文件夹页（含 _DRIVE_ivd）→ 仍然是空文件夹
    const folderView = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FOLDER_ID}`)
          ? {
              headers: {
                "content-type": "application/zip",
                "content-length": "12345",
                "content-disposition": "attachment; filename=\"真空白文件夹.zip\"",
              },
            }
          : undefined,
      ({ url }: RecordedCall) => (url.includes(`/file/d/${GDRIVE_FOLDER_ID}/view`) ? { text: emptyFolderHtml } : undefined),
    ]);
    const parsedB = await new GoogleDriveAdapter().parseShare(ctxOf(folderView.http), `https://drive.google.com/open?id=${GDRIVE_FOLDER_ID}`);
    expect(parsedB.context.raw.kind).toBe("folder");
    expect(parsedB.files).toEqual([]);

    // 场景 C：查看页明确是文件页（有标题、无文件夹标记）→ 真实 .zip 文件仍可识别为单文件
    const zipView = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FOLDER_ID}`)
          ? {
              headers: {
                "content-type": "application/zip",
                "content-length": "12345",
                "content-disposition": "attachment; filename=\"archive.zip\"",
              },
            }
          : undefined,
      ({ url }: RecordedCall) =>
        url.includes(`/file/d/${GDRIVE_FOLDER_ID}/view`)
          ? { text: `<html><head><title>archive.zip - Google Drive</title></head><body>ok</body></html>` }
          : undefined,
    ]);
    const parsedC = await new GoogleDriveAdapter().parseShare(ctxOf(zipView.http), `https://drive.google.com/open?id=${GDRIVE_FOLDER_ID}`);
    expect(parsedC.context.raw.kind).toBe("file");
    expect(parsedC.files[0]).toMatchObject({ name: "archive.zip", size: 12345, isDir: false });
  });

  it("open?id= 文件在文件夹页返回空数组且 HEAD 不可用：用查看页标题识别为单文件，而不是静默空文件夹", async () => {
    const emptyFolderHtml = driveFolderHtml("空的页面标题", []);
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url.includes("/drive/folders/") ? { text: emptyFolderHtml } : undefined),
      ({ url, method }: RecordedCall) =>
        method === "HEAD" && url.includes(`id=${GDRIVE_FILE_ID}`)
          ? { headers: { "content-type": "text/html; charset=utf-8", "content-length": "1024" } }
          : undefined,
      ({ url }: RecordedCall) =>
        url.includes(`/file/d/${GDRIVE_FILE_ID}/view`)
          ? { text: "<html><head><title>真实文件.txt - Google Drive</title></head><body>ok</body></html>" }
          : undefined,
    ]);
    const parsed = await new GoogleDriveAdapter().parseShare(ctxOf(http), `https://drive.google.com/open?id=${GDRIVE_FILE_ID}`);
    expect(parsed.context.raw.kind).toBe("file");
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0]).toMatchObject({ name: "真实文件.txt", isDir: false });
  });
});

// ─────────────────────────── OneDrive ───────────────────────────

const GRAPH = "https://graph.microsoft.com/v1.0";
const OD_SHARE_URL = "https://onedrive.live.com/s/!SyntheticShare01";
const OD_SHARE_ID = encodeOneDriveShareId(OD_SHARE_URL);

function odFolderRoot(extra: Record<string, unknown> = {}) {
  return {
    id: "od-folder",
    name: "合成 OneDrive 文件夹",
    folder: { childCount: 3 },
    parentReference: { driveId: "drive-od-1" },
    createdBy: { user: { displayName: "合成用户" } },
    ...extra,
  };
}

describe("OneDrive 适配器（mock 契约）", () => {
  it("链接校验与分享 ID 编码：支持 1drv.ms / onedrive.live.com，非法域名拒绝", () => {
    expect(isOneDriveHost("1drv.ms")).toBe(true);
    expect(isOneDriveHost("onedrive.live.com")).toBe(true);
    expect(isOneDriveHost("example.com")).toBe(false);
    expect(normalizeOneDriveShareUrl("http://1drv.ms/u/s!AbCdEf")).toBe("https://1drv.ms/u/s!AbCdEf");
    expect(() => normalizeOneDriveShareUrl("https://example.com/s/abc")).toThrow();
    const shareId = encodeOneDriveShareId(OD_SHARE_URL);
    expect(shareId.startsWith("u!")).toBe(true);
    expect(Buffer.from(shareId.slice(2), "base64url").toString("utf8")).toBe(OD_SHARE_URL);
  });

  it("解析文件夹分享：根条目 + 子项分页（@odata.nextLink），返回文件/子目录元数据", async () => {
    const page1 = {
      value: [
        { id: "od-sub", name: "子文件夹", folder: { childCount: 1 }, size: 0, parentReference: { driveId: "drive-od-1" } },
        {
          id: "od-file-1",
          name: "报告 A.pdf",
          size: 1024,
          file: { mimeType: "application/pdf" },
          lastModifiedDateTime: "2026-02-03T04:05:06Z",
          parentReference: { driveId: "drive-od-1" },
          "@microsoft.graph.downloadUrl": "https://cdn.example.com/od-file-1",
        },
      ],
      "@odata.nextLink": `${GRAPH}/drives/drive-od-1/items/od-folder/children?$top=200&page=2`,
    };
    const page2 = {
      value: [{ id: "od-file-2", name: "安装包 B.zip", size: 2048, parentReference: { driveId: "drive-od-1" } }],
    };
    const { http, calls } = makeHttp([
      ({ url }: RecordedCall) =>
        url === `${GRAPH}/shares/${OD_SHARE_ID}/driveItem` ? { json: odFolderRoot() } : undefined,
      ({ url }: RecordedCall) =>
        url.startsWith(`${GRAPH}/drives/drive-od-1/items/od-folder/children`) && !url.includes("page=2")
          ? { json: page1 }
          : undefined,
      ({ url }: RecordedCall) => (url.includes("page=2") ? { json: page2 } : undefined),
    ]);
    const ad = new OneDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), OD_SHARE_URL);

    expect(parsed.title).toBe("合成 OneDrive 文件夹");
    expect(parsed.owner).toBe("合成用户");
    expect(parsed.context.provider).toBe("onedrive");
    expect(parsed.context.shareKey).toBe(OD_SHARE_ID);
    expect(parsed.context.raw).toMatchObject({
      shareId: OD_SHARE_ID,
      driveId: "drive-od-1",
      rootItemId: "od-folder",
      rootIsFile: false,
    });
    expect(parsed.files.map((f) => [f.name, f.isDir, f.size])).toEqual([
      ["子文件夹", true, 0],
      ["报告 A.pdf", false, 1024],
      ["安装包 B.zip", false, 2048],
    ]);
    expect(parsed.files[1].modifiedAt).toBe(Date.parse("2026-02-03T04:05:06Z"));
    expect(parsed.files[1].meta?.downloadUrl).toBe("https://cdn.example.com/od-file-1");
    expect(calls.filter((c) => c.url.includes("/children")).length).toBe(2);
  });

  it("子目录浏览与下载直链：优先使用 downloadUrl，缺失时回退 Graph content 端点", async () => {
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url === `${GRAPH}/shares/${OD_SHARE_ID}/driveItem` ? { json: odFolderRoot() } : undefined),
      ({ url }: RecordedCall) =>
        url.includes("/drives/drive-od-1/items/od-folder/children") ? { json: { value: [] } } : undefined,
      ({ url }: RecordedCall) =>
        url.includes("/drives/drive-od-1/items/od-sub/children")
          ? { json: { value: [{ id: "od-sub-file", name: "深层.txt", size: 10, file: { mimeType: "text/plain" }, parentReference: { driveId: "drive-od-1" } }] } }
          : undefined,
    ]);
    const ad = new OneDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), OD_SHARE_URL);
    const sub = await ad.listShareChildren(ctxOf(http), parsed.context, "od-sub");
    expect(sub.map((f) => f.name)).toEqual(["深层.txt"]);

    const links = await ad.getShareDownloadLinks(ctxOf(http), parsed.context, [
      { id: "od-file-1", name: "报告 A.pdf", isDir: false, size: 1024, provider: "onedrive", meta: { downloadUrl: "https://cdn.example.com/od-file-1", driveId: "drive-od-1", itemId: "od-file-1" } },
      { id: "od-file-2", name: "无直链.bin", isDir: false, size: 20, provider: "onedrive", meta: { driveId: "drive-od-1", itemId: "od-file-2" } },
      { id: "od-sub", name: "子文件夹", isDir: true, size: 0, provider: "onedrive", meta: {} },
    ]);
    expect(links).toHaveLength(2);
    expect(links[0].url).toBe("https://cdn.example.com/od-file-1");
    expect(links[1].url).toBe(`${GRAPH}/drives/drive-od-1/items/od-file-2/content`);
    expect(links[0].canRange).toBe(true);
  });

  it("短链 1drv.ms：先跟随重定向拿最终分享地址，再按 u!<base64url> 查 Graph", async () => {
    const shortUrl = "https://1drv.ms/u/s!SyntheticShort";
    const finalUrl = "https://onedrive.live.com/s/!ResolvedShare";
    const finalShareId = encodeOneDriveShareId(finalUrl);
    const { http, calls } = makeHttp([
      ({ url }: RecordedCall) => (url === shortUrl ? { text: "<html>redirected</html>", finalUrl } : undefined),
      ({ url }: RecordedCall) =>
        url === `${GRAPH}/shares/${finalShareId}/driveItem`
          ? {
              json: {
                id: "od-file",
                name: "短链文件.txt",
                size: 123,
                file: { mimeType: "text/plain" },
                parentReference: { driveId: "drive-od-1" },
                "@microsoft.graph.downloadUrl": "https://cdn.example.com/od-file",
              },
            }
          : undefined,
    ]);
    const ad = new OneDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), shortUrl);
    expect(parsed.title).toBe("短链文件.txt");
    expect(parsed.files[0]).toMatchObject({ name: "短链文件.txt", size: 123, isDir: false, mimeType: "text/plain" });
    expect(parsed.context.raw).toMatchObject({ rootIsFile: true, rootItemId: "od-file" });
    expect(calls[0].url).toBe(shortUrl);
    expect(calls[1].url).toBe(`${GRAPH}/shares/${finalShareId}/driveItem`);

    const links = await ad.getShareDownloadLinks(ctxOf(http), parsed.context, parsed.files);
    expect(links[0].url).toBe("https://cdn.example.com/od-file");
  });

  it("单文件分享缺少 downloadUrl 时回退 shares/.../driveItem/content", async () => {
    const { http } = makeHttp([
      ({ url }: RecordedCall) =>
        url === `${GRAPH}/shares/${OD_SHARE_ID}/driveItem`
          ? { json: { id: "od-root-file", name: "单文件.bin", size: 99, parentReference: { driveId: "drive-od-1" } } }
          : undefined,
    ]);
    const ad = new OneDriveAdapter();
    const parsed = await ad.parseShare(ctxOf(http), OD_SHARE_URL);
    const links = await ad.getShareDownloadLinks(ctxOf(http), parsed.context, parsed.files);
    expect(links[0].url).toBe(`${GRAPH}/shares/${OD_SHARE_ID}/driveItem/content`);
  });

  it("错误映射：404 / 403 / 429 / 短链解析失败都给出明确错误码", async () => {
    const ad = new OneDriveAdapter();
    const err = (status: number, body?: unknown) =>
      makeHttp([({ url }: RecordedCall) => (url.includes("/driveItem") ? { status, json: body } : undefined)]);
    await expect(ad.parseShare(ctxOf(err(404).http), OD_SHARE_URL)).rejects.toMatchObject({ code: "SHARE_NOT_FOUND" });
    await expect(ad.parseShare(ctxOf(err(403).http), OD_SHARE_URL)).rejects.toMatchObject({ code: "SHARE_FORBIDDEN" });
    await expect(ad.parseShare(ctxOf(err(429).http), OD_SHARE_URL)).rejects.toMatchObject({ code: "ONEDRIVE_RATE_LIMITED" });
    const badShort = makeHttp([({ url }: RecordedCall) => (url.startsWith("https://1drv.ms/") ? { text: "same url", finalUrl: url } : undefined)]);
    await expect(ad.parseShare(ctxOf(badShort.http), "https://1drv.ms/u/s!Broken")).rejects.toMatchObject({
      code: "ONEDRIVE_SHORT_LINK_FAILED",
    });
  });

  it("validateAccount 无需账号直接通过", async () => {
    const res = await new OneDriveAdapter().validateAccount(ctxOf({}));
    expect(res.ok).toBe(true);
  });

  it("分页达到上限时返回 warnings，而不是静默少列文件", async () => {
    let page = 0;
    const { http } = makeHttp([
      ({ url }: RecordedCall) => (url === `${GRAPH}/shares/${OD_SHARE_ID}/driveItem` ? { json: odFolderRoot() } : undefined),
      ({ url }: RecordedCall) => {
        if (!url.includes("/drives/drive-od-1/items/od-folder/children")) return undefined;
        page += 1;
        return {
          json: {
            value: [{ id: `od-p-${page}`, name: `第${page}页.txt`, size: 1, parentReference: { driveId: "drive-od-1" } }],
            "@odata.nextLink": `${GRAPH}/drives/drive-od-1/items/od-folder/children?page=${page + 1}`,
          },
        };
      },
    ]);
    const parsed = await new OneDriveAdapter().parseShare(ctxOf(http), OD_SHARE_URL);
    expect(parsed.files.length).toBe(20);
    expect(parsed.warnings?.length).toBe(1);
    expect(parsed.warnings?.[0]).toContain("4000");
  });
});

// ─────────────────────────── 链接识别 / 注册表 ───────────────────────────

describe("国际网盘链接识别与注册表", () => {
  it("detectLinks 识别 Google Drive 与 OneDrive 各类链接，不误伤其它链接", () => {
    const cases: Array<[string, string]> = [
      [`https://drive.google.com/file/d/${GDRIVE_FILE_ID}/view?usp=sharing`, "gdrive"],
      [`https://drive.google.com/drive/folders/${GDRIVE_FOLDER_ID}?usp=sharing`, "gdrive"],
      [`https://docs.google.com/spreadsheets/d/${GDRIVE_DOC_ID}/edit`, "gdrive"],
      [`drive.google.com/file/d/${GDRIVE_FILE_ID}/view`, "gdrive"],
      ["https://1drv.ms/u/s!AqBcDeFgHiJkLmNo", "onedrive"],
      ["https://1drv.ms/f/s!AqBcDeFgHiJkLmNo", "onedrive"],
      ["https://onedrive.live.com/?id=1234567890ABCDEF", "onedrive"],
      ["onedrive.live.com/redir?resid=1234567890ABCDEF&authkey=!ABC", "onedrive"],
    ];
    for (const [text, provider] of cases) {
      const [first] = detectLinks(text);
      expect(first?.provider, text).toBe(provider);
      expect(first?.valid, text).toBe(true);
    }
    expect(stripToShareUrl(`看这个 ${OD_SHARE_URL} 谢谢`)).toBe(OD_SHARE_URL);
    // 伪装的域名不能被识别成 OneDrive
    const [fake] = detectLinks("https://evil-onedrive.com/s/!FakeShare");
    expect(fake?.provider).not.toBe("onedrive");
  });

  it("注册表包含 gdrive / onedrive，排序中位于直链之前且原有网盘不丢失", async () => {
    const registry = await createAdapterRegistry();
    for (const id of ["quark", "uc", "pan123", "pan115", "baidu", "aliyun", "aligo", "xunlei", "c139", "lanzou", "ilanzou", "guangya", "gdrive", "onedrive", "openlist", "webdav", "direct"]) {
      expect(registry.has(id as any), id).toBe(true);
    }
    const ids = listProviderMetas(registry).map((m) => m.id as string);
    expect(ids.indexOf("gdrive")).toBeGreaterThan(-1);
    expect(ids.indexOf("onedrive")).toBeGreaterThan(ids.indexOf("gdrive"));
    expect(ids[ids.length - 1]).toBe("direct");
    expect(registry.get("gdrive")!.meta.authMethods).toEqual(["none"]);
    expect(registry.get("onedrive")!.meta.capabilities.parseShare).toBe(true);
  });
});

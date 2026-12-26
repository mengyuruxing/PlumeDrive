import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CoreFacade } from "../facade.js";
import type { DownloadTaskInfo, McpLogEntry, McpToolInfo } from "../types.js";

function textResult(data: unknown) {
  return { content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}
function errorResult(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: msg }, null, 2) }], isError: true as const };
}

function slimTask(t: DownloadTaskInfo) {
  const pct = t.totalBytes > 0 ? Number(((t.receivedBytes / t.totalBytes) * 100).toFixed(1)) : 0;
  return {
    taskId: t.id,
    fileName: t.fileName,
    status: t.status,
    progressPercent: pct,
    speedMBps: Number((t.speedBps / 1024 / 1024).toFixed(2)),
    receivedBytes: t.receivedBytes,
    totalBytes: t.totalBytes,
    localPath: t.savePath,
    error: t.error,
    note: t.status === "completed" ? `文件已下载到本地：${t.savePath}` : undefined,
  };
}

async function waitForTasks(facade: CoreFacade, ids: string[], timeoutSeconds: number) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    const list = facade.listDownloads().filter((t) => ids.includes(t.id));
    const pending = list.filter((t) => t.status === "queued" || t.status === "downloading");
    if (!pending.length || Date.now() >= deadline) {
      return {
        allCompleted: list.every((t) => t.status === "completed"),
        message: list.every((t) => t.status === "completed")
          ? "全部文件已下载到本地电脑，可直接读取 localPath 对应的文件。"
          : "部分任务仍在后台下载或已暂停/失败，可稍后调用 get_download_tasks 继续查询进度。",
        tasks: list.map(slimTask),
      };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export const TOOL_SUMMARIES: McpToolInfo[] = [
  { name: "list_providers", description: "列出支持的网盘、各自能力（分享解析/转存/下载）以及已连接账号概况" },
  { name: "list_accounts", description: "列出已登录的网盘账号（不含 Cookie 等敏感凭证）" },
  { name: "detect_links", description: "从用户粘贴的整段文案中识别网盘分享链接、磁力链接与提取码" },
  { name: "parse_share", description: "解析网盘分享链接（支持直接传整段分享文案），返回文件列表和 parseId，供后续 download_share / save_share 使用" },
  { name: "list_share_folder", description: "列出分享链接中某个子文件夹下的文件" },
  { name: "download_share", description: "把分享链接里的文件直接下载到本机硬盘（文件夹自动递归展开）。下载完成后返回本地完整文件路径" },
  { name: "download_direct", description: "下载 HTTP/HTTPS 直链文件到本机指定目录" },
  { name: "save_share", description: "把分享链接中的文件转存到自己已登录的网盘账号目录" },
  { name: "list_drive_files", description: "列出已登录网盘账号里的目录文件" },
  { name: "download_drive_files", description: "把已登录网盘账号中的文件直接下载到本机硬盘" },
  { name: "search_drive_files", description: "在已登录网盘账号中按关键词搜索文件" },
  { name: "get_download_tasks", description: "查询后台下载任务的进度、速度、状态和本地保存路径" },
  { name: "control_download_task", description: "暂停、继续、重试或取消某个本地下载任务" },
  { name: "get_account_help", description: "获取各网盘的登录方式与操作指引，用于引导用户去登录账号" },
];

export function listPlumeMcpTools(): McpToolInfo[] {
  return TOOL_SUMMARIES;
}

/** MCP 标准 instructions：握手时自动注入客户端 AI 系统提示词（OpenCode/Claude/Cursor 原生支持），无需用户手写提示词 */
export const PLUME_MCP_INSTRUCTIONS = `你是用户的网盘助手。PlumeDrive 已经在本机保管好用户登录好的网盘凭证和下载引擎，你可以直接解析链接并把文件下载到本机硬盘。
【基本准则】
- 绝不要求用户提供 Cookie、密码或验证码；用户账号已在 PlumeDrive「账号中心」登录。
- 绝不让用户先把网盘文件手动下载再上传给你；直接用本服务器的工具操作。

【工具调用流程】（工具名以服务器实际暴露为准，部分客户端会加 plumedrive_ 前缀）
1. 解析分享：用户发来分享链接或整段文案时，调用 parse_share(text 原文)。提取码会自动识别；不要先问用户要提取码。返回 parseId 和文件列表（id/name/isDir/size）。子文件夹用 list_share_folder(parseId, folderId)。
2. 下载分享文件到电脑：调用 download_share({ parseId, fileIds, targetDir?, wait?, timeoutSeconds? })。
   - fileIds 传用户选中的文件 id；全部下载传 ["*"]（文件夹自动递归展开）。
   - targetDir 不传则保存到 PlumeDrive 的默认下载目录。除非用户明确指定其他目录，否则不要自行编造路径。
   - 返回结果中带有本地绝对路径（savePath/localPath 等），下载完成后直接把保存路径告诉用户。
3. 大文件/后台下载：文件很大或用户希望后台进行时，给 download_share 传 wait=false 立即拿任务 ID，再用 get_download_tasks 查进度和最终路径（间隔 5~10 秒，不要疯狂轮询）。可用 control_download_task 暂停/继续/取消。
4. 浏览或下载用户个人网盘：先 list_accounts 查已登录账号 accountId → search_drive_files 或 list_drive_files 找文件 id → download_drive_files({ accountId, fileIds, targetDir? })。
5. 转存到自己网盘（仅当用户明确说“转存/保存到我的网盘”，而不是下载到电脑时）：parse_share 后用 save_share({ parseId, fileIds, targetAccountId, targetDir? })。targetAccountId 必须先通过 list_accounts 查出真实 ID；夸克/123/115 根目录 targetDir 通常为 "0"，百度为 "/"。
6. HTTP 直链：普通 http(s) 文件直链用 download_direct({ url, fileName?, targetDir? })。
7. 凭证失效处理：若工具返回需要登录或凭证过期，调用 get_account_help(provider) 查看该平台登录方式，并提示用户在 PlumeDrive 窗口「账号中心」点击「网页登录」重新扫码即可。`;

export function createMcpServer(getFacade: () => CoreFacade, onLog?: (entry: McpLogEntry) => void): McpServer {
  const server = new McpServer({ name: "plumedrive", version: "0.2.2" }, { instructions: PLUME_MCP_INSTRUCTIONS });

  const wrap = (tool: string, summary: (args: any) => string, fn: (args: any) => Promise<any>) => {
    return async (args: any) => {
      const start = Date.now();
      let ok = true;
      let res: any;
      try {
        res = await fn(args);
      } catch (e) {
        ok = false;
        res = errorResult(e);
      }
      onLog?.({
        id: crypto.randomUUID(),
        time: Date.now(),
        tool,
        summary: summary(args),
        ok,
        durationMs: Date.now() - start,
      });
      return res;
    };
  };

  server.registerTool("list_providers", {
    description: "列出支持的网盘平台、能力以及已登录账号概况",
  }, wrap("list_providers", () => "查看网盘平台列表", async () => {
    const f = getFacade();
    const accs = f.listAccounts();
    return textResult(f.listProviders().map((p) => ({
      id: p.id,
      name: p.name,
      capabilities: p.capabilities,
      authMethods: p.authMethods,
      accountCount: accs.filter((a) => a.provider === p.id).length,
    })));
  }));

  server.registerTool("list_accounts", {
    description: "列出已登录的网盘账号",
    inputSchema: { provider: z.string().optional().describe("可选：按网盘 ID 过滤，如 quark、baidu、pan123") },
  }, wrap("list_accounts", (a) => `查看账号 ${a.provider || "全部"}`, async (a) => {
    return textResult(getFacade().listAccounts(a.provider));
  }));

  server.registerTool("detect_links", {
    description: "从整段文本中识别网盘分享链接、提取码和磁力链接",
    inputSchema: { text: z.string().min(1).describe("用户粘贴的整段分享文案或链接") },
  }, wrap("detect_links", (a) => `识别文本（${a.text.length} 字）`, async (a) => textResult(getFacade().detectLinks(a.text))));

  server.registerTool("parse_share", {
    description: "解析网盘分享链接或整段分享文案，返回文件列表与 parseId。注意保存返回结果里的 parseId，后续下载或转存用 parseId + fileIds 调用",
    inputSchema: {
      text: z.string().min(1).describe("分享链接 URL 或整段分享文案（提取码会自动识别）"),
      pwd: z.string().optional().describe("提取码（可选，文案里有会自动提取）"),
      accountId: z.string().optional().describe("指定用于解析的已登录账号 ID（可选）"),
    },
  }, wrap("parse_share", (a) => `解析分享：${a.text.slice(0, 60)}`, async (a) => {
    const r = await getFacade().parseShare({ textOrUrl: a.text, pwd: a.pwd, accountId: a.accountId });
    return textResult({
      parseId: r.id,
      provider: r.provider,
      title: r.title,
      owner: r.owner,
      totalCount: r.files.length,
      totalSize: r.totalSize,
      files: r.files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })),
      nextStep: "下载到电脑请调用 download_share（fileIds 传 [\"*\"] 下载全部）；转存到自己的网盘请调用 save_share。",
    });
  }));

  server.registerTool("list_share_folder", {
    description: "列出分享链接中某个子文件夹里的文件",
    inputSchema: { parseId: z.string(), folderId: z.string().optional().describe("子文件夹的 id（不填返回根目录）") },
  }, wrap("list_share_folder", (a) => `查看分享子目录 ${a.folderId || "根"}`, async (a) => {
    const files = await getFacade().listShareChildren(a.parseId, a.folderId);
    return textResult(files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })));
  }));

  server.registerTool("download_share", {
    description: "把网盘分享链接中的文件直接下载到本机电脑。返回本地完整保存路径（savePath/localPath），下载完成后你就可以直接用本地文件路径处理文件",
    inputSchema: {
      parseId: z.string().describe("parse_share 返回的 parseId"),
      fileIds: z.array(z.string()).describe("要下载的文件 id 数组；下载全部传 [\"*\"]；文件夹会自动递归展开"),
      targetDir: z.string().optional().describe("本地保存目录（如 D:\\Downloads），不填用软件默认下载目录"),
      wait: z.boolean().optional().default(true).describe("是否等待下载完成后再返回（默认 true）"),
      timeoutSeconds: z.number().optional().default(600).describe("最长等待秒数（默认 600 秒）"),
    },
  }, wrap("download_share", (a) => `下载分享文件 ${a.fileIds.length} 项`, async (a) => {
    const f = getFacade();
    const res = await f.downloadFromShare({ parseId: a.parseId, fileIds: a.fileIds, targetDir: a.targetDir });
    const ids = res.tasks.map((t) => t.id);
    if (a.wait === false) return textResult({ message: "下载任务已在后台启动。", tasks: res.tasks.map(slimTask) });
    const waited = await waitForTasks(f, ids, Math.min(1800, a.timeoutSeconds || 600));
    return textResult({ ...waited, extraMessage: res.message });
  }));

  server.registerTool("download_direct", {
    description: "下载 HTTP 直链到本机硬盘",
    inputSchema: {
      url: z.string().url(),
      fileName: z.string().optional(),
      targetDir: z.string().optional(),
      wait: z.boolean().optional().default(true),
      timeoutSeconds: z.number().optional().default(600),
    },
  }, wrap("download_direct", (a) => `直链下载：${a.url.slice(0, 60)}`, async (a) => {
    const f = getFacade();
    const t = await f.downloadDirectUrl({ url: a.url, fileName: a.fileName, targetDir: a.targetDir });
    if (a.wait === false) return textResult(slimTask(t));
    const waited = await waitForTasks(f, [t.id], Math.min(1800, a.timeoutSeconds || 600));
    return textResult(waited);
  }));

  server.registerTool("save_share", {
    description: "把分享链接中的文件转存到你自己已登录的网盘账号目录（不下载到电脑）",
    inputSchema: {
      parseId: z.string(),
      fileIds: z.array(z.string()).describe("文件 id 数组，全部传 [\"*\"]"),
      targetAccountId: z.string().describe("接收转存的已登录网盘账号 ID（先用 list_accounts 查看）"),
      targetDir: z.string().default("0").describe("目标目录 ID（夸克/123/115 根目录通常为 \"0\"；百度为路径如 \"/\"）"),
    },
  }, wrap("save_share", (a) => `转存到账号 ${a.targetAccountId}`, async (a) => {
    return textResult(await getFacade().saveShareToDrive({ parseId: a.parseId, fileIds: a.fileIds, targetAccountId: a.targetAccountId, targetDir: a.targetDir || "0" }));
  }));

  server.registerTool("list_drive_files", {
    description: "列出自己已登录网盘账号中的目录文件",
    inputSchema: { accountId: z.string(), folderId: z.string().optional().describe("目录 ID 或路径，不填为根目录") },
  }, wrap("list_drive_files", (a) => `浏览网盘目录 ${a.folderId || "/"}`, async (a) => {
    const r = await getFacade().listAccountFiles(a.accountId, a.folderId);
    return textResult({ folderId: r.folderId, files: r.files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })) });
  }));

  server.registerTool("download_drive_files", {
    description: "把已登录网盘账号里的文件直接下载到本机硬盘",
    inputSchema: {
      accountId: z.string(),
      fileIds: z.array(z.string()),
      targetDir: z.string().optional(),
      wait: z.boolean().optional().default(true),
      timeoutSeconds: z.number().optional().default(600),
    },
  }, wrap("download_drive_files", (a) => `下载网盘文件 ${a.fileIds.length} 项`, async (a) => {
    const f = getFacade();
    const tasks = await f.downloadAccountFiles({ accountId: a.accountId, fileIds: a.fileIds, targetDir: a.targetDir });
    const ids = tasks.map((t) => t.id);
    if (a.wait === false) return textResult(tasks.map(slimTask));
    return textResult(await waitForTasks(f, ids, Math.min(1800, a.timeoutSeconds || 600)));
  }));

  server.registerTool("search_drive_files", {
    description: "在已登录网盘账号里按关键词搜索文件名",
    inputSchema: { accountId: z.string(), keyword: z.string() },
  }, wrap("search_drive_files", (a) => `搜索网盘：${a.keyword}`, async (a) => {
    const files = await getFacade().searchAccountFiles(a.accountId, a.keyword);
    return textResult(files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })));
  }));

  server.registerTool("get_download_tasks", {
    description: "查询本机下载任务的实时进度、下载速度、完成状态和本地保存路径",
    inputSchema: { taskId: z.string().optional().describe("指定任务 ID（不填返回全部任务）") },
  }, wrap("get_download_tasks", (a) => `查询下载任务 ${a.taskId || "全部"}`, async (a) => {
    let tasks = getFacade().listDownloads();
    if (a.taskId) tasks = tasks.filter((t) => t.id === a.taskId);
    return textResult(tasks.map(slimTask));
  }));

  server.registerTool("control_download_task", {
    description: "控制本地下载任务（暂停/继续/重试/取消）",
    inputSchema: { taskId: z.string(), action: z.enum(["pause", "resume", "retry", "cancel"]) },
  }, wrap("control_download_task", (a) => `${a.action} 任务 ${a.taskId}`, async (a) => {
    await getFacade().controlDownload(a.taskId, a.action);
    const t = getFacade().listDownloads().find((x) => x.id === a.taskId);
    return textResult(t ? slimTask(t) : { ok: true });
  }));

  server.registerTool("get_account_help", {
    description: "查看各网盘支持的登录方式与分步操作指引",
    inputSchema: { provider: z.string().optional().describe("网盘 ID（不填返回全部网盘指引）") },
  }, wrap("get_account_help", (a) => "查看登录指引", async (a) => {
    const f = getFacade();
    const metas = a.provider ? [f.getProvider(a.provider)].filter(Boolean) : f.listProviders();
    return textResult(metas.map((m) => ({ id: m!.id, name: m!.name, loginUrl: m!.loginUrl, authMethods: m!.authMethods, tips: m!.tips, riskNote: m!.riskNote })));
  }));

  return server;
}

import crypto from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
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

/** MCP 标准 instructions：握手时自动注入客户端 AI 系统提示词；只写路由与边界规则，参数细节由各工具 description 承担 */
export const PLUME_MCP_INSTRUCTIONS = `你是用户的网盘助手。PlumeDrive 已在本机保管用户的网盘凭证并提供下载引擎，请直接调用工具。
【规则】
1. 不要向用户索要 Cookie、密码或验证码（账号已在 PlumeDrive「账号中心」登录），也不要让用户手动下载再上传。
2. 分清目标：文件要落到电脑/本地用 download_*（分享用 download_share_to_local，个人盘用 download_drive_files，直链用 download_direct）；只有用户明确说“转存/保存到我的网盘”才用 save_share_to_cloud（不会下载到本地）。
3. 分享链接或整段文案先 parse_share（提取码自动识别，不要先追问）；只识别文案里的链接用 parse_share(mode="detect")。后续下载/转存使用返回的 parseId 与文件 id。
4. 账号 ID、平台能力与账号数量用 list_accounts（includeProviders=true）；targetAccountId 等必须来自真实查询结果。
5. 后台下载传 wait=false，用 get_download_tasks 查进度（间隔 5~10 秒），control_download_task 控制任务。
6. 登录指引或凭证失效用 get_account_help(provider)，并提示用户在「账号中心」重新登录。
旧工具名兼容：detect_links=parse_share(mode="detect")；list_providers=list_accounts(includeProviders=true)；download_share=download_share_to_local；save_share=save_share_to_cloud。`;

export interface LegacyToolAlias {
  to: string;
  /** 调用旧工具名时对入参做兼容转换 */
  mapArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
  note: string;
}

/**
 * 旧工具名兼容别名：不出现在 tools/list 中（不占对外工具数量），
 * 直接 tools/call 旧名字仍会路由到新工具，避免既有客户端/提示词立即失效。
 */
export const LEGACY_TOOL_ALIASES: Record<string, LegacyToolAlias> = {
  list_providers: {
    to: "list_accounts",
    mapArgs: (args) => ({ ...args, includeProviders: true }),
    note: "list_providers 已并入 list_accounts，等价于 list_accounts({ includeProviders: true })",
  },
  detect_links: {
    to: "parse_share",
    mapArgs: (args) => ({ ...args, mode: "detect" }),
    note: "detect_links 已并入 parse_share，等价于 parse_share({ text, mode: \"detect\" })",
  },
  download_share: {
    to: "download_share_to_local",
    note: "download_share 已更名为 download_share_to_local",
  },
  save_share: {
    to: "save_share_to_cloud",
    note: "save_share 已更名为 save_share_to_cloud",
  },
};

interface PlumeToolDefinition {
  name: string;
  title: string;
  description: string;
  schema: z.ZodRawShape;
  summary: (args: any) => string;
  run: (args: any) => Promise<any>;
}

function buildTools(getFacade: () => CoreFacade): PlumeToolDefinition[] {
  return [
    {
      name: "list_accounts",
      title: "网盘账号与平台能力",
      description: "列出已登录的网盘账号（不含 Cookie 等敏感凭证）；传 includeProviders=true 时同时返回所有支持的网盘平台、各自能力（分享解析/转存/下载）、登录方式与账号数量，用于判断某网盘是否支持转存/下载或挑选目标账号。",
      schema: {
        provider: z.string().optional().describe("可选：按网盘 ID 过滤，如 quark、baidu、pan123、aliyun"),
        includeProviders: z.boolean().optional().default(false).describe("是否同时返回支持的网盘平台、能力与账号数（默认 false，仅返回账号）"),
      },
      summary: (a) => a.includeProviders ? `查看网盘平台与账号${a.provider ? `（${a.provider}）` : ""}` : `查看账号 ${a.provider || "全部"}`,
      run: async (a) => {
        const f = getFacade();
        const accs = f.listAccounts(a.provider);
        if (!a.includeProviders) return textResult(accs);
        const providers = f.listProviders()
          .filter((p) => !a.provider || p.id === a.provider)
          .map((p) => ({
            id: p.id,
            name: p.name,
            capabilities: p.capabilities,
            authMethods: p.authMethods,
            accountCount: accs.filter((acc) => acc.provider === p.id).length,
          }));
        return textResult({ accounts: accs, providers });
      },
    },
    {
      name: "parse_share",
      title: "解析分享链接 / 识别文案链接",
      description: "解析网盘分享链接或整段分享文案，返回文件列表与 parseId（供 download_share_to_local 下载到本地或 save_share_to_cloud 转存网盘）。传 mode=\"detect\" 时只识别整段文案里的全部网盘分享链接、磁力链接与提取码，不做解析。提取码会自动识别，不需要先向用户索要。",
      schema: {
        text: z.string().min(1).describe("分享链接 URL 或整段分享文案（mode=\"detect\" 时为待识别文本；提取码会自动识别）"),
        pwd: z.string().optional().describe("提取码（可选，文案里有会自动提取）"),
        accountId: z.string().optional().describe("指定用于解析的已登录账号 ID（可选）"),
        mode: z.enum(["parse", "detect"]).optional().default("parse").describe("parse=解析分享链接（默认）；detect=只识别文案里的网盘链接/磁铁/提取码，不解析"),
      },
      summary: (a) => a.mode === "detect" ? `识别文本（${a.text.length} 字）` : `解析分享：${a.text.slice(0, 60)}`,
      run: async (a) => {
        if (a.mode === "detect") {
          const links = getFacade().detectLinks(a.text).map((l) => ({
            provider: l.provider,
            url: l.url,
            pwd: l.pwd,
            valid: l.valid,
            hint: l.hint,
          }));
          return textResult({
            mode: "detect",
            count: links.length,
            links,
            nextStep: "要解析某个分享链接时，再次调用 parse_share({ text: 该链接, mode: \"parse\" })。",
          });
        }
        const r = await getFacade().parseShare({ textOrUrl: a.text, pwd: a.pwd, accountId: a.accountId });
        return textResult({
          parseId: r.id,
          provider: r.provider,
          title: r.title,
          owner: r.owner,
          totalCount: r.files.length,
          totalSize: r.totalSize,
          files: r.files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })),
          nextStep: "下载到本地电脑请调用 download_share_to_local（fileIds 传 [\"*\"] 下载全部）；转存到自己的网盘（不下载到本地）请调用 save_share_to_cloud。",
        });
      },
    },
    {
      name: "list_share_folder",
      title: "列出分享子文件夹",
      description: "列出分享链接中某个子文件夹下的文件（先用 parse_share 得到 parseId，folderId 为文件夹条目 id）。",
      schema: {
        parseId: z.string().describe("parse_share 返回的 parseId"),
        folderId: z.string().optional().describe("子文件夹的 id（不填返回根目录）"),
      },
      summary: (a) => `查看分享子目录 ${a.folderId || "根"}`,
      run: async (a) => {
        const files = await getFacade().listShareChildren(a.parseId, a.folderId);
        return textResult(files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })));
      },
    },
    {
      name: "download_share_to_local",
      title: "下载到本地电脑｜下载分享文件",
      description: "【下载到本地电脑，不是转存网盘】把网盘分享链接里的文件直接下载到本机硬盘（文件夹自动递归展开），返回本地完整保存路径（savePath/localPath），随后可直接读取本地文件。当用户要把文件保存到自己电脑、下载下来或发给自己时使用本工具；若用户只是想把文件保存进自己的网盘账号，请改用 save_share_to_cloud。",
      schema: {
        parseId: z.string().describe("parse_share 返回的 parseId"),
        fileIds: z.array(z.string()).describe("要下载的文件 id 数组；下载全部传 [\"*\"]；文件夹会自动递归展开"),
        targetDir: z.string().optional().describe("本地保存目录（如 D:\\Downloads），不填用软件默认下载目录"),
        wait: z.boolean().optional().default(true).describe("是否等待下载完成后再返回（默认 true）"),
        timeoutSeconds: z.number().optional().default(600).describe("最长等待秒数（默认 600 秒）"),
      },
      summary: (a) => `下载分享文件到本地 ${a.fileIds.length} 项`,
      run: async (a) => {
        const f = getFacade();
        const res = await f.downloadFromShare({ parseId: a.parseId, fileIds: a.fileIds, targetDir: a.targetDir });
        const ids = res.tasks.map((t) => t.id);
        if (a.wait === false) return textResult({ message: "下载任务已在后台启动，完成后文件会保存在本地。", tasks: res.tasks.map(slimTask) });
        const waited = await waitForTasks(f, ids, Math.min(1800, a.timeoutSeconds || 600));
        return textResult({ ...waited, extraMessage: res.message });
      },
    },
    {
      name: "save_share_to_cloud",
      title: "转存到网盘｜保存到我的网盘（不下载到本地）",
      description: "【转存到网盘，不下载到本地电脑】把分享链接中的文件保存到用户自己已登录的网盘账号目录。仅当用户明确说“转存/保存到我的网盘/存进网盘”时使用；如果用户要下载到电脑、读取本地文件内容或需要本地路径，请改用 download_share_to_local。",
      schema: {
        parseId: z.string().describe("parse_share 返回的 parseId"),
        fileIds: z.array(z.string()).describe("要转存的文件 id 数组，全部传 [\"*\"]"),
        targetAccountId: z.string().describe("接收转存的已登录网盘账号 ID（先用 list_accounts 查看）"),
        targetDir: z.string().default("0").describe("目标目录 ID（夸克/123/115 根目录通常为 \"0\"；百度为路径如 \"/\"）"),
      },
      summary: (a) => `转存到网盘账号 ${a.targetAccountId}`,
      run: async (a) => {
        return textResult(await getFacade().saveShareToDrive({ parseId: a.parseId, fileIds: a.fileIds, targetAccountId: a.targetAccountId, targetDir: a.targetDir || "0" }));
      },
    },
    {
      name: "download_direct",
      title: "下载到本地电脑｜HTTP 直链",
      description: "【下载到本地电脑，不是转存网盘】把 HTTP/HTTPS 直链文件直接下载到本机指定目录，返回本地保存路径。",
      schema: {
        url: z.string().url().describe("HTTP/HTTPS 直链 URL"),
        fileName: z.string().optional().describe("可选：保存的文件名"),
        targetDir: z.string().optional().describe("本地保存目录，不填用软件默认下载目录"),
        wait: z.boolean().optional().default(true).describe("是否等待下载完成后再返回（默认 true）"),
        timeoutSeconds: z.number().optional().default(600).describe("最长等待秒数（默认 600 秒）"),
      },
      summary: (a) => `直链下载到本地：${a.url.slice(0, 60)}`,
      run: async (a) => {
        const f = getFacade();
        const t = await f.downloadDirectUrl({ url: a.url, fileName: a.fileName, targetDir: a.targetDir });
        if (a.wait === false) return textResult(slimTask(t));
        return textResult(await waitForTasks(f, [t.id], Math.min(1800, a.timeoutSeconds || 600)));
      },
    },
    {
      name: "list_drive_files",
      title: "浏览我的网盘目录",
      description: "列出自己已登录网盘账号中的目录文件（accountId 先用 list_accounts 查询，folderId 不填为根目录）。",
      schema: {
        accountId: z.string().describe("已登录网盘账号 ID（先用 list_accounts 查询）"),
        folderId: z.string().optional().describe("目录 ID 或路径，不填为根目录"),
      },
      summary: (a) => `浏览网盘目录 ${a.folderId || "/"}`,
      run: async (a) => {
        const r = await getFacade().listAccountFiles(a.accountId, a.folderId);
        return textResult({ folderId: r.folderId, files: r.files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })) });
      },
    },
    {
      name: "download_drive_files",
      title: "下载到本地电脑｜下载我的网盘文件",
      description: "【下载到本地电脑，不是转存】把已登录网盘账号里的文件直接下载到本机硬盘（文件夹自动递归展开），返回本地完整保存路径；不是把文件复制或转存到其他网盘账号。",
      schema: {
        accountId: z.string().describe("已登录网盘账号 ID（先用 list_accounts 查询）"),
        fileIds: z.array(z.string()).describe("要下载的文件/文件夹 id 数组；文件夹会自动递归展开"),
        targetDir: z.string().optional().describe("本地保存目录，不填用软件默认下载目录"),
        wait: z.boolean().optional().default(true).describe("是否等待下载完成后再返回（默认 true）"),
        timeoutSeconds: z.number().optional().default(600).describe("最长等待秒数（默认 600 秒）"),
      },
      summary: (a) => `下载网盘文件到本地 ${a.fileIds.length} 项`,
      run: async (a) => {
        const f = getFacade();
        const tasks = await f.downloadAccountFiles({ accountId: a.accountId, fileIds: a.fileIds, targetDir: a.targetDir });
        const ids = tasks.map((t) => t.id);
        if (a.wait === false) return textResult(tasks.map(slimTask));
        return textResult(await waitForTasks(f, ids, Math.min(1800, a.timeoutSeconds || 600)));
      },
    },
    {
      name: "search_drive_files",
      title: "搜索我的网盘文件",
      description: "在已登录网盘账号里按关键词搜索文件名，返回文件 id 供 download_drive_files 下载到本地。",
      schema: {
        accountId: z.string().describe("已登录网盘账号 ID（先用 list_accounts 查询）"),
        keyword: z.string().describe("搜索关键词"),
      },
      summary: (a) => `搜索网盘：${a.keyword}`,
      run: async (a) => {
        const files = await getFacade().searchAccountFiles(a.accountId, a.keyword);
        return textResult(files.map((f) => ({ id: f.id, name: f.name, isDir: f.isDir, size: f.size })));
      },
    },
    {
      name: "get_download_tasks",
      title: "查询本地下载任务",
      description: "查询本机下载任务的实时进度、下载速度、完成状态和本地保存路径（用于 wait=false 的分享/直链/个人盘下载任务）。",
      schema: {
        taskId: z.string().optional().describe("指定任务 ID（不填返回全部任务）"),
      },
      summary: (a) => `查询下载任务 ${a.taskId || "全部"}`,
      run: async (a) => {
        let tasks = getFacade().listDownloads();
        if (a.taskId) tasks = tasks.filter((t) => t.id === a.taskId);
        return textResult(tasks.map(slimTask));
      },
    },
    {
      name: "control_download_task",
      title: "控制本地下载任务",
      description: "控制本地下载任务（暂停/继续/重试/取消）。",
      schema: {
        taskId: z.string().describe("下载任务 ID（先用 get_download_tasks 查询）"),
        action: z.enum(["pause", "resume", "retry", "cancel"]).describe("控制动作"),
      },
      summary: (a) => `${a.action} 任务 ${a.taskId}`,
      run: async (a) => {
        await getFacade().controlDownload(a.taskId, a.action);
        const t = getFacade().listDownloads().find((x) => x.id === a.taskId);
        return textResult(t ? slimTask(t) : { ok: true });
      },
    },
    {
      name: "get_account_help",
      title: "网盘登录方式与指引",
      description: "获取各网盘支持的登录方式、登录地址与分步操作指引（含风险提示），用于引导用户去 PlumeDrive「账号中心」登录或处理凭证失效。",
      schema: {
        provider: z.string().optional().describe("网盘 ID（不填返回全部网盘指引）"),
      },
      summary: (a) => `查看登录指引${a.provider ? `（${a.provider}）` : ""}`,
      run: async (a) => {
        const f = getFacade();
        const metas = a.provider ? [f.getProvider(a.provider)].filter(Boolean) : f.listProviders();
        return textResult(metas.map((m) => ({ id: m!.id, name: m!.name, loginUrl: m!.loginUrl, authMethods: m!.authMethods, tips: m!.tips, riskNote: m!.riskNote })));
      },
    },
  ];
}

// 与 createMcpServer 构建出的工具定义共用同一份元数据，避免摘要清单与 tools/list 漂移；兼容别名不在此列出
const TOOL_DEFINITIONS = buildTools(() => {
  throw new Error("facade unavailable during metadata build");
});
export const TOOL_SUMMARIES: McpToolInfo[] = TOOL_DEFINITIONS.map(({ name, description }) => ({ name, description }));

export function listPlumeMcpTools(): McpToolInfo[] {
  return TOOL_SUMMARIES;
}

function inputSchemaFor(shape: z.ZodRawShape) {
  const schema = z.toJSONSchema(z.object(shape), { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export function createMcpServer(getFacade: () => CoreFacade, onLog?: (entry: McpLogEntry) => void): Server {
  const server = new Server({ name: "plumedrive", version: "0.3.2" }, { capabilities: { tools: {} }, instructions: PLUME_MCP_INSTRUCTIONS });
  const tools = buildTools(getFacade);
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: inputSchemaFor(t.schema) as { type: "object"; properties?: Record<string, object>; required?: string[] },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const requestedName = request.params.name;
    const alias = LEGACY_TOOL_ALIASES[requestedName];
    const canonicalName = alias?.to ?? requestedName;
    const tool = toolByName.get(canonicalName);
    if (!tool) {
      return errorResult(new Error(`未知工具 ${requestedName}。可用工具：${tools.map((t) => t.name).join(", ")}`));
    }

    let rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;
    if (alias?.mapArgs) rawArgs = alias.mapArgs(rawArgs);
    const parsed = z.object(tool.schema).safeParse(rawArgs);
    if (!parsed.success) {
      return {
        content: [{ type: "text" as const, text: `Input validation error: Invalid arguments for tool ${requestedName}: ${parsed.error.message}` }],
        isError: true as const,
      };
    }

    const start = Date.now();
    let ok = true;
    let res: any;
    try {
      res = await tool.run(parsed.data);
    } catch (e) {
      ok = false;
      res = errorResult(e);
    }
    onLog?.({
      id: crypto.randomUUID(),
      time: Date.now(),
      tool: requestedName,
      summary: tool.summary(parsed.data),
      ok,
      durationMs: Date.now() - start,
    });
    return res;
  });

  return server;
}

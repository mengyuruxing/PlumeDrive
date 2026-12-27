import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CoreFacade } from "../src/facade.js";
import { createMcpServer, LEGACY_TOOL_ALIASES, listPlumeMcpTools, PLUME_MCP_INSTRUCTIONS } from "../src/mcp/tools.js";
import type { AccountInfo, DownloadTaskInfo, McpLogEntry, ParsedUrl, ProviderMeta, RemoteFile, ShareParseResult } from "../src/types.js";
import { MCP_FALLBACK_INSTRUCTIONS, MCP_FALLBACK_TOOL_COUNT, PREVIEW_TOOLS } from "../../web/src/mcp-fallback";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

const QUARK_META: ProviderMeta = {
  id: "quark",
  name: "夸克网盘",
  shortName: "夸克",
  color: "#000",
  gradient: ["#000", "#111"],
  domain: "pan.quark.cn",
  loginUrl: "https://pan.quark.cn/",
  cookieDomains: [".quark.cn"],
  cookieSuccessKeys: ["__puus"],
  authMethods: ["cookie"],
  supportsQr: false,
  capabilities: {
    parseShare: true,
    saveShare: true,
    listOwnFiles: true,
    getDownloadLink: true,
    directLocalDownload: true,
    offlineDownload: false,
    search: true,
  },
  description: "测试用夸克",
  tips: ["从浏览器复制 Cookie"],
};

const ALIGO_META: ProviderMeta = {
  ...QUARK_META,
  id: "aligo",
  name: "天翼云盘",
  shortName: "天翼",
  domain: "cloud.189.cn",
  loginUrl: "https://cloud.189.cn/",
  cookieDomains: [".189.cn"],
  cookieSuccessKeys: ["COOKIE_LOGIN_USER"],
  authMethods: ["cookie"],
  capabilities: {
    parseShare: true,
    saveShare: false,
    listOwnFiles: true,
    getDownloadLink: true,
    directLocalDownload: false,
    offlineDownload: false,
    search: true,
  },
  description: "测试用天翼",
  tips: ["网页登录后粘贴 Cookie"],
};

const ACCOUNT: AccountInfo = {
  id: "acc-1",
  provider: "quark",
  label: "我的夸克",
  maskedCredential: "Cookie (***)",
  authMethod: "cookie",
  createdAt: 1,
  updatedAt: 2,
  status: "active",
};

function completedTask(id: string, savePath: string): DownloadTaskInfo {
  return {
    id,
    fileName: "demo.bin",
    urlHost: "pan.quark.cn",
    provider: "quark",
    savePath,
    totalBytes: 100,
    receivedBytes: 100,
    speedBps: 1024 * 1024,
    status: "completed",
    createdAt: 1,
    updatedAt: 2,
    chunkCount: 1,
    activeChunks: 0,
    speedHistory: [],
  };
}

function makeFakeFacade(calls: string[]) {
  const tasks: DownloadTaskInfo[] = [];

  const fake = {
    listProviders: () => [QUARK_META, ALIGO_META],
    getProvider: (id: string) => [QUARK_META, ALIGO_META].find((p) => p.id === id),
    listAccounts: (provider?: string) => [ACCOUNT].filter((a) => !provider || a.provider === provider),

    detectLinks: (text: string): ParsedUrl[] => {
      calls.push(`detectLinks:${text}`);
      return [
        { raw: "https://pan.quark.cn/s/abc123", url: "https://pan.quark.cn/s/abc123", provider: "quark", pwd: "abcd", valid: true },
        { raw: "magnet:?xt=urn:btih:0123", url: "magnet:?xt=urn:btih:0123", provider: "magnet", valid: true },
      ];
    },
    parseShare: async (input: { textOrUrl: string; pwd?: string; accountId?: string }): Promise<ShareParseResult> => {
      calls.push(`parseShare:${input.textOrUrl}:${input.pwd || ""}:${input.accountId || ""}`);
      return {
        id: "parse-1",
        provider: "quark",
        url: "https://pan.quark.cn/s/abc123",
        title: "测试分享",
        owner: "分享者",
        files: [
          { id: "f1", name: "资料.pdf", isDir: false, size: 100, provider: "quark" },
          { id: "d1", name: "子目录", isDir: true, size: 0, provider: "quark" },
        ],
        totalSize: 100,
        createdAt: 1,
        expiresAt: 999,
      };
    },
    listShareChildren: async (_parseId: string, folderId?: string): Promise<RemoteFile[]> => {
      if (_parseId === "boom") throw new Error("模拟子目录读取失败");
      calls.push(`listShareChildren:${folderId || "root"}`);
      return [{ id: "f2", name: "子文件.txt", isDir: false, size: 12, provider: "quark" }];
    },
    downloadFromShare: async (input: { parseId: string; fileIds: string[]; targetDir?: string }) => {
      calls.push(`downloadFromShare:${input.parseId}:${input.fileIds.join(",")}:${input.targetDir || ""}`);
      const t = completedTask("task-share", "D:\\Downloads\\PlumeDrive\\资料.pdf");
      tasks.push(t);
      return { tasks: [t], message: "已开始下载分享文件" };
    },
    saveShareToDrive: async (input: { parseId: string; fileIds: string[]; targetAccountId: string; targetDir: string }) => {
      calls.push(`saveShareToDrive:${input.parseId}:${input.fileIds.join(",")}:${input.targetAccountId}:${input.targetDir}`);
      return { ok: true, savedCount: input.fileIds.length, targetDir: input.targetDir, message: "已转存到网盘" };
    },
    downloadDirectUrl: async (input: { url: string; fileName?: string; targetDir?: string }) => {
      calls.push(`downloadDirectUrl:${input.url}:${input.fileName || ""}:${input.targetDir || ""}`);
      const t = completedTask("task-direct", "D:\\Downloads\\PlumeDrive\\direct.bin");
      tasks.push(t);
      return t;
    },
    listAccountFiles: async (accountId: string, folderId?: string) => {
      calls.push(`listAccountFiles:${accountId}:${folderId || "root"}`);
      return { folderId: "0", files: [{ id: "d1", name: "文件夹", isDir: true, size: 0, provider: "quark" as const }] };
    },
    downloadAccountFiles: async (input: { accountId: string; fileIds: string[]; targetDir?: string }) => {
      calls.push(`downloadAccountFiles:${input.accountId}:${input.fileIds.join(",")}:${input.targetDir || ""}`);
      const t = completedTask("task-drive", "D:\\Downloads\\PlumeDrive\\drive.bin");
      tasks.push(t);
      return [t];
    },
    searchAccountFiles: async (accountId: string, keyword: string) => {
      calls.push(`searchAccountFiles:${accountId}:${keyword}`);
      return [{ id: "f9", name: `${keyword}.mkv`, isDir: false, size: 1, provider: "quark" as const }];
    },
    listDownloads: () => tasks,
    controlDownload: async (taskId: string, action: string) => {
      calls.push(`controlDownload:${taskId}:${action}`);
    },
  };

  return { fake: fake as unknown as CoreFacade, tasks };
}

async function connectClient() {
  const calls: string[] = [];
  const logs: McpLogEntry[] = [];
  const { fake, tasks } = makeFakeFacade(calls);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(() => fake, (entry) => logs.push(entry));
  const client = new Client({ name: "mcp-tools-test", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { client, server, calls, logs, tasks, close };
}

function parseTextResult(result: { content: unknown[] }) {
  const text = (result.content as Array<{ type: string; text?: string }>).filter((c) => c.type === "text").map((c) => c.text || "").join("\n");
  return JSON.parse(text);
}

describe("MCP 工具面收敛", () => {
  it("tools/list 仅暴露 12 个规范工具，与摘要清单一致且不再暴露被合并/改名的旧工具", async () => {
    const { client, close } = await connectClient();
    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      const summaries = listPlumeMcpTools();

      expect(names).toHaveLength(12);
      expect(new Set(names)).toEqual(new Set(summaries.map((t) => t.name)));
      expect(names).toEqual(summaries.map((t) => t.name));
      expect(listed.tools.map((t) => t.description)).toEqual(summaries.map((t) => t.description));

      for (const oldName of ["list_providers", "detect_links", "download_share", "save_share"]) {
        expect(names).not.toContain(oldName);
        expect(LEGACY_TOOL_ALIASES[oldName]).toBeTruthy();
      }

      // Web 端离线预览/兜底直接引用规范清单，工具列表、数量兜底与失败文案必须与后端一致
      expect(PREVIEW_TOOLS).toEqual(summaries);
      expect(MCP_FALLBACK_TOOL_COUNT).toBe(names.length);
      expect(MCP_FALLBACK_TOOL_COUNT).toBe(12);
      expect(MCP_FALLBACK_INSTRUCTIONS).toContain("parse_share");
      expect(MCP_FALLBACK_INSTRUCTIONS).toContain("download_share_to_local");
      expect(MCP_FALLBACK_INSTRUCTIONS).toContain("save_share_to_cloud");
      expect(MCP_FALLBACK_INSTRUCTIONS).toContain("list_accounts");
      const fallbackScrubbed = MCP_FALLBACK_INSTRUCTIONS
        .replaceAll("download_share_to_local", "")
        .replaceAll("save_share_to_cloud", "");
      expect(fallbackScrubbed).not.toContain("download_share");
      expect(fallbackScrubbed).not.toContain("save_share");
      const dashboardSrc = fs.readFileSync(path.join(repoRoot, "packages/web/src/pages/DashboardPage.tsx"), "utf8");
      const mcpCenterSrc = fs.readFileSync(path.join(repoRoot, "packages/web/src/pages/McpCenterPage.tsx"), "utf8");
      expect(dashboardSrc).toContain("MCP_FALLBACK_TOOL_COUNT");
      expect(dashboardSrc).not.toContain("|| 14");
      expect(mcpCenterSrc).toContain("MCP_FALLBACK_TOOL_COUNT");
      expect(mcpCenterSrc).toContain("MCP_FALLBACK_INSTRUCTIONS");
      expect(mcpCenterSrc).not.toContain("|| 14");
      const mcpCenterScrubbed = mcpCenterSrc.replaceAll("download_share_to_local", "").replaceAll("save_share_to_cloud", "");
      expect(mcpCenterScrubbed).not.toContain("download_share");
      expect(mcpCenterScrubbed).not.toContain("save_share");

      for (const tool of listed.tools) {
        expect((tool as any).title).toBeTruthy();
        expect(tool.inputSchema.type).toBe("object");
      }
    } finally {
      await close();
    }
  });

  it("initialize instructions 精简且给出合并/改名后的新用法，不重复工具参数细节", async () => {
    const { client, close } = await connectClient();
    try {
      const instructions = client.getInstructions();
      expect(instructions).toBe(PLUME_MCP_INSTRUCTIONS);
      expect(instructions).toBeTruthy();
      expect(instructions!.length).toBeLessThan(800);
      expect(instructions).toContain("download_share_to_local");
      expect(instructions).toContain("save_share_to_cloud");
      expect(instructions).toContain('parse_share(mode="detect")');
      expect(instructions).toContain("includeProviders=true");
      expect(instructions).toContain("转存");
      expect(instructions).toContain("本地");
      expect(instructions).not.toContain("timeoutSeconds");
      expect(instructions).not.toContain("fileIds");
      expect(instructions).not.toContain("targetDir");
    } finally {
      await close();
    }
  });

  it("parse_share 合并 detect_links：mode=detect 只识别链接，parse 模式仍返回 parseId", async () => {
    const { client, calls, close } = await connectClient();
    try {
      const detected = await client.callTool({
        name: "parse_share",
        arguments: { text: "夸克 https://pan.quark.cn/s/abc123 提取码: abcd 磁力 magnet:?xt=urn:btih:0123", mode: "detect" },
      });
      expect(detected.isError).toBeFalsy();
      const det = parseTextResult(detected as any);
      expect(det.mode).toBe("detect");
      expect(det.count).toBe(2);
      expect(det.links.map((l: any) => l.provider)).toEqual(["quark", "magnet"]);
      expect(det.links[0].pwd).toBe("abcd");
      expect(calls.some((c) => c.startsWith("parseShare:"))).toBe(false);

      const parsed = await client.callTool({
        name: "parse_share",
        arguments: { text: "https://pan.quark.cn/s/abc123", pwd: "abcd" },
      });
      expect(parsed.isError).toBeFalsy();
      const body = parseTextResult(parsed as any);
      expect(body.parseId).toBe("parse-1");
      expect(body.provider).toBe("quark");
      expect(body.files).toHaveLength(2);
      expect(body.nextStep).toContain("download_share_to_local");
      expect(body.nextStep).toContain("save_share_to_cloud");
      expect(calls).toContain("parseShare:https://pan.quark.cn/s/abc123:abcd:");
    } finally {
      await close();
    }
  });

  it("list_accounts 合并 list_providers：默认返回账号数组，includeProviders=true 返回平台能力与账号数", async () => {
    const { client, close } = await connectClient();
    try {
      const accountsOnly = await client.callTool({ name: "list_accounts", arguments: {} });
      expect(accountsOnly.isError).toBeFalsy();
      const arr = parseTextResult(accountsOnly as any);
      expect(Array.isArray(arr)).toBe(true);
      expect(arr).toHaveLength(1);
      expect(arr[0].id).toBe("acc-1");

      const withProviders = await client.callTool({ name: "list_accounts", arguments: { includeProviders: true } });
      expect(withProviders.isError).toBeFalsy();
      const body = parseTextResult(withProviders as any);
      expect(body.accounts).toHaveLength(1);
      expect(body.providers.map((p: any) => p.id)).toEqual(["quark", "aligo"]);
      expect(body.providers[0]).toMatchObject({ id: "quark", name: "夸克网盘", accountCount: 1 });
      expect(body.providers[0].capabilities.saveShare).toBe(true);
      expect(body.providers[1]).toMatchObject({ id: "aligo", accountCount: 0 });
      expect(body.providers[1].capabilities.saveShare).toBe(false);

      const filtered = await client.callTool({ name: "list_accounts", arguments: { provider: "quark", includeProviders: true } });
      const filteredBody = parseTextResult(filtered as any);
      expect(filteredBody.accounts.map((a: any) => a.id)).toEqual(["acc-1"]);
      expect(filteredBody.providers.map((p: any) => p.id)).toEqual(["quark"]);
    } finally {
      await close();
    }
  });

  it("下载到本地与转存网盘在命名、标题与描述上明确区分", async () => {
    const { client, close } = await connectClient();
    try {
      const listed = await client.listTools();
      const byName = new Map(listed.tools.map((t) => [t.name, t as any]));
      const dlShare = byName.get("download_share_to_local");
      const saveShare = byName.get("save_share_to_cloud");
      const dlDrive = byName.get("download_drive_files");
      const dlDirect = byName.get("download_direct");

      expect(dlShare.description).toContain("下载到本地电脑");
      expect(dlShare.description).toContain("不是转存网盘");
      expect(dlShare.description).toContain("save_share_to_cloud");
      expect(saveShare.description).toContain("转存到网盘");
      expect(saveShare.description).toContain("不下载到本地电脑");
      expect(saveShare.description).toContain("download_share_to_local");
      expect(dlDrive.description).toContain("下载到本地电脑");
      expect(dlDirect.description).toContain("下载到本地电脑");
      expect(dlShare.title).toContain("本地");
      expect(saveShare.title).toContain("网盘");
      expect(dlShare.title).toContain("下载");
      expect(saveShare.title).toContain("转存");
    } finally {
      await close();
    }
  });

  it("旧工具名兼容别名仍可调用：detect_links / list_providers / download_share / save_share", async () => {
    const { client, calls, logs, close } = await connectClient();
    try {
      const det = await client.callTool({ name: "detect_links", arguments: { text: "夸克 https://pan.quark.cn/s/abc123" } });
      expect(det.isError).toBeFalsy();
      const detBody = parseTextResult(det as any);
      // 旧脚本按数组读取：detect_links 必须返回旧的 ParsedUrl[]（含 raw 字段）
      expect(Array.isArray(detBody)).toBe(true);
      expect(detBody).toHaveLength(2);
      expect(detBody[0]).toMatchObject({
        raw: "https://pan.quark.cn/s/abc123",
        url: "https://pan.quark.cn/s/abc123",
        provider: "quark",
        pwd: "abcd",
        valid: true,
      });
      expect(detBody[1].provider).toBe("magnet");
      expect(detBody.map((l: any) => l.raw)).toEqual(["https://pan.quark.cn/s/abc123", "magnet:?xt=urn:btih:0123"]);

      const providers = await client.callTool({ name: "list_providers", arguments: {} });
      expect(providers.isError).toBeFalsy();
      const provBody = parseTextResult(providers as any);
      // 旧脚本按数组读取：list_providers 必须返回旧的 provider 数组
      expect(Array.isArray(provBody)).toBe(true);
      expect(provBody.map((p: any) => p.id)).toEqual(["quark", "aligo"]);
      expect(provBody[0]).toMatchObject({ name: "夸克网盘", accountCount: 1, authMethods: ["cookie"] });
      expect(provBody[0].capabilities.saveShare).toBe(true);
      expect(provBody[1]).toMatchObject({ name: "天翼云盘", accountCount: 0 });
      expect(provBody[1].capabilities.saveShare).toBe(false);

      const dl = await client.callTool({ name: "download_share", arguments: { parseId: "parse-1", fileIds: ["*"], targetDir: "D:\\out" } });
      expect(dl.isError).toBeFalsy();
      const dlBody = parseTextResult(dl as any);
      expect(dlBody.allCompleted).toBe(true);
      expect(dlBody.tasks[0].localPath).toBe("D:\\Downloads\\PlumeDrive\\资料.pdf");
      expect(calls).toContain("downloadFromShare:parse-1:*:D:\\out");

      const save = await client.callTool({ name: "save_share", arguments: { parseId: "parse-1", fileIds: ["*"], targetAccountId: "acc-1" } });
      expect(save.isError).toBeFalsy();
      expect(parseTextResult(save as any).ok).toBe(true);
      expect(calls).toContain("saveShareToDrive:parse-1:*:acc-1:0");

      expect(logs.map((l) => l.tool)).toEqual(expect.arrayContaining(["detect_links", "list_providers", "download_share", "save_share"]));
    } finally {
      await close();
    }
  });

  it("参数校验失败与未知工具返回 isError，不抛断连接", async () => {
    const { client, logs, close } = await connectClient();
    try {
      const invalid = await client.callTool({ name: "parse_share", arguments: {} });
      expect(invalid.isError).toBe(true);
      const invalidText = (invalid.content as Array<{ text?: string }>)[0]?.text || "";
      expect(invalidText).toContain("Input validation error");

      const unknown = await client.callTool({ name: "nonexistent_tool", arguments: {} });
      expect(unknown.isError).toBe(true);
      const unknownText = (unknown.content as Array<{ text?: string }>)[0]?.text || "";
      expect(unknownText).toContain("未知工具 nonexistent_tool");
      expect(unknownText).toContain("parse_share");

      const failed = await client.callTool({ name: "list_share_folder", arguments: { parseId: "boom" } });
      expect(failed.isError).toBe(true);
      const failedText = (failed.content as Array<{ text?: string }>)[0]?.text || "";
      expect(failedText).toContain("模拟子目录读取失败");
      expect(logs.some((l) => l.tool === "list_share_folder" && l.ok === false)).toBe(true);
      expect(logs.some((l) => l.tool === "parse_share")).toBe(false);
      expect(logs.some((l) => l.tool === "nonexistent_tool")).toBe(false);
    } finally {
      await close();
    }
  });
});

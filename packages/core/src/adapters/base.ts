import type { HttpClient } from "../http.js";
import type {
  DownloadLinkInfo,
  ProviderMeta,
  QrPollResult,
  QrSession,
  RemoteFile,
  SaveShareResult,
  ShareContext,
  StoredAccount,
} from "../types.js";

export interface AdapterContext {
  http: HttpClient;
  /** 当前选中的账号；公共分享解析时部分 provider 可无账号（Cookie 非必需），否则需抛错提示登录 */
  account?: StoredAccount;
  /** 是否允许访问本机/内网地址（目前仅通用直链适配器使用；默认 false） */
  allowPrivateNetwork?: boolean;
}

export class AdapterError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function requireCookie(account?: StoredAccount): string {
  const cookie = account?.secret.cookie?.trim();
  if (!cookie) {
    throw new AdapterError("AUTH_REQUIRED", "该操作需要登录网盘账号，请先在「账号中心」添加或重新登录账号。");
  }
  return cookie;
}

export function requireToken(account?: StoredAccount): string {
  const token = account?.secret.accessToken?.trim() || account?.secret.token?.trim();
  if (!token) {
    throw new AdapterError("AUTH_REQUIRED", "该操作需要 Access Token / 登录令牌，请先登录账号。");
  }
  return token;
}

/**
 * 每个网盘适配器实现此接口。适配器内部不得操作数据库或全局单例，
 * 所需账号凭证从 ctx.account 获取；跨请求分享上下文通过 ShareContext.raw 在服务端缓存传递。
 */
export interface NetdiskAdapter {
  readonly meta: ProviderMeta;

  /** 校验账号 Cookie/Token 是否有效，尽量返回昵称与头像 */
  validateAccount(ctx: AdapterContext): Promise<{ ok: boolean; nickname?: string; avatar?: string; message?: string }>;

  /** 解析分享链接根目录（或链接指向的单文件），返回可展示文件列表和内部 context */
  parseShare(
    ctx: AdapterContext,
    url: string,
    pwd?: string,
  ): Promise<{
    context: Omit<ShareContext, "accountId">;
    title: string;
    owner?: string;
    files: RemoteFile[];
    /** 非致命提示（例如分页达到上限、列表可能被截断） */
    warnings?: string[];
  }>;

  /** 列出分享内某个子文件夹（folderId 为空或为根标记时列根目录，与 parseShare 返回一致） */
  listShareChildren(ctx: AdapterContext, context: ShareContext, folderId?: string): Promise<RemoteFile[]>;

  /** 为分享中选中的文件解析直链下载信息（遇到文件夹自行展开）；返回与 fileName 对应 */
  getShareDownloadLinks(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]>;

  /** 把分享中的条目转存到自己网盘的目标目录（targetDir 为路径或目录 ID，视 provider 而定） */
  saveShareItems?(
    ctx: AdapterContext,
    context: ShareContext,
    items: RemoteFile[],
    targetDir: string,
  ): Promise<SaveShareResult>;

  /** 列出自己网盘目录（pathOrFolderId 为空时列根目录） */
  listAccountFiles?(
    ctx: AdapterContext,
    pathOrFolderId: string,
  ): Promise<{ files: RemoteFile[]; folderId?: string }>;

  /** 为自己网盘内文件解析下载直链 */
  getAccountFileDownloadLinks?(
    ctx: AdapterContext,
    items: RemoteFile[],
  ): Promise<DownloadLinkInfo[]>;

  searchAccountFiles?(ctx: AdapterContext, keyword: string, folderId?: string): Promise<RemoteFile[]>;

  createQrSession?(ctx: AdapterContext): Promise<QrSession>;
  pollQrSession?(ctx: AdapterContext, sessionId: string): Promise<QrPollResult>;
}

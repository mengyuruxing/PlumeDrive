import type {
  AccountInfo,
  AppSettings,
  AuthKind,
  DownloadTaskInfo,
  McpLogEntry,
  McpToolInfo,
  MonitorRule,
  ParsedUrl,
  ProviderMeta,
  QrPollResult,
  QrSession,
  RemoteFile,
  SaveShareResult,
  ShareParseResult,
  SystemOverview,
  TransferTaskInfo,
  WebDavStatus,
} from "./types.js";

export interface McpStatusInfo {
  enabled: boolean;
  url: string;
  tokenConfigured: boolean;
  toolCount: number;
  tools: McpToolInfo[];
  logs: McpLogEntry[];
  sessions: number;
}

export interface CoreFacade {
  getOverview(): SystemOverview;
  listProviders(): ProviderMeta[];
  getProvider(id: string): ProviderMeta | undefined;
  listAccounts(provider?: string): AccountInfo[];
  createAccountFromSecret(input: {
    provider: AccountInfo["provider"];
    label?: string;
    secret: Record<string, string>;
    authMethod?: AuthKind;
    extra?: Record<string, unknown>;
  }): Promise<AccountInfo>;
  deleteAccount(id: string): Promise<void>;
  verifyAccount(id: string): Promise<AccountInfo>;
  startQrLogin(provider: AccountInfo["provider"]): Promise<QrSession>;
  pollQrLogin(provider: AccountInfo["provider"], sessionId: string, label?: string): Promise<QrPollResult & { account?: AccountInfo }>;

  detectLinks(text: string): ParsedUrl[];
  parseShare(input: { textOrUrl: string; pwd?: string; accountId?: string }): Promise<ShareParseResult>;
  listShareChildren(parseId: string, folderId?: string): Promise<RemoteFile[]>;
  downloadFromShare(input: { parseId: string; fileIds: string[]; targetDir?: string }): Promise<{ tasks: DownloadTaskInfo[]; message?: string }>;
  saveShareToDrive(input: { parseId: string; fileIds: string[]; targetAccountId: string; targetDir: string }): Promise<SaveShareResult>;

  downloadDirectUrl(input: {
    url: string;
    fileName?: string;
    headers?: Record<string, string>;
    targetDir?: string;
    provider?: string;
  }): Promise<DownloadTaskInfo>;
  downloadAccountFiles(input: { accountId: string; fileIds: string[]; targetDir?: string }): Promise<DownloadTaskInfo[]>;
  listAccountFiles(accountId: string, folderId?: string): Promise<{ files: RemoteFile[]; folderId?: string }>;
  searchAccountFiles(accountId: string, keyword: string): Promise<RemoteFile[]>;

  listDownloads(): DownloadTaskInfo[];
  controlDownload(taskId: string, action: "pause" | "resume" | "cancel" | "retry" | "remove"): Promise<void>;
  listTransfers(): TransferTaskInfo[];

  getSettings(): AppSettings;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;

  getWebDavStatus(): WebDavStatus;
  toggleWebDav(enabled: boolean): Promise<WebDavStatus>;

  listMonitors(): MonitorRule[];
  saveMonitor(rule: MonitorRule): MonitorRule;
  deleteMonitor(id: string): void;
  runMonitorNow(id: string): Promise<TransferTaskInfo>;

  getMcpStatus(): McpStatusInfo;
  setMcpEnabled(enabled: boolean): Promise<McpStatusInfo>;
}

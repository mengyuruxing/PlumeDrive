/**
 * MCP 工具面的规范清单（纯数据、无 Node 依赖，供核心 MCP 服务与 Web 预览/兜底共用）。
 * 修改工具名、标题或描述时只改这里，tools.ts 与 Web 端会同步生效。
 * License: AGPL-3.0-or-later
 */

export interface PlumeMcpToolMeta {
  name: string;
  title: string;
  description: string;
}

export const PLUME_MCP_TOOL_CATALOG: PlumeMcpToolMeta[] = [
  {
    name: "list_accounts",
    title: "网盘账号与平台能力",
    description: "列出已登录的网盘账号（不含 Cookie 等敏感凭证）；传 includeProviders=true 时同时返回所有支持的网盘平台、各自能力（分享解析/转存/下载）、登录方式与账号数量，用于判断某网盘是否支持转存/下载或挑选目标账号。",
  },
  {
    name: "parse_share",
    title: "解析分享链接 / 识别文案链接",
    description: "解析网盘分享链接或整段分享文案，返回文件列表与 parseId（供 download_share_to_local 下载到本地或 save_share_to_cloud 转存网盘）。传 mode=\"detect\" 时只识别整段文案里的全部网盘分享链接、磁力链接与提取码，不做解析。提取码会自动识别，不需要先向用户索要。",
  },
  {
    name: "list_share_folder",
    title: "列出分享子文件夹",
    description: "列出分享链接中某个子文件夹下的文件（先用 parse_share 得到 parseId，folderId 为文件夹条目 id）。",
  },
  {
    name: "download_share_to_local",
    title: "下载到本地电脑｜下载分享文件",
    description: "【下载到本地电脑，不是转存网盘】把网盘分享链接里的文件直接下载到本机硬盘（文件夹自动递归展开），返回本地完整保存路径（savePath/localPath），随后可直接读取本地文件。当用户要把文件保存到自己电脑、下载下来或发给自己时使用本工具；若用户只是想把文件保存进自己的网盘账号，请改用 save_share_to_cloud。",
  },
  {
    name: "save_share_to_cloud",
    title: "转存到网盘｜保存到我的网盘（不下载到本地）",
    description: "【转存到网盘，不下载到本地电脑】把分享链接中的文件保存到用户自己已登录的网盘账号目录。仅当用户明确说“转存/保存到我的网盘/存进网盘”时使用；如果用户要下载到电脑、读取本地文件内容或需要本地路径，请改用 download_share_to_local。",
  },
  {
    name: "download_direct",
    title: "下载到本地电脑｜HTTP 直链",
    description: "【下载到本地电脑，不是转存网盘】把 HTTP/HTTPS 直链文件直接下载到本机指定目录，返回本地保存路径。",
  },
  {
    name: "list_drive_files",
    title: "浏览我的网盘目录",
    description: "列出自己已登录网盘账号中的目录文件（accountId 先用 list_accounts 查询，folderId 不填为根目录）。",
  },
  {
    name: "download_drive_files",
    title: "下载到本地电脑｜下载我的网盘文件",
    description: "【下载到本地电脑，不是转存】把已登录网盘账号里的文件直接下载到本机硬盘（文件夹自动递归展开），返回本地完整保存路径；不是把文件复制或转存到其他网盘账号。",
  },
  {
    name: "search_drive_files",
    title: "搜索我的网盘文件",
    description: "在已登录网盘账号里按关键词搜索文件名，返回文件 id 供 download_drive_files 下载到本地。",
  },
  {
    name: "get_download_tasks",
    title: "查询本地下载任务",
    description: "查询本机下载任务的实时进度、下载速度、完成状态和本地保存路径（用于 wait=false 的分享/直链/个人盘下载任务）。",
  },
  {
    name: "control_download_task",
    title: "控制本地下载任务",
    description: "控制本地下载任务（暂停/继续/重试/取消）。",
  },
  {
    name: "get_account_help",
    title: "网盘登录方式与指引",
    description: "获取各网盘支持的登录方式、登录地址与分步操作指引（含风险提示），用于引导用户去 PlumeDrive「账号中心」登录或处理凭证失效。",
  },
];

export const PLUME_MCP_TOOL_NAMES = PLUME_MCP_TOOL_CATALOG.map((t) => t.name);
export const PLUME_MCP_TOOL_COUNT = PLUME_MCP_TOOL_CATALOG.length;

/** 后端 instructions 未取到时的前端兜底文案（工具名与规范清单保持同步） */
export const PLUME_MCP_FALLBACK_INSTRUCTIONS = `连接后使用 MCP 工具列表中的 parse_share、download_share_to_local、save_share_to_cloud、list_accounts 等工具；先 parse_share 拿 parseId，下载到本地用 download_share_to_local，转存到自己网盘用 save_share_to_cloud。`;

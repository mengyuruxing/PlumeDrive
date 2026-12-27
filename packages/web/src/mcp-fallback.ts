/**
 * Web 端 MCP 预览与兜底数据：直接引用核心规范工具清单，避免界面工具列表/数量与后端漂移。
 * License: AGPL-3.0-or-later
 */
import type { McpToolInfo } from "../../core/src/types";
import {
  PLUME_MCP_FALLBACK_INSTRUCTIONS,
  PLUME_MCP_TOOL_CATALOG,
  PLUME_MCP_TOOL_COUNT,
} from "../../core/src/mcp/catalog";

export const PREVIEW_TOOLS: McpToolInfo[] = PLUME_MCP_TOOL_CATALOG.map(({ name, description }) => ({ name, description }));
export const MCP_FALLBACK_TOOL_COUNT = PLUME_MCP_TOOL_COUNT;
export const MCP_FALLBACK_INSTRUCTIONS = PLUME_MCP_FALLBACK_INSTRUCTIONS;

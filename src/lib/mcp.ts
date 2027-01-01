/**
 * 内嵌本机 MCP Server（PLAN §147）的前端纯函数与取值：
 * - 状态行、令牌展示、工具中文标签、客户端配置片段（Claude Code / Codex / Cursor 等 MCP 客户端
 *   通用的 `mcpServers` JSON 与 `claude mcp add` 命令）。
 * - 协议版本与首选端口与 Rust `src-tauri/src/mcp.rs` 保持一致（`MCP_PROTOCOL_VERSION` /
 *   `MCP_PREFERRED_PORT`）；服务只监听 127.0.0.1，令牌只在本机界面显示。
 */

export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const MCP_PREFERRED_PORT = 41938;

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpStatus {
  running: boolean;
  port: number;
  endpointUrl: string;
  token: string;
  readOnlyToken: string;
  vault: string | null;
  configFile: string;
  protocolVersion: string;
  tools: McpToolInfo[];
  toolsCount: number;
}

export type McpTokenKind = "read" | "write";

/** 工具的中文短标签（界面列表用；未知工具回退到原名）。 */
export const MCP_TOOL_LABELS: Record<string, string> = {
  kn_vault_info: "库信息",
  kn_list_notes: "列笔记",
  kn_search_notes: "搜笔记",
  kn_read_note: "读笔记",
  kn_list_tags: "标签统计",
  kn_write_note: "写笔记",
  kn_create_note: "新建笔记",
  kn_append_note: "追加笔记",
};

export function mcpToolLabel(name: string): string {
  return MCP_TOOL_LABELS[name] ?? name;
}

/** 写工具（需要读写令牌）：与 Rust `WRITE_TOOLS` 同口径。 */
export const MCP_WRITE_TOOLS = ["kn_write_note", "kn_create_note", "kn_append_note"] as const;

export function isMcpWriteTool(name: string): boolean {
  return (MCP_WRITE_TOOLS as readonly string[]).includes(name);
}

/** 按读写权限把工具分成两组（只读令牌看不到写工具）。 */
export function mcpToolGroups(tools: McpToolInfo[]): { read: McpToolInfo[]; write: McpToolInfo[] } {
  const read: McpToolInfo[] = [];
  const write: McpToolInfo[] = [];
  for (const tool of tools) {
    if (isMcpWriteTool(tool.name)) write.push(tool);
    else read.push(tool);
  }
  return { read, write };
}

/** 状态行：运行中显示端点与端口，未启动显示提示。 */
export function mcpStatusLine(status: McpStatus | null | undefined): string {
  if (!status) return "正在读取 MCP 状态…";
  if (!status.running) return "未启动（点「启动」在本机 127.0.0.1 上开启 MCP 服务）";
  return `运行中 · ${status.endpointUrl}`;
}

/** 状态副行：当前库、工具数、协议版本、发现文件。 */
export function mcpStatusSub(status: McpStatus | null | undefined): string {
  if (!status) return "";
  const parts: string[] = [];
  parts.push(status.vault ? `当前库 ${status.vault}` : "还没有打开库");
  parts.push(`${status.toolsCount} 个工具`);
  parts.push(`协议 ${status.protocolVersion}`);
  if (status.configFile) parts.push(`发现文件 ${status.configFile}`);
  return parts.join(" · ");
}

/** 取指定权限的令牌（只读 / 读写）。 */
export function mcpToken(status: McpStatus | null | undefined, kind: McpTokenKind): string {
  if (!status) return "";
  return kind === "write" ? status.token : status.readOnlyToken;
}

/** 令牌打码显示：保留前缀与末 4 位，中间用 … 代替（界面默认显示完整令牌，打码给截图 / 日志用）。 */
export function maskMcpToken(token: string): string {
  if (!token) return "";
  if (token.length <= 12) return "…";
  return `${token.slice(0, 10)}…${token.slice(-4)}`;
}

/** 客户端配置（通用 `mcpServers` JSON）：默认用读写令牌，也可选只读令牌。 */
export function mcpClientConfig(status: McpStatus | null | undefined, kind: McpTokenKind = "write"): string {
  const url = status?.endpointUrl ?? "";
  const token = mcpToken(status, kind);
  return JSON.stringify(
    {
      mcpServers: {
        kn: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

/** Claude Code 命令行添加方式（`claude mcp add --transport http kn <url> --header ...`）。 */
export function mcpCliCommand(status: McpStatus | null | undefined, kind: McpTokenKind = "write"): string {
  const url = status?.endpointUrl ?? "";
  const token = mcpToken(status, kind);
  return `claude mcp add --transport http kn ${url} --header "Authorization: Bearer ${token}"`;
}

/** 自检结果的一句话。 */
export function mcpSelfTestLine(result: { ok?: boolean; toolsCount?: number } | null | undefined): string {
  if (!result) return "";
  if (result.ok) return `✓ 自检通过 · 本机端口返回 ${result.toolsCount ?? 0} 个工具`;
  return "自检失败";
}

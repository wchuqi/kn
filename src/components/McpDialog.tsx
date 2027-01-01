import { useEffect, useState } from "react";
import {
  closeMcpDialog,
  copyMcpConfig,
  refreshMcpStatus,
  selfTestMcp,
  startMcpServer,
  stopMcpServer,
} from "../app/controller";
import {
  MCP_PROTOCOL_VERSION,
  mcpSelfTestLine,
  mcpStatusLine,
  mcpStatusSub,
  mcpToolGroups,
  mcpToolLabel,
  type McpTokenKind,
} from "../lib/mcp";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * 内嵌本机 MCP Server（PLAN §147）：在 127.0.0.1 上起一个 Streamable HTTP JSON-RPC 2.0 服务，
 * 让 Claude Code / Codex / Cursor 等本机工具直接检索与整理当前库的笔记。
 *
 * 只监听回环地址；读写令牌分离（只读令牌看不到写工具、调写工具会被拒绝）；令牌与发现文件
 * 都在本机配置目录。对话框显示端点、两条令牌、工具清单与客户端配置复制按钮。
 */
export function McpDialog() {
  const open = useStore((s) => s.mcpOpen);
  if (!open) return null;
  return <McpPanel />;
}

function McpPanel() {
  const status = useStore((s) => s.mcpStatus);
  const busy = useStore((s) => s.mcpBusy);
  const [result, setResult] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeMcpDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    void refreshMcpStatus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const running = Boolean(status?.running);
  const groups = mcpToolGroups(status?.tools ?? []);

  const start = async () => {
    setResult("");
    await startMcpServer();
  };
  const stop = async () => {
    setResult("");
    await stopMcpServer();
  };
  const selfTest = async () => {
    const res = await selfTestMcp();
    if (res) setResult(mcpSelfTestLine(res));
  };
  const copy = async (kind: McpTokenKind, format: "json" | "cli" = "json") => {
    await copyMcpConfig(kind, format);
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeMcpDialog();
      }}
    >
      <div
        className="kn-dialog kn-mcp"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-mcp-title"
      >
        <div className="kn-mcp-head">
          <h2 id="kn-mcp-title" className="kn-dialog-title kn-mcp-title">
            <Icon name="terminal" size={16} />
            MCP Server
          </h2>
          <button
            type="button"
            className="kn-icon-btn kn-mcp-close"
            aria-label="关闭"
            onClick={closeMcpDialog}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
        <p className="kn-mcp-hint">
          在 <code>127.0.0.1</code> 上开一个本机 MCP 服务（Streamable HTTP · JSON-RPC 2.0 · 协议{" "}
          {MCP_PROTOCOL_VERSION}），让 Claude Code / Codex / Cursor 等本机工具直接检索与整理当前库的
          Markdown 笔记。只监听回环地址，不暴露到局域网；读写令牌分离，只读令牌看不到写工具。
        </p>

        <div className="kn-mcp-status" role="status" aria-label="MCP 状态">
          <div className="kn-mcp-status-line">{mcpStatusLine(status)}</div>
          <div className="kn-mcp-status-sub">{mcpStatusSub(status)}</div>
          {result && <div className="kn-mcp-status-sub kn-mcp-result">{result}</div>}
        </div>

        <div className="kn-mcp-tokens">
          <div className="kn-mcp-token-row">
            <span className="kn-dialog-label">只读令牌（只读工具）</span>
            <code className="kn-mcp-token kn-mcp-token-readonly" data-token="read">
              {status?.readOnlyToken || "启动后显示"}
            </code>
            <button
              type="button"
              className="kn-btn kn-mcp-copy kn-mcp-copy-readonly"
              disabled={!running}
              onClick={() => void copy("read")}
            >
              复制只读配置
            </button>
          </div>
          <div className="kn-mcp-token-row">
            <span className="kn-dialog-label">读写令牌（含写笔记）</span>
            <code className="kn-mcp-token kn-mcp-token-write" data-token="write">
              {status?.token || "启动后显示"}
            </code>
            <button
              type="button"
              className="kn-btn kn-mcp-copy kn-mcp-copy-write"
              disabled={!running}
              onClick={() => void copy("write")}
            >
              复制读写配置
            </button>
          </div>
          <div className="kn-mcp-token-row kn-mcp-token-row-cli">
            <span className="kn-dialog-label">Claude Code 命令</span>
            <button
              type="button"
              className="kn-btn kn-mcp-copy kn-mcp-copy-cli"
              disabled={!running}
              onClick={() => void copy("write", "cli")}
            >
              复制 claude mcp add 命令
            </button>
          </div>
        </div>

        <div className="kn-mcp-tools" aria-label="MCP 工具">
          <div className="kn-mcp-tools-title">
            工具（{status?.toolsCount ?? 0} 个 · 只读 {groups.read.length} · 写 {groups.write.length}）
          </div>
          <ul className="kn-mcp-tool-list">
            {(status?.tools ?? []).map((tool) => (
              <li
                key={tool.name}
                className="kn-mcp-tool"
                data-tool={tool.name}
                data-write={groups.write.some((t) => t.name === tool.name) ? "true" : "false"}
              >
                <span className="kn-mcp-tool-label">{mcpToolLabel(tool.name)}</span>
                <code className="kn-mcp-tool-name">{tool.name}</code>
                <span className="kn-mcp-tool-desc">{tool.description}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="kn-dialog-actions kn-mcp-actions">
          <button
            type="button"
            className="kn-btn kn-mcp-start"
            disabled={busy || running}
            onClick={() => void start()}
          >
            {busy && !running ? "启动中…" : "启动"}
          </button>
          <button
            type="button"
            className="kn-btn kn-mcp-stop"
            disabled={busy || !running}
            onClick={() => void stop()}
          >
            停止
          </button>
          <button
            type="button"
            className="kn-btn kn-mcp-selftest"
            disabled={busy || !running}
            onClick={() => void selfTest()}
          >
            自检
          </button>
          <span className="kn-mcp-spacer" />
          <button type="button" className="kn-btn kn-mcp-close-btn" onClick={closeMcpDialog}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

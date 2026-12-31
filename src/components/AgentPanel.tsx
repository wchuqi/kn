import { useEffect, useRef, useState } from "react";
import {
  agentSend,
  cancelAgent,
  closeAgentPanel,
  openAgentSettings,
  refreshAgentStatus,
  saveAgentAnswerAsNote,
} from "../app/controller";
import { toolView, type AgentMessage, type AgentStatus, type AgentTool, type AgentToolVariant } from "../lib/agent";
import { useStore } from "../lib/store";
import { Icon, type IconName } from "./icons";

function statusLabel(status: AgentStatus | null, busy: boolean): string {
  if (busy) return "正在回复…";
  // 没起过进程时后端状态是空壳（runId 0、命令为空）：显示成「尚未启动」。
  if (!status || (!status.command && !status.runId)) return "尚未启动";
  if (status.alive) {
    const who = status.agentName
      ? `${status.agentName}${status.agentVersion ? ` ${status.agentVersion}` : ""}`
      : "Agent";
    return `已连接 · ${who}`;
  }
  return "未连接";
}

/** 回复正文：按行给出标题、列表、引用、代码块、段落等基本层级，不引第三方解析器。 */
function renderBlocks(text: string): React.ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let code: string[] = [];
  const flushCode = (key: number) => {
    nodes.push(
      <pre key={`code-${key}`} className="kn-agent-code">
        <code>{code.join("\n")}</code>
      </pre>,
    );
    code = [];
  };
  lines.forEach((line, index) => {
    if (line.startsWith("```")) {
      if (inCode) flushCode(index);
      else inCode = true;
      return;
    }
    if (inCode) {
      code.push(line);
      return;
    }
    if (!line.trim()) {
      nodes.push(<div key={`gap-${index}`} className="kn-agent-gap" />);
      return;
    }
    if (/^###?\s/.test(line)) {
      nodes.push(
        <div key={`h-${index}`} className="kn-agent-h">
          {line.replace(/^#+\s*/, "")}
        </div>,
      );
      return;
    }
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
      nodes.push(
        <div key={`li-${index}`} className="kn-agent-li">
          {line.trim()}
        </div>,
      );
      return;
    }
    if (line.startsWith("> ")) {
      nodes.push(
        <div key={`q-${index}`} className="kn-agent-quote">
          {line.slice(2)}
        </div>,
      );
      return;
    }
    nodes.push(
      <p key={`p-${index}`} className="kn-agent-p">
        {line}
      </p>,
    );
  });
  if (inCode) flushCode(lines.length);
  return nodes;
}

/** 工具行的图标变体，对齐 DSH `VARIANT_ICONS`（search / read / bash / write / edit / code / others）。 */
const TOOL_ICON: Record<AgentToolVariant, IconName> = {
  search: "search",
  read: "eye",
  bash: "terminal",
  write: "pencil",
  edit: "pencil",
  code: "code-xml",
  others: "sparkles",
};

/** DSH `stateStatus` 的读屏文案（视觉上由图标与流光承担）。 */
const TOOL_SR_STATUS: Record<string, string> = {
  pending: "正在准备调用",
  in_progress: "运行中",
  failed: "失败",
  cancelled: "已停止",
};

/**
 * 一条工具调用，按 DeepSeek Harness `ui-tool` 的 ToolRow + DisclosureRow 画：
 * 24px 单行（16px 引导槽 → 图标 / 悬停折展箭头、中文标题、2px 分隔点、截断摘要），
 * 点击或 Enter / Space 展开下方 IN / OUT 卡片。DSH 规范见
 * `ui-tool__src__client__tool__components__ToolRow.module.css` 与
 * `dsh-client-ui-primitives__src__client__DisclosureRow.module.css`。
 */
function ToolRow({ tool }: { tool: AgentTool }) {
  const view = toolView(tool);
  const [open, setOpen] = useState(false);
  const expandable = view.input !== null || view.output !== null;
  const expanded = open && expandable;
  const toggle = () => {
    if (expandable) setOpen((value) => !value);
  };
  const onRowClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!expandable) return;
    // 在行内拖选文字时不切换（DisclosureRow 的 toggleFromRow 规则）。
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (
      event.detail > 0 &&
      selection &&
      !selection.isCollapsed &&
      event.currentTarget.contains(selection.anchorNode)
    ) {
      return;
    }
    toggle();
  };
  const onRowKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!expandable || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    toggle();
  };
  const srStatus = TOOL_SR_STATUS[tool.status];
  return (
    <div className="kn-agent-tool" data-tool={tool.title} data-state={view.state}>
      {srStatus && <span className="kn-agent-tool-sr">{srStatus}</span>}
      <div
        className="kn-agent-tool-row"
        data-expandable={expandable ? "" : undefined}
        role={expandable ? "button" : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? expanded : undefined}
        onClick={onRowClick}
        onKeyDown={onRowKeyDown}
      >
        <span className="kn-agent-tool-leading">
          {expanded ? (
            <Icon name="chevron-up" size={14} />
          ) : (
            <>
              <Icon name={TOOL_ICON[view.variant]} size={14} className="kn-agent-tool-icon" />
              {expandable && <Icon name="chevron-down" size={14} className="kn-agent-tool-chevron" />}
            </>
          )}
        </span>
        <span className="kn-agent-tool-content">
          <span className="kn-agent-tool-title">{view.title}</span>
          {view.summary && (
            <>
              <span className="kn-agent-tool-sep" aria-hidden="true" />
              <span
                className={`kn-agent-tool-summary${view.state === "error" ? " is-error" : ""}${
                  view.state === "stopped" ? " is-stopped" : ""
                }`}
              >
                {view.summary}
              </span>
            </>
          )}
        </span>
      </div>
      {expanded && (
        <div className="kn-agent-tool-body">
          <div className="kn-agent-tool-io">
            {view.input !== null && (
              <div className="kn-agent-tool-io-section">
                <span className="kn-agent-tool-io-label">输入</span>
                <span className="kn-agent-tool-io-text">{view.input}</span>
              </div>
            )}
            {view.input !== null && view.output !== null && (
              <span className="kn-agent-tool-io-divider" aria-hidden="true" />
            )}
            {view.output !== null && (
              <div className="kn-agent-tool-io-section">
                <span className="kn-agent-tool-io-label">输出</span>
                <span
                  className="kn-agent-tool-io-text"
                  data-error={view.state === "error" ? "" : undefined}
                >
                  {view.output}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 一条 assistant 回复：正文、折叠的思考过程、工具调用、终止说明与错误。 */

function ReplyBody({ message }: { message: AgentMessage }) {
  const empty = !message.content && !message.streaming && !message.error;
  return (
    <>
      {empty ? (
        <span className="kn-agent-empty-hint">（没有文字）</span>
      ) : (
        <div className="kn-agent-body">{renderBlocks(message.content)}</div>
      )}
      {message.thought && (
        <details className="kn-agent-thought">
          <summary>思考过程</summary>
          <div className="kn-agent-thought-body">{message.thought}</div>
        </details>
      )}
      {message.tools && message.tools.length > 0 && (
        <div className="kn-agent-tools">
          {message.tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} />
          ))}
        </div>
      )}
      {message.streaming && <div className="kn-agent-typing">…</div>}
      {message.stopped && <div className="kn-agent-stopped">{message.stopped}</div>}
      {message.error && <div className="kn-agent-error">{message.error}</div>}
    </>
  );
}

export function AgentPanel() {
  const open = useStore((s) => s.agentPanelOpen);
  const status = useStore((s) => s.agentStatus);
  const messages = useStore((s) => s.agentMessages);
  const busy = useStore((s) => s.agentBusy);
  const settings = useStore((s) => s.agent);
  const vault = useStore((s) => s.vault);
  const [instruction, setInstruction] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!open) return;
    stick.current = true;
    void refreshAgentStatus();
    // 打开就把焦点放进输入框，恢复的对话直接停到最新一条。
    window.setTimeout(() => {
      inputRef.current?.focus();
      const el = threadRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 30);
  }, [open]);

  // 收起来只清输入框：消息留在 store 与本地，再打开接着聊。
  useEffect(() => {
    if (open) return;
    setInstruction("");
    setCopiedId(null);
  }, [open]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [instruction]);

  useEffect(() => {
    const el = threadRef.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  if (!open) return null;

  const onThreadScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const send = async () => {
    const ask = instruction.trim();
    if (!ask || busy) return;
    setInstruction("");
    setCopiedId(null);
    stick.current = true;
    await agentSend(ask);
  };

  const copy = async (message: AgentMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((id) => (id === message.id ? null : id)), 1400);
    } catch {
      /* 剪贴板被拒就安静失败 */
    }
  };

  return (
    <aside
      className="kn-ai-panel kn-agent-panel"
      aria-label="Agent 对话"
      data-busy={busy ? "true" : ""}
    >
      <div className="kn-ai-head">
        <span className="kn-ai-title">
          <Icon name="terminal" size={15} />
          Agent
        </span>
        <button
          type="button"
          className="kn-btn kn-agent-settings-btn"
          onClick={openAgentSettings}
          title="Agent 设置（启动命令）"
        >
          设置
        </button>
        <button
          type="button"
          className="kn-icon-btn"
          aria-label="关闭 Agent 面板"
          onClick={closeAgentPanel}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className={`kn-agent-status${status?.alive ? " is-ok" : ""}`}>
        <span>{statusLabel(status, busy)}</span>
        {(status?.cwd || vault) && (
          <span className="kn-agent-cwd" title={status?.cwd || vault || ""}>
            {status?.cwd || vault}
          </span>
        )}
      </div>
      <div className="kn-agent-hint" title={`启动命令：${settings.command}`}>
        命令：{settings.command} · 工作目录：当前库根
      </div>
      <div className="kn-ai-thread kn-agent-thread" ref={threadRef} onScroll={onThreadScroll}>
        {messages.length === 0 && (
          <div className="kn-agent-welcome">
            <p>把要做的事写下来，Agent 会用你机器上的 DeepSeek Harness（ACP）来回复。</p>
            <p className="kn-agent-welcome-note">
              它能看到当前库目录，并在回复里告诉你做了什么。第一次发送时才启动进程。
            </p>
          </div>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className={`kn-ai-msg ${message.role === "user" ? "is-ask" : "is-reply"} kn-agent-msg`}
          >
            {message.role === "user" ? (
              <div className="kn-ai-msg-body">{message.content}</div>
            ) : (
              <ReplyBody message={message} />
            )}
            {message.role === "assistant" && (
              <div className="kn-ai-actions">
                <button
                  type="button"
                  className="kn-btn"
                  disabled={!message.content}
                  onClick={() => void copy(message)}
                >
                  {copiedId === message.id ? "已复制" : "复制"}
                </button>
                <button
                  type="button"
                  className="kn-btn"
                  disabled={!message.content || message.streaming}
                  title="把这条回答存成新笔记，放在当前笔记旁边"
                  onClick={() => void saveAgentAnswerAsNote(message.content)}
                >
                  存为笔记
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="kn-ai-composer kn-agent-composer">
        <textarea
          ref={inputRef}
          className="kn-ai-input kn-agent-input"
          value={instruction}
          placeholder="问 Agent 做点什么，Ctrl+Enter 发送"
          rows={2}
          spellCheck={false}
          onChange={(event) => setInstruction(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void send();
            } else if (event.key === "Escape") {
              event.preventDefault();
              closeAgentPanel();
            }
          }}
        />
        <div className="kn-ai-sendbar kn-agent-sendbar">
          <span className="kn-agent-count">
            {messages.length > 0 ? `${messages.length} 条消息` : "新对话"}
          </span>
          <span className="kn-agent-spacer" />
          {busy ? (
            <button type="button" className="kn-btn is-stop kn-agent-stop" onClick={() => cancelAgent()}>
              停止
            </button>
          ) : (
            <button
              type="button"
              className="kn-btn kn-agent-send"
              disabled={!instruction.trim() || !vault}
              title={!vault ? "先打开一个库" : "发送（Ctrl+Enter）"}
              onClick={() => void send()}
            >
              发送
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

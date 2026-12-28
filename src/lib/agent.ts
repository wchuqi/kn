/**
 * Agent 面板（ACP 子进程）的前端纯逻辑：设置解析、对话记录存取、事件归并。
 *
 * 后端 `src-tauri/src/agent.rs` 负责启动 Agent 进程并通过 `agent-event` 推送事件；
 * 这里不碰 Tauri，方便 `scripts/agent-check.mjs` 直接用 node 跑。
 */

export interface AgentSettings {
  /** 启动 ACP 服务的命令；默认 DeepSeek Harness 安装版的 ACP 模式。 */
  command: string;
}

export const DEFAULT_AGENT: AgentSettings = {
  command: "dsh --profile acp",
};

/** 合并设置文件里的 Agent 配置；命令留空时退回默认命令。 */
export function parseAgentSettings(value: unknown): AgentSettings {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_AGENT };
  const raw = (value as { command?: unknown }).command;
  const command = typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_AGENT.command;
  return { command };
}

/**
 * 判断错误是不是 DeepSeek Harness ACP 桥已经关闭（disposed）。
 *
 * 对端在关闭 stdio 连接或插件上下文销毁后会把桥置为 closed（见 dsh-acp 的
 * `quiesce()`），之后这条连接上的 ACP 会话永久失效；只重发请求不会好，
 * 必须停掉旧进程、重新拉起并建立新会话。大小写和多余空白不敏感。
 */
export function isAcpBridgeDisposedError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : String(err ?? "");
  return /acp\s+bridge\b.*\bdispos/i.test(text);
}

/** `agent_status` / `agent_start` 的返回（Rust 侧 camelCase）。 */
export interface AgentStatus {
  runId: number;
  alive: boolean;
  busy: boolean;
  sessionId: string | null;
  command: string;
  cwd: string;
  agentName: string;
  agentVersion: string;
  configOptions: unknown;
}

export interface AgentPromptResult {
  runId: number;
  stopReason: string;
}

/** `agent-event` 的事件体：kind 决定用哪些字段。 */
export type AgentEvent =
  | { kind: "chunk"; runId: number; sessionId?: string; text: string }
  | { kind: "thought"; runId: number; sessionId?: string; text: string }
  | { kind: "usage"; runId: number; sessionId?: string; used: unknown; size: unknown }
  | { kind: "tool"; runId: number; sessionId?: string; title?: string | null; status?: string | null; toolCallId?: unknown }
  | { kind: "permission"; runId: number; optionId: string | null; toolCall?: unknown }
  | { kind: "stderr"; runId: number; line: string }
  | { kind: "exit"; runId: number; reason: string };

/** 对话里的一次工具调用（只留展示需要的字段）。 */
export interface AgentTool {
  id: string;
  title: string;
  status: string;
}

export interface AgentMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  /** 思考过程（ACP `agent_thought_chunk`）：灰字展示，不并入正文。 */
  thought?: string;
  /** 工具调用记录：标题 + 状态。 */
  tools?: AgentTool[];
  streaming?: boolean;
  error?: string | null;
  stopped?: string;
}

export interface AgentChatSession {
  messages: AgentMessage[];
  updatedAt: number;
}

export interface AgentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const MAX_MESSAGES = 80;
const MAX_MESSAGE_CHARS = 20000;
const KEY_PREFIX = "kn.agent-chat.v1:";

/** 存储 key 前缀：验收脚本要按它找这份对话。 */
export const AGENT_CHAT_KEY_PREFIX = KEY_PREFIX;

/** 本地存储的 key：按库各存一份对话（Agent 的工作目录是库根）。 */
export function agentChatKey(vault: string | null): string {
  return `${KEY_PREFIX}${vault ?? ""}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readTool(value: unknown, fallbackId: string): AgentTool | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" && value.id ? value.id : fallbackId;
  const title = typeof value.title === "string" ? value.title : "工具调用";
  const status = typeof value.status === "string" ? value.status : "";
  return { id, title, status };
}

function readMessage(value: unknown, fallbackId: number): AgentMessage | null {
  if (!isRecord(value)) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  const content = typeof value.content === "string" ? value.content.slice(0, MAX_MESSAGE_CHARS) : "";
  const id =
    typeof value.id === "number" && Number.isFinite(value.id)
      ? Math.max(1, Math.floor(value.id))
      : fallbackId;
  const message: AgentMessage = { id, role: value.role, content };
  if (typeof value.thought === "string" && value.thought) message.thought = value.thought;
  if (value.streaming === true) message.streaming = true;
  if (typeof value.error === "string" && value.error) message.error = value.error;
  if (typeof value.stopped === "string" && value.stopped) message.stopped = value.stopped;
  if (Array.isArray(value.tools)) {
    const tools: AgentTool[] = [];
    value.tools.forEach((item, index) => {
      const tool = readTool(item, `tool-${index + 1}`);
      if (tool) tools.push(tool);
    });
    if (tools.length) message.tools = tools;
  }
  return message;
}

/** 读一份对话。上次跑到一半退出留下的 streaming 标记按已结束处理，避免一直转圈。 */
export function loadAgentChat(key: string | null, storage: AgentStorageLike): AgentChatSession | null {
  if (!key) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !Array.isArray(value.messages)) return null;
    const messages: AgentMessage[] = [];
    value.messages.forEach((item, index) => {
      const message = readMessage(item, index + 1);
      if (!message) return;
      if (message.streaming) {
        message.streaming = false;
        if (!message.content.trim() && !message.error) message.stopped = "已中断（应用已关闭）";
      }
      messages.push(message);
    });
    return {
      messages: messages.slice(-MAX_MESSAGES),
      updatedAt: typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function saveAgentChat(key: string | null, session: AgentChatSession, storage: AgentStorageLike): void {
  if (!key) return;
  try {
    const messages = session.messages.slice(-MAX_MESSAGES).map((message) => ({
      ...message,
      content: message.content.slice(0, MAX_MESSAGE_CHARS),
      thought: message.thought ? message.thought.slice(0, MAX_MESSAGE_CHARS) : undefined,
    }));
    storage.setItem(key, JSON.stringify({ messages, updatedAt: session.updatedAt || Date.now() }));
  } catch {
    /* 存不下（localStorage 满）就不存，不影响当前会话 */
  }
}

export function dropAgentChat(key: string | null, storage: AgentStorageLike): void {
  if (!key) return;
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** 事件里的 toolCallId 可能是字符串或对象，只留能当 key 的字符串。 */
function toolIdOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (isRecord(value) && typeof value.id === "string") return value.id;
  return "";
}

/**
 * 把一个 `agent-event` 归并进消息列表：只改最后一条正在生成的回答。
 *
 * 返回新数组（而不是原地改），README/验收都按纯函数对待。
 */
export function applyAgentEvent(messages: AgentMessage[], event: AgentEvent): AgentMessage[] {
  if (event.kind === "stderr" || event.kind === "usage" || event.kind === "permission") return messages;
  const index = messages.length - 1;
  const last = messages[index];
  if (!last || last.role !== "assistant") return messages;
  const patch = (next: AgentMessage): AgentMessage[] => {
    const copy = messages.slice();
    copy[index] = next;
    return copy;
  };
  if (event.kind === "chunk") {
    return patch({ ...last, content: (last.content + event.text).slice(0, MAX_MESSAGE_CHARS), streaming: true });
  }
  if (event.kind === "thought") {
    return patch({ ...last, thought: ((last.thought ?? "") + event.text).slice(0, MAX_MESSAGE_CHARS), streaming: true });
  }
  if (event.kind === "tool") {
    const id = toolIdOf(event.toolCallId) || `tool-${(last.tools?.length ?? 0) + 1}`;
    const tools = last.tools ? last.tools.slice() : [];
    const existing = tools.findIndex((tool) => tool.id === id);
    const previous = existing >= 0 ? tools[existing] : undefined;
    // 真实 DeepSeek Harness 的 tool_call_update 不带 title：沿用 tool_call 里的标题，
    // 只有第一次出现且没有标题时才用兜底文案。
    const title = (typeof event.title === "string" && event.title) || previous?.title || "工具调用";
    const status = (typeof event.status === "string" && event.status) || previous?.status || "";
    const nextTool = { id, title, status };
    if (existing >= 0) tools[existing] = nextTool;
    else tools.push(nextTool);
    return patch({ ...last, tools });
  }
  // exit：进程退出。进行中的这一条就此停下，别让界面一直显示「正在生成」。
  if (event.kind === "exit" && last.streaming) {
    if (event.reason === "stopped") {
      return patch({ ...last, streaming: false, stopped: "已停止" });
    }
    const stopped = last.content.trim() ? "Agent 进程已退出" : "Agent 进程已退出，没有返回内容";
    return patch({ ...last, streaming: false, stopped });
  }
  return messages;
}

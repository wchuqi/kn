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
  | {
      kind: "tool";
      runId: number;
      sessionId?: string;
      title?: string | null;
      status?: string | null;
      /** 真实 DSH 的 `tool_call` 带 `rawInput`（解析后的参数对象，解析失败时是原样字符串）。 */
      rawInput?: unknown;
      /** `tool_call_update` 的 `content` 里取出的文本结果。 */
      output?: string | null;
      toolCallId?: unknown;
    }
  | { kind: "permission"; runId: number; optionId: string | null; toolCall?: unknown }
  | { kind: "stderr"; runId: number; line: string }
  | { kind: "exit"; runId: number; reason: string };

/**
 * 对话里的一次工具调用（只留展示需要的字段）。
 *
 * `title` 是 ACP 事件里的工具名（真实 DSH 发的是 `read` / `pwsh` / `glob` 这种
 * 原始名，见 ui-tool 的 `TOOL_VARIANTS`），`kind` 留给将来 ACP 的 `kind` 字段；
 * `rawInput` 是入参，`output` 是结果文本（都只用于展开查看）。
 */
export interface AgentTool {
  id: string;
  title: string;
  status: string;
  rawInput?: unknown;
  output?: string;
}

/**
 * 工具行的展示变体，对齐 DeepSeek Harness `ui-tool__lib__client.js` 的
 * `TOOL_VARIANTS` / `classifyTool`：图标按变体选，未知工具落到 `others`。
 */
export type AgentToolVariant = "search" | "read" | "bash" | "write" | "edit" | "code" | "others";

/** 显示状态：running 有流光、error 红字、stopped 警示色、ok 常态。 */
export type AgentToolState = "running" | "error" | "stopped" | "ok";

/** 交给组件的工具行模型（标题、摘要、状态与展开后的 IN / OUT 文本）。 */
export interface AgentToolView {
  variant: AgentToolVariant;
  title: string;
  summary: string;
  state: AgentToolState;
  input: string | null;
  output: string | null;
}

/** DeepSeek Harness ui-tool 的 `TOOL_VARIANTS`（原始工具名 → 展示变体）。 */
const TOOL_VARIANTS: Record<string, AgentToolVariant> = {
  bash: "bash",
  pwsh: "bash",
  read: "read",
  read_image: "read",
  web_fetch: "read",
  cordis_package_inspect: "read",
  cordis_runtime_inspect: "read",
  web_search: "search",
  grep: "search",
  glob: "search",
  write: "write",
  edit: "edit",
  apply_patch: "edit",
  run_code: "code",
  cua_run_code: "code",
  cordis_run: "others",
  cordis_stop: "others",
  cordis_undefine: "others",
};

/** `VARIANT_TITLE_KEYS` 的中文文案（dsh-client-ui-conversation zh 资源）。 */
const VARIANT_TITLES: Record<AgentToolVariant, string> = {
  search: "搜索",
  read: "读取",
  bash: "运行命令",
  write: "写入",
  edit: "编辑",
  code: "源代码",
  others: "工具调用",
};

/** `TOOL_TITLE_KEYS` 的中文文案（同上，只收与 KN 相关的工具）。 */
const TOOL_TITLES: Record<string, string> = {
  apply_patch: "编辑",
  pwsh: "运行命令",
  read_image: "读取图片",
  grep: "搜索文件内容",
  glob: "查找文件",
  web_search: "网页搜索",
  web_fetch: "网页获取",
  create_goal: "创建目标",
  get_goal: "查看目标",
  update_goal: "更新目标",
  schedule_create: "创建自动化任务",
  schedule_list: "查看自动化任务",
  schedule_view: "查看自动化任务详情",
  schedule_edit: "编辑自动化任务",
  schedule_delete: "删除自动化任务",
  schedule_update: "修改自动化任务",
  cordis_package_inspect: "查询 Cordis 环境",
  cordis_runtime_inspect: "查询 Cordis 环境",
  cordis_inspect: "查询 Cordis 环境",
  cordis_run: "运行 Cordis 插件",
  cordis_stop: "停止 Cordis 插件",
  cordis_undefine: "移除 Cordis 插件",
  subagent: "创建子智能体",
  subagent_fork: "派生子智能体",
  list_agents: "查看智能体",
  send_message: "发送消息",
  interrupt_agent: "中断智能体",
  job_list: "查看后台任务",
  job_output: "读取任务输出",
  job_kill: "取消后台任务",
  terminal_open: "创建终端",
  terminal_read: "读取终端",
  terminal_list: "查看终端",
  terminal_signal: "发送终端信号",
  terminal_close: "关闭终端",
  lsp: "查询代码符号",
  wait_agent: "等待消息…",
};

/** `SUMMARY_KEYS`：摘要优先取哪些参数（取第一个非空字符串的首行）。 */
const SUMMARY_KEYS: Record<AgentToolVariant, string[]> = {
  bash: ["description", "command"],
  read: ["path", "file_path", "url"],
  search: ["query", "pattern", "url"],
  write: ["path", "file_path"],
  edit: ["path", "file_path"],
  code: ["description"],
  others: [],
};

function firstLine(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n");
  const index = normalized.indexOf("\n");
  return index === -1 ? normalized : normalized.slice(0, index);
}

function pickString(args: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

interface ParsedRawInput {
  argsRaw: string;
  parsed: unknown;
  ok: boolean;
}

function parseRawInput(rawInput: unknown): ParsedRawInput | null {
  if (rawInput === undefined || rawInput === null) return null;
  if (typeof rawInput === "string") {
    if (rawInput === "") return null;
    try {
      return { argsRaw: rawInput, parsed: JSON.parse(rawInput), ok: true };
    } catch {
      return { argsRaw: rawInput, parsed: undefined, ok: false };
    }
  }
  let argsRaw: string;
  try {
    argsRaw = JSON.stringify(rawInput) ?? "";
  } catch {
    argsRaw = String(rawInput);
  }
  return { argsRaw, parsed: rawInput, ok: true };
}

/** 对齐 DSH `deriveSummary(variant, argsRaw)`：先专用键，再任意第一个字符串。 */
function deriveToolSummary(variant: AgentToolVariant, raw: ParsedRawInput): string {
  const parsed = raw.parsed;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return firstLine(raw.argsRaw);
  }
  const args = parsed as Record<string, unknown>;
  if (variant === "search" && Array.isArray(args.queries)) {
    const queries = args.queries.filter(
      (query): query is string => typeof query === "string" && query !== "",
    );
    if (queries.length > 0) return queries.map(firstLine).join(", ");
  }
  const picked = pickString(args, SUMMARY_KEYS[variant]);
  if (picked !== undefined) return firstLine(picked);
  for (const value of Object.values(args)) {
    if (typeof value === "string" && value !== "") return firstLine(value);
  }
  return firstLine(raw.argsRaw);
}

/** 对齐 DSH `patchSummary`：只取出补丁涉及的文件路径，多个用 `, ` 连接。 */
function patchSummary(parsed: unknown): string {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "";
  const input = (parsed as { input?: unknown }).input;
  if (typeof input !== "string") return "";
  const targets: string[] = [];
  for (const line of input.replace(/\r\n/g, "\n").split("\n")) {
    const operation = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line);
    if (operation) {
      targets.push(operation[1].trim());
      continue;
    }
    const move = /^\*\*\* Move to: (.+)$/.exec(line);
    if (move && targets.length > 0) {
      targets[targets.length - 1] = `${targets[targets.length - 1]} → ${move[1].trim()}`;
    }
  }
  return targets.join(", ");
}

/** 对齐 DSH `formatToolBody`：展开后的 IN 文本；空参数返回 null。 */
function formatToolInput(variant: AgentToolVariant, raw: ParsedRawInput | null): string | null {
  if (!raw || raw.argsRaw === "") return null;
  if (!raw.ok) return raw.argsRaw;
  const parsed = raw.parsed;
  if (variant === "code" && typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const code = (parsed as { code?: unknown }).code;
    if (typeof code === "string" && code !== "") return code;
  }
  try {
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw.argsRaw;
  }
}

/** ACP 工具状态 → 展示状态（pending / in_progress 视为运行中）。 */
export function toolState(status: string): AgentToolState {
  if (status === "pending" || status === "in_progress") return "running";
  if (status === "failed") return "error";
  if (status === "cancelled") return "stopped";
  return "ok";
}

/**
 * 把一次工具调用映射成 DSH 同款的行模型：中文标题 + 首行摘要 + 状态 + IN/OUT。
 *
 * 旧记录（只有 `read` 这类原始名、没有参数）仍能显示：未知工具按 DSH 的 generic
 * 规则显示「工具调用 · 原始名」，没有参数时摘要为空、整行不可展开。
 */
export function toolView(tool: AgentTool): AgentToolView {
  const rawName = tool.title;
  const known = Object.prototype.hasOwnProperty.call(TOOL_VARIANTS, rawName);
  const variant: AgentToolVariant = known ? TOOL_VARIANTS[rawName] : "others";
  const raw = parseRawInput(tool.rawInput);
  let base = "";
  if (raw) {
    if (rawName === "apply_patch") base = patchSummary(raw.parsed);
    if (!base) base = deriveToolSummary(variant, raw);
  }
  const title = known ? (TOOL_TITLES[rawName] ?? VARIANT_TITLES[variant]) : VARIANT_TITLES.others;
  // 已知工具只写摘要（没有参数就是空）；未知工具按 DSH generic 规则保留原始名。
  const summary = known ? base : [rawName, base].filter(Boolean).join(" · ");
  const state = toolState(tool.status);
  const output = typeof tool.output === "string" && tool.output ? tool.output : null;
  return {
    variant,
    title,
    summary: state === "error" && output !== null ? firstLine(output) : summary,
    state,
    input: formatToolInput(variant, raw),
    output,
  };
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
  const tool: AgentTool = { id, title, status };
  if (value.rawInput !== undefined && value.rawInput !== null) tool.rawInput = value.rawInput;
  if (typeof value.output === "string" && value.output) tool.output = value.output;
  return tool;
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
      tools: message.tools?.map((tool) => ({
        ...tool,
        output: tool.output ? tool.output.slice(0, MAX_MESSAGE_CHARS) : undefined,
      })),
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
    const nextTool: AgentTool = { id, title, status };
    const rawInput =
      event.rawInput !== undefined && event.rawInput !== null ? event.rawInput : previous?.rawInput;
    if (rawInput !== undefined) nextTool.rawInput = rawInput;
    const output =
      (typeof event.output === "string" && event.output) || previous?.output || undefined;
    if (output !== undefined) nextTool.output = output;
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

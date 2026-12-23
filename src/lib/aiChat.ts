/**
 * AI 面板里的对话要能留下来：关掉面板、切到别的笔记、甚至重启应用之后，
 * 再打开同一篇笔记还能看到刚才聊到哪、接着往下问。
 *
 * 存在 WebView 的 localStorage 里，按「库 + 笔记相对路径」各存一份；
 * 笔记正文还是只有笔记文件一份，这里只记对话本身（消息和发给模型的多轮历史）。
 */
import { AI_HISTORY_TURNS, type AiContextScope, type AiTurn } from "./ai";

/** 这条回答参考过的一篇笔记：标题用来对上回答里的出处，路径用来跳过去。 */
export interface AiSource {
  title: string;
  path: string;
}

export interface AiChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  /** 还在生成：正文一段段追加，操作按钮先不出。 */
  streaming?: boolean;
  /** 这一轮失败了；正文可能是半截回复。 */
  error?: string | null;
  /** 配图成功的相对路径：这种消息不提供「插入」，图已经进正文了。 */
  image?: string | null;
  /** 用户点了「停止」：半截回复留着，下面标一句已停止。 */
  stopped?: string;
  /** 生成这一条时实际交给模型的笔记（当前篇 + @ 引用的），回答里的出处靠它对上。 */
  sources?: AiSource[];
}

/** 一篇笔记的对话记录：消息列表 + 多轮上下文 + 面板上的两个开关。 */
export interface AiChatSession {
  messages: AiChatMessage[];
  turns: AiTurn[];
  multiTurn: boolean;
  scope: AiContextScope;
  updatedAt: number;
}

/** 一条笔记最多记这么多条消息；更早的翻不到也就算了。 */
const MAX_MESSAGES = 80;
/** 单条消息最多留这么多字，别把 localStorage 撑爆。 */
const MAX_MESSAGE_CHARS = 20000;
const KEY_PREFIX = "kn.ai-chat.v1:";

/** `@[[标题]]`：在输入框里引用另一篇笔记。 */
export const AI_MENTION_RE = /@\[\[([^\]\n]+)\]\]/g;

/** 本地存储的 key：库路径 + 笔记相对路径；没打开笔记时返回 null。 */
export function aiChatKey(vault: string | null, relPath: string | null): string | null {
  const rel = relPath?.trim();
  if (!rel) return null;
  return `${KEY_PREFIX}${vault ?? ""}::${rel.replace(/\\/g, "/")}`;
}

/** 存储的 key 前缀：验收脚本要按它找这份对话。 */
export const AI_CHAT_KEY_PREFIX = KEY_PREFIX;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readMessage(value: unknown, fallbackId: number): AiChatMessage | null {
  if (!isRecord(value)) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  const content = typeof value.content === "string" ? value.content.slice(0, MAX_MESSAGE_CHARS) : "";
  const id =
    typeof value.id === "number" && Number.isFinite(value.id)
      ? Math.max(1, Math.floor(value.id))
      : fallbackId;
  const message: AiChatMessage = { id, role: value.role, content };
  if (value.streaming === true) message.streaming = true;
  if (typeof value.error === "string" && value.error) message.error = value.error;
  if (typeof value.image === "string" && value.image) message.image = value.image;
  if (typeof value.stopped === "string" && value.stopped) message.stopped = value.stopped;
  const sources = readSources(value.sources);
  if (sources.length) message.sources = sources;
  return message;
}

/** 存的来源列表容错：只要 标题 + 路径 两个字符串，最多留 8 条。 */
function readSources(value: unknown): AiSource[] {
  if (!Array.isArray(value)) return [];
  const sources: AiSource[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const path = typeof item.path === "string" ? item.path.trim() : "";
    if (!title || !path) continue;
    sources.push({ title, path });
    if (sources.length >= 8) break;
  }
  return sources;
}

function readTurn(value: unknown): AiTurn | null {
  if (!isRecord(value)) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  if (typeof value.content !== "string" || !value.content.trim()) return null;
  return { role: value.role, content: value.content };
}

/**
 * 读一篇笔记的对话。
 *
 * 上次跑到一半就退出应用的话，存下来的消息还带着 streaming 标记；
 * 读出来时把它当成已结束，空回复就标一句已中断，别让界面一直转圈。
 */
export function loadAiChat(key: string | null): AiChatSession | null {
  if (!key) return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const messages: AiChatMessage[] = [];
    if (Array.isArray(value.messages)) {
      value.messages.forEach((item, index) => {
        const message = readMessage(item, index + 1);
        if (!message) return;
        if (message.streaming) {
          message.streaming = false;
          if (!message.content.trim() && !message.error && !message.image) {
            message.stopped = "已中断（应用已关闭）";
          }
        }
        messages.push(message);
      });
    }
    const turns: AiTurn[] = [];
    if (Array.isArray(value.turns)) {
      value.turns.forEach((item) => {
        const turn = readTurn(item);
        if (turn) turns.push(turn);
      });
    }
    if (!messages.length && !turns.length) return null;
    return {
      messages: messages.slice(-MAX_MESSAGES),
      turns: turns.slice(-AI_HISTORY_TURNS * 2),
      multiTurn: value.multiTurn !== false,
      scope: value.scope === "article" ? "article" : "selection",
      updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/** 存一篇笔记的对话；配额不够时只留最近几条再试一次，实在存不下就算了。 */
export function saveAiChat(key: string | null, session: AiChatSession): void {
  if (!key) return;
  const write = (count: number): void => {
    const payload = JSON.stringify({
      version: 1,
      messages: session.messages.slice(-count),
      turns: session.turns.slice(-AI_HISTORY_TURNS * 2),
      multiTurn: session.multiTurn,
      scope: session.scope,
      updatedAt: session.updatedAt,
    });
    window.localStorage.setItem(key, payload);
  };
  try {
    write(MAX_MESSAGES);
  } catch {
    try {
      write(20);
    } catch {
      // 存不下就算了，关掉面板再打开时这一段丢了，总比整个应用报错好。
    }
  }
}

/** 「清空对话」时把这篇笔记存的那份也删掉，重开不会再恢复。 */
export function dropAiChat(key: string | null): void {
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** 把 `@[[标题]]` 换成自然语言里的《标题》，请求正文用；真正的内容另走引用块。 */
export function stripAiMentions(text: string): string {
  return text.replace(AI_MENTION_RE, "《$1》");
}

/** 从一句话里取出被 @ 的笔记标题（去重、保持出现顺序）。 */
export function aiMentionTitles(text: string): string[] {
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const match of text.matchAll(AI_MENTION_RE)) {
    const title = match[1].trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    titles.push(title);
  }
  return titles;
}

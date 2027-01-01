/** 原文引用的 AI 伴读（PLAN §143）：把阅读收件箱里正在读的文章切成带编号的原文段落段，
 * 让写作模型回答时用 `[S#]` 标出依据；再核对模型给出的编号确实对应原文段落。
 *
 * 纯函数，Node 也能直接 import 做自检（`scripts/companion-check.mjs`）。网络在 Rust 侧发，
 * 这里的引用核对与渲染复用不依赖网络。 */

import type { AiHistory, AiMessages } from "./ai.ts";
import { join } from "./paths.ts";

/** 送给模型的原文段落上限。多出来的段落不进上下文，编号也不会出现。 */
export const COMPANION_MAX_SOURCES = 48;
/** 一段原文最多切多少字符（切块上限，避免一个长段吃掉整段预算）。 */
export const COMPANION_CHUNK_CHARS = 420;
/** 送给模型的原文上下文总预算（字符）。 */
export const COMPANION_CONTEXT_CHARS = 24000;

/** 一句提问最多保留多少字（和 AI 面板单轮上限同量级，别让误粘贴把请求撑爆）。 */
export const COMPANION_QUESTION_CHARS = 2000;

/** 原文引用在回答里长这样：`[S1]`、`[S12]`。 */
export const COMPANION_CITE_RE = /\[(S\d{1,2})\]/g;

export interface CompanionSource {
  /** `S1`、`S2`…（大写 S + 从 1 开始的序号）。 */
  key: string;
  /** 段落序号（从 0 开始），点引用时用它找到正文里的第 N 个块。 */
  index: number;
  /** 去掉 Markdown 标记后的段落文字，作为引用的「原文」。 */
  quote: string;
}

/** 一条快捷提问。 */
export interface CompanionQuick {
  id: "summary" | "points" | "terms" | "critique" | "apply";
  label: string;
  ask: string;
}

/** 伴读栏里的一句对话（提问或回答）。 */
export interface CompanionMessage {
  id: number;
  role: "ask" | "reply";
  content: string;
  /** 回答用的原文段落（发请求时冻结下来；渲染引用时据此核对编号）。 */
  sources?: CompanionSource[];
  streaming?: boolean;
  stopped?: boolean;
  error?: string | null;
}

/** 核对过的引用：`[S3]` 在原文段落里找得到就是 verified；找不到就标出来，提示「未核实」。 */
export interface CompanionCite {
  key: string;
  verified: boolean;
  quote: string | null;
}

/** 模型回答拆成的片段：普通文字 / 引用标记。渲染时引用标记变成可点的按钮。 */
export type CompanionSegment =
  | { kind: "text"; text: string }
  | { kind: "cite"; key: string; verified: boolean; quote: string | null };

export const COMPANION_QUICK: readonly CompanionQuick[] = [
  {
    id: "summary",
    label: "这篇讲了什么",
    ask: "用三句话概括这篇原文讲了什么，并给出最关键的原文段落引用。",
  },
  {
    id: "points",
    label: "列出要点",
    ask: "把这篇原文的要点分条列出来，每条后面标出对应的原文段落引用。",
  },
  {
    id: "terms",
    label: "解释术语",
    ask: "这篇原文里出现的术语和背景知识分别是什么意思？请结合原文解释。",
  },
  {
    id: "critique",
    label: "质疑论证",
    ask: "这篇原文的论证有哪些薄弱环节或没说清的地方？请引用原文具体段落再质疑。",
  },
  {
    id: "apply",
    label: "可以怎么用",
    ask: "这篇原文的观点可以怎么用到我的笔记或工作里？请对照原文段落给建议。",
  },
];

export const COMPANION_SYSTEM_PROMPT = [
  "你是 KN 的原文伴读助手。用户正在阅读一篇原文，下面会用 <原文段落> 给出带 [S1]、[S2] 编号的段落。",
  "回答规则：",
  "1. 只依据给出的原文段落回答；文中没有提到的内容，直接说原文没有提到，不要编造。",
  "2. 凡是引用原文或依据某一段作答，在相关句子末尾用 [S1] 这样的方括号标注对应的段落编号；可以同时标多个，例如 [S1][S3]。",
  "3. 只能使用原文段落里真实存在的编号，不要编造不存在的 [S9]。",
  "4. 用中文回答，简洁、分点，直接回应问题。",
].join("\n");

function citeKey(index: number): string {
  return `S${index + 1}`;
}

/** 去 Markdown 标记后的纯文本预览：标题、列表、链接、图片、强调、代码围栏、引用。 */
export function companionPlainText(markdown: string): string {
  return markdown
    .replace(/^\s*```[\s\S]*?^\s*```/gm, " ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|-|\*|\+|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|~~|[*_])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 把正文按空行与块级结构切成段；超长段再按字符上限切块。最多取 `COMPANION_MAX_SOURCES` 段。 */
export function companionSources(markdown: string, limit = COMPANION_MAX_SOURCES): CompanionSource[] {
  const text = markdown.replace(/\r\n/g, "\n");
  // 每个块级元素各自成段：标题、引用、列表项、代码块、普通段落。
  const rawBlocks: string[] = [];
  let fence: string | null = null;
  let buffer: string[] = [];
  const flush = () => {
    const joined = buffer.join("\n").trim();
    if (joined) rawBlocks.push(joined);
    buffer = [];
  };
  for (const line of text.split("\n")) {
    if (fence) {
      buffer.push(line);
      if (line.trim().startsWith(fence)) {
        fence = null;
        flush();
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      flush();
      fence = trimmed.slice(0, 3);
      buffer.push(line);
      continue;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    const blockStart = /^(#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|\|)/.test(trimmed);
    if (blockStart && buffer.length > 0 && !/^(#{1,6}\s)/.test(buffer[buffer.length - 1].trim())) {
      flush();
    }
    buffer.push(line);
    if (/^(#{1,6}\s)/.test(trimmed)) flush();
  }
  flush();

  const out: CompanionSource[] = [];
  for (const block of rawBlocks) {
    const plain = companionPlainText(block);
    if (!plain) continue;
    for (let start = 0; start < plain.length && out.length < limit; start += COMPANION_CHUNK_CHARS) {
      const piece = plain.slice(start, start + COMPANION_CHUNK_CHARS).trim();
      if (!piece) continue;
      out.push({ key: citeKey(out.length), index: out.length, quote: piece });
    }
  }
  return out;
}

/** 把原文段落拼成送给模型的上下文，受总字符预算限制（后段超预算就不发了，保持编号连续）。 */
export function companionContext(sources: readonly CompanionSource[]): string {
  if (!sources.length) return "";
  const lines: string[] = ["<原文段落>"];
  let used = 0;
  let count = 0;
  for (const source of sources) {
    const line = `[${source.key}] ${source.quote}`;
    if (used + line.length > COMPANION_CONTEXT_CHARS && count > 0) break;
    lines.push(line);
    used += line.length;
    count += 1;
  }
  lines.push("</原文段落>");
  return lines.join("\n");
}

/** 把回答里的 `[S#]` 核对成可渲染的片段；不在给定原文段落里的引用仍保留，但标 `verified: false`。 */
export function splitCompanionCites(
  text: string,
  sources: readonly CompanionSource[],
): CompanionSegment[] {
  const byKey = new Map<string, CompanionSource>();
  for (const source of sources) byKey.set(source.key, source);
  const segments: CompanionSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(COMPANION_CITE_RE)) {
    const at = match.index ?? 0;
    if (at > last) segments.push({ kind: "text", text: text.slice(last, at) });
    const key = match[1];
    const source = byKey.get(key);
    segments.push({
      kind: "cite",
      key,
      verified: Boolean(source),
      quote: source ? source.quote : null,
    });
    last = at + match[0].length;
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}

/** 回答里出现过的引用去重汇总：模型说用了哪些原文段落、哪些编号其实不存在。 */
export function companionCites(text: string, sources: readonly CompanionSource[]): CompanionCite[] {
  const byKey = new Map<string, CompanionSource>();
  for (const source of sources) byKey.set(source.key, source);
  const seen = new Set<string>();
  const out: CompanionCite[] = [];
  for (const match of text.matchAll(COMPANION_CITE_RE)) {
    const key = match[1];
    if (seen.has(key)) continue;
    seen.add(key);
    const source = byKey.get(key);
    out.push({ key, verified: Boolean(source), quote: source ? source.quote : null });
  }
  return out;
}

/** 回答里没核实的编号（模型编出来的 `[S#]`）。 */
export function unverifiedCompanionCites(
  text: string,
  sources: readonly CompanionSource[],
): string[] {
  return companionCites(text, sources)
    .filter((cite) => !cite.verified)
    .map((cite) => cite.key);
}

export interface CompanionAskInput {
  title: string;
  url: string;
  sources: readonly CompanionSource[];
  question: string;
  /** 之前的问答（不带 system、不带原文段落）。 */
  history?: readonly { role: "user" | "assistant"; content: string }[];
}

/** 组装一轮伴读提问的模型消息：system + 第一条带原文段落的 user + 之前轮次 + 本次提问。 */
export function companionMessages(input: CompanionAskInput): AiMessages[] {
  const question = input.question.trim().slice(0, COMPANION_QUESTION_CHARS);
  const messages: AiMessages[] = [{ role: "system", content: COMPANION_SYSTEM_PROMPT }];
  const context = companionContext(input.sources);
  const article = `原文标题：${input.title.trim() || "（无标题）"}\n${input.url.trim() ? `原文链接：${input.url.trim()}\n` : ""}${context}`;
  if (input.history && input.history.length > 0) {
    messages.push({ role: "user", content: `${article}\n\n请先通读上述原文段落，接下来我会提问。` });
    messages.push({ role: "assistant", content: "好的，我已经读完原文段落，请提问。" });
    for (const turn of input.history) {
      if (!turn.content.trim()) continue;
      messages.push({ role: turn.role, content: turn.content });
    }
    messages.push({ role: "user", content: question });
  } else {
    messages.push({ role: "user", content: `${article}\n\n<问题>\n${question}\n</问题>` });
  }
  return messages;
}

/** 多轮历史的轮数上限：和 AI 面板一致，最多带最近 10 轮。 */
export function companionHistory(messages: readonly CompanionMessage[], maxTurns = 10): AiHistory {
  const turns: AiHistory = [];
  for (const message of messages) {
    if (message.streaming || message.error) continue;
    const content = message.content.trim();
    if (!content) continue;
    turns.push({ role: message.role === "ask" ? "user" : "assistant", content });
  }
  return turns.slice(-maxTurns * 2);
}

export const COMPANION_DIR = "伴读";

/** 伴读笔记的文件名（不含 `.md`）：`伴读 · <原文标题>`；和已有文件重名时加 ` 2`、` 3`。 */
export function companionNoteTitle(articleTitle: string): string {
  const clean = articleTitle
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `伴读 · ${clean || "原文"}`;
}

export async function companionNotePath(
  vault: string,
  articleTitle: string,
  exists: (path: string) => Promise<boolean>,
): Promise<string> {
  const base = companionNoteTitle(articleTitle);
  const dir = join(vault, COMPANION_DIR);
  let candidate = join(dir, `${base}.md`);
  let n = 2;
  while (await exists(candidate)) {
    candidate = join(dir, `${base} ${n}.md`);
    n += 1;
  }
  return candidate;
}

/** 存下来的伴读笔记：提问、回答（引用保留 `[S#]`）、原文引用清单（含未核实）。 */
export function companionNoteMarkdown(input: {
  title: string;
  url: string;
  siteName?: string | null;
  dateKey: string;
  question: string;
  answer: string;
  sources: readonly CompanionSource[];
}): string {
  const cites = companionCites(input.answer, input.sources);
  const safeTitle = input.title.replace(/\r?\n/g, " ").trim() || "（无标题）";
  const lines: string[] = [];
  lines.push("---");
  lines.push(`title: ${companionNoteTitle(input.title)}`);
  lines.push(`date: ${input.dateKey}`);
  lines.push("tags: [伴读]");
  if (input.url.trim()) lines.push(`source: ${input.url.trim()}`);
  lines.push("---");
  lines.push("");
  lines.push(`# 伴读 · ${safeTitle}`);
  lines.push("");
  if (input.url.trim()) lines.push(`> 原文：${input.url.trim()}${input.siteName ? `（${input.siteName}）` : ""}`);
  lines.push("");
  lines.push("## 提问");
  lines.push("");
  lines.push(input.question.trim());
  lines.push("");
  lines.push("## 回答");
  lines.push("");
  lines.push(input.answer.trim());
  lines.push("");
  if (cites.length > 0) {
    lines.push("## 原文引用");
    lines.push("");
    for (const cite of cites) {
      const mark = cite.verified ? cite.key : `${cite.key}（未核实）`;
      lines.push(`- ${mark}：${cite.verified && cite.quote ? cite.quote : "原文段落里找不到这个编号"}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * AI 整理笔记：提示词、结果解析、frontmatter 读写。
 *
 * 这里全是纯函数：界面只负责展示，控制器只负责调用和落盘，
 * 解析和合并的规则都收在这一处，方便单独验证。
 */
import type { AiMessages } from "./ai";

/** 模型返回的整理结果。 */
export interface OrganizeResult {
  summary: string;
  todos: string[];
  tags: string[];
}

/** 用户在卡片上勾选后要写回的内容；summary 为 null 表示不写摘要。 */
export interface OrganizePick {
  summary: string | null;
  todos: string[];
  tags: string[];
}

/** 整理那一刻笔记里已有的 frontmatter 内容：写回时合并，也用来提示「会覆盖」。 */
export interface OrganizeExisting {
  summary: string | null;
  todos: string[];
  tags: string[];
}

/** 送给模型的正文上限；更长的笔记在 Rust 侧还会按 contextTokens 再截。 */
export const ORGANIZE_CHARS = 60000;
export const ORGANIZE_MAX_TODOS = 8;
export const ORGANIZE_MAX_TAGS = 6;
const TODO_CHARS = 120;
const TAG_CHARS = 24;

const SYSTEM_PROMPT =
  "你是笔记整理助手。用户给你一篇 Markdown 笔记，你要从中提炼出摘要、待办和标签，" +
  "只输出一个 JSON 对象，不要任何解释、前后缀或代码块围栏。" +
  '格式：{"summary":"…","todos":["…"],"tags":["…"]}。\n' +
  "summary：一两句话概括这篇笔记讲了什么，不超过 80 个字。\n" +
  "todos：笔记里明确要去做的事，每条一句话，最多 8 条；没有就填空数组。\n" +
  "tags：2 到 6 个主题标签，不带 # 号，尽量短；用户给了已有标签时优先从中选。\n" +
  "只依据笔记里写的内容，不要编造。";

/** 整理请求的消息：system 定格式，user 给标题、已有标签和正文。 */
export function buildOrganizeMessages(
  article: string,
  title: string,
  knownTags: readonly string[],
): AiMessages[] {
  const parts = [`<笔记标题>${title || "未命名"}</笔记标题>`];
  if (knownTags.length) parts.push(`<已有标签>${knownTags.join("、")}</已有标签>`);
  parts.push(`<笔记正文>\n${article.slice(0, ORGANIZE_CHARS)}\n</笔记正文>`);
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: parts.join("\n") },
  ];
}

/* ── 解析模型回复 ───────────────────────────────────────── */

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 模型有时把数组写成一行字符串，这里收成数组；待办只按换行拆，标签按逗号拆。 */
function asList(value: unknown, separators: RegExp): string[] {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean);
  const text = asText(value);
  return text ? text.split(separators).map((item) => item.trim()).filter(Boolean) : [];
}

function cleanTodo(raw: string): string {
  const text = raw
    .replace(/^\s*(?:[-*+][ \t]+|\[[ xX]?\][ \t]*)+/, "")
    .replace(/^\s*\d+[.)、][ \t]*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^[-*+]$/.test(text)) return "";
  return text.length > TODO_CHARS ? `${text.slice(0, TODO_CHARS)}…` : text;
}

function cleanTag(raw: string): string {
  const text = raw
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .replace(/[\[\]{}"',，]/g, "")
    .trim();
  return text.length > TAG_CHARS ? text.slice(0, TAG_CHARS) : text;
}

function dedupe(values: readonly string[], limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

/** 解析模型回复；回复不是可用的整理结果时返回 null。 */
export function parseOrganizeResult(raw: string): OrganizeResult | null {
  const text = raw.replace(/^```[^\n]*\n?/, "").replace(/\n?```\s*$/, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const summary = asText(record.summary ?? record["摘要"]).replace(/\s+/g, " ");
  const todos = dedupe(
    asList(record.todos ?? record.todo ?? record["待办"], /[\n;；]/).map(cleanTodo),
    ORGANIZE_MAX_TODOS,
  );
  const tags = dedupe(
    asList(record.tags ?? record.tag ?? record["标签"], /[,，、\n]/).map(cleanTag),
    ORGANIZE_MAX_TAGS,
  );
  if (!summary && !todos.length && !tags.length) return null;
  return { summary, todos, tags };
}

/* ── frontmatter ───────────────────────────────────────── */

const isDelimiter = (line: string): boolean =>
  !/^[ \t]/.test(line) && line.replace(/[ \t]+$/, "") === "---";

/** 把文档拆成 frontmatter 的 YAML 原文（不含两行 `---`）和正文；没有 frontmatter 时 yaml 为 null。 */
export function splitFrontmatter(markdown: string): { yaml: string | null; body: string } {
  const text = markdown.replace(/\r\n/g, "\n");
  const firstEnd = text.indexOf("\n");
  if (firstEnd < 0 || !isDelimiter(text.slice(0, firstEnd))) return { yaml: null, body: text };
  let pos = firstEnd + 1;
  for (;;) {
    const end = text.indexOf("\n", pos);
    const line = end < 0 ? text.slice(pos) : text.slice(pos, end);
    if (isDelimiter(line)) {
      const yaml = text.slice(firstEnd + 1, pos).replace(/\n$/, "");
      return { yaml, body: end < 0 ? "" : text.slice(end + 1) };
    }
    if (end < 0) return { yaml: null, body: text };
    pos = end + 1;
  }
}

/** 顶层 `key: value` 行返回键名（已 trim），其余返回 null。 */
function topLevelKey(line: string): string | null {
  if (/^[ \t]/.test(line)) return null;
  const at = line.indexOf(":");
  return at < 0 ? null : line.slice(0, at).trim();
}

function unquote(raw: string, stripHash: boolean): string {
  let text = raw.trim();
  if (text.length >= 2 && (text.startsWith('"') || text.startsWith("'")) && text.endsWith(text[0])) {
    text = text.slice(1, -1).trim();
  }
  return stripHash ? text.replace(/^#+/, "") : text;
}

const LIST_ITEM = /^\s*-(?:[ \t]+(.*))?$/;

/**
 * 读顶层键的值，规则和索引侧解析标签时一致：
 * `key: a, b`、`key: [a, b]`、或 `key:` 下面跟若干 `- item`。
 */
function readYamlList(yaml: string, keys: readonly string[], stripHash: boolean): string[] {
  const lines = yaml.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const key = topLevelKey(lines[i]);
    if (key === null || !keys.some((name) => name.toLowerCase() === key.toLowerCase())) continue;
    const value = lines[i].slice(lines[i].indexOf(":") + 1).trim();
    if (!value) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = LIST_ITEM.exec(lines[j]);
        if (!item) break;
        out.push(unquote(item[1] ?? "", stripHash));
        i = j;
      }
    } else if (value.startsWith("[") && value.endsWith("]")) {
      for (const part of value.slice(1, -1).split(",")) out.push(unquote(part, stripHash));
    } else {
      for (const part of value.split(",")) out.push(unquote(part, stripHash));
    }
  }
  return dedupe(
    out.map((item) => item.trim()).filter(Boolean),
    200,
  );
}

function readYamlScalar(yaml: string, key: string): string | null {
  for (const line of yaml.split("\n")) {
    const name = topLevelKey(line);
    if (name === null || name.toLowerCase() !== key) continue;
    const value = line.slice(line.indexOf(":") + 1).trim();
    if (!value) return null;
    return unquote(value, false) || null;
  }
  return null;
}

/** 读出笔记里已有的摘要、待办和标签。 */
export function readOrganizeExisting(yaml: string | null): OrganizeExisting {
  if (!yaml) return { summary: null, todos: [], tags: [] };
  return {
    summary: readYamlScalar(yaml, "summary"),
    todos: readYamlList(yaml, ["todo", "todos"], false),
    tags: readYamlList(yaml, ["tags", "tag"], true),
  };
}

/** 合并：标签和待办取并集（已有在前），摘要用新写的，没有新写的就保留已有的。 */
export function mergeOrganize(existing: OrganizeExisting, write: OrganizePick): OrganizePick {
  return {
    summary: write.summary ?? existing.summary,
    todos: dedupe([...existing.todos, ...write.todos], 200),
    tags: dedupe([...existing.tags, ...write.tags], 200),
  };
}

const MANAGED_KEYS = new Set(["summary", "todo", "todos", "tags", "tag"]);

/**
 * 把要写的内容并进 YAML：受管的键（summary / todo / todos / tags / tag）连同它们的
 * `- item` 续行整段换掉，其余的行原样保留，返回不含两行 `---` 的 YAML 原文。
 *
 * keepSummary 为 true 时笔记里原有的摘要那一行原样留着（整理之后用户自己改过摘要，
 * 这次不该覆盖）。
 */
export function updateFrontmatterYaml(yaml: string | null, write: OrganizePick, keepSummary = false): string {
  const lines = (yaml ?? "").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const key = topLevelKey(lines[i]);
    if (keepSummary && key?.toLowerCase() === "summary") {
      kept.push(lines[i]);
      continue;
    }
    if (key === null || !MANAGED_KEYS.has(key.toLowerCase())) {
      kept.push(lines[i]);
      continue;
    }
    if (!lines[i].slice(lines[i].indexOf(":") + 1).trim()) {
      while (i + 1 < lines.length && LIST_ITEM.test(lines[i + 1])) i += 1;
    }
  }
  while (kept.length && !kept[0].trim()) kept.shift();
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  if (write.summary && !keepSummary) kept.push(`summary: ${JSON.stringify(write.summary)}`);
  if (write.todos.length) kept.push(`todo: [${write.todos.map((item) => JSON.stringify(item)).join(", ")}]`);
  if (write.tags.length) kept.push(`tags: [${write.tags.map((item) => JSON.stringify(item)).join(", ")}]`);
  return kept.join("\n");
}

/** 两个列表的差集（按小写比较），用来数「这次新写进去了几条」。 */
export function addedItems(existing: readonly string[], picked: readonly string[]): string[] {
  const had = new Set(existing.map((item) => item.toLowerCase()));
  return picked.filter((item) => !had.has(item.toLowerCase()));
}

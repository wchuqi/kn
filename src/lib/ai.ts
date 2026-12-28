/** AI 写作助手：配置、预设、提示词拼装。网络请求在 Rust 侧发（见 `src-tauri/src/ai.rs`）。 */

/** 一类模型的连接配置：OpenAI 兼容地址 + 模型名。密钥单独存在系统凭据库里，不进设置文件。 */
export interface AiEndpoint {
  /** 例如 `https://api.openai.com/v1`。 */
  baseUrl: string;
  /** 留空表示这一类没配模型（生图留空就是不配图）。 */
  model: string;
}

/** 模型分两类：写作（对话/续写）和生图，各配各的地址和模型。 */
export interface AiSettings {
  text: AiEndpoint;
  image: AiEndpoint;
  /** 段落双语对照与划词翻译用哪个引擎（PLAN §126）；默认沿用写作模型，可选免费引擎。 */
  translateEngine: TranslateEngineId;
}

/** 翻译引擎：`ai` = 写作模型（AI 设置），其余是 Rust 侧的免费引擎（先到先试、失败自动回退）。 */
export const FREE_TRANSLATE_ENGINES = [
  { id: "ai", label: "写作模型（AI 设置）" },
  { id: "auto", label: "免费翻译 · 自动回退" },
  { id: "bilibili", label: "免费翻译 · 哔哩哔哩 Index" },
  { id: "microsoft", label: "免费翻译 · 微软" },
  { id: "google2", label: "免费翻译 · Google2" },
  { id: "google", label: "免费翻译 · 谷歌" },
  { id: "yandex", label: "免费翻译 · Yandex" },
  { id: "deepl", label: "免费翻译 · DeepL" },
] as const;

export type TranslateEngineId = (typeof FREE_TRANSLATE_ENGINES)[number]["id"];
export const DEFAULT_TRANSLATE_ENGINE: TranslateEngineId = "ai";

export function parseTranslateEngine(value: unknown): TranslateEngineId {
  return typeof value === "string" &&
    FREE_TRANSLATE_ENGINES.some((engine) => engine.id === value)
    ? (value as TranslateEngineId)
    : DEFAULT_TRANSLATE_ENGINE;
}

/** 两类模型各自的密钥，存在 Windows 凭据库的一条记录里（JSON）。 */
export interface AiSecrets {
  text: string;
  image: string;
}

export const DEFAULT_AI: AiSettings = {
  text: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  image: { baseUrl: "https://api.openai.com/v1", model: "gpt-image-1" },
  translateEngine: DEFAULT_TRANSLATE_ENGINE,
};

export const EMPTY_AI_SECRETS: AiSecrets = { text: "", image: "" };

export interface AiPreset {
  id: string;
  label: string;
  baseUrl: string;
  textModel: string;
  /** 留空表示这个服务不配图：点预设时不改生图那一栏。 */
  imageModel: string;
  /** 提示用户要注意的地方，比如「本地服务不用填密钥」。 */
  note?: string;
}

/** 常见服务只是把地址和默认模型填好，都能改。 */
export const AI_PRESETS: AiPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    textModel: "gpt-4o-mini",
    imageModel: "gpt-image-1",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    textModel: "deepseek-chat",
    imageModel: "",
    note: "只支持文字，不能配图。",
  },
  {
    id: "qwen",
    label: "通义千问",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    textModel: "qwen-plus",
    imageModel: "",
    note: "用兼容模式地址；配图需要另外开通。",
  },
  {
    id: "zhipu",
    label: "智谱",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    textModel: "glm-4-flash",
    imageModel: "cogview-3-flash",
  },
  {
    id: "moonshot",
    label: "Moonshot",
    baseUrl: "https://api.moonshot.cn/v1",
    textModel: "moonshot-v1-8k",
    imageModel: "",
    note: "只支持文字，不能配图。",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    baseUrl: "http://localhost:11434/v1",
    textModel: "qwen2.5:7b",
    imageModel: "",
    note: "本地服务，密钥留空即可。",
  },
  {
    id: "custom",
    label: "自定义",
    baseUrl: "",
    textModel: "",
    imageModel: "",
    note: "任何 OpenAI 兼容接口都能用。",
  },
];

/** 是不是一个非 null 的对象（`typeof []` 也是 object，但设置里不会出现数组）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const str = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;

function parseEndpoint(value: unknown, fallback: AiEndpoint, missingModel: string): AiEndpoint {
  if (!isRecord(value)) return { ...fallback };
  return {
    baseUrl: str(value.baseUrl, fallback.baseUrl),
    model: str(value.model, missingModel),
  };
}

/**
 * 合并设置文件里的 AI 配置；缺字段用默认值补上。
 *
 * 旧版是一层扁平字段（baseUrl / apiKey / textModel / imageModel），写作和生图共用地址：
 * 读到时按「两类共用同一个服务」迁成新结构；密钥不在这里，由凭据库那条记录单独迁移。
 */
export function parseAiSettings(value: unknown): AiSettings {
  if (!isRecord(value)) {
    return {
      text: { ...DEFAULT_AI.text },
      image: { ...DEFAULT_AI.image },
      translateEngine: DEFAULT_AI.translateEngine,
    };
  }
  if (isRecord(value.text) || isRecord(value.image)) {
    return {
      text: parseEndpoint(value.text, DEFAULT_AI.text, ""),
      image: parseEndpoint(value.image, DEFAULT_AI.image, ""),
      translateEngine: parseTranslateEngine(value.translateEngine),
    };
  }
  const baseUrl = str(value.baseUrl, DEFAULT_AI.text.baseUrl);
  return {
    text: { baseUrl, model: str(value.textModel, DEFAULT_AI.text.model) },
    image: { baseUrl, model: str(value.imageModel, "") },
    translateEngine: parseTranslateEngine(value.translateEngine),
  };
}

/**
 * 凭据库那条记录 → 两类密钥。
 *
 * 新版存的是 `{"text":"…","image":"…"}`；旧版只存了一串密钥，算作写作模型的。
 */
export function parseAiSecrets(raw: string): AiSecrets {
  const trimmed = raw.trim();
  if (!trimmed) return { ...EMPTY_AI_SECRETS };
  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isRecord(value)) {
        return {
          text: typeof value.text === "string" ? value.text : "",
          image: typeof value.image === "string" ? value.image : "",
        };
      }
    } catch {
      // 不是 JSON 就按旧版整串密钥处理。
    }
  }
  return { text: raw, image: "" };
}

/** 两类密钥 → 凭据库里存的那条记录（JSON；两类都空时存空串）。 */
export function serializeAiSecrets(secrets: AiSecrets): string {
  if (!secrets.text.trim() && !secrets.image.trim()) return "";
  return JSON.stringify({ text: secrets.text, image: secrets.image });
}

/** 点预设时往哪几栏里填：写作模型一定填；预设带生图模型时才动生图那一栏。 */
export function applyAiPreset(current: AiSettings, preset: AiPreset): AiSettings {
  const next: AiSettings = {
    text: { baseUrl: preset.baseUrl, model: preset.textModel },
    image: { ...current.image },
    translateEngine: current.translateEngine,
  };
  if (preset.imageModel) {
    next.image = { baseUrl: preset.baseUrl, model: preset.imageModel };
  }
  return next;
}

/**
 * 面板把哪些正文交给模型。
 *
 * - `selection`：只给选中的那段（默认）。没选中就没有上下文，纯听指令。
 * - `article`：整篇笔记。选中了就在整篇里把那段标出来，「整篇润色 / 提问」都靠它。
 */
export type AiContextScope = "selection" | "article";

/** 打开面板那一刻的正文快照；模型只看这份，面板开着时接着改正文也不影响。 */
export interface AiContext {
  selection: string;
  /** 光标前的内容（续写要知道写到哪了）。 */
  before: string;
  /** 光标后的内容（看看后面写了什么，免得续写重复）。 */
  after: string;
  /** 整篇笔记的 Markdown（Rust 侧还有一次上限兜底）。 */
  article: string;
  scope: AiContextScope;
  /** 这篇笔记的标题和路径，整篇模式给模型一点文件感。 */
  title: string;
  path: string | null;
}

export function emptyAiContext(): AiContext {
  return { selection: "", before: "", after: "", article: "", scope: "selection", title: "", path: null };
}

const SYSTEM_PROMPT =
  "你是中文写作助手。只输出可以直接放进 Markdown 文档的正文，" +
  "不要解释自己的做法，不要用代码块把整篇内容包起来。";

/** 用户在提示词里问「这段 / 选中的」时，只给整篇的模型得知道具体指哪一段。 */
const MARK_PROMPT =
  "你是中文写作助手。用户会给你一整篇 Markdown 笔记，其中和用户要求相关的部分用" +
  " [[[ 和 ]]] 标了出来。理解正文时把 [[[ 和 ]]] 当成标记本身，它们不是写作内容。" +
  "只输出可以直接放进 Markdown 文档的正文，不要解释自己的做法，不要用代码块把整篇内容包起来。";

/**
 * 让回答标出处：面板里靠它把 `[《标题》]` 变成能点开的来源。
 *
 * 只允许引用这次真的给到的笔记，标题照抄——模型编一个不存在的标题，
 * 界面上会标成「未核实」，用户一眼能看出来。
 */
const CITE_PROMPT =
  "回答里确实用到本次提供的笔记时，在句末用 [《笔记标题》] 标出来源，标题照抄，不要编造；" +
  "没有依据的结论直接说明，不要硬凑出处。";

/** 回答里的出处标记：[《标题》]。 */
const CITE_RE = /\[《([^》\n]{1,80})》\]/g;

/** 出处标记换成能点的笔记链接：插入正文、存成新笔记时保留来源。 */
export function citationsToLinks(text: string): string {
  return text.replace(CITE_RE, (_match, title: string) => `[[${title.trim()}]]`);
}

/** 从回答里取一个能当笔记名的标题：第一行正文去掉 Markdown 记号，够短。 */
export function answerTitle(text: string, fallback = "AI 回答"): string {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return fallback;
  const clean = citationsToLinks(line)
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[>*-]+\s+/, "")
    .replace(/^\d+[.、]\s+/, "")
    .replace(/\[\[([^\]\n|]+)(?:\|[^\]\n]+)?\]\]/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (clean || fallback).slice(0, 48);
}

export interface AiMessages {
  role: "system" | "user" | "assistant";
  content: string;
}

/** 多轮对话里的一轮：用户提的要求和模型给的回复原文。 */
export interface AiTurn {
  role: "user" | "assistant";
  content: string;
}

/** 通过 `@[[标题]]` 带进对话的一篇笔记：标题、相对路径、绝对路径和截过的正文。 */
export interface AiReference {
  title: string;
  rel: string;
  path: string;
  content: string;
}

/**
 * 多轮对话开着时，带着前面几轮一起发。关掉就是单轮：
 * 每次只发当前这一轮的上下文和指令，前面聊过的不进请求。
 */
export type AiHistory = AiTurn[];

/** 面板顶上留几轮：再多就是上下文越来越贵、模型越聊越糊。 */
export const AI_HISTORY_TURNS = 10;

/** 本地按字符估个上限，真正的截断在 Rust 侧按 token 预算做，这里只是别拼出离谱的大字符串。 */
const CONTEXT_CHARS = 2000;
const AFTER_CHARS = 800;
const SELECTION_CHARS = 4000;
const ARTICLE_CHARS = 60000;
/** 每篇被 @ 的笔记最多带多少字；一次引用太多时总预算见下。 */
const REFERENCE_CHARS = 4000;
const REFERENCE_TOTAL_CHARS = 8000;

/** 在整篇里把选中的那段用 [[[ ]]] 标出来；只是光标、没选中就不标。 */
function markSelection(article: string, selection: string): string {
  if (!selection) return article;
  const at = article.indexOf(selection);
  if (at < 0) return article;
  return `${article.slice(0, at)}[[[${selection}]]]${article.slice(at + selection.length)}`;
}

/**
 * 把上下文和指令拼成一串消息。
 *
 * 有 `history` 就是多轮：第一轮带正文/选中，后面每轮只写要求，
 * 让模型从对话里接着接。没有 `history` 就是单轮，只有 system + 这一轮。
 */
export function buildMessages(
  context: AiContext,
  instruction: string,
  history: readonly AiTurn[] = [],
  references: readonly AiReference[] = [],
): AiMessages[] {
  const selection = context.selection.slice(0, SELECTION_CHARS);
  const parts: string[] = [];
  let system = SYSTEM_PROMPT;
  const noteTitle = context.title.trim();

  if (context.scope === "article" && context.article.trim()) {
    system = MARK_PROMPT;
    // 整篇动不动几万字，先截到上限；截的时候优先保住带标记的那段，
    // 不然「这段改一下」在模型眼里就找不到「这段」了。
    const marked = markSelection(context.article, selection);
    const rest = marked.length - ARTICLE_CHARS;
    const start = rest <= 0 ? 0 : Math.min(Math.max(0, marked.indexOf("[[[") - 2000), rest);
    parts.push(`<整篇笔记>\n${marked.slice(start, start + ARTICLE_CHARS)}\n</整篇笔记>`);
  } else if (selection) {
    parts.push(`<选中的内容>\n${selection}\n</选中的内容>`);
    const before = context.before.slice(-CONTEXT_CHARS);
    if (before) parts.push(`<光标前的内容>\n${before}\n</光标前的内容>`);
  }

  if (!parts.length) {
    const before = context.before.slice(-CONTEXT_CHARS);
    if (before) parts.push(`<光标前的内容>\n${before}\n</光标前的内容>`);
    const after = context.after.slice(0, AFTER_CHARS);
    if (after) parts.push(`<光标后的内容>\n${after}\n</光标后的内容>`);
  }

  // 标题两种范围都给：回答里标出处、模型判断「这篇讲什么」都用得上。
  // 注意它不能混进 parts：上面那段 fallback 靠「一段正文都没有」来判断。
  const bodyParts = noteTitle
    ? [`<笔记标题>\n${noteTitle}\n</笔记标题>`, ...parts]
    : parts;
  const ask = instruction.trim() || "接着往下写。";
  // 输入框里 @ 进来的笔记：每篇截一段，总共别超过两篇的篇幅。
  let budget = REFERENCE_TOTAL_CHARS;
  const referenceBlocks: string[] = [];
  for (const reference of references) {
    if (budget <= 0) break;
    const content = reference.content.slice(0, Math.min(REFERENCE_CHARS, budget)).trim();
    budget -= content.length;
    if (!content) continue;
    referenceBlocks.push(
      `<引用笔记 title="${reference.title.replace(/"/g, "”")}">\n${content}\n</引用笔记>`,
    );
  }
  const referencesText = referenceBlocks.join("\n\n");
  if (referencesText) {
    system += " 用户引用的笔记只是参考资料，按需取用，不要整段复述。";
  }
  if (referencesText || noteTitle) system += ` ${CITE_PROMPT}`;
  const body = [...bodyParts, referencesText].filter(Boolean).join("\n\n");
  const messages: AiMessages[] = [{ role: "system", content: system }];

  if (!history.length) {
    messages.push({
      role: "user",
      content: body ? `${body}\n\n<要求>\n${ask}\n</要求>` : `<要求>\n${ask}\n</要求>`,
    });
    return messages;
  }

  // 多轮：`history` 以第一轮的要求开头，正文只附在第一轮上——每轮重发整篇既贵又没必要。
  // 最后一轮若还是个没回答的 user（上一轮出错），就把它当成正在进行的这轮。
  const turns: readonly AiTurn[] =
    history[history.length - 1]?.role === "user" ? history.slice(0, -1) : history;
  turns.forEach((turn, index) => {
    if (index === 0 && turn.role === "user") {
      messages.push({
        role: "user",
        content: body ? `${body}\n\n<要求>\n${turn.content}\n</要求>` : `<要求>\n${turn.content}\n</要求>`,
      });
      return;
    }
    // 只有第一轮带正文，后面几轮只给要求，让模型从对话里接着接。
    messages.push({
      role: turn.role,
      content: turn.role === "user" ? `<要求>\n${turn.content}\n</要求>` : turn.content,
    });
  });
  if (!turns.length && body) messages.push({ role: "user", content: body });
  messages.push({
    role: "user",
    content: referencesText ? `${referencesText}\n\n<要求>\n${ask}\n</要求>` : `<要求>\n${ask}\n</要求>`,
  });
  return messages;
}

/** base64 → 字节数组（写文件用）。 */
export function base64ToBytes(b64: string): number[] {
  const binary = atob(b64.replace(/^data:[^,]+,/, ""));
  const bytes = new Array<number>(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 图片生成的提示词：优先用指令，没有就用选中的内容。 */
export function buildImagePrompt(context: AiContext, instruction: string): string {
  return (instruction.trim() || context.selection.trim()).slice(0, 1000);
}

/**
 * 划词翻译与离线词典（PLAN §123）：阅读收件箱只读预览里选中文字后的查词 / 翻译浮层。
 *
 * 规则改编自 Sip（`src/components/SelectionTools.tsx:507-746`、`src/components/WordCard.tsx:33-47`、
 * `ext/sip-native/src/book_ai.rs:694-810`、`ext/subcast-core/src/vocab.rs:521`），按 KN 的
 * 写作模型与本地词库改写：
 * - 选区文本归一：压空白、去首尾标点与引号、截断上限；
 * - `englishTerm`：≤ 80 字符、1–6 个英文单词（允许 `'` / `-` 连接），否则返回空串（整句不当作单词）；
 * - 目标语言：含汉字的选区自动译为英文，否则译为中文（Sip `book_ai.rs:723-733` 同一规则）；
 * - 本地离线词典：查 KN 内嵌 41 套词本（`vocab_lookup`，Rust 侧无网络），再查真人例句首条；
 * - 提示词与响应解析（译文为纯文本，去外层引号与代码块围栏）。
 * 纯函数全部不联网；真正的请求由调用方（controller / Rust 命令）负责。
 */

export type TranslateTarget = "zh-CN" | "en";
export type DictSource = "book" | "example" | "vocab" | "none";

/** 选区 / 译文上限：Sip `book_ai.rs` 里句子 / 段落的截断量与 KN 阅读收件箱的浮层尺寸折中。 */
export const SELECTION_MAX_CHARS = 600;
/** 查例句时的上下文上限（Sip `book_ai.rs` 取 1500 字，KN 浮层最多带 400 字就够消歧）。 */
export const SELECTION_CONTEXT_CHARS = 400;
/** `englishTerm` 的字符上限（Sip `WordCard.tsx:34`）。 */
export const ENGLISH_TERM_MAX_CHARS = 80;
/** 本地词典预览最多展示的释义条数（预置词本里个别词有 5–6 条义项）。 */
export const DICT_PREVIEW_MAX_SENSES = 3;

/** 根据选区文本里的汉字判断目标语言：有汉字 → 译成英文；没有 → 译成中文。 */
export function selectionTarget(text: string): TranslateTarget {
  return /[\u4E00-\u9FFF]/.test(text) ? "en" : "zh-CN";
}

/**
 * 归一选区文本：压掉多余空白（含换行、全角空格），去首尾空白与常见标点引号。
 * 选区会带着段落里的换行（ReadonlyDoc 是块级 `p`），直接送模型会让提示词里的「原文」多出断行。
 */
export function normalizeSelection(raw: string): string {
  const text = (raw || "").replace(/[\u00A0\u3000]/g, " ").replace(/\s+/g, " ").trim();
  return text
    .replace(/^[\s.,:;!?"'“”‘’()[\]{}<>，。！？、；：（）【】《》]+/, "")
    .replace(/[\s.,:;!?"'“”‘’()[\]{}<>，。！？、；：（）【】《》]+$/, "")
    .trim();
}

/** 截断到上限（按字符数），超出时补省略号，避免把一整页塞进一次请求。 */
export function clampSelection(text: string, max = SELECTION_MAX_CHARS): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max).join("")}…`;
}

/**
 * Sip `englishTerm`（`WordCard.tsx:33-37`）：把一个可能是单词 / 短语的选区抽成英文词条。
 * 选区里含数字、中文、括号或超过 6 个词（或 80 字符）都返回空串——那种情况按整句翻译处理。
 */
export function englishTerm(raw: string): string {
  const text = normalizeSelection(raw);
  if (text.length > ENGLISH_TERM_MAX_CHARS) return "";
  return /^[a-z]+(?:['’-][a-z]+)*(?: [a-z]+(?:['’-][a-z]+)*){0,5}$/i.test(text) ? text : "";
}

/** 选区是否像一句完整句子（以句末标点结尾）：Sip `SelectionTools.tsx:542`。 */
export function isSentenceSelection(raw: string): boolean {
  return /[.!?。！？]$/.test((raw || "").trim());
}

/** 词数：`englishTerm` 为空时返回 0。 */
export function wordCount(term: string): number {
  return term ? term.split(/\s+/).filter(Boolean).length : 0;
}

/**
 * 是否可以把这次查词结果直接加入生词本（Sip `SelectionTools.tsx:543`）：
 * 是英文单词 / 短语（≤ 3 个词）、不是完整句子、目标语言为中文（生词本的释义是中文）、
 * 并且已经拿到译文。
 */
export function canQuickSaveToVocab(
  raw: string,
  hasZhTranslation: boolean,
  target: TranslateTarget = selectionTarget(raw),
): boolean {
  const term = englishTerm(raw);
  return Boolean(term) && wordCount(term) >= 1 && wordCount(term) <= 3 && !isSentenceSelection(raw) && target === "zh-CN" && hasZhTranslation;
}

/** 浮层标题 / 按钮文案：词条给「查词」，其余给「划词翻译」。 */
export function selectionTitle(raw: string): string {
  return englishTerm(raw) ? "划词查词" : "划词翻译";
}

/** 本地词典预览是否值得展示（有音标或释义）。 */
export function hasDictPreview(
  entry: { phonetic?: string; meaning?: string } | null | undefined,
): boolean {
  return Boolean(entry && ((entry.phonetic ?? "").trim() || (entry.meaning ?? "").trim()));
}

/** 把词本释义的多条义项（已按 `；` 拼好）拆开，最多展示 3 条；过长保留完整在 `meaning` 里。 */
export function splitDictSenses(meaning: string, max = DICT_PREVIEW_MAX_SENSES): string[] {
  const parts = (meaning || "")
    .split(/[；;]\s*|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= max) return parts;
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join("；")];
}

/**
 * 歧义提示：`close` 有两个常见读音与义项，预置词本里同时有「v. 关」和「adj. 近的」。
 * 浮层里给词条附一句「本地词典有多条义项，以上为离线词本的前几条」由调用方显示，
 * 这里只负责判断是否需要提示。
 */
export function dictHasMultipleSenses(meaning: string): boolean {
  return splitDictSenses(meaning, 40).length >= 2;
}

/**
 * 划词翻译的提示词（改编自 Sip `book_ai.rs:776-800` 的词条与句子两套提示词）。
 * 词条（英文单词 / 短语）要求先给语境义再给常见义项；句子 / 中文要求只输出译文。
 * 与段落双语（`bilingual.ts`）不同：这里只翻一条选区，提示词要求纯文本，不输出 JSON。
 */
export function buildSelectionPrompt(
  text: string,
  opts: { target: TranslateTarget; context?: string; title?: string; englishWord?: boolean },
): { system: string; user: string } {
  // 上下文只压空白与截断，不去首尾标点：句子末尾的句号对理解语境有意义。
  const context = clampSelection(
    (opts.context ?? "").replace(/[\u00A0\u3000]/g, " ").replace(/\s+/g, " ").trim(),
    SELECTION_CONTEXT_CHARS,
  );
  const title = (opts.title ?? "").trim();
  const contextLines: string[] = [];
  if (title) contextLines.push(`来源：《${title}》`);
  if (context && context !== text) contextLines.push(`所在段落（仅用于理解语境，不要把其它内容翻进译文）：${context}`);
  const ctxBlock = contextLines.length ? `${contextLines.join("\n")}\n` : "";
  if (opts.englishWord) {
    const toZh = opts.target === "zh-CN";
    return {
      system: toZh
        ? "你是准确、简练的双语词典编辑。用户给一个英文单词或短语，请先用一两行中文给出它在当前语境中的意思，再列出常见义项；每行以词性开头（如 n. / v. / adj.），义项间用分号隔开。只输出释义正文，不要寒暄、不要 Markdown 标题或代码块。"
        : "You are a precise bilingual dictionary editor. The user gives an English word or phrase. Reply with a concise English definition (one or two lines), then common senses if helpful. Output only the explanation, no greetings, headings or code blocks.",
      user: `${ctxBlock}词条：${text}`,
    };
  }
  if (opts.target === "zh-CN") {
    return {
      system: "你是精准、自然的中文译者兼外语老师。把用户给的原文翻译成中文，只输出译文本身，不要解释、不要引号、不要 Markdown 代码块；可以保留专有名词、代码与术语的原样。原文所在段落只用于理解语境，不要把段落里其它内容翻进输出。",
      user: `${ctxBlock}原文：${text}`,
    };
  }
  return {
    system: "You are a precise, natural English translator. Translate the user's text into English. Output only the translation itself: no explanations, quotes or Markdown code blocks. The surrounding paragraph is only context for disambiguation; never translate other content from it.",
    user: `${ctxBlock}Text: ${text}`,
  };
}

/**
 * 解析模型返回的译文：去掉首尾空白、外层代码块围栏（```），以及被整体包住的成对引号。
 * 不要求 JSON：一条选区只返回一段纯文本。空结果返回 null（调用方提示失败并允许重试）。
 */
export function parseSelectionTranslation(raw: string): string | null {
  let text = (raw ?? "").trim();
  if (!text) return null;
  const fence = text.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```\s*$/);
  if (fence) text = fence[1]!.trim();
  const pairs: Array<[string, string]> = [['"', '"'], ["“", "”"], ["「", "」"], ["『", "』"]];
  for (const [open, close] of pairs) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(open.length, -close.length);
      // 只有整段被同一对引号包住（内部不再出现同种闭引号）才去掉，避免把 `"a" and "b"` 误裁成 `a" and "b`。
      if (!inner.includes(close)) {
        text = inner.trim();
        break;
      }
    }
  }
  return text || null;
}

/** 是否含汉字（用来判断有没有可用的离线中文释义，以及在中文词本书里的命中）。 */
export function hasCjk(text: string): boolean {
  return /[\u4E00-\u9FFF]/.test(text);
}

/** 是否含拉丁字母（原文有没有英文词：没有就不查英文词本，也不显示朗读入口）。 */
export function hasLatin(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

export interface DictPreview {
  source: DictSource;
  /** 词条（小写后的命中词或原词条） */
  term: string;
  phonetic: string;
  meaning: string;
  /** 来自哪里：词本名 / 例句库英文；没有就是空串 */
  from: string;
}

/** 把 Rust `vocab_lookup` 的返回与查询词组装成浮层预览；没有内容返回 null。 */
export function dictPreviewFromLookup(
  query: string,
  hit: { ipa?: string; meaning?: string; source?: string; bookName?: string } | null | undefined,
): DictPreview | null {
  if (!hit) return null;
  const phonetic = (hit.ipa ?? "").trim().replace(/^\/+|\/+$/g, "");
  const meaning = (hit.meaning ?? "").trim();
  if (!phonetic && !meaning) return null;
  const source = hit.source === "book" || hit.source === "example" || hit.source === "vocab" ? hit.source : ("none" as DictSource);
  const from = (hit.bookName ?? "").trim() || (source === "example" ? "真人例句" : source === "vocab" ? "我的生词本" : "");
  return { source, term: query, phonetic, meaning, from };
}

/** 浮层翻译状态行文案（进度与错误分开）。 */
export function selectionStatusLabel(busy: boolean, hasTranslation: boolean): string {
  if (busy) return "正在翻译…";
  return hasTranslation ? "划词翻译完成" : "暂时无法翻译，可点击重试。";
}

/** 错误提示：未配置写作模型时给出口径一致的提示（与 `aiTranslateParagraphs` 同一文案）。 */
export function selectionErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : String(error ?? "");
  return raw.replace(/^Error:\s*/i, "").trim() || "划词翻译失败";
}

/** 生词本的追加提示：成功时返回「已加入生词本」，已存在时返回「生词本里已有这个词」，其余返回入参的失败文案。 */
export function vocabSaveMessage(status: "added" | "exists" | "error", detail = ""): string {
  if (status === "added") return "已加入生词本";
  if (status === "exists") return "生词本里已有这个词";
  return detail || "未能加入生词本，请重试";
}

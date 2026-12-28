/**
 * 双语对照阅读（PLAN §121）：段落切分、外文判定、批量翻译调度、译文解析与 Markdown 合成。
 *
 * 改编自 Sip `src/utils/bilingual.ts`（段落切分 / 外文判定 / 批量调度 / 合成）与
 * `ext/sip-native/src/walk_translation.rs:285-380`（提示词与 JSON 译文解析），
 * 出处与改动记在 `third_party/sip/README.md`。KN 的阅读收件箱预览用 Milkdown 渲染 Markdown，
 * 所以合成结果是 Markdown：双语模式在原段后追加 `> 译文` 引用块，仅译文模式用译文替换原段。
 */

export type BilingualMode = "orig" | "bilingual" | "zh";
export type BilingualSourceFormat = "html" | "markdown";
export type BilingualBlockKind = "heading" | "paragraph" | "list" | "quote" | "code";

export interface TranslatableBlock {
  kind: BilingualBlockKind;
  rawHtml: string;
  plainText: string;
  isBlockTag: boolean;
  translatable: boolean;
}

export interface BilingualExtraction {
  blocks: TranslatableBlock[];
  translatableTexts: string[];
  blockToTextIdx: (number | null)[];
}

const TAG_RE = /<[^>]+>/g;
const BLOCK_SPLIT_RE =
  /(<(?:p|h[1-6]|li|blockquote|pre|div)\b[^>]*>[\s\S]*?<\/(?:p|h[1-6]|li|blockquote|pre|div)>)/gi;

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'");
}

function stripTagsToPlain(html: string): string {
  return decodeBasicEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(TAG_RE, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function detectBlockKind(part: string): BilingualBlockKind {
  const lower = part.trim().slice(0, 18).toLowerCase();
  if (/^<(?:pre|code)\b/.test(lower)) return "code";
  if (/^<h[1-6]\b/.test(lower)) return "heading";
  if (/^<li\b/.test(lower)) return "list";
  if (/^<blockquote\b/.test(lower)) return "quote";
  return "paragraph";
}

const URL_LIKE_RE =
  /(^|[\s(\["'<>])(?:https?:\/\/\S+|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+\S*|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,15}\/\S*)/gi;

const BARE_DOMAIN_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|edu|gov|mil|int|io|ai|dev|app|co|me|tv|gg|cn|uk|jp|de|fr|ca|au|eu|in|kr|tw|hk|sg|ch|nl|se|no|es|it|br|ru|pl|xyz|info|biz|tech|cloud|page|site|news|blog|sh|so|to|ly|gl|be|cc|us|fm|vc|ac|pro|pub|run|top|fun|ink|art|bio|fyi|how|new|now|one|vip|win|wtf)\.?$/i;

function stripUrls(text: string): string {
  return text.replace(URL_LIKE_RE, "$1");
}

function isPureNoiseLine(plain: string): boolean {
  const t = plain.trim();
  if (!t) return true;
  if (BARE_DOMAIN_RE.test(t)) return true;
  if (/^[a-z\-]+\s*:\s*[^;]{1,80};?$/i.test(t)) return true;
  if (/^(?:[a-z\-:]+=(?:"[^"]*"|'[^']*')\s*)+>?$/i.test(t)) return true;
  const withoutRefs = stripUrls(t)
    .replace(/@[A-Za-z0-9_.\-]+/g, "")
    .replace(/#[A-Za-z0-9_.\-]+/g, "")
    .replace(/[\d.,:%$/+\-–—…()[\]{}•·;="'<>_\\\s]+/g, "")
    .trim();
  return withoutRefs.length < 4;
}

/**
 * 判断文本是否以非中文内容为主（Sip `bilingual.ts:96-108`）。
 * 排除 URL / @handle / 数字与代码块后，若存在足够外文字符且汉字占比低于 15%，判定为需翻译。
 */
export function isNonChineseText(raw: string): boolean {
  const plain = stripUrls(stripTagsToPlain(raw)).trim();
  if (plain.length < 8 || isPureNoiseLine(plain)) return false;
  const cjkMatches = plain.match(/[\u4E00-\u9FFF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const kanaMatches = plain.match(/[\u3040-\u30FF]/g);
  if ((kanaMatches?.length ?? 0) >= 3) return true;
  const nonSpaceLen = plain.replace(/\s+/g, "").length;
  if (nonSpaceLen === 0) return false;
  const foreignLetters = plain.match(/[A-Za-z\uAC00-\uD7AF\u0400-\u04FF]/g)?.length ?? 0;
  if (foreignLetters < 6) return false;
  return cjkCount / nonSpaceLen < 0.15;
}

export function stripMarkdownToPlain(md: string): string {
  const withoutImages = (md || "").replace(/!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g, " ");
  const unwrappedLinks = withoutImages.replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, "$1");
  const stripped = unwrappedLinks
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:>\s?)+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/(\*\*|__|~~|`)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])(\*|_)([^\s*_](?:.*?[^\s*_])?)\2(?=[\s).,!?;:]|$)/g, "$1$3")
    .replace(/[`*_~]+/g, "");
  return stripTagsToPlain(stripped);
}

/**
 * 判断整篇文章在整体上是否为外文（Sip `bilingual.ts:128-148`）。
 * 中文长文夹杂少量英文引用 / 仓库名时不触发全文双语。
 */
export function isPredominantlyForeignArticle(
  htmlOrText: string,
  title = "",
  format: BilingualSourceFormat = "html",
): boolean {
  const plainRaw = format === "markdown"
    ? stripMarkdownToPlain(htmlOrText)
    : stripTagsToPlain(htmlOrText);
  const plain = stripUrls(plainRaw).trim();
  if (!plain) return isNonChineseText(title);
  const cjkCount = plain.match(/[\u4E00-\u9FFF]/g)?.length ?? 0;
  const kanaCount = plain.match(/[\u3040-\u30FF]/g)?.length ?? 0;
  if (kanaCount >= 6 && kanaCount * 4 >= cjkCount) return true;
  const nonSpaceLen = plain.replace(/\s+/g, "").length;
  if (nonSpaceLen === 0) return false;
  if (cjkCount >= 40 && cjkCount / nonSpaceLen >= 0.16) return false;
  if (cjkCount >= 12 && cjkCount / nonSpaceLen >= 0.25) return false;
  const { translatableTexts } = extractTranslatableBlocks(htmlOrText, format);
  return translatableTexts.length > 0;
}

function splitOutsideHtmlTags(html: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < html.length; i++) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote && html[i - 1] !== "\\") quote = null;
      continue;
    }
    if (depth > 0 && (ch === '"' || ch === "'")) {
      quote = ch;
      continue;
    }
    if (ch === "<") {
      depth++;
      continue;
    }
    if (ch === ">" && depth > 0) {
      depth--;
      continue;
    }
    if (depth === 0 && ch === "\n") {
      const seg = html.slice(start, i).trim();
      if (seg) out.push(seg);
      start = i + 1;
    }
  }
  const tail = html.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function hasBalancedAngleBrackets(fragment: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i]!;
    if (quote) {
      if (ch === quote && fragment[i - 1] !== "\\") quote = null;
      continue;
    }
    if (depth > 0 && (ch === '"' || ch === "'")) {
      quote = ch;
      continue;
    }
    if (ch === "<") depth++;
    else if (ch === ">") {
      if (depth === 0) return false;
      depth--;
    }
  }
  return depth === 0;
}

function splitParagraphInnerLines(part: string): string[] {
  const trimmed = part.trim();
  const pMatch = trimmed.match(/^<p\b[^>]*>([\s\S]*)<\/p>$/i);
  const inner = pMatch ? pMatch[1] : (!/^</.test(trimmed) ? trimmed : null);
  if (!inner) return [trimmed];

  const byDoubleBr = inner
    .split(/(?:<br\s*\/?>\s*){2,}/gi)
    .map((s) => s.trim())
    .filter(Boolean);
  if (byDoubleBr.length > 1 && byDoubleBr.every(hasBalancedAngleBrackets)) {
    return byDoubleBr.map((seg) => `<p>${seg}</p>`);
  }

  const normalizedBr = inner.replace(/<br\s*\/?>/gi, "\n");
  const bySingle = splitOutsideHtmlTags(normalizedBr);
  if (
    bySingle.length > 1 &&
    bySingle.length <= 16 &&
    bySingle.every(hasBalancedAngleBrackets) &&
    bySingle.some((seg) => stripTagsToPlain(seg).length >= 18)
  ) {
    return bySingle.map((seg) => `<p>${seg}</p>`);
  }

  return [pMatch ? trimmed : `<p>${trimmed}</p>`];
}

// Sip `bilingual.ts:237`：每次请求最多 48 段。
export const ARTICLE_BATCH_SIZE = 48;

export async function translateArticleBatches(
  texts: string[],
  request: (batch: string[]) => Promise<{ translations: (string | null)[] }>,
  isCurrent: () => boolean,
  apply: (translations: Record<string, string>) => void,
): Promise<number> {
  let count = 0;
  for (let start = 0; start < texts.length; start += ARTICLE_BATCH_SIZE) {
    if (!isCurrent()) break;
    const batch = texts.slice(start, start + ARTICLE_BATCH_SIZE);
    const result = await request(batch);
    if (!isCurrent()) break;
    const translated: Record<string, string> = Object.create(null);
    batch.forEach((text, index) => {
      const zh = result?.translations?.[index]?.trim();
      if (zh) {
        translated[text] = zh;
        count++;
      }
    });
    if (Object.keys(translated).length) apply(translated);
  }
  return count;
}

const MD_FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const MD_RULE_RE = /^ {0,3}(?:-\s*){3,}$|^ {0,3}(?:\*\s*){3,}$|^ {0,3}(?:_\s*){3,}$/;
const MD_IMAGE_ONLY_RE = /^\s*!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)\s*$/;
const MD_HEADING_RE = /^ {0,3}#{1,6}\s+/;
const MD_QUOTE_RE = /^ {0,3}>/;
const MD_LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const MD_TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function isMarkdownTableStart(lines: string[], idx: number): boolean {
  const cur = lines[idx] ?? "";
  const next = lines[idx + 1] ?? "";
  return cur.includes("|") && MD_TABLE_SEP_RE.test(next);
}

function isMarkdownBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx] ?? "";
  if (!line.trim()) return true;
  if (MD_FENCE_RE.test(line)) return true;
  if (MD_RULE_RE.test(line)) return true;
  if (MD_IMAGE_ONLY_RE.test(line)) return true;
  if (MD_HEADING_RE.test(line)) return true;
  if (MD_QUOTE_RE.test(line)) return true;
  if (MD_LIST_ITEM_RE.test(line)) return true;
  if (isMarkdownTableStart(lines, idx)) return true;
  return false;
}

function extractMarkdownBlocks(md: string): BilingualExtraction {
  const normalized = (md || "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: TranslatableBlock[] = [];
  const translatableTexts: string[] = [];
  const blockToTextIdx: (number | null)[] = [];

  const pushBlock = (kind: BilingualBlockKind, raw: string, forceNonTranslatable = false) => {
    const chunk = raw.trimEnd();
    if (!chunk.trim()) return;
    const plain = forceNonTranslatable ? "" : stripMarkdownToPlain(chunk);
    const canTranslate =
      !forceNonTranslatable &&
      kind !== "code" &&
      plain.length >= 4 &&
      isNonChineseText(plain);

    blocks.push({
      kind,
      rawHtml: chunk,
      plainText: plain,
      isBlockTag: true,
      translatable: canTranslate,
    });
    if (canTranslate) {
      blockToTextIdx.push(translatableTexts.length);
      translatableTexts.push(plain);
    } else {
      blockToTextIdx.push(null);
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    const fenceMatch = line.match(MD_FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const closeChar = marker[0]!;
      const buf: string[] = [line];
      i++;
      while (i < lines.length) {
        const cur = lines[i]!;
        buf.push(cur);
        i++;
        const trimmedCur = cur.trim();
        if (
          trimmedCur.length >= marker.length &&
          new RegExp(`^${closeChar}{${marker.length},}$`).test(trimmedCur)
        ) {
          break;
        }
      }
      pushBlock("code", buf.join("\n"), true);
      continue;
    }

    if (isMarkdownTableStart(lines, i)) {
      const buf: string[] = [line, lines[i + 1]!];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) {
        buf.push(lines[i]!);
        i++;
      }
      pushBlock("paragraph", buf.join("\n"), true);
      continue;
    }

    if (MD_RULE_RE.test(line) || MD_IMAGE_ONLY_RE.test(line)) {
      pushBlock("paragraph", line.trim(), true);
      i++;
      continue;
    }

    if (MD_HEADING_RE.test(line)) {
      pushBlock("heading", line.trim());
      i++;
      continue;
    }

    if (MD_QUOTE_RE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && MD_QUOTE_RE.test(lines[i]!)) {
        buf.push(lines[i]!);
        i++;
      }
      pushBlock("quote", buf.join("\n"));
      continue;
    }

    if (MD_LIST_ITEM_RE.test(line)) {
      const buf: string[] = [line];
      i++;
      while (i < lines.length) {
        const cur = lines[i]!;
        if (!cur.trim()) break;
        if (
          MD_LIST_ITEM_RE.test(cur) ||
          MD_HEADING_RE.test(cur) ||
          MD_FENCE_RE.test(cur) ||
          MD_RULE_RE.test(cur) ||
          MD_QUOTE_RE.test(cur) ||
          MD_IMAGE_ONLY_RE.test(cur) ||
          isMarkdownTableStart(lines, i)
        ) {
          break;
        }
        buf.push(cur);
        i++;
      }
      pushBlock("list", buf.join("\n"));
      continue;
    }

    const buf: string[] = [line];
    i++;
    while (i < lines.length && !isMarkdownBlockStarter(lines, i)) {
      buf.push(lines[i]!);
      i++;
    }
    pushBlock("paragraph", buf.join("\n"));
  }

  return { blocks, translatableTexts, blockToTextIdx };
}

/**
 * 将 HTML、Markdown 或纯文本拆分为可独立逐段对照的翻译单元，跳过代码块、表格、图片、纯 URL 与数字行。
 */
export function extractTranslatableBlocks(
  htmlOrText: string,
  format: BilingualSourceFormat = "html",
): BilingualExtraction {
  const trimmed = (htmlOrText || "").trim();
  if (!trimmed) return { blocks: [], translatableTexts: [], blockToTextIdx: [] };
  if (format === "markdown") return extractMarkdownBlocks(trimmed);

  const coarseParts = /<(?:p|h[1-6]|li|blockquote|pre|div)\b/i.test(trimmed)
    ? trimmed.split(BLOCK_SPLIT_RE).filter((part) => part.trim().length > 0)
    : trimmed.split(/\n{2,}/).filter((part) => part.trim().length > 0);

  const rawParts: string[] = [];
  for (const part of coarseParts) {
    const kind = detectBlockKind(part);
    if (kind === "paragraph") {
      rawParts.push(...splitParagraphInnerLines(part));
    } else {
      rawParts.push(part);
    }
  }

  const blocks: TranslatableBlock[] = [];
  const translatableTexts: string[] = [];
  const blockToTextIdx: (number | null)[] = [];

  for (const part of rawParts) {
    const kind = detectBlockKind(part);
    const isBlock = /^<(?:p|h[1-6]|li|blockquote|pre|div)\b/i.test(part.trim());
    const plain = stripTagsToPlain(part);
    const wrapped = isBlock ? part : `<p>${part.replace(/\n/g, "<br/>")}</p>`;
    const canTranslate =
      kind !== "code" &&
      plain.length >= 4 &&
      isNonChineseText(plain);

    blocks.push({
      kind,
      rawHtml: wrapped,
      plainText: plain,
      isBlockTag: isBlock,
      translatable: canTranslate,
    });

    if (canTranslate) {
      blockToTextIdx.push(translatableTexts.length);
      translatableTexts.push(plain);
    } else {
      blockToTextIdx.push(null);
    }
  }

  return { blocks, translatableTexts, blockToTextIdx };
}

/** 把译文压成单行，避免模型返回的换行破坏 Markdown 引用块结构。 */
function oneLine(text: string): string {
  return text.replace(/\s*\n+\s*/g, " ").trim();
}

/**
 * 合成双语 Markdown（改编自 Sip `composeBilingualHtml`，`bilingual.ts:492-521`）。
 * - `orig`：原样返回；
 * - `bilingual`：原段后追加 `> 译文` 引用块；
 * - `zh`：有译文时用译文段落替换原段，没有译文时保留原段。
 */
export function composeBilingualMarkdown(
  markdown: string,
  translations: Record<string, string>,
  mode: BilingualMode,
): string {
  if (mode === "orig") return markdown;
  const { blocks } = extractTranslatableBlocks(markdown, "markdown");
  if (blocks.length === 0) return markdown;

  const out: string[] = [];
  for (const blk of blocks) {
    const zh = translations[blk.plainText]?.trim();
    if (mode === "zh") {
      if (zh) {
        out.push(oneLine(zh));
      } else {
        out.push(blk.rawHtml);
      }
      continue;
    }

    out.push(blk.rawHtml);
    if (zh && zh !== blk.plainText) {
      out.push(`> ${oneLine(zh)}`);
    }
  }
  return out.join("\n\n");
}

/** 去掉模型回复外层可能带的 ```json 围栏（Sip `walk_translation.rs:270-283`）。 */
function stripMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  return match ? match[1]!.trim() : trimmed;
}

/**
 * 解析模型返回的译文数组（改编自 Sip `parse_llm_translation_array`，`walk_translation.rs:285-317`）。
 * 要求 `{"translations": [...]}` 或裸数组，长度必须与输入 1:1 一致；否则返回 null 让调用方重试。
 */
export function parseTranslationResponse(raw: string, expected: number): string[] | null {
  if (expected === 0) return [];
  const clean = stripMarkdownFence(raw);
  let value: unknown;
  try {
    value = JSON.parse(clean);
  } catch {
    const objStart = clean.indexOf("{");
    const objEnd = clean.lastIndexOf("}");
    const arrStart = clean.indexOf("[");
    const arrEnd = clean.lastIndexOf("]");
    const candidates = [
      objStart >= 0 && objEnd > objStart ? clean.slice(objStart, objEnd + 1) : null,
      arrStart >= 0 && arrEnd > arrStart ? clean.slice(arrStart, arrEnd + 1) : null,
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        value = JSON.parse(candidate);
        break;
      } catch {
        // 继续试下一个候选
      }
    }
  }
  if (value === null || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const arr = Array.isArray(record.translations)
    ? record.translations
    : Array.isArray(value)
      ? value
      : null;
  if (!arr || arr.length !== expected) return null;
  return arr.map((item) => (typeof item === "string" ? item.trim() : ""));
}

export interface BilingualPrompt {
  system: string;
  user: string;
}

/**
 * 组装段落翻译提示词（改编自 Sip `translate_paragraphs_with_llm`，`walk_translation.rs:335-363`）。
 * 上下文只给作者与标题，不把整篇文章塞进每次请求；输入按 `{i, text}` 编号，要求 1:1 返回。
 */
export function buildBilingualMessages(
  title: string,
  author: string,
  texts: string[],
): BilingualPrompt {
  const ctxHeader =
    author.trim() && title.trim()
      ? `上下文参考：作者 ${author.trim()} · 标题「${title.trim()}」\n`
      : author.trim()
        ? `上下文参考：作者 ${author.trim()}\n`
        : title.trim()
          ? `上下文参考：标题「${title.trim()}」\n`
          : "";
  const system =
    "你是面向中文知识工作者的双语出版编辑，请结合文章或推文上下文，将输入数组中的每一项外文自然、准确、信达雅地翻译成简体中文：\n" +
    "1. 拒绝机械逐字直译，保持术语、人名、产品名与代码标识准确，URL、@handle 与符号保留原样；\n" +
    "2. 严格保持输入数组的逐项 1:1 对应关系，不得合并或拆分数目；\n" +
    "3. 仅返回合法 JSON 对象：{\"translations\": [\"中文1\", \"中文2\", ...]}，数组长度必须与输入完全一致。";
  const numbered = texts.map((text, i) => ({ i, text }));
  const user = `${ctxHeader}请逐项翻译以下 ${texts.length} 条内容，严格输出 {"translations": [...]}：\n${JSON.stringify(numbered, null, 2)}`;
  return { system, user };
}

export const BILINGUAL_CACHE_PREFIX = "kn.bilingual.v1:";

/** 缓存键：文章 URL + 正文长度与内容哈希，正文变了旧译文自动失效。 */
export function bilingualCacheKey(url: string, markdown: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < markdown.length; i++) {
    hash ^= markdown.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${BILINGUAL_CACHE_PREFIX}${url || "clip"}::${markdown.length}:${(hash >>> 0).toString(16)}`;
}

function cacheStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadBilingualCache(key: string): Record<string, string> {
  const storage = cacheStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [text, zh] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof zh === "string" && zh.trim()) out[text] = zh;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveBilingualCache(key: string, translations: Record<string, string>): void {
  const storage = cacheStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(translations));
  } catch {
    // 存储配额满或隐私模式：缓存失败不影响阅读
  }
}

export function bilingualProgressLabel(done: number, total: number): string {
  return `正在翻译双语对照 ${done}/${total}…`;
}

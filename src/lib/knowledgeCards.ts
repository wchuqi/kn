/**
 * 知识卡片（小红书风多页图文卡片）：Sip 移植（P6）· PLAN §145。
 *
 * 来源与改写：
 * - 幻灯片结构 / JSON 容错解析 / 五比例尺寸 / CJK 与拉丁间距 / 页脚品牌规则，改写自 Sip
 *   `ext/sip-native/src/card_ai.rs:354-520`、`ext/sip-native/src/cards.rs:31-61,77-114,124-149`
 *   （AGPL-3.0，见 third_party/sip/README.md 与 LICENSE.md；KN 自用不分发）。
 * - 本文其余（排版布局、静态 SVG 渲染、换行、文件名与导出笔记）为 KN 自写（原 Sip 用
 *   tiny_skia 与内置字体画 PNG，KN 不引新依赖：纯函数产出 SVG，浏览器离屏 canvas 光栅化 PNG）。
 *
 * 纯函数、无 DOM 依赖：Node 自检可直接 import。
 */

export type CardRatio = "3:4" | "4:5" | "1:1" | "16:9" | "9:16";
export type CardSlideKind = "cover" | "point" | "summary";
export type CardThemeId = "washi" | "ink" | "moss";
export type CardBrandMode = "auto" | "hidden" | "custom";

/** 五比例尺寸，取自 Sip `cards.rs:53-61`（3:4 为 1080×1440，其余同源码）。 */
export interface CardRatioInfo {
  id: CardRatio;
  label: string;
  width: number;
  height: number;
}

export const CARD_RATIOS: CardRatioInfo[] = [
  { id: "3:4", label: "3:4 竖版", width: 1080, height: 1440 },
  { id: "4:5", label: "4:5 竖版", width: 1080, height: 1350 },
  { id: "1:1", label: "1:1 方图", width: 1080, height: 1080 },
  { id: "16:9", label: "16:9 横版", width: 1600, height: 900 },
  { id: "9:16", label: "9:16 长图", width: 1080, height: 1920 },
];

export const CARD_DEFAULT_RATIO: CardRatio = "3:4";
export const CARD_MAX_SLIDES = 40;
export const CARD_DIR = "卡片";
export const CARD_TAG = "知识卡片";
export const CARD_DEFAULT_TITLE = "知识卡片";
export const CARD_BRAND_DEFAULT = "auto";

export function normalizedCardRatio(ratio: unknown): CardRatio {
  const raw = typeof ratio === "string" ? ratio.trim() : "";
  if (raw === "4:5" || raw === "1:1" || raw === "16:9" || raw === "9:16" || raw === "3:4") return raw;
  return CARD_DEFAULT_RATIO;
}

export function cardRatioInfo(ratio: unknown): CardRatioInfo {
  const id = normalizedCardRatio(ratio);
  return CARD_RATIOS.find((item) => item.id === id) ?? CARD_RATIOS[0]!;
}

export function cardDimensions(ratio: unknown): { width: number; height: number } {
  const info = cardRatioInfo(ratio);
  return { width: info.width, height: info.height };
}

export interface CardSlide {
  kind: CardSlideKind;
  kicker: string;
  title: string;
  subtitle: string;
  bullets: string[];
  quote: string;
  timestamp: string;
}

export interface CardDeck {
  title: string;
  slides: CardSlide[];
}

/* ── 主题：三套 KN 自写纸色 ── */

export interface CardTheme {
  id: CardThemeId;
  label: string;
  paper: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  panel: string;
  rule: string;
  titleFont: string;
  bodyFont: string;
}

export const CARD_THEMES: CardTheme[] = [
  {
    id: "washi",
    label: "宣纸",
    paper: "#F4EFE4",
    ink: "#1F1B16",
    muted: "#6F6658",
    accent: "#B0522D",
    accentInk: "#FFFFFF",
    panel: "#FBF8F0",
    rule: "rgba(31,27,22,0.14)",
    titleFont: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong','Microsoft YaHei',serif",
    bodyFont: "'Noto Sans SC','PingFang SC','Microsoft YaHei','Segoe UI',sans-serif",
  },
  {
    id: "ink",
    label: "墨玉",
    paper: "#14171C",
    ink: "#F3EFE6",
    muted: "#A9A295",
    accent: "#D6A654",
    accentInk: "#14171C",
    panel: "#1D222A",
    rule: "rgba(243,239,230,0.16)",
    titleFont: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong','Microsoft YaHei',serif",
    bodyFont: "'Noto Sans SC','PingFang SC','Microsoft YaHei','Segoe UI',sans-serif",
  },
  {
    id: "moss",
    label: "青岚",
    paper: "#E7EFE8",
    ink: "#14251D",
    muted: "#4F6A5D",
    accent: "#1F6F54",
    accentInk: "#FFFFFF",
    panel: "#F5FAF4",
    rule: "rgba(20,37,29,0.14)",
    titleFont: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong','Microsoft YaHei',serif",
    bodyFont: "'Noto Sans SC','PingFang SC','Microsoft YaHei','Segoe UI',sans-serif",
  },
];

export function cardTheme(id: unknown): CardTheme {
  const raw = typeof id === "string" ? id.trim() : "";
  return CARD_THEMES.find((item) => item.id === raw) ?? CARD_THEMES[0]!;
}

/* ── 提示词（改写自 Sip `card_ai.rs:110-144` 的固定系统提示词，缩为 KN 的单轮指令） ── */

export const CARD_PROMPT =
  "把这篇内容整理成一套 3:4 竖版小红书风知识卡片：只输出一个 JSON 对象（不要 markdown 代码块或多余文字），格式为 {\"title\":\"整套卡片的标题\",\"slides\":[{\"kind\":\"cover|point|summary\",\"kicker\":\"2～8 字眉标\",\"title\":\"卡片大标题\",\"subtitle\":\"副标题或钩子，可为空\",\"bullets\":[\"要点 1\",\"要点 2\",\"要点 3\"],\"quote\":\"一句值得划线转发的金句，可为空\",\"timestamp\":\"\"}]}。第 1 张 kind 为 cover，最后 1 张为 summary，中间为 point，共 4～6 张；每张聚焦一个独立主题，标题不超过 22 字，要点 16～42 字、可带关键数据。";

export interface CardPrompt {
  id: string;
  label: string;
  ask: string;
}

export const CARD_PROMPTS: CardPrompt[] = [{ id: "cards", label: "知识卡片", ask: CARD_PROMPT }];

/* ── CJK 与拉丁混排间距（Sip `cards.rs:77-114` 的 JS 改写） ── */

function isCjkIdeograph(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff);
}

const FULLWIDTH_CJK_PUNCT = "，。！？；：、（）《》「」『』“”【】—…";
function isFullwidthCjkPunct(ch: string): boolean {
  return FULLWIDTH_CJK_PUNCT.includes(ch);
}

/** W3C CLReq / 盘古之白：CJK 表意与 ASCII 字母数字 `@` `#` 之间补一个半角空格；全角标点旁去空格。 */
export function formatCjkTypography(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const chars = [...trimmed];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i]!;
    const prev = out.length ? out[out.length - 1]! : "";
    if (c === " " || c === "\t") {
      const next = chars[i + 1] ?? "";
      if (prev === " " || isFullwidthCjkPunct(prev) || isFullwidthCjkPunct(next)) continue;
      out.push(" ");
      continue;
    }
    if (isFullwidthCjkPunct(c)) {
      while (out.length && out[out.length - 1] === " ") out.pop();
      out.push(c);
      continue;
    }
    if (prev) {
      const ascii = /[A-Za-z0-9@#]/.test(c);
      const prevAscii = /[A-Za-z0-9%]/.test(prev);
      const needSpace = (isCjkIdeograph(prev) && ascii) || (prevAscii && isCjkIdeograph(c));
      if (needSpace && out[out.length - 1] !== " ") out.push(" ");
    }
    out.push(c);
  }
  return out.join("").trim();
}

/* ── JSON 容错解析（Sip `card_ai.rs:354-520` 的 JS 改写） ── */

function stripReasoningAndFences(raw: string): string {
  const noThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const fence = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(noThink);
  if (fence) {
    const inner = (fence[1] ?? "").trim();
    if (inner.startsWith("[") || inner.startsWith("{")) return inner;
  }
  return noThink.trim();
}

function readBalancedJsonAt(text: string, start: number): string | null {
  const open = text[start];
  if (open !== "[" && open !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function extractSlidesArray(value: unknown): { items: unknown[]; title: string } | null {
  if (Array.isArray(value)) return { items: value, title: "" };
  const obj = asRecord(value);
  if (!obj) return null;
  const rawTitle = typeof obj.title === "string" ? obj.title.trim() : typeof obj.deckTitle === "string" ? obj.deckTitle.trim() : "";
  for (const key of ["slides", "cards", "items", "data", "deck", "pages"]) {
    const candidate = obj[key];
    if (Array.isArray(candidate)) return { items: candidate, title: rawTitle };
  }
  for (const candidate of Object.values(obj)) {
    if (Array.isArray(candidate) && candidate.some((item) => item && typeof item === "object")) {
      return { items: candidate, title: rawTitle };
    }
  }
  return null;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
}

function pickBullets(obj: Record<string, unknown>): string[] {
  const raw = obj.bullets ?? obj.points ?? obj.items;
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string | number => typeof item === "string" || typeof item === "number")
      .map((item) => String(item).trim())
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
  }
  return [];
}

function coerceCardSlide(value: unknown, index: number, total: number): CardSlide | null {
  const obj = asRecord(value);
  if (!obj) return null;
  const bullets = pickBullets(obj);
  let title = pickString(obj, ["title", "heading", "headline"]);
  if (!title && !bullets.length) return null;
  if (!title) title = bullets[0] ?? "";
  const rawKind = pickString(obj, ["kind", "type"]).toLowerCase();
  const kind: CardSlideKind =
    rawKind === "cover" || rawKind === "point" || rawKind === "summary"
      ? rawKind
      : index === 0
        ? "cover"
        : index + 1 === total && total >= 3
          ? "summary"
          : "point";
  return {
    kind,
    kicker: pickString(obj, ["kicker", "tag", "eyebrow", "badge"]),
    title,
    subtitle: pickString(obj, ["subtitle", "subTitle", "desc", "description"]),
    bullets,
    quote: pickString(obj, ["quote", "highlight", "goldenQuote"]),
    timestamp: pickString(obj, ["timestamp", "time"]),
  };
}

function tryParseDeckFromString(source: string): CardDeck | null {
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch !== "[" && ch !== "{") continue;
    const json = readBalancedJsonAt(source, i);
    if (!json) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      continue;
    }
    const extracted = extractSlidesArray(parsed);
    if (!extracted) continue;
    const total = extracted.items.length;
    if (total < 2) continue;
    const items = extracted.items.slice(0, CARD_MAX_SLIDES);
    const slides = items
      .map((item, idx) => coerceCardSlide(item, idx, Math.min(total, CARD_MAX_SLIDES)))
      .filter((item): item is CardSlide => item !== null);
    if (slides.length >= 2) {
      const title = extracted.title || slides[0]!.title || CARD_DEFAULT_TITLE;
      return { title, slides };
    }
  }
  return null;
}

/**
 * 把模型输出解析为一套卡片：容忍 `<think>` 思考段、```json 围栏、前后说明文字、
 * 纯数组或 `{slides/cards/items/data/deck/pages}` 包装，字段别名与缺省 kind 同 Sip。
 * 少于 2 张可用的卡片返回 null（不算卡片）。
 */
export function parseCardDeck(raw: string): CardDeck | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = stripReasoningAndFences(raw);
  return tryParseDeckFromString(cleaned) ?? tryParseDeckFromString(raw.trim());
}

/** 流式输出里卡片 JSON 还没闭合时（或带围栏刚开头）：先不把半截 JSON 当正文渲染。 */
export function isCardDeckPending(raw: string): boolean {
  if (!raw) return false;
  // 去掉闭合的 <think> 草稿，以及还没闭合的 <think> 段；模型常在正文前后带说明文字，也要容错。
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const unclosedThink = text.indexOf("<think>");
  if (unclosedThink >= 0) text = text.slice(0, unclosedThink);
  text = text.trim();
  if (!text) return false;
  if (parseCardDeck(text)) return false;
  return /"(?:slides|cards|items|deck|pages|bullets|kicker|kind)"\s*:/.test(text) || /\{\s*"title"\s*:/.test(text);
}

/* ── 文本度量与换行（KN 自写，按字宽近似，不依赖字体度量） ── */

const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
const CLOSING_PUNCT = "，。！？；：、）」』》】…,.!?;:)]}%";
const OPENING_PUNCT = "（「『《【([{";

function charUnits(ch: string): number {
  if (ch === " ") return 0.3;
  if (isFullwidthCjkPunct(ch)) return 1;
  if (CJK_RE.test(ch)) return 1;
  if (/[A-Z]/.test(ch)) return 0.66;
  if (/[a-z0-9]/.test(ch)) return 0.56;
  if ("ilI1.,:;'|!".includes(ch)) return 0.32;
  if ("MW@#%&".includes(ch)) return 0.9;
  return 0.58;
}

export function textWidthUnits(text: string): number {
  let width = 0;
  for (const ch of text) width += charUnits(ch);
  return width;
}

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let word = "";
  const flush = () => {
    if (word) {
      tokens.push(word);
      word = "";
    }
  };
  for (const ch of text) {
    if (ch === " ") {
      flush();
      tokens.push(" ");
    } else if (CJK_RE.test(ch) || isFullwidthCjkPunct(ch)) {
      flush();
      tokens.push(ch);
    } else {
      word += ch;
    }
  }
  flush();
  return tokens;
}

/** 按单位宽换行：CJK 逐字可断，拉丁按词；标点禁则（行首不留闭标点、行尾不留开标点）；超行用「…」。 */
export function wrapCardText(text: string, maxUnits: number, maxLines = 99): string[] {
  const limit = Math.max(1, maxUnits);
  const source = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (!source) return [];
  const lines: string[] = [];
  let current = "";
  let currentUnits = 0;
  const finishLine = () => {
    lines.push(current.trimEnd());
    current = "";
    currentUnits = 0;
  };
  for (const token of tokenize(source)) {
    if (token === " ") {
      if (!current) continue;
      if (currentUnits + 0.3 > limit) {
        finishLine();
        continue;
      }
      current += " ";
      currentUnits += 0.3;
      continue;
    }
    const tokenUnits = textWidthUnits(token);
    if (CLOSING_PUNCT.includes(token) && current) {
      current += token;
      currentUnits += tokenUnits;
      continue;
    }
    if (OPENING_PUNCT.includes(token) && currentUnits + tokenUnits > limit) {
      // 开标点不留在行尾：连同它一起换到下一行
      finishLine();
      current = token;
      currentUnits = tokenUnits;
      continue;
    }
    if (currentUnits + tokenUnits <= limit || !current) {
      if (!current && tokenUnits > limit) {
        // 单个超长词按字符硬切
        for (const ch of token) {
          const w = charUnits(ch);
          if (currentUnits + w > limit && current) finishLine();
          current += ch;
          currentUnits += w;
        }
        continue;
      }
      current += token;
      currentUnits += tokenUnits;
      continue;
    }
    finishLine();
    current = token;
    currentUnits = tokenUnits;
  }
  if (current.trim()) finishLine();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[kept.length - 1] ?? "";
  while (last && textWidthUnits(last + "…") > limit) last = last.slice(0, -1).trimEnd();
  kept[kept.length - 1] = `${last}…`;
  return kept;
}

/* ── 静态 SVG 渲染（KN 自写） ── */

export interface CardBrandOptions {
  brandMode?: CardBrandMode;
  brandText?: string;
}

export interface CardRenderOptions extends CardBrandOptions {
  ratio?: CardRatio | string;
  theme?: CardThemeId | string;
}

export interface CardSvg {
  svg: string;
  width: number;
  height: number;
  page: number;
  total: number;
  ratio: CardRatio;
  theme: CardThemeId;
  kind: CardSlideKind;
}

/** 页脚品牌：Sip `cards.rs:124-130 resolve_footer_brand` 的规则（hidden 空 / custom 自定义 / 默认套图标题）。 */
export function cardFooterBrand(deckTitle: string, mode: unknown = CARD_BRAND_DEFAULT, custom = ""): string {
  const brandMode = typeof mode === "string" ? mode.trim() : "";
  if (brandMode === "hidden") return "";
  if (brandMode === "custom") return formatCjkTypography(custom).slice(0, 28);
  return formatCjkTypography(deckTitle).slice(0, 28);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

let seqId = 0;
function nextId(prefix: string): string {
  seqId += 1;
  return `${prefix}-${seqId}`;
}

interface SvgWriter {
  parts: string[];
  add(fragment: string): void;
  text(value: string, x: number, y: number, opts: { size: number; fill: string; weight?: number; family: string; anchor?: "start" | "middle" | "end"; letterSpacing?: number }): void;
}

function createWriter(): SvgWriter {
  const parts: string[] = [];
  return {
    parts,
    add(fragment) {
      parts.push(fragment);
    },
    text(value, x, y, opts) {
      if (!value) return;
      const anchor = opts.anchor ?? "start";
      const weight = opts.weight ?? 400;
      const spacing = opts.letterSpacing ? ` letter-spacing="${opts.letterSpacing.toFixed(2)}"` : "";
      parts.push(
        `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${escapeXml(opts.family)}" font-size="${opts.size.toFixed(1)}" font-weight="${weight}" fill="${escapeXml(opts.fill)}" text-anchor="${anchor}"${spacing}>${escapeXml(value)}</text>`,
      );
    },
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 把一张卡片渲染成独立静态 SVG（宽高、比例、页码、主题都写在属性里，便于自检与导出）。 */
export function buildCardSvg(deck: CardDeck, index: number, options: CardRenderOptions = {}): CardSvg {
  const total = deck.slides.length;
  if (!total) throw new RangeError("卡片组是空的");
  const page = clamp(Math.trunc(index), 0, total - 1);
  const slide = deck.slides[page]!;
  const ratio = normalizedCardRatio(options.ratio);
  const dims = cardDimensions(ratio);
  const width = dims.width;
  const height = dims.height;
  const theme = cardTheme(options.theme);
  const u = Math.sqrt((width * height) / (1080 * 1440));
  const padX = Math.max(width * 0.085, u * 84);
  const padY = Math.max(height * 0.066, u * 82);
  const contentW = width - padX * 2;
  const brand = cardFooterBrand(deck.title, options.brandMode ?? CARD_BRAND_DEFAULT, options.brandText ?? "");
  const w = createWriter();
  const titleFont = theme.titleFont;
  const bodyFont = theme.bodyFont;
  const headerBaseline = padY + u * 26;
  const footerRuleY = height - padY - u * 36;
  const footerBaseline = height - padY - u * 6;
  const bottomLimit = footerRuleY - u * 22;

  w.add(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(`${deck.title} · 第 ${page + 1} 张`)}" data-ratio="${ratio}" data-theme="${theme.id}" data-kind="${slide.kind}" data-page="${page + 1}" data-total="${total}">`,
  );
  w.add(`<title>${escapeXml(`${slide.title || deck.title} · ${pad2(page + 1)} / ${pad2(total)}`)}</title>`);
  const gradId = nextId("card-bg");
  w.add(
    `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${escapeXml(theme.paper)}"/><stop offset="1" stop-color="${escapeXml(theme.panel)}"/></linearGradient></defs>`,
  );
  w.add(`<rect x="0" y="0" width="${width}" height="${height}" fill="url(#${gradId})"/>`);
  w.add(`<circle cx="${(width * 0.94).toFixed(1)}" cy="${(height * 0.06).toFixed(1)}" r="${(width * 0.3).toFixed(1)}" fill="${escapeXml(theme.accent)}" opacity="0.07"/>`);
  w.add(`<circle cx="${(width * 0.04).toFixed(1)}" cy="${(height * 0.96).toFixed(1)}" r="${(width * 0.22).toFixed(1)}" fill="${escapeXml(theme.accent)}" opacity="0.05"/>`);
  const inset = u * 30;
  w.add(
    `<rect x="${inset.toFixed(1)}" y="${inset.toFixed(1)}" width="${(width - inset * 2).toFixed(1)}" height="${(height - inset * 2).toFixed(1)}" rx="${(u * 38).toFixed(1)}" fill="none" stroke="${escapeXml(theme.rule)}" stroke-width="${(u * 2).toFixed(1)}"/>`,
  );

  // 顶部：眉标（或默认栏目名）+ 页码
  const kickerRaw = slide.kicker || (slide.kind === "cover" ? CARD_TAG : slide.kind === "summary" ? "要点回顾" : "核心要点");
  const kicker = formatCjkTypography(kickerRaw).slice(0, 18);
  w.add(`<rect x="${padX.toFixed(1)}" y="${(headerBaseline - u * 22).toFixed(1)}" width="${(u * 8).toFixed(1)}" height="${(u * 24).toFixed(1)}" rx="${(u * 4).toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
  w.text(kicker, padX + u * 22, headerBaseline, { size: u * 27, fill: theme.accent, weight: 700, family: bodyFont, letterSpacing: u * 1.5 });
  w.text(`${pad2(page + 1)} / ${pad2(total)}`, width - padX, headerBaseline, { size: u * 25, fill: theme.muted, weight: 600, family: bodyFont, anchor: "end", letterSpacing: u * 1.2 });

  let cursor = padY + u * 136;

  // 金句/引语：先自底向上占位，正文区避让它
  const quote = formatCjkTypography(slide.quote).slice(0, 120);
  let quoteTop: number | null = null;
  if (quote) {
    const quoteSize = u * (slide.kind === "cover" ? 40 : 38);
    const quotePadX = u * 46;
    const quoteLines = wrapCardText(quote, (contentW - quotePadX * 2 - u * 26) / quoteSize, slide.kind === "cover" ? 3 : 2);
    const lineH = quoteSize * 1.5;
    const boxH = quoteLines.length * lineH + u * 62;
    const boxBottom = bottomLimit - u * 26;
    const boxTop = boxBottom - boxH;
    quoteTop = boxTop;
    w.add(`<rect x="${padX.toFixed(1)}" y="${boxTop.toFixed(1)}" width="${contentW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="${(u * 24).toFixed(1)}" fill="${escapeXml(theme.panel)}" stroke="${escapeXml(theme.rule)}" stroke-width="${(u * 2).toFixed(1)}"/>`);
    w.add(`<rect x="${padX.toFixed(1)}" y="${(boxTop + u * 26).toFixed(1)}" width="${(u * 8).toFixed(1)}" height="${(boxH - u * 52).toFixed(1)}" rx="${(u * 4).toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
    const textStartY = boxTop + u * 42 + quoteSize;
    for (let i = 0; i < quoteLines.length; i += 1) {
      w.text(quoteLines[i]!, padX + quotePadX + u * 14, textStartY + i * lineH, { size: quoteSize, fill: theme.ink, weight: slide.kind === "summary" ? 700 : 600, family: titleFont });
    }
  }

  const bodyBottom = quoteTop !== null ? quoteTop - u * 40 : bottomLimit;

  if (slide.kind === "cover") {
    const titleText = formatCjkTypography(slide.title);
    const titleSize = u * (ratio === "16:9" ? 92 : 104);
    const titleLines = wrapCardText(titleText, contentW / titleSize, 4);
    const titleLineH = titleSize * 1.18;
    let y = cursor + titleSize;
    for (const line of titleLines) {
      w.text(line, padX, y, { size: titleSize, fill: theme.ink, weight: 800, family: titleFont });
      y += titleLineH;
    }
    const underlineY = y - titleLineH + titleSize * 0.36;
    w.add(`<rect x="${padX.toFixed(1)}" y="${underlineY.toFixed(1)}" width="${(u * 138).toFixed(1)}" height="${(u * 10).toFixed(1)}" rx="${(u * 5).toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
    cursor = underlineY + u * 54;

    const subtitle = formatCjkTypography(slide.subtitle);
    if (subtitle) {
      const size = u * 42;
      const lines = wrapCardText(subtitle, contentW / size, 3);
      for (const line of lines) {
        if (cursor + size * 1.4 > bodyBottom) break;
        w.text(line, padX, cursor + size, { size, fill: theme.muted, weight: 500, family: bodyFont });
        cursor += size * 1.42;
      }
      cursor += u * 34;
    }
    const bullets = slide.bullets.map((item) => formatCjkTypography(item)).filter(Boolean);
    const bulletSize = u * 33;
    let shown = 0;
    for (const item of bullets) {
      const lines = wrapCardText(item, (contentW - u * 42) / bulletSize, 2);
      const need = lines.length * bulletSize * 1.4 + u * 20;
      if (cursor + need > bodyBottom || shown >= 3) break;
      w.add(`<circle cx="${(padX + u * 10).toFixed(1)}" cy="${(cursor + bulletSize * 0.62).toFixed(1)}" r="${(u * 6).toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
      for (let i = 0; i < lines.length; i += 1) {
        w.text(lines[i]!, padX + u * 34, cursor + bulletSize + i * bulletSize * 1.4, { size: bulletSize, fill: theme.ink, weight: 500, family: bodyFont });
      }
      cursor += need;
      shown += 1;
    }
  } else {
    const titleSize = u * (slide.kind === "summary" ? 80 : 76);
    const titleWrapped = formatCjkTypography(slide.title);
    const titleLines = wrapCardText(titleWrapped, contentW / titleSize, 2);
    const titleLineH = titleSize * 1.18;
    let y = cursor + titleSize;
    for (const line of titleLines) {
      w.text(line, padX, y, { size: titleSize, fill: theme.ink, weight: 800, family: titleFont });
      y += titleLineH;
    }
    cursor = y - titleLineH + u * 24;
    w.add(`<rect x="${padX.toFixed(1)}" y="${cursor.toFixed(1)}" width="${(u * 86).toFixed(1)}" height="${(u * 8).toFixed(1)}" rx="${(u * 4).toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
    cursor += u * 30;

    const subtitle = formatCjkTypography(slide.subtitle);
    if (subtitle) {
      const size = u * 37;
      const lines = wrapCardText(subtitle, contentW / size, 2);
      for (const line of lines) {
        w.text(line, padX, cursor + size, { size, fill: theme.muted, weight: 500, family: bodyFont });
        cursor += size * 1.42;
      }
      cursor += u * 22;
    }

    const bullets = slide.bullets.map((item) => formatCjkTypography(item)).filter(Boolean);
    if (bullets.length) {
      const available = Math.max(u * 120, bodyBottom - cursor - u * 16);
      const badge = u * 26;
      const textIndent = u * 70;
      const candidates = [42, 40, 38, 36, 34, 32, 30];
      let chosen: { size: number; blocks: { lines: string[]; lineH: number }[]; total: number } | null = null;
      for (const base of candidates) {
        const size = u * base;
        const lineH = size * 1.42;
        const blocks = bullets.map((item) => ({ lines: wrapCardText(item, (contentW - textIndent) / size, 4), lineH }));
        const total = blocks.reduce((sum, block) => sum + block.lines.length * lineH + u * 26, 0);
        if (total <= available) {
          chosen = { size, blocks, total };
          break;
        }
      }
      let clip = false;
      if (!chosen) {
        const size = u * 28;
        const lineH = size * 1.38;
        const blocks = bullets.map((item) => ({ lines: wrapCardText(item, (contentW - textIndent) / size, 3), lineH }));
        chosen = { size, blocks, total: blocks.reduce((sum, block) => sum + block.lines.length * lineH + u * 22, 0) };
        clip = chosen.total > available;
      }
      const gap = u * (chosen.size >= u * 30 ? 26 : 22);
      for (let b = 0; b < chosen.blocks.length; b += 1) {
        const block = chosen.blocks[b]!;
        const blockH = block.lines.length * block.lineH + gap;
        if (cursor + blockH > bodyBottom + u * 2) {
          clip = true;
          break;
        }
        const badgeCx = padX + badge;
        const badgeCy = cursor + chosen.size * 0.62;
        w.add(`<circle cx="${badgeCx.toFixed(1)}" cy="${badgeCy.toFixed(1)}" r="${badge.toFixed(1)}" fill="${escapeXml(theme.accent)}"/>`);
        w.text(String(b + 1), badgeCx, badgeCy + u * 9.2, { size: u * 26, fill: theme.accentInk, weight: 700, family: bodyFont, anchor: "middle" });
        for (let i = 0; i < block.lines.length; i += 1) {
          w.text(block.lines[i]!, padX + textIndent, cursor + chosen.size + i * block.lineH, { size: chosen.size, fill: theme.ink, weight: 500, family: bodyFont });
        }
        cursor += blockH;
      }
      if (clip) {
        w.text("…", padX + textIndent, Math.min(cursor + chosen.size, bodyBottom), { size: chosen.size, fill: theme.muted, weight: 500, family: bodyFont });
      }
    }
  }

  // 底部：细线 + 品牌 + 时间戳
  w.add(`<line x1="${padX.toFixed(1)}" y1="${footerRuleY.toFixed(1)}" x2="${(width - padX).toFixed(1)}" y2="${footerRuleY.toFixed(1)}" stroke="${escapeXml(theme.rule)}" stroke-width="${(u * 2).toFixed(1)}"/>`);
  if (brand) {
    w.text(brand, padX, footerBaseline, { size: u * 23, fill: theme.muted, weight: 600, family: bodyFont, letterSpacing: u * 0.8 });
  }
  const timestamp = formatCjkTypography(slide.timestamp);
  if (timestamp) {
    w.text(timestamp, width - padX, footerBaseline, { size: u * 23, fill: theme.accent, weight: 700, family: bodyFont, anchor: "end" });
  } else {
    w.text(`${pad2(page + 1)}`, width - padX, footerBaseline, { size: u * 23, fill: theme.muted, weight: 600, family: bodyFont, anchor: "end" });
  }
  w.add("</svg>");
  return { svg: w.parts.join(""), width, height, page, total, ratio, theme: theme.id, kind: slide.kind };
}

export interface CardDeckSvgPage extends CardSvg {
  index: number;
  fileName: string;
}

/** 整套卡片逐页出 SVG（同一比例 / 主题 / 品牌）。 */
export function buildDeckSvgs(deck: CardDeck, options: CardRenderOptions = {}): CardDeckSvgPage[] {
  return deck.slides.map((slide, index) => {
    const shot = buildCardSvg(deck, index, options);
    return { ...shot, index, fileName: cardSlideFileName(index, slide.title) };
  });
}

/* ── 文件名与导出笔记 ── */

/** 清洗文件名片段：去掉 Windows 不允许的字符与控制字符，截断，空则用兜底名。 */
export function sanitizeCardFilePart(text: string, fallback = CARD_DEFAULT_TITLE, maxLength = 48): string {
  const cleaned = String(text ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  const clipped = [...cleaned].slice(0, maxLength).join("").trim().replace(/[. ]+$/g, "");
  return clipped || fallback;
}

export function cardDeckDirName(deckTitle: string): string {
  return sanitizeCardFilePart(deckTitle, CARD_DEFAULT_TITLE, 48);
}

export function cardSlideFileName(index: number, slideTitle: string): string {
  return `${pad2(index + 1)}-${sanitizeCardFilePart(slideTitle, "要点", 32)}.png`;
}

export function cardNoteFileName(deckTitle: string): string {
  return `${cardDeckDirName(deckTitle)}.md`;
}

export function cardDeckRelDir(deckTitle: string): string {
  return `${CARD_DIR}/${cardDeckDirName(deckTitle)}`;
}

export function cardSlideRelPath(deckTitle: string, index: number, slideTitle: string): string {
  return `${cardDeckRelDir(deckTitle)}/${cardSlideFileName(index, slideTitle)}`;
}

export function cardNoteRelPath(deckTitle: string): string {
  return `${cardDeckRelDir(deckTitle)}/${cardNoteFileName(deckTitle)}`;
}

/** 导出到库的伴随笔记：frontmatter 带「知识卡片」标签，列出每页要点并嵌入 PNG。 */
export function cardDeckMarkdown(deck: CardDeck, fileNames: string[], options: CardRenderOptions = {}): string {
  const theme = cardTheme(options.theme);
  const ratio = normalizedCardRatio(options.ratio);
  const lines: string[] = [
    "---",
    `title: ${cardDeckDirName(deck.title)}`,
    `tags: [${CARD_TAG}, 卡片]`,
    `ratio: "${ratio}"`,
    `theme: ${theme.label}`,
    "---",
    "",
    `# ${deck.title}`,
    "",
    `> ${deck.slides.length} 张知识卡片 · ${ratio} · ${theme.label}`,
    "",
  ];
  deck.slides.forEach((slide, index) => {
    const fileName = fileNames[index] ?? cardSlideFileName(index, slide.title);
    lines.push(`## ${pad2(index + 1)} · ${slide.title}`, "");
    if (slide.subtitle) lines.push(`*${slide.subtitle}*`, "");
    if (slide.bullets.length) {
      for (const bullet of slide.bullets) lines.push(`- ${bullet}`);
      lines.push("");
    }
    if (slide.quote) lines.push(`> ${slide.quote}`, "");
    lines.push(`![](${fileName})`, "");
  });
  return `${lines.join("\n").trimEnd()}\n`;
}

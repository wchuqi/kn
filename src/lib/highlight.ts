/**
 * 正文高亮笔（像纸质书上的荧光笔）：把选中的文字涂上一层底色。
 *
 * 存储格式是一段行内 HTML：`<mark class="kn-hl-yellow">文字</mark>`。
 * - 任何支持内联 HTML 的 Markdown 工具（博客的 rehype-raw、Typora、Obsidian…）都能读；
 * - `class` 只决定颜色，样式由 KN 与博客各自的主题 CSS 提供；
 * - 加粗等其它格式仍是普通 Markdown，可以和它叠加。
 */

export const HIGHLIGHT_COLORS = ["yellow", "red", "blue", "green", "purple"] as const;

export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = "yellow";

/** 工具条上的中文标签（也是 aria-label）。 */
export const HIGHLIGHT_LABELS: Record<HighlightColor, string> = {
  yellow: "黄色高亮",
  red: "红色高亮",
  blue: "蓝色高亮",
  green: "绿色高亮",
  purple: "紫色高亮",
};

export const HIGHLIGHT_CLASS_PREFIX = "kn-hl-";

export function isHighlightColor(raw: unknown): raw is HighlightColor {
  return typeof raw === "string" && (HIGHLIGHT_COLORS as readonly string[]).includes(raw);
}

/** 容错：未知 / 缺失的颜色一律当黄色。 */
export function highlightColor(raw: unknown): HighlightColor {
  return isHighlightColor(raw) ? raw : DEFAULT_HIGHLIGHT_COLOR;
}

export function highlightClass(color: HighlightColor): string {
  return `${HIGHLIGHT_CLASS_PREFIX}${color}`;
}

export function highlightOpenTag(color: HighlightColor): string {
  return `<mark class="${highlightClass(color)}">`;
}

export function highlightCloseTag(): string {
  return "</mark>";
}

const OPEN_TAG_RE = /^<mark(?:\s+class\s*=\s*(?:"([^"]*)"|'([^']*)'))?\s*>$/i;
const CLOSE_TAG_RE = /^<\/mark\s*>$/i;

/**
 * 识别「高亮开标签」：`<mark class="kn-hl-red">` 或裸 `<mark>`（当作黄色）。
 * 不是高亮开标签就返回 null。class 里没有 `kn-hl-*` 的 `<mark class="其它">` 仍按黄色处理，
 * 这样外部写来的普通 `<mark>` 也能在 KN 里直接编辑。
 */
export function parseHighlightOpenTag(raw: unknown): HighlightColor | null {
  if (typeof raw !== "string") return null;
  const match = raw.trim().match(OPEN_TAG_RE);
  if (!match) return null;
  const classes = (match[1] ?? match[2] ?? "").split(/\s+/).filter(Boolean);
  for (const token of classes) {
    if (!token.startsWith(HIGHLIGHT_CLASS_PREFIX)) continue;
    const color = token.slice(HIGHLIGHT_CLASS_PREFIX.length);
    if (isHighlightColor(color)) return color;
  }
  return DEFAULT_HIGHLIGHT_COLOR;
}

export function isHighlightCloseTag(raw: unknown): boolean {
  return typeof raw === "string" && CLOSE_TAG_RE.test(raw.trim());
}

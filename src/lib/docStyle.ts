/**
 * 正文排版：字号、行距、字重、标题字重、表格对齐。
 *
 * 数值写成 `<html>` 上的 CSS 变量，`App.css` 里编辑区的规则读这些变量，
 * 所以定制排版不用改代码；值存在设置文件的 `docStyle` 字段里（跟库无关）。
 * 默认写作档是 15px / 1.75 / 400 / 400 / 左对齐：比旧默认的 16px 小一号，
 * 配合默认收起文件树、左边常显大纲，把注意力留给正文；标题字重 Crepe 原样是
 * 400，别想当然写成 700（那样默认观感就变了）。想回到旧观感选「标准」16px。
 */

export type TableAlign = "left" | "center" | "right";

/** 纸色：写作面的底色洗染，明暗各一套值（ArcMD style.json 的纸色预设）。 */
export type DocPaper = "none" | "warm" | "sepia" | "sage" | "slate";

export interface DocStyle {
  /** 正文字号（px）。标题字号是它的 em 倍数，会跟着一起缩放。 */
  size: number;
  /** 行距倍数。 */
  leading: number;
  /** 正文字重。 */
  weight: number;
  /** 标题字重（h1–h6）。 */
  headingWeight: number;
  /** 表格单元格水平对齐；markdown 里写了 `:---:` 的列仍按列自己的对齐。 */
  tableAlign: TableAlign;
  /** 表头字重（Crepe 原样是 600）。 */
  tableHeaderWeight: number;
  /** 纸色：写作面的底色。 */
  paper: DocPaper;
}

export const DOC_STYLE_LIMITS = {
  size: [14, 20],
  leading: [1.4, 2.1],
  weight: [300, 600],
  headingWeight: [400, 700],
  tableHeaderWeight: [400, 700],
} as const;

export const DEFAULT_DOC_STYLE: DocStyle = {
  size: 15,
  leading: 1.75,
  weight: 400,
  headingWeight: 400,
  tableAlign: "left",
  tableHeaderWeight: 600,
  paper: "none",
};

/** 三档预设只动字号和行距：字重、对齐是个人口味，切预设不该被顺手改掉。 */
export const DOC_STYLE_PRESETS: { id: string; label: string; size: number; leading: number }[] = [
  { id: "compact", label: "紧凑", size: 14, leading: 1.55 },
  { id: "standard", label: "标准", size: 15, leading: 1.75 },
  { id: "relaxed", label: "宽松", size: 17, leading: 1.95 },
];

export const TABLE_ALIGNS: { id: TableAlign; label: string }[] = [
  { id: "left", label: "左" },
  { id: "center", label: "中" },
  { id: "right", label: "右" },
];

/** 一套纸的四支色：纸、正文、标题、次要文字（普通引用块用）。 */
export interface DocPaperColors {
  paper: string;
  ink: string;
  heading: string;
  muted: string;
}

/**
 * 纸色预设：四个预设的纸色与文字色照 ArcMD `prefs/style.go:426-580` 的
 * `BuiltinPaperStyle` 原样搬（Light/Dark 两套），不是我们自己挑的；
 * 「不染色」保持透明 + inherit，所以选「无」还是原来的云母外观，一个像素都不差。
 */
export const DOC_PAPERS: {
  id: DocPaper;
  label: string;
  light: DocPaperColors;
  dark: DocPaperColors;
}[] = [
  {
    id: "none",
    label: "不染色",
    light: { paper: "transparent", ink: "inherit", heading: "inherit", muted: "inherit" },
    dark: { paper: "transparent", ink: "inherit", heading: "inherit", muted: "inherit" },
  },
  {
    id: "warm",
    label: "暖白",
    light: { paper: "#FAF8F3", ink: "#26231E", heading: "#1D1A15", muted: "#6E675E" },
    dark: { paper: "#23201C", ink: "#EAE4DA", heading: "#F3EEE6", muted: "#A69E93" },
  },
  {
    id: "sepia",
    label: "米黄",
    light: { paper: "#F4ECD8", ink: "#2F261D", heading: "#231B13", muted: "#756757" },
    dark: { paper: "#262019", ink: "#E6DAC6", heading: "#EFE5D4", muted: "#A69780" },
  },
  {
    id: "sage",
    label: "豆绿",
    light: { paper: "#F2F6F2", ink: "#1E2822", heading: "#16201A", muted: "#5D6E63" },
    dark: { paper: "#1B221E", ink: "#DFE8E2", heading: "#EAF2ED", muted: "#96A69B" },
  },
  {
    id: "slate",
    label: "青灰",
    light: { paper: "#F4F6F9", ink: "#1E2430", heading: "#151A24", muted: "#5E6778" },
    dark: { paper: "#1B1F27", ink: "#E1E6F0", heading: "#ECF0F8", muted: "#98A2B3" },
  },
];

function clampNumber(
  value: unknown,
  [min, max]: readonly [number, number],
  fallback: number,
): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function isTableAlign(value: unknown): value is TableAlign {
  return value === "left" || value === "center" || value === "right";
}

export function isDocPaper(value: unknown): value is DocPaper {
  return DOC_PAPERS.some((paper) => paper.id === value);
}

export function isDocStyle(value: unknown): value is Partial<DocStyle> {
  return typeof value === "object" && value !== null;
}

/**
 * 升级迁移（设置文件没有另存版本号，按整组值认旧出厂档）：
 * v1 的出厂排版是 16px / 1.75 / 400 / 400 / 左 / 600 / 不染色。组里只要有一项
 * 被用户动过，就原样保留——旧「紧凑」15/1.55、旧「宽松」17/1.95 都照旧。
 * 旧「标准」预设与新出厂档数值相同的这一组无法区分，跟随新默认变小。
 */
export function migrateDocStyle(value: Partial<DocStyle>): Partial<DocStyle> {
  const legacyDefault =
    value.size === 16 &&
    value.leading === 1.75 &&
    (value.weight === undefined || value.weight === 400) &&
    (value.headingWeight === undefined || value.headingWeight === 400) &&
    (value.tableAlign === undefined || value.tableAlign === "left") &&
    (value.tableHeaderWeight === undefined || value.tableHeaderWeight === 600) &&
    (value.paper === undefined || value.paper === "none");
  return legacyDefault ? { ...value, size: DEFAULT_DOC_STYLE.size, leading: DEFAULT_DOC_STYLE.leading } : value;
}

/** 设置文件里读出来的东西一律过一遍这里：缺项补齐、越界夹回、坏值丢掉。 */
export function clampDocStyle(value: Partial<DocStyle> | null | undefined): DocStyle {
  const raw = value ?? {};
  return {
    size: clampNumber(raw.size, DOC_STYLE_LIMITS.size, DEFAULT_DOC_STYLE.size),
    leading: clampNumber(raw.leading, DOC_STYLE_LIMITS.leading, DEFAULT_DOC_STYLE.leading),
    weight: clampNumber(raw.weight, DOC_STYLE_LIMITS.weight, DEFAULT_DOC_STYLE.weight),
    headingWeight: clampNumber(
      raw.headingWeight,
      DOC_STYLE_LIMITS.headingWeight,
      DEFAULT_DOC_STYLE.headingWeight,
    ),
    tableAlign: isTableAlign(raw.tableAlign) ? raw.tableAlign : DEFAULT_DOC_STYLE.tableAlign,
    tableHeaderWeight: clampNumber(
      raw.tableHeaderWeight,
      DOC_STYLE_LIMITS.tableHeaderWeight,
      DEFAULT_DOC_STYLE.tableHeaderWeight,
    ),
    paper: isDocPaper(raw.paper) ? raw.paper : DEFAULT_DOC_STYLE.paper,
  };
}

/** 把排版写成 CSS 变量；`App.css` 里编辑区只认这几个变量。 */
export function applyDocStyle(docStyle: DocStyle): void {
  const root = document.documentElement;
  root.style.setProperty("--kn-doc-size", `${docStyle.size}px`);
  root.style.setProperty("--kn-doc-leading", String(docStyle.leading));
  root.style.setProperty("--kn-doc-weight", String(docStyle.weight));
  root.style.setProperty("--kn-doc-heading-weight", String(docStyle.headingWeight));
  root.style.setProperty("--kn-doc-table-align", docStyle.tableAlign);
  root.style.setProperty("--kn-doc-table-header-weight", String(docStyle.tableHeaderWeight));
  const paper = DOC_PAPERS.find((item) => item.id === docStyle.paper) ?? DOC_PAPERS[0];
  root.style.setProperty("--kn-doc-paper-light", paper.light.paper);
  root.style.setProperty("--kn-doc-paper-dark", paper.dark.paper);
  root.style.setProperty("--kn-doc-ink-light", paper.light.ink);
  root.style.setProperty("--kn-doc-ink-dark", paper.dark.ink);
  root.style.setProperty("--kn-doc-muted-light", paper.light.muted);
  root.style.setProperty("--kn-doc-muted-dark", paper.dark.muted);
  root.style.setProperty("--kn-doc-heading-light", paper.light.heading);
  root.style.setProperty("--kn-doc-heading-dark", paper.dark.heading);
}

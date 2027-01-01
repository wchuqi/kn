// 思维导图与 SVG Artifact（PLAN §144）
// parseMindMapMarkdown / splitArtifactSegments 的围栏识别与流式截尾规则改写自 Sip
// src/utils/aiArtifacts.ts:79-233,426-640（AGPL-3.0，见 third_party/sip/README.md）；
// 布局、清洗、导出为 KN 自写。纯函数：不碰 DOM，Node 里可以直接 import 做自检。

export type ArtifactKind = "mindmap" | "svg";

export interface MindMapNode {
  label: string;
  children: MindMapNode[];
}

export interface MindMapRoot extends MindMapNode {
  nodeCount: number;
  branchCount: number;
}

export interface ArtifactPalette {
  paper: string;
  card: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  accentText: string;
}

export const ARTIFACT_PALETTE_LIGHT: ArtifactPalette = {
  paper: "#f7f5f0",
  card: "#ffffff",
  ink: "#1c1c1c",
  muted: "#666666",
  border: "rgba(0, 0, 0, 0.12)",
  accent: "#0f6cbd",
  accentText: "#ffffff",
};

export const ARTIFACT_PALETTE_DARK: ArtifactPalette = {
  paper: "#1e1e1e",
  card: "#2b2b2b",
  ink: "#f0f0f0",
  muted: "#a8a8a8",
  border: "rgba(255, 255, 255, 0.14)",
  accent: "#60cdff",
  accentText: "#0b1418",
};

export const ARTIFACT_BRANCH_COLORS_LIGHT = ["#D4631E", "#2D7A56", "#2E67A0", "#B07518", "#7E4B8E", "#237882"];
export const ARTIFACT_BRANCH_COLORS_DARK = ["#F08C4B", "#52B788", "#68A6E8", "#E6B450", "#C586D6", "#4EC0C6"];

export const ARTIFACT_DIR = "图形";
export const ARTIFACT_MAX_NODES = 200;
export const ARTIFACT_SVG_MAX_CHARS = 200_000;
export const ARTIFACT_FENCE_LANGS = ["mindmap", "markmap", "svg"] as const;

export interface ArtifactPrompt {
  id: "mindmap" | "svg";
  label: string;
  ask: string;
}

export const ARTIFACT_PROMPTS: ArtifactPrompt[] = [
  {
    id: "mindmap",
    label: "思维导图",
    ask: "把这篇内容整理成思维导图：只输出一个 ```mindmap 代码块，用 # 写中心主题、## 写 3～6 个分支、### 写每个分支的 2～4 个要点，不要输出别的文字。",
  },
  {
    id: "svg",
    label: "画成图",
    ask: "把这篇内容画成一张简洁的 SVG 图解：只输出一个 ```svg 代码块，包含 <svg viewBox=\"0 0 800 450\">、标题、几个带文字的方框和箭头，不要用脚本或外部资源。",
  },
];

export function artifactKindLabel(kind: ArtifactKind): string {
  return kind === "mindmap" ? "思维导图" : "SVG 图解";
}

/* ── 思维导图解析 ─────────────────────────────────────────── */

function cleanNodeLabel(raw: string): string {
  let s = raw.trim();
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\]/g, "");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > 80) s = `${s.slice(0, 79)}…`;
  return s;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const LIST_RE = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+)$/;

/**
 * 把 ```mindmap 代码块解析成单根树：
 * - `#` 是中心主题，`##` 是分支，`###` 及更深是子要点；
 * - 没有 `#` 时，`-` / `*` / `+` / `1.` 缩进列表的第一项当根；
 * - 多个顶层 `#` 时用「核心脉络」当根；
 * - 什么都没有时根是「思维导图」。
 */
export function parseMindMapMarkdown(raw: string): MindMapRoot {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const root: MindMapRoot = { label: "思维导图", children: [], nodeCount: 1, branchCount: 0 };
  let count = 1;
  const add = (parent: MindMapNode, label: string): MindMapNode | null => {
    if (count >= ARTIFACT_MAX_NODES) return null;
    const node: MindMapNode = { label, children: [] };
    parent.children.push(node);
    count += 1;
    return node;
  };

  const topCount = lines.filter((line) => /^#\s+/.test(line.trim())).length;
  const hasHeading = lines.some((line) => HEADING_RE.test(line.trim()));
  const hasList = lines.some((line) => LIST_RE.test(line));

  if (hasHeading) {
    if (topCount > 1) root.label = "核心脉络";
    const stack: { level: number; node: MindMapNode }[] = [];
    let lastHeading: MindMapNode | null = null;
    let listStack: { indent: number; node: MindMapNode }[] = [];
    for (const rawLine of lines) {
      const line = rawLine.replace(/\t/g, "  ");
      if (!line.trim() || /^\s*```/.test(line)) continue;
      const hm = line.trim().match(HEADING_RE);
      if (hm) {
        const level = hm[1].length - 1;
        const label = cleanNodeLabel(hm[2]);
        if (!label) continue;
        let node: MindMapNode | null;
        if (level === 0) {
          if (topCount === 1 && stack.length === 0) {
            root.label = label;
            node = root;
          } else {
            node = add(root, label);
          }
        } else {
          while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
          const parent = stack.length ? stack[stack.length - 1].node : root;
          node = add(parent, label);
        }
        if (node) {
          stack.push({ level, node });
          lastHeading = node;
        }
        listStack = [];
        continue;
      }
      const lm = line.match(LIST_RE);
      if (lm && lastHeading) {
        const indent = lm[1].length;
        const label = cleanNodeLabel(lm[2]);
        if (!label) continue;
        while (listStack.length && listStack[listStack.length - 1].indent >= indent) listStack.pop();
        const parent = listStack.length ? listStack[listStack.length - 1].node : lastHeading;
        const node = add(parent, label);
        if (node) listStack.push({ indent, node });
      }
    }
  } else if (hasList) {
    const stack: { indent: number; node: MindMapNode }[] = [];
    let first = true;
    for (const rawLine of lines) {
      const line = rawLine.replace(/\t/g, "  ");
      const lm = line.match(LIST_RE);
      if (!lm) continue;
      const indent = lm[1].length;
      const label = cleanNodeLabel(lm[2]);
      if (!label) continue;
      if (first) {
        root.label = label;
        stack.push({ indent, node: root });
        first = false;
        continue;
      }
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
      const parent = stack[stack.length - 1].node;
      const node = add(parent, label);
      if (node) stack.push({ indent, node });
    }
  } else {
    for (const rawLine of lines) {
      const label = cleanNodeLabel(rawLine);
      if (!label) continue;
      add(root, label);
    }
  }

  root.nodeCount = count;
  root.branchCount = root.children.length;
  return root;
}

/* ── 思维导图 SVG 布局 ────────────────────────────────────── */

const MINDMAP_GAP_X = 56;
const MINDMAP_GAP_Y = 14;
const MINDMAP_PADDING = 24;

interface NodeStyle {
  fontSize: number;
  maxW: number;
  padX: number;
  padY: number;
  rx: number;
}

function nodeStyle(depth: number): NodeStyle {
  if (depth === 0) return { fontSize: 18, maxW: 240, padX: 20, padY: 12, rx: 14 };
  if (depth === 1) return { fontSize: 14.5, maxW: 230, padX: 14, padY: 8, rx: 10 };
  return { fontSize: 13, maxW: 280, padX: 11, padY: 6, rx: 8 };
}

function charWidth(ch: string, fontSize: number): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return fontSize;
  if (ch === " ") return fontSize * 0.3;
  if (/[A-Z]/.test(ch)) return fontSize * 0.66;
  if (/[ilI.,:;'|!]/.test(ch)) return fontSize * 0.32;
  return fontSize * 0.56;
}

function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch, fontSize);
  return width;
}

function wrapLabel(label: string, fontSize: number, maxTextWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  let currentWidth = 0;
  for (const ch of label) {
    const width = charWidth(ch, fontSize);
    if (current && currentWidth + width > maxTextWidth) {
      lines.push(current);
      current = "";
      currentWidth = 0;
    }
    current += ch;
    currentWidth += width;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

interface LayoutNode {
  node: MindMapNode;
  depth: number;
  branch: number;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  style: NodeStyle;
  lineH: number;
  subtreeH: number;
  children: LayoutNode[];
}

function measureNode(node: MindMapNode, depth: number, branch: number): LayoutNode {
  const style = nodeStyle(depth);
  const lineH = Math.round(style.fontSize * 1.48);
  const lines = wrapLabel(node.label, style.fontSize, style.maxW - style.padX * 2);
  const textW = Math.max(...lines.map((line) => textWidth(line, style.fontSize)), 0);
  const w = Math.min(style.maxW, Math.ceil(textW) + style.padX * 2);
  const h = lines.length * lineH + style.padY * 2;
  const layout: LayoutNode = {
    node,
    depth,
    branch,
    x: 0,
    y: 0,
    w,
    h,
    lines,
    style,
    lineH,
    subtreeH: h,
    children: [],
  };
  layout.children = node.children.map((child, index) => measureNode(child, depth + 1, depth === 0 ? index : branch));
  return layout;
}

function computeSubtreeHeights(layout: LayoutNode): number {
  if (layout.children.length === 0) {
    layout.subtreeH = layout.h;
    return layout.subtreeH;
  }
  const childrenH =
    layout.children.reduce((sum, child) => sum + computeSubtreeHeights(child), 0) +
    MINDMAP_GAP_Y * (layout.children.length - 1);
  layout.subtreeH = Math.max(layout.h, childrenH);
  return layout.subtreeH;
}

function placeNode(layout: LayoutNode, x: number, top: number): void {
  layout.x = x;
  layout.y = top + (layout.subtreeH - layout.h) / 2;
  if (layout.children.length === 0) return;
  const childrenH =
    layout.children.reduce((sum, child) => sum + child.subtreeH, 0) +
    MINDMAP_GAP_Y * (layout.children.length - 1);
  let cursor = top + (layout.subtreeH - childrenH) / 2;
  for (const child of layout.children) {
    placeNode(child, x + layout.w + MINDMAP_GAP_X, cursor);
    cursor += child.subtreeH + MINDMAP_GAP_Y;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface MindMapSvgOptions {
  palette?: ArtifactPalette;
  dark?: boolean;
}

/** 把思维导图树排成一张静态 SVG（左根右枝，贝塞尔连线，按分支上色）。 */
export function buildMindMapSvg(root: MindMapRoot, opts: MindMapSvgOptions = {}): string {
  const dark = opts.dark ?? false;
  const palette = opts.palette ?? (dark ? ARTIFACT_PALETTE_DARK : ARTIFACT_PALETTE_LIGHT);
  const branchColors = dark ? ARTIFACT_BRANCH_COLORS_DARK : ARTIFACT_BRANCH_COLORS_LIGHT;
  const layout = measureNode(root, 0, 0);
  computeSubtreeHeights(layout);
  placeNode(layout, MINDMAP_PADDING, MINDMAP_PADDING);

  const nodes: LayoutNode[] = [];
  const walk = (item: LayoutNode): void => {
    nodes.push(item);
    for (const child of item.children) walk(child);
  };
  walk(layout);

  const width = Math.ceil(Math.max(...nodes.map((item) => item.x + item.w)) + MINDMAP_PADDING);
  const height = Math.ceil(layout.subtreeH + MINDMAP_PADDING * 2);
  const edgeOpacity = dark ? 0.72 : 0.62;
  const branchColor = (branch: number): string => branchColors[branch % branchColors.length] ?? palette.accent;

  const edges: string[] = [];
  const drawEdges = (item: LayoutNode): void => {
    for (const child of item.children) {
      const x1 = item.x + item.w;
      const y1 = item.y + item.h / 2;
      const x2 = child.x;
      const y2 = child.y + child.h / 2;
      const dx = (x2 - x1) * 0.52;
      const color = branchColor(child.branch);
      const strokeWidth = item.depth === 0 ? 2.4 : 1.75;
      edges.push(
        `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-opacity="${edgeOpacity}" stroke-linecap="round"/>`,
      );
      drawEdges(child);
    }
  };
  drawEdges(layout);

  const shapes: string[] = [];
  for (const item of nodes) {
    const color = branchColor(item.branch);
    let fill: string;
    let stroke: string;
    let strokeWidth: number;
    let textFill: string;
    let weight = 400;
    if (item.depth === 0) {
      fill = palette.accent;
      stroke = "none";
      strokeWidth = 0;
      textFill = palette.accentText;
      weight = 600;
    } else if (item.depth === 1) {
      fill = palette.card;
      stroke = color;
      strokeWidth = 1.5;
      textFill = palette.ink;
      weight = 600;
    } else {
      fill = dark ? "rgba(255, 255, 255, 0.035)" : "rgba(0, 0, 0, 0.025)";
      stroke = palette.border;
      strokeWidth = 1;
      textFill = palette.ink;
    }
    const cx = item.x + item.w / 2;
    const blockH = item.lines.length * item.lineH;
    const textTop = item.y + (item.h - blockH) / 2;
    const tspans = item.lines
      .map(
        (line, index) =>
          `<tspan x="${cx.toFixed(1)}" y="${(textTop + item.lineH * index + item.lineH / 2).toFixed(1)}">${escapeXml(line)}</tspan>`,
      )
      .join("");
    shapes.push(
      `<g data-depth="${item.depth}"><rect x="${item.x.toFixed(1)}" y="${item.y.toFixed(1)}" width="${item.w.toFixed(1)}" height="${item.h.toFixed(1)}" rx="${item.style.rx}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/><text text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans, sans-serif" font-size="${item.style.fontSize}" font-weight="${weight}" fill="${textFill}">${tspans}</text></g>`,
    );
  }

  const title = escapeXml(root.label || "思维导图");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${palette.paper}"/>`,
    ...edges,
    ...shapes,
    `</svg>`,
  ].join("");
}

export function buildMindMapSvgFromMarkdown(raw: string, opts: MindMapSvgOptions = {}): string {
  return buildMindMapSvg(parseMindMapMarkdown(raw), opts);
}

/* ── SVG 清洗与导出 ───────────────────────────────────────── */

const DANGEROUS_TAGS =
  "script|foreignObject|iframe|embed|object|link|meta|base|form|input|textarea|select|button|audio|video|canvas";

/** 清洗模型给的 SVG：去掉脚本、事件属性、javascript: 链接与外部样式引用，只留静态图形。 */
export function sanitizeSvg(raw: string): string {
  let s = raw.replace(/\r\n?/g, "\n");
  if (s.length > ARTIFACT_SVG_MAX_CHARS) s = s.slice(0, ARTIFACT_SVG_MAX_CHARS);
  s = s.replace(/<\?xml[\s\S]*?\?>/gi, "").replace(/<!DOCTYPE[\s\S]*?>/gi, "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(new RegExp(`<(${DANGEROUS_TAGS})\\b[\\s\\S]*?<\\/\\1\\s*>`, "gi"), "");
  s = s.replace(new RegExp(`<(${DANGEROUS_TAGS})\\b[^>]*\\/?>`, "gi"), "");
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  s = s.replace(/\s(?:href|xlink:href|src)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi, "");
  s = s.replace(/javascript:/gi, "");
  s = s.replace(/url\(\s*['"]?\s*(?:https?:|data:text\/html|javascript:)[^)]*\)/gi, "none");
  if (!/<svg[\s>]/i.test(s)) return "";
  return s.trim();
}

/** 导出用的独立 SVG 文件内容：补上 xmlns 与 XML 声明。 */
export function buildSvgExport(svgCode: string): string {
  const clean = sanitizeSvg(svgCode);
  if (!clean) return "";
  let out = clean;
  const head = out.slice(0, out.indexOf(">") + 1);
  if (!/xmlns\s*=/.test(head)) out = out.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${out}\n`;
}

/* ── 回复分段（围栏代码块 → Artifact） ────────────────────── */

export interface Artifact {
  kind: ArtifactKind;
  code: string;
  title: string;
  closed: boolean;
  index: number;
}

export interface TextSegment {
  kind: "text";
  content: string;
}

export interface ArtifactSegment {
  kind: "artifact";
  artifact: Artifact;
}

export type ArtifactSegmentKind = TextSegment | ArtifactSegment;

export function artifactTitle(kind: ArtifactKind, code: string): string {
  if (kind === "mindmap") {
    const root = parseMindMapMarkdown(code);
    return root.label || "思维导图";
  }
  const match = code.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = match ? match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
  return title || "矢量图解";
}

function isArtifactLang(lang: string): ArtifactKind | null {
  const lower = lang.toLowerCase();
  if (lower === "mindmap" || lower === "markmap") return "mindmap";
  if (lower === "svg") return "svg";
  return null;
}

/**
 * 把 AI 回复切成文本段与 Artifact 段：
 * - ```mindmap / ```markmap → 思维导图；```svg → SVG 图解；
 * - 流式时未闭合的围栏也先出 Artifact，并藏起半截的围栏头；
 * - 普通代码块原样留在文本里。
 */
export function splitArtifactSegments(markdown: string, isStreaming = false): ArtifactSegmentKind[] {
  if (!markdown) return [];
  let src = markdown.replace(/\r\n?/g, "\n");

  if (isStreaming) {
    const lastNl = src.lastIndexOf("\n");
    const tail = src.slice(lastNl + 1);
    if (
      tail.length > 0 &&
      tail.length < 32 &&
      /^[ \t]{0,3}(?:`{1,3}|~{1,3})(?:[a-zA-Z0-9_:-]*(?:[ \t]+[a-zA-Z0-9_:-]*)?)?$/.test(tail)
    ) {
      const trimmed = tail.trimStart();
      if (
        trimmed === "`" ||
        trimmed === "``" ||
        trimmed === "```" ||
        trimmed === "~" ||
        trimmed === "~~" ||
        trimmed === "~~~" ||
        /^(`{3,}|~{3,})(?:m|mi|min|mind|mark|ma|s|sv|svg)/i.test(trimmed)
      ) {
        src = src.slice(0, lastNl + 1);
      }
    }
  }

  if (!src.includes("```") && !src.includes("~~~")) {
    const content = src.trim();
    return content ? [{ kind: "text", content }] : [];
  }

  const segments: ArtifactSegmentKind[] = [];
  const fenceOpenRe = /^([ \t]{0,3})(`{3,}|~{3,})([a-zA-Z0-9_:-]*)([^\n]*)\n/gm;
  let cursor = 0;
  let artifactIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceOpenRe.exec(src)) !== null) {
    const fenceStart = match.index;
    const fenceToken = match[2] || "```";
    const fenceChar = fenceToken[0] === "~" ? "~" : "`";
    const rawLang = (match[3] || "").toLowerCase();
    const contentStart = fenceOpenRe.lastIndex;

    const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceToken.length},}[ \\t]*$`, "gm");
    closeRe.lastIndex = contentStart;
    const closeMatch = closeRe.exec(src);
    const closed = closeMatch !== null;
    const contentEnd = closed ? closeMatch.index : src.length;
    const blockEnd = closed ? closeMatch.index + closeMatch[0].length : src.length;
    const code = src.slice(contentStart, contentEnd);

    const kind = isArtifactLang(rawLang);
    if (!kind) {
      fenceOpenRe.lastIndex = blockEnd;
      continue;
    }

    const trimmedCode = code.trim();
    if (kind === "mindmap") {
      if (!trimmedCode) {
        fenceOpenRe.lastIndex = blockEnd;
        continue;
      }
    } else if (!/<svg[\s>]/i.test(code) && (closed || !isStreaming)) {
      fenceOpenRe.lastIndex = blockEnd;
      continue;
    }

    if (fenceStart > cursor) {
      const before = src.slice(cursor, fenceStart).trim();
      if (before) segments.push({ kind: "text", content: before });
    }
    segments.push({
      kind: "artifact",
      artifact: {
        kind,
        code: trimmedCode,
        title: artifactTitle(kind, trimmedCode),
        closed,
        index: artifactIdx,
      },
    });
    artifactIdx += 1;
    cursor = blockEnd;
    fenceOpenRe.lastIndex = blockEnd;
  }

  if (cursor < src.length) {
    const rest = src.slice(cursor).trim();
    if (rest) segments.push({ kind: "text", content: rest });
  }
  return segments;
}

export function hasArtifacts(markdown: string, isStreaming = false): boolean {
  return splitArtifactSegments(markdown, isStreaming).some((segment) => segment.kind === "artifact");
}

/** 给界面渲染用的 SVG：思维导图现算，SVG 先清洗。 */
export function artifactSvg(artifact: Artifact, opts: MindMapSvgOptions = {}): string {
  if (artifact.kind === "mindmap") return buildMindMapSvgFromMarkdown(artifact.code, opts);
  return sanitizeSvg(artifact.code);
}

/* ── 导出到库里的「图形/」目录 ────────────────────────────── */

export function artifactFileName(title: string, kind: ArtifactKind): string {
  const base =
    (title || "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || (kind === "mindmap" ? "思维导图" : "矢量图解");
  return `${base}.svg`;
}

export function artifactRelPath(title: string, kind: ArtifactKind): string {
  return `${ARTIFACT_DIR}/${artifactFileName(title, kind)}`;
}

export function artifactNotePath(vault: string, title: string, kind: ArtifactKind): string {
  const root = vault.replace(/[\\/]+$/, "");
  return `${root}/${artifactRelPath(title, kind)}`;
}

/** 导出文件内容：思维导图现算静态 SVG，SVG 图解清洗后补 XML 声明。 */
export function artifactExportContent(artifact: Artifact, opts: MindMapSvgOptions = {}): string {
  if (artifact.kind === "mindmap") {
    return `<?xml version="1.0" encoding="UTF-8"?>\n${buildMindMapSvgFromMarkdown(artifact.code, opts)}\n`;
  }
  return buildSvgExport(artifact.code);
}

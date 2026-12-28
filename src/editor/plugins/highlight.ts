import { editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $markSchema } from "@milkdown/kit/utils";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_LABELS,
  highlightClass,
  highlightColor,
  highlightOpenTag,
  isHighlightCloseTag,
  isHighlightColor,
  parseHighlightOpenTag,
  type HighlightColor,
} from "../../lib/highlight";

/**
 * 正文高亮笔：把选中的文字涂成半透明底色，像纸质书上的荧光笔。
 *
 * 文档里存的是行内 HTML `<mark class="kn-hl-yellow">文字</mark>`（格式说明见
 * `src/lib/highlight.ts`）。编辑器里它是一枚真正的 ProseMirror mark：
 * - 读入时 remark 插件把一对 `<mark …>` / `</mark>` 的 html 节点折成 `knHighlight`，
 *   由 `parseMarkdown` 变成 mark，所以不会在正文里看到一堆 HTML 源码；
 * - 写出时 `toMarkdown` 把它还原成同一个标签，`stringifyHighlight` 负责包住子节点；
 * - Crepe 选区的格式工具条通过 `highlightToolbar` 多出一组五个颜色圆点。
 */

interface MdastNode {
  type: string;
  value?: string;
  color?: unknown;
  children?: MdastNode[];
  [key: string]: unknown;
}

/** 把 children 数组里成对的 `<mark …>` … `</mark>` 折成 `knHighlight` 节点。 */
function transformChildren(children: MdastNode[]): void {
  let i = 0;
  while (i < children.length) {
    const child = children[i];
    if (child.type === "html") {
      const color = parseHighlightOpenTag(child.value);
      if (color) {
        // 支持嵌套：数到配对的 `</mark>` 为止，没配对就原样留着当普通 HTML。
        let depth = 1;
        let close = -1;
        for (let j = i + 1; j < children.length; j += 1) {
          const node = children[j];
          if (node.type !== "html") continue;
          if (parseHighlightOpenTag(node.value)) depth += 1;
          else if (isHighlightCloseTag(node.value)) {
            depth -= 1;
            if (depth === 0) {
              close = j;
              break;
            }
          }
        }
        if (close > i) {
          const inner = children.slice(i + 1, close);
          transformChildren(inner);
          children.splice(i, close - i + 1, { type: "knHighlight", color, children: inner });
          i += 1;
          continue;
        }
      }
    }
    if (child.children) transformChildren(child.children);
    i += 1;
  }
}

/** remark 插件：把行内 `<mark class="kn-hl-…">…</mark>` 折成高亮节点。 */
export function remarkHighlight() {
  return (tree: MdastNode): void => {
    if (tree.children) transformChildren(tree.children);
  };
}

/** remark-stringify 的 `knHighlight` 处理器：写回 `<mark class="kn-hl-…">…</mark>`。 */
export function stringifyHighlight(
  node: { color?: unknown },
  _parent: unknown,
  state: {
    createTracker: (info: unknown) => {
      move: (value: string) => string;
      current: () => Record<string, unknown>;
    };
    containerPhrasing: (node: unknown, info: unknown) => string;
    enter: (name: string) => () => void;
  },
  info: unknown,
): string {
  const color = highlightColor(node.color);
  const open = highlightOpenTag(color);
  const close = "</mark>";
  const tracker = state.createTracker(info);
  const exit = state.enter("knHighlight");
  let value = tracker.move(open);
  value += state.containerPhrasing(node, {
    ...tracker.current(),
    before: value,
    after: close,
  });
  value += tracker.move(close);
  exit();
  return value;
}

/** 高亮 mark 的定义：attrs.color 取 HIGHLIGHT_COLORS 之一。 */
export const highlightMark = $markSchema("knHighlight", () => ({
  attrs: {
    color: { default: DEFAULT_HIGHLIGHT_COLOR, validate: "string" },
  },
  parseDOM: [
    {
      tag: "mark[data-kn-hl]",
      getAttrs: (dom: HTMLElement | string) => {
        if (!(dom instanceof HTMLElement)) return { color: DEFAULT_HIGHLIGHT_COLOR };
        return { color: highlightColor(dom.dataset.knHl) };
      },
    },
    {
      // 外部粘贴进来的普通 `<mark>` 也当黄色高亮，而不是丢掉格式。
      tag: "mark",
      getAttrs: (dom: HTMLElement | string) => {
        if (!(dom instanceof HTMLElement)) return { color: DEFAULT_HIGHLIGHT_COLOR };
        for (const token of dom.classList) {
          if (token.startsWith("kn-hl-")) {
            const color = token.slice("kn-hl-".length);
            if (isHighlightColor(color)) return { color };
          }
        }
        return { color: DEFAULT_HIGHLIGHT_COLOR };
      },
    },
  ],
  toDOM: (mark) => {
    const color = highlightColor(mark.attrs.color);
    return [
      "mark",
      { class: `kn-hl ${highlightClass(color)}`, "data-kn-hl": color },
      0,
    ];
  },
  parseMarkdown: {
    match: (node) => node.type === "knHighlight",
    runner: (state, node, markType) => {
      if (state.hasMark(markType)) {
        state.next(node.children);
        return;
      }
      state.openMark(markType, { color: highlightColor(node.color) });
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "knHighlight",
    runner: (state, mark) => {
      state.withMark(mark, "knHighlight", undefined, {
        color: highlightColor(mark.attrs.color),
      });
    },
  },
}));

/** 选区里每个文本节点上的高亮颜色：没有文字返回 null。 */
function selectedHighlightRange(
  doc: ProseNode,
  from: number,
  to: number,
): { color: HighlightColor | null; allSame: boolean } {
  let hasText = false;
  let common: HighlightColor | null = null;
  let allSame = true;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    if (start >= end) return false;
    hasText = true;
    const mark = node.marks.find((candidate) => candidate.type.name === "knHighlight");
    const color = mark ? highlightColor(mark.attrs.color) : null;
    if (common === null) common = color;
    else if (common !== color) allSame = false;
    return false;
  });
  return { color: hasText && allSame ? common : null, allSame: hasText && allSame };
}

/** 当前选区是不是（整段）涂着这个颜色。 */
export function isHighlightActive(ctx: Ctx, color: HighlightColor): boolean {
  const view = ctx.get(editorViewCtx);
  const { from, to, empty } = view.state.selection;
  if (empty) {
    const marks = view.state.selection.$from.marks();
    return marks.some(
      (mark) => mark.type.name === "knHighlight" && highlightColor(mark.attrs.color) === color,
    );
  }
  return selectedHighlightRange(view.state.doc, from, to).color === color;
}

/** 当前选区里唯一的高亮颜色；没有高亮或颜色混杂时返回 null（给界面/调试用）。 */
export function selectionHighlightColor(ctx: Ctx): HighlightColor | null {
  const view = ctx.get(editorViewCtx);
  const { from, to, empty } = view.state.selection;
  if (empty) {
    const mark = view.state.selection.$from
      .marks()
      .find((candidate) => candidate.type.name === "knHighlight");
    return mark ? highlightColor(mark.attrs.color) : null;
  }
  return selectedHighlightRange(view.state.doc, from, to).color;
}

/**
 * 点击颜色圆点：选区全是这个颜色就取消高亮，否则先去掉旧高亮再涂成这个颜色。
 * 返回是否改了文档（没有选中文字时什么都不做）。
 */
export function toggleHighlightColor(ctx: Ctx, color: HighlightColor): boolean {
  const view: EditorView = ctx.get(editorViewCtx);
  const { from, to, empty } = view.state.selection;
  if (empty || from === to) return false;
  const markType = highlightMark.type(ctx);
  const current = selectedHighlightRange(view.state.doc, from, to).color;
  const tr = view.state.tr.removeMark(from, to, markType);
  if (current !== color) {
    tr.addMark(from, to, markType.create({ color }));
  }
  if (!tr.docChanged) return false;
  view.dispatch(tr);
  return true;
}

/** Crepe 工具条里的颜色圆点（SVG 字符串，和 Crepe 自带图标同一种写法）。 */
const SWATCH_FILL: Record<HighlightColor, string> = {
  yellow: "#f2c14e",
  red: "#e55c4c",
  blue: "#4a86e8",
  green: "#4fa364",
  purple: "#9a6fd8",
};

function swatchIcon(color: HighlightColor): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7.2" fill="${SWATCH_FILL[color]}" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.4"/></svg>`;
}

/** 给 Crepe 的选区工具条加一组「高亮」颜色圆点。 */
export function buildHighlightToolbar(
  builder: {
    addGroup: (key: string, label: string) => {
      addItem: (
        key: string,
        item: {
          icon: string;
          label: string;
          active: (ctx: Ctx) => boolean;
          onRun: (ctx: Ctx) => void;
        },
      ) => unknown;
    };
  },
): void {
  const group = builder.addGroup("highlight", "高亮");
  for (const color of HIGHLIGHT_COLORS) {
    group.addItem(`highlight-${color}`, {
      icon: swatchIcon(color),
      label: HIGHLIGHT_LABELS[color],
      active: (ctx) => isHighlightActive(ctx, color),
      onRun: (ctx) => {
        toggleHighlightColor(ctx, color);
      },
    });
  }
}

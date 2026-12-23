import { $node } from "@milkdown/kit/utils";

/** `[[目标]]` 或 `[[目标|别名]]`；目标里允许 `/`、`#`，不允许换行、方括号和竖线。 */
const WIKILINK_RE = /\[\[([^[\]\n|]+)(?:\|([^[\]\n]+))?\]\]/g;

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  [key: string]: unknown;
}

/** 把一个文本节点按 wikilink 拆开；没有 wikilink 时返回 null。 */
function splitWikilinks(value: string): MdastNode[] | null {
  const out: MdastNode[] = [];
  const re = new RegExp(WIKILINK_RE.source, "g");
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match.index > last) {
      out.push({ type: "text", value: value.slice(last, match.index) });
    }
    out.push({
      type: "wikilink",
      target: match[1].trim(),
      alias: match[2]?.trim() || null,
    });
    last = match.index + match[0].length;
  }
  if (out.length === 0) return null;
  if (last < value.length) {
    out.push({ type: "text", value: value.slice(last) });
  }
  return out;
}

function transformChildren(parent: MdastNode): void {
  const children = parent.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === "text") {
      const parts = splitWikilinks(child.value ?? "");
      if (parts) {
        children.splice(i, 1, ...parts);
        i += parts.length - 1;
      }
    } else {
      transformChildren(child);
    }
  }
}

/**
 * 把文本节点里的 `[[目标|别名]]` 拆成 `wikilink` 节点。
 *
 * M0 阶段用 mdast 文本扫描实现，足够覆盖常规写法；尚未处理 `\[\[` 转义，
 * 也没有用 micromark 扩展做到与 CommonMark 词法完全一致的优先级。
 */
export function remarkWikilink() {
  return (tree: MdastNode): void => transformChildren(tree);
}

/** remark-stringify 的 `wikilink` 处理器：原样写回 `[[目标|别名]]`，不经过文本转义。 */
export function stringifyWikilink(node: {
  target?: string;
  alias?: string | null;
}): string {
  const alias = node.alias ? `|${node.alias}` : "";
  return `[[${node.target ?? ""}${alias}]]`;
}

/**
 * 把链接目标归一成可比较的键：去掉 `#小节`、别名、扩展名和 `./`、`/` 前缀，
 * 统一小写。与 Rust 侧索引的归一化规则一致（见 src-tauri/src/index.rs）。
 */
export function normalizeLinkTarget(raw: string): string {
  return raw
    .split("#")[0]
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\//, "")
    .replace(/\.(md|markdown)$/i, "")
    .toLowerCase();
}

/** 行内原子节点：渲染成一个不可拆分的双链胶囊，点击行为留到后续里程碑。 */
export const wikilinkNode = $node("wikilink", () => ({
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  attrs: {
    target: { default: "" },
    alias: { default: null },
  },
  parseDOM: [
    {
      tag: "span[data-type='wikilink']",
      getAttrs: (dom) => {
        const el = dom as HTMLElement;
        return {
          target: el.dataset.target ?? "",
          alias: el.dataset.alias || null,
        };
      },
    },
  ],
  toDOM: (node) => [
    "span",
    {
      "data-type": "wikilink",
      "data-target": node.attrs.target,
      "data-alias": node.attrs.alias ?? "",
      class: "kn-wikilink",
    },
    node.attrs.alias || node.attrs.target,
  ],
  parseMarkdown: {
    match: (node) => node.type === "wikilink",
    runner: (state, node, type) => {
      state.addNode(type, {
        target: typeof node.target === "string" ? node.target : "",
        alias: typeof node.alias === "string" ? node.alias : null,
      });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "wikilink",
    runner: (state, node) => {
      state.addNode("wikilink", undefined, undefined, {
        target: node.attrs.target,
        alias: node.attrs.alias,
      });
    },
  },
}));

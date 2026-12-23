import { $node } from "@milkdown/kit/utils";

/**
 * YAML frontmatter。
 *
 * 解析依赖 remark-frontmatter：它只在文档开头把 `---` 围起来的内容识别成 mdast 的 `yaml` 节点。
 * 这里把它映射成一个代码型块节点，保留原文并允许直接改字，序列化时写回 `yaml` 节点。
 * 表单式的属性面板（对标 Obsidian Properties）留到后续里程碑。
 */
export const frontmatterNode = $node("frontmatter", () => ({
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  isolating: true,
  selectable: true,
  parseDOM: [{ tag: "div[data-type='frontmatter']", contentElement: "code" }],
  toDOM: () => [
    "div",
    { "data-type": "frontmatter", class: "kn-frontmatter" },
    ["code", 0],
  ],
  parseMarkdown: {
    match: (node) => node.type === "yaml",
    runner: (state, node, type) => {
      state.openNode(type);
      if (typeof node.value === "string" && node.value.length > 0) {
        state.addText(node.value);
      }
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "frontmatter",
    runner: (state, node) => {
      state.addNode("yaml", undefined, node.textContent);
    },
  },
}));

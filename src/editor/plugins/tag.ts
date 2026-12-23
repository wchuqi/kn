import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { rescanPlan } from "./blockRange";

/**
 * 行内 `#标签`。
 *
 * 标签不建成节点，只用装饰器给文字加样式：这样输入时它始终是普通文字，
 * 可以逐字编辑、删除，Markdown 往返也不会多出一个要序列化的节点类型。
 * 规则与 Rust 侧索引里的解析保持一致（见 src-tauri/src/index.rs）。
 */

/** `#` 必须在行首、空白或开括号之后，避免把 URL 片段、Markdown 锚点当成标签。 */
const TAG_RE = /(^|[\s([{「『（【《])#([\p{L}\p{N}_/-]+)/gu;
const NON_DIGIT = /[^\p{N}]/u;

export const tagPluginKey = new PluginKey<DecorationSet>("kn-tag");

interface TagRange {
  start: number;
  end: number;
  tag: string;
}

/** 找出 text 里所有标签；纯数字的（`#123`）不算标签。 */
export function tagRanges(text: string): TagRange[] {
  const out: TagRange[] = [];
  const re = new RegExp(TAG_RE.source, "gu");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const body = match[2];
    if (!NON_DIGIT.test(body)) continue;
    const start = match.index + match[1].length;
    out.push({ start, end: start + 1 + body.length, tag: body.toLowerCase() });
  }
  return out;
}

/** 扫 from..to 之间的文本节点，把标签装饰器追加到 out。 */
function collect(doc: ProseNode, from: number, to: number, out: Decoration[]): void {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.spec.code) return false; // 代码块
    if (!node.isText || !node.text) return true;
    if (node.marks.some((mark) => mark.type.spec.code)) return false; // 行内代码
    for (const range of tagRanges(node.text)) {
      out.push(
        Decoration.inline(pos + range.start, pos + range.end, {
          class: "kn-tag",
          "data-tag": range.tag,
        }),
      );
    }
    return false;
  });
}

function build(doc: ProseNode): DecorationSet {
  const decorations: Decoration[] = [];
  collect(doc, 0, doc.content.size, decorations);
  return DecorationSet.create(doc, decorations);
}

export const tagPlugin = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: tagPluginKey,
      state: {
        init: (_config, state) => build(state.doc),
        apply: (tr, old) => {
          if (!tr.docChanged) return old;
          // 装饰器先跟着事务平移：位置变了、内容没变的块不用重扫。
          const mapped = old.map(tr.mapping, tr.doc);
          const plan = rescanPlan(tr);
          // 只重扫改动到的块。整篇重扫在百万字文档里要遍历 9 万多个节点，
          // 而这是每一次按键都要做的事。
          const keep = plan.full
            ? []
            : mapped
                .find()
                .filter(
                  (deco) =>
                    !plan.ranges.some((range) => deco.from < range.to && deco.to > range.from),
                );
          const fresh: Decoration[] = [];
          for (const range of plan.ranges) collect(tr.doc, range.from, range.to, fresh);
          const all = keep.concat(fresh).sort((a, b) => a.from - b.from || a.to - b.to);
          return DecorationSet.create(tr.doc, all);
        },
      },
      props: {
        decorations: (state) => tagPluginKey.getState(state),
      },
    }),
);

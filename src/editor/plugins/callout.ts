import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { parseCallout, type CalloutType } from "../../lib/callout";
import { rescanPlan } from "./blockRange";

/**
 * Callout（`> [!NOTE] …`）的渲染。
 *
 * **纯装饰器**：文档里始终是一个普通引用块，`[!NOTE]` 始终是普通文字，
 * 不进 schema、不进序列化，所以「小文档字节保真」和「大文档增量规范序列化」
 * 两条保存路径都不用为它改动（见 PLAN §30）。
 *
 * 光标不在这个块里时，表记那一小段被 CSS 藏起来、卡片自己画中文小标题（`data-label`）；
 * 光标进来就原样显示，能照常逐字改。
 */

export const calloutPluginKey = new PluginKey<CalloutState>("kn-callout");

interface CalloutEntry {
  /** 引用块范围。 */
  from: number;
  to: number;
  /** 表记 `[!NOTE]` 覆盖的文字范围。 */
  markerFrom: number;
  markerTo: number;
  type: CalloutType;
  label: string;
}

interface CalloutState {
  entries: CalloutEntry[];
  combined: DecorationSet;
  /** 光标所在顶层块的起点；只有它变了才需要重画表记。 */
  caretBlock: number;
}

/** 扫 from..to 之间的顶层引用块，认出来的追加到 out。 */
function collect(doc: ProseNode, from: number, to: number, out: CalloutEntry[]): void {
  doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.type.name !== "blockquote") return true;
    // 只看顶层引用块：嵌在别的引用块里的 `>> [!NOTE]` 不认。
    // 用 parent 判断而不是 `doc.resolve(pos).depth`——块边界上的位置解析
    // 会带 bias，落到相邻块里面去（这是踩过的坑：五个 callout 只认了两个）。
    if (parent?.type.name !== "doc") return true;
    const first = node.firstChild;
    if (!first || first.type.name !== "paragraph") return false;
    const info = parseCallout(first.textContent);
    if (!info) return false;
    const markerFrom = pos + 2; // 引用块内容起点 + 段落内容起点
    const markerTo = markerFrom + info.markerLength;
    if (markerTo > pos + node.nodeSize) return false;
    out.push({
      from: pos,
      to: pos + node.nodeSize,
      markerFrom,
      markerTo,
      type: info.type,
      label: info.label,
    });
    return false;
  });
}

/** 光标所在的顶层块起点：块没换就不用重画表记。 */
function caretBlock(state: EditorState): number {
  const pos = Math.max(0, Math.min(state.selection.from, state.doc.content.size));
  const $pos = state.doc.resolve(pos);
  return $pos.depth > 0 ? $pos.before(1) : pos;
}

/** 卡片 + 表记两组装饰合成一套（`props.decorations` 只认一个集合）。 */
function build(doc: ProseNode, entries: CalloutEntry[], state: EditorState): DecorationSet {
  const decorations: Decoration[] = [];
  const sel = state.selection;
  for (const entry of entries) {
    decorations.push(
      Decoration.node(entry.from, entry.to, {
        class: "kn-callout",
        "data-callout": entry.type,
        "data-label": entry.label,
      }),
    );
    // 光标在卡片里：表记原样显示，方便改；不在就交给 CSS 藏起来。
    const editing = sel.from <= entry.to && sel.to >= entry.from;
    decorations.push(
      Decoration.inline(entry.markerFrom, entry.markerTo, {
        class: editing ? "kn-callout-marker is-editing" : "kn-callout-marker",
      }),
    );
  }
  return DecorationSet.create(doc, decorations);
}

export const calloutPlugin = $prose(
  () =>
    new Plugin<CalloutState>({
      key: calloutPluginKey,
      state: {
        init: (_config, state) => {
          const entries: CalloutEntry[] = [];
          collect(state.doc, 0, state.doc.content.size, entries);
          const next = {
            entries,
            combined: build(state.doc, entries, state),
            caretBlock: caretBlock(state),
          };
          return next;
        },
        apply: (tr, old, _oldState, newState) => {
          const caret = caretBlock(newState);
          const plan = tr.docChanged ? rescanPlan(tr) : { full: false, ranges: [] };
          // 光标没换块、文档也没动：装饰器原样接着用。
          if (!tr.docChanged && caret === old.caretBlock) return old;
          let entries = old.entries;
          if (tr.docChanged) {
            const mapped = old.entries.map((entry) => ({
              ...entry,
              from: tr.mapping.map(entry.from, -1),
              to: tr.mapping.map(entry.to, 1),
              markerFrom: tr.mapping.map(entry.markerFrom, -1),
              markerTo: tr.mapping.map(entry.markerTo, 1),
            }));
            if (plan.ranges.length === 0) {
              entries = mapped;
            } else {
              const keep = plan.full
                ? []
                : mapped.filter(
                    (entry) =>
                      !plan.ranges.some((range) => entry.from < range.to && entry.to > range.from),
                  );
              const fresh: CalloutEntry[] = [];
              for (const range of plan.ranges) collect(tr.doc, range.from, range.to, fresh);
              entries = keep.concat(fresh).sort((a, b) => a.from - b.from);
            }
          }
          const next = {
            entries,
            combined: build(tr.doc, entries, newState),
            caretBlock: caret,
          };
          return next;
        },
      },
      props: {
        decorations: (state) => calloutPluginKey.getState(state)?.combined ?? null,
      },
    }),
);

/**
 * 代码块行号（Arc 借鉴项，PLAN §32）。
 *
 * 为什么不用装饰器：Crepe 的代码块是 node view，`div.milkdown-code-block` 整个
 * `contenteditable="false"`，可见的 `<pre class="milkdown-code-block-placeholder"><code>…</code></pre>`
 * 只是它“画”出来的静态 DOM，真正可编辑的 contentDOM 不在其中——装饰器插进去的
 * widget 落不到这棵树上（实测 0 个）。
 *
 * 为什么不用 CSS 计数：行号得按行数生成，而代码文字是高亮器在运行期异步替换进
 * `<code>` 的（探针抓到的是未高亮的整段纯文本，没有逐行元素），DOM 形状不保证稳定，
 * `counter` 这类按行计数没有可靠落点。
 *
 * 所以这里走第三条路：视图插件在每次文档变化后（合并到一帧一次）把行号写成
 * `pre[data-kn-numbers]` 属性，CSS 用 `content: attr(data-kn-numbers)` + `white-space: pre`
 * 把它画成左侧行号栏。只写属性、不往 Crepe 的 DOM 里塞节点，也不进文档、不进保存内容。
 */
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";

export const codeGutterPluginKey = new PluginKey<number>("kn-code-gutter");

/** 1..n 逐行拼出的行号文本，CSS 靠 `white-space: pre` 把它排成竖列。 */
function numbersUpTo(lines: number): string {
  let text = "1";
  for (let i = 2; i <= lines; i += 1) text += `\n${i}`;
  return text;
}

function paint(view: EditorView): void {
  // 属性写在 `<code>` 上而不是 `<pre>` 上：`::before` 得挂到 `code` 才能继承它自己的
  // font/line-height，行号才会和代码行同一基线（`attr()` 只读所在元素的属性）。
  const codes = view.dom.querySelectorAll<HTMLElement>(".milkdown-code-block pre > code");
  codes.forEach((code) => {
    const text = code.textContent ?? "";
    if (text.length === 0) return;
    const next = numbersUpTo(text.split("\n").length);
    if (code.getAttribute("data-kn-numbers") !== next) code.setAttribute("data-kn-numbers", next);
  });
}

/**
 * 变动区间里有没有代码块——新旧两侧都要看：删掉一整块代码时新文档侧已经没有了。
 * 行号只跟代码块里的换行有关，所以段落里打字完全不需要重扫 DOM。
 */
function touchesCode(doc: PMNode, ranges: [number, number][]): boolean {
  for (const [from, to] of ranges) {
    let found = false;
    doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (node) => {
      if (node.type.name === "code_block") found = true;
      return !found;
    });
    if (found) return true;
  }
  return false;
}

export const codeGutterPlugin = $prose(
  () =>
    new Plugin<number>({
      key: codeGutterPluginKey,
      // 每篇文档的代码块不多，但 dom 查询不便宜：只在文档真的变了以后、每帧最多扫一次。
      state: {
        init: () => 0,
        apply: (tr, version) => {
          if (!tr.docChanged) return version;
          const ranges: [number, number][] = [];
          tr.steps.forEach((step) => {
            step.getMap().forEach((_os, _oe, newStart, newEnd) => {
              ranges.push([newStart, newEnd]);
            });
          });
          const touched =
            ranges.length === 0 ||
            touchesCode(tr.doc, ranges) ||
            touchesCode(tr.before, ranges);
          return touched ? version + 1 : version;
        },
      },
      view: (view) => {
        let painted = -1;
        let queued = false;
        let destroyed = false;
        const run = () => {
          queued = false;
          if (destroyed) return;
          const version = codeGutterPluginKey.getState(view.state) ?? 0;
          if (version === painted) return;
          painted = version;
          paint(view);
        };
        return {
          update: () => {
            if (queued || destroyed) return;
            queued = true;
            requestAnimationFrame(run);
          },
          destroy: () => {
            destroyed = true;
          },
        };
      },
    }),
);

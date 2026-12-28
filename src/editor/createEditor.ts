import { Crepe, CrepeFeature } from "@milkdown/crepe";
import {
  editorViewCtx,
  remarkCtx,
  prosePluginsCtx,
  remarkPluginsCtx,
  remarkStringifyOptionsCtx,
  schemaCtx,
} from "@milkdown/kit/core";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { EditorView } from "@milkdown/kit/prose/view";
import { SerializerState } from "@milkdown/kit/transformer";
import type { RemarkPlugin } from "@milkdown/kit/transformer";
import { insert } from "@milkdown/kit/utils";
import remarkFrontmatter from "remark-frontmatter";
import type { OutlineItem } from "../lib/store";
import { frontmatterNode } from "./plugins/frontmatter";
import { calloutPlugin } from "./plugins/callout";
import { codeGutterPlugin } from "./plugins/codeGutter";
import {
  buildHighlightToolbar,
  highlightMark,
  remarkHighlight,
  stringifyHighlight,
} from "./plugins/highlight";
import { tagPlugin } from "./plugins/tag";
import { remarkWikilink, stringifyWikilink, wikilinkNode } from "./plugins/wikilink";
import { invalidateMermaidTheme, isMermaidLanguage, renderMermaid } from "./mermaid";

import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import frameDark from "@milkdown/crepe/theme/frame-dark.css?inline";

export interface EditorHandle {
  crepe: Crepe;
  getMarkdown: () => string;
  /**
   * 保存用的读法：按顶层块**增量**拼出「规范 Markdown」，不做 preserveSource 的
   * 回填与整篇校验。
   *
   * 百万字文档下 `getMarkdown()` 要 3 秒上下——它每存一次都要把整篇重新解析、
   * 序列化再校验；这一条在纯打字时只重算改动过的那一两块，10 ms 级。代价是未改动的
   * 块也会按规范排版，所以只给大文档（≥ {@link LAZY_MARKDOWN_CHARS}）的保存路径用，
   * 小文档仍走 `getMarkdown()` 的字节保真路径。
   */
  getMarkdownFast: () => string;
  /**
   * 绕开块缓存、整篇跑一次分段器。只给性能探针做「增量结果 == 整篇结果」的校验用，
   * 界面代码不要调它——百万字文档一次 600 ms。
   */
  getMarkdownFull: () => string;
  /** 载入整篇文档；返回时内容一定已经写进编辑器。 */
  setMarkdown: (markdown: string) => Promise<void>;
  /** 在光标处插入一张图片，返回是否成功。 */
  insertImage: (src: string, alt: string) => boolean;
  setDark: (dark: boolean) => void;
  destroy: () => Promise<unknown>;
  /** ProseMirror 视图；补全、定位这些直接操作文档的代码用它。 */
  getView: () => EditorView;
  /** 输入法正在组字：此时暂停字数、目录等界面刷新，别在候选窗开着时占主线程。 */
  isComposing: () => boolean;
  /** 文档里的所有标题，按出现顺序。 */
  getOutline: () => OutlineItem[];
  /** 把光标移进 pos 处的节点，并把该节点滚动到可见位置。 */
  revealPos: (pos: number) => void;
  /** 选中文档里第一处 text；找不到返回 false。 */
  selectText: (text: string) => boolean;
  /** 把 pos 处的整个节点（比如一个 wikilink）选中并滚动到可见位置。 */
  selectNode: (pos: number) => void;
  /** 专注模式要标记光标所在的顶层块，打字机模式要把它滚到偏上的位置。 */
  setWritingMode: (mode: { focus: boolean; typewriter: boolean }) => void;
  /** 选中的纯文本；没有选中时返回空串。 */
  selectionText: () => string;
  /** 光标前最多 `maxChars` 个字符，给 AI 续写当上下文。 */
  textBeforeCaret: (maxChars: number) => string;
  /** 光标后最多 `maxChars` 个字符，让 AI 知道后面已经写了什么。 */
  textAfterCaret: (maxChars: number) => string;
  /** 把 Markdown 插到光标处（有选区就替换掉），返回是否插入成功。 */
  insertMarkdown: (markdown: string) => boolean;
  /** frontmatter 里的 YAML 原文（不含两行 `---`）；这篇笔记没有 frontmatter 时返回 null。 */
  getFrontmatter: () => string | null;
  /** 写入 frontmatter：yaml 为空就删掉这一块，没有就在文档最前面新建；返回是否改了文档。 */
  setFrontmatter: (yaml: string) => boolean;
}

/**
 * 不论文档大小，打字途中都不再跟着每一次改动序列化整篇 Markdown：保存、切文档、
 * 对比磁盘内容时才取一次正文（见控制器 readMarkdown）。
 *
 * Crepe 的 `markdownUpdated` 每来一次都要序列化两份：新正文，以及给 `prevText`
 * 用的旧正文（见 @milkdown/plugin-listener 的 `deliver`）。实测一份的代价是
 * 10 万字符 57 ms、30 万字符 168 ms、100 万字符 658 ms，而它每 200 ms 就来一次，
 * 哪怕一篇两千字的短文，每次停顿也要在主线程上重排整篇。现在改成一有变化就只发
 * 「内容变了」的轻量通知，正文留给保存时取一次。
 */
export const LAZY_MARKDOWN_CHARS = 50_000;

export interface CreateEditorOptions {
  root: HTMLElement;
  defaultValue: string;
  /** 保留未改动块的原始 Markdown 源码，减少保存时的格式重排。 */
  preserveSource: boolean;
  /**
   * 「内容变了」通知：只带一个值（ProseMirror 的 `doc.content.size`，含标记开销，
   * 不是正文字数），不序列化。所有大小的文档都走这条路。
   */
  onDocChanged: (docSize: number) => void;
  /** 输入 `/ai` 或从斜杠菜单选「AI 写作」时调用。 */
  onAi?: () => void;
  /** 选区变化（有选中文字 / 收起来）时回调，界面用它浮出「AI」小按钮。 */
  onSelection?: (info: SelectionInfo | null) => void;
}

export interface SelectionInfo {
  text: string;
  /** 选区的视口坐标，给 fixed 定位的小按钮用。 */
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
}

/** Crepe 的菜单项图标是原始 SVG 字符串。 */
const AI_MENU_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z"/><path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z"/></svg>`;

/**
 * 正文里敲 `/ai` 再按空格/回车就唤起 AI 面板。
 *
 * 斜杠菜单只在空段落开头出现，所以这里单独做一条：在段落中间也能用。
 * 只认整词（前面是行首或空白），避免把 `foo/ai` 这种误判成命令。
 */
function aiSlashPlugin(onAi?: () => void): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (!onAi || event.isComposing) return false;
        if (event.ctrlKey || event.metaKey || event.altKey) return false;
        if (event.key !== " " && event.key !== "Enter") return false;
        const { $from, empty } = view.state.selection;
        if (!empty || !$from.parent.isTextblock) return false;
        const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
        if (!/(^|\s)\/ai$/i.test(before)) return false;
        event.preventDefault();
        view.dispatch(view.state.tr.delete($from.pos - 3, $from.pos));
        onAi();
        return true;
      },
    },
  });
}

/**
 * 第三方 unified 插件的签名（可选参数、`Root` 的具体类型）与 Milkdown 的
 * `RemarkPlugin<Record<string, unknown>>` 对不上，这里统一收口成一次断言。
 *
 * 注意 `options` 必须如实传给插件：Milkdown 初始化时会执行 `.use(plugin, options)`，
 * 给 `remark-frontmatter` 传 `{}` 会被 micromark-extension-frontmatter 拒绝
 * （Missing `type` in matter）。
 */
function asRemarkPlugin(plugin: unknown, options?: unknown): RemarkPlugin {
  return { plugin, options } as RemarkPlugin;
}

/** 等输入法合成结束。超时后也放行，避免永远卡在切换文档上。 */
function waitForCompositionEnd(view: EditorView, timeoutMs = 5000): Promise<void> {
  if (!view.composing) return Promise.resolve();
  return new Promise((resolve) => {
    const started = performance.now();
    const timer = window.setInterval(() => {
      const expired = performance.now() - started > timeoutMs;
      if (!view.composing || view.isDestroyed || expired) {
        window.clearInterval(timer);
        resolve();
      }
    }, 50);
  });
}

/* ── 专注模式 ─────────────────────────────────────────────
 *
 * 给光标所在的顶层块加 `kn-focused` class，CSS 负责压暗其余块。
 *
 * 必须用 ProseMirror 装饰而不是 `classList.add`：后者加上的 class 会被
 * ProseMirror 的下一次重绘抹掉（实测在开启后 400 ms 内就没了），
 * 装饰才是它自己管的东西，重绘时会跟着恢复。
 */

interface FocusState {
  on: boolean;
  decorations: DecorationSet;
}

/** 顶层块的序号：光标在文档边界上时，depths 为 0，用兜底值。 */
function topLevelIndex($pos: EditorState["selection"]["$from"], fallback: number): number {
  return $pos.depth > 0 ? $pos.index(0) : fallback;
}

function buildFocusDecorations(state: EditorState): DecorationSet {
  const { doc, selection } = state;
  const from = topLevelIndex(selection.$from, 0);
  const to = topLevelIndex(selection.$to, doc.childCount - 1);
  const decorations: Decoration[] = [];
  doc.forEach((node, offset, index) => {
    if (index < from || index > to) return;
    decorations.push(Decoration.node(offset, offset + node.nodeSize, { class: "kn-focused" }));
  });
  return DecorationSet.create(doc, decorations);
}

/** 文档里第一处 text 的范围；跨格式的命中（比如一半加粗）找不到。 */
function findText(doc: ProseNode, text: string): { from: number; to: number } | null {
  const hits: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (hits.length > 0 || !node.isText || !node.text) return hits.length === 0;
    const index = node.text.indexOf(text);
    if (index >= 0) hits.push({ from: pos + index, to: pos + index + text.length });
    return hits.length === 0;
  });
  return hits[0] ?? null;
}

/** 文档最前面的 frontmatter 块；这篇笔记没有 frontmatter 时返回 null。 */
function findFrontmatter(state: EditorState): { node: ProseNode; pos: number } | null {
  const type = state.schema.nodes["frontmatter"];
  if (!type) return null;
  let hit: { node: ProseNode; pos: number } | null = null;
  state.doc.forEach((node, offset) => {
    if (!hit && node.type === type) hit = { node, pos: offset };
  });
  return hit;
}

export async function createEditor({
  root,
  defaultValue,
  preserveSource,
  onDocChanged,
  onAi,
  onSelection,
}: CreateEditorOptions): Promise<EditorHandle> {
  /* 写作视图的开关跟着这个编辑器实例走：换文档时编辑器状态会被重建，
   * 插件得能从这份状态里重新知道专注模式是不是开着。 */
  let writing = { focus: false, typewriter: false };
  let typewriterRaf = 0;

  const focusKey = new PluginKey<FocusState>("kn-focus");
  const focusPlugin = new Plugin<FocusState>({
    key: focusKey,
    state: {
      // 文档被整篇替换（切文件、外部改动重载）时状态会重建，这里要把开关接上，
      // 否则专注模式会在重载后静默失效。
      init: (_config, state) =>
        writing.focus
          ? { on: true, decorations: buildFocusDecorations(state) }
          : { on: false, decorations: DecorationSet.empty },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(focusKey) as boolean | undefined;
        const on = typeof meta === "boolean" ? meta : prev.on;
        if (!on) {
          if (!prev.on && prev.decorations === DecorationSet.empty) return prev;
          return { on: false, decorations: DecorationSet.empty };
        }
        // 只有开关、文档或选区变了才重算；单纯打字时这段只在开专注时运行。
        if (typeof meta !== "boolean" && !tr.docChanged && !tr.selectionSet && prev.on) {
          return prev;
        }
        return { on: true, decorations: buildFocusDecorations(newState) };
      },
    },
    props: {
      decorations: (state) => focusKey.getState(state)?.decorations ?? null,
    },
  });

  /** 把插件状态对齐到 `writing.focus`；文档重建后也用它补一次。 */
  function syncFocus(view: EditorView): void {
    if ((focusKey.getState(view.state)?.on ?? false) === writing.focus) return;
    view.dispatch(
      view.state.tr.setMeta(focusKey, writing.focus).setMeta("addToHistory", false),
    );
  }

  const crepe = new Crepe({
    root,
    defaultValue,
    preserveSource,
    featureConfigs: {
      [CrepeFeature.Placeholder]: { text: "输入 / 唤起命令，或直接开始写作…" },
      // 语言不是 mermaid 就直接 null，让代码块保持原来的源码外观。
      // 是 mermaid 就异步画一张图；画好之前返回 null 之外的「加载中」占位，
      // 这样右上角的预览按钮会立刻出现、用户可以随时切回源码。
      [CrepeFeature.CodeMirror]: {
        renderPreview: (language, content, applyPreview) => {
          if (!isMermaidLanguage(language)) return null;
          const source = content.trim();
          if (!source) return null;
          void renderMermaid(source, { dark: isDark() })
            .then((el) => applyPreview(el))
            .catch(() => applyPreview(null));
          const loading = document.createElement("div");
          loading.className = "kn-mermaid is-loading";
          loading.textContent = "正在画图…";
          return loading;
        },
        previewOnlyByDefault: true,
        previewLabel: "预览",
        previewLoading: "正在画图…",
      },
      // 选区上方工具条加一组荧光笔颜色圆点（黄 / 红 / 蓝 / 绿 / 紫）。
      [CrepeFeature.Toolbar]: {
        buildToolbar: (builder) => buildHighlightToolbar(builder),
      },
      // 在 Crepe 的斜杠菜单里加一组「AI」，和「代码块」「表格」那些并列。
      [CrepeFeature.BlockEdit]: {
        buildMenu: (builder) => {
          const group = builder.addGroup("ai", "AI");
          group.addItem("ai", {
            label: "AI 写作",
            icon: AI_MENU_ICON,
            onRun: (ctx) => {
              const view = ctx.get(editorViewCtx);
              const { $from } = view.state.selection;
              const text = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
              const slash = text.lastIndexOf("/");
              // 只删掉斜杠命令本身，前面写的内容留着。
              if (slash >= 0 && /^\s*$/.test(text.slice(0, slash))) {
                view.dispatch(view.state.tr.delete($from.start() + slash, $from.pos));
              }
              onAi?.();
            },
          });
        },
      },
    },
  });

  crepe.editor
    .config((ctx) => {
      ctx.update(prosePluginsCtx, (plugins) => [
        ...plugins,
        focusPlugin,
        aiSlashPlugin(onAi),
      ]);
      ctx.update(remarkPluginsCtx, (plugins) => [
        ...plugins,
        asRemarkPlugin(remarkFrontmatter, "yaml"),
        asRemarkPlugin(remarkWikilink),
        asRemarkPlugin(remarkHighlight),
      ]);
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options,
        handlers: {
          ...options.handlers,
          wikilink: stringifyWikilink,
          knHighlight: stringifyHighlight,
        },
      }));
    })
    .use(frontmatterNode)
    .use(wikilinkNode)
    .use(highlightMark)
    .use(tagPlugin)
    .use(calloutPlugin)
    .use(codeGutterPlugin);

  crepe.on((listener) => {
    // 只订阅 `updated`：它不序列化，文档一变就报一次（200 ms 防抖）。
    // 任何大小的文档都只报内容大小，正文留给保存/冲突比对时一次取。
    // Crepe 的 getMarkdown 每 200 ms 全量重排一次，是打字停顿的主要来源之一。
    listener.updated((_ctx, doc) => {
      onDocChanged(doc.content.size);
    });
  });

  await crepe.create();

  // Crepe 7.24 没有主题选项，深色主题是同一组 `.milkdown` 变量，这里自己注入。
  const darkStyle = document.createElement("style");
  darkStyle.dataset.knTheme = "dark";
  darkStyle.textContent = frameDark;
  darkStyle.disabled = true;
  document.head.append(darkStyle);

  /** 当前是不是深色主题。Mermaid 要按主题选配色，所以渲染前得知道。 */
  const isDark = (): boolean => !darkStyle.disabled;

  /* ── 专注与打字机 ─────────────────────────────────────
   *
   * 两件事都取决于「光标现在在哪个顶层块」：
   * 专注模式给那个块加 `kn-focused`（CSS 负责压暗其余块），
   * 打字机模式把它滚到编辑区偏上的位置。两者都是纯视图，不改文档。
   */

  /**
   * 把光标行滚到编辑区上方约 1/3 处。
   *
   * `root` 就是 `#kn-editor`，它自己是滚动容器（`overflow-y: auto`），
   * 所以直接改它的 `scrollTop`，不用 `scrollIntoView` 去猜最近的滚动祖先。
   */
  function scrollToTypewriter(view: EditorView): void {
    // 没焦点时 `coordsAtPos` 拿到的位置不可信，先不滚。
    if (!view.hasFocus()) return;
    const line = view.coordsAtPos(view.state.selection.from);
    const box = root.getBoundingClientRect();
    const target = box.top + box.height / 3;
    const delta = line.top - target;
    // 差得太少就别滚了：微小的跳动反而干扰打字。
    if (Math.abs(delta) < 4) return;
    root.scrollTop += delta;
  }

  function scheduleTypewriter(view: EditorView): void {
    if (!writing.typewriter || typewriterRaf) return;
    typewriterRaf = window.requestAnimationFrame(() => {
      typewriterRaf = 0;
      if (view.isDestroyed || !writing.typewriter) return;
      scrollToTypewriter(view);
    });
  }

  /** 当前选区：有选中的文字就带上它的视口位置，否则 null。 */
  function selectionInfo(view: EditorView): SelectionInfo | null {
    const { from, to } = view.state.selection;
    if (from === to) return null;
    const text = view.state.doc.textBetween(from, to, "\n", "\n").trim();
    if (!text) return null;
    const start = view.coordsAtPos(from);
    const end = view.coordsAtPos(to);
    const left = Math.min(start.left, end.left);
    const right = Math.max(start.right, end.right);
    return {
      text,
      left,
      top: Math.min(start.top, end.top),
      right,
      bottom: Math.max(start.bottom, end.bottom),
      width: Math.max(28, right - left),
    };
  }

  const view = crepe.editor.ctx.get(editorViewCtx);
  const originalDispatch = view.dispatch.bind(view);
  view.dispatch = ((tr: Parameters<EditorView["dispatch"]>[0]) => {
    originalDispatch(tr);
    // 打字机只在「真的打字」后把光标行拉回 1/3。
    // 单击换光标位置也会走 dispatch（只改选区），那种情况绝不能滚：
    // 否则每点一下滚动条就跳一下，整篇文章看起来在上下闪。
    if (tr.docChanged) scheduleTypewriter(view);
    onSelection?.(selectionInfo(view));
  }) as EditorView["dispatch"];

  // 失焦（点到标题栏、侧栏）就把悬浮按钮收起来。
  view.dom.addEventListener("blur", () => onSelection?.(null));

  /* ── 大文档的保存序列化：按顶层块增量 ────────────────────
   *
   * 规范 Markdown ＝ 顶层各块的文本，按原文档里块与块之间的分隔片段（通常是空行）
   * 拼起来，末尾再补上原文档结尾那一个换行。分段器一次要跑整篇 `remark.stringify`，
   * 百万字约 600 ms；这里把「每块文本 + 分隔符 + 结尾」缓存住：
   *
   * - 纯打字（块数、每块的类型都没变）只重算改动过的块——单块序列化是 0.1 ms 级，
   *   拼回去与分段器逐字节一致，因为缓存本身就是分段器的输出。
   * - 回车、删块、粘贴整段、换文档这些动了顶层结构的情况，退回跑一次分段器并重建
   *   缓存（仍是 600 ms 级，比 preserveSource 的 3 秒好得多）。
   *
   * 缓存以 ProseMirror 节点身份（WeakMap）为键：没动过的块在事务后仍是同一个节点。
   */
  let segmenter: ReturnType<typeof SerializerState.createSegmenter> | null = null;
  const getSegmenter = () => {
    const ctx = crepe.editor.ctx;
    segmenter ??= SerializerState.createSegmenter(ctx.get(schemaCtx), ctx.get(remarkCtx));
    return segmenter;
  };

  /** 块的类型 + 属性：分隔符怎么排只取决于相邻两块的这些信息。 */
  const kindCache = new WeakMap<ProseNode, string>();
  const kindOf = (node: ProseNode): string => {
    let kind = kindCache.get(node);
    if (kind === undefined) {
      kind = `${node.type.name}:${JSON.stringify(node.attrs)}`;
      kindCache.set(node, kind);
    }
    return kind;
  };

  /** 单块的规范文本：和分段器里 `keyOf` 的做法一致，只序列化这一块。 */
  const blockTextOf = (doc: ProseNode, node: ProseNode): string => {
    const ctx = crepe.editor.ctx;
    const schema = ctx.get(schemaCtx);
    const only = schema.topNodeType.create(doc.attrs, node);
    // 每次新建一个 state（库里的 keyOf 也是这么做的），不跟整篇那趟共用。
    const result = SerializerState.createSegmenter(schema, ctx.get(remarkCtx))(only);
    return result.segments?.texts[0] ?? result.full.replace(/\n$/, "");
  };

  let blockText = new WeakMap<ProseNode, string>();
  /**
   * 整篇分段器切的是 mdast 顶层块，这里遍历的是 ProseMirror 顶层块，两者数量不一定
   * 相等（实测末尾的空段落就没有对应的 mdast 块），所以按 `mapped` 对齐：前 mapped 块
   * 用整篇里的文本与空隙，多出来的尾块整篇里没有自己的位置，那一段整个落在 `tail` 里
   * （tail 的首部是块间空隙，末位是文档收尾的那个换行）。
   */
  let layout: { kinds: string[]; mapped: number; seps: string[]; tail: string } | null = null;

  const canonicalMarkdown = (): string => {
    const ctx = crepe.editor.ctx;
    const doc = ctx.get(editorViewCtx).state.doc;
    const nodes: ProseNode[] = [];
    doc.forEach((child) => nodes.push(child));

    const kinds = nodes.map(kindOf);
    const fits =
      layout !== null &&
      layout.kinds.length === nodes.length &&
      layout.kinds.every((kind, i) => kind === kinds[i]);
    const missing = fits ? nodes.filter((node) => !blockText.has(node)).length : nodes.length;

    // 结构变了，或大面积没缓存（刚换过文档）：整篇跑一次分段器，顺手重建缓存。
    if (!fits || missing * 2 > nodes.length) {
      const result = getSegmenter()(doc);
      const split = result.segments;
      if (!split) return result.full; // 分段器给不出块（空文档等）：整篇就是答案
      blockText = new WeakMap();
      nodes.forEach((node, i) => {
        if (i < split.texts.length) blockText.set(node, split.texts[i] ?? "");
      });
      const joined = split.texts.reduce(
        (acc, text, i) => (i === 0 ? text : `${acc}${split.separators[i - 1] ?? "\n\n"}${text}`),
        "",
      );
      // 只在「整篇 = 拼好的块 + 一段非空余量」时才敢缓存：前缀对不上（拼装规则不成立）
      // 或余量为空（收尾换行的假设不成立）都不缓存，下次继续整篇重算。
      layout = result.full.startsWith(joined) && result.full.length > joined.length
        ? {
            kinds,
            mapped: split.texts.length,
            seps: split.separators.slice(),
            tail: result.full.slice(joined.length),
          }
        : null;
      return result.full;
    }

    // 快路：只重算改动过的块，其余直接取缓存。
    const l = layout as NonNullable<typeof layout>;
    const gap = l.tail.length > 1 ? l.tail.slice(0, -1) : "\n\n"; // 尾块之前该垫的空隙
    const eol = l.tail.slice(-1); // 文档收尾的那个换行
    let out = "";
    let surplus = false; // 尾块里有没有非空的：有的话 tail 里的那段空隙要让位给它
    nodes.forEach((node, i) => {
      let text = blockText.get(node);
      if (text === undefined) {
        text = blockTextOf(doc, node);
        blockText.set(node, text);
      }
      if (i < l.mapped) {
        out += i === 0 ? text : `${l.seps[i - 1] ?? "\n\n"}${text}`;
        return;
      }
      if (text === "") return; // 空的尾块在整篇里不占位，那点空隙还留在 tail 里
      surplus = true;
      out += `${gap}${text}`;
    });
    return out + (surplus ? eol : l.tail);
  };

  return {
    crepe,
    getMarkdown: () => crepe.getMarkdown(),
    getMarkdownFast: () => canonicalMarkdown(),
    getMarkdownFull: () => getSegmenter()(crepe.editor.ctx.get(editorViewCtx).state.doc).full,

    getView: () => crepe.editor.ctx.get(editorViewCtx),
    isComposing: () => crepe.editor.ctx.get(editorViewCtx).composing,

    getOutline: () => {
      const items: OutlineItem[] = [];
      crepe.editor.ctx
        .get(editorViewCtx)
        .state.doc.descendants((node, pos) => {
          if (node.type.name === "heading") {
            items.push({
              level: Number(node.attrs.level ?? 1),
              text: node.textContent.trim(),
              pos,
            });
          }
          return true;
        });
      return items;
    },

    revealPos: (pos) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      if (pos < 0 || pos >= view.state.doc.content.size) return;
      const dom = view.nodeDOM(pos);
      if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "start" });
      const selection = TextSelection.near(view.state.doc.resolve(pos + 1));
      view.dispatch(view.state.tr.setSelection(selection));
      view.focus();
    },

    selectText: (text) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const hit = text ? findText(view.state.doc, text) : null;
      if (!hit) return false;
      const selection = TextSelection.create(view.state.doc, hit.from, hit.to);
      view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
      view.focus();
      return true;
    },

    selectNode: (pos) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      if (pos < 0 || pos >= view.state.doc.content.size) return;
      const selection = NodeSelection.create(view.state.doc, pos);
      view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
      view.focus();
    },

    setMarkdown: async (markdown) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      await waitForCompositionEnd(view);
      // Crepe 的 setMarkdown 把宏的布尔返回值丢掉了（合成期间会推迟到 compositionend），
      // 所以这里先自己等合成结束，再关掉推迟：返回时内容必须已经生效。
      crepe.setMarkdown(markdown, { deferWhileComposing: false });
      // 整篇替换可能重建了编辑器状态（插件的 `init` 会按当时的开关重算），
      // 这里再对齐一次，确保专注模式在换文档后依然生效。
      syncFocus(view);
      // 换文档后块缓存整片失效：下一次取 Markdown 会重跑分段器并重建缓存。
      layout = null;
    },

    insertImage: (src, alt) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const type = view.state.schema.nodes["image-block"];
      if (!type) return false;
      const node = type.create({ src, alt, caption: "", ratio: 1 });
      view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
      view.focus();
      return true;
    },

    setDark: (dark) => {
      darkStyle.disabled = !dark;
      if (dark) document.head.append(darkStyle); // 保证排在浅色主题之后
      // 已经画好的 mermaid 图是按旧主题配色的，标记过期，下次进编辑区会重画。
      invalidateMermaidTheme();
    },

    selectionText: () => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const { from, to } = view.state.selection;
      if (from === to) return "";
      return view.state.doc.textBetween(from, to, "\n", "\n");
    },

    textBeforeCaret: (maxChars) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const from = view.state.selection.from;
      const start = Math.max(0, from - maxChars);
      return view.state.doc.textBetween(start, from, "\n", "\n");
    },

    textAfterCaret: (maxChars) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const to = view.state.selection.to;
      return view.state.doc.textBetween(to, Math.min(to + maxChars, view.state.doc.content.size), "\n", "\n");
    },

    insertMarkdown: (markdown) => {
      const text = markdown.trim();
      if (!text) return false;
      try {
        // Milkdown 的 insert 会先解析 Markdown 再替换选区，块级内容也能插。
        crepe.editor.action(insert(text));
        return true;
      } catch {
        return false;
      }
    },

    getFrontmatter: () => {
      const hit = findFrontmatter(crepe.editor.ctx.get(editorViewCtx).state);
      return hit ? hit.node.textContent : null;
    },

    setFrontmatter: (yaml) => {
      const view = crepe.editor.ctx.get(editorViewCtx);
      const { state } = view;
      const type = state.schema.nodes["frontmatter"];
      if (!type) return false;
      const text = yaml.replace(/\r\n/g, "\n").replace(/\n+$/, "");
      const hit = findFrontmatter(state);
      let tr = state.tr;
      if (hit) {
        if (hit.node.textContent === text) return false;
        // 只换块里的文字：光标、滚动位置和撤销历史都不受影响。
        tr = text
          ? tr.replaceWith(hit.pos + 1, hit.pos + hit.node.nodeSize - 1, state.schema.text(text))
          : tr.delete(hit.pos, hit.pos + hit.node.nodeSize);
      } else {
        if (!text) return false;
        tr = tr.insert(0, type.create(null, state.schema.text(text)));
      }
      view.dispatch(tr);
      return true;
    },

    setWritingMode: (mode) => {
      writing = mode;
      const view = crepe.editor.ctx.get(editorViewCtx);
      syncFocus(view);
      scheduleTypewriter(view);
    },

    destroy: () => crepe.destroy(),
  };
}

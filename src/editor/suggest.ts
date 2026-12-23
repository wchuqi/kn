import type { EditorView } from "@milkdown/kit/prose/view";
import type { NoteSummary } from "../lib/bridge";
import type { SuggestItem, SuggestState } from "../lib/store";
import { searchEmoji } from "../lib/emoji";
import { dateSuggestions } from "../lib/dates";
import { detectTrigger, emptyHint, type SuggestKind } from "../lib/triggers";

/**
 * 输入触发符后的补全浮层，三种触发共用一套：
 *
 * - `[[查询` → 库里的笔记（选中换成 wikilink 节点）
 * - `:查询` → 表情（接受后写进文档的是表情本身，不是短码）
 * - `@查询` → 日期（写进文档的是 `2026-12-18` 这样的普通文字）
 *
 * 只在编辑器的 DOM 上监听：每次输入后看光标前的文字命中了哪条规则，
 * 把候选项经 host.onChange 交给 React 渲染。这里只负责算匹配、处理方向键和回车，
 * 以及把选中的东西写进文档。
 */

export interface SuggestHost {
  getView: () => EditorView | null;
  getNotes: () => NoteSummary[];
  /** 浮层状态变化；null 表示关闭。 */
  onChange: (state: SuggestState | null) => void;
  /** 用户接受了补全；笔记补全里 null 表示接受的是自己输入的、还不存在的目标。 */
  onAccept: (item: SuggestItem | null) => void;
}

export interface EditorSuggest {
  /** 接受第 index 项；笔记补全里 null 表示接受输入框里自己写的目标。 */
  accept: (index: number | null) => void;
  move: (delta: number) => void;
  close: () => void;
  dispose: () => void;
}

const LIMIT = 8;

/** 按匹配程度给笔记排序：标题完全相同 > 标题前缀 > 标题包含 > 路径包含。 */
export function rankNotes(
  notes: NoteSummary[],
  query: string,
  limit = LIMIT,
): NoteSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...notes].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
  }
  const scored: { note: NoteSummary; score: number }[] = [];
  for (const note of notes) {
    const title = note.title.toLowerCase();
    let score = 0;
    if (title === q) score = 4;
    else if (title.startsWith(q)) score = 3;
    else if (title.includes(q)) score = 2;
    else if (note.rel.toLowerCase().includes(q)) score = 1;
    if (score > 0) scored.push({ note, score });
  }
  scored.sort((a, b) => b.score - a.score || b.note.mtimeMs - a.note.mtimeMs);
  return scored.slice(0, limit).map((entry) => entry.note);
}

/** 三种触发各自的候选项。 */
function buildItems(
  kind: SuggestKind,
  query: string,
  notes: NoteSummary[],
): SuggestItem[] {
  if (kind === "note") {
    return rankNotes(notes, query).map((note) => ({
      id: note.path,
      title: note.title,
      hint: note.rel,
      insert: note.rel.replace(/\.(md|markdown)$/i, ""),
      path: note.path,
    }));
  }
  if (kind === "emoji") {
    return searchEmoji(query).map((entry) => ({
      id: entry.code,
      title: entry.char,
      hint: `:${entry.code}: ${entry.label}`,
      insert: entry.char,
    }));
  }
  return dateSuggestions(query).map((entry) => ({
    id: `${entry.label}-${entry.insert}`,
    title: entry.label,
    hint: entry.hint,
    insert: entry.insert,
  }));
}

function caretRect(selection: Selection): DOMRect {
  const range = selection.getRangeAt(0).cloneRange();
  range.collapse(true);
  const rects = range.getClientRects();
  if (rects.length > 0) return rects[0];
  const el = selection.anchorNode?.parentElement;
  return el ? el.getBoundingClientRect() : new DOMRect(0, 0, 0, 0);
}

export function attachEditorSuggest(
  root: HTMLElement,
  host: SuggestHost,
): EditorSuggest {
  let state: SuggestState | null = null;
  /** 触发补全的那段文字（含触发符）在文档里的范围。 */
  let range: { kind: SuggestKind; query: string; from: number; to: number } | null = null;

  const publish = (next: SuggestState | null): void => {
    state = next;
    host.onChange(next);
  };

  const close = (): void => {
    if (!state && !range) return;
    range = null;
    publish(null);
  };

  const update = (): void => {
    const view = host.getView();
    const selection = window.getSelection();
    if (!view || !selection || !selection.isCollapsed || selection.rangeCount === 0) {
      close();
      return;
    }
    const node = selection.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) {
      close();
      return;
    }
    const before = (node.textContent ?? "").slice(0, selection.anchorOffset);
    let pos: number;
    try {
      pos = view.posAtDOM(node, selection.anchorOffset);
    } catch {
      close();
      return;
    }
    const hit = detectTrigger(before, pos);
    if (!hit) {
      close();
      return;
    }
    const items = buildItems(hit.kind, hit.query, host.getNotes());
    // 笔记补全在没有候选但用户写了目标时保留浮层（回车创建）；表情和日期没候选就安静关掉，
    // 免得在正文里打出 `注意:` 这种东西时弹一个空框。
    const keep = items.length > 0 || (hit.kind === "note" && hit.query.trim().length > 0);
    if (!keep) {
      close();
      return;
    }
    range = { kind: hit.kind, query: hit.query, from: hit.from, to: hit.to };
    const rect = caretRect(selection);
    publish({
      kind: hit.kind,
      query: hit.query,
      items,
      active: 0,
      emptyHint: emptyHint(hit.kind, hit.query),
      x: rect.left,
      y: rect.bottom + 6,
    });
  };

  const move = (delta: number): void => {
    if (!state || state.items.length === 0) return;
    const count = state.items.length;
    publish({ ...state, active: (state.active + delta + count) % count });
  };

  const accept = (index: number | null): void => {
    const view = host.getView();
    const current = range;
    const item = index === null ? null : (state?.items[index] ?? null);
    range = null;
    publish(null);
    if (!view || !current) return;
    const { from, to } = current;
    if (from < 0 || to > view.state.doc.content.size) return;
    if (current.kind === "note") {
      const type = view.state.schema.nodes["wikilink"];
      if (!type) return;
      const target = item ? item.insert : current.query.trim();
      if (!target) return;
      const tr = view.state.tr.replaceWith(
        from,
        to,
        type.create({ target, alias: null }),
      );
      view.dispatch(tr.scrollIntoView());
      view.focus();
      host.onAccept(item);
      return;
    }
    // 表情和日期是纯文本，直接替换掉触发符加查询。
    if (!item) return;
    view.dispatch(view.state.tr.insertText(item.insert, from, to));
    view.focus();
    host.onAccept(item);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!state || event.isComposing) return;
    const key = event.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      move(key === "ArrowDown" ? 1 : -1);
    } else if (key === "Enter" || key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (state.items.length > 0) accept(state.active);
      else if (state.kind === "note" && state.query.trim()) accept(null);
      else close();
    } else if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const onSelectionChange = (): void => {
    if (state) update();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (!state) return;
    const target = event.target;
    if (target instanceof Element && target.closest(".kn-suggest")) return;
    if (target instanceof Node && root.contains(target)) return;
    close();
  };

  root.addEventListener("input", update);
  root.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("pointerdown", onPointerDown, true);

  return {
    accept,
    move,
    close,
    dispose: () => {
      root.removeEventListener("input", update);
      root.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown, true);
      close();
    },
  };
}

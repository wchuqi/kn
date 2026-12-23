import { stripExt } from "./paths";

/**
 * 文件树排序（ArcMD internal/app/sidebar.go:3062-3085 sortMenu / treedrag.go:129-160 arrangeNodes）。
 *
 * 三种：手动排序（""；ArcMD 按拖动后的顺序，KN 没有手动拖动排序，沿用 Rust list_dir 的默认序）、
 * 按名称（name，目录在前 + CompareNaturalText）、按修改时间（modified，目录在前 + 新→旧）。
 * 每个库的每个目录各记一个模式，存在 settings.treeSorts。
 */
export type TreeSortMode = "" | "name" | "modified";

export const TREE_SORT_MODES: TreeSortMode[] = ["", "name", "modified"];

export const TREE_SORT_LABELS: Record<TreeSortMode, string> = {
  "": "手动排序",
  name: "按名称",
  modified: "按修改时间（新→旧）",
};

/** 比较键：目录用名字，文档先去掉 .md（ArcMD vault.Title(rel)）；比较时再折大小写。 */
export function treeSortTitle(node: { name: string; isDir: boolean }): string {
  return node.isDir ? node.name : stripExt(node.name);
}

/** Unicode 十进制数字按数值折成 ASCII（ArcMD internal/document/sort.go:92-103 naturalRune）。 */
function naturalChar(ch: string): string {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp > 0x7f && /\p{Nd}/u.test(ch)) {
    let first = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first -= 1;
    return String((cp - first) % 10);
  }
  return ch.toLowerCase();
}

/** ArcMD model.CompareNaturalText（internal/document/sort.go:67-90）：逐字符比，数字段比数值。 */
export function compareNaturalText(a: string, b: string): number {
  const sa = Array.from(a, naturalChar).join("");
  const sb = Array.from(b, naturalChar).join("");
  let i = 0;
  let j = 0;
  while (i < sa.length && j < sb.length) {
    const ca = sa.charCodeAt(i);
    const cb = sb.charCodeAt(j);
    if (ca >= 48 && ca <= 57 && cb >= 48 && cb <= 57) {
      let ea = i;
      while (ea < sa.length) {
        const c = sa.charCodeAt(ea);
        if (c < 48 || c > 57) break;
        ea += 1;
      }
      let eb = j;
      while (eb < sb.length) {
        const c = sb.charCodeAt(eb);
        if (c < 48 || c > 57) break;
        eb += 1;
      }
      const na = sa.slice(i, ea).replace(/^0+/, "");
      const nb = sb.slice(j, eb).replace(/^0+/, "");
      if (na.length !== nb.length) return na.length - nb.length;
      if (na !== nb) return na < nb ? -1 : 1;
      i = ea;
      j = eb;
      continue;
    }
    if (ca !== cb) return ca < cb ? -1 : 1;
    i += 1;
    j += 1;
  }
  return sa.length - i - (sb.length - j);
}

export interface SortableTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  mtimeMs?: number | null;
  children?: SortableTreeNode[];
}

/** 一层目录的排序：目录在前；名称按自然序，修改时间按新→旧；空模式保持原序（ArcMD 手动排序）。 */
export function sortTreeChildren<T extends SortableTreeNode>(nodes: T[], mode: TreeSortMode): T[] {
  if (!mode) return nodes;
  const copy = [...nodes];
  if (mode === "modified") {
    copy.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0);
    });
  } else {
    copy.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      const byTitle = compareNaturalText(treeSortTitle(a), treeSortTitle(b));
      if (byTitle !== 0) return byTitle;
      const na = a.name.toLowerCase();
      const nb = b.name.toLowerCase();
      return na < nb ? -1 : na > nb ? 1 : 0;
    });
  }
  return copy;
}

/** 递归排序整棵树（ArcMD treedrag.go:129-160 arrangeNodes）：每个子目录用自己的模式。 */
export function sortTreeNodes<T extends SortableTreeNode>(
  nodes: T[],
  dir: string,
  modeOf: (dir: string) => TreeSortMode,
): T[] {
  return sortTreeChildren(nodes, modeOf(dir)).map((node) =>
    node.isDir && node.children
      ? { ...node, children: sortTreeNodes(node.children, node.path, modeOf) }
      : node,
  );
}

/** 把 settings.treeSorts[vault] 里的目录模式取出来；未知值当作手动排序。 */
export function treeSortOf(
  treeSorts: Record<string, Record<string, string>>,
  vault: string | null | undefined,
  dir: string,
): TreeSortMode {
  const mode = vault ? treeSorts[vault]?.[dir.toLowerCase()] : undefined;
  return mode === "name" || mode === "modified" ? mode : "";
}

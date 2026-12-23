/** Windows 路径的小工具。前端拿到的路径一律是后端给的绝对路径，分隔符为 `\`。 */

export function dirname(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (i < 0) return "";
  const head = trimmed.slice(0, i);
  // 盘符根目录："D:\note.md" → "D:\"
  return /^[A-Za-z]:$/.test(head) ? head + "\\" : head;
}

export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return i < 0 ? trimmed : trimmed.slice(i + 1);
}

/** 空间显示名（ArcMD 侧栏 spaceEditMenu 的「重命名空间…」）：设过自定义名就用它，否则用文件夹名。 */
export function spaceDisplayName(path: string | null | undefined, names: Record<string, string>): string {
  if (!path) return "";
  const custom = names[path]?.trim();
  return custom || basename(path);
}

/** 去掉最后一个扩展名；没有扩展名或以点开头时原样返回。 */
export function stripExt(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

export function join(dir: string, name: string): string {
  return dir.endsWith("\\") || dir.endsWith("/") ? dir + name : dir + "\\" + name;
}

/** child 是否就是 parent 本身或位于 parent 之内（Windows 路径不区分大小写）。 */
export function isWithin(parent: string, child: string): boolean {
  const a = parent.toLowerCase().replace(/[\\/]+$/, "");
  const b = child.toLowerCase();
  return b === a || b.startsWith(a + "\\") || b.startsWith(a + "/");
}

/** 把 from 换成 to，保留 from 之后的部分；child 不在 from 之内时返回 null。 */
export function replacePrefix(
  child: string,
  from: string,
  to: string,
): string | null {
  if (!isWithin(from, child)) return null;
  if (child.length === from.length) return to;
  return to + child.slice(from.length);
}

/** 从 fromDir 指向 target 的相对路径；跨盘符时返回 null。 */
export function relativeFrom(fromDir: string, target: string): string | null {
  const split = (p: string): string[] =>
    p.replace(/[\\/]+$/, "").split(/[\\/]/).filter((part) => part.length > 0);
  const from = split(fromDir);
  const to = split(target);
  if ((from[0] ?? "").toLowerCase() !== (to[0] ?? "").toLowerCase()) return null;
  let i = 0;
  while (i < from.length && i < to.length && from[i].toLowerCase() === to[i].toLowerCase()) {
    i += 1;
  }
  const up = new Array(from.length - i).fill("..") as string[];
  return [...up, ...to.slice(i)].join("\\");
}

/** 相对库的路径，用于显示。 */
export function relativeTo(parent: string, child: string): string {
  return replacePrefix(child, parent, "")?.replace(/^[\\/]+/, "") ?? child;
}

/** 复制用的库内相对路径（ArcMD copypath.go:15-38 relativeCopyPath）：正斜杠、无前导 ./、无尾随 /；含 .. 段或不在库内时返回 null。 */
export function relativeCopyPath(parent: string, child: string): string | null {
  const rel = replacePrefix(child, parent, "");
  if (rel === null) return null;
  const parts = rel.replace(/\\/g, "/").split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0 || parts.some((part) => part === "..")) return null;
  return parts.join("/");
}

const ABSOLUTE = /^[A-Za-z]:[\\/]|^\\\\|^\//;

/**
 * 把文档里的图片地址解析成绝对路径。
 *
 * 网络地址、data:、blob: 等原样返回 null（不需要解析）；相对路径按笔记所在目录解析。
 */
export function resolveRelative(
  docPath: string | null,
  src: string,
): string | null {
  if (!src) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) return null;
  if (ABSOLUTE.test(src)) return src;
  if (!docPath) return null;

  const base = dirname(docPath);
  const parts = base.split(/[\\/]/).filter((p) => p.length > 0);
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? "") ? parts.shift()! : "";
  for (const seg of src.split(/[\\/]/)) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 0) parts.pop();
      continue;
    }
    parts.push(seg);
  }
  const tail = parts.join("\\");
  if (drive) return `${drive}\\${tail}`;
  return tail.startsWith("\\\\") ? tail : `\\${tail}`;
}

/**
 * 图片相对路径的百分号解码（ArcMD internal/app/document.go:2629 unescapeImagePath：PathUnescape，失败保留原串）。
 * 写入端由 Rust save_asset 按 attachmentdir.go:308-322 的 imagePathEscaper 转义空格 / # / ? 等。
 */
export function decodeImagePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Windows 文件名里不能出现的字符。 */
const ILLEGAL = /[\\/:*?"<>|]/;

export function validateName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "名称不能为空";
  if (ILLEGAL.test(trimmed)) return '名称不能包含 \\ / : * ? " < > |';
  if (trimmed.startsWith(".") || trimmed.endsWith(".")) return "名称不能以点开头或结尾";
  if (trimmed.length > 200) return "名称太长";
  return null;
}

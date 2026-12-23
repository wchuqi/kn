/**
 * 附件目录的三个「文档旁」模式（ArcMD internal/app/attachmentdir.go:93-136 resolveDocAssetDest /
 * internal/app/sidebar.go:2764-2798 的「附件目录」子菜单）：
 * - assets：文档旁的 assets/（默认）
 * - assets-subdir：文档旁的 assets/文档名/
 * - per-doc：文档同名的 .assets/
 *
 * 默认目录名可以改（ArcMD internal/space/space.go:171-188 CleanAssetsDirName / attachmentdir.go:458-522）：
 * 留空即 assets，非法名（隐藏名、node_modules、带路径分隔符或特殊字符、以 .assets 结尾）由对话框拦下。
 * 自定义文件夹、按文档名建子目录、空间级附件目录没搬。
 * 每库的模式记在 settings.attachmentDirs（库路径 → 模式），默认档不存；
 * 自定义目录名记在 settings.attachmentNames（库路径 → 名字），默认 assets 不存。
 */

export const ATTACHMENT_DIR_MODES = ["assets", "assets-subdir", "per-doc"] as const;
export type AttachmentDirMode = (typeof ATTACHMENT_DIR_MODES)[number];

export const ATTACHMENT_DIR_LABELS: Record<string, string> = {
  assets: "文档旁的 assets（默认）",
  "assets-subdir": "文档旁的 assets/文档名",
  "per-doc": "文档同名的 .assets",
};

/** 当前库的附件目录模式：没记或不认识 → 默认的 assets。 */
export function attachmentModeFor(
  dirs: Record<string, string> | null | undefined,
  vault: string | null,
): AttachmentDirMode {
  const mode = vault ? dirs?.[vault] : undefined;
  return mode === "assets-subdir" || mode === "per-doc" ? mode : "assets";
}

/** 改一个库的附件目录模式，返回新对象；默认档不存（删掉该库的覆盖）。 */
export function withAttachmentDir(
  dirs: Record<string, string>,
  vault: string,
  mode: string,
): Record<string, string> {
  const next = { ...dirs };
  if (mode === "assets-subdir" || mode === "per-doc") next[vault] = mode;
  else delete next[vault];
  return next;
}

/** 设置文件里只认两种非默认模式，其它丢掉（ArcMD attachmentdir.go:57-68 默认即 assets）。 */
export function parseAttachmentDirs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [vault, mode] of Object.entries(raw as Record<string, unknown>)) {
    if (mode === "assets-subdir" || mode === "per-doc") out[vault] = mode;
  }
  return out;
}

/** 默认附件目录名归一（ArcMD internal/space/space.go:171-188 CleanAssetsDirName）：trim 后空或 assets 归默认；非法名 ok:false。 */
export function cleanAssetsDirName(raw: string): { name: string; ok: boolean } {
  const name = raw.trim();
  if (name === "" || name === "assets") return { name: "", ok: true };
  if (name === "." || name === ".." || name.startsWith(".") || name === "node_modules") {
    return { name: "", ok: false };
  }
  const bad = ["/", ":", "*", "?", '"', "<", ">", "|"];
  for (const ch of name) {
    if (ch.charCodeAt(0) < 32 || ch === String.fromCharCode(92) || bad.includes(ch)) {
      return { name: "", ok: false };
    }
  }
  if (name.toLowerCase().endsWith(".assets")) return { name: "", ok: false };
  return { name, ok: true };
}

/** 当前库的默认附件目录名：没记或空 → assets（ArcMD space.go:190-197 AssetsName）。 */
export function assetsNameFor(
  names: Record<string, string> | null | undefined,
  vault: string | null,
): string {
  const name = vault ? names?.[vault] : undefined;
  return typeof name === "string" && name !== "" ? name : "assets";
}

/** 改一个库的自定义目录名（name 是 cleanAssetsDirName 归一的非默认名）；空串删掉覆盖。 */
export function withAttachmentName(
  names: Record<string, string>,
  vault: string,
  name: string,
): Record<string, string> {
  const next = { ...names };
  if (name !== "") next[vault] = name;
  else delete next[vault];
  return next;
}

/** 设置文件里的自定义附件目录名：只收 cleanAssetsDirName 认可的非默认名。 */
export function parseAttachmentNames(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [vault, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const cleaned = cleanAssetsDirName(value);
    if (cleaned.ok && cleaned.name !== "") out[vault] = cleaned.name;
  }
  return out;
}

/** 子菜单与提示里的附件目录名（ArcMD attachmentdir.go:246-264 attachmentModeLabel）；custom 是当前库的默认目录名。 */
export function attachmentDirLabel(mode: AttachmentDirMode, custom: string): string {
  const aname = custom === "" ? "assets" : custom;
  if (mode === "per-doc") return "文档同名的 .assets";
  if (mode === "assets-subdir") return "文档旁的 " + aname + "/文档名";
  return aname === "assets" ? "文档旁的 assets（默认）" : "文档旁的 " + aname + "（默认）";
}

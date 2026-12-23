/**
 * 主题只有两件事：模式（跟随系统 / 浅色 / 深色）和强调色。
 * 颜色本身写在 `styles/appearance.css` 里，这里只管「现在该用哪一组」并写到 `<html>` 上。
 */

export type ThemeMode = "system" | "light" | "dark";
export type Accent = "blue" | "green" | "violet" | "orange" | "rose";
/** 编辑区宽度档位：content 是适合阅读的窄栏，wide 放宽，full 铺满窗口。 */
export type EditorWidth = "content" | "wide" | "full";

export const THEME_MODES: { id: ThemeMode; label: string }[] = [
  { id: "system", label: "跟随系统" },
  { id: "light", label: "浅色" },
  { id: "dark", label: "深色" },
];

export const ACCENTS: { id: Accent; label: string }[] = [
  { id: "blue", label: "湖蓝" },
  { id: "green", label: "松绿" },
  { id: "violet", label: "藤紫" },
  { id: "orange", label: "琥珀" },
  { id: "rose", label: "玫瑰" },
];

export const EDITOR_WIDTHS: { id: EditorWidth; label: string }[] = [
  { id: "content", label: "标准" },
  { id: "wide", label: "宽" },
  { id: "full", label: "铺满" },
];

export function isEditorWidth(value: unknown): value is EditorWidth {
  return value === "content" || value === "wide" || value === "full";
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

export function isAccent(value: unknown): value is Accent {
  return ACCENTS.some((accent) => accent.id === value);
}

/** 模式加上系统当前的状态，得出实际用不用深色。 */
export function resolveDark(mode: ThemeMode, systemDark: boolean): boolean {
  return mode === "system" ? systemDark : mode === "dark";
}

/**
 * 把结果写到 `<html>` 上：深色是一个 class，强调色是一个 data 属性。
 * 同时存一份到 localStorage，`index.html` 里的内联脚本在首帧之前就能读到，
 * 避免启动时闪一下白。
 */
export function applyTheme(dark: boolean, accent: Accent): void {
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.dataset.accent = accent;
  try {
    localStorage.setItem("kn-theme", dark ? "dark" : "light");
    localStorage.setItem("kn-accent", accent);
  } catch {
    /* 隐私模式下 localStorage 可能不可用，只影响首帧的预判 */
  }
}

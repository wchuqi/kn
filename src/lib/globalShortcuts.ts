/**
 * 全局快捷键（PLAN §119）：Sip `src/utils/globalShortcuts.ts` 的 KN 适配版。
 *
 * 这里只有纯逻辑，不碰 DOM、不碰 Tauri：
 * - 5 个系统级动作的定义与默认值（默认只启用「静默剪藏剪贴板」Ctrl+Alt+O）；
 * - 键位字符串的归一与合法性（至少 Ctrl / Alt 之一，或单独 F1–F24；系统保留键不给绑）；
 * - 录制按键 → cancel / clear / ignore / invalid / shortcut；
 * - 设置文件里的覆盖值 → 生效表；冲突检测、互换、恢复默认；
 * - 剪贴板文本分类（空 / 链接 / 纯文本闪念 / 太短不识别）。
 *
 * 键位规范形沿用 `keymap.ts` 的 `Ctrl+Alt+O` 写法，Rust 侧 `global-hotkey` 直接认。
 */

import { RESERVED_KEYS, eventToKey, normalizeKey } from "./keymap.ts";

export type GlobalShortcutActionId =
  | "clipClipboard"
  | "openClipboard"
  | "toggleWindow"
  | "openCommand"
  | "toggleVocab";

export interface GlobalShortcutDef {
  id: GlobalShortcutActionId;
  title: string;
  description: string;
  /** 默认键位；`null` 表示默认留空、按需设置。 */
  defaultShortcut: string | null;
  defaultEnabled: boolean;
  category: "capture" | "window" | "command" | "vocab";
}

export const GLOBAL_SHORTCUT_DEFS: readonly GlobalShortcutDef[] = [
  {
    id: "clipClipboard",
    title: "静默剪藏剪贴板",
    description: "复制链接或文字后按一下，直接收进「剪藏/」：链接抓正文，文字存成闪念。",
    defaultShortcut: "Ctrl+Alt+O",
    defaultEnabled: true,
    category: "capture",
  },
  {
    id: "openClipboard",
    title: "剪贴板链接直读",
    description: "唤起 KN 并把剪贴板里的链接直接送进阅读收件箱抓正文预览（默认留空，按需设置）。",
    defaultShortcut: null,
    defaultEnabled: true,
    category: "capture",
  },
  {
    id: "toggleWindow",
    title: "唤起 / 隐藏 KN",
    description: "在任意应用中一键显示或收起 KN 主窗口（默认留空，按需设置）。",
    defaultShortcut: null,
    defaultEnabled: true,
    category: "window",
  },
  {
    id: "openCommand",
    title: "全局速搜与命令面板",
    description: "唤起 KN 并直接打开命令面板（默认留空，按需设置）。",
    defaultShortcut: null,
    defaultEnabled: true,
    category: "command",
  },
  {
    id: "toggleVocab",
    title: "唤起摸鱼背单词",
    description: "显示或隐藏摸鱼背单词小窗（默认留空，按需设置）。",
    defaultShortcut: null,
    defaultEnabled: true,
    category: "vocab",
  },
];

const GLOBAL_SHORTCUT_DEF_MAP = GLOBAL_SHORTCUT_DEFS.reduce(
  (acc, def) => {
    acc[def.id] = def;
    return acc;
  },
  {} as Record<GlobalShortcutActionId, GlobalShortcutDef>,
);

export interface GlobalShortcutBinding {
  shortcut: string | null;
  enabled: boolean;
}

export type GlobalShortcutOverrides = Partial<Record<GlobalShortcutActionId, GlobalShortcutBinding>>;

/** 设置文件里与全局快捷键有关的字段（`Settings` 的子集）。 */
export interface GlobalShortcutSettings {
  globalShortcutsEnabled?: boolean;
  globalShortcuts?: GlobalShortcutOverrides;
}

export interface ResolvedGlobalShortcuts {
  masterEnabled: boolean;
  bindings: Record<GlobalShortcutActionId, GlobalShortcutBinding>;
}

export interface GlobalShortcutConflict {
  id: GlobalShortcutActionId;
  title: string;
}

export type KeyCaptureResult =
  | { kind: "cancel" }
  | { kind: "clear" }
  | { kind: "ignore" }
  | { kind: "invalid"; reason: string }
  | { kind: "shortcut"; shortcut: string };

export type GlobalShortcutState = "paused" | "disabled" | "unset" | "error" | "active" | "pending";

export interface GlobalShortcutRuntime {
  masterEnabled: boolean;
  /** 动作 → Rust 实际注册成功的快捷键。 */
  registered: Partial<Record<GlobalShortcutActionId, string>>;
  /** 动作 → 注册失败原因。 */
  failures: Partial<Record<GlobalShortcutActionId, string>>;
}

export interface GlobalShortcutStatus {
  state: GlobalShortcutState;
  label: string;
}

const PURE_MODIFIER_KEYS = new Set([
  "control",
  "ctrl",
  "alt",
  "option",
  "altgraph",
  "shift",
  "meta",
  "os",
  "super",
  "command",
  "capslock",
  "numlock",
  "scrolllock",
  "fn",
  "fnlock",
  "dead",
  "unidentified",
  "contextmenu",
]);

const FUNCTION_KEY = /^F([1-9]|1[0-9]|2[0-4])$/;

export function describeGlobalShortcut(actionId: string): GlobalShortcutDef | undefined {
  return GLOBAL_SHORTCUT_DEF_MAP[actionId as GlobalShortcutActionId];
}

export function globalShortcutTitle(actionId: string): string {
  return describeGlobalShortcut(actionId)?.title ?? actionId;
}

/** 这个组合能不能当系统级热键：至少 Ctrl / Alt 之一，或单独 F1–F24；系统保留键不行。 */
export function isValidGlobalShortcut(key: string): boolean {
  const normalized = normalizeKey(key);
  if (!normalized) return false;
  if (RESERVED_KEYS.includes(normalized)) return false;
  const parts = normalized.split("+");
  const base = parts[parts.length - 1];
  if (parts.includes("Ctrl") || parts.includes("Alt")) return true;
  return parts.length === 1 && FUNCTION_KEY.test(base);
}

/** 任意写法 → 规范形；空或非法返回 `null`。 */
export function normalizeGlobalShortcut(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const normalized = normalizeKey(trimmed);
  if (!normalized || !isValidGlobalShortcut(normalized)) return null;
  return normalized;
}

/** 展示用键帽：`Ctrl+Alt+O` → `["Ctrl", "Alt", "O"]`。 */
export function formatGlobalShortcutParts(shortcut: string | null | undefined): string[] {
  const normalized = normalizeGlobalShortcut(shortcut);
  if (!normalized) return [];
  return normalized.split("+");
}

export function formatGlobalShortcutLabel(shortcut: string | null | undefined): string {
  return formatGlobalShortcutParts(shortcut).join("+");
}

/** 键盘事件 → 录制结果（Sip `keyEventToShortcut` 的 KN 适配）。 */
export function keyEventToShortcut(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): KeyCaptureResult {
  const raw = event.key || "";
  if (!raw) return { kind: "ignore" };
  if (PURE_MODIFIER_KEYS.has(raw.toLowerCase())) return { kind: "ignore" };
  const hasAnyMod = Boolean(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
  if (!hasAnyMod && raw === "Escape") return { kind: "cancel" };
  if (!hasAnyMod && (raw === "Backspace" || raw === "Delete")) return { kind: "clear" };
  const key = eventToKey(event);
  if (!key) {
    return { kind: "invalid", reason: "不支持的按键，请使用字母、数字、方向键或 F1–F24" };
  }
  if (!isValidGlobalShortcut(key)) {
    return { kind: "invalid", reason: "请至少配合 Ctrl / Alt 之一使用（或单独用 F1–F24）" };
  }
  return { kind: "shortcut", shortcut: key };
}

/** 设置文件里的覆盖值 → 生效表（缺省项用默认值；非法值忽略）。 */
export function resolveGlobalShortcuts(settings: GlobalShortcutSettings = {}): ResolvedGlobalShortcuts {
  const masterEnabled = settings.globalShortcutsEnabled !== false;
  const saved = settings.globalShortcuts ?? {};
  const bindings = {} as Record<GlobalShortcutActionId, GlobalShortcutBinding>;
  for (const def of GLOBAL_SHORTCUT_DEFS) {
    const entry = saved[def.id];
    if (entry && typeof entry === "object") {
      const shortcut =
        entry.shortcut === null
          ? null
          : (normalizeGlobalShortcut(entry.shortcut) ?? def.defaultShortcut);
      bindings[def.id] = { shortcut, enabled: entry.enabled !== false };
      continue;
    }
    bindings[def.id] = { shortcut: def.defaultShortcut, enabled: def.defaultEnabled };
  }
  return { masterEnabled, bindings };
}

/** 设置文件里存下来的覆盖值合法吗（不认识的 id、非法键位都丢掉；等于默认值的项不存）。 */
export function parseGlobalShortcutOverrides(input: unknown): GlobalShortcutOverrides {
  if (!input || typeof input !== "object") return {};
  const out: GlobalShortcutOverrides = {};
  for (const [rawId, value] of Object.entries(input as Record<string, unknown>)) {
    const def = describeGlobalShortcut(rawId);
    if (!def || !value || typeof value !== "object") continue;
    const entry = value as { shortcut?: unknown; enabled?: unknown };
    let shortcut: string | null;
    if (entry.shortcut === null) {
      shortcut = null;
    } else if (typeof entry.shortcut === "string") {
      shortcut = normalizeGlobalShortcut(entry.shortcut);
      if (shortcut === null) continue;
    } else {
      continue;
    }
    const enabled = entry.enabled !== false;
    if (shortcut === def.defaultShortcut && enabled === def.defaultEnabled) continue;
    out[def.id] = { shortcut, enabled };
  }
  return out;
}

/** 这个候选键位现在被哪个动作占着（不管对方是否启用，避免重新启用时撞车）。 */
export function findGlobalShortcutConflict(
  actionId: GlobalShortcutActionId,
  candidate: string,
  resolved: ResolvedGlobalShortcuts,
): GlobalShortcutConflict | null {
  const normalized = normalizeGlobalShortcut(candidate);
  if (!normalized) return null;
  for (const def of GLOBAL_SHORTCUT_DEFS) {
    if (def.id === actionId) continue;
    const other = resolved.bindings[def.id];
    if (!other?.shortcut) continue;
    if (normalizeGlobalShortcut(other.shortcut) === normalized) {
      return { id: def.id, title: def.title };
    }
  }
  return null;
}

/** 生效表里所有重复占用的快捷键（给设置页徽章与提示用）。 */
export function globalShortcutConflicts(
  resolved: ResolvedGlobalShortcuts,
): Array<{ ids: [GlobalShortcutActionId, GlobalShortcutActionId]; shortcut: string }> {
  const out: Array<{ ids: [GlobalShortcutActionId, GlobalShortcutActionId]; shortcut: string }> = [];
  for (let i = 0; i < GLOBAL_SHORTCUT_DEFS.length; i += 1) {
    for (let j = i + 1; j < GLOBAL_SHORTCUT_DEFS.length; j += 1) {
      const a = GLOBAL_SHORTCUT_DEFS[i];
      const b = GLOBAL_SHORTCUT_DEFS[j];
      const ka = resolved.bindings[a.id].shortcut;
      const kb = resolved.bindings[b.id].shortcut;
      if (ka && kb && normalizeGlobalShortcut(ka) === normalizeGlobalShortcut(kb)) {
        out.push({ ids: [a.id, b.id], shortcut: normalizeGlobalShortcut(ka) as string });
      }
    }
  }
  return out;
}

export interface GlobalShortcutsPatch {
  globalShortcutsEnabled: boolean;
  globalShortcuts: GlobalShortcutOverrides;
}

/** 生成要写回设置文件的补丁：总开关、单项绑定 / 启用、全部恢复默认。 */
export function buildGlobalShortcutsPatch(
  current: GlobalShortcutSettings,
  updater: {
    masterEnabled?: boolean;
    binding?: Partial<Record<GlobalShortcutActionId, Partial<GlobalShortcutBinding>>>;
    resetAll?: boolean;
  },
): GlobalShortcutsPatch {
  const resolved = resolveGlobalShortcuts(current);
  const nextMaster = updater.masterEnabled ?? (updater.resetAll ? true : resolved.masterEnabled);
  const nextBindings: Record<GlobalShortcutActionId, GlobalShortcutBinding> = {
    ...resolved.bindings,
  };

  if (updater.resetAll) {
    for (const def of GLOBAL_SHORTCUT_DEFS) {
      nextBindings[def.id] = { shortcut: def.defaultShortcut, enabled: def.defaultEnabled };
    }
  }

  if (updater.binding) {
    for (const [rawId, patch] of Object.entries(updater.binding)) {
      const id = rawId as GlobalShortcutActionId;
      if (!patch || !GLOBAL_SHORTCUT_DEF_MAP[id]) continue;
      const prev = nextBindings[id];
      let shortcut = prev.shortcut;
      if (patch.shortcut !== undefined) {
        shortcut = patch.shortcut === null ? null : normalizeGlobalShortcut(patch.shortcut);
      }
      nextBindings[id] = {
        shortcut,
        enabled: patch.enabled !== undefined ? patch.enabled : prev.enabled,
      };
    }
  }

  const overrides: GlobalShortcutOverrides = {};
  for (const def of GLOBAL_SHORTCUT_DEFS) {
    const cur = nextBindings[def.id];
    if (cur.shortcut !== def.defaultShortcut || cur.enabled !== def.defaultEnabled) {
      overrides[def.id] = { shortcut: cur.shortcut, enabled: cur.enabled };
    }
  }
  return { globalShortcutsEnabled: nextMaster, globalShortcuts: overrides };
}

export function areGlobalShortcutsAtDefault(settings: GlobalShortcutSettings): boolean {
  const resolved = resolveGlobalShortcuts(settings);
  if (!resolved.masterEnabled) return false;
  return GLOBAL_SHORTCUT_DEFS.every((def) => {
    const cur = resolved.bindings[def.id];
    return cur.enabled === def.defaultEnabled && cur.shortcut === def.defaultShortcut;
  });
}

/** 该同步给 Rust 注册的热键清单：总开关关掉、单项停用或留空的都不注册。 */
export function activeGlobalShortcutBindings(
  resolved: ResolvedGlobalShortcuts,
): Array<{ action: GlobalShortcutActionId; shortcut: string }> {
  if (!resolved.masterEnabled) return [];
  const out: Array<{ action: GlobalShortcutActionId; shortcut: string }> = [];
  for (const def of GLOBAL_SHORTCUT_DEFS) {
    const binding = resolved.bindings[def.id];
    if (!binding.enabled || !binding.shortcut) continue;
    const shortcut = normalizeGlobalShortcut(binding.shortcut);
    if (shortcut) out.push({ action: def.id, shortcut });
  }
  return out;
}

/** 单项状态：全局暂停 / 已停用 / 未设置 / 需处理 / 已生效 / 待生效。 */
export function globalShortcutStatus(
  def: GlobalShortcutDef,
  binding: GlobalShortcutBinding,
  runtime: GlobalShortcutRuntime,
): GlobalShortcutStatus {
  if (!runtime.masterEnabled) return { state: "paused", label: "全局暂停" };
  if (!binding.enabled) return { state: "disabled", label: "已停用" };
  if (!binding.shortcut) return { state: "unset", label: "未设置" };
  if (runtime.failures[def.id]) return { state: "error", label: "需处理" };
  if (runtime.registered[def.id] === binding.shortcut) return { state: "active", label: "已生效" };
  return { state: "pending", label: "待生效" };
}

/* ── 剪贴板文本分类（Sip globalClipper.ts 的 KN 适配） ───────── */

export type ClipboardClipPlan =
  | { kind: "empty" }
  | { kind: "url"; url: string }
  | { kind: "text"; text: string }
  | { kind: "none" };

/** 剪贴板文本 → 空 / 链接 / 纯文本闪念 / 太短不识别。 */
export function classifyClipboardText(raw: string | null | undefined): ClipboardClipPlan {
  const text = (raw ?? "").trim();
  if (!text) return { kind: "empty" };
  if (/^https?:\/\/\S+$/i.test(text)) return { kind: "url", url: text };
  if (text.length >= 4) return { kind: "text", text };
  return { kind: "none" };
}

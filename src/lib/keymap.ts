/**
 * 可改快捷键：键位模型与合并规则（第二期 A 项）。
 *
 * 这里只有纯逻辑，不碰 DOM 也不碰设置文件：
 * - 键位字符串的规范形（`Ctrl+Shift+F`、`F8`、`Ctrl+\`）；
 * - 哪些组合能绑（系统保留键、裸字母都不能）；
 * - 一张表怎么合并（默认值 + 用户覆盖 + 清除）；
 * - 绑一个键时跟谁冲突、要把谁清掉。
 *
 * 界面（`KeymapDialog`）、设置持久化、全局 keydown 分发都读这里的结果。
 */

export interface KeymapAction {
  id: string;
  title: string;
  group: string;
  /** 默认键位；`null` 表示默认不绑。 */
  defaultKey: string | null;
  /** 固定键位：不能改也不能清除（比如保存）。 */
  fixed?: boolean;
  keywords?: string;
}

/** 用户覆盖：`null` = 清除这个动作的绑定。 */
export interface KeymapOverrides {
  [actionId: string]: string | null;
}

export type ResolvedKeymap = Record<string, string | null>;

export interface BindResult {
  ok: boolean;
  overrides: KeymapOverrides;
  /** 因为冲突被顺手清掉的动作（给提示用）。 */
  cleared: string[];
  reason?: string;
}

export const KEYMAP_GROUPS = ["文件", "导航", "界面", "模式"];

export const KEYMAP_ACTIONS: KeymapAction[] = [
  { id: "save", title: "保存当前笔记", group: "文件", defaultKey: "Ctrl+S", fixed: true, keywords: "save 保存 落盘" },
  { id: "new", title: "新建笔记", group: "文件", defaultKey: "Ctrl+N", keywords: "new note 新建" },
  { id: "new-folder", title: "新建文件夹", group: "文件", defaultKey: "Ctrl+Shift+N", keywords: "new folder 新建 文件夹" },
  { id: "daily", title: "今日笔记", group: "文件", defaultKey: "Ctrl+Alt+T", keywords: "daily note journal 每日 日记 今日" },
  { id: "close-tab", title: "关闭当前标签页", group: "文件", defaultKey: "Ctrl+W", keywords: "close tab 关闭 标签" },
  { id: "open-vault", title: "打开库…", group: "文件", defaultKey: "Ctrl+Shift+O", keywords: "vault 库 打开 切换" },
  { id: "switch", title: "快速切换笔记", group: "导航", defaultKey: "Ctrl+O", keywords: "open switch 打开 切换 笔记" },
  { id: "palette", title: "命令面板", group: "导航", defaultKey: "Ctrl+P", keywords: "command palette 命令 面板" },
  { id: "search", title: "全文搜索", group: "导航", defaultKey: "Ctrl+Shift+F", keywords: "search 搜索 查找 全文" },
  { id: "replace-all", title: "在所有文档中查找和替换", group: "导航", defaultKey: "Ctrl+Shift+R", keywords: "replace all find 替换 查找 全部" },
  { id: "cycle-tab", title: "下一个标签页", group: "导航", defaultKey: "Ctrl+Tab", keywords: "tab 标签 切换 下一个" },
  { id: "back", title: "后退", group: "导航", defaultKey: "Ctrl+[", keywords: "back history 后退 返回 历史" },
  { id: "forward", title: "前进", group: "导航", defaultKey: "Ctrl+]", keywords: "forward history 前进 历史" },
  { id: "sidebar", title: "显示或隐藏侧栏", group: "界面", defaultKey: "Ctrl+B", keywords: "sidebar 侧栏 文件树" },
  { id: "right", title: "显示或隐藏右侧面板", group: "界面", defaultKey: "Ctrl+\\", keywords: "memory backlinks tags 记忆 反向链接 标签" },
  { id: "appearance", title: "打开外观设置", group: "界面", defaultKey: "Ctrl+,", keywords: "appearance theme 外观 主题 强调色" },
  { id: "overview", title: "记忆总览", group: "界面", defaultKey: "Ctrl+Shift+M", keywords: "memory 记忆 总览 曲线" },
  { id: "ai", title: "AI 写作面板", group: "界面", defaultKey: "Ctrl+J", keywords: "ai 写作 助手 面板" },
  { id: "agent", title: "Agent 对话面板", group: "界面", defaultKey: "Ctrl+Shift+A", keywords: "agent acp dsh 智能体 对话 面板" },
  { id: "zoom-in", title: "放大页面", group: "界面", defaultKey: "Ctrl+=", keywords: "zoom in 放大 页面 缩放" },
  { id: "zoom-out", title: "缩小页面", group: "界面", defaultKey: "Ctrl+-", keywords: "zoom out 缩小 页面 缩放" },
  { id: "zoom-reset", title: "重置页面缩放", group: "界面", defaultKey: "Ctrl+0", keywords: "zoom reset 重置 页面 缩放" },
  { id: "full-width", title: "切换全宽显示", group: "界面", defaultKey: "Ctrl+Alt+P", keywords: "full width 全宽 铺满 列宽" },
  { id: "reload", title: "从磁盘重新载入", group: "文件", defaultKey: "Ctrl+R", keywords: "reload refresh 重新载入 刷新 磁盘" },
  { id: "focus", title: "专注模式", group: "模式", defaultKey: "F8", keywords: "focus 专注 沉浸 写作" },
  { id: "typewriter", title: "打字机模式", group: "模式", defaultKey: "F9", keywords: "typewriter 打字机 居中" },
];

/** 系统 / 保留组合：不给绑，绑上也拿不到（浏览器或系统先吃掉）。 */
export const RESERVED_KEYS = [
  "Ctrl+C",
  "Ctrl+V",
  "Ctrl+X",
  "Ctrl+Z",
  "Ctrl+Y",
  "Ctrl+A",
  "Ctrl+Shift+Z",
  "Ctrl+Alt+Delete",
  "Ctrl+Shift+Escape",
  "Alt+F4",
  "Ctrl+Shift+Tab",
];

export const RESERVED_HINT = "Ctrl+C / Ctrl+V / Ctrl+Z 这类系统键不能占用";

const MODIFIERS = ["Ctrl", "Alt", "Shift"];
const PURE_MODIFIER_KEYS = new Set([
  "Control",
  "Alt",
  "Shift",
  "Meta",
  "AltGraph",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "Dead",
  "Unidentified",
  "OS",
  "ContextMenu",
]);

const KEY_ALIASES: Record<string, string> = {
  esc: "Escape",
  escape: "Escape",
  return: "Enter",
  space: "Space",
  spacebar: "Space",
  del: "Delete",
  delete: "Delete",
  backspace: "Backspace",
  tab: "Tab",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
  insert: "Insert",
  plus: "+",
  minus: "-",
  comma: ",",
  period: ".",
  slash: "/",
  backslash: "\\",
  semicolon: ";",
  quote: "'",
  bracketleft: "[",
  bracketright: "]",
  backquote: "`",
  grave: "`",
};

const BARE_KEY_OK = /^F([1-9]|1[0-9]|2[0-4])$/;

/** 把一段键名归一：`esc` → `Escape`、`a` → `A`、`f8` → `F8`、`\\` → `\\`。 */
function normalizeBaseKey(raw: string): string | null {
  // 空格键的 `event.key` 就是一个空格，trim 之前先认出来。
  if (raw === " ") return "Space";
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const alias = KEY_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  if (/^[a-z]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^[0-9]$/.test(trimmed)) return trimmed;
  if (BARE_KEY_OK.test(trimmed.toUpperCase())) return trimmed.toUpperCase();
  if (PURE_MODIFIER_KEYS.has(trimmed)) return trimmed;
  if (trimmed.length === 1) return trimmed;
  return null;
}

/** 任意写法 → 规范形；非法返回 `null`。 */
export function normalizeKey(input: string): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  // `Ctrl++`：末尾那个 `+` 是要绑的键。
  const trailingPlus = raw.endsWith("++");
  const body = trailingPlus ? raw.slice(0, -1) : raw;
  const tokens = body.split("+").map((part) => part.trim());
  const modifiers = new Set<string>();
  let base: string | null = null;
  for (const token of tokens) {
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "command" || lower === "meta" || lower === "mod") {
      modifiers.add("Ctrl");
      continue;
    }
    if (lower === "alt" || lower === "option") {
      modifiers.add("Alt");
      continue;
    }
    if (lower === "shift") {
      modifiers.add("Shift");
      continue;
    }
    const key = normalizeBaseKey(token);
    if (!key || PURE_MODIFIER_KEYS.has(key)) return null;
    if (base && base !== key) return null;
    base = key;
  }
  // `Ctrl++`：末尾那个 `+` 是要绑的键（它本身不能带修饰键之外的键）。
  if (trailingPlus) {
    if (base) return null;
    base = "+";
  }
  if (!base) return null;
  const parts = MODIFIERS.filter((name) => modifiers.has(name));
  parts.push(base);
  return parts.join("+");
}

/** 这个组合能不能绑（系统保留键与裸字母不行；单独的 F 键可以）。 */
export function isBindableKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (!normalized) return false;
  if (RESERVED_KEYS.includes(normalized)) return false;
  const parts = normalized.split("+");
  const base = parts[parts.length - 1];
  const hasModifier = parts.length > 1;
  if (hasModifier) return true;
  return BARE_KEY_OK.test(base);
}

/** 键盘事件 → 规范形；纯修饰键或不能绑的组合返回 `null`。 */
export function eventToKey(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): string | null {
  const raw = event.key;
  if (!raw || PURE_MODIFIER_KEYS.has(raw)) return null;
  const base = normalizeBaseKey(raw);
  if (!base || PURE_MODIFIER_KEYS.has(base)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(base);
  const key = parts.join("+");
  return isBindableKey(key) ? key : null;
}

/** 展示用写法（先阶段只有 Windows，所以 Ctrl 就是 Ctrl）。 */
export function formatKey(key: string): string {
  return normalizeKey(key) ?? key;
}

export function describeAction(actionId: string): KeymapAction | undefined {
  return KEYMAP_ACTIONS.find((action) => action.id === actionId);
}

export function actionTitle(actionId: string): string {
  return describeAction(actionId)?.title ?? actionId;
}

/** 默认表 + 用户覆盖 → 生效表（固定动作忽略覆盖，非法值忽略）。 */
export function resolveKeymap(overrides: KeymapOverrides = {}): ResolvedKeymap {
  const resolved: ResolvedKeymap = {};
  for (const action of KEYMAP_ACTIONS) {
    resolved[action.id] = action.defaultKey ? formatKey(action.defaultKey) : null;
    if (action.fixed) continue;
    if (!Object.prototype.hasOwnProperty.call(overrides, action.id)) continue;
    const value = overrides[action.id];
    if (value === null) {
      resolved[action.id] = null;
      continue;
    }
    if (typeof value !== "string") continue;
    const normalized = normalizeKey(value);
    if (normalized && isBindableKey(normalized)) resolved[action.id] = normalized;
  }
  return resolved;
}

/** 这个组合现在归谁（可跳过某个动作）。 */
export function keyOwner(
  resolved: ResolvedKeymap,
  key: string,
  exceptActionId?: string,
): string | null {
  const normalized = formatKey(key);
  for (const action of KEYMAP_ACTIONS) {
    if (action.id === exceptActionId) continue;
    if (resolved[action.id] === normalized) return action.id;
  }
  return null;
}

export function actionKey(resolved: ResolvedKeymap, actionId: string): string | null {
  return resolved[actionId] ?? null;
}

/** 从事件里找该跑哪个动作（要跑的那个键位表由调用方给）。 */
export function actionForEvent(
  resolved: ResolvedKeymap,
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
  },
): { actionId: string; key: string } | null {
  const candidates = [eventToKey(event)];
  // `Ctrl+Shift+Tab` 这类「带方向的同一个键」：先按原样找，找不到再往掉 Shift 找一次，
  // 这样「下一个标签页」一个绑定就管两个方向（动作自己看 event.shiftKey 决定方向）。
  if (event.shiftKey) {
    candidates.push(eventToKey({ ...event, shiftKey: false }));
  }
  for (const key of candidates) {
    if (!key) continue;
    for (const action of KEYMAP_ACTIONS) {
      if (resolved[action.id] === key) return { actionId: action.id, key };
    }
  }
  return null;
}

function withOverride(
  overrides: KeymapOverrides,
  actionId: string,
  value: string | null,
  action: KeymapAction,
): KeymapOverrides {
  const next: KeymapOverrides = { ...overrides };
  // 绑回默认值就把覆盖删掉，设置文件保持干净。
  if (value !== null && action.defaultKey && formatKey(action.defaultKey) === value) {
    delete next[actionId];
    return next;
  }
  next[actionId] = value;
  return next;
}

/** 绑 / 清一个动作的键位；冲突时顺手清掉占着这个键的那个动作。 */
export function setBinding(
  overrides: KeymapOverrides,
  actionId: string,
  key: string | null,
): BindResult {
  const action = describeAction(actionId);
  if (!action) {
    return { ok: false, overrides, cleared: [], reason: "未知的快捷键动作" };
  }
  if (action.fixed) {
    return { ok: false, overrides, cleared: [], reason: `「${action.title}」是固定键位，不能改` };
  }
  if (key === null) {
    return { ok: true, overrides: withOverride(overrides, actionId, null, action), cleared: [] };
  }
  const normalized = normalizeKey(key);
  if (!normalized || !isBindableKey(normalized)) {
    return {
      ok: false,
      overrides,
      cleared: [],
      reason: RESERVED_KEYS.includes(normalized ?? "") ? RESERVED_HINT : "这个组合不能绑（至少要一个 Ctrl / Alt / Shift，或者用 F1–F24）",
    };
  }
  const resolved = resolveKeymap(overrides);
  const holder = keyOwner(resolved, normalized, actionId);
  let next = overrides;
  const cleared: string[] = [];
  if (holder) {
    const holderAction = describeAction(holder);
    if (holderAction?.fixed) {
      return {
        ok: false,
        overrides,
        cleared: [],
        reason: `「${holderAction.title}」占着 ${normalized}，它是固定键位`,
      };
    }
    next = withOverride(next, holder, null, holderAction as KeymapAction);
    cleared.push(holder);
  }
  next = withOverride(next, actionId, normalized, action);
  return { ok: true, overrides: next, cleared };
}

/** 设置文件里存下来的覆盖值合法吗（不认识的 id、非法键位都丢掉）。 */
export function parseKeymapOverrides(input: unknown): KeymapOverrides {
  if (!input || typeof input !== "object") return {};
  const out: KeymapOverrides = {};
  for (const [actionId, value] of Object.entries(input as Record<string, unknown>)) {
    const action = describeAction(actionId);
    if (!action || action.fixed) continue;
    if (value === null) {
      out[actionId] = null;
      continue;
    }
    if (typeof value !== "string") continue;
    const normalized = normalizeKey(value);
    if (!normalized || !isBindableKey(normalized)) continue;
    if (action.defaultKey && formatKey(action.defaultKey) === normalized) continue;
    out[actionId] = normalized;
  }
  return out;
}

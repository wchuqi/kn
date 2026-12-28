// 全局快捷键的纯函数自检：node scripts/global-shortcuts-check.mjs
// 键位合法性 / 录制结果 / 设置覆盖清洗 / 生效表 / 冲突与互换 / 同步清单 / 状态徽章 / 剪贴板文本分类。
import {
  GLOBAL_SHORTCUT_DEFS,
  activeGlobalShortcutBindings,
  areGlobalShortcutsAtDefault,
  buildGlobalShortcutsPatch,
  classifyClipboardText,
  findGlobalShortcutConflict,
  formatGlobalShortcutLabel,
  formatGlobalShortcutParts,
  globalShortcutConflicts,
  globalShortcutStatus,
  globalShortcutTitle,
  isValidGlobalShortcut,
  keyEventToShortcut,
  normalizeGlobalShortcut,
  parseGlobalShortcutOverrides,
  resolveGlobalShortcuts,
} from "../src/lib/globalShortcuts.ts";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`✅ ${name}`);
  } else {
    failed += 1;
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/* ── 定义与默认值 ─────────────────────────────────────────── */

check(
  "5 个全局动作：默认只启用静默剪藏 Ctrl+Alt+O，其余留空",
  GLOBAL_SHORTCUT_DEFS.length === 5 &&
    GLOBAL_SHORTCUT_DEFS[0].id === "clipClipboard" &&
    GLOBAL_SHORTCUT_DEFS[0].defaultShortcut === "Ctrl+Alt+O" &&
    GLOBAL_SHORTCUT_DEFS[0].defaultEnabled === true &&
    GLOBAL_SHORTCUT_DEFS.slice(1).every((def) => def.defaultShortcut === null && def.defaultEnabled === true),
  JSON.stringify(GLOBAL_SHORTCUT_DEFS.map((def) => [def.id, def.defaultShortcut, def.defaultEnabled])),
);

check(
  "动作标题可查：已知 id 返回中文标题，未知 id 原样返回",
  globalShortcutTitle("clipClipboard") === "静默剪藏剪贴板" &&
    globalShortcutTitle("toggleVocab") === "唤起摸鱼背单词" &&
    globalShortcutTitle("nope") === "nope",
);

/* ── 键位合法性与规范形 ───────────────────────────────────── */

check(
  "合法全局键位：至少 Ctrl / Alt 之一，或单独 F1–F24",
  isValidGlobalShortcut("Ctrl+Alt+O") &&
    isValidGlobalShortcut("Ctrl+Shift+F") &&
    isValidGlobalShortcut("Alt+Space") &&
    isValidGlobalShortcut("F8") &&
    isValidGlobalShortcut("F24") &&
    !isValidGlobalShortcut("Shift+A") &&
    !isValidGlobalShortcut("A") &&
    !isValidGlobalShortcut("F25") &&
    !isValidGlobalShortcut("Ctrl+Alt+Delete") &&
    !isValidGlobalShortcut("Alt+F4") &&
    !isValidGlobalShortcut("Ctrl+Shift+Escape") &&
    !isValidGlobalShortcut("Ctrl+C"),
);

check(
  "规范形：大小写 / 顺序 / 别名归一，非法与保留键返回 null",
  normalizeGlobalShortcut("ctrl+alt+o") === "Ctrl+Alt+O" &&
    normalizeGlobalShortcut("Alt+Ctrl+O") === "Ctrl+Alt+O" &&
    normalizeGlobalShortcut("control+option+p") === "Ctrl+Alt+P" &&
    normalizeGlobalShortcut("f8") === "F8" &&
    normalizeGlobalShortcut("Shift+A") === null &&
    normalizeGlobalShortcut("Ctrl+Alt+Delete") === null &&
    normalizeGlobalShortcut("") === null &&
    normalizeGlobalShortcut(null) === null,
);

check(
  "键帽拆分：Ctrl+Alt+O → [Ctrl, Alt, O]，空值 → []",
  JSON.stringify(formatGlobalShortcutParts("Ctrl+Alt+O")) === JSON.stringify(["Ctrl", "Alt", "O"]) &&
    formatGlobalShortcutLabel("ctrl+alt+o") === "Ctrl+Alt+O" &&
    formatGlobalShortcutParts(null).length === 0 &&
    formatGlobalShortcutLabel("Shift+A") === "",
);

/* ── 录制结果 ─────────────────────────────────────────────── */

check(
  "录制：纯修饰键忽略、Esc 取消、⌫ / Delete 清除",
  keyEventToShortcut({ key: "Control", ctrlKey: true }).kind === "ignore" &&
    keyEventToShortcut({ key: "Alt", altKey: true }).kind === "ignore" &&
    keyEventToShortcut({ key: "Shift", shiftKey: true }).kind === "ignore" &&
    keyEventToShortcut({ key: "Escape" }).kind === "cancel" &&
    keyEventToShortcut({ key: "Backspace" }).kind === "clear" &&
    keyEventToShortcut({ key: "Delete" }).kind === "clear",
);

check(
  "录制：Ctrl+Alt+O / F8 得到规范键位；Shift+A 与保留键给原因",
  (() => {
    const a = keyEventToShortcut({ key: "o", ctrlKey: true, altKey: true });
    const b = keyEventToShortcut({ key: "F8" });
    const c = keyEventToShortcut({ key: "A", shiftKey: true });
    const d = keyEventToShortcut({ key: "Escape", ctrlKey: true, shiftKey: true });
    return (
      a.kind === "shortcut" &&
      a.shortcut === "Ctrl+Alt+O" &&
      b.kind === "shortcut" &&
      b.shortcut === "F8" &&
      c.kind === "invalid" &&
      c.reason.includes("Ctrl") &&
      c.reason.includes("Alt") &&
      d.kind === "invalid"
    );
  })(),
);

/* ── 设置覆盖清洗与生效表 ─────────────────────────────────── */

check(
  "覆盖清洗：不认识的 id、非法键位、等于默认值的项都丢掉",
  (() => {
    const parsed = parseGlobalShortcutOverrides({
      clipClipboard: { shortcut: "Ctrl+Alt+O", enabled: true },
      openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true },
      toggleWindow: { shortcut: "Shift+A", enabled: true },
      openCommand: { shortcut: null, enabled: false },
      bogus: { shortcut: "Ctrl+Alt+K", enabled: true },
      toggleVocab: { shortcut: "Ctrl+Alt+V", enabled: false },
    });
    return (
      !("clipClipboard" in parsed) &&
      parsed.openClipboard?.shortcut === "Ctrl+Alt+P" &&
      !("toggleWindow" in parsed) &&
      parsed.openCommand?.shortcut === null &&
      parsed.openCommand?.enabled === false &&
      !("bogus" in parsed) &&
      parsed.toggleVocab?.shortcut === "Ctrl+Alt+V" &&
      parsed.toggleVocab?.enabled === false &&
      JSON.stringify(parseGlobalShortcutOverrides(null)) === "{}" &&
      JSON.stringify(parseGlobalShortcutOverrides("x")) === "{}"
    );
  })(),
);

check(
  "生效表：缺省用默认值，覆盖生效，总开关缺省开",
  (() => {
    const base = resolveGlobalShortcuts({});
    const custom = resolveGlobalShortcuts({
      globalShortcutsEnabled: false,
      globalShortcuts: {
        clipClipboard: { shortcut: null, enabled: true },
        openClipboard: { shortcut: "Ctrl+Alt+P", enabled: false },
      },
    });
    return (
      base.masterEnabled === true &&
      base.bindings.clipClipboard.shortcut === "Ctrl+Alt+O" &&
      base.bindings.clipClipboard.enabled === true &&
      base.bindings.openClipboard.shortcut === null &&
      custom.masterEnabled === false &&
      custom.bindings.clipClipboard.shortcut === null &&
      custom.bindings.openClipboard.shortcut === "Ctrl+Alt+P" &&
      custom.bindings.openClipboard.enabled === false &&
      custom.bindings.toggleWindow.shortcut === null
    );
  })(),
);

check(
  "写回补丁：只存与默认不同的项；恢复默认清空覆盖；总开关单独存",
  (() => {
    const bind = buildGlobalShortcutsPatch({}, { binding: { openClipboard: { shortcut: "Ctrl+Alt+P" } } });
    const clear = buildGlobalShortcutsPatch({}, { binding: { clipClipboard: { shortcut: null } } });
    const master = buildGlobalShortcutsPatch({}, { masterEnabled: false });
    const reset = buildGlobalShortcutsPatch(
      {
        globalShortcutsEnabled: false,
        globalShortcuts: { openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true } },
      },
      { resetAll: true },
    );
    return (
      bind.globalShortcutsEnabled === true &&
      bind.globalShortcuts.openClipboard?.shortcut === "Ctrl+Alt+P" &&
      !("clipClipboard" in bind.globalShortcuts) &&
      clear.globalShortcuts.clipClipboard?.shortcut === null &&
      master.globalShortcutsEnabled === false &&
      Object.keys(master.globalShortcuts).length === 0 &&
      reset.globalShortcutsEnabled === true &&
      Object.keys(reset.globalShortcuts).length === 0
    );
  })(),
);

check(
  "是否默认：默认 true；总开关关 / 单项停用 / 改键后 false",
  areGlobalShortcutsAtDefault({}) &&
    !areGlobalShortcutsAtDefault({ globalShortcutsEnabled: false }) &&
    !areGlobalShortcutsAtDefault({ globalShortcuts: { clipClipboard: { shortcut: "Ctrl+Alt+O", enabled: false } } }) &&
    !areGlobalShortcutsAtDefault({ globalShortcuts: { openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true } } }),
);

/* ── 冲突、互换与同步清单 ─────────────────────────────────── */

check(
  "冲突检测：同键位被别的动作占着时返回对方标题；自己不算",
  (() => {
    const resolved = resolveGlobalShortcuts({
      globalShortcuts: { openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true } },
    });
    const hit = findGlobalShortcutConflict("toggleWindow", "Ctrl+Alt+P", resolved);
    const self = findGlobalShortcutConflict("openClipboard", "Ctrl+Alt+P", resolved);
    const free = findGlobalShortcutConflict("toggleWindow", "Ctrl+Alt+K", resolved);
    const conflicts = globalShortcutConflicts(resolved);
    return (
      hit?.id === "openClipboard" &&
      hit?.title === "剪贴板链接直读" &&
      self === null &&
      free === null &&
      conflicts.length === 0
    );
  })(),
);

check(
  "重复占用清单：两个动作同键位时列出来",
  (() => {
    const resolved = resolveGlobalShortcuts({
      globalShortcuts: {
        openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true },
        toggleWindow: { shortcut: "Ctrl+Alt+P", enabled: true },
      },
    });
    const conflicts = globalShortcutConflicts(resolved);
    return (
      conflicts.length === 1 &&
      conflicts[0].shortcut === "Ctrl+Alt+P" &&
      conflicts[0].ids.includes("openClipboard") &&
      conflicts[0].ids.includes("toggleWindow")
    );
  })(),
);

check(
  "同步清单：只给启用且非空的；总开关关掉给空数组",
  (() => {
    const base = activeGlobalShortcutBindings(resolveGlobalShortcuts({}));
    const paused = activeGlobalShortcutBindings(resolveGlobalShortcuts({ globalShortcutsEnabled: false }));
    const disabled = activeGlobalShortcutBindings(
      resolveGlobalShortcuts({ globalShortcuts: { clipClipboard: { shortcut: "Ctrl+Alt+O", enabled: false } } }),
    );
    const two = activeGlobalShortcutBindings(
      resolveGlobalShortcuts({ globalShortcuts: { openClipboard: { shortcut: "Ctrl+Alt+P", enabled: true } } }),
    );
    return (
      base.length === 1 &&
      base[0].action === "clipClipboard" &&
      base[0].shortcut === "Ctrl+Alt+O" &&
      paused.length === 0 &&
      disabled.length === 0 &&
      two.length === 2 &&
      two.some((item) => item.action === "openClipboard" && item.shortcut === "Ctrl+Alt+P")
    );
  })(),
);

/* ── 状态徽章 ─────────────────────────────────────────────── */

check(
  "状态徽章：暂停 / 停用 / 未设置 / 需处理 / 已生效 / 待生效",
  (() => {
    const def = GLOBAL_SHORTCUT_DEFS[0];
    const binding = { shortcut: "Ctrl+Alt+O", enabled: true };
    const paused = globalShortcutStatus(def, binding, { masterEnabled: false, registered: {}, failures: {} });
    const disabled = globalShortcutStatus(def, { ...binding, enabled: false }, { masterEnabled: true, registered: {}, failures: {} });
    const unset = globalShortcutStatus(def, { shortcut: null, enabled: true }, { masterEnabled: true, registered: {}, failures: {} });
    const error = globalShortcutStatus(def, binding, {
      masterEnabled: true,
      registered: {},
      failures: { clipClipboard: "被占用" },
    });
    const active = globalShortcutStatus(def, binding, {
      masterEnabled: true,
      registered: { clipClipboard: "Ctrl+Alt+O" },
      failures: {},
    });
    const pending = globalShortcutStatus(def, binding, { masterEnabled: true, registered: {}, failures: {} });
    return (
      paused.state === "paused" &&
      paused.label === "全局暂停" &&
      disabled.state === "disabled" &&
      disabled.label === "已停用" &&
      unset.state === "unset" &&
      unset.label === "未设置" &&
      error.state === "error" &&
      error.label === "需处理" &&
      active.state === "active" &&
      active.label === "已生效" &&
      pending.state === "pending" &&
      pending.label === "待生效"
    );
  })(),
);

/* ── 剪贴板文本分类 ───────────────────────────────────────── */

check(
  "剪贴板分类：空 / 链接 / 纯文本闪念 / 太短不识别",
  (() => {
    const empty = classifyClipboardText("");
    const blank = classifyClipboardText("   \n ");
    const url = classifyClipboardText("  https://example.com/a?b=1  ");
    const http = classifyClipboardText("http://example.com");
    const text = classifyClipboardText("  这是一段足够长的剪贴板文字  ");
    const short = classifyClipboardText("abc");
    const bare = classifyClipboardText("www.example.com");
    return (
      empty.kind === "empty" &&
      blank.kind === "empty" &&
      url.kind === "url" &&
      url.url === "https://example.com/a?b=1" &&
      http.kind === "url" &&
      text.kind === "text" &&
      text.text === "这是一段足够长的剪贴板文字" &&
      short.kind === "none" &&
      bare.kind === "text"
    );
  })(),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

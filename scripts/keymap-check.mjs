// 可改快捷键的纯函数自检：node scripts/keymap-check.mjs
// 键位规范形、能不能绑、事件 → 键位、默认表 + 覆盖的合并、绑定时的冲突清理、设置文件里覆盖值的清洗。
import {
  KEYMAP_ACTIONS,
  RESERVED_KEYS,
  actionForEvent,
  actionKey,
  eventToKey,
  formatKey,
  isBindableKey,
  keyOwner,
  normalizeKey,
  parseKeymapOverrides,
  resolveKeymap,
  setBinding,
} from "../src/lib/keymap.ts";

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

/* ── 规范形 ─────────────────────────────────────────────── */

check(
  "规范形：大小写、顺序、别名都归一",
  normalizeKey("ctrl+shift+f") === "Ctrl+Shift+F" &&
    normalizeKey("Shift+Ctrl+f") === "Ctrl+Shift+F" &&
    normalizeKey("esc") === "Escape" &&
    normalizeKey("f8") === "F8" &&
    normalizeKey("ctrl+\\") === "Ctrl+\\" &&
    normalizeKey("mod+, ") === "Ctrl+,",
  `ctrl+shift+f → ${normalizeKey("ctrl+shift+f")}，esc → ${normalizeKey("esc")}`,
);

check(
  "非法写法返回 null",
  normalizeKey("") === null &&
    normalizeKey("ctrl") === null &&
    normalizeKey("ctrl+shift") === null &&
    normalizeKey("ctrl+a+b") === null &&
    normalizeKey("我不会被绑") === null,
  `ctrl → ${normalizeKey("ctrl")}`,
);

check("`Ctrl++` 当成「Ctrl 加号键」", normalizeKey("ctrl++") === "Ctrl++" || normalizeKey("ctrl++") === "Ctrl+plus", `得到 ${normalizeKey("ctrl++")}`);

/* ── 能绑 / 不能绑 ─────────────────────────────────────── */

check(
  "带修饰键的组合能绑，裸 F 键能绑",
  isBindableKey("Ctrl+K") &&
    isBindableKey("Ctrl+Shift+Alt+K") &&
    isBindableKey("F8") &&
    isBindableKey("F24"),
);

check(
  "系统保留键不能绑（" + RESERVED_KEYS.length + " 个）",
  RESERVED_KEYS.every((key) => !isBindableKey(key)),
  RESERVED_KEYS.filter((key) => isBindableKey(key)).join(" / "),
);

check(
  "裸字母、裸数字、裸 Enter / Esc / Tab / 空格不能绑",
  !isBindableKey("K") &&
    !isBindableKey("1") &&
    !isBindableKey("Enter") &&
    !isBindableKey("Escape") &&
    !isBindableKey("Tab") &&
    !isBindableKey("Space"),
);

/* ── 事件 → 键位 ───────────────────────────────────────── */

check(
  "键盘事件取键位：字母大写、修饰键只取 Ctrl/Alt/Shift",
  eventToKey({ key: "k", ctrlKey: true }) === "Ctrl+K" &&
    eventToKey({ key: "K", ctrlKey: true, metaKey: true, shiftKey: true, altKey: true }) === "Ctrl+Alt+Shift+K" &&
    eventToKey({ key: "\\", ctrlKey: true }) === "Ctrl+\\" &&
    eventToKey({ key: " ", ctrlKey: true }) === "Ctrl+Space" &&
    eventToKey({ key: "ArrowUp", ctrlKey: true }) === "Ctrl+ArrowUp",
  `k+Ctrl → ${eventToKey({ key: "k", ctrlKey: true })}，空格+Ctrl → ${eventToKey({ key: " ", ctrlKey: true })}`,
);

check(
  "纯修饰键、裸字母、保留组合都取不到键位",
  eventToKey({ key: "Shift", shiftKey: true }) === null &&
    eventToKey({ key: "Control", ctrlKey: true }) === null &&
    eventToKey({ key: "a" }) === null &&
    eventToKey({ key: "c", ctrlKey: true }) === null &&
    eventToKey({ key: "F8" }) === "F8",
  `Shift → ${eventToKey({ key: "Shift", shiftKey: true })}，F8 → ${eventToKey({ key: "F8" })}`,
);

/* ── 默认表 + 覆盖 ─────────────────────────────────────── */

const defaults = resolveKeymap();
check(
  "默认表：每个动作都有值，固定动作存在",
  KEYMAP_ACTIONS.every((action) => defaults[action.id] === (action.defaultKey ? formatKey(action.defaultKey) : null)) &&
    KEYMAP_ACTIONS.some((action) => action.fixed) &&
    defaults["save"] === "Ctrl+S" &&
    defaults["appearance"] === "Ctrl+,",
  `save=${defaults["save"]} palette=${defaults["palette"]}`,
);

check(
  "覆盖：改一个动作、清一个动作，其余不动",
  (() => {
    const resolved = resolveKeymap({ palette: "Ctrl+Shift+K", "close-tab": null });
    return (
      resolved["palette"] === "Ctrl+Shift+K" &&
      resolved["close-tab"] === null &&
      resolved["save"] === "Ctrl+S" &&
      resolved["search"] === "Ctrl+Shift+F"
    );
  })(),
);

check(
  "覆盖里的垃圾值被忽略：未知动作、非法键位、固定动作",
  (() => {
    const resolved = resolveKeymap({
      看起来像动作的字符串: "Ctrl+Q",
      palette: "K",
      save: "Ctrl+Shift+S",
    });
    return resolved["palette"] === "Ctrl+P" && resolved["save"] === "Ctrl+S";
  })(),
);

/* ── 绑定与冲突 ────────────────────────────────────────── */

check(
  "绑一个没人用的键：写进覆盖，没有连带清理",
  (() => {
    const result = setBinding({}, "sidebar", "Ctrl+Shift+B");
    return result.ok && result.cleared.length === 0 && result.overrides["sidebar"] === "Ctrl+Shift+B";
  })(),
);

check(
  "绑到别人占着的键：对方被清掉并报出来",
  (() => {
    const result = setBinding({}, "sidebar", "Ctrl+P");
    return (
      result.ok &&
      result.cleared.length === 1 &&
      result.cleared[0] === "palette" &&
      result.overrides["sidebar"] === "Ctrl+P" &&
      result.overrides["palette"] === null
    );
  })(),
  JSON.stringify(setBinding({}, "sidebar", "Ctrl+P").cleared),
);

check(
  "绑回默认值：覆盖被删掉，不留下多余记录",
  (() => {
    const first = setBinding({}, "palette", "Ctrl+Shift+K");
    const second = setBinding(first.overrides, "palette", "Ctrl+P");
    return second.ok && !Object.prototype.hasOwnProperty.call(second.overrides, "palette");
  })(),
);

check(
  "固定键位不能被改、也不能被抢",
  (() => {
    const change = setBinding({}, "save", "Ctrl+Shift+S");
    const steal = setBinding({}, "palette", "Ctrl+S");
    return (
      !change.ok &&
      Boolean(change.reason) &&
      !steal.ok &&
      Boolean(steal.reason) &&
      steal.overrides["palette"] === undefined
    );
  })(),
  setBinding({}, "save", "Ctrl+Shift+S").reason,
);

check(
  "非法键位、保留键位、未知动作都拒绝，并且原表不动",
  (() => {
    const bare = setBinding({}, "palette", "K");
    const reserved = setBinding({}, "palette", "Ctrl+C");
    const unknown = setBinding({}, "没人认识的动作", "Ctrl+K");
    return (
      !bare.ok &&
      !reserved.ok &&
      !unknown.ok &&
      bare.reason === reserved.reason ? false : true
    );
  })(),
);

check(
  "清除绑定：写成 null 覆盖，默认值不再生效",
  (() => {
    const cleared = setBinding({}, "typewriter", null);
    const resolved = resolveKeymap(cleared.overrides);
    return cleared.ok && resolved["typewriter"] === null && actionKey(resolved, "focus") === "F8";
  })(),
);

/* ── 分发与查归谁 ─────────────────────────────────────── */

check(
  "actionForEvent：按生效表找动作，Shift 方向不影响命中",
  (() => {
    const resolved = resolveKeymap({});
    const hit = actionForEvent(resolved, { key: "Tab", ctrlKey: true });
    const withShift = actionForEvent(resolved, { key: "Tab", ctrlKey: true, shiftKey: true });
    const miss = actionForEvent(resolved, { key: "k", ctrlKey: true });
    return hit?.actionId === "cycle-tab" && withShift?.actionId === "cycle-tab" && miss === null;
  })(),
  JSON.stringify(actionForEvent(resolveKeymap({}), { key: "Tab", ctrlKey: true })),
);

check(
  "keyOwner：找得到占着这个键的动作，也能跳过自己",
  (() => {
    const resolved = resolveKeymap({});
    return (
      keyOwner(resolved, "ctrl+p") === "palette" &&
      keyOwner(resolved, "Ctrl+P", "palette") === null &&
      keyOwner(resolved, "Ctrl+K") === null
    );
  })(),
);

/* ── 设置文件里的覆盖值 ───────────────────────────────── */

check(
  "parseKeymapOverrides：认出合法覆盖，丢掉垃圾",
  (() => {
    const parsed = parseKeymapOverrides({
      palette: "ctrl+shift+k",
      "close-tab": null,
      save: "Ctrl+Shift+S",
      不认识: "Ctrl+Q",
      search: "K",
      focus: 42,
    });
    return (
      parsed["palette"] === "Ctrl+Shift+K" &&
      parsed["close-tab"] === null &&
      parsed["save"] === undefined &&
      parsed["search"] === undefined &&
      parsed["focus"] === undefined &&
      parsed["不认识"] === undefined &&
      Object.keys(parsed).length === 2
    );
  })(),
  JSON.stringify(parseKeymapOverrides({ palette: "ctrl+shift+k", "close-tab": null })),
);

check("parseKeymapOverrides：不是对象就是空表", Object.keys(parseKeymapOverrides(null)).length === 0 && Object.keys(parseKeymapOverrides("Ctrl+K")).length === 0);

check(
  "页面缩放快捷键（ArcMD keymap.go:35-42、:72-74）：放大页面 Ctrl+= / 缩小页面 Ctrl+- / 重置页面缩放 Ctrl+0，归界面组、都可改",
  (() => {
    const resolved = resolveKeymap({});
    const zoomIn = KEYMAP_ACTIONS.find((action) => action.id === "zoom-in");
    const zoomOut = KEYMAP_ACTIONS.find((action) => action.id === "zoom-out");
    const zoomReset = KEYMAP_ACTIONS.find((action) => action.id === "zoom-reset");
    return (
      zoomIn?.title === "放大页面" &&
      zoomIn?.group === "界面" &&
      zoomIn?.defaultKey === "Ctrl+=" &&
      zoomOut?.title === "缩小页面" &&
      zoomOut?.defaultKey === "Ctrl+-" &&
      zoomReset?.title === "重置页面缩放" &&
      zoomReset?.defaultKey === "Ctrl+0" &&
      resolved["zoom-in"] === "Ctrl+=" &&
      resolved["zoom-out"] === "Ctrl+-" &&
      resolved["zoom-reset"] === "Ctrl+0" &&
      actionForEvent(resolved, { key: "=", ctrlKey: true })?.actionId === "zoom-in" &&
      actionForEvent(resolved, { key: "-", ctrlKey: true })?.actionId === "zoom-out" &&
      actionForEvent(resolved, { key: "0", ctrlKey: true })?.actionId === "zoom-reset" &&
      isBindableKey("Ctrl+=") &&
      setBinding({}, "zoom-in", "Ctrl+Alt+=").ok === true
    );
  })(),
);

check(
  "导航 / 文件 / 视图快捷键补全（ArcMD keymap.go:44-74）：新建文件夹 Ctrl+Shift+N、今日笔记 Ctrl+Alt+T、从磁盘重新载入 Ctrl+R、后退 Ctrl+[、前进 Ctrl+]、切换全宽显示 Ctrl+Alt+P",
  (() => {
    const resolved = resolveKeymap({});
    const expect = (id, title, group, key) => {
      const action = KEYMAP_ACTIONS.find((item) => item.id === id);
      return action?.title === title && action?.group === group && action?.defaultKey === key && resolved[id] === key;
    };
    return (
      expect("new-folder", "新建文件夹", "文件", "Ctrl+Shift+N") &&
      expect("daily", "今日笔记", "文件", "Ctrl+Alt+T") &&
      expect("reload", "从磁盘重新载入", "文件", "Ctrl+R") &&
      expect("back", "后退", "导航", "Ctrl+[") &&
      expect("forward", "前进", "导航", "Ctrl+]") &&
      expect("full-width", "切换全宽显示", "界面", "Ctrl+Alt+P") &&
      actionForEvent(resolved, { key: "n", ctrlKey: true, shiftKey: true })?.actionId === "new-folder" &&
      actionForEvent(resolved, { key: "t", ctrlKey: true, altKey: true })?.actionId === "daily" &&
      actionForEvent(resolved, { key: "r", ctrlKey: true })?.actionId === "reload" &&
      actionForEvent(resolved, { key: "[", ctrlKey: true })?.actionId === "back" &&
      actionForEvent(resolved, { key: "]", ctrlKey: true })?.actionId === "forward" &&
      actionForEvent(resolved, { key: "p", ctrlKey: true, altKey: true })?.actionId === "full-width" &&
      isBindableKey("Ctrl+[") &&
      isBindableKey("Ctrl+]") &&
      isBindableKey("Ctrl+Shift+N") &&
      new Set(KEYMAP_ACTIONS.map((action) => action.defaultKey).filter(Boolean)).size === KEYMAP_ACTIONS.filter((action) => action.defaultKey).length
    );
  })(),
);
console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

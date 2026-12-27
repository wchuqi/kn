import { useEffect, useMemo, useRef, useState } from "react";
import {
  closeKeymap,
  resetGlobalShortcuts,
  resetKeymap,
  setGlobalShortcutBinding,
  setGlobalShortcutEnabled,
  setGlobalShortcutsMaster,
  setKeymapBinding,
} from "../app/controller";
import { useStore } from "../lib/store";
import {
  KEYMAP_ACTIONS,
  KEYMAP_GROUPS,
  RESERVED_HINT,
  actionTitle,
  eventToKey,
  formatKey,
} from "../lib/keymap";
import {
  GLOBAL_SHORTCUT_DEFS,
  formatGlobalShortcutLabel,
  globalShortcutStatus,
  globalShortcutTitle,
  keyEventToShortcut,
  type GlobalShortcutActionId,
  type GlobalShortcutRuntime,
} from "../lib/globalShortcuts";
import { Icon } from "./icons";

/**
 * 快捷键设置页：列动作 → 点键位录制 → 冲突顺手清掉对方。
 * 上半部分是全局快捷键（PLAN §119，Sip SettingsShortcutsPanel 的 KN 适配）：
 * 总开关、5 个系统级动作的键位录制 / 启停 / 状态徽章 / 恢复默认。
 * 键位模型的规则都在 `src/lib/keymap.ts` 与 `src/lib/globalShortcuts.ts`，这里只管交互。
 */
export function KeymapDialog() {
  const open = useStore((state) => state.keymapOpen);
  const keymap = useStore((state) => state.keymap);
  const globalShortcuts = useStore((state) => state.globalShortcuts);
  const globalShortcutFailures = useStore((state) => state.globalShortcutFailures);
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<string | null>(null);
  const [recordingGlobal, setRecordingGlobal] = useState<GlobalShortcutActionId | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setRecording(null);
    setRecordingGlobal(null);
    setNote(null);
  }, [open]);

  // Esc：录制中只取消这一次录制，否则关掉面板。
  // 这个 effect 跟着 recording 重挂，但**不能**在里面重置状态——否则刚点开的录制会被立刻清掉。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (recording || recordingGlobal) {
        setRecording(null);
        setRecordingGlobal(null);
      } else closeKeymap();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, recording, recordingGlobal]);

  // 录制：拿捕获阶段的 keydown，别让按键落到底下的界面或全局快捷键上。
  useEffect(() => {
    if (!open || !recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const pureModifier = ["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(event.key);
      if (pureModifier) return;
      if (event.key === "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if ((event.key === "Backspace" || event.key === "Delete") && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        const result = setKeymapBinding(recording, null);
        setNote(result.ok ? `「${actionTitle(recording)}」已改成不绑键` : result.reason ?? null);
        setRecording(null);
        return;
      }
      const key = eventToKey(event);
      if (!key) {
        setNote(`至少要一个 Ctrl / Alt / Shift，或者用 F1–F24；${RESERVED_HINT}`);
        return;
      }
      const result = setKeymapBinding(recording, key);
      if (!result.ok) {
        setNote(result.reason ?? "这个组合不能绑");
        return;
      }
      const cleared = result.cleared.map(actionTitle).join("、");
      setNote(cleared ? `${formatKey(key)} 给了「${actionTitle(recording)}」；「${cleared}」原来的键位已清除` : `「${actionTitle(recording)}」改成 ${formatKey(key)}`);
      setRecording(null);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, recording]);

  // 全局快捷键录制：至少 Ctrl / Alt 之一（或单独 F1–F24）；Esc 取消，⌫ / Delete 清除。
  useEffect(() => {
    if (!open || !recordingGlobal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const result = keyEventToShortcut(event);
      if (result.kind === "ignore") return;
      event.preventDefault();
      event.stopPropagation();
      if (result.kind === "cancel") {
        setRecordingGlobal(null);
        return;
      }
      if (result.kind === "clear") {
        const res = setGlobalShortcutBinding(recordingGlobal, null);
        setNote(res.ok ? `「${globalShortcutTitle(recordingGlobal)}」已清除全局键位` : res.reason ?? null);
        setRecordingGlobal(null);
        return;
      }
      if (result.kind === "invalid") {
        setNote(result.reason);
        return;
      }
      const res = setGlobalShortcutBinding(recordingGlobal, result.shortcut);
      if (!res.ok) {
        setNote(res.reason ?? "这个组合不能绑");
        return;
      }
      const title = globalShortcutTitle(recordingGlobal);
      const label = formatGlobalShortcutLabel(result.shortcut);
      setNote(
        res.swapped
          ? `${label} 给了「${title}」；与「${res.swapped}」交换了键位`
          : `「${title}」改成 ${label}`,
      );
      setRecordingGlobal(null);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, recordingGlobal]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return KEYMAP_GROUPS.map((group) => ({
      group,
      rows: KEYMAP_ACTIONS.filter((action) => action.group === group).filter((action) => {
        if (!q) return true;
        const key = keymap[action.id] ?? "";
        const haystack = `${action.title} ${action.keywords ?? ""} ${key}`.toLowerCase();
        return haystack.includes(q);
      }),
    })).filter((entry) => entry.rows.length > 0);
  }, [query, keymap]);

  const globalRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GLOBAL_SHORTCUT_DEFS.filter((def) => {
      if (!q) return true;
      const binding = globalShortcuts.bindings[def.id];
      const haystack = `${def.title} ${def.description} ${binding.shortcut ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [query, globalShortcuts]);

  const runtime = useMemo<GlobalShortcutRuntime>(() => {
    const registered: Partial<Record<GlobalShortcutActionId, string>> = {};
    if (globalShortcuts.masterEnabled) {
      for (const def of GLOBAL_SHORTCUT_DEFS) {
        const binding = globalShortcuts.bindings[def.id];
        if (binding.enabled && binding.shortcut && !globalShortcutFailures[def.id]) {
          registered[def.id] = binding.shortcut;
        }
      }
    }
    return {
      masterEnabled: globalShortcuts.masterEnabled,
      registered,
      failures: globalShortcutFailures,
    };
  }, [globalShortcuts, globalShortcutFailures]);

  if (!open) return null;

  const rowCount = groups.reduce((sum, entry) => sum + entry.rows.length, 0);
  const showGlobal = globalRows.length > 0;

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeKeymap();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-keymap"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-keymap-title"
      >
        <h2 id="kn-keymap-title" className="kn-dialog-title">
          快捷键
        </h2>
        <button
          type="button"
          className="kn-icon-btn kn-keymap-close"
          aria-label="关闭"
          onClick={closeKeymap}
        >
          <Icon name="x" />
        </button>

        <input
          className="kn-keymap-search"
          type="search"
          value={query}
          placeholder="搜索动作或键位"
          aria-label="搜索动作或键位"
          onChange={(event) => setQuery(event.target.value)}
        />

        <div className="kn-keymap-list">
          {showGlobal && (
            <div className="kn-keymap-group kn-global-shortcuts" role="group" aria-label="全局快捷键">
              <div className="kn-global-shortcuts-head">
                <p className="kn-keymap-group-label">全局快捷键</p>
                <label className="kn-global-shortcuts-master-label">
                  <input
                    type="checkbox"
                    className="kn-global-shortcut-master"
                    checked={globalShortcuts.masterEnabled}
                    aria-label="全局快捷键总开关"
                    onChange={(event) => {
                      setGlobalShortcutsMaster(event.target.checked);
                      setNote(event.target.checked ? "全局快捷键已开启" : "全局快捷键已暂停");
                      setRecordingGlobal(null);
                    }}
                  />
                  <span>启用全局快捷键</span>
                </label>
                <button
                  type="button"
                  className="kn-keymap-reset kn-global-shortcuts-reset"
                  onClick={() => {
                    resetGlobalShortcuts();
                    setNote("全局快捷键已恢复默认");
                    setRecordingGlobal(null);
                  }}
                >
                  恢复默认
                </button>
              </div>
              <p className="kn-global-shortcuts-hint">
                在任意应用里都能按；默认只启用「静默剪藏剪贴板」。点键位录制，Esc 取消，⌫ / Delete 清除。
              </p>
              {globalRows.map((def) => {
                const binding = globalShortcuts.bindings[def.id];
                const status = globalShortcutStatus(def, binding, runtime);
                const isRecording = recordingGlobal === def.id;
                const failure = globalShortcutFailures[def.id];
                return (
                  <div className="kn-global-shortcut-row" data-action={def.id} key={def.id}>
                    <div className="kn-global-shortcut-info">
                      <span className="kn-global-shortcut-title">{def.title}</span>
                      <span className="kn-global-shortcut-desc">{def.description}</span>
                      {failure && (
                        <span className="kn-global-shortcut-error" role="alert">
                          注册失败：{failure}
                        </span>
                      )}
                    </div>
                    <span
                      className={`kn-global-shortcut-status is-${status.state}`}
                      data-state={status.state}
                    >
                      {status.label}
                    </span>
                    <input
                      type="checkbox"
                      className="kn-global-shortcut-enabled"
                      checked={binding.enabled}
                      aria-label={`启用 ${def.title}`}
                      onChange={(event) => {
                        setGlobalShortcutEnabled(def.id, event.target.checked);
                        setNote(
                          event.target.checked
                            ? `已启用「${def.title}」`
                            : `已停用「${def.title}」`,
                        );
                        setRecordingGlobal(null);
                      }}
                    />
                    <button
                      type="button"
                      className="kn-keymap-key kn-global-shortcut-key"
                      data-key={binding.shortcut ?? ""}
                      aria-label={`${def.title} 的全局键位`}
                      onClick={() => {
                        setNote(null);
                        setRecording(null);
                        setRecordingGlobal(isRecording ? null : def.id);
                      }}
                    >
                      {isRecording ? (
                        <span className="kn-keymap-keys is-asking">…</span>
                      ) : binding.shortcut ? (
                        <span className="kn-keymap-keys">
                          {formatGlobalShortcutLabel(binding.shortcut)
                            .split("+")
                            .map((part, index) => (
                              <kbd key={`${part}-${index}`}>{part}</kbd>
                            ))}
                        </span>
                      ) : (
                        <span className="kn-keymap-none">未设置</span>
                      )}
                    </button>
                    {binding.shortcut && (
                      <button
                        type="button"
                        className="kn-keymap-clear kn-global-shortcut-clear"
                        aria-label={`清除 ${def.title} 的全局键位`}
                        onClick={() => {
                          const result = setGlobalShortcutBinding(def.id, null);
                          setNote(
                            result.ok
                              ? `「${def.title}」已清除全局键位`
                              : result.reason ?? null,
                          );
                          setRecordingGlobal(null);
                        }}
                      >
                        清除
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {groups.map((entry) => (
            <div className="kn-keymap-group" role="group" aria-label={entry.group} key={entry.group}>
              <p className="kn-keymap-group-label">{entry.group}</p>
              {entry.rows.map((action) => {
                const key = keymap[action.id] ?? null;
                const isRecording = recording === action.id;
                return (
                  <div className="kn-keymap-row" data-action={action.id} key={action.id}>
                    <span className="kn-keymap-name">{action.title}</span>
                    {action.fixed && <span className="kn-keymap-lock">固定</span>}
                    {isRecording && <span className="kn-keymap-asking">按下新组合</span>}
                    <button
                      type="button"
                      className="kn-keymap-key"
                      data-key={key ?? ""}
                      aria-label={`${action.title} 的键位`}
                      disabled={action.fixed === true}
                      onClick={() => {
                        setNote(null);
                        setRecordingGlobal(null);
                        setRecording(isRecording ? null : action.id);
                      }}
                    >
                      {isRecording ? (
                        <span className="kn-keymap-keys is-asking">…</span>
                      ) : key ? (
                        <span className="kn-keymap-keys">
                          {formatKey(key)
                            .split("+")
                            .map((part, index) => (
                              <kbd key={`${part}-${index}`}>{part}</kbd>
                            ))}
                        </span>
                      ) : (
                        <span className="kn-keymap-none">未绑定</span>
                      )}
                    </button>
                    {key && !action.fixed && (
                      <button
                        type="button"
                        className="kn-keymap-clear"
                        aria-label={`清除 ${action.title} 的键位`}
                        onClick={() => {
                          const result = setKeymapBinding(action.id, null);
                          setNote(result.ok ? `「${action.title}」已改成不绑键` : result.reason ?? null);
                          setRecording(null);
                        }}
                      >
                        清除
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {rowCount === 0 && !showGlobal && <p className="kn-keymap-empty">没有匹配的动作</p>}
        </div>

        <div className="kn-keymap-footer">
          <span className="kn-keymap-note" role="status">
            {note ?? "点一下键位再按新的组合；Esc 取消录制，⌫ / Delete 清除绑定"}
          </span>
          <button
            type="button"
            className="kn-keymap-reset"
            onClick={() => {
              resetKeymap();
              setNote("全部恢复默认");
              setRecording(null);
            }}
          >
            全部恢复默认
          </button>
        </div>
      </div>
    </div>
  );
}

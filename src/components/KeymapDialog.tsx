import { useEffect, useMemo, useRef, useState } from "react";
import { closeKeymap, resetKeymap, setKeymapBinding } from "../app/controller";
import { useStore } from "../lib/store";
import {
  KEYMAP_ACTIONS,
  KEYMAP_GROUPS,
  RESERVED_HINT,
  actionTitle,
  eventToKey,
  formatKey,
} from "../lib/keymap";
import { Icon } from "./icons";

/**
 * 快捷键设置页：列动作 → 点键位录制 → 冲突顺手清掉对方。
 * 键位模型的规则都在 `src/lib/keymap.ts`，这里只管交互。
 */
export function KeymapDialog() {
  const open = useStore((state) => state.keymapOpen);
  const keymap = useStore((state) => state.keymap);
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setRecording(null);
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
      if (recording) setRecording(null);
      else closeKeymap();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, recording]);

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

  if (!open) return null;

  const rowCount = groups.reduce((sum, entry) => sum + entry.rows.length, 0);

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
          {rowCount === 0 && <p className="kn-keymap-empty">没有匹配的动作</p>}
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

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { resolveDialog } from "../app/controller";
import { useStore, type DialogRequest } from "../lib/store";

export function Dialog() {
  const request = useStore((s) => s.dialog);
  if (!request) return null;
  // key 让连续弹出的对话框各自从初始状态开始。
  return <DialogBody key={`${request.kind}:${request.title}`} request={request} />;
}

function DialogBody({ request }: { request: DialogRequest }) {
  const [value, setValue] = useState(request.defaultValue ?? "");
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (request.kind === "prompt") {
      panelRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")?.focus();
      inputRef.current?.select();
    } else {
      confirmRef.current?.focus();
    }
  }, [request.kind]);

  const cancel = () => resolveDialog(null);

  const submit = () => {
    if (request.kind === "confirm") {
      resolveDialog("");
      return;
    }
    const problem = request.validate?.(value) ?? null;
    if (problem) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    resolveDialog(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return; // 输入法选字时的回车不算确认
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter") {
      if (request.multiline && event.target instanceof HTMLTextAreaElement && !event.ctrlKey && !event.metaKey) return;
      // 焦点在按钮上时让按钮自己处理，回车才是「点这个按钮」。
      if ((event.target as HTMLElement).tagName === "BUTTON") return;
      event.preventDefault();
      submit();
    } else if (event.key === "Tab") {
      trapFocus(event, panelRef.current);
    }
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <div
        className="kn-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-dialog-title"
        ref={panelRef}
        onKeyDown={onKeyDown}
      >
        <h2 id="kn-dialog-title" className="kn-dialog-title">
          {request.title}
        </h2>
        {request.message && <p className="kn-dialog-message">{request.message}</p>}
        {request.kind === "prompt" && (
          <label className="kn-dialog-field">
            <span className="kn-dialog-label">{request.label}</span>
            {request.multiline ? (
              <textarea
                className={`kn-dialog-input kn-dialog-textarea${error ? " is-error" : ""}`}
                value={value}
                aria-invalid={error !== null}
                aria-describedby={error ? "kn-dialog-error" : undefined}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError(null);
                }}
              />
            ) : (
              <input
                ref={inputRef}
                className={`kn-dialog-input${error ? " is-error" : ""}`}
                value={value}
                aria-invalid={error !== null}
                aria-describedby={error ? "kn-dialog-error" : undefined}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError(null);
                }}
              />
            )}
          </label>
        )}
        {error && (
          <p id="kn-dialog-error" className="kn-dialog-error" role="alert">
            {error}
          </p>
        )}
        <div className="kn-dialog-actions">
          <button type="button" className="kn-btn" onClick={cancel}>
            取消
          </button>
          <button
            type="button"
            ref={confirmRef}
            className={`kn-btn is-primary${request.danger ? " is-danger" : ""}`}
            onClick={submit}
          >
            {request.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Tab 键在对话框内循环，不跑到后面的界面里去。 */
function trapFocus(event: KeyboardEvent<HTMLDivElement>, panel: HTMLElement | null) {
  if (!panel) return;
  const focusable = panel.querySelectorAll<HTMLElement>(
    "button:not([disabled]), input:not([disabled]), textarea:not([disabled])",
  );
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const current = document.activeElement;
  if (event.shiftKey && (current === first || !panel.contains(current))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (current === last || !panel.contains(current))) {
    event.preventDefault();
    first.focus();
  }
}

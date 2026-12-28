import { useEffect, useRef, useState } from "react";
import { createDailyNote, newNote, openAiPanel } from "../app/controller";
import { Icon } from "./icons";

/**
 * 写作区右下角的悬浮「记一笔」：正在写文章时随手记每日笔记、新建文档，或叫 AI 搭把手。
 * 菜单不透明、贴着按钮向上展开，不再藏在首页里。
 */
export function QuickCapture() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className={`kn-quick-capture${open ? " is-open" : ""}`} ref={wrapRef}>
      <button
        type="button"
        className="kn-quick-fab"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="记一笔"
        title="记一笔：速记、新建文档或问 AI"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="plus" size={15} />
        <span>记一笔</span>
      </button>
      {open && (
        <div className="kn-quick-menu" role="menu" aria-label="记一笔">
          <button
            type="button"
            role="menuitem"
            className="kn-quick-item"
            onClick={run(() => void createDailyNote())}
          >
            <span className="kn-quick-icon"><Icon name="file" size={15} /></span>
            <span className="kn-quick-copy">
              <span className="kn-quick-name">随手速记</span>
              <span className="kn-quick-desc">记入今日笔记</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="kn-quick-item"
            onClick={run(() => newNote())}
          >
            <span className="kn-quick-icon"><Icon name="plus" size={15} /></span>
            <span className="kn-quick-copy">
              <span className="kn-quick-name">新建文档</span>
              <span className="kn-quick-desc">空白 Markdown 文稿</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="kn-quick-item"
            onClick={run(() => openAiPanel())}
          >
            <span className="kn-quick-icon"><Icon name="sparkles" size={15} /></span>
            <span className="kn-quick-copy">
              <span className="kn-quick-name">问问 AI</span>
              <span className="kn-quick-desc">检索当前库并回答</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

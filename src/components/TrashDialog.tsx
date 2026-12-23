import { useEffect, useRef } from "react";
import { closeTrash, purgeTrashItem, restoreTrashItem } from "../app/controller";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/** 删除时间：今天 / 昨天 带时刻；更早写月日与时刻。 */
function trashTimeLabel(ms: number, now: number = Date.now()): string {
  const date = new Date(ms);
  const today = new Date(now);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOfDay(today) - startOfDay(date)) / 86400000);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (diff === 0) return `今天 ${hh}:${mm}`;
  if (diff === 1) return `昨天 ${hh}:${mm}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${hh}:${mm}`;
}

/** 最近删除（ArcMD library.go:982-1160 的 libTrash 页）：30 天内删掉的文档与文件夹可以放回原处，或在这里彻底删除。 */
export function TrashDialog() {
  const open = useStore((s) => s.trashOpen);
  const items = useStore((s) => s.trashItems);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeTrash();
    };
    document.addEventListener("keydown", onKeyDown, true);
    panelRef.current?.focus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeTrash();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-trash"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-trash-title"
        tabIndex={-1}
      >
        <h2 id="kn-trash-title" className="kn-dialog-title">最近删除</h2>
        <button type="button" className="kn-icon-btn kn-trash-close" aria-label="关闭" onClick={closeTrash}>
          <Icon name="x" />
        </button>
        <p className="kn-trash-hint">删除的文档和文件夹会在这里保留 30 天，可以放回原处。</p>
        {items.length === 0 ? (
          <p className="kn-trash-empty">这里什么都没有</p>
        ) : (
          <ul className="kn-trash-list" aria-label="最近删除列表">
            {items.map((item) => (
              <li key={item.id} className="kn-trash-item">
                <span className="kn-trash-item-icon" aria-hidden="true">
                  <Icon name={item.isDir ? "folder" : "file"} size={15} />
                </span>
                <span className="kn-trash-item-main">
                  <span className="kn-trash-name">{item.name}</span>
                  <span className="kn-trash-meta">{item.rel} · {trashTimeLabel(item.deletedMs)}</span>
                </span>
                <button
                  type="button"
                  className="kn-trash-act"
                  aria-label={`恢复 ${item.name}`}
                  onClick={() => void restoreTrashItem(item.id)}
                >
                  恢复
                </button>
                <button
                  type="button"
                  className="kn-trash-act is-danger"
                  aria-label={`彻底删除 ${item.name}`}
                  onClick={() => void purgeTrashItem(item.id)}
                >
                  彻底删除
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="kn-dialog-actions">
          <button type="button" className="kn-btn" onClick={closeTrash}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

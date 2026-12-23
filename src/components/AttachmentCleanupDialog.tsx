import { useEffect, useMemo, useRef, useState } from "react";
import {
  closeAttachmentCleanup,
  formatAttachmentBytes,
  revealInExplorer,
  trashUnusedAttachments,
} from "../app/controller";
import type { UnusedAttachment } from "../lib/bridge";
import { join } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * 清理未引用附件（ArcMD attachments_cleanup.go:510-600 的 attachmentCleanupView）：
 * 列出 assets/ 与 *.assets/ 下没有任何笔记提到的文件，默认全选，勾选后移入「最近删除」（30 天内可恢复）。
 */
export function AttachmentCleanupDialog() {
  const open = useStore((s) => s.cleanupOpen);
  const items = useStore((s) => s.cleanupItems);
  if (!open || items.length === 0) return null;
  return <AttachmentCleanupPanel items={items} />;
}

function AttachmentCleanupPanel({ items }: { items: UnusedAttachment[] }) {
  const vault = useStore((s) => s.vault);
  const [picked, setPicked] = useState<string[]>(() => items.map((item) => item.rel));
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopPropagation();
      closeAttachmentCleanup();
    };
    document.addEventListener("keydown", onKeyDown, true);
    panelRef.current?.focus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [busy]);

  const chosen = useMemo(() => new Set(picked), [picked]);
  const total = items.length;
  const allChosen = picked.length === total;
  const totalBytes = items.reduce((sum, item) => sum + item.size, 0);
  const pickedBytes = items.filter((item) => chosen.has(item.rel)).reduce((sum, item) => sum + item.size, 0);

  const toggle = (rel: string) => {
    setPicked((prev) => (prev.includes(rel) ? prev.filter((r) => r !== rel) : [...prev, rel]));
  };

  const runCleanup = () => {
    if (picked.length === 0 || busy) return;
    setBusy(true);
    void trashUnusedAttachments(items.filter((item) => chosen.has(item.rel)).map((item) => item.rel));
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) closeAttachmentCleanup();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-cleanup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-cleanup-title"
        tabIndex={-1}
      >
        <h2 id="kn-cleanup-title" className="kn-dialog-title">清理未引用附件</h2>
        <p className="kn-cleanup-hint">
          共发现 {total} 个未引用附件，合计 {formatAttachmentBytes(totalBytes)}；清理后将移入「最近删除」，30 天内可恢复。
        </p>
        <div className="kn-cleanup-head">
          <label className="kn-cleanup-check">
            <input
              type="checkbox"
              aria-label="全选未引用附件"
              checked={allChosen}
              ref={(el) => {
                if (el) el.indeterminate = picked.length > 0 && !allChosen;
              }}
              onChange={() => setPicked(allChosen ? [] : items.map((item) => item.rel))}
            />
            <span>全选</span>
          </label>
          <span className="kn-cleanup-count">
            已选 {picked.length} / {total} 项（{formatAttachmentBytes(pickedBytes)}）
          </span>
        </div>
        <ul className="kn-cleanup-list" aria-label="未引用附件列表">
          {items.map((item) => (
            <li key={item.rel} className="kn-cleanup-item">
              <label className="kn-cleanup-check">
                <input type="checkbox" checked={chosen.has(item.rel)} onChange={() => toggle(item.rel)} />
                <span className="kn-cleanup-rel">{item.rel}</span>
              </label>
              <span className="kn-cleanup-size">{formatAttachmentBytes(item.size)}</span>
              <button
                type="button"
                className="kn-cleanup-reveal"
                aria-label={`在文件夹中显示 ${item.rel}`}
                title="在文件夹中显示"
                onClick={() => {
                  if (vault) revealInExplorer(join(vault, item.rel));
                }}
              >
                <Icon name="folder-open" size={14} />
              </button>
            </li>
          ))}
        </ul>
        <div className="kn-dialog-actions">
          <button type="button" className="kn-btn" onClick={closeAttachmentCleanup} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="kn-btn is-primary is-danger"
            onClick={runCleanup}
            disabled={picked.length === 0 || busy}
          >
            移至废纸篓 ({picked.length})
          </button>
        </div>
      </div>
    </div>
  );
}

import {
  checkExternalConflict,
  keepLocalAfterExternalConflict,
  saveExternalCopy,
  useExternalVersion,
} from "../app/controller";
import { basename } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

export function ExternalConflictDialog() {
  const conflict = useStore((state) => state.externalConflict);
  const blockedDialog = useStore((state) => state.dialog !== null);
  if (!conflict) return null;
  const removed = conflict.remote === null;

  return (
    <div className={`kn-dialog-backdrop kn-conflict-backdrop${blockedDialog ? " is-suspended" : ""}`}>
      <section className="kn-dialog kn-conflict" role="alertdialog" aria-modal="true" aria-labelledby="kn-conflict-title">
        <h2 id="kn-conflict-title" className="kn-dialog-title">笔记在外部发生了修改</h2>
        <p className="kn-dialog-message">
          {removed
            ? `「${basename(conflict.path)}」已被移动或删除。你的本地内容仍保留在编辑器中。`
            : `「${basename(conflict.path)}」在编辑器之外也被修改了。先比较两份内容，再选择如何处理。`}
        </p>
        <div className="kn-conflict-compare">
          <article>
            <h3>本地版本 · 当前编辑器</h3>
            <pre>{conflict.local || "（空内容）"}</pre>
          </article>
          <article>
            <h3>{removed ? "外部版本 · 文件已不存在" : "外部版本 · 磁盘文件"}</h3>
            <pre>{conflict.remote ?? "无法读取外部版本"}</pre>
          </article>
        </div>
        <div className="kn-conflict-actions">
          <button type="button" className="kn-btn" onClick={() => void checkExternalConflict()}>
            <Icon name="refresh" size={14} /> 重新检查
          </button>
          <button type="button" className="kn-btn" onClick={() => void saveExternalCopy()}>
            另存本地副本
          </button>
          {!removed && (
            <button type="button" className="kn-btn" onClick={() => void useExternalVersion()}>
              使用外部版本
            </button>
          )}
          {!removed && (
            <button type="button" className="kn-btn is-primary" onClick={() => void keepLocalAfterExternalConflict()}>
              保留本地并覆盖磁盘
            </button>
          )}
          {removed && (
            <button type="button" className="kn-btn is-primary" onClick={() => void keepLocalAfterExternalConflict()}>
              在原位置恢复本地版本
            </button>
          )}
        </div>
        <p className="kn-conflict-note">在解决冲突前，KN 会暂停自动保存和切换笔记，不会静默覆盖任何一份内容。</p>
      </section>
    </div>
  );
}

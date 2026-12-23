import { useEffect, useRef, useState } from "react";
import { closeTagRenameDialog, renameTagEverywhere } from "../app/controller";
import { normalizeTagInput, validTagName } from "../lib/tags";
import { useStore } from "../lib/store";

/**
 * 重命名或合并标签（ArcMD internal/app/tags.go:141-187 tagRenameView）。
 *
 * 380 宽的模态框：标题「重命名标签 #from」，底下说有几篇文档用这个标签、from/… 的子标签一起改；
 * 输入新的名字，非法（或同名）时禁用「重命名」，会合并到已有标签时给动态提示。
 */
export function TagRenameDialog() {
  const from = useStore((s) => s.tagRenameFrom);
  if (from === null) return null;
  return <TagRenamePanel key={from} from={from} />;
}

function TagRenamePanel({ from }: { from: string }) {
  const tags = useStore((s) => s.tags);
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const name = normalizeTagInput(value);
  const same = name.toLowerCase() === from.toLowerCase();
  const shapeOk = validTagName(name);
  const valid = shapeOk && !same;
  const count = tags.find((tag) => tag.tag.toLowerCase() === from)?.count ?? 0;
  const mergeCount = tags.find((tag) => tag.tag.toLowerCase() === name.toLowerCase())?.count ?? 0;
  const invalid = name !== "" && !same && !shapeOk;
  const merging = valid && mergeCount > 0;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeTagRenameDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    inputRef.current?.focus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const submit = () => {
    if (!valid) return;
    closeTagRenameDialog();
    void renameTagEverywhere(from, name);
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeTagRenameDialog();
      }}
    >
      <div
        className="kn-dialog kn-tagrename"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-tagrename-title"
        tabIndex={-1}
      >
        <h2 id="kn-tagrename-title" className="kn-dialog-title kn-tagrename-title">重命名标签 #{from}</h2>
        <p className="kn-tagrename-hint">
          {count} 篇文档使用这个标签；其下的标签（#{from}/…）一起改名。代码中的不变。
        </p>
        <input
          ref={inputRef}
          className="kn-dialog-input kn-tagrename-input"
          type="text"
          aria-label="新的标签名"
          placeholder="新的标签名"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        />
        {invalid && (
          <p className="kn-tagrename-warn" role="alert">
            标签只能包含文字、数字和 _ - /，且至少有一个文字。
          </p>
        )}
        {merging && (
          <p className="kn-tagrename-warn">
            已有标签 #{name}（{mergeCount} 篇），将合并为一个。
          </p>
        )}
        <div className="kn-dialog-actions">
          <button type="button" className="kn-btn" onClick={closeTagRenameDialog}>取消</button>
          <button type="button" className="kn-btn is-primary" disabled={!valid} onClick={submit}>重命名</button>
        </div>
      </div>
    </div>
  );
}

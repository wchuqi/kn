import { useEffect, useRef, useState } from "react";
import { closeAssetsNameDialog, setAttachmentName } from "../app/controller";
import { cleanAssetsDirName } from "../lib/attachmentDir";
import { spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";

/**
 * 自定义默认附件目录名（ArcMD attachmentdir.go:458-522 的 openAssetsDirNameModal / assetsDirNameView）：
 * 把文档旁默认的 assets 换成用户给的名字。留空为 assets；现有目录里的附件不会自动迁移。
 */
export function AssetsNameDialog() {
  const open = useStore((s) => s.assetsNameOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <AssetsNamePanel key={vault} vault={vault} />;
}

function AssetsNamePanel({ vault }: { vault: string }) {
  const spaceNames = useStore((s) => s.spaceNames);
  const names = useStore((s) => s.attachmentNames);
  const name = spaceDisplayName(vault, spaceNames);
  const [value, setValue] = useState(() => names[vault] ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const clean = cleanAssetsDirName(value);
  const ok = clean.ok;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeAssetsNameDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const submit = () => {
    if (!ok) return;
    if (setAttachmentName(vault, value)) closeAssetsNameDialog();
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeAssetsNameDialog();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-assetsname"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-assetsname-title"
        tabIndex={-1}
      >
        <h2 id="kn-assetsname-title" className="kn-dialog-title kn-assetsname-title">自定义默认附件目录名</h2>
        <p className="kn-assetsname-hint">
          修改「{name}」在文档旁使用的默认附件目录名称（留空为 assets）。现有目录中的附件不会自动迁移。
        </p>
        <input
          ref={inputRef}
          className="kn-dialog-input kn-assetsname-input"
          type="text"
          aria-label="默认目录名"
          placeholder="assets"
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
        {!ok && (
          <p className="kn-assetsname-error" role="alert">
            目录名不能为空白符号或包含路径分隔符、特殊字符，也不能使用隐藏名、node_modules 或以 .assets 结尾。
          </p>
        )}
        <div className="kn-dialog-actions kn-assetsname-actions">
          <button
            type="button"
            className="kn-btn kn-assetsname-reset"
            onClick={() => {
              if (setAttachmentName(vault, "")) closeAssetsNameDialog();
            }}
          >
            恢复默认
          </button>
          <button type="button" className="kn-btn" onClick={closeAssetsNameDialog}>
            取消
          </button>
          <button type="button" className="kn-btn is-primary" onClick={submit} disabled={!ok}>
            确定
          </button>
        </div>
      </div>
    </div>
  );
}

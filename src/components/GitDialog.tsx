import { useEffect, useRef, useState } from "react";
import {
  closeGitDialog,
  commitWorkspace,
  refreshGitStatus,
  setGitConfig,
} from "../app/controller";
import {
  GIT_AUTO_MINUTES_DEFAULT,
  GIT_AUTO_MINUTES_MAX,
  cleanGitConfig,
  effectiveGitConfig,
  gitConfigError,
  gitConfigFor,
} from "../lib/git";
import { spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/** 上次提交时间（ISO）写成「YYYY-MM-DD HH:mm」。 */
function shortTime(iso: string | null): string {
  if (!iso) return "";
  const text = iso.replace("T", " ");
  return text.length >= 16 ? text.slice(0, 16) : text;
}

/**
 * 版本管理（Git）：给当前工作空间配置远程仓库与分支，设自动提交间隔，
 * 也可以点「立即提交」主动提交一次。首次提交时自动初始化仓库。
 */
export function GitDialog() {
  const open = useStore((s) => s.gitOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <GitPanel key={vault} vault={vault} />;
}

function GitPanel({ vault }: { vault: string }) {
  const configs = useStore((s) => s.gitConfigs);
  const spaceNames = useStore((s) => s.spaceNames);
  const status = useStore((s) => s.gitStatus);
  const busy = useStore((s) => s.gitBusy);
  const name = spaceDisplayName(vault, spaceNames);
  const saved = configs[vault];
  const initial = gitConfigFor(configs, vault);
  const [remote, setRemote] = useState(initial.remote);
  const [branch, setBranch] = useState(initial.branch);
  const [minutes, setMinutes] = useState(String(initial.autoMinutes));
  const [push, setPush] = useState(initial.push);
  const inputRef = useRef<HTMLInputElement>(null);
  const touchedRef = useRef({ remote: false, branch: false, minutes: false });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeGitDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    inputRef.current?.focus();
    void refreshGitStatus(vault);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [vault]);

  // 探测到已有仓库后，只为「还没保存过配置且用户没动过的字段」填入推断值：
  // origin 地址、当前分支，以及已存在仓库默认 5 分钟自动提交。
  useEffect(() => {
    if (saved || !status || !status.is_repo || status.error || status.available === false) return;
    const inferred = effectiveGitConfig(null, vault, status);
    if (!touchedRef.current.remote && inferred.remote) setRemote(inferred.remote);
    if (!touchedRef.current.branch && status.branch) setBranch(inferred.branch);
    if (!touchedRef.current.minutes) setMinutes(String(inferred.autoMinutes || GIT_AUTO_MINUTES_DEFAULT));
  }, [saved, status, vault]);

  const error = gitConfigError({ remote, branch, autoMinutes: minutes });
  const current = () => cleanGitConfig({ remote, branch, autoMinutes: Number(minutes.trim() === "" ? 0 : minutes), push });

  const save = () => {
    if (error) return;
    setGitConfig(vault, current());
    closeGitDialog();
  };

  const commitNow = () => {
    if (error) return;
    // 先把表单里的远程 / 分支保存下来，再提交；对话框留着看状态刷新。
    setGitConfig(vault, current(), { quiet: true });
    void commitWorkspace(false);
  };

  const repoLine = (() => {
    if (!status) return "正在读取仓库状态…";
    if (status.error && !status.available) return `未检测到 Git：${status.error}`;
    if (status.error) return `无法读取仓库状态：${status.error}`;
    if (!status.is_repo) return "尚未初始化 Git 仓库，首次提交时会自动初始化。";
    const parts = [`本地分支 ${status.branch ?? "（未确定）"}`];
    parts.push(status.dirty ? `未提交改动 ${status.changed} 处` : "工作区干净");
    if (status.unpushed !== null && status.unpushed !== undefined && status.unpushed > 0) {
      parts.push(`未推送 ${status.unpushed} 个提交`);
    }
    return parts.join(" · ");
  })();

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeGitDialog();
      }}
    >
      <div
        className="kn-dialog kn-git"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-git-title"
      >
        <div className="kn-git-head">
          <h2 id="kn-git-title" className="kn-dialog-title kn-git-title">
            <Icon name="git" size={16} />
            版本管理
          </h2>
          <button
            type="button"
            className="kn-icon-btn kn-git-close"
            aria-label="关闭"
            onClick={closeGitDialog}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
        <p className="kn-git-hint">
          给空间「{name}」配置 Git 仓库与分支：可以定时自动提交，也可以随时点「立即提交」。
        </p>

        <div className="kn-git-status" role="status" aria-label="仓库状态">
          <div className="kn-git-status-line">{repoLine}</div>
          {status?.is_repo && status.remote && (
            <div className="kn-git-status-sub">origin → {status.remote}</div>
          )}
          {status?.is_repo && status.last_hash && (
            <div className="kn-git-status-sub">
              上次提交 {status.last_hash} · {status.last_subject ?? ""}
              {status.last_time ? ` · ${shortTime(status.last_time)}` : ""}
            </div>
          )}
        </div>

        <div className="kn-git-fields">
          <label className="kn-git-field">
            <span className="kn-dialog-label">远程仓库地址</span>
            <input
              ref={inputRef}
              className="kn-dialog-input"
              type="text"
              aria-label="远程仓库地址"
              placeholder="https://github.com/用户名/仓库.git"
              spellCheck={false}
              value={remote}
              onChange={(event) => {
                touchedRef.current.remote = true;
                setRemote(event.target.value);
              }}
            />
          </label>
          <div className="kn-git-row">
            <label className="kn-git-field">
              <span className="kn-dialog-label">分支</span>
              <input
                className="kn-dialog-input"
                type="text"
                aria-label="分支"
                placeholder="main"
                spellCheck={false}
                value={branch}
                onChange={(event) => {
                  touchedRef.current.branch = true;
                  setBranch(event.target.value);
                }}
              />
            </label>
            <label className="kn-git-field kn-git-minutes">
              <span className="kn-dialog-label">自动提交间隔（分钟）</span>
              <input
                className="kn-dialog-input"
                type="number"
                min={0}
                max={GIT_AUTO_MINUTES_MAX}
                step={1}
                aria-label="自动提交间隔"
                value={minutes}
                onChange={(event) => {
                  touchedRef.current.minutes = true;
                  setMinutes(event.target.value);
                }}
              />
            </label>
          </div>
          <label className="kn-git-check">
            <input
              type="checkbox"
              aria-label="提交后推送"
              checked={push}
              onChange={(event) => setPush(event.target.checked)}
            />
            <span>提交后推送到远程仓库（远程地址为空时只在本地提交）</span>
          </label>
          <p className="kn-git-note">
            已存在的仓库会自动带出 origin 与当前分支，默认每 {GIT_AUTO_MINUTES_DEFAULT} 分钟自动提交一次；填 0 表示关闭。隐藏目录 .kn/ 不会纳入版本库。
          </p>
        </div>

        {error && (
          <p className="kn-dialog-error kn-git-error" role="alert">
            {error}
          </p>
        )}

        <div className="kn-dialog-actions kn-git-actions">
          <button
            type="button"
            className="kn-btn kn-git-commit"
            disabled={busy || error !== null}
            onClick={commitNow}
          >
            <Icon name="git" size={14} />
            {busy ? "提交中…" : "立即提交"}
          </button>
          <button type="button" className="kn-btn" onClick={closeGitDialog}>
            取消
          </button>
          <button
            type="button"
            className="kn-btn is-primary"
            disabled={error !== null}
            onClick={save}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

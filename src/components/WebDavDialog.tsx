import { useEffect, useRef, useState } from "react";
import {
  closeWebDavDialog,
  disconnectWebDav,
  resetWebDavLedger,
  saveWebDavConfig,
  syncWebDavNow,
  testWebDavConnection,
} from "../app/controller";
import {
  WEBDAV_AUTO_MINUTES_MAX,
  WEBDAV_DEFAULT_REMOTE_DIR,
  cleanWebDavConfig,
  formatSyncTime,
  normalizeBaseUrl,
  normalizeRemoteDir,
  webdavConfigError,
  webdavConfigFor,
  webdavPreset,
  type WebDavConfig,
  type WebDavPresetId,
} from "../lib/webdav";
import { spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * WebDAV 同步（PLAN §146）：给当前工作空间配置 RFC 4918 网盘（坚果云 / Nextcloud / 群晖 NAS /
 * Alist / 自建），把库里的 Markdown 笔记双向同步到远端目录。
 *
 * 密码单独写进系统凭据库，不进设置文件、不进库；界面只显示「已保存密码 / 还没有密码」。
 */
export function WebDavDialog() {
  const open = useStore((s) => s.webdavOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <WebDavPanel key={vault} vault={vault} />;
}

function WebDavPanel({ vault }: { vault: string }) {
  const configs = useStore((s) => s.webdavConfigs);
  const spaceNames = useStore((s) => s.spaceNames);
  const hasPassword = useStore((s) => s.webdavHasPassword);
  const syncedCount = useStore((s) => s.webdavSyncedCount);
  const busy = useStore((s) => s.webdavBusy);
  const name = spaceDisplayName(vault, spaceNames);

  const saved = configs[vault];
  const initial = webdavConfigFor(configs, vault);
  const [preset, setPreset] = useState<WebDavPresetId>(initial.preset);
  // 没保存过配置时，地址框预填当前预设自带的官方入口（坚果云等），用户可直接改名或另填。
  const [url, setUrl] = useState(initial.url || webdavPreset(initial.preset).url);
  const [remoteDir, setRemoteDir] = useState(initial.remoteDir);
  const [username, setUsername] = useState(initial.username);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [autoMinutes, setAutoMinutes] = useState(String(initial.autoMinutes));
  const [enabled, setEnabled] = useState(initial.enabled);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const urlTouchedRef = useRef((initial.url || webdavPreset(initial.preset).url) !== "");

  const presetInfo = webdavPreset(preset);
  const errorFromForm = webdavConfigError({
    preset,
    url,
    remoteDir,
    username,
    password,
    hasPassword: hasPassword && !clearPassword,
    autoMinutes,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeWebDavDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const current = (): WebDavConfig =>
    cleanWebDavConfig({
      enabled,
      preset,
      url,
      remoteDir: normalizeRemoteDir(remoteDir),
      username,
      autoMinutes: Number(autoMinutes.trim() === "" ? 0 : autoMinutes),
      lastSyncAt: saved?.lastSyncAt ?? 0,
      lastSyncSummary: saved?.lastSyncSummary ?? "",
      lastSyncError: saved?.lastSyncError ?? "",
    });

  const choosePreset = (id: WebDavPresetId) => {
    const previous = webdavPreset(preset);
    setPreset(id);
    const next = webdavPreset(id);
    // 地址框还是空 / 还是上一个预设自带的地址时，换成新预设的默认地址；用户自己填过就不动。
    if (!urlTouchedRef.current || (previous.url && url.trim() === previous.url)) {
      setUrl(next.url);
      urlTouchedRef.current = next.url !== "";
    }
    setStatus("");
  };

  const save = async () => {
    if (errorFromForm) return;
    setError(null);
    try {
      const ok = await saveWebDavConfig(vault, current(), clearPassword ? "" : password, {
        clearPassword,
      });
      if (ok) {
        setPassword("");
        setClearPassword(false);
        setStatus("设置已保存。");
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const test = async () => {
    if (errorFromForm) return;
    setError(null);
    setStatus("");
    const result = await testWebDavConnection({
      url: normalizeBaseUrl(url) ?? url.trim(),
      remoteDir: normalizeRemoteDir(remoteDir),
      username,
      password: clearPassword ? "" : password,
    });
    if (result) setStatus(result.message);
    else setStatus("");
  };

  const sync = async () => {
    if (errorFromForm) return;
    setError(null);
    // 先把当前表单保存下来（密码也存），再同步：用户不用记得先点保存。
    const ok = await saveWebDavConfig(vault, current(), clearPassword ? "" : password, {
      quiet: true,
      clearPassword,
    }).catch((err) => {
      setError(String(err));
      return false;
    });
    if (!ok) return;
    setPassword("");
    setClearPassword(false);
    setStatus("");
    const report = await syncWebDavNow(false);
    if (report) setStatus(report.summary || "同步完成。");
  };

  const disconnect = async () => {
    setError(null);
    await disconnectWebDav(vault);
    setPassword("");
    setUrl("");
    setRemoteDir(WEBDAV_DEFAULT_REMOTE_DIR);
    setUsername("");
    setEnabled(false);
    setAutoMinutes("0");
    setPreset("nutstore");
    setStatus("已断开同步。");
  };

  const resetLedger = async () => {
    await resetWebDavLedger(vault);
  };

  const syncLine = (() => {
    if (!saved || !saved.lastSyncAt) return "还没有同步过。";
    const when = formatSyncTime(saved.lastSyncAt);
    if (saved.lastSyncError) return `上次同步失败（${when}）：${saved.lastSyncError}`;
    return `上次同步 ${when} · ${saved.lastSyncSummary || "完成"}`;
  })();

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeWebDavDialog();
      }}
    >
      <div
        className="kn-dialog kn-webdav"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-webdav-title"
      >
        <div className="kn-webdav-head">
          <h2 id="kn-webdav-title" className="kn-dialog-title kn-webdav-title">
            <Icon name="cloud" size={16} />
            WebDAV 同步
          </h2>
          <button
            type="button"
            className="kn-icon-btn kn-webdav-close"
            aria-label="关闭"
            onClick={closeWebDavDialog}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
        <p className="kn-webdav-hint">
          把空间「{name}」里的 Markdown 笔记双向同步到 WebDAV 网盘（坚果云 / Nextcloud / 群晖 NAS / Alist / 自建）。
          只同步 <code>.md</code> 笔记；<code>.kn/</code>、附件、隐藏目录和库根 README 不动。密码只存进系统凭据库。
        </p>

        <div className="kn-webdav-status" role="status" aria-label="同步状态">
          <div className="kn-webdav-status-line">{syncLine}</div>
          <div className="kn-webdav-status-sub">
            {hasPassword ? "已保存密码" : "还没有保存密码"} · 台账 {syncedCount} 条
            {saved?.url ? ` · ${saved.url}${saved.remoteDir}` : ""}
          </div>
          {status && <div className="kn-webdav-status-sub kn-webdav-result">{status}</div>}
        </div>

        <div className="kn-webdav-presets" role="group" aria-label="网盘预设">
          {(["nutstore", "nextcloud", "synology", "alist", "custom"] as WebDavPresetId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`kn-btn kn-webdav-preset${preset === id ? " is-active" : ""}`}
              data-preset={id}
              aria-pressed={preset === id}
              onClick={() => choosePreset(id)}
            >
              {webdavPreset(id).label}
            </button>
          ))}
        </div>

        <div className="kn-webdav-fields">
          <label className="kn-webdav-field">
            <span className="kn-dialog-label">网盘地址</span>
            <input
              className="kn-dialog-input"
              type="text"
              aria-label="网盘地址"
              spellCheck={false}
              placeholder={presetInfo.placeholder}
              value={url}
              onChange={(event) => {
                urlTouchedRef.current = true;
                setUrl(event.target.value);
              }}
            />
          </label>
          <div className="kn-webdav-row">
            <label className="kn-webdav-field">
              <span className="kn-dialog-label">远端目录</span>
              <input
                className="kn-dialog-input"
                type="text"
                aria-label="远端目录"
                spellCheck={false}
                placeholder={WEBDAV_DEFAULT_REMOTE_DIR}
                value={remoteDir}
                onChange={(event) => setRemoteDir(event.target.value)}
              />
            </label>
            <label className="kn-webdav-field kn-webdav-minutes">
              <span className="kn-dialog-label">自动同步间隔（分钟）</span>
              <input
                className="kn-dialog-input"
                type="number"
                min={0}
                max={WEBDAV_AUTO_MINUTES_MAX}
                step={1}
                aria-label="自动同步间隔"
                value={autoMinutes}
                onChange={(event) => setAutoMinutes(event.target.value)}
              />
            </label>
          </div>
          <div className="kn-webdav-row">
            <label className="kn-webdav-field">
              <span className="kn-dialog-label">{presetInfo.userLabel}</span>
              <input
                className="kn-dialog-input"
                type="text"
                aria-label="账号"
                spellCheck={false}
                placeholder={presetInfo.userPlaceholder}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
            <label className="kn-webdav-field">
              <span className="kn-dialog-label">密码</span>
              <input
                className="kn-dialog-input"
                type="password"
                aria-label="密码"
                autoComplete="off"
                placeholder={hasPassword && !clearPassword ? "已保存（留空保持不变）" : presetInfo.passPlaceholder}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
          </div>
          <label className="kn-webdav-check">
            <input
              type="checkbox"
              aria-label="启用自动同步"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>开启定时自动同步（间隔 &gt; 0 分钟才生效；打开库时也会看一眼）</span>
          </label>
          {hasPassword && (
            <label className="kn-webdav-check">
              <input
                type="checkbox"
                aria-label="清除已保存的密码"
                checked={clearPassword}
                onChange={(event) => setClearPassword(event.target.checked)}
              />
              <span>清除已保存的密码（断开同步）</span>
            </label>
          )}
          <p className="kn-webdav-note">{presetInfo.hint}</p>
        </div>

        {error && (
          <p className="kn-dialog-error kn-webdav-error" role="alert">
            {error}
          </p>
        )}
        {errorFromForm && (
          <p className="kn-dialog-error kn-webdav-error kn-webdav-form-error" role="alert">
            {errorFromForm}
          </p>
        )}

        <div className="kn-dialog-actions kn-webdav-actions">
          <button
            type="button"
            className="kn-btn kn-webdav-test"
            disabled={busy || errorFromForm !== null}
            onClick={() => void test()}
          >
            测试连接
          </button>
          <button
            type="button"
            className="kn-btn kn-webdav-clear-ledger"
            disabled={busy}
            title="清空台账，不改两端文件；下次同步重新对比"
            onClick={() => void resetLedger()}
          >
            清空台账
          </button>
          <button
            type="button"
            className="kn-btn kn-webdav-disconnect"
            disabled={busy}
            onClick={() => void disconnect()}
          >
            断开
          </button>
          <span className="kn-webdav-spacer" />
          <button type="button" className="kn-btn" onClick={closeWebDavDialog}>
            关闭
          </button>
          <button
            type="button"
            className="kn-btn kn-webdav-save"
            disabled={busy || errorFromForm !== null}
            onClick={() => void save()}
          >
            保存
          </button>
          <button
            type="button"
            className="kn-btn is-primary kn-webdav-sync"
            disabled={busy || errorFromForm !== null}
            onClick={() => void sync()}
          >
            <Icon name="cloud" size={14} />
            {busy ? "同步中…" : "立即同步"}
          </button>
        </div>
      </div>
    </div>
  );
}

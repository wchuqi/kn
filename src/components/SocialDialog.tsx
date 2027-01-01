import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  closeSocialDialog,
  loadSocialFeed,
  openFile,
  saveSocialNote,
  toast,
} from "../app/controller";
import {
  SOCIAL_DEFAULT_LIMIT,
  SOCIAL_DEFAULT_PLATFORM,
  SOCIAL_PLATFORMS,
  isSocialExternalUrl,
  socialFeedLine,
  socialItemMeta,
  socialPlatform,
  socialTargetError,
  type SocialItem,
  type SocialPlatformId,
} from "../lib/social";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * 社交连接器（PLAN §150）：五个公开、无需登录的社交源（Reddit / GitHub / Bluesky / V2EX /
 * Mastodon）的只读列表。选平台、填目标、点「抓取」→ 左列条目、右列详情；「存为笔记」复用
 * `reader_save_clip` 写进当前库 `剪藏/社交：<标题>.md`；「打开原帖」走系统浏览器。
 */
export function SocialDialog() {
  const open = useStore((s) => s.socialOpen);
  if (!open) return null;
  return <SocialPanel />;
}

function SocialPanel() {
  const feed = useStore((s) => s.socialFeed);
  const busy = useStore((s) => s.socialBusy);
  const vault = useStore((s) => s.vault);
  const [platform, setPlatform] = useState<SocialPlatformId>(SOCIAL_DEFAULT_PLATFORM);
  const [target, setTarget] = useState(socialPlatform(SOCIAL_DEFAULT_PLATFORM).defaultTarget);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeSocialDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const spec = socialPlatform(platform);
  const items = feed?.platform === platform ? feed.items : [];
  const selected: SocialItem | null = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  const targetError = socialTargetError(platform, target);

  const choosePlatform = (id: SocialPlatformId) => {
    setPlatform(id);
    setTarget(socialPlatform(id).defaultTarget);
    setSelectedId(null);
    setSavedPath(null);
  };

  const load = useCallback(async () => {
    if (targetError) {
      toast(targetError);
      return;
    }
    setSavedPath(null);
    const result = await loadSocialFeed(platform, target, SOCIAL_DEFAULT_LIMIT);
    if (!aliveRef.current) return;
    setSelectedId(result?.items[0]?.id ?? null);
  }, [platform, target, targetError]);

  const save = useCallback(async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const path = await saveSocialNote(selected);
      if (aliveRef.current && path) setSavedPath(path);
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  }, [selected, saving]);

  const openOriginal = useCallback(async () => {
    if (!selected || !isSocialExternalUrl(selected.url)) return;
    try {
      await openUrl(selected.url);
    } catch (err) {
      toast(`无法打开浏览器：${String(err)}`);
    }
  }, [selected]);

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeSocialDialog();
      }}
    >
      <div
        className="kn-dialog kn-social"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-social-title"
      >
        <div className="kn-social-head">
          <h2 id="kn-social-title" className="kn-dialog-title kn-social-title">
            <Icon name="earth" size={16} />
            社交连接器
          </h2>
          <button
            type="button"
            className="kn-icon-btn kn-social-close"
            aria-label="关闭"
            onClick={closeSocialDialog}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
        <p className="kn-social-hint">
          五个公开、无需登录的社交源：Reddit / GitHub / Bluesky / V2EX / Mastodon。只读抓取公开
          JSON，不登录、不读 Cookie、不写远端；每条都能存成当前库的 <code>剪藏/社交：&lt;标题&gt;.md</code>。
        </p>

        <div className="kn-social-platforms" role="tablist" aria-label="社交平台">
          {SOCIAL_PLATFORMS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              className={`kn-btn kn-social-platform${platform === item.id ? " is-active" : ""}`}
              data-platform={item.id}
              aria-pressed={platform === item.id}
              onClick={() => choosePlatform(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="kn-social-bar">
          <label className="kn-social-field">
            <span className="kn-dialog-label">{spec.targetLabel}</span>
            <input
              className="kn-dialog-input kn-social-target"
              type="text"
              aria-label="社交目标"
              spellCheck={false}
              placeholder={spec.placeholder}
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void load();
              }}
            />
          </label>
          <button
            type="button"
            className="kn-btn is-primary kn-social-load"
            disabled={busy || targetError !== null}
            onClick={() => void load()}
          >
            {busy ? "抓取中…" : "抓取"}
          </button>
        </div>
        <p className="kn-social-note">{spec.hint}</p>
        <div className="kn-social-status" role="status" aria-label="抓取状态">
          {socialFeedLine(feed)}
        </div>

        <div className="kn-social-body">
          <div className="kn-social-list" role="listbox" aria-label="社交条目">
            {items.length === 0 ? (
              <p className="kn-social-empty">
                {busy ? "正在抓取…" : "还没有条目。选平台、填目标后点「抓取」。"}
              </p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id || item.url}
                  type="button"
                  role="option"
                  aria-selected={selected?.id === item.id}
                  className={`kn-social-item${selected?.id === item.id ? " is-active" : ""}`}
                  data-id={item.id}
                  data-platform={item.platform}
                  onClick={() => {
                    setSelectedId(item.id);
                    setSavedPath(null);
                  }}
                >
                  <span className="kn-social-item-title">{item.title}</span>
                  <span className="kn-social-item-meta">{socialItemMeta(item)}</span>
                  <span className="kn-social-item-excerpt">{item.excerpt}</span>
                </button>
              ))
            )}
          </div>

          <div className="kn-social-detail" aria-label="条目详情">
            {selected ? (
              <>
                <h3 className="kn-social-detail-title">{selected.title}</h3>
                <div className="kn-social-detail-meta">{socialItemMeta(selected)}</div>
                {selected.tags.length > 0 && (
                  <div className="kn-social-detail-tags">
                    {selected.tags.map((tag) => (
                      <span key={tag} className="kn-social-tag">
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
                <div className="kn-social-detail-content">
                  {selected.content || selected.excerpt || "（没有正文）"}
                </div>
                <div className="kn-social-detail-actions">
                  <button
                    type="button"
                    className="kn-btn is-primary kn-social-save"
                    disabled={saving || !vault}
                    onClick={() => void save()}
                  >
                    {saving ? "保存中…" : "存为笔记"}
                  </button>
                  <button
                    type="button"
                    className="kn-btn kn-social-open"
                    disabled={!isSocialExternalUrl(selected.url)}
                    onClick={() => void openOriginal()}
                  >
                    打开原帖
                  </button>
                  {selected.url && <span className="kn-social-url">{selected.url}</span>}
                </div>
                {savedPath && (
                  <div className="kn-social-saved" role="status">
                    <span>已存为笔记：{savedPath}</span>
                    <button
                      type="button"
                      className="kn-btn kn-social-open-saved"
                      onClick={() => {
                        openFile(savedPath);
                        closeSocialDialog();
                      }}
                    >
                      打开笔记
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="kn-social-empty">选中左侧一条查看详情。</p>
            )}
          </div>
        </div>

        <div className="kn-dialog-actions kn-social-actions">
          <span className="kn-social-spacer" />
          <button type="button" className="kn-btn kn-social-close-btn" onClick={closeSocialDialog}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

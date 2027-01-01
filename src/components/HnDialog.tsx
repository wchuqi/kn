/**
 * Hacker News 精读对话框（PLAN §141）。
 *
 * - 榜单页签（热帖 / 最高分 / 最新 / Ask HN / Show HN）：拉官方 Firebase 榜单，
 *   列表项显示序号、标题、分数、评论数、站点、发布时间；点开看详情。
 * - 详情：帖子正文（自帖）或外链、元信息、「高信号评论」（`bestComments`，最多 4 条）、
 *   评论树（顶层楼在前、回复按深度缩进，深层回复默认折叠，可展开；OP / 回复 / 信号 / 已删除标记）。
 * - 操作：刷新榜单、查看原文（`openExternal`）、打开 HN 讨论、“存为笔记”
 *   （`hnNoteArticle` 生成 `ReaderArticle` 后复用 `reader_save_clip`，写入 `剪藏/HN：标题.md`）。
 *
 * 骨架照 BriefingDialog：`.kn-dialog-backdrop` + `.kn-dialog.kn-hn`，点遮罩或按 Esc 关闭；
 * 圆角只用 ArcMD 允许的族（外壳 10、按钮 / 输入 / 页签 6、条目 8）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  closeHnDialog,
  openFile,
  refreshTree,
  toast,
} from "../app/controller";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as bridge from "../lib/bridge";
import type { HnListResult, HnStory, HnStoryDetail } from "../lib/hn";
import {
  HN_KINDS,
  defaultCollapsedHnComments,
  hnCommentCounts,
  hnCommentExcerpt,
  hnCommentMeta,
  hnCommentThreads,
  hnKindLabel,
  hnListStatus,
  hnNoteArticle,
  hnSavedMessage,
  hnStoryMeta,
  hnThreadCount,
  isHnExternalUrl,
  type HnKind,
  type HnThreadNode,
} from "../lib/hn";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function HnDialog() {
  const open = useStore((s) => s.hnOpen);
  if (!open) return null;
  return <HnPanel />;
}

function HnPanel() {
  const vault = useStore((s) => s.vault);
  const [kind, setKind] = useState<HnKind>("top");
  const [list, setList] = useState<HnListResult | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HnStoryDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const aliveRef = useRef(true);
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadList = useCallback(async (nextKind: HnKind) => {
    const seq = ++listSeqRef.current;
    setListBusy(true);
    setListError(null);
    try {
      const result = await bridge.hnList(nextKind, 30);
      if (!aliveRef.current || seq !== listSeqRef.current) return;
      setList(result);
    } catch (err) {
      if (!aliveRef.current || seq !== listSeqRef.current) return;
      setList(null);
      setListError(errText(err));
    } finally {
      if (aliveRef.current && seq === listSeqRef.current) setListBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadList(kind);
  }, [kind, loadList]);

  const openStory = useCallback(async (story: HnStory) => {
    const seq = ++detailSeqRef.current;
    setSelectedId(story.id);
    setDetail(null);
    setDetailError(null);
    setSavedPath(null);
    setDetailBusy(true);
    setCollapsed(new Set());
    try {
      const result = await bridge.hnStory(story.id);
      if (!aliveRef.current || seq !== detailSeqRef.current) return;
      setDetail(result);
      const threads = hnCommentThreads(result.comments);
      setCollapsed(defaultCollapsedHnComments(threads));
    } catch (err) {
      if (!aliveRef.current || seq !== detailSeqRef.current) return;
      setDetailError(errText(err));
    } finally {
      if (aliveRef.current && seq === detailSeqRef.current) setDetailBusy(false);
    }
  }, []);

  const closeDetail = useCallback(() => {
    detailSeqRef.current += 1;
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setDetailBusy(false);
    setSavedPath(null);
  }, []);

  const saveNote = useCallback(async () => {
    if (!detail || saving) return;
    const targetVault = vault;
    if (!targetVault) return;
    setSaving(true);
    try {
      const article = hnNoteArticle(detail);
      const saved = await bridge.readerSaveClip(targetVault, article);
      if (!aliveRef.current) return;
      setSavedPath(saved.path);
      toast(hnSavedMessage(saved.title, saved.chars));
      refreshTree();
    } catch (err) {
      if (aliveRef.current) toast(`存为笔记失败：${errText(err)}`);
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  }, [detail, saving, vault]);

  const threads = useMemo(() => (detail ? hnCommentThreads(detail.comments) : []), [detail]);
  const counts = useMemo(() => (detail ? hnCommentCounts(detail.comments) : { total: 0, topLevel: 0, replies: 0, deleted: 0 }), [detail]);

  const toggleThread = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openExternal = useCallback((url: string) => {
    if (!url) return;
    void openUrl(url).catch((err: unknown) => {
      if (aliveRef.current) toast(`无法打开浏览器：${errText(err)}`);
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeHnDialog();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const renderThread = (node: HnThreadNode, depth: number): ReactNode => {
    const comment = node.comment;
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(comment.id);
    return (
      <div
        key={comment.id}
        className={`kn-hn-comment${comment.deleted ? " is-deleted" : ""}${comment.isOp ? " is-op" : ""}`}
        data-comment-id={comment.id}
        data-depth={depth}
      >
        <div className="kn-hn-comment-head">
          <span className="kn-hn-comment-meta">{hnCommentMeta(comment)}</span>
          {hasChildren && !comment.deleted && (
            <button
              type="button"
              className="kn-hn-thread-toggle"
              aria-label={isCollapsed ? `展开 ${hnThreadCount(node) - 1} 条回复` : `收起 ${hnThreadCount(node) - 1} 条回复`}
              onClick={() => toggleThread(comment.id)}
            >
              <Icon name={isCollapsed ? "chevron-right" : "chevron-down"} size={12} />
              {isCollapsed
                ? `展开 ${hnThreadCount(node) - 1} 条回复`
                : `收起 ${hnThreadCount(node) - 1} 条回复`}
            </button>
          )}
        </div>
        {!comment.deleted && (
          <div className="kn-hn-comment-body">{hnCommentExcerpt(comment, 600)}</div>
        )}
        {hasChildren && !isCollapsed && (
          <div className="kn-hn-comment-children">
            {node.children.map((child) => renderThread(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeHnDialog();
      }}
    >
      <div
        className="kn-dialog kn-hn"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-hn-title"
      >
        <div className="kn-hn-head">
          <div className="kn-hn-heading">
            <h2 id="kn-hn-title" className="kn-dialog-title kn-hn-title">
              <Icon name="flame" size={16} />
              Hacker News
            </h2>
            <span className="kn-hn-status" role="status" aria-label="Hacker News 状态">
              {listError
                ? "榜单加载失败"
                : listBusy
                  ? "正在刷新榜单…"
                  : list
                    ? hnListStatus(list.kind, list.stories.length, list.fetchedAt)
                    : "等待加载"}
            </span>
          </div>
          <div className="kn-hn-head-actions">
            <div className="kn-hn-tabs" role="tablist" aria-label="Hacker News 榜单">
              {HN_KINDS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={kind === item.id}
                  className={`kn-hn-tab${kind === item.id ? " is-on" : ""}`}
                  onClick={() => {
                    closeDetail();
                    setKind(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="kn-icon-btn kn-hn-refresh"
              aria-label="刷新 Hacker News 榜单"
              title="刷新"
              disabled={listBusy}
              onClick={() => void loadList(kind)}
            >
              <Icon name="refresh" size={14} />
            </button>
            <button
              type="button"
              className="kn-icon-btn kn-hn-close"
              aria-label="关闭 Hacker News 精读"
              title="关闭"
              onClick={closeHnDialog}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>

        {listError && (
          <p className="kn-dialog-error kn-hn-error" role="alert">
            榜单加载失败：{listError}
          </p>
        )}

        <div className="kn-hn-body">
          <section className="kn-hn-list-pane" aria-label={`${hnKindLabel(kind)}榜单`}>
            {listBusy && !list ? (
              <div className="kn-hn-empty">正在加载 {hnKindLabel(kind)} 榜单…</div>
            ) : list && list.stories.length === 0 ? (
              <div className="kn-hn-empty">这个榜单暂时没有帖子。</div>
            ) : (
              <div className="kn-hn-list" role="list">
                {(list?.stories ?? []).map((story) => (
                  <button
                    key={story.id}
                    type="button"
                    role="listitem"
                    className={`kn-hn-item${selectedId === story.id ? " is-active" : ""}`}
                    data-story-id={story.id}
                    aria-current={selectedId === story.id ? "true" : undefined}
                    onClick={() => void openStory(story)}
                  >
                    <span className="kn-hn-item-rank">{story.rank}</span>
                    <span className="kn-hn-item-main">
                      <span className="kn-hn-item-title">{story.title}</span>
                      <span className="kn-hn-item-meta">
                        {story.points} 分 · {story.comments} 条评论
                        {story.domain ? ` · ${story.domain}` : story.isSelfPost ? " · 自帖" : ""}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section
            className="kn-hn-detail-pane"
            aria-label="帖子详情"
            aria-live="polite"
          >
            {detailError && (
              <p className="kn-dialog-error kn-hn-error" role="alert">
                帖子加载失败：{detailError}
              </p>
            )}
            {detailBusy && !detail ? (
              <div className="kn-hn-empty">正在加载帖子与评论…</div>
            ) : !detail ? (
              <div className="kn-hn-empty kn-hn-detail-empty">
                从左边挑一条帖子，看正文、高信号评论与完整评论树。
              </div>
            ) : (
              <div className="kn-hn-detail" data-story-id={detail.story.id}>
                <div className="kn-hn-detail-head">
                  <h3 className="kn-hn-detail-title">{detail.story.title}</h3>
                  <div className="kn-hn-detail-meta">{hnStoryMeta(detail.story)}</div>
                  <div className="kn-hn-detail-actions">
                    {!detail.story.isSelfPost && isHnExternalUrl(detail.story.url) && (
                      <button
                        type="button"
                        className="kn-btn kn-hn-open-original"
                        aria-label="打开原文"
                        onClick={() => {
                          openExternal(detail.story.url);
                        }}
                      >
                        <Icon name="link" size={13} />
                        打开原文
                      </button>
                    )}
                    <button
                      type="button"
                      className="kn-btn kn-hn-open-discussion"
                      aria-label="在 Hacker News 打开讨论"
                      onClick={() => {
                        openExternal(detail.story.commentsUrl);
                      }}
                    >
                      <Icon name="link" size={13} />
                      打开讨论
                    </button>
                    <button
                      type="button"
                      className="kn-btn kn-hn-save"
                      aria-label="存为笔记"
                      disabled={saving}
                      onClick={() => void saveNote()}
                    >
                      <Icon name="bookmark" size={13} />
                      {saving ? "保存中…" : "存为笔记"}
                    </button>
                    <button
                      type="button"
                      className="kn-btn kn-hn-close-detail"
                      aria-label="返回榜单"
                      onClick={closeDetail}
                    >
                      返回榜单
                    </button>
                  </div>
                </div>

                {savedPath && (
                  <div className="kn-hn-saved" role="status">
                    <span>已存为笔记：{savedPath}</span>
                    <button
                      type="button"
                      className="kn-btn kn-hn-open-saved"
                      onClick={() => {
                        closeHnDialog();
                        openFile(savedPath);
                      }}
                    >
                      打开笔记
                    </button>
                  </div>
                )}

                {detail.story.isSelfPost && detail.story.storyText.trim() && (
                  <div className="kn-hn-selftext">
                    <div className="kn-hn-section-label">帖子正文</div>
                    <p className="kn-hn-story-text">{detail.story.storyText}</p>
                  </div>
                )}
                {!detail.story.isSelfPost && detail.story.domain && (
                  <div className="kn-hn-origin">
                    <span className="kn-hn-section-label">原文</span>
                    <span className="kn-hn-origin-domain">{detail.story.domain}</span>
                  </div>
                )}

                {detail.bestComments.length > 0 && (
                  <div className="kn-hn-best">
                    <div className="kn-hn-section-label">
                      高信号评论 <span className="kn-hn-count">{detail.bestComments.length} 条</span>
                    </div>
                    <div className="kn-hn-best-list">
                      {detail.bestComments.map((comment) => (
                        <div
                          key={comment.id}
                          className={`kn-hn-best-item${comment.isOp ? " is-op" : ""}`}
                          data-best-id={comment.id}
                        >
                          <div className="kn-hn-comment-meta">{hnCommentMeta(comment)}</div>
                          <div className="kn-hn-comment-body">{hnCommentExcerpt(comment, 400)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="kn-hn-comments">
                  <div className="kn-hn-section-label">
                    评论{" "}
                    <span className="kn-hn-count">
                      {counts.total} 条 · {counts.topLevel} 楼 · {counts.replies} 条回复
                      {counts.deleted > 0 ? ` · ${counts.deleted} 条已删` : ""}
                    </span>
                  </div>
                  {threads.length === 0 ? (
                    <div className="kn-hn-empty">这条帖子还没有评论，或者评论已全部删除。</div>
                  ) : (
                    <div className="kn-hn-threads">{threads.map((node) => renderThread(node, 0))}</div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

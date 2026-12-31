/**
 * 今日阅读（PLAN §140）：把阅读收件箱的未读条目与库内笔记、标签汇总成「今日简报」，
 * 并提供离线内置的「探索目录」一键订阅。
 *
 * - 今日简报：日期与状态行、未读精选（点「阅读」在阅读收件箱里打开该条）、
 *   最近笔记（点开直接进编辑器）、热门标签；「刷新」重抓订阅，「存为笔记」把简报
 *   写到库内 `读报/今日阅读 YYYY-MM-DD.md`（同一天再存覆盖，自动生成的派生笔记）。
 * - 探索目录：搜索 + 分类筛选 + 订阅按钮；目录只是地址簿，点「订阅」才联网抓取。
 *
 * 骨架照 ReaderDialog / BooksDialog：`.kn-dialog-backdrop` + `.kn-dialog.kn-briefing`，
 * 点遮罩或按 Esc 关闭；圆角只用 ArcMD 允许的族（外壳 10、按钮 / 输入 6、条目 8）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closeBriefingDialog,
  openFile,
  openReaderDialog,
  refreshTree,
  subscribeReaderUrl,
  toast,
} from "../app/controller";
import * as bridge from "../lib/bridge";
import type { NoteSummary, TagCount } from "../lib/bridge";
import {
  briefingDateLabel,
  briefingItemMeta,
  briefingMarkdown,
  briefingNoteDir,
  briefingNoteLabel,
  briefingNotePath,
  briefingStats,
  briefingSummaryLine,
  localDateKey,
  recentNotes,
  selectBriefingUnread,
  topTags,
} from "../lib/briefing";
import {
  DIRECTORY_CATEGORIES,
  DIRECTORY_ENTRIES,
  directoryCategoryCount,
  directoryHost,
  directoryKindLabel,
  filterDirectory,
  isDirectorySubscribed,
  subscribeLabel,
  type DirectoryEntry,
} from "../lib/feedDirectory";
import { itemPreview, type ReaderState } from "../lib/reader";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function BriefingDialog() {
  const open = useStore((s) => s.briefingOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <BriefingPanel key={vault} vault={vault} />;
}

function BriefingPanel({ vault }: { vault: string }) {
  const [tab, setTab] = useState<"brief" | "directory">("brief");
  const [reader, setReader] = useState<ReaderState | null>(null);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [busyEntry, setBusyEntry] = useState<string | null>(null);
  const [subscribeError, setSubscribeError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const loadAll = useCallback(async () => {
    const [nextReader, nextNotes, nextTags] = await Promise.allSettled([
      bridge.readerState(vault),
      bridge.listNotes(),
      bridge.listTags(),
    ]);
    if (!aliveRef.current) return;
    if (nextReader.status === "fulfilled") setReader(nextReader.value);
    if (nextNotes.status === "fulfilled") setNotes(nextNotes.value);
    if (nextTags.status === "fulfilled") setTags(nextTags.value);
    const failed = [nextReader, nextNotes, nextTags].find((result) => result.status === "rejected");
    setLoadError(failed ? errText(failed.reason) : null);
    // 今天已经存过简报时，重开对话框仍显示「已存为笔记」条与「打开笔记」按钮。
    try {
      const todayPath = briefingNotePath(vault, localDateKey(Date.now()));
      const exists = await bridge.pathExists(todayPath);
      if (aliveRef.current && exists) setSavedPath(todayPath);
    } catch {
      /* 读不到文件状态时只是不显示「打开笔记」，不影响简报本身 */
    }
  }, [vault]);

  useEffect(() => {
    aliveRef.current = true;
    void loadAll();
    return () => {
      aliveRef.current = false;
    };
  }, [loadAll]);

  // Esc 关闭（捕获阶段，先于编辑器 / 其它浮层）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeBriefingDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const refresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const next = await bridge.readerRefreshFeeds(vault, null);
      if (!aliveRef.current) return;
      setReader(next);
      setNow(Date.now());
      const [nextNotes, nextTags] = await Promise.allSettled([bridge.listNotes(), bridge.listTags()]);
      if (!aliveRef.current) return;
      if (nextNotes.status === "fulfilled") setNotes(nextNotes.value);
      if (nextTags.status === "fulfilled") setTags(nextTags.value);
      setLoadError(null);
      const failed = next.feeds.filter((feed) => Boolean(feed.error && feed.error.trim())).length;
      toast(failed > 0 ? `订阅已刷新，${failed} 个源失败` : "订阅已刷新");
    } catch (err) {
      if (aliveRef.current) setLoadError(errText(err));
      toast(`刷新失败：${errText(err)}`);
    } finally {
      if (aliveRef.current) setRefreshing(false);
    }
  }, [refreshing, vault]);

  const saveBriefing = useCallback(async () => {
    if (saving || !reader) return;
    setSaving(true);
    try {
      const stamp = Date.now();
      const dateKey = localDateKey(stamp);
      const markdown = briefingMarkdown({ dateKey, generatedAt: stamp, state: reader, notes, tags });
      const dir = briefingNoteDir(vault);
      if (!(await bridge.pathExists(dir))) await bridge.createDir(dir);
      const path = briefingNotePath(vault, dateKey);
      await bridge.writeTextFile(path, markdown, false, false);
      if (!aliveRef.current) return;
      setSavedPath(path);
      setNow(stamp);
      toast(`已存为笔记：${briefingNoteLabel(dateKey)}`);
      await refreshTree();
      const [nextNotes, nextTags] = await Promise.allSettled([bridge.listNotes(), bridge.listTags()]);
      if (!aliveRef.current) return;
      if (nextNotes.status === "fulfilled") setNotes(nextNotes.value);
      if (nextTags.status === "fulfilled") setTags(nextTags.value);
    } catch (err) {
      if (aliveRef.current) setLoadError(errText(err));
      toast(`保存今日阅读失败：${errText(err)}`);
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  }, [saving, reader, notes, tags, vault]);

  const subscribe = useCallback(
    async (entry: DirectoryEntry) => {
      if (busyEntry) return;
      if (reader && isDirectorySubscribed(entry, reader.feeds)) return;
      setBusyEntry(entry.id);
      setSubscribeError(null);
      try {
        const result = await subscribeReaderUrl(entry.url);
        if (!aliveRef.current) return;
        setReader(result.state);
        toast(result.added ? `已订阅「${result.title}」` : `「${result.title}」已经在订阅列表里`);
      } catch (err) {
        if (aliveRef.current) setSubscribeError(`${entry.name}：${errText(err)}`);
      } finally {
        if (aliveRef.current) setBusyEntry(null);
      }
    },
    [busyEntry, reader],
  );

  const openInReader = (itemId: string) => {
    closeBriefingDialog();
    openReaderDialog(itemId);
  };

  const openSaved = () => {
    if (!savedPath) return;
    closeBriefingDialog();
    openFile(savedPath);
  };

  const emptyReader = useMemo<Pick<ReaderState, "feeds" | "items">>(
    () => ({ feeds: [], items: [] }),
    [],
  );
  const readerView = reader ?? emptyReader;
  const unread = useMemo(() => selectBriefingUnread(readerView), [readerView]);
  const stats = useMemo(() => briefingStats(readerView, notes, now), [readerView, notes, now]);
  const summaryLine = useMemo(
    () => briefingSummaryLine(readerView, notes, now),
    [readerView, notes, now],
  );
  const recent = useMemo(() => recentNotes(notes), [notes]);
  const hotTags = useMemo(() => topTags(tags), [tags]);
  const feedsById = useMemo(
    () => new Map(readerView.feeds.map((feed) => [feed.id, feed])),
    [readerView],
  );
  const directoryEntries = useMemo(
    () => filterDirectory(DIRECTORY_ENTRIES, query, category),
    [query, category],
  );

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeBriefingDialog();
      }}
    >
      <div
        className="kn-dialog kn-briefing"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-briefing-title"
      >
        <div className="kn-briefing-head">
          <div className="kn-briefing-heading">
            <h2 id="kn-briefing-title" className="kn-dialog-title kn-briefing-title">
              <Icon name="sun" size={16} />
              今日阅读
            </h2>
            <span className="kn-briefing-status" role="status" aria-label="简报状态">
              {summaryLine}
            </span>
          </div>
          <div className="kn-briefing-head-actions">
            <div className="kn-briefing-tabs" role="tablist" aria-label="今日阅读页签">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "brief"}
                className={`kn-briefing-tab${tab === "brief" ? " is-on" : ""}`}
                onClick={() => setTab("brief")}
              >
                今日简报
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "directory"}
                className={`kn-briefing-tab${tab === "directory" ? " is-on" : ""}`}
                onClick={() => setTab("directory")}
              >
                探索目录
              </button>
            </div>
            <button
              type="button"
              className="kn-icon-btn kn-briefing-close"
              aria-label="关闭今日阅读"
              title="关闭"
              onClick={closeBriefingDialog}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>

        {loadError && (
          <p className="kn-dialog-error kn-briefing-error" role="alert">
            {loadError}
          </p>
        )}

        {tab === "brief" ? (
          <div className="kn-briefing-body" role="tabpanel" aria-label="今日简报">
            <div className="kn-briefing-top">
              <div className="kn-briefing-date-wrap">
                <div className="kn-briefing-date" aria-label="今日日期">
                  {briefingDateLabel(now)}
                </div>
                <div className="kn-briefing-sub">{summaryLine}</div>
              </div>
              <div className="kn-briefing-actions">
                <button
                  type="button"
                  className="kn-btn kn-briefing-refresh"
                  aria-label="刷新未读条目"
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <Icon name="refresh" size={13} />
                  {refreshing ? "刷新中…" : "刷新"}
                </button>
                <button
                  type="button"
                  className="kn-btn is-primary kn-briefing-save"
                  aria-label="存为今日阅读笔记"
                  disabled={saving || !reader}
                  onClick={() => void saveBriefing()}
                >
                  <Icon name="bookmark" size={13} />
                  {saving ? "保存中…" : "存为笔记"}
                </button>
              </div>
            </div>

            {savedPath && (
              <div className="kn-briefing-saved" role="status">
                <span>已存为笔记：{briefingNoteLabel(localDateKey(now))}</span>
                <button type="button" className="kn-btn kn-briefing-open-saved" onClick={openSaved}>
                  打开笔记
                </button>
              </div>
            )}

            <div className="kn-briefing-grid">
              <section className="kn-briefing-card kn-briefing-unread" aria-label="未读精选">
                <div className="kn-briefing-card-head">
                  <h3>未读精选</h3>
                  <span className="kn-briefing-count">{stats.unread} 条</span>
                </div>
                {unread.items.length === 0 ? (
                  <div className="kn-briefing-empty">
                    {stats.feeds === 0
                      ? "还没有订阅。切到「探索目录」挑几个源，或者到阅读收件箱导入 OPML。"
                      : "未读都读完了。可以刷新看看有没有新条目，或者切到「探索目录」添加订阅。"}
                    {stats.feeds === 0 && (
                      <button
                        type="button"
                        className="kn-btn kn-briefing-go-directory"
                        onClick={() => setTab("directory")}
                      >
                        去探索目录
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="kn-briefing-list">
                    {unread.items.map((item) => {
                      const feed = feedsById.get(item.feedId);
                      const meta = briefingItemMeta(item, feed);
                      const title = item.title.trim() || "（无标题）";
                      return (
                        <article key={item.id} className="kn-briefing-item" data-item-id={item.id}>
                          <div className="kn-briefing-item-main">
                            <div className="kn-briefing-item-title">{title}</div>
                            {meta && <div className="kn-briefing-item-meta">{meta}</div>}
                            <div className="kn-briefing-item-summary">{itemPreview(item, 140)}</div>
                          </div>
                          <button
                            type="button"
                            className="kn-btn kn-briefing-item-open"
                            aria-label={`在收件箱中打开 ${title}`}
                            onClick={() => openInReader(item.id)}
                          >
                            阅读
                          </button>
                        </article>
                      );
                    })}
                    {unread.total > unread.items.length && (
                      <div className="kn-briefing-more">
                        另有 {unread.total - unread.items.length} 条未读在阅读收件箱里。
                      </div>
                    )}
                  </div>
                )}
              </section>

              <div className="kn-briefing-side">
                <section className="kn-briefing-card kn-briefing-notes" aria-label="最近笔记">
                  <div className="kn-briefing-card-head">
                    <h3>最近笔记</h3>
                    <span className="kn-briefing-count">{recent.length} 篇</span>
                  </div>
                  {recent.length === 0 ? (
                    <div className="kn-briefing-empty">这个库还没有笔记。</div>
                  ) : (
                    <div className="kn-briefing-note-list">
                      {recent.map((note) => (
                        <button
                          key={note.path}
                          type="button"
                          className="kn-briefing-note-item"
                          onClick={() => {
                            closeBriefingDialog();
                            openFile(note.path);
                          }}
                        >
                          <span className="kn-briefing-note-title">
                            {note.title.trim() || note.rel}
                          </span>
                          <span className="kn-briefing-note-meta">
                            {briefingNoteDate(note.mtimeMs)} · {note.words} 字
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="kn-briefing-card kn-briefing-tags" aria-label="热门标签">
                  <div className="kn-briefing-card-head">
                    <h3>热门标签</h3>
                    <span className="kn-briefing-count">{hotTags.length} 个</span>
                  </div>
                  {hotTags.length === 0 ? (
                    <div className="kn-briefing-empty">还没有标签。</div>
                  ) : (
                    <div className="kn-briefing-tag-list">
                      {hotTags.map((tag) => (
                        <span
                          key={tag.tag}
                          className="kn-briefing-tag"
                          title={`${tag.count} 篇笔记用到`}
                        >
                          #{tag.tag}
                          <span className="kn-briefing-tag-count">{tag.count}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="kn-briefing-body kn-briefing-directory"
            role="tabpanel"
            aria-label="探索目录"
          >
            <div className="kn-briefing-dir-bar">
              <input
                className="kn-dialog-input kn-briefing-search"
                aria-label="搜索目录"
                placeholder="搜索名称、关键词或站点"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="kn-briefing-cats" role="group" aria-label="目录分类">
                {DIRECTORY_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`kn-briefing-cat${category === cat.id ? " is-on" : ""}`}
                    aria-label={`分类：${cat.name}`}
                    aria-pressed={category === cat.id}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.name}
                    <span className="kn-briefing-cat-count">
                      {directoryCategoryCount(DIRECTORY_ENTRIES, cat.id)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {subscribeError && (
              <p className="kn-dialog-error kn-briefing-subscribe-error" role="alert">
                {subscribeError}
              </p>
            )}

            <div className="kn-briefing-dir-meta" role="status">
              共 {directoryEntries.length} 个源 · 目录离线内置，点「订阅」才会联网抓取
            </div>

            {directoryEntries.length === 0 ? (
              <div className="kn-briefing-empty kn-briefing-dir-empty">
                没有匹配的订阅源。试试别的关键词或分类。
              </div>
            ) : (
              <div className="kn-briefing-dir-list">
                {directoryEntries.map((entry) => {
                  const subscribed = isDirectorySubscribed(entry, readerView.feeds);
                  const busy = busyEntry === entry.id;
                  return (
                    <article key={entry.id} className="kn-briefing-dir-item" data-entry-id={entry.id}>
                      <div className="kn-briefing-dir-main">
                        <div className="kn-briefing-dir-title-row">
                          <span className="kn-briefing-dir-name">{entry.name}</span>
                          <span className="kn-briefing-dir-kind">{directoryKindLabel(entry.kind)}</span>
                          <span className="kn-briefing-dir-host">{directoryHost(entry.url)}</span>
                        </div>
                        <div className="kn-briefing-dir-desc">{entry.description}</div>
                      </div>
                      <button
                        type="button"
                        className={`kn-btn kn-briefing-subscribe${subscribed ? "" : " is-primary"}`}
                        aria-label={`订阅 ${entry.name}`}
                        disabled={subscribed || busy}
                        onClick={() => void subscribe(entry)}
                      >
                        {subscribeLabel(entry, readerView.feeds, busy)}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function briefingNoteDate(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

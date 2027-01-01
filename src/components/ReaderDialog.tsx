import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createPortal } from "react-dom";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  aiTranslateSelection,
  aiTranslateParagraphs,
  closeReaderDialog,
  openFile,
  refreshTree,
  toast,
} from "../app/controller";
import * as bridge from "../lib/bridge";
import {
  bilingualCacheKey,
  bilingualProgressLabel,
  composeBilingualMarkdown,
  extractTranslatableBlocks,
  isPredominantlyForeignArticle,
  loadBilingualCache,
  saveBilingualCache,
  translateArticleBatches,
  type BilingualMode,
} from "../lib/bilingual";
import type { ReaderArticle, ReaderFeed, ReaderItem, ReaderProgress, ReaderState } from "../lib/reader";
import { CompanionBar } from "./CompanionBar";
import {
  canQuickSaveToVocab,
  clampSelection,
  dictHasMultipleSenses,
  dictPreviewFromLookup,
  englishTerm,
  normalizeSelection,
  selectionErrorText,
  selectionStatusLabel,
  selectionTarget,
  selectionTitle,
  splitDictSenses,
  vocabSaveMessage,
  type DictPreview,
  type TranslateTarget,
} from "../lib/selectionTranslate";
import { vocabAddWord, vocabLookup } from "../lib/vocab";
import {
  audioEnclosureSummary,
  clipAssetDocPath,
  clipImageSummary,
  cleanReaderUrl,
  exportableFeedCount,
  feedIconPath,
  feedDisplayTitle,
  feedMonogram,
  feedSwatchIndex,
  feedTooltip,
  feedsStatusLine,
  filterReaderItems,
  formatReaderDate,
  hasAudioEnclosure,
  hasTranscriptLink,
  isLocalFeed,
  itemPreview,
  LOCAL_VAULT_HINT,
  localVaultAddedMessage,
  localVaultPath,
  opmlImportMessage,
  parseClipTags,
  readerProgressLabel,
  suggestClipTags,
  transcriptSavedMessage,
  transcriptTypeLabel,
  unreadCount,
} from "../lib/reader";
import { useStore } from "../lib/store";
import { pickOpenPath } from "../lib/saveDialog";
import { Icon } from "./icons";
import { ReadonlyDoc } from "./memory/ReadonlyDoc";

type ReaderBusy =
  | "feed"
  | "refresh"
  | "remove"
  | "clip"
  | "article"
  | "save"
  | "import"
  | "export"
  | "local"
  | "transcript"
  | null;

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function newClipToken(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** 划词浮层（PLAN §123）：阅读收件箱预览里选中文字后的离线词典 + AI 翻译状态。 */
interface SelectionPop {
  raw: string;
  context: string;
  /** 选区中心点的视口 x（浮层锚在这里居中）。 */
  x: number;
  anchorTop: number;
  anchorBottom: number;
  target: TranslateTarget;
  dict: DictPreview | null;
  translation: string | null;
  busy: boolean;
  error: string | null;
  adding: boolean;
  added: boolean;
  message: string | null;
  messageKind: "ok" | "error" | null;
  copied: boolean;
}

/**
 * 阅读收件箱：RSS / Atom 订阅 + 网页剪藏（PLAN §110）。
 * 左栏管订阅与剪藏入口，中栏列条目，右栏预览正文并可一键存成「剪藏/」里的 Markdown 笔记。
 */
export function ReaderDialog() {
  const open = useStore((s) => s.readerOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <ReaderPanel key={vault} vault={vault} />;
}

function ReaderPanel({ vault }: { vault: string }) {
  const existingTags = useStore((s) => s.tags);
  const clipSeed = useStore((s) => s.readerClipSeed);
  const openItemId = useStore((s) => s.readerOpenItemId);
  const [state, setState] = useState<ReaderState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScope] = useState<string>("all");
  const [readFilter, setReadFilter] = useState<"all" | "unread" | "read">("all");
  const [query, setQuery] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [feedError, setFeedError] = useState<string | null>(null);
  const [localVaultError, setLocalVaultError] = useState<string | null>(null);
  const [clipUrl, setClipUrl] = useState("");
  const [clipTags, setClipTags] = useState("");
  const [clipError, setClipError] = useState<string | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReaderBusy>(null);
  const [brokenIcons, setBrokenIcons] = useState<Record<string, boolean>>({});
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [article, setArticle] = useState<ReaderArticle | null>(null);
  const [articleError, setArticleError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ReaderProgress | null>(null);
  const [bilingualMode, setBilingualMode] = useState<BilingualMode>("orig");
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [bilingualBusy, setBilingualBusy] = useState(false);
  const [bilingualProgress, setBilingualProgress] = useState<{ done: number; total: number } | null>(null);
  const [bilingualError, setBilingualError] = useState<string | null>(null);
  const articleSeq = useRef(0);
  const bilingualSeq = useRef(0);
  const progressToken = useRef<string | null>(null);
  const feedInputRef = useRef<HTMLInputElement>(null);
  const seedSeq = useRef(0);
  const focusItemRef = useRef<string | null>(null);
  const [selectionPop, setSelectionPop] = useState<SelectionPop | null>(null);
  const selectionPopRef = useRef<SelectionPop | null>(null);
  selectionPopRef.current = selectionPop;
  const aiSettingsOpen = useStore((s) => s.aiSettingsOpen);
  const aiSettingsOpenRef = useRef(aiSettingsOpen);
  aiSettingsOpenRef.current = aiSettingsOpen;
  const selectionSeq = useRef(0);
  const previewBodyRef = useRef<HTMLDivElement>(null);
  const selectionPanelRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<ReaderArticle | null>(null);
  articleRef.current = article;

  useEffect(() => {
    let cancelled = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 从伴读栏「去 AI 设置」打开的设置页浮在上面时，Esc 只关设置，不连阅读收件箱一起关（PLAN §143）。
      if (aiSettingsOpenRef.current) return;
      // 划词浮层开着时，Esc 先关浮层，不关整个阅读收件箱（PLAN §123）。
      if (selectionPopRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closeSelectionPop();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      closeReaderDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    feedInputRef.current?.focus();
    bridge
      .readerState(vault)
      .then((next) => {
        if (cancelled) return;
        setState(next);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({ feeds: [], items: [] });
        setLoadError(errText(err));
      });
    return () => {
      cancelled = true;
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [vault]);

  // 抓取 / 抽正文 / 图片本地化的进度事件：按当前任务 token 过滤，旧任务的迟到事件不打扰界面。
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const following = (event: "reader-clip-progress" | "reader-article-progress") => {
      bridge
        .onReaderProgress(event, (next) => {
          if (next.token && next.token === progressToken.current) setProgress(next);
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {
          // 进度事件只是锦上添花，监听失败不影响抓取本身
        });
    };
    following("reader-clip-progress");
    following("reader-article-progress");
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);

  const feeds = state?.feeds ?? [];
  const items = state?.items ?? [];
  const visible = filterReaderItems(state ?? { feeds: [], items: [] }, { feedId: scope, readState: readFilter, query });
  const selectedItem = selectedItemId ? (items.find((item) => item.id === selectedItemId) ?? null) : null;
  const loadingArticle = busy === "article" || busy === "clip";
  const progressText = readerProgressLabel(progress, "正在抽取正文…");
  const imageSummary = article ? clipImageSummary(article.imagesSaved, article.imagesFailed) : "";
  // 音频 enclosure：条目（中栏选中的那一条）带 enclosure 时在预览头部给一个原生播放条（PLAN §133）。
  const itemAudio = selectedItem && hasAudioEnclosure(selectedItem) ? (selectedItem.audioUrl ?? "").trim() : "";
  const audioSummary = selectedItem ? audioEnclosureSummary(selectedItem) : "";
  const transcriptDeclared =
    selectedItem && hasTranscriptLink(selectedItem) ? selectedItem.transcriptUrl?.trim() ?? "" : "";
  const activeFeed = scope !== "all" ? (feeds.find((feed) => feed.id === scope) ?? null) : null;
  const existingTagNames = existingTags.map((entry) => entry.tag);
  const tagSuggestions = article ? suggestClipTags(article, existingTagNames, parseClipTags(clipTags)) : [];
  const foreignArticle = article
    ? isPredominantlyForeignArticle(article.markdown, article.title, "markdown")
    : false;
  const translatableTexts = useMemo(
    () => (article ? extractTranslatableBlocks(article.markdown, "markdown").translatableTexts : []),
    [article],
  );
  const translatedCount = translatableTexts.filter((text) => Boolean(translations[text])).length;
  const displayMarkdown = useMemo(
    () => (article ? composeBilingualMarkdown(article.markdown, translations, bilingualMode) : ""),
    [article, translations, bilingualMode],
  );

  // 换文章时清空双语状态，并从本地缓存恢复这篇之前翻好的段落。
  useEffect(() => {
    bilingualSeq.current += 1;
    selectionSeq.current += 1;
    setSelectionPop(null);
    setBilingualMode("orig");
    setBilingualBusy(false);
    setBilingualProgress(null);
    setBilingualError(null);
    if (!article) {
      setTranslations({});
      return;
    }
    setTranslations(loadBilingualCache(bilingualCacheKey(article.url, article.markdown)));
  }, [article]);

  const remember = (next: ReaderState) => {
    setState(next);
    setLoadError(null);
  };

  const addFeed = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleaned = cleanReaderUrl(feedUrl);
    if (cleaned.error) {
      setFeedError(cleaned.error);
      return;
    }
    setFeedError(null);
    setBusy("feed");
    try {
      const beforeIds = new Set((state?.feeds ?? []).map((feed) => feed.id));
      const next = await bridge.readerAddFeed(vault, cleaned.url);
      remember(next);
      const added =
        next.feeds.find((feed) => !beforeIds.has(feed.id)) ??
        next.feeds.find((feed) => feed.url === cleaned.url) ??
        next.feeds[next.feeds.length - 1];
      setFeedUrl("");
      toast(added ? `已订阅「${feedDisplayTitle(added)}」` : "已添加订阅");
    } catch (err) {
      setFeedError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const refreshFeeds = async () => {
    if (busy) return;
    setBusy("refresh");
    setFeedError(null);
    try {
      const next = await bridge.readerRefreshFeeds(vault, scope === "all" ? null : scope);
      remember(next);
      const failed = next.feeds.filter((feed) => feed.error).length;
      toast(failed > 0 ? `刷新完成，${failed} 个订阅刷新失败` : "订阅已刷新");
    } catch (err) {
      setFeedError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  /** 添加本地库订阅（Obsidian 库或任意 Markdown 文件夹；只读，不写回源笔记）。 */
  const addLocalVault = async () => {
    if (busy) return;
    setLocalVaultError(null);
    let picked: string | string[] | null = null;
    try {
      picked = await pickOpenPath({
        multiple: false,
        title: "选择本地 Markdown 库（Obsidian 库或普通文件夹）",
      });
    } catch (err) {
      setLocalVaultError(errText(err));
      return;
    }
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    setBusy("local");
    try {
      const beforeIds = new Set((state?.feeds ?? []).map((feed) => feed.id));
      const next = await bridge.readerAddLocalVault(vault, path);
      remember(next);
      const added = next.feeds.find((feed) => !beforeIds.has(feed.id)) ?? next.feeds.find((feed) => isLocalFeed(feed) && localVaultPath(feed).toLowerCase() === path.toLowerCase());
      const count = added ? next.items.filter((item) => item.feedId === added.id).length : 0;
      toast(added ? localVaultAddedMessage(feedDisplayTitle(added), count) : "已添加本地库");
    } catch (err) {
      setLocalVaultError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const removeFeed = async (feed: ReaderFeed) => {
    if (busy) return;
    setBusy("remove");
    try {
      const next = await bridge.readerRemoveFeed(vault, feed.id);
      remember(next);
      if (scope === feed.id) {
        setScope("all");
        setSelectedItemId(null);
        setArticle(null);
        setArticleError(null);
      }
      toast(`已移除订阅「${feedDisplayTitle(feed)}」`);
    } catch (err) {
      setFeedError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const importOpml = async () => {
    if (busy) return;
    let picked: string | string[] | null = null;
    try {
      picked = await openDialog({
        multiple: false,
        filters: [{ name: "OPML / 订阅列表", extensions: ["opml", "xml", "txt"] }],
      });
    } catch (err) {
      setFeedError(errText(err));
      return;
    }
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    setBusy("import");
    setFeedError(null);
    try {
      const file = await bridge.readTextFile(path);
      const result = await bridge.readerImportOpml(vault, file.content);
      remember(result.state);
      toast(opmlImportMessage(result.added, result.skipped));
    } catch (err) {
      setFeedError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const exportOpml = async () => {
    if (busy) return;
    let picked: string | null = null;
    try {
      picked = await saveDialog({
        defaultPath: "KN-订阅.opml",
        filters: [{ name: "OPML", extensions: ["opml"] }],
      });
    } catch (err) {
      setFeedError(errText(err));
      return;
    }
    if (!picked) return;
    setBusy("export");
    setFeedError(null);
    try {
      const count = exportableFeedCount(feeds);
      const xml = await bridge.readerExportOpml(vault);
      await bridge.writeTextFile(picked, xml, false, false);
      toast(`已导出 ${count} 个订阅到 ${picked}`);
    } catch (err) {
      setFeedError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const openItem = async (item: ReaderItem) => {
    const seq = articleSeq.current + 1;
    articleSeq.current = seq;
    const token = newClipToken();
    progressToken.current = token;
    setSelectedItemId(item.id);
    setArticle(null);
    setArticleError(null);
    setClipError(null);
    setTranscriptError(null);
    setProgress(null);
    setBusy("article");
    if (!item.read) {
      try {
        const next = await bridge.readerSetRead(vault, item.id, true);
        if (articleSeq.current === seq) setState(next);
      } catch {
        // 标已读失败不影响阅读
      }
    }
    try {
      const result = await bridge.readerArticleForItem(vault, item.id, token);
      if (articleSeq.current === seq) setArticle(result);
    } catch (err) {
      if (articleSeq.current === seq) setArticleError(errText(err));
    } finally {
      if (articleSeq.current === seq) {
        setBusy(null);
        setProgress(null);
        if (progressToken.current === token) progressToken.current = null;
      }
    }
  };

  const toggleRead = async () => {
    if (!selectedItem || busy) return;
    try {
      const next = await bridge.readerSetRead(vault, selectedItem.id, !selectedItem.read);
      setState(next);
    } catch (err) {
      setArticleError(errText(err));
    }
  };

  const fetchClipUrl = async (rawUrl: string) => {
    const cleaned = cleanReaderUrl(rawUrl);
    if (cleaned.error) {
      setClipError(cleaned.error);
      return;
    }
    setClipError(null);
    articleSeq.current += 1;
    const token = newClipToken();
    progressToken.current = token;
    setSelectedItemId(null);
    setArticle(null);
    setArticleError(null);
    setProgress(null);
    setBusy("clip");
    try {
      const result = await bridge.readerFetchArticle(cleaned.url, vault, token);
      setArticle(result);
    } catch (err) {
      setClipError(errText(err));
    } finally {
      if (progressToken.current === token) progressToken.current = null;
      setProgress(null);
      setBusy((current) => (current === "clip" ? null : current));
    }
  };

  const clipArticle = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    void fetchClipUrl(clipUrl);
  };

  // 剪贴板链接直读（全局快捷键）：打开对话框时预填链接并自动抓正文预览。
  useEffect(() => {
    if (!clipSeed || clipSeed.seq === seedSeq.current) return;
    seedSeq.current = clipSeed.seq;
    if (busy) return;
    setClipUrl(clipSeed.url);
    void fetchClipUrl(clipSeed.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipSeed?.seq]);

  // 从今日简报点「阅读」进来：等条目列表加载后聚焦并打开指定条目（只做一次）。
  useEffect(() => {
    if (!openItemId || !state || focusItemRef.current === openItemId) return;
    const target = state.items.find((item) => item.id === openItemId);
    if (!target) return;
    focusItemRef.current = openItemId;
    void openItem(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openItemId, state]);

  const saveArticle = async () => {
    if (!article || busy) return;
    setBusy("save");
    setArticleError(null);
    try {
      const saved = await bridge.readerSaveClip(vault, article, parseClipTags(clipTags));
      toast(`已存为笔记：剪藏 / ${saved.title}`);
      await refreshTree();
      openFile(saved.path);
      closeReaderDialog();
    } catch (err) {
      setArticleError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const addClipTag = (tag: string) => {
    const current = parseClipTags(clipTags);
    if (current.some((entry) => entry.toLowerCase() === tag.toLowerCase())) return;
    const raw = clipTags.trim();
    setClipTags(raw ? `${raw}, ${tag}` : tag);
  };

  /** 把一份字幕文本存成「剪藏/」下的时间戳笔记（PLAN §133）。 */
  const saveTranscriptText = async (
    title: string,
    source: string,
    content: string,
    hint: string | null,
    audioUrl: string | null,
  ) => {
    if (busy) return;
    setBusy("transcript");
    setTranscriptError(null);
    try {
      const saved = await bridge.readerSaveTranscript(vault, title, source, content, {
        audioUrl,
        tags: parseClipTags(clipTags),
        hint,
      });
      toast(transcriptSavedMessage(saved));
      await refreshTree();
    } catch (err) {
      setTranscriptError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  /** 本地字幕文件（SRT / VTT / 播客转写 JSON / YouTube 字幕）→ 时间戳笔记。 */
  const importTranscript = async () => {
    if (busy) return;
    let picked: string | string[] | null = null;
    try {
      picked = await pickOpenPath({
        multiple: false,
        filters: [{ name: "字幕 / 转写稿", extensions: ["srt", "vtt", "json", "xml", "txt"] }],
      });
    } catch (err) {
      setTranscriptError(errText(err));
      return;
    }
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    const baseName = path.split(/[\\/]/).pop() ?? path;
    const dot = baseName.lastIndexOf(".");
    const title = dot > 0 ? baseName.slice(0, dot) : baseName;
    const hint = dot > 0 ? baseName.slice(dot + 1) : null;
    try {
      const file = await bridge.readTextFile(path);
      await saveTranscriptText(title, path, file.content, hint, itemAudio || null);
    } catch (err) {
      setTranscriptError(errText(err));
    }
  };

  /** 抓播客条目 `<podcast:transcript>` 声明的字幕并直接存成时间戳笔记。 */
  const fetchTranscript = async () => {
    if (!selectedItem || !transcriptDeclared || busy) return;
    setBusy("transcript");
    setTranscriptError(null);
    try {
      const text = await bridge.readerFetchTranscript(transcriptDeclared, selectedItem.transcriptType ?? null);
      const saved = await bridge.readerSaveTranscript(vault, selectedItem.title, transcriptDeclared, text, {
        audioUrl: itemAudio || null,
        tags: parseClipTags(clipTags),
        hint: selectedItem.transcriptType ?? null,
      });
      toast(transcriptSavedMessage(saved));
      await refreshTree();
    } catch (err) {
      setTranscriptError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  /**
   * 双语对照（PLAN §121）：切到「双语 / 仅译文」时只翻译还没译过的段落；
   * 每批最多 48 段，切换文章或切回「原文」后旧任务的结果不再写入界面。
   */
  const runBilingual = async (mode: BilingualMode, force = false) => {
    if (!article) return;
    if (mode === "orig") {
      bilingualSeq.current += 1;
      setBilingualMode("orig");
      setBilingualBusy(false);
      setBilingualProgress(null);
      setBilingualError(null);
      return;
    }
    setBilingualMode(mode);
    if (translatableTexts.length === 0) return;
    const key = bilingualCacheKey(article.url, article.markdown);
    if (force) {
      // 重新翻译：丢掉旧译文与缓存，失败后「重试」才会重新请求全部段落。
      saveBilingualCache(key, {});
      setTranslations({});
    }
    const base: Record<string, string> = force
      ? {}
      : { ...loadBilingualCache(key), ...translations };
    const pending = translatableTexts.filter((text) => !base[text]);
    if (pending.length === 0) {
      setTranslations(base);
      return;
    }
    const seq = bilingualSeq.current + 1;
    bilingualSeq.current = seq;
    const merged: Record<string, string> = { ...base };
    setBilingualBusy(true);
    setBilingualError(null);
    setBilingualProgress({ done: translatableTexts.length - pending.length, total: translatableTexts.length });
    try {
      await translateArticleBatches(
        pending,
        async (batch) => ({
          translations: await aiTranslateParagraphs(batch, {
            title: article.title,
            author: article.byline ?? "",
          }),
        }),
        () => bilingualSeq.current === seq,
        (next) => {
          Object.assign(merged, next);
          saveBilingualCache(key, merged);
          setTranslations({ ...merged });
          setBilingualProgress({
            done: translatableTexts.filter((text) => Boolean(merged[text])).length,
            total: translatableTexts.length,
          });
        },
      );
      if (bilingualSeq.current === seq) {
        const missing = translatableTexts.filter((text) => !merged[text]).length;
        if (missing > 0) setBilingualError(`有 ${missing} 段未获得译文，请重试`);
      }
    } catch (err) {
      if (bilingualSeq.current === seq) setBilingualError(errText(err));
    } finally {
      if (bilingualSeq.current === seq) {
        setBilingualBusy(false);
        setBilingualProgress(null);
      }
    }
  };

  const selectBilingualMode = (mode: BilingualMode) => {
    if (mode === "orig") {
      void runBilingual("orig");
      return;
    }
    setBilingualMode(mode);
    if (bilingualBusy) return;
    void runBilingual(mode);
  };

  /* ── 划词翻译与离线词典（PLAN §123）：只读预览里选中文字后弹出浮层 ── */

  const closeSelectionPop = () => {
    selectionSeq.current += 1;
    setSelectionPop(null);
  };

  const selectionMeta = () => ({
    context: "",
    title: articleRef.current?.title ?? "",
    author: articleRef.current?.byline ?? "",
  });

  const openSelectionPop = (
    rawSelection: string,
    context: string,
    rect: { left: number; top: number; right: number; bottom: number },
  ) => {
    const text = clampSelection(normalizeSelection(rawSelection));
    if (!text) {
      closeSelectionPop();
      return;
    }
    const seq = selectionSeq.current + 1;
    selectionSeq.current = seq;
    const target = selectionTarget(text);
    setSelectionPop({
      raw: text,
      context,
      x: (rect.left + rect.right) / 2,
      anchorTop: rect.top,
      anchorBottom: rect.bottom,
      target,
      dict: null,
      translation: null,
      busy: true,
      error: null,
      adding: false,
      added: false,
      message: null,
      messageKind: null,
      copied: false,
    });
    const term = englishTerm(text);
    if (term) {
      void vocabLookup(term)
        .then((hit) => {
          if (selectionSeq.current !== seq) return;
          const dict = dictPreviewFromLookup(term, hit);
          setSelectionPop((prev) => (prev ? { ...prev, dict } : prev));
        })
        .catch(() => {
          // 离线词典查不到不影响 AI 翻译
        });
    }
    void aiTranslateSelection(text, { ...selectionMeta(), context, target })
      .then((result) => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, translation: result.translation, busy: false, error: null } : prev,
        );
      })
      .catch((err: unknown) => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, busy: false, error: selectionErrorText(err) } : prev,
        );
      });
  };

  const retrySelection = () => {
    const pop = selectionPop;
    if (!pop || pop.busy) return;
    const seq = selectionSeq.current + 1;
    selectionSeq.current = seq;
    setSelectionPop({ ...pop, busy: true, error: null, message: null, messageKind: null });
    void aiTranslateSelection(pop.raw, { ...selectionMeta(), context: pop.context, target: pop.target })
      .then((result) => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, translation: result.translation, busy: false, error: null } : prev,
        );
      })
      .catch((err: unknown) => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, busy: false, error: selectionErrorText(err) } : prev,
        );
      });
  };

  const copySelectionTranslation = () => {
    const pop = selectionPop;
    if (!pop || !pop.translation) return;
    const seq = selectionSeq.current;
    void navigator.clipboard
      .writeText(pop.translation)
      .then(() => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, copied: true, message: "已复制译文", messageKind: "ok" } : prev,
        );
        toast("已复制译文");
        window.setTimeout(() => {
          if (selectionSeq.current !== seq) return;
          setSelectionPop((prev) => (prev ? { ...prev, copied: false } : prev));
        }, 1600);
      })
      .catch(() => {
        if (selectionSeq.current !== seq) return;
        setSelectionPop((prev) =>
          prev ? { ...prev, message: "无法复制译文", messageKind: "error" } : prev,
        );
      });
  };

  const addSelectionToVocab = async () => {
    const pop = selectionPop;
    if (!pop || pop.adding || pop.added) return;
    const word = englishTerm(pop.raw);
    if (!word) return;
    const meaning =
      pop.target === "zh-CN" && pop.translation
        ? pop.translation
        : pop.dict?.meaning ?? pop.translation ?? "";
    if (!meaning.trim()) {
      setSelectionPop((prev) =>
        prev ? { ...prev, message: vocabSaveMessage("error"), messageKind: "error" } : prev,
      );
      return;
    }
    const seq = selectionSeq.current;
    setSelectionPop((prev) =>
      prev ? { ...prev, adding: true, message: null, messageKind: null } : prev,
    );
    try {
      const result = await vocabAddWord(word, pop.dict?.phonetic ?? "", meaning);
      if (selectionSeq.current !== seq) return;
      const message = vocabSaveMessage(result.added ? "added" : "exists");
      setSelectionPop((prev) =>
        prev ? { ...prev, adding: false, added: true, message, messageKind: "ok" } : prev,
      );
      toast(message);
    } catch (err) {
      if (selectionSeq.current !== seq) return;
      setSelectionPop((prev) =>
        prev
          ? {
              ...prev,
              adding: false,
              message: vocabSaveMessage("error", selectionErrorText(err)),
              messageKind: "error",
            }
          : prev,
      );
    }
  };

  // 浮层跟随锚点：先按选区下方展开，放不下就翻到选区上方，并优先留在视口内。
  useLayoutEffect(() => {
    const panel = selectionPanelRef.current;
    if (!panel || !selectionPop) return;
    const rect = panel.getBoundingClientRect();
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(margin, Math.min(selectionPop.x - rect.width / 2, vw - rect.width - margin));
    let top = selectionPop.anchorBottom + 8;
    if (top + rect.height > vh - margin) {
      const above = selectionPop.anchorTop - 8 - rect.height;
      top = above >= margin ? above : Math.max(margin, vh - rect.height - margin);
    }
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }, [selectionPop]);

  // 在只读预览里拖选文字：mouseup 后读选区与所在段落，打开划词浮层；点浮层外或滚动则收起。
  useEffect(() => {
    const readSelectionFromPreview = () => {
      const body = previewBodyRef.current;
      if (!body) return null;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      if (!normalizeSelection(text)) return null;
      const node = range.commonAncestorContainer;
      const container = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
      if (!container || !body.contains(container)) return null;
      const block = container.closest("p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre");
      const context = block && body.contains(block) ? (block.textContent ?? "") : "";
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
      let rect = range.getBoundingClientRect();
      if (rects.length > 0) {
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        for (const item of rects) {
          left = Math.min(left, item.left);
          top = Math.min(top, item.top);
          right = Math.max(right, item.right);
          bottom = Math.max(bottom, item.bottom);
        }
        rect = { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) } as DOMRect;
      }
      if (rect.width === 0 && rect.height === 0) return null;
      return {
        text,
        context,
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      };
    };
    const onMouseDown = (event: MouseEvent) => {
      const panel = selectionPanelRef.current;
      if (!panel) return;
      if (event.target instanceof Node && panel.contains(event.target)) return;
      // 点在浮层外：先收起旧浮层；若是拖选，mouseup 会按新选区再打开。
      if (selectionPopRef.current) closeSelectionPop();
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const panel = selectionPanelRef.current;
      if (panel && event.target instanceof Node && panel.contains(event.target)) return;
      // 等一个 tick 让浏览器把选区落定，再读取。
      window.setTimeout(() => {
        const hit = readSelectionFromPreview();
        if (!hit) return;
        openSelectionPop(hit.text, hit.context, hit.rect);
      }, 0);
    };
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mouseup", onMouseUp, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("mouseup", onMouseUp, true);
    };
  }, []);

  const openExternal = (url: string) => {
    if (!url) return;
    void openUrl(url).catch((err: unknown) => setArticleError(`无法打开浏览器：${errText(err)}`));
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeReaderDialog();
      }}
    >
      <div className="kn-dialog kn-reader" role="dialog" aria-modal="true" aria-labelledby="kn-reader-title">
        <div className="kn-reader-head">
          <div className="kn-reader-heading">
            <h2 id="kn-reader-title" className="kn-dialog-title kn-reader-title">
              <Icon name="inbox" size={16} />
              阅读收件箱
            </h2>
            <span className="kn-reader-status" role="status" aria-label="订阅状态">
              {state ? feedsStatusLine(state) : "正在读取订阅…"}
            </span>
          </div>
          <button
            type="button"
            className="kn-icon-btn kn-reader-close"
            aria-label="关闭阅读收件箱"
            title="关闭"
            onClick={closeReaderDialog}
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="kn-reader-body">
          <aside className="kn-reader-side">
            <form className="kn-reader-add" onSubmit={addFeed}>
              <span className="kn-reader-section-title">添加订阅</span>
              <div className="kn-reader-input-row">
                <input
                  ref={feedInputRef}
                  className="kn-dialog-input"
                  type="text"
                  aria-label="订阅源地址"
                  placeholder="RSS / Atom / JSON / 网站首页"
                  spellCheck={false}
                  value={feedUrl}
                  disabled={busy !== null}
                  onChange={(event) => {
                    setFeedUrl(event.target.value);
                    setFeedError(null);
                  }}
                />
                <button type="submit" className="kn-btn is-primary kn-reader-add-btn" disabled={busy !== null}>
                  {busy === "feed" ? "添加中…" : "订阅"}
                </button>
              </div>
              {feedError && (
                <p className="kn-dialog-error kn-reader-form-error" role="alert">
                  {feedError}
                </p>
              )}
            </form>

            <div className="kn-reader-feeds" role="listbox" aria-label="订阅源">
              <button
                type="button"
                className={`kn-reader-feed${scope === "all" ? " is-active" : ""}`}
                role="option"
                aria-selected={scope === "all"}
                aria-label="全部订阅"
                onClick={() => {
                  setScope("all");
                }}
              >
                <span className="kn-reader-feed-title">
                  <Icon name="layers" size={14} /> 全部订阅
                </span>
                <span className="kn-reader-badge" aria-label={`全部未读 ${unreadCount(items)}`}>
                  {unreadCount(items)}
                </span>
              </button>
              {feeds.map((feed) => {
                const title = feedDisplayTitle(feed);
                const iconPath = feedIconPath(vault, feed);
                const iconKey = `${feed.id}|${iconPath}`;
                const iconSrc = iconPath && !brokenIcons[iconKey] ? convertFileSrc(iconPath) : "";
                return (
                  <div className="kn-reader-feed-block" key={feed.id}>
                    <div className="kn-reader-feed-row">
                      <button
                        type="button"
                        className={`kn-reader-feed${scope === feed.id ? " is-active" : ""}`}
                        role="option"
                        aria-selected={scope === feed.id}
                        aria-label={`订阅 ${title}`}
                        title={
                          feed.error
                            ? `${isLocalFeed(feed) ? localVaultPath(feed) || feed.url : feed.url}\n${feed.error}`
                            : feedTooltip(feed)
                        }
                        onClick={() => {
                          setScope(feed.id);
                        }}
                      >
                        <span className="kn-reader-feed-icon-wrap" aria-hidden="true">
                          {iconSrc ? (
                            <img
                              className="kn-reader-feed-icon"
                              src={iconSrc}
                              alt=""
                              draggable={false}
                              onError={() =>
                                setBrokenIcons((prev) => ({ ...prev, [iconKey]: true }))
                              }
                            />
                          ) : (
                            <span className={`kn-reader-feed-mono swatch-${feedSwatchIndex(feed.id)}`}>
                              {feedMonogram(feed)}
                            </span>
                          )}
                        </span>
                        <span className="kn-reader-feed-title">{title}</span>
                        {feed.error && <span className="kn-reader-feed-err" aria-label="刷新失败">!</span>}
                        <span className="kn-reader-badge" aria-label={`${title} 未读 ${unreadCount(items, feed.id)}`}>
                          {unreadCount(items, feed.id)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="kn-icon-btn kn-reader-feed-remove"
                        aria-label={`移除订阅 ${title}`}
                        title="移除订阅"
                        disabled={busy !== null}
                        onClick={() => void removeFeed(feed)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                    {feed.error && (
                      <p className="kn-reader-feed-error" role="status" title={feed.error}>
                        {feed.error}
                      </p>
                    )}
                  </div>
                );
              })}
              {state && feeds.length === 0 && (
                <p className="kn-reader-side-hint">还没有订阅。粘贴一个 RSS / Atom 链接试试。</p>
              )}
            </div>

            <div className="kn-reader-opml-row">
              <button
                type="button"
                className="kn-btn kn-reader-opml-import"
                aria-label="导入 OPML"
                disabled={busy !== null}
                onClick={() => void importOpml()}
              >
                {busy === "import" ? "导入中…" : "导入 OPML…"}
              </button>
              <button
                type="button"
                className="kn-btn kn-reader-opml-export"
                aria-label="导出 OPML"
                disabled={busy !== null || exportableFeedCount(feeds) === 0}
                onClick={() => void exportOpml()}
              >
                {busy === "export" ? "导出中…" : "导出 OPML"}
              </button>
            </div>

            <div className="kn-reader-local">
              <button
                type="button"
                className="kn-btn kn-reader-local-add"
                aria-label="添加本地库"
                disabled={busy !== null}
                onClick={() => void addLocalVault()}
              >
                {busy === "local" ? "读取中…" : "添加本地库…"}
              </button>
              <p className="kn-reader-side-hint kn-reader-local-hint">{LOCAL_VAULT_HINT}</p>
              {localVaultError && (
                <p
                  className="kn-dialog-error kn-reader-form-error kn-reader-local-error"
                  role="alert"
                >
                  {localVaultError}
                </p>
              )}
            </div>

            <form className="kn-reader-clip" onSubmit={clipArticle}>
              <span className="kn-reader-section-title">网页剪藏</span>
              <div className="kn-reader-input-row">
                <input
                  className="kn-dialog-input"
                  type="text"
                  aria-label="文章链接"
                  placeholder="文章 URL"
                  spellCheck={false}
                  value={clipUrl}
                  disabled={busy !== null}
                  onChange={(event) => {
                    setClipUrl(event.target.value);
                    setClipError(null);
                  }}
                />
                <button type="submit" className="kn-btn kn-reader-clip-btn" disabled={busy !== null}>
                  {busy === "clip" ? "抓取中…" : "剪藏"}
                </button>
              </div>
              <div className="kn-reader-input-row kn-reader-tags-row">
                <input
                  className="kn-dialog-input kn-reader-tags"
                  type="text"
                  aria-label="剪藏标签"
                  placeholder="标签，逗号分隔（可选）"
                  spellCheck={false}
                  value={clipTags}
                  disabled={busy !== null}
                  onChange={(event) => setClipTags(event.target.value)}
                />
              </div>
              {tagSuggestions.length > 0 && (
                <div className="kn-reader-tag-suggest" role="group" aria-label="推荐标签">
                  <span className="kn-reader-tag-suggest-label">推荐标签</span>
                  {tagSuggestions.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="kn-reader-tag-chip"
                      aria-label={`添加标签 ${tag}`}
                      disabled={busy !== null}
                      onClick={() => addClipTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              )}
              {clipError && (
                <p className="kn-dialog-error kn-reader-form-error" role="alert">
                  {clipError}
                </p>
              )}
              <p className="kn-reader-side-hint">把文章正文抽成 Markdown，一键存进「剪藏/」目录。</p>
            </form>

            {/* 播客转写稿（PLAN §133）：本地 SRT / VTT / JSON 导入为时间戳笔记；ASR 引擎不搬进 KN。 */}
            <div className="kn-reader-transcript-block">
              <span className="kn-reader-section-title">转写稿</span>
              <button
                type="button"
                className="kn-btn kn-reader-transcript-import"
                aria-label="导入转写稿"
                disabled={busy !== null}
                onClick={() => void importTranscript()}
              >
                {busy === "transcript" ? "转写中…" : "导入转写稿…"}
              </button>
              {selectedItem && transcriptDeclared && (
                <button
                  type="button"
                  className="kn-btn kn-reader-transcript-fetch"
                  aria-label="抓取转写稿"
                  disabled={busy !== null}
                  onClick={() => void fetchTranscript()}
                >
                  <Icon name="link" size={13} />
                  抓取转写稿（{transcriptTypeLabel(selectedItem.transcriptType)}）
                </button>
              )}
              {transcriptError && (
                <p className="kn-dialog-error kn-reader-form-error kn-reader-transcript-error" role="alert">
                  {transcriptError}
                </p>
              )}
              <p className="kn-reader-side-hint">
                导入 SRT / VTT / 播客转写 JSON，存成带时间戳的「剪藏/」笔记；不内置 ASR 引擎，语音转文字请用外部工具生成字幕后导入。
              </p>
            </div>
          </aside>

          <section className="kn-reader-items" aria-label="条目列表">
            <div className="kn-reader-toolbar">
              <input
                className="kn-dialog-input kn-reader-search"
                type="search"
                aria-label="筛选条目"
                placeholder="筛选标题或摘要…"
                spellCheck={false}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {(
                [
                  { value: "all", label: "全部", aria: "全部条目" },
                  { value: "unread", label: "未读", aria: "只看未读" },
                  { value: "read", label: "已读", aria: "只看已读" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`kn-reader-chip${readFilter === option.value ? " is-on" : ""}`}
                  aria-pressed={readFilter === option.value}
                  aria-label={option.aria}
                  onClick={() => setReadFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
              <button
                type="button"
                className="kn-btn kn-reader-refresh"
                aria-label="刷新订阅"
                disabled={busy !== null || feeds.length === 0}
                onClick={() => void refreshFeeds()}
              >
                <Icon name="refresh" size={13} />
                {busy === "refresh" ? "刷新中…" : "刷新"}
              </button>
            </div>
            {loadError && (
              <p className="kn-dialog-error kn-reader-list-error" role="alert">
                {loadError}
              </p>
            )}
            {state && feeds.length === 0 && (
              <div className="kn-reader-empty">
                <Icon name="inbox" size={22} />
                <p>还没有订阅。在左边粘贴 RSS / Atom 链接，或者直接贴一篇文章链接剪藏。</p>
              </div>
            )}
            {state && feeds.length > 0 && visible.length === 0 && (
              <div className="kn-reader-empty">
                <Icon name="inbox" size={22} />
                <p>
                  {query.trim() || readFilter !== "all"
                    ? "没有符合条件的条目。"
                    : "这个订阅里暂时没有条目。"}
                </p>
              </div>
            )}
            {visible.length > 0 && (
              <div className="kn-reader-list" role="list">
                {visible.map((item) => {
                  const feed = feeds.find((entry) => entry.id === item.feedId);
                  const date = formatReaderDate(item.publishedMs, item.published);
                  const active = item.id === selectedItemId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`kn-reader-item${active ? " is-active" : ""}${item.read ? " is-read" : ""}`}
                      role="listitem"
                      data-item-id={item.id}
                      aria-label={`${item.title}${item.read ? "" : "（未读）"}`}
                      aria-current={active ? "true" : undefined}
                      onClick={() => void openItem(item)}
                    >
                      <span className="kn-reader-item-top">
                        {!item.read && <span className="kn-reader-unread-dot" aria-hidden />}
                        <span className="kn-reader-item-title">{item.title}</span>
                      </span>
                      <span className="kn-reader-item-meta">
                        {feed ? feedDisplayTitle(feed) : "订阅"}
                        {date ? ` · ${date}` : ""}
                        {hasAudioEnclosure(item) ? ` · 播客${item.audioDuration ? ` ${audioEnclosureSummary(item).split(" · ").pop() ?? ""}` : ""}` : ""}
                      </span>
                      <span className="kn-reader-item-summary">{itemPreview(item)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="kn-reader-preview" aria-label="正文预览">
            {loadingArticle ? (
              <div className="kn-reader-preview-empty" role="status">
                {progressText}
              </div>
            ) : article ? (
              <>
                <div className="kn-reader-preview-head">
                  <h3 className="kn-reader-article-title">{article.title}</h3>
                  <div className="kn-reader-article-meta">
                    {[article.siteName, article.byline, article.publishedTime]
                      .filter((part): part is string => Boolean(part && part.trim()))
                      .join(" · ")}
                  </div>
                  <div className="kn-reader-preview-actions">
                    <button
                      type="button"
                      className="kn-btn is-primary"
                      aria-label="存为笔记"
                      disabled={busy !== null || !article.markdown.trim()}
                      onClick={() => void saveArticle()}
                    >
                      <Icon name="book" size={14} />
                      {busy === "save" ? "保存中…" : "存为笔记"}
                    </button>
                    {selectedItem && (
                      <button
                        type="button"
                        className="kn-btn"
                        aria-label={selectedItem.read ? "标为未读" : "标为已读"}
                        disabled={busy !== null}
                        onClick={() => void toggleRead()}
                      >
                        {selectedItem.read ? "标为未读" : "标为已读"}
                      </button>
                    )}
                    {article.url && !article.url.startsWith("obsidian://") && (
                      <button
                        type="button"
                        className="kn-btn kn-reader-open-origin"
                        aria-label="打开原文"
                        disabled={article.url === "about:blank"}
                        onClick={() => openExternal(article.url)}
                      >
                        <Icon name="link" size={14} />
                        打开原文
                      </button>
                    )}
                    {foreignArticle && (
                      <div className="kn-reader-bilingual" role="group" aria-label="双语对照">
                        <button
                          type="button"
                          className={`kn-reader-bilingual-btn${bilingualMode === "orig" ? " is-active" : ""}`}
                          aria-label="原文"
                          aria-pressed={bilingualMode === "orig"}
                          onClick={() => selectBilingualMode("orig")}
                        >
                          原文
                        </button>
                        <button
                          type="button"
                          className={`kn-reader-bilingual-btn${bilingualMode === "bilingual" ? " is-active" : ""}`}
                          aria-label="双语"
                          aria-pressed={bilingualMode === "bilingual"}
                          onClick={() => selectBilingualMode("bilingual")}
                        >
                          双语
                        </button>
                        <button
                          type="button"
                          className={`kn-reader-bilingual-btn${bilingualMode === "zh" ? " is-active" : ""}`}
                          aria-label="仅译文"
                          aria-pressed={bilingualMode === "zh"}
                          onClick={() => selectBilingualMode("zh")}
                        >
                          仅译文
                        </button>
                        {bilingualMode !== "orig" && !bilingualBusy && (
                          <button
                            type="button"
                            className="kn-btn kn-reader-bilingual-retry"
                            aria-label="重新翻译"
                            onClick={() => void runBilingual(bilingualMode, true)}
                          >
                            重新翻译
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {foreignArticle && bilingualBusy && (
                    <div className="kn-reader-bilingual-status" role="status">
                      {bilingualProgressLabel(bilingualProgress?.done ?? 0, bilingualProgress?.total ?? 0)}
                    </div>
                  )}
                  {foreignArticle && bilingualError && (
                    <div className="kn-reader-bilingual-error" role="alert">
                      <span>{bilingualError}</span>
                      <button
                        type="button"
                        className="kn-btn"
                        aria-label="重试翻译"
                        onClick={() => void runBilingual(bilingualMode === "orig" ? "bilingual" : bilingualMode)}
                      >
                        重试
                      </button>
                    </div>
                  )}
                  {activeFeed && (
                    <div className="kn-reader-article-feed">来自订阅：{feedDisplayTitle(activeFeed)}</div>
                  )}
                  {itemAudio && (
                    <div className="kn-reader-audio-box">
                      <span className="kn-reader-audio-label">
                        <Icon name="book" size={13} />
                        播客音频
                        {audioSummary ? <span className="kn-reader-audio-meta">{audioSummary}</span> : null}
                      </span>
                      <audio
                        className="kn-reader-audio"
                        data-testid="kn-reader-audio"
                        controls
                        preload="metadata"
                        src={itemAudio}
                      />
                    </div>
                  )}
                  {imageSummary && (
                    <div className="kn-reader-image-summary" role="status">
                      {imageSummary}
                    </div>
                  )}
                </div>
                <div className="kn-reader-preview-body" ref={previewBodyRef}>
                  {articleError && (
                    <p className="kn-dialog-error kn-reader-preview-error" role="alert">
                      {articleError}
                    </p>
                  )}
                  {article.markdown.trim() ? (
                    <ReadonlyDoc
                      key={`${article.url}\n${article.title}\n${bilingualMode}\n${translatedCount}\n${displayMarkdown.length}`}
                      markdown={displayMarkdown}
                      docPath={clipAssetDocPath(vault, article.title)}
                      masked={false}
                      revealAll
                    />
                  ) : (
                    <p className="kn-reader-preview-plain">{article.excerpt || "这篇内容只有摘要。"}</p>
                  )}
                </div>
                <CompanionBar
                  key={`${article.url}\n${article.title}`}
                  title={article.title}
                  url={article.url}
                  siteName={article.siteName}
                  markdown={displayMarkdown}
                  sourceKey={`${article.url}\n${article.title}\n${selectedItem?.id ?? ""}`}
                  previewBodyRef={previewBodyRef}
                  onOpenNote={(path) => {
                    closeReaderDialog();
                    openFile(path);
                  }}
                />
              </>
            ) : (
              <div className="kn-reader-preview-empty">
                {articleError ? (
                  <>
                    <p className="kn-dialog-error kn-reader-preview-error" role="alert">
                      {articleError}
                    </p>
                    {selectedItem?.link && (
                      <button
                        type="button"
                        className="kn-btn kn-reader-open-origin"
                        aria-label="打开原文"
                        onClick={() => openExternal(selectedItem.link)}
                      >
                        <Icon name="link" size={14} />
                        打开原文
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <Icon name="book" size={24} />
                    <p>从中间选一条订阅条目，或者在左边粘贴文章链接开始剪藏。</p>
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
      {selectionPop &&
        createPortal(
          <div
            className="kn-selection-pop"
            ref={selectionPanelRef}
            role="dialog"
            aria-label={selectionTitle(selectionPop.raw)}
          >
            <div className="kn-selection-pop-head">
              <span className="kn-selection-pop-title">{selectionTitle(selectionPop.raw)}</span>
              <span className="kn-selection-pop-target" aria-label="目标语言">
                {selectionPop.target === "zh-CN" ? "译成中文" : "译成英文"}
              </span>
              <button
                type="button"
                className="kn-icon-btn kn-selection-pop-close"
                aria-label="关闭划词浮层"
                title="关闭"
                onClick={closeSelectionPop}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
            <div className="kn-selection-pop-quote">{selectionPop.raw}</div>
            {selectionPop.dict && (
              <div className="kn-selection-dict" aria-label="本地词典">
                <div className="kn-selection-dict-head">
                  <span className="kn-selection-dict-term">{selectionPop.dict.term}</span>
                  {selectionPop.dict.phonetic && (
                    <span className="kn-selection-dict-ipa">/{selectionPop.dict.phonetic}/</span>
                  )}
                  {selectionPop.dict.from && (
                    <span className="kn-selection-dict-from">来自《{selectionPop.dict.from}》</span>
                  )}
                </div>
                {selectionPop.dict.meaning && (
                  <ul className="kn-selection-dict-senses">
                    {splitDictSenses(selectionPop.dict.meaning).map((sense, index) => (
                      <li key={index}>{sense}</li>
                    ))}
                  </ul>
                )}
                {dictHasMultipleSenses(selectionPop.dict.meaning) && (
                  <div className="kn-selection-dict-note">本地词典有多条义项，以上为离线词本的前几条。</div>
                )}
              </div>
            )}
            <div className="kn-selection-ai" aria-label="AI 翻译">
              {selectionPop.busy ? (
                <div className="kn-selection-status" role="status">
                  {selectionStatusLabel(true, false)}
                </div>
              ) : selectionPop.error ? (
                <div className="kn-selection-error" role="alert">
                  <span>{selectionPop.error}</span>
                  <button
                    type="button"
                    className="kn-btn"
                    aria-label="重试划词翻译"
                    onClick={retrySelection}
                  >
                    重试
                  </button>
                </div>
              ) : selectionPop.translation ? (
                <div className="kn-selection-translation" aria-label="译文">
                  {selectionPop.translation}
                </div>
              ) : (
                <div className="kn-selection-status" role="status">
                  {selectionStatusLabel(false, false)}
                </div>
              )}
            </div>
            <div className="kn-selection-pop-actions">
              {selectionPop.translation && (
                <button
                  type="button"
                  className="kn-btn"
                  aria-label={selectionPop.copied ? "已复制译文" : "复制译文"}
                  onClick={copySelectionTranslation}
                >
                  {selectionPop.copied ? "已复制" : "复制译文"}
                </button>
              )}
              {canQuickSaveToVocab(selectionPop.raw, Boolean(selectionPop.translation), selectionPop.target) && (
                <button
                  type="button"
                  className="kn-btn is-primary"
                  aria-label={selectionPop.added ? "已加入生词本" : "加入生词本"}
                  disabled={selectionPop.adding || selectionPop.added}
                  onClick={() => void addSelectionToVocab()}
                >
                  {selectionPop.adding ? "加入中…" : selectionPop.added ? "已加入生词本" : "加入生词本"}
                </button>
              )}
            </div>
            {selectionPop.message && (
              <div
                className={`kn-selection-message${selectionPop.messageKind === "error" ? " is-error" : ""}`}
                role={selectionPop.messageKind === "error" ? "alert" : "status"}
              >
                {selectionPop.message}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

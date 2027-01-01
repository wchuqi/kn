import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { pickOpenPath, pickSavePath, setOpenFile, setSaveFile } from "../lib/saveDialog";
import { Icon } from "./icons";
import {
  exampleSourceLabel,
  splitHit,
  vocabAnkiExport,
  vocabAnkiImport,
  vocabAnkiPull,
  vocabAnkiSync,
  vocabAnkiSyncProgress,
  vocabAnkiTsvExport,
  vocabExamples,
  vocabImage,
  vocabImageConfig,
  vocabImageKeyGet,
  vocabImageKeySet,
  vocabImport,
  vocabPresetImages,
  vocabPresetStats,
  vocabRate,
  vocabSelectBook,
  vocabSetSettings,
  vocabSpeak,
  vocabSpeakStop,
  vocabState,
  type AnkiExportResult,
  type AnkiFileImportResult,
  type TsvExportResult,
  type ImageConfig,
  type PresetImage,
  type PresetStats,
  type SpeechInfo,
  type VocabCard,
  type VocabExample,
  type VocabImage,
  type VocabSnapshot,
} from "../lib/vocab";
import "../App.css";
import "../styles/vocab.css";

/** 无边框小窗的 8 向缩放手柄：拖动交给 Tauri 走系统级 resize（窗口已 resizable）。 */
const RESIZE_DIRS = [
  "North",
  "East",
  "South",
  "West",
  "NorthEast",
  "SouthEast",
  "SouthWest",
  "NorthWest",
] as const;

/** 展开时的小窗尺寸（与 Rust vocab_open_window 一致）。 */
const WIDE = { width: 380, height: 560 };
/** 一键隐藏后的 44×44 图标（冰川阅读器式的「小圆点」伪装）。 */
const DOT = { width: 44, height: 44 };

/** 当前卡的配图状态（PLAN §120）：跟着 currentKey 走，旧请求回来时按 key 丢弃。 */
type ImageState =
  | { key: string; status: "idle" }
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; path: string; cached: boolean }
  | { key: string; status: "error"; message: string }
  | { key: string; status: "unconfigured" };

const GRADE_LABEL: Record<number, { name: string; hint: string; key: string }> = {
  1: { name: "重来", hint: "1 分钟", key: "1" },
  2: { name: "困难", hint: "6 分钟", key: "2" },
  3: { name: "良好", hint: "10 分钟", key: "3" },
  4: { name: "简单", hint: "直接复习", key: "4" },
};

function isDue(card: VocabCard, now: number): boolean {
  return card.state !== 0 && card.due <= now;
}

/** 在预置配图里找与这条例句对应的那张图：先按英文原句精确匹配；
 *  没有时若这条例句带义项标签，就找同一义项的预置图；还找不到返回 -1（按例句下标退回到第 N 张）。 */
function presetForExample(list: PresetImage[], en: string | null | undefined, sense?: string | null): number {
  if (en) {
    const exact = list.findIndex((p) => p.exampleEn === en);
    if (exact >= 0) return exact;
  }
  if (sense) {
    const same = list.findIndex((p) => p.exampleSense === sense);
    if (same >= 0) return same;
  }
  return -1;
}

/**
 * 摸鱼背单词的独立小窗（label "vocab"，始终置顶、无边框、不进任务栏）。
 *
 * 摸鱼隐藏机制：右上角的「—」按钮（或 Esc）立刻把窗口缩成 44×44 的小图标，
 * 看起来只是一枚普通的小圆点；点它恢复单词卡。标题栏的「更多 → 摸鱼背单词」
 * 随时重新打开它，进度不丢。
 * 全屏（PLAN §137）：右上角「全屏」切到系统无边框全屏铺满当前桌面，配图随剩余空间放大；
 * 再点「退出全屏」或按 Esc 还原进入前的窗口尺寸。
 */
export default function VocabWindow() {
  const [snap, setSnap] = useState<VocabSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showManager, setShowManager] = useState(false);
  const [busy, setBusy] = useState(false);
  // 真人例句（PLAN §118）：跟着当前卡走；只读 Rust 内存里的内嵌例句库，不联网。
  const [examples, setExamples] = useState<{ key: string; list: VocabExample[] | null }>({
    key: "",
    list: null,
  });
  const [exampleIndex, setExampleIndex] = useState(0);
  // 浏览词本里的其他词（上一词 / 下一词）：按词本顺序看，不改变评分与学习队列。
  const [browsing, setBrowsing] = useState<{ key: string; index: number }>({ key: "", index: -1 });
  // 收起成小图标后拖动超过阈值才算「移动」，不触发展开。
  const dotDragRef = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const dotMovedRef = useRef(false);
  // 用户手动缩放过的小窗尺寸：再展开时恢复它（没缩放过就回到默认 380×560）。
  const expandedSizeRef = useRef(WIDE);
  // 离线预置配图库（PLAN §124）：一个词对应 N 张图，按例句顺序排列；无 Key 也能直接显示。
  const [preset, setPreset] = useState<{ key: string; list: PresetImage[] | null }>({
    key: "",
    list: null,
  });
  // 手动「换一张 / 点缩略图」选的图；-1 表示跟随当前例句（例句有对应预置图就显示那张）。
  const [presetIndex, setPresetIndex] = useState(-1);
  // 单词配图（PLAN §120）：配置、当前卡配图状态、放大预览与已预取的卡。
  const [imageConfig, setImageConfig] = useState<ImageConfig | null>(null);
  const [image, setImage] = useState<ImageState>({ key: "", status: "idle" });
  const [zoom, setZoom] = useState(false);
  const prefetchedRef = useRef<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  // 系统全屏切换是异步 IPC：切完一帧前不接第二次点击，避免连点把「进入 / 退出」抵消掉。
  const fullscreenBusyRef = useRef(false);
  // 窗口 API（收起 / 展开 / 拖动 / 缩放）调用失败时的轻提示，不打断背词。
  const [windowNotice, setWindowNotice] = useState<string | null>(null);

  const run = async (fn: () => Promise<VocabSnapshot>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setSnap(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(() => vocabState());
    // 只在打开时拉一次状态；后续评分/换词本都由命令返回新快照。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshImageConfig = () => {
    void vocabImageConfig()
      .then((config) => setImageConfig(config))
      .catch(() => setImageConfig(null));
  };

  useEffect(() => {
    refreshImageConfig();
    // 只在打开时读一次生图配置；保存设置 / 密钥后由管理面板回调刷新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.classList.add("kn-vocab-window");
    const previousTitle = document.title;
    document.title = "KN · 生词";
    return () => {
      document.documentElement.classList.remove("kn-vocab-window");
      document.title = previousTitle;
    };
  }, []);

  // 验收钩子：小窗是独立 webview，不共享主窗的 window.__kn；只在这里替换保存对话框与直调导出。
  useEffect(() => {
    const host = window as unknown as {
      __knVocab?: {
        setSaveFile: (path: string | null) => void;
        setOpenFile: (path: string | null) => void;
        exportApkg: (path: string, deck?: string | null) => Promise<AnkiExportResult>;
        pullAnki: (url?: string | null, deck?: string | null) => Promise<import("../lib/vocab").AnkiPullResult>;
        syncProgress: (url?: string | null, deck?: string | null) => Promise<import("../lib/vocab").AnkiProgressResult>;
        importAnki: (path: string, name?: string | null) => Promise<AnkiFileImportResult>;
        tsvExport: (path: string) => Promise<TsvExportResult>;
      };
    };
    host.__knVocab = {
      setSaveFile: (path) => {
        setSaveFile(path == null ? null : () => Promise.resolve(path));
      },
      setOpenFile: (path) => {
        setOpenFile(path == null ? null : () => Promise.resolve(path));
      },
      exportApkg: (path, deck) => vocabAnkiExport(path, deck ?? null),
      pullAnki: (url, deck) => vocabAnkiPull(url, deck ?? null),
      syncProgress: (url, deck) => vocabAnkiSyncProgress(url, deck ?? null),
      importAnki: (path, name) => vocabAnkiImport(path, name ?? null),
      tsvExport: (path) => vocabAnkiTsvExport(path),
    };
    return () => {
      setSaveFile(null);
      setOpenFile(null);
      delete host.__knVocab;
    };
  }, []);

  const cards = snap?.cards ?? [];

  // 学习队列：到期的 Learning/Relearning/Review 优先（按 due 早的在前），
  // 然后是当日额度内还没学的新词。词本里的其他新词不强行塞进队列。
  const queue = useMemo(() => {
    if (!snap) return [] as VocabCard[];
    const due: VocabCard[] = cards
      .filter((c) => isDue(c, snap.now))
      .sort((a, b) => a.due - b.due || a.added - b.added);
    const remainingNew = Math.max(0, snap.settings.dailyNew - snap.newToday);
    const fresh = cards.filter((c) => c.state === 0).slice(0, remainingNew);
    return [...due, ...fresh];
  }, [cards, snap]);

  const current = queue[0] ?? null;
  // 当前显示的词：默认队首；点「上一个 / 下一个」后在词本卡片列表里浏览。
  const browseKey = snap ? `${snap.activeBook}:${cards.length}` : "";
  const headIndex = current
    ? cards.findIndex((c) => c.book === current.book && c.word === current.word)
    : -1;
  const browseValid = browsing.key === browseKey && browsing.index >= 0 && browsing.index < cards.length;
  const browseIndex = browseValid ? browsing.index : Math.max(0, headIndex);
  const shown = browseValid ? cards[browsing.index] : current;
  const book = [...(snap?.books ?? []), ...(snap?.custom ?? [])].find(
    (b) => b.id === snap?.activeBook,
  );

  // 切到下一张卡（或浏览到另一个词）时只换当前键；释义常显，不需要再翻回背面。
  const currentKey = shown ? `${shown.book}:${shown.word}` : "";

  // 单词发音（PLAN §136）：Windows 离线 SAPI，美式优先。切词 / 收起 / 关闭时打断上一词。
  const [speechState, setSpeechState] = useState<
    { key: string; status: "idle" } | { key: string; status: "speaking"; info: SpeechInfo } | { key: string; status: "error"; message: string }
  >({ key: "", status: "idle" });
  const speechRef = useRef<{ key: string; info: SpeechInfo } | null>(null);
  const speechSeqRef = useRef(0);
  const speakCurrent = () => {
    if (!shown) return;
    const word = shown.word;
    const key = currentKey;
    const accent = snap?.settings.speechAccent || "us";
    const seq = ++speechSeqRef.current;
    setSpeechState({ key, status: "speaking", info: speechRef.current?.info ?? { voice: "", lang: "", accent } });
    void vocabSpeak(word, accent)
      .then((info) => {
        if (speechSeqRef.current !== seq) return;
        speechRef.current = { key, info };
        setSpeechState({ key, status: "speaking", info });
      })
      .catch((e) => {
        if (speechSeqRef.current !== seq) return;
        setSpeechState({ key, status: "error", message: String(e) });
      });
  };
  // 切词 / 收起时打断当前朗读；别让上一个词的尾音盖到新词上。
  useEffect(() => {
    speechSeqRef.current += 1;
    setSpeechState({ key: currentKey, status: "idle" });
    void vocabSpeakStop().catch(() => undefined);
  }, [currentKey]);
  useEffect(() => {
    if (collapsed) void vocabSpeakStop().catch(() => undefined);
  }, [collapsed]);
  useEffect(
    () => () => {
      void vocabSpeakStop().catch(() => undefined);
    },
    [],
  );

  // 切卡时把例句也收回第一条，并向后端要这个词的例句与预置配图（都只读本机内嵌数据）。
  const currentWordText = shown?.word ?? "";
  const currentMeaning = shown?.meaning ?? "";
  useEffect(() => {
    if (!currentWordText) return;
    let cancelled = false;
    const key = currentKey;
    setExamples({ key, list: null });
    setPreset({ key, list: null });
    setExampleIndex(0);
    setPresetIndex(-1);
    void vocabExamples(currentWordText)
      .then((list) => {
        if (!cancelled) setExamples({ key, list });
      })
      .catch(() => {
        if (!cancelled) setExamples({ key, list: [] });
      });
    void vocabPresetImages(currentWordText)
      .then((list) => {
        if (!cancelled) setPreset({ key, list });
      })
      .catch(() => {
        if (!cancelled) setPreset({ key, list: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [currentKey, currentWordText]);

  // 单词配图（PLAN §120）：切卡、生图配置变化或例句就绪时取图；自动配图关闭时只留「生成配图」按钮。
  const imageTokenRef = useRef(0);
  const loadImage = async (
    key: string,
    word: string,
    meaning: string,
    example: string | null,
    scene: string | null,
    sense: string | null,
    force: boolean,
  ) => {
    if (!imageConfig?.hasKey) {
      setImage({ key, status: "unconfigured" });
      return;
    }
    const token = ++imageTokenRef.current;
    setImage({ key, status: "loading" });
    try {
      const result: VocabImage = await vocabImage(word, meaning, example, scene, sense, force);
      if (imageTokenRef.current !== token) return;
      setImage((prev) =>
        prev.key === key ? { key, status: "ready", path: result.path, cached: result.cached } : prev,
      );
    } catch (e) {
      if (imageTokenRef.current !== token) return;
      setImage((prev) => (prev.key === key ? { key, status: "error", message: String(e) } : prev));
    }
  };

  // 例句是否已经为当前卡读完：自动配图要等例句就绪，才能把主例句与场景一起交给生图提示词。
  const examplesReady = examples.key === currentKey && examples.list !== null;
  const presetReady = preset.key === currentKey && preset.list !== null;
  const presetList = presetReady ? preset.list ?? [] : [];
  const hasPreset = presetList.length > 0;
  const firstExample = examplesReady && examples.list && examples.list.length > 0 ? examples.list[0] : null;

  useEffect(() => {
    imageTokenRef.current += 1;
    setZoom(false);
    if (!currentWordText) {
      setImage({ key: currentKey, status: "idle" });
      return;
    }
    if (!presetReady) {
      // 预置配图还没读完：先显示加载态，读完再决定用预置图还是走生图接口。
      setImage({ key: currentKey, status: "loading" });
      return;
    }
    if (hasPreset) {
      // 预置配图库命中：直接离线显示，不访问任何接口，也不需要配置 Key。
      setImage({ key: currentKey, status: "idle" });
      return;
    }
    if (!imageConfig || !imageConfig.auto) {
      setImage({ key: currentKey, status: "idle" });
      return;
    }
    if (!imageConfig.hasKey) {
      setImage({ key: currentKey, status: "unconfigured" });
      return;
    }
    if (!examplesReady) {
      // 例句还在读：先显示加载态，等例句到了再带着例句/场景取图。
      setImage({ key: currentKey, status: "loading" });
      return;
    }
    void loadImage(
      currentKey,
      currentWordText,
      currentMeaning,
      firstExample?.en ?? null,
      firstExample?.scene ?? null,
      firstExample?.sense ?? null,
      false,
    );
    // 只在切卡、生图配置变化或例句就绪时重新取图；换一句/评分不重复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, imageConfig, examplesReady, presetReady]);

  // 当前卡配图就绪后，顺手预取队列里的后 2 个词（先取它们的首条例句，再带着例句/场景生图）。
  useEffect(() => {
    if (!presetReady || image.key !== currentKey) return;
    if (image.status !== "ready" && image.status !== "idle") return;
    if (!imageConfig?.auto || !imageConfig.hasKey) return;
    if (hasPreset) return;
    for (const card of queue.slice(1, 3)) {
      const key = `${card.book}:${card.word}`;
      if (prefetchedRef.current.has(key)) continue;
      prefetchedRef.current.add(key);
      void vocabExamples(card.word)
        .then((list) => {
          const first = list[0];
          return vocabImage(card.word, card.meaning, first?.en ?? null, first?.scene ?? null, first?.sense ?? null, false);
        })
        .catch(() => undefined);
    }
  }, [image, imageConfig, queue, currentKey, presetReady, hasPreset]);

  const applySize = async (size: { width: number; height: number }) => {
    try {
      await getCurrentWindow().setSize(new LogicalSize(size.width, size.height));
      setWindowNotice(null);
    } catch {
      /* 非 Tauri 预览环境（vite dev 浏览器）里没有窗口 API，只给轻提示 */
      setWindowNotice("窗口接口调用失败");
    }
  };

  const collapse = () => {
    if (fullscreen) {
      // 全屏里点「—」：先退出系统全屏再缩成 44×44 小图标；不把桌面尺寸记成原小窗尺寸。
      setCollapsed(true);
      setShowManager(false);
      setZoom(false);
      setWindowNotice(null);
      fullscreenBusyRef.current = true;
      void getCurrentWindow()
        .setFullscreen(false)
        .then(() => {
          setFullscreen(false);
          return applySize(DOT);
        })
        .catch(() => setWindowNotice("窗口接口调用失败"))
        .finally(() => {
          fullscreenBusyRef.current = false;
        });
      return;
    }
    if (window.innerWidth >= 200 && window.innerHeight >= 300) {
      expandedSizeRef.current = { width: window.innerWidth, height: window.innerHeight };
    }
    setCollapsed(true);
    setShowManager(false);
    void applySize(DOT);
  };

  const expand = () => {
    setCollapsed(false);
    setWindowNotice(null);
    void applySize(expandedSizeRef.current);
  };

  /** 退出系统全屏：tao 会还原进入全屏前保存的窗口位置与尺寸，不覆盖用户手动调好的小窗尺寸。 */
  const exitFullscreen = async () => {
    if (fullscreenBusyRef.current) return;
    fullscreenBusyRef.current = true;
    try {
      setWindowNotice(null);
      await getCurrentWindow().setFullscreen(false);
      setFullscreen(false);
    } catch {
      setWindowNotice("窗口接口调用失败");
    } finally {
      fullscreenBusyRef.current = false;
    }
  };

  const toggleFullscreen = async () => {
    if (fullscreen) {
      await exitFullscreen();
      return;
    }
    if (fullscreenBusyRef.current) return;
    fullscreenBusyRef.current = true;
    try {
      setWindowNotice(null);
      // 进全屏前记下用户手动调好的小窗尺寸：全屏里点「—」收起后再点小图标，恢复的是这个尺寸。
      if (window.innerWidth >= 200 && window.innerHeight >= 300) {
        expandedSizeRef.current = { width: window.innerWidth, height: window.innerHeight };
      }
      await getCurrentWindow().setFullscreen(true);
      setFullscreen(true);
    } catch {
      setWindowNotice("窗口接口调用失败");
    } finally {
      fullscreenBusyRef.current = false;
    }
  };

  const rate = (grade: number) => {
    if (!shown || !snap || busy) return;
    // 评分作用在当前显示的词上；评完回到学习队列队首。
    setBrowsing({ key: "", index: -1 });
    void run(() => vocabRate(shown.book, shown.word, grade)).catch(() => undefined);
  };

  // 上一个 / 下一个：按当前词本的卡片顺序浏览，不改学习进度与队列。
  const stepWord = (delta: number) => {
    if (!snap || cards.length === 0) return;
    const base = browseValid ? browseIndex : Math.max(0, headIndex);
    const next = (base + delta + cards.length) % cards.length;
    if (next === headIndex) {
      setBrowsing({ key: "", index: -1 });
    } else {
      setBrowsing({ key: browseKey, index: next });
    }
    setWindowNotice(null);
    setZoom(false);
  };

  useEffect(() => {
    if (collapsed) return;
    const onKey = (event: KeyboardEvent) => {
      if (zoom) {
        if (event.key === "Escape") {
          event.preventDefault();
          setZoom(false);
        }
        return;
      }
      // 全屏时 Esc 先退出全屏（还原小窗），不收起成小图标；管理面板开着也一样。
      if (fullscreen && event.key === "Escape") {
        event.preventDefault();
        void exitFullscreen();
        return;
      }
      if (showManager) return;
      if (event.key === "Escape") {
        collapse();
        return;
      }
      if (event.key === "ArrowRight" && event.target === document.body) {
        const list = examples.list ?? [];
        if (list.length > 1) {
          event.preventDefault();
          stepExample(1);
        }
        return;
      }
      if (event.key === " ") {
        // 释义常显示，空格不再承担揭示作用；只拦掉滚动 / 触发聚焦按钮。
        event.preventDefault();
        return;
      }
      const grade = Number(event.key);
      if (grade >= 1 && grade <= 4 && shown) {
        event.preventDefault();
        rate(grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (collapsed) {
    return (
      <div className="kn-vocab is-collapsed" ref={rootRef}>
        <button
          type="button"
          className="kn-vocab-dot"
          aria-label="展开单词（可拖动）"
          title="展开单词（按住拖动可移动位置）"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            dotDragRef.current = { x: event.clientX, y: event.clientY, dragging: false };
            dotMovedRef.current = false;
          }}
          onPointerMove={(event) => {
            const drag = dotDragRef.current;
            if (!drag || drag.dragging) return;
            if (Math.abs(event.clientX - drag.x) < 4 && Math.abs(event.clientY - drag.y) < 4) return;
            drag.dragging = true;
            dotMovedRef.current = true;
            setWindowNotice(null);
            try {
              void getCurrentWindow()
                .startDragging()
                .catch(() => setWindowNotice("窗口接口调用失败"));
            } catch {
              setWindowNotice("窗口接口调用失败");
            }
          }}
          onPointerUp={() => {
            dotDragRef.current = null;
          }}
          onPointerCancel={() => {
            dotDragRef.current = null;
          }}
          onClick={() => {
            if (dotMovedRef.current) {
              dotMovedRef.current = false;
              return;
            }
            expand();
          }}
        >
          <span className="kn-vocab-dot-core" aria-hidden />
        </button>
      </div>
    );
  }

  if (!snap) {
    return (
      <div className="kn-vocab kn-vocab-loading" ref={rootRef}>
        <span>{error ?? "正在读取生词本…"}</span>
      </div>
    );
  }

  const stats = snap.stats;
  const exampleList = shown ? examples.list ?? [] : [];
  const example = exampleList.length > 0 ? exampleList[exampleIndex % exampleList.length] : null;
  const img: ImageState = image.key === currentKey ? image : { key: currentKey, status: "idle" };
  // 预置配图：当前例句有对应的预置图就显示那张，否则按例句下标 / 轮换下标取一张。
  const presetDisplay = hasPreset
    ? (() => {
        const matched = presetForExample(presetList, example?.en, example?.sense);
        if (matched >= 0 && presetIndex < 0) return matched;
        const fallback = matched >= 0 ? matched : exampleIndex;
        return presetIndex >= 0 ? presetIndex % presetList.length : fallback % presetList.length;
      })()
    : -1;
  const presetImg = presetDisplay >= 0 ? presetList[presetDisplay] : null;
  const shownSense = example?.sense || presetImg?.exampleSense || "";
  const shownPath = img.status === "ready" ? img.path : presetImg?.path ?? null;
  const ideaNote = presetImg
    ? `预置配图 ${presetDisplay + 1}/${presetList.length} · ${presetImg.exampleSense || presetImg.scene || "离线预置"}`
    : null;
  // 点缩略图 / 换一张预置图时，例句与义项解释跟着图走：按图上的例句原文或义项标签反查例句下标。
  const syncExampleToPreset = (i: number) => {
    const p = presetList[i];
    if (!p) return;
    const byEn = p.exampleEn ? exampleList.findIndex((e) => e.en === p.exampleEn) : -1;
    const bySense =
      byEn < 0 && p.exampleSense
        ? exampleList.findIndex((e) => e.sense && e.sense === p.exampleSense)
        : -1;
    const target = byEn >= 0 ? byEn : bySense;
    if (target >= 0) setExampleIndex(target);
  };

  const stepExample = (delta: number) => {
    if (exampleList.length <= 1) return;
    // 换例句时把手动选的预置图收回，让图片重新跟随当前例句。
    setPresetIndex(-1);
    setExampleIndex((i) => (i + delta + exampleList.length) % exampleList.length);
  };

  const resizeStart = (direction: (typeof RESIZE_DIRS)[number]) => {
    setWindowNotice(null);
    try {
      void getCurrentWindow()
        .startResizeDragging(direction)
        .catch(() => setWindowNotice("窗口接口调用失败"));
    } catch {
      setWindowNotice("窗口接口调用失败");
    }
  };

  return (
    <div className={`kn-vocab${error ? " has-error" : ""}${fullscreen ? " is-fullscreen" : ""}`} ref={rootRef}>
      <header className="kn-vocab-head" data-tauri-drag-region>
        <span className="kn-vocab-brand" data-tauri-drag-region>
          <Icon name="book" size={13} />
          <span>生词</span>
        </span>
        <div className="kn-vocab-head-actions">
          <button
            type="button"
            className={`kn-vocab-icon${showManager ? " is-on" : ""}`}
            title={showManager ? "返回背单词" : "词本与设置"}
            aria-label={showManager ? "返回背单词" : "词本与设置"}
            aria-pressed={showManager}
            onClick={() => {
              setShowManager((v) => !v);
              refreshImageConfig();
            }}
          >
            <Icon name="library" size={14} />
          </button>
          <button
            type="button"
            className={`kn-vocab-icon${fullscreen ? " is-on" : ""}`}
            title={fullscreen ? "退出全屏（Esc）" : "全屏"}
            aria-label={fullscreen ? "退出全屏" : "全屏"}
            aria-pressed={fullscreen}
            onClick={() => {
              void toggleFullscreen();
            }}
          >
            <Icon name={fullscreen ? "restore" : "maximize"} size={14} />
          </button>
          <button
            type="button"
            className="kn-vocab-icon"
            title="隐藏成小图标（Esc）"
            aria-label="隐藏成小图标"
            onClick={collapse}
          >
            <Icon name="minus" size={14} />
          </button>
        </div>
      </header>

      {showManager ? (
        <VocabManager snap={snap} onSnap={setSnap} onError={setError} onImageConfig={refreshImageConfig} />
      ) : (
        <>
          <div className="kn-vocab-meta">
            <span className="kn-vocab-book" title={book?.source}>
              {book?.name ?? snap.activeBook}
            </span>
            <span className="kn-vocab-progress" title="今日新词 / 今日上限 · 已到期">
              {snap.newToday}/{snap.settings.dailyNew} 新 · {stats.due} 待复习 ·{" "}
              {stats.total - stats.new} 学过
            </span>
          </div>

          <div className="kn-vocab-body">
            {shown ? (
              <>
                <div className="kn-vocab-word-row">
                  <button
                    type="button"
                    className="kn-vocab-step"
                    aria-label="上一个单词"
                    title="上一个单词"
                    onClick={() => stepWord(-1)}
                  >
                    <Icon name="arrow-left" size={14} />
                  </button>
                  <h1 className="kn-vocab-word">{shown.word}</h1>
                  {shown.ipa ? <span className="kn-vocab-ipa">/{shown.ipa}/</span> : null}
                  <button
                    type="button"
                    className={`kn-vocab-step kn-vocab-speak${speechState.key === currentKey && speechState.status === "speaking" ? " is-speaking" : ""}`}
                    aria-label="朗读单词"
                    title={
                      speechState.key === currentKey && speechState.status === "error"
                        ? speechState.message
                        : `朗读单词（Windows 离线 ${snap.settings.speechAccent === "uk" ? "英式" : "美式"}发音）`
                    }
                    onClick={speakCurrent}
                  >
                    <Icon name="volume" size={15} />
                  </button>
                  <button
                    type="button"
                    className="kn-vocab-step"
                    aria-label="下一个单词"
                    title="下一个单词"
                    onClick={() => stepWord(1)}
                  >
                    <Icon name="arrow-right" size={14} />
                  </button>
                </div>
                {speechState.key === currentKey && speechState.status === "error" ? (
                  <div className="kn-vocab-speak-error" role="alert">
                    {speechState.message}
                  </div>
                ) : null}
                <div className={`kn-vocab-image${hasPreset && presetImg ? " is-preset" : ""}`} aria-label="单词配图">
                  {!presetReady ? (
                    <div className="kn-vocab-image-state is-loading">
                      <span className="kn-vocab-image-spinner" aria-hidden />
                      正在读取离线配图…
                    </div>
                  ) : hasPreset && presetImg ? (
                    <>
                      <div className="kn-vocab-image-frame">
                        <button
                          type="button"
                          className="kn-vocab-image-open"
                          aria-label="放大配图"
                          title="点击放大"
                          onClick={() => setZoom(true)}
                        >
                          <img
                            className="kn-vocab-image-img"
                            src={convertFileSrc(presetImg.path)}
                            alt={`${shown.word} 的记忆配图：${presetImg.exampleSense || presetImg.scene || "离线预置"}`}
                            draggable={false}
                            onError={(e) => {
                              // 预置缓存文件被清掉时退回重新取一次（Rust 端会从内嵌 SQLite 重新解出）。
                              const el = e.currentTarget;
                              if (el.dataset.retried) return;
                              el.dataset.retried = "1";
                              void vocabPresetImages(currentWordText)
                                .then((list) => {
                                  const again = presetForExample(list, example?.en ?? null, example?.sense ?? null);
                                  const fallback = list[Math.min(presetDisplay, list.length - 1)];
                                  const fresh = again >= 0 ? list[again] : fallback;
                                  if (fresh) el.src = convertFileSrc(fresh.path) + `?t=${Date.now()}`;
                                  setPreset({ key: currentKey, list });
                                })
                                .catch(() => undefined);
                            }}
                          />
                        </button>
                        <button
                          type="button"
                          className="kn-vocab-image-refresh"
                          aria-label="换一张配图"
                          title={
                            presetList.length > 1
                              ? `换一张配图（离线预置 ${presetList.length} 张）`
                              : "重新生成配图"
                          }
                          disabled={busy || img.status === "loading"}
                          onClick={() => {
                            if (presetList.length > 1) {
                              const next = (presetDisplay + 1) % presetList.length;
                              setPresetIndex(next);
                              syncExampleToPreset(next);
                              setZoom(false);
                              return;
                            }
                            void loadImage(
                              currentKey,
                              currentWordText,
                              currentMeaning,
                              example?.en ?? null,
                              example?.scene ?? null,
                              example?.sense ?? null,
                              true,
                            );
                          }}
                        >
                          <Icon name="refresh" size={12} />
                        </button>
                      </div>
                      {presetList.length > 1 ? (
                        <div className="kn-vocab-preset-strip" aria-label={`预置配图共 ${presetList.length} 张`}>
                          {presetList.map((p, i) => (
                            <button
                              key={p.id}
                              type="button"
                              className={`kn-vocab-preset-thumb${i === presetDisplay ? " is-active" : ""}`}
                              title={`${i + 1}/${presetList.length} · ${p.exampleSense || p.scene || "离线预置"}`}
                              aria-label={`第 ${i + 1} 张预置配图`}
                              aria-pressed={i === presetDisplay}
                              onClick={() => {
                                setPresetIndex(i);
                                syncExampleToPreset(i);
                                setZoom(false);
                              }}
                            >
                              <img src={convertFileSrc(p.path)} alt="" draggable={false} />
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {ideaNote ? (
                        <div className="kn-vocab-idea" title={presetImg.exampleEn || undefined}>
                          {ideaNote}
                          {presetList.length <= 1 ? " · 无 Key 也可点右上角重新生成" : ""}
                        </div>
                      ) : null}
                    </>
                  ) : img.status === "loading" || (img.status === "idle" && !imageConfig) ? (
                    <div className="kn-vocab-image-state is-loading">
                      <span className="kn-vocab-image-spinner" aria-hidden />
                      正在生成配图…
                    </div>
                  ) : img.status === "ready" ? (
                    <div className="kn-vocab-image-frame">
                      <button
                        type="button"
                        className="kn-vocab-image-open"
                        aria-label="放大配图"
                        title="点击放大"
                        onClick={() => setZoom(true)}
                      >
                        <img
                          className="kn-vocab-image-img"
                          src={convertFileSrc(img.path)}
                          alt={`${shown.word} 的记忆配图`}
                          draggable={false}
                        />
                      </button>
                      <button
                        type="button"
                        className="kn-vocab-image-refresh"
                        aria-label="换一张配图"
                        title="换一张配图"
                        disabled={busy}
                        onClick={() =>
                          void loadImage(
                            currentKey,
                            currentWordText,
                            currentMeaning,
                            example?.en ?? null,
                            example?.scene ?? null,
                            example?.sense ?? null,
                            true,
                          )
                        }
                      >
                        <Icon name="refresh" size={12} />
                      </button>
                    </div>
                  ) : img.status === "error" ? (
                    <div className="kn-vocab-image-state is-error">
                      <span className="kn-vocab-image-msg">{img.message}</span>
                      <button
                        type="button"
                        className="kn-vocab-image-action"
                        onClick={() =>
                          void loadImage(
                            currentKey,
                            currentWordText,
                            currentMeaning,
                            example?.en ?? null,
                            example?.scene ?? null,
                            example?.sense ?? null,
                            false,
                          )
                        }
                      >
                        重试
                      </button>
                    </div>
                  ) : img.status === "unconfigured" ? (
                    <div className="kn-vocab-image-state is-unconfigured">
                      <span className="kn-vocab-image-msg">这个词没有离线预置图，且还没配置生图密钥</span>
                      <button
                        type="button"
                        className="kn-vocab-image-action"
                        onClick={() => setShowManager(true)}
                      >
                        去设置
                      </button>
                    </div>
                  ) : (
                    <div className="kn-vocab-image-state is-idle">
                      <span className="kn-vocab-image-msg">这个词没有离线预置图</span>
                      <button
                        type="button"
                        className="kn-vocab-image-action"
                        onClick={() =>
                          void loadImage(
                            currentKey,
                            currentWordText,
                            currentMeaning,
                            example?.en ?? null,
                            example?.scene ?? null,
                            example?.sense ?? null,
                            false,
                          )
                        }
                      >
                        生成配图
                      </button>
                    </div>
                  )}
                </div>
                <div className="kn-vocab-meaning" aria-label="释义">
                  {example?.sense ? (
                    <span className="kn-vocab-meaning-sense">{shownSense}</span>
                  ) : null}
                  <span className="kn-vocab-meaning-full">
                    {shown.meaning || "（这个词本没有释义）"}
                  </span>
                </div>
                <div className="kn-vocab-examples" aria-label="真人例句">
                  {examples.list === null ? (
                    <div className="kn-vocab-examples-state is-loading">正在读取例句…</div>
                  ) : exampleList.length === 0 ? (
                    <div className="kn-vocab-examples-state is-empty">暂无真人例句</div>
                  ) : example ? (
                    <>
                      <div className="kn-vocab-ex-sample">
                        <p className="kn-vocab-ex-en" lang="en">
                          {splitHit(example.en, example.hit).map((part, i) =>
                            part.mark ? (
                              <mark className="kn-vocab-ex-hit" key={i}>
                                {part.text}
                              </mark>
                            ) : (
                              <span key={i}>{part.text}</span>
                            ),
                          )}
                        </p>
                        {example.zh ? (
                          <p className="kn-vocab-ex-zh" lang="zh">
                            {example.zh}
                          </p>
                        ) : null}
                      </div>
                      <div className="kn-vocab-ex-meta">
                        <span className="kn-vocab-ex-scene">{example.scene || "例句"}</span>
                        {example.sense ? (
                          <span className="kn-vocab-ex-sense" title="这条例句里单词的意思">
                            {example.sense}
                          </span>
                        ) : null}
                        {example.by ? <span className="kn-vocab-ex-by">— {example.by}</span> : null}
                        <span className="kn-vocab-ex-source">{exampleSourceLabel(example.source)}</span>
                        <span className="kn-vocab-ex-index">
                          {(exampleIndex % exampleList.length) + 1}/{exampleList.length}
                        </span>
                        {exampleList.length > 1 ? (
                          <button
                            type="button"
                            className="kn-vocab-ex-next"
                            title="换一句例句（→）"
                            aria-label="换一句例句"
                            onClick={() => {
                              stepExample(1);
                            }}
                          >
                            换一句
                          </button>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="kn-vocab-empty">
                <Icon name="check" size={20} />
                <strong>今天的队列背完了</strong>
                <span>
                  已学过 {stats.total - stats.new} 个 · 待复习 {stats.due} 个
                </span>
              </div>
            )}
          </div>

          {shown ? (
            <div className="kn-vocab-grades">
              {[1, 2, 3, 4].map((grade) => {
                const label = GRADE_LABEL[grade];
                return (
                  <button
                    key={grade}
                    type="button"
                    className={`kn-vocab-grade grade-${grade}`}
                    disabled={busy}
                    title={`${label.name}：下次约 ${label.hint}`}
                    onClick={() => rate(grade)}
                  >
                    <span>{label.name}</span>
                    <kbd>{label.key}</kbd>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="kn-vocab-footer">
              <button type="button" className="kn-vocab-link" onClick={() => setShowManager(true)}>
                换个词本 / 导入
              </button>
              <span className="kn-vocab-offline">纯本地离线 · 生词可手动同步到 Anki</span>
            </div>
          )}
        </>
      )}

      {error ? <div className="kn-vocab-error">{error}</div> : null}
      {windowNotice ? (
        <div className="kn-vocab-window-notice" role="status">
          {windowNotice}
        </div>
      ) : null}
      {zoom && shownPath ? (
        <div
          className="kn-vocab-lightbox"
          role="dialog"
          aria-label="配图预览"
          onClick={() => setZoom(false)}
        >
          <img
            className="kn-vocab-lightbox-img"
            src={convertFileSrc(shownPath)}
            alt={`${shown?.word ?? ""} 的记忆配图`}
            draggable={false}
          />
          <span className="kn-vocab-lightbox-hint">点击任意处或按 Esc 关闭</span>
        </div>
      ) : null}
      {!zoom && !fullscreen ? (
        <div className="kn-vocab-resize" aria-hidden="true">
          {RESIZE_DIRS.map((direction) => (
            <div
              key={direction}
              className={`kn-vocab-resize-${direction}`}
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                resizeStart(direction);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 词本选择、导入（文本 / JSON / 文件）、每日新词与保留率设置。 */
function VocabManager({
  snap,
  onSnap,
  onError,
  onImageConfig,
}: {
  snap: VocabSnapshot;
  onSnap: (snap: VocabSnapshot) => void;
  onError: (error: string | null) => void;
  onImageConfig: () => void;
}) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // 单词配图（PLAN §120）：Key 单独存本机 vocab/image.json，不回显到 state.json。
  const [imageKey, setImageKey] = useState("");
  const [imageKeyLoaded, setImageKeyLoaded] = useState(false);
  const [imageBaseUrl, setImageBaseUrl] = useState(snap.settings.imageBaseUrl);
  const [imageModel, setImageModel] = useState(snap.settings.imageModel);
  const [imageSize, setImageSize] = useState(snap.settings.imageSize);
  const [imageAuto, setImageAuto] = useState(snap.settings.imageAuto);
  // 同步生词到 Anki（PLAN §122）：地址与牌组随设置保存，测试连接 / 同步时才访问本机 AnkiConnect。
  const [ankiUrl, setAnkiUrl] = useState(snap.settings.ankiUrl);
  const [ankiDeck, setAnkiDeck] = useState(snap.settings.ankiDeck);
  // 单词发音口音（PLAN §136）：默认美式，可切英式；只影响本机 Windows 离线语音的优先选择。
  const [speechAccent, setSpeechAccent] = useState(snap.settings.speechAccent || "us");
  const [speechBusy, setSpeechBusy] = useState(false);
  const [speechMessage, setSpeechMessage] = useState<string | null>(null);
  const [ankiBusy, setAnkiBusy] = useState(false);
  const [ankiMessage, setAnkiMessage] = useState<string | null>(null);
  const [ankiExportMessage, setAnkiExportMessage] = useState<AnkiExportResult | null>(null);
  // 反向导入与 TSV（PLAN §131）：从 Anki 拉取、TSV 导出、.apkg / TSV 文件导入。
  const [tsvMessage, setTsvMessage] = useState<string | null>(null);
  const [tsvExportMessage, setTsvExportMessage] = useState<TsvExportResult | null>(null);
  // 离线预置配图库概况（PLAN §124）：多少张 / 多少词 / 库体积，取自内置 SQLite 的 meta。
  const [presetStats, setPresetStats] = useState<PresetStats | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void vocabPresetStats()
      .then((stats) => {
        if (!cancelled) setPresetStats(stats);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void vocabImageKeyGet()
      .then((key) => {
        if (cancelled) return;
        setImageKey(key);
        setImageKeyLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setImageKeyLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  // 按词本自带的分组归拢，组内保持后端传来的顺序（预置词本先核心、再考试、再专业/职场）。
  // 搜索框按名称 / 分组 / id 过滤，41 套词本在 380px 的小窗里也能很快找到。
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = [...snap.books, ...snap.custom];
    const matched = q
      ? all.filter(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            b.category.toLowerCase().includes(q) ||
            b.id.toLowerCase().includes(q),
        )
      : all;
    const out: { category: string; items: typeof all }[] = [];
    for (const b of matched) {
      let group = out.find((g) => g.category === b.category);
      if (!group) {
        group = { category: b.category, items: [] };
        out.push(group);
      }
      group.items.push(b);
    }
    return out;
  }, [snap.books, snap.custom, query]);

  const selectBook = async (id: string) => {
    setBusy(true);
    onError(null);
    try {
      onSnap(await vocabSelectBook(id));
      setMessage("已切换词本");
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const importText = async () => {
    const bookName = name.trim();
    if (!bookName) {
      onError("请先给新词本起个名字");
      return;
    }
    if (!text.trim()) {
      onError("请粘贴词表，或选择本地文件");
      return;
    }
    await doImport(bookName, text);
  };

  const doImport = async (bookName: string, content: string) => {
    setBusy(true);
    onError(null);
    setMessage(null);
    try {
      const next = await vocabImport(bookName, content, "auto", true);
      onSnap(next);
      const count = next.cards.length;
      setText("");
      setName("");
      setMessage(`已导入「${bookName}」，共 ${count} 个词`);
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async () => {
    try {
      const picked = await openDialog({
        multiple: false,
        title: "选择词表文件（.txt / .json / .csv）",
        filters: [
          { name: "词表", extensions: ["txt", "text", "json", "csv", "tsv"] },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (!picked || Array.isArray(picked)) return;
      const file = await import("../lib/bridge").then((bridge) => bridge.readTextFile(picked));
      const fallbackName = picked.replace(/\\/g, "/").split("/").pop()?.replace(/\.[^.]+$/, "") ?? "导入词本";
      const bookName = name.trim() || fallbackName;
      setName(bookName);
      setText(file.content);
      setMessage(`已读入 ${fallbackName}，再点「导入」即可加入词库`);
    } catch (e) {
      onError(String(e));
    }
  };

  const saveSettings = async (dailyNew: number, targetRetention: number) => {
    setBusy(true);
    onError(null);
    try {
      onSnap(await vocabSetSettings(dailyNew, targetRetention));
      setMessage("设置已保存");
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveImageKey = async () => {
    setBusy(true);
    onError(null);
    try {
      await vocabImageKeySet(imageKey);
      onImageConfig();
      setMessage(imageKey.trim() ? "生图密钥已保存（只存本机）" : "已清除生图密钥");
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveImageSettings = async () => {
    setBusy(true);
    onError(null);
    try {
      onSnap(
        await vocabSetSettings(
          null,
          null,
          imageBaseUrl.trim(),
          imageModel.trim(),
          imageSize.trim(),
          imageAuto,
        ),
      );
      onImageConfig();
      setMessage("配图设置已保存");
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveSpeechAccent = async (accent: string) => {
    setSpeechAccent(accent);
    setSpeechBusy(true);
    onError(null);
    setSpeechMessage(null);
    try {
      onSnap(await vocabSetSettings(null, null, null, null, null, null, null, null, accent));
      setSpeechMessage(accent === "uk" ? "已改为优先英式发音（en-GB）" : "已改为优先美式发音（en-US）");
    } catch (e) {
      onError(String(e));
    } finally {
      setSpeechBusy(false);
    }
  };

  const testAnki = async () => {
    setAnkiBusy(true);
    onError(null);
    setAnkiMessage(null);
    try {
      const result = await vocabAnkiSync(ankiUrl.trim(), ankiDeck.trim(), true);
      setAnkiMessage(
        `已连接 AnkiConnect${result.version != null ? `（版本 ${result.version}）` : ""}，地址与牌组已保存`,
      );
      onSnap(await vocabState());
    } catch (e) {
      setAnkiMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  const syncAnki = async () => {
    setAnkiBusy(true);
    onError(null);
    setAnkiMessage(null);
    try {
      const result = await vocabAnkiSync(ankiUrl.trim(), ankiDeck.trim(), false);
      setAnkiMessage(
        result.total === 0
          ? "词库里还没有生词卡片，先学几个词再同步"
          : `已同步到 Anki 牌组「${result.deck}」：新增 ${result.added} 张，已存在跳过 ${result.skipped} 张（共 ${result.total} 张）`,
      );
      onSnap(await vocabState());
    } catch (e) {
      setAnkiMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  // 同步 FSRS 复习进度到 Anki（PLAN §149）：只更新 Anki 里已存在的卡片（到期日 + kn-fsrs* 标签）。
  const syncAnkiProgress = async () => {
    setAnkiBusy(true);
    onError(null);
    setAnkiMessage(null);
    try {
      const result = await vocabAnkiSyncProgress(ankiUrl.trim(), ankiDeck.trim());
      setAnkiMessage(
        result.total === 0
          ? "还没有学过任何词，先背几个词再同步复习进度"
          : `已同步复习进度到 Anki 牌组「${result.deck}」：更新 ${result.updated} 张，跳过 ${result.skipped} 张（共 ${result.total} 个已学词）`,
      );
      onSnap(await vocabState());
    } catch (e) {
      setAnkiMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  // 导出 Anki 牌组包（PLAN §125）：只读词库、把全部生词写成本机 .apkg 文件，不发任何网络请求。
  const exportAnkiApkg = async () => {
    setAnkiBusy(true);
    onError(null);
    setAnkiMessage(null);
    setAnkiExportMessage(null);
    try {
      const target = await pickSavePath({
        title: "导出 Anki 牌组包",
        defaultPath: "KN-生词本.apkg",
        filters: [{ name: "Anki 牌组包", extensions: ["apkg"] }],
      });
      if (!target) return;
      const result = await vocabAnkiExport(target, ankiDeck.trim());
      setAnkiExportMessage(result);
    } catch (e) {
      setAnkiExportMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  // 从 Anki 反向导入（PLAN §131）：把牌组里的笔记拉回「Anki 导入」词本，已学词的 FSRS 进度不变。
  const pullAnki = async () => {
    setAnkiBusy(true);
    onError(null);
    setAnkiMessage(null);
    try {
      const result = await vocabAnkiPull(ankiUrl.trim(), ankiDeck.trim());
      setAnkiMessage(
        result.total === 0
          ? `牌组「${result.deck}」里还没有笔记，先在 Anki 里添加或同步后再导入`
          : `已从 Anki 导入到「Anki 导入」：新增 ${result.added} 个，更新 ${result.updated} 个（共 ${result.total} 个）`,
      );
      onSnap(await vocabState());
    } catch (e) {
      setAnkiMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  // 导出 TSV 词表（PLAN §131）：只写本机文件，不发网络请求。
  const exportAnkiTsv = async () => {
    setAnkiBusy(true);
    onError(null);
    setTsvMessage(null);
    setTsvExportMessage(null);
    try {
      const target = await pickSavePath({
        title: "导出 TSV 词表",
        defaultPath: "KN-生词表.tsv",
        filters: [{ name: "TSV 词表", extensions: ["tsv"] }],
      });
      if (!target) return;
      const result = await vocabAnkiTsvExport(target);
      setTsvExportMessage(result);
    } catch (e) {
      setTsvExportMessage(null);
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  // 从本机 .apkg / TSV 文件导入成新词本（PLAN §131）：只读文件，不发网络请求。
  const pickAnkiFile = async () => {
    setAnkiBusy(true);
    onError(null);
    setTsvMessage(null);
    try {
      const picked = await pickOpenPath({
        multiple: false,
        title: "选择要导入的文件（.apkg / .tsv / .csv）",
        filters: [
          { name: "Anki 牌组包或词表", extensions: ["apkg", "tsv", "csv", "txt"] },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (!picked || Array.isArray(picked)) return;
      const result = await vocabAnkiImport(picked);
      onSnap(await vocabState());
      setTsvMessage(
        `已从${result.source === "apkg" ? " .apkg 牌组包" : " TSV 词表"}导入「${result.book}」，共 ${result.rows} 个词`,
      );
    } catch (e) {
      onError(String(e));
    } finally {
      setAnkiBusy(false);
    }
  };

  return (
    <div className="kn-vocab-manager">
      <section className="kn-vocab-section">
        <h2>词本</h2>
        <input
          className="kn-vocab-input"
          placeholder={`搜索 ${snap.books.length + snap.custom.length} 套词本：名称 / 分组`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="搜索词本"
        />
        <div className="kn-vocab-books">
          {groups.length === 0 ? (
            <p className="kn-vocab-hint">没有匹配「{query.trim()}」的词本。</p>
          ) : null}
          {groups.map((g) => (
            <div key={g.category} className="kn-vocab-book-group">
              <div className="kn-vocab-book-group-title">
                <span>{g.category}</span>
                <span>{g.items.length} 套</span>
              </div>
              {g.items.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  disabled={busy}
                  className={`kn-vocab-book-row${b.id === snap.activeBook ? " is-active" : ""}`}
                  title={`${b.source}${b.category === "我的词本" ? "" : ` · ${b.id}`}`}
                  onClick={() => void selectBook(b.id)}
                >
                  <span className="kn-vocab-book-check" aria-hidden>
                    {b.id === snap.activeBook ? "✓" : ""}
                  </span>
                  <span className="kn-vocab-book-name">{b.name}</span>
                  <span className="kn-vocab-book-count">{b.count} 词</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <p className="kn-vocab-hint">
          {snap.books.length} 套预置离线词本（qwerty-learner 开源词库，GPLv3）随程序内嵌，来源标注在悬停提示里；不联网、不上传。
        </p>
      </section>

      <section className="kn-vocab-section">
        <h2>导入 / 自建词本</h2>
        <div className="kn-vocab-import-row">
          <input
            className="kn-vocab-input"
            placeholder="词本名称，如：考研核心词"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="新词本名称"
          />
          <button type="button" className="kn-vocab-btn" disabled={busy} onClick={() => void pickFile()}>
            选文件…
          </button>
        </div>
        <textarea
          className="kn-vocab-textarea"
          placeholder={"每行一词：word 释义\n或 word[Tab/|/,/；]释义\n也支持 qwerty-learner 的 JSON"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="词表内容"
          rows={3}
        />
        <button type="button" className="kn-vocab-btn is-primary" disabled={busy} onClick={() => void importText()}>
          导入为新词本
        </button>
        <input ref={fileRef} type="file" hidden />
      </section>

      <section className="kn-vocab-section">
        <h2>记忆曲线（FSRS-6）</h2>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-daily">每日新词</label>
          <input
            id="kn-vocab-daily"
            type="number"
            min={1}
            max={500}
            className="kn-vocab-input is-number"
            defaultValue={snap.settings.dailyNew}
            onBlur={(e) => {
              const v = Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 20)));
              if (v !== snap.settings.dailyNew) void saveSettings(v, snap.settings.targetRetention);
            }}
          />
        </div>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-retention">目标保留率</label>
          <input
            id="kn-vocab-retention"
            type="number"
            min={0.7}
            max={0.99}
            step={0.01}
            className="kn-vocab-input is-number"
            defaultValue={snap.settings.targetRetention}
            onBlur={(e) => {
              const v = Math.max(0.7, Math.min(0.99, Number(e.target.value) || 0.9));
              if (v !== snap.settings.targetRetention) void saveSettings(snap.settings.dailyNew, v);
            }}
          />
        </div>
        <p className="kn-vocab-hint">
          评分后按 FSRS-6 计算稳定度与下次复习时间：重来 1 分钟 · 困难 6 分钟 · 良好 10 分钟 · 简单直接进复习。
        </p>
      </section>

      <section className="kn-vocab-section">
        <h2>单词发音</h2>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-speech-accent">口音</label>
          <select
            id="kn-vocab-speech-accent"
            className="kn-vocab-input"
            value={speechAccent}
            disabled={speechBusy}
            aria-label="单词发音口音"
            onChange={(e) => void saveSpeechAccent(e.target.value)}
          >
            <option value="us">美式（en-US，优先 Zira）</option>
            <option value="uk">英式（en-GB，回退）</option>
          </select>
        </div>
        <p className="kn-vocab-hint">
          用 Windows 自带离线语音朗读单词，不联网、不上传、不下载音频。默认优先美式语音（如 Microsoft Zira
          Desktop），本机没有美式时自动回退到英式或任意英语语音。词卡上的喇叭按钮随时可以再听一次；切词或收起小窗会自动打断上一词。
        </p>
        {speechMessage ? (
          <div className="kn-vocab-message" role="status">
            {speechMessage}
          </div>
        ) : null}
      </section>

      <section className="kn-vocab-section">
        <h2>离线预置配图库</h2>
        <p className="kn-vocab-hint" data-preset-stats>
          {presetStats
            ? `随程序内嵌一份 SQLite 配图库：${presetStats.images} 张 / ${presetStats.words} 个单词，覆盖 ${presetStats.books} 套词本，提示词版本 ${presetStats.promptVersion}，库体积 ${(presetStats.dbBytes / 1024 / 1024).toFixed(1)} MB。`
            : "正在读取内置配图库…"}
          {" "}一个单词按常用义项 / 例句对应 N 张图，装完即用，不联网、不需要 Key；预置库里没有的词才回退到下面的生图接口。
        </p>
      </section>

      <section className="kn-vocab-section">
        <h2>单词配图（生图接口，仅补充词）</h2>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-image-key">生图 Key</label>
          <input
            id="kn-vocab-image-key"
            type="password"
            className="kn-vocab-input"
            placeholder={imageKeyLoaded ? "只存本机" : "读取中…"}
            value={imageKey}
            onChange={(e) => setImageKey(e.target.value)}
            aria-label="生图接口 Key"
            autoComplete="off"
          />
        </div>
        <div className="kn-vocab-import-row">
          <button type="button" className="kn-vocab-btn" disabled={busy} onClick={() => void saveImageKey()}>
            保存密钥
          </button>
          <span className="kn-vocab-hint">Key 只写本机 vocab/image.json，不进笔记库、不进 Git。</span>
        </div>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-image-url">接口地址</label>
          <input
            id="kn-vocab-image-url"
            className="kn-vocab-input"
            value={imageBaseUrl}
            onChange={(e) => setImageBaseUrl(e.target.value)}
            aria-label="生图接口地址"
          />
        </div>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-image-model">模型</label>
          <input
            id="kn-vocab-image-model"
            className="kn-vocab-input"
            value={imageModel}
            onChange={(e) => setImageModel(e.target.value)}
            aria-label="生图模型"
          />
        </div>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-image-size">尺寸（最小 1*1）</label>
          <input
            id="kn-vocab-image-size"
            className="kn-vocab-input is-number"
            value={imageSize}
            onChange={(e) => setImageSize(e.target.value)}
            aria-label="生图尺寸"
          />
        </div>
        <label className="kn-vocab-check-row" htmlFor="kn-vocab-image-auto">
          <input
            id="kn-vocab-image-auto"
            type="checkbox"
            checked={imageAuto}
            onChange={(e) => setImageAuto(e.target.checked)}
          />
          自动为每个单词生成配图
        </label>
        <button
          type="button"
          className="kn-vocab-btn"
          disabled={busy}
          onClick={() => void saveImageSettings()}
        >
          保存配图设置
        </button>
        <p className="kn-vocab-hint">
          离线预置图优先：当前词在配图库里有图时直接显示（每张图还写明了对应的义项 / 例句，可点图放大、点缩略图或「换一张」切换）。下面的生图接口只用于自建词本里没有预置图的词，生成后仍是一词一张、按单词 / 释义 / 当前例句场景缩成 256×256 小图，只缓存在本机 vocab/images/（index.json 存对应关系）。学习、进度与例句完全离线；只有给没有预置图的词生成配图时才会访问这个接口。
        </p>
      </section>

      <section className="kn-vocab-section">
        <h2>同步生词到 Anki</h2>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-anki-url">AnkiConnect 地址</label>
          <input
            id="kn-vocab-anki-url"
            className="kn-vocab-input"
            value={ankiUrl}
            onChange={(e) => setAnkiUrl(e.target.value)}
            aria-label="AnkiConnect 地址"
            placeholder="留空用默认本机地址"
          />
        </div>
        <div className="kn-vocab-setting-row">
          <label htmlFor="kn-vocab-anki-deck">牌组</label>
          <input
            id="kn-vocab-anki-deck"
            className="kn-vocab-input"
            value={ankiDeck}
            onChange={(e) => setAnkiDeck(e.target.value)}
            aria-label="Anki 牌组"
          />
        </div>
        <div className="kn-vocab-import-row">
          <button
            type="button"
            className="kn-vocab-btn"
            disabled={busy || ankiBusy}
            onClick={() => void testAnki()}
          >
            测试连接
          </button>
          <button
            type="button"
            className="kn-vocab-btn is-primary"
            disabled={busy || ankiBusy}
            onClick={() => void syncAnki()}
          >
            同步生词到 Anki
          </button>
          <button
            type="button"
            className="kn-vocab-btn"
            disabled={busy || ankiBusy}
            onClick={() => void pullAnki()}
          >
            从 Anki 导入
          </button>
          <button
            type="button"
            className="kn-vocab-btn kn-vocab-anki-progress"
            disabled={busy || ankiBusy}
            onClick={() => void syncAnkiProgress()}
          >
            同步复习进度到 Anki
          </button>
        </div>
        {ankiMessage ? (
          <div className="kn-vocab-message" role="status">
            {ankiMessage}
          </div>
        ) : null}
        <div className="kn-vocab-import-row">
          <button
            type="button"
            className="kn-vocab-btn"
            disabled={busy || ankiBusy}
            onClick={() => void exportAnkiApkg()}
          >
            导出 .apkg 牌组包
          </button>
          <button
            type="button"
            className="kn-vocab-btn"
            disabled={busy || ankiBusy}
            onClick={() => void exportAnkiTsv()}
          >
            导出 TSV
          </button>
          <button
            type="button"
            className="kn-vocab-btn"
            disabled={busy || ankiBusy}
            onClick={() => void pickAnkiFile()}
          >
            导入 .apkg / TSV
          </button>
        </div>
        {ankiExportMessage ? (
          <div className="kn-vocab-message" role="status" id="kn-vocab-anki-export-message">
            已导出 Anki 牌组包（牌组「{ankiExportMessage.deck}」，{ankiExportMessage.notes} 条笔记，{" "}
            {ankiExportMessage.bytes} 字节）到 {ankiExportMessage.path}
          </div>
        ) : null}
        {tsvExportMessage ? (
          <div className="kn-vocab-message" role="status" id="kn-vocab-tsv-message">
            已导出 TSV 词表（{tsvExportMessage.rows} 个词，{tsvExportMessage.bytes} 字节）到{" "}
            {tsvExportMessage.path}
          </div>
        ) : null}
        {tsvMessage ? (
          <div className="kn-vocab-message" role="status" id="kn-vocab-tsv-import-message">
            {tsvMessage}
          </div>
        ) : null}
        <p className="kn-vocab-hint">
          需要 Anki 桌面端已打开并安装 AnkiConnect 插件（2055492159）。同步时会把词库里的全部生词卡片推成 Anki
          笔记（Word / Meaning / Context 三个字段，牌组不存在会自动创建），已存在的卡片会跳过；学习、进度与例句仍然完全离线，只有点「测试连接」或「同步生词到 Anki」才会访问上面的地址。
          也可以不装 AnkiConnect：点「导出 .apkg 牌组包」把全部生词写成本机 Anki 牌组包文件，再在 Anki 里导入（不需要 Anki 桌面端正在运行，也不访问网络）。
          点「从 Anki 导入」会把牌组里的笔记拉回来合并到「Anki 导入」词本（已学词的 FSRS 进度不变）；「同步复习进度到 Anki」把已学词的 FSRS 到期日与进度标签（kn-fsrs*）写回 Anki 里已存在的卡片（不新建笔记）；「导出 TSV」把已学词写成 10 列词表，「导入 .apkg / TSV」读取本机文件另建词本，这两种都不访问网络。
        </p>
      </section>

      {message ? <div className="kn-vocab-message">{message}</div> : null}
    </div>
  );
}

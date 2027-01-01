/**
 * 摸鱼背单词（PLAN §113）的前端桥：词库、进度全部走本机 Rust 命令，没有任何网络请求。
 * 小窗的尺寸变化用 Tauri 的窗口 API（需要 capabilities/default.json 的 window 权限）。
 */
import { invoke } from "@tauri-apps/api/core";

export interface VocabWord {
  word: string;
  ipa: string;
  meaning: string;
}

export interface VocabBook {
  id: string;
  name: string;
  /** 分组：核心词汇 / 考研 / 雅思 / 编程 / 技术 …；自定义词本为「我的词本」。 */
  category: string;
  source: string;
  count: number;
  preset: boolean;
}

export interface VocabCard {
  book: string;
  word: string;
  ipa: string;
  meaning: string;
  stability: number;
  difficulty: number;
  due: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview: number | null;
  added: number;
}

/** 一条例句：英文原句、中文译文（可能为空）、来源、场景、出处、高亮词形，以及词典义项标签（真人语料为空）。 */
export interface VocabExample {
  en: string;
  zh: string;
  /** tatoeba / wordnet / movie / dict */
  source: string;
  /** 场景：日常 / 名言 / 影视台词 / 词典例句 … */
  scene: string;
  /** 影视台词的作品名，或名言作者；没有就是空串。 */
  by: string;
  /** 英文原句里要标出来的词形。 */
  hit: string;
  /** 词典义项标签（如 `v. 参加, 出席`）；真人语料为空串。 */
  sense?: string;
}

export interface VocabSettings {
  dailyNew: number;
  targetRetention: number;
  /** 单词配图（PLAN §120）：生图接口地址 / 模型 / 尺寸 / 是否自动配图。 */
  imageBaseUrl: string;
  imageModel: string;
  imageSize: string;
  imageAuto: boolean;
  /** 同步生词到 Anki（PLAN §122）：AnkiConnect 地址与牌组名。 */
  ankiUrl: string;
  ankiDeck: string;
  /** 单词发音口音（PLAN §136）：`us` 美式优先，`uk` 英式优先。 */
  speechAccent: string;
}

/** 一次朗读实际使用的语音（PLAN §136）：Windows SAPI 离线 TTS，美式优先。 */
export interface SpeechInfo {
  voice: string;
  lang: string;
  accent: string;
}

/** 同步生词到 Anki 的结果：测试连接时 version 是 AnkiConnect 版本，同步时 added/skipped 是新增与已存在数。 */
export interface AnkiSyncResult {
  ok: boolean;
  version: number | null;
  added: number;
  skipped: number;
  total: number;
  deck: string;
  url: string;
}

/** 同步 FSRS 复习进度到 Anki（PLAN §149）的结果：total 已学词数、matched 牌组里找到的、updated 实际更新、skipped 找不到的。 */
export interface AnkiProgressResult {
  ok: boolean;
  total: number;
  matched: number;
  updated: number;
  skipped: number;
  deck: string;
  url: string;
}

/** 导出 Anki 牌组包（.apkg，PLAN §125）的结果：不联网，只写本机文件。 */
export interface AnkiExportResult {
  ok: boolean;
  path: string;
  deck: string;
  notes: number;
  bytes: number;
}

/** 从 Anki 反向导入（PLAN §131）：added 新增、updated 释义/音标更新、total 本次读到。 */
export interface AnkiPullResult {
  ok: boolean;
  added: number;
  updated: number;
  total: number;
  deck: string;
  url: string;
}

/** 从 .apkg / TSV 文件导入成新词本（PLAN §131）的结果。 */
export interface AnkiFileImportResult {
  ok: boolean;
  path: string;
  book: string;
  rows: number;
  source: string;
}

/** 导出 TSV 词表（PLAN §131）的结果。 */
export interface TsvExportResult {
  ok: boolean;
  path: string;
  rows: number;
  bytes: number;
}

/** 单词配图：本机缓存路径（前端用 convertFileSrc 显示）与是否命中缓存。 */
export interface VocabImage {
  path: string;
  cached: boolean;
  word: string;
  meaning: string;
}

/** 离线预置配图（PLAN §124）：随程序内嵌的 SQLite 里预先生成的一张图，对应一个词的一个例句/义项。 */
export interface PresetImage {
  id: number;
  word: string;
  meaning: string;
  exampleIndex: number;
  exampleEn: string;
  exampleZh: string;
  exampleSense: string;
  scene: string;
  source: string;
  width: number;
  height: number;
  bytes: number;
  /** 解出来的本机 JPEG 路径（convertFileSrc 显示）。 */
  path: string;
}

/** 预置配图库概况：总张数、词数、词本数、提示词版本与库体积。 */
export interface PresetStats {
  images: number;
  words: number;
  books: number;
  promptVersion: string;
  model: string;
  dbBytes: number;
}

/** 生图接口的当前配置；hasKey 只表示本机是否存了 Key，不回传 Key 本身。 */
export interface ImageConfig {
  baseUrl: string;
  model: string;
  size: string;
  auto: boolean;
  hasKey: boolean;
}

export interface VocabStats {
  total: number;
  new: number;
  learning: number;
  review: number;
  relearning: number;
  due: number;
  mastered: number;
}

export interface VocabSnapshot {
  books: VocabBook[];
  custom: VocabBook[];
  activeBook: string;
  cards: VocabCard[];
  stats: VocabStats;
  settings: VocabSettings;
  newToday: number;
  now: number;
}

export function vocabState(offsetMs?: number): Promise<VocabSnapshot> {
  return invoke<VocabSnapshot>("vocab_state", { offsetMs: offsetMs ?? null });
}

export function vocabSelectBook(activeBook: string): Promise<VocabSnapshot> {
  return invoke<VocabSnapshot>("vocab_select_book", { activeBook });
}

export function vocabRate(
  activeBook: string,
  word: string,
  grade: number,
  offsetMs?: number,
): Promise<VocabSnapshot> {
  return invoke<VocabSnapshot>("vocab_rate", {
    activeBook,
    word,
    grade,
    offsetMs: offsetMs ?? null,
  });
}

export function vocabImport(
  name: string,
  content: string,
  kind = "auto",
  asNew = true,
): Promise<VocabSnapshot> {
  return invoke<VocabSnapshot>("vocab_import", { name, content, kind, asNew });
}

export function vocabSetSettings(
  dailyNew?: number | null,
  targetRetention?: number | null,
  imageBaseUrl?: string | null,
  imageModel?: string | null,
  imageSize?: string | null,
  imageAuto?: boolean | null,
  ankiUrl?: string | null,
  ankiDeck?: string | null,
  speechAccent?: string | null,
): Promise<VocabSnapshot> {
  return invoke<VocabSnapshot>("vocab_set_settings", {
    dailyNew: dailyNew ?? null,
    targetRetention: targetRetention ?? null,
    imageBaseUrl: imageBaseUrl ?? null,
    imageModel: imageModel ?? null,
    imageSize: imageSize ?? null,
    imageAuto: imageAuto ?? null,
    ankiUrl: ankiUrl ?? null,
    ankiDeck: ankiDeck ?? null,
    speechAccent: speechAccent ?? null,
  });
}

/**
 * 同步生词到 Anki（PLAN §122）：由 Rust 调本机 AnkiConnect（默认 127.0.0.1:8765）。
 * `testOnly` 只测连接（version），否则把词库里的全部生词卡片推成 Anki 笔记。
 */
export function vocabAnkiSync(
  url?: string | null,
  deck?: string | null,
  testOnly = false,
): Promise<AnkiSyncResult> {
  return invoke<AnkiSyncResult>("vocab_anki_sync", {
    url: url ?? null,
    deck: deck ?? null,
    testOnly,
  });
}

/**
 * 同步 FSRS 复习进度到 Anki（PLAN §149）：把已学过（reps > 0）的词在 Anki 牌组里按 Word 找到，
 * 更新到期日与 `kn-fsrs*` 进度标签；只更新已存在的卡片，不新建笔记。
 */
export function vocabAnkiSyncProgress(url?: string | null, deck?: string | null): Promise<AnkiProgressResult> {
  return invoke<AnkiProgressResult>("vocab_anki_sync_progress", {
    url: url ?? null,
    deck: deck ?? null,
  });
}

/**
 * 把词库里的全部生词导出成 Anki 牌组包（.apkg，PLAN §125）：
 * 只写本机文件、不访问网络；缺 `.apkg` 后缀时由 Rust 补上。
 */
export function vocabAnkiExport(path: string, deck?: string | null): Promise<AnkiExportResult> {
  return invoke<AnkiExportResult>("vocab_anki_export", {
    path,
    deck: deck ?? null,
  });
}

/**
 * 从 Anki 反向导入（PLAN §131）：由 Rust 调本机 AnkiConnect 的 findNotes + notesInfo，
 * 把牌组里的笔记合并进「Anki 导入」词本；已学词的 FSRS 进度不动。
 */
export function vocabAnkiPull(url?: string | null, deck?: string | null): Promise<AnkiPullResult> {
  return invoke<AnkiPullResult>("vocab_anki_pull", {
    url: url ?? null,
    deck: deck ?? null,
  });
}

/**
 * 从本机 .apkg / TSV / CSV 文件导入成新自建词本（PLAN §131）：只读本机文件，不访问网络。
 */
export function vocabAnkiImport(path: string, name?: string | null): Promise<AnkiFileImportResult> {
  return invoke<AnkiFileImportResult>("vocab_anki_import", {
    path,
    name: name ?? null,
  });
}

/**
 * 把词库里的已学生词导出成 TSV 词表（PLAN §131）：只写本机文件，不访问网络；
 * 缺 `.tsv` 后缀时由 Rust 补上。
 */
export function vocabAnkiTsvExport(path: string): Promise<TsvExportResult> {
  return invoke<TsvExportResult>("vocab_anki_tsv_export", { path });
}

export function vocabOpenWindow(): Promise<void> {
  return invoke<void>("vocab_open_window");
}

/** 朗读一个单词（PLAN §136）：Windows SAPI 离线 TTS，默认美式，可传 `uk`。 */
export function vocabSpeak(word: string, accent?: string | null): Promise<SpeechInfo> {
  return invoke<SpeechInfo>("vocab_speak", { word, accent: accent ?? null });
}

/** 停止当前朗读（PLAN §136）：切换单词或关闭小窗时调用。 */
export function vocabSpeakStop(): Promise<void> {
  return invoke<void>("vocab_speak_stop");
}

/**
 * 单词配图（PLAN §120）：命中本机缓存直接返回；否则由 Rust 调用户配置的生图接口并落盘。
 * `example` / `scene` 是当前显示的真人例句与场景，会一起写进生图提示词，让配图画出这句话的具体情境。
 */
export function vocabImage(
  word: string,
  meaning: string,
  example: string | null = null,
  scene: string | null = null,
  sense: string | null = null,
  force = false,
): Promise<VocabImage> {
  return invoke<VocabImage>("vocab_image", { word, meaning, example, scene, sense, force });
}

export function vocabImageConfig(): Promise<ImageConfig> {
  return invoke<ImageConfig>("vocab_image_config");
}

/** 生图 Key 只存本机配置目录的 vocab/image.json，不进 state.json、不进笔记库。 */
export function vocabImageKeyGet(): Promise<string> {
  return invoke<string>("vocab_image_key_get");
}

export function vocabImageKeySet(key: string): Promise<void> {
  return invoke<void>("vocab_image_key_set", { key });
}

/** 离线查词结果（PLAN §123 划词翻译与离线词典）：预置词本 / 我的生词本 / 真人例句库首条译文。 */
export interface VocabLookup {
  word: string;
  ipa: string;
  meaning: string;
  /** `book`（词本命中）/ `example`（例句库首条译文）/ `vocab`（我的生词本）/ `none` */
  source: "book" | "example" | "vocab" | "none";
  /** 命中词本的显示名（界面显示「来自《牛津 3000 核心词》」）；没有就是空串。 */
  bookName: string;
}

/** 「加入生词本」的结果：最新快照 + 这次是否真的新增（已存在时不重复写入）。 */
export interface VocabAddResult {
  snapshot: VocabSnapshot;
  added: boolean;
}

/**
 * 离线查词（PLAN §123）：按「我的生词本 → 41 套预置词本 → 其它自建词本 → 真人例句库首条译文」找，
 * 只读本机内存与词库状态，不发任何网络请求。
 */
export function vocabLookup(word: string): Promise<VocabLookup> {
  return invoke<VocabLookup>("vocab_lookup", { word });
}

/** 把划词结果加入「我的生词本」；已存在时不重复写入并返回 `added: false`。 */
export function vocabAddWord(word: string, ipa: string, meaning: string): Promise<VocabAddResult> {
  return invoke<VocabAddResult>("vocab_add_word", { word, ipa, meaning });
}

/** 真人例句（PLAN §118）：例句库随程序内嵌，只读本机内存，不发任何请求。 */
export function vocabExamples(word: string): Promise<VocabExample[]> {
  return invoke<VocabExample[]>("vocab_examples", { word });
}

/**
 * 离线预置配图（PLAN §124）：从内嵌的 SQLite 预置库读一个词的全部配图，解到本机缓存目录；
 * 只读本机文件，不发任何网络请求。没有预置图返回空数组。
 */
export function vocabPresetImages(word: string): Promise<PresetImage[]> {
  return invoke<PresetImage[]>("vocab_preset_images", { word });
}

export function vocabPresetStats(): Promise<PresetStats> {
  return invoke<PresetStats>("vocab_preset_stats");
}

/** 例句来源的显示名。 */
export function exampleSourceLabel(source: string): string {
  switch (source) {
    case "movie":
      return "电影台词";
    case "wordnet":
      return "词典例句";
    case "tatoeba":
      return "Tatoeba 语料";
    case "dict":
      return "开源词典";
    default:
      return source || "真实语料";
  }
}

export interface ExamplePart {
  text: string;
  mark: boolean;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isLetter(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z]/.test(ch);
}

/**
 * 把例句英文按要标出的词形切成几段，命中那一段 `mark: true`。
 * 先按原词形找；带连字符/空格的写法（up-to-date ↔ up to date）互为备选；
 * 都不中就不高亮，返回整句一段。优先整词匹配，避免 hit 落在更长单词中间造成误标。
 */
export function splitHit(sentence: string, hit: string): ExamplePart[] {
  const target = hit.trim();
  if (!sentence || !target) return [{ text: sentence, mark: false }];
  const candidates = [target, target.replace(/-/g, " "), target.replace(/ /g, "-")];
  const needles = [...new Set(candidates)].filter(Boolean);
  // 第一轮只认整词（前后都不是英文字母）；找不到再退到普通子串匹配。
  for (const wholeWord of [true, false]) {
    for (const needle of needles) {
      const pattern = new RegExp(escapeRegExp(needle), "gi");
      for (let match = pattern.exec(sentence); match; match = pattern.exec(sentence)) {
        const start = match.index;
        const end = start + match[0].length;
        if (wholeWord && (isLetter(sentence[start - 1]) || isLetter(sentence[end]))) {
          if (match[0].length === 0) pattern.lastIndex += 1;
          continue;
        }
        const parts: ExamplePart[] = [];
        if (start > 0) parts.push({ text: sentence.slice(0, start), mark: false });
        parts.push({ text: sentence.slice(start, end), mark: true });
        if (end < sentence.length) parts.push({ text: sentence.slice(end), mark: false });
        return parts;
      }
    }
  }
  return [{ text: sentence, mark: false }];
}

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { pickOpenPath, pickSavePath, setOpenFile, setSaveFile } from "../lib/saveDialog";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { attachAssetResolver, type AssetResolver } from "../editor/assets";
import {
  createEditor,
  LAZY_MARKDOWN_CHARS,
  type EditorHandle,
  type SelectionInfo,
} from "../editor/createEditor";
import { attachEditorSuggest, type EditorSuggest } from "../editor/suggest";
import {
  base64ToBytes,
  DEFAULT_AI,
  DEFAULT_TRANSLATE_ENGINE,
  AI_HISTORY_TURNS,
  answerTitle,
  buildImagePrompt,
  buildMessages,
  citationsToLinks,
  parseAiSettings,
  parseTranslateEngine,
  parseAiSecrets,
  serializeAiSecrets,
  EMPTY_AI_SECRETS,
  isRecord,
  type AiContext,
  type AiContextScope,
  type AiEndpoint,
  type AiReference,
  type AiSecrets,
  type AiSettings,
  type AiTurn,
  type TranslateEngineId,
} from "../lib/ai";
import {
  aiChatKey,
  aiMentionTitles,
  dropAiChat,
  loadAiChat,
  saveAiChat,
  stripAiMentions,
  type AiChatMessage,
  type AiChatSession,
  type AiSource,
} from "../lib/aiChat";
import {
  agentChatKey,
  applyAgentEvent,
  DEFAULT_AGENT,
  dropAgentChat,
  isAcpBridgeDisposedError,
  loadAgentChat,
  parseAgentSettings,
  saveAgentChat,
  type AgentPromptResult,
  type AgentEvent,
  type AgentMessage,
  type AgentSettings,
  type AgentStatus,
} from "../lib/agent";
import {
  addedItems,
  buildOrganizeMessages,
  mergeOrganize,
  parseOrganizeResult,
  readOrganizeExisting,
  splitFrontmatter,
  updateFrontmatterYaml,
  type OrganizePick,
} from "../lib/organize";
import * as bridge from "../lib/bridge";
import { cleanReaderUrl, feedDisplayTitle } from "../lib/reader";
import { normalizeFeedUrl } from "../lib/feedDirectory";
import {
  COMPANION_CONTEXT_CHARS,
  companionHistory,
  companionMessages,
  companionNoteMarkdown,
  companionNotePath,
  companionSources,
  type CompanionMessage,
  type CompanionSource,
} from "../lib/companion";
import { localDateKey } from "../lib/briefing";
import {
  ARTIFACT_DIR,
  artifactExportContent,
  artifactNotePath,
  artifactRelPath,
  type Artifact,
} from "../lib/artifacts";
import {
  CARD_DIR,
  cardDeckDirName,
  cardDeckMarkdown,
  cardDeckRelDir,
  cardNoteRelPath,
  cardSlideRelPath,
  normalizedCardRatio,
  parseCardDeck,
  type CardDeck,
  type CardRatio,
  type CardThemeId,
} from "../lib/knowledgeCards";
import { buildBilingualMessages, parseTranslationResponse } from "../lib/bilingual";
import {
  buildSelectionPrompt,
  clampSelection,
  englishTerm,
  normalizeSelection,
  parseSelectionTranslation,
  selectionTarget,
  type TranslateTarget,
} from "../lib/selectionTranslate";
import * as memory from "../lib/memory";
import * as vocab from "../lib/vocab";
import {
  changedChars,
  titleFromRel,
  type DueItem,
  type MemoryBrief,
  type MemoryCurve,
  type MemorySettings,
} from "../lib/memory";
import {
  basename,
  decodeImagePath,
  dirname,
  isWithin,
  join,
  relativeCopyPath,
  relativeFrom,
  relativeTo,
  replacePrefix,
  spaceDisplayName,
  resolveRelative,
  stripExt,
  validateName,
} from "../lib/paths";
import {
  assetsNameFor,
  attachmentDirLabel,
  attachmentModeFor,
  cleanAssetsDirName,
  parseAttachmentDirs,
  parseAttachmentNames,
  withAttachmentDir,
  withAttachmentName,
} from "../lib/attachmentDir";
import { normalizeTagInput, renameTags, validTagName } from "../lib/tags";
import {
  autoCommitDue,
  cleanGitConfig,
  gitCommitMessage,
  effectiveGitConfig,
  parseGitConfigs,
  withGitConfig,
  type GitConfig,
} from "../lib/git";
import {
  autoSyncDue,
  cleanWebDavConfig,
  normalizeBaseUrl,
  normalizeRemoteDir,
  parseWebDavConfigs,
  syncReportLine,
  webdavConfigured,
  webdavConfigError,
  webdavConfigFor,
  withWebDavConfig,
  type WebDavConfig,
} from "../lib/webdav";
import {
  mcpCliCommand,
  mcpClientConfig,
  mcpSelfTestLine,
  type McpTokenKind,
} from "../lib/mcp";
import {
  socialNoteArticle,
  socialSavedMessage,
  socialTargetError,
  type SocialItem,
} from "../lib/social";
import { replaceFold } from "../lib/replace";
import {
  findNode,
  getState,
  mapTree,
  pruneTree,
  repathTree,
  setState,
  subscribe,
  type DialogRequest,
  type PaletteMode,
  type Tab,
  type TreeNode,
} from "../lib/store";
import {
  applyTheme,
  EDITOR_WIDTHS,
  isAccent,
  isEditorWidth,
  isThemeMode,
  resolveDark,
  type Accent,
  type EditorWidth,
  type ThemeMode,
} from "../lib/theme";
import {
  DEFAULT_SPACE,
  applySpaceTheme,
  clampSpaceTheme,
  isSpaceTheme,
  sunPaperDark,
  type SpaceTheme,
} from "../lib/spaceTheme";
import {
  DEFAULT_DOC_STYLE,
  applyDocStyle,
  clampDocStyle,
  isDocStyle,
  migrateDocStyle,
  type DocStyle,
} from "../lib/docStyle";
import {
  actionForEvent,
  formatKey,
  parseKeymapOverrides,
  resolveKeymap,
  setBinding,
  type KeymapOverrides,
  type ResolvedKeymap,
} from "../lib/keymap";
import {
  activeGlobalShortcutBindings,
  buildGlobalShortcutsPatch,
  classifyClipboardText,
  findGlobalShortcutConflict,
  normalizeGlobalShortcut,
  parseGlobalShortcutOverrides,
  resolveGlobalShortcuts,
  type GlobalShortcutActionId,
  type GlobalShortcutOverrides,
  type ResolvedGlobalShortcuts,
} from "../lib/globalShortcuts";

/**
 * 应用的全部行为都在这个模块里：界面组件只读 store、调用这里导出的函数。
 * 编辑器只创建一次并挂到常驻的 `#kn-editor` 上，文档切换走一条串行链，
 * 保证「先保存旧文档，再载入新文档」不会乱序。
 */

const SAVE_DELAY_MS = 800;
/** 大文档自动保存的最长等待：整篇序列化的代价随长度涨，百万字一次要 600 ms 以上。 */
const SAVE_DELAY_MAX_MS = 3000;
/** 拖拽移动遇到同名时最多试多少个序号。 */
const MOVE_SUFFIX_LIMIT = 50;
const PERSIST_DELAY_MS = 400;
const CLOSE_TIMEOUT_MS = 4000;
const INDEX_POLL_MS = 150;
const OUTLINE_DELAY_MS = 150;
const LINK_STATE_DELAY_MS = 250;
/* 状态栏字数：大文档里它曾经是「每敲一个字就 React 重渲染一次」的元凶
   （100 万字符文档实测每次按键 commit ≈58ms），改成攒 160ms 发一次。 */
const CHARS_DELAY_MS = 160;
const SELF_TOUCH_MS = 3000;
const SEARCH_LIMIT = 50;
const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 520;
const SIDEBAR_DEFAULT = 260;

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

interface Settings {
  lastVault: string | null;
  recent: string[];
  /** 侧栏收藏的笔记（ArcMD favorites 瓷砖）。跟库无关，存在设置文件里。 */
  favorites: string[];
  /** 命令面板最近用过的命令 id（ArcMD palette.go:944-957）：最新在前，最多 5 个。 */
  recentCommands: string[];
  /** 每个库自选的空间图标（ArcMD spaceicons.go）：绝对路径 → emoji 或 "icon:<IconName>"。 */
  spaceIcons: Record<string, string>;
  /** 每个库的自定义空间名（ArcMD spaceEditMenu 的「重命名空间…」）：绝对路径 → 显示名。 */
  spaceNames: Record<string, string>;
  /** 文件树排序方式（ArcMD sidebar.go:3062-3085 sortMenu）：库路径 → 目录小写路径 → "name" | "modified"。 */
  treeSorts: Record<string, Record<string, string>>;
  /** 每个库的附件目录模式（ArcMD attachmentdir.go:93-136 resolveDocAssetDest 的两个非默认「文档旁」档）：库路径 → "assets-subdir" | "per-doc"；没记 = 文档旁的 assets（默认）。 */
  attachmentDirs: Record<string, string>;
  /** 每个库自定义的默认附件目录名（ArcMD attachmentdir.go:458-522）：库路径 → 名字；没记 = assets。 */
  attachmentNames: Record<string, string>;
  /** 每个库的版本管理（Git）配置：库路径 → 远程、分支、自动提交间隔、是否推送。 */
  gitConfigs: Record<string, GitConfig>;
  /** 每个库的 WebDAV 同步配置（PLAN §146）：库路径 → 端点、远端目录、账号、自动同步间隔。密码不进这里。 */
  webdavConfigs: Record<string, WebDavConfig>;
  theme: ThemeMode;
  accent: Accent;
  /** 空间主题（窗口底色洗染）。跟库无关，存在设置文件里。 */
  space: SpaceTheme;
  /** 正文排版（字号、行距、字重、标题字重、表格对齐）。跟库无关，存在设置文件里。 */
  docStyle: DocStyle;
  glass: boolean;
  /** 可改快捷键：每个动作的覆盖（改过的键位；null = 把默认绑定清掉）。 */
  keymap: KeymapOverrides;
  /** 全局快捷键总开关（PLAN §119）；缺省 true。 */
  globalShortcutsEnabled: boolean;
  /** 全局快捷键覆盖（只存与默认不同的项）。 */
  globalShortcuts: GlobalShortcutOverrides;
  /** 翻译引擎覆盖（PLAN §126）：写作模型 = `ai`，其余是 Rust 侧的免费引擎。 */
  translateEngine: TranslateEngineId;
  /** AI 助手的接口配置，跟库无关。 */
  ai: AiSettings;
  /** Agent（ACP 子进程）的启动命令，跟库无关。 */
  agent: AgentSettings;
  /** 写作时的视图状态，跟库无关，所以存在设置里。 */
  focusMode: boolean;
  typewriter: boolean;
  editorWidth: EditorWidth;
  /** 页面缩放（ArcMD prefs.go:24-27；50%–200%，缺省 1 = 100%）。 */
  pageZoom: number;
  /** 每篇文档自己的页面缩放（ArcMD pagezoom.go:26-38 pageZoomFor 的 docZoom）；绝对路径 → 比例。 */
  docZooms: Record<string, number>;
}

interface Workspace {
  tabs: string[];
  active: string | null;
  expanded: string[];
  sidebarWidth: number;
  /** 布局默认值的版本：1（旧版）文件树默认展开；2 起默认收起、左侧大纲默认显示。 */
  layoutVersion: number;
  /** 侧栏固定展开（鼠标蹭边缘临时浮出的不算）。 */
  sidebarPinned: boolean;
  /** 右侧面板固定展开。 */
  rightPinned: boolean;
  /** 正文左边的大纲常显。旧工作区没有这一项：当时大纲躲在右栏里，默认收起，所以新默认开。 */
  outlineOpen: boolean;
}

let editor: EditorHandle | null = null;
let editorPromise: Promise<EditorHandle> | null = null;
let resolver: AssetResolver | null = null;

/** 编辑器里当前载入的文档，以及它的换行/BOM 约定。 */
let loadedPath: string | null = null;
let loadedBom = false;
let loadedCrlf = false;
let lastSaved = "";
let dirty = false;
/** 正在切换文档：这段时间里的 markdownUpdated 不算用户编辑。 */
let switching = false;

let saveTimer: number | undefined;
let persistTimer: number | undefined;
let toastTimer: number | undefined;
let outlineTimer: number | undefined;
let linkStateTimer: number | undefined;
let charsTimer: number | undefined;
let charsTimerPath: string | null = null;
let indexPollTimer: number | undefined;
let scrollRaf = 0;
let adopting = false;
let booted = false;
let openChain: Promise<void> = Promise.resolve();
let dialogResolve: ((value: string | null) => void) | null = null;
let settings: Settings = {
  lastVault: null,
  recent: [],
  favorites: [],
  recentCommands: [],
  spaceIcons: {},
  spaceNames: {},
  treeSorts: {},
  attachmentDirs: {},
  attachmentNames: {},
  gitConfigs: {},
  webdavConfigs: {},
  theme: "system",
  accent: "blue",
  space: { ...DEFAULT_SPACE },
  docStyle: { ...DEFAULT_DOC_STYLE },
  glass: true,
  keymap: {},
  globalShortcutsEnabled: true,
  globalShortcuts: {},
  translateEngine: DEFAULT_TRANSLATE_ENGINE,
  ai: { ...DEFAULT_AI },
  agent: { ...DEFAULT_AGENT },
  focusMode: false,
  typewriter: false,
  editorWidth: "content",
  pageZoom: 1,
  docZooms: {},
};
/** 系统当前是不是深色（主题模式为「跟随系统」时用）。 */
let systemDark = false;
/** 时间梯度开着时的定时器：每 10 分钟按钟点重算一次洗色。 */
let sunTimer: number | undefined;
let sunKey = -1;

let suggest: EditorSuggest | null = null;
/** 每次打开或关闭库加一，用来丢弃过期的索引轮询结果。 */
let indexEpoch = 0;
let paletteSeq = 0;
let searchSeq = 0;
let graphRequestId = 0;
let graphQueryTimer: number | undefined;
/** 自己刚动过的路径（小写）→ 时间戳；这段时间里监听报的变化不当作外部改动。 */
const selfTouched = new Map<string, number>();

let resolveReady!: () => void;
const ready = new Promise<void>((resolve) => {
  resolveReady = resolve;
});

/* ── 小工具 ─────────────────────────────────────────────── */

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function makeTab(path: string): Tab {
  return { path, title: basename(path), dirty: false };
}

function ensureMd(name: string): string {
  return /\.(md|markdown)$/i.test(name) ? name : `${name}.md`;
}

/** 索引、搜索这类调用失败不应打断编辑：返回 null，调用方自己决定要不要提示。 */
async function quiet<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (err) {
    console.warn("后台调用失败", err);
    return null;
  }
}

function touchSelf(...paths: string[]): void {
  const now = Date.now();
  for (const path of paths) selfTouched.set(path.toLowerCase(), now);
}

/** 这次变化是不是自己刚做的（路径相同，或记录的是它的上级目录）。 */
function isSelfTouched(path: string): boolean {
  const lower = path.toLowerCase();
  const now = Date.now();
  for (const [touched, at] of selfTouched) {
    if (now - at > SELF_TOUCH_MS) {
      selfTouched.delete(touched);
      continue;
    }
    if (lower === touched || lower.startsWith(`${touched}\\`) || lower.startsWith(`${touched}/`)) {
      return true;
    }
  }
  return false;
}

/* ── 调试日志（自动化验收用）─────────────────────────────── */

interface DebugEntry {
  t: number;
  what: string;
  detail: string;
}

const debugLog: DebugEntry[] = [];

/** 记一条只给自动化验收看的事件（提示、保存、外部改动、重新载入）；保留最近 3000 条。 */
function debug(what: string, detail?: unknown): void {
  let text = "";
  if (detail !== undefined) {
    try {
      text = JSON.stringify(detail);
    } catch {
      text = String(detail);
    }
  }
  debugLog.push({ t: Date.now(), what, detail: text });
  if (debugLog.length > 3000) debugLog.shift();
}

/** 提示条上的动作（如替换后的「撤销」）：只在提示条还挂着时有效。 */
let toastUndo: (() => void) | undefined;

export function toast(message: string, action?: { label: string; run: () => void }): void {
  debug("toast", message);
  toastUndo = action?.run;
  setState({ toast: message, toastAction: action ? action.label : null });
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  // ArcMD undo.go:15 undoTimeout = 6s：带「撤销」动作的提示条比普通提示（5s）多停 1 秒。
  toastTimer = window.setTimeout(() => {
    toastTimer = undefined;
    toastUndo = undefined;
    setState({ toast: null, toastAction: null });
  }, action ? 6000 : 5000);
}

/** 点提示条上的动作按钮：先收起提示条，再跑动作（ArcMD app.go 的 offerUndo「撤销」）。 */
export function runToastAction(): void {
  const run = toastUndo;
  toastUndo = undefined;
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = undefined;
  setState({ toast: null, toastAction: null });
  run?.();
}

/* ── 对话框 ─────────────────────────────────────────────── */

function requestDialog(request: DialogRequest): Promise<string | null> {
  if (dialogResolve) dialogResolve(null); // 同一时间只允许一个对话框
  setState({ dialog: request });
  return new Promise((resolve) => {
    dialogResolve = resolve;
  });
}

/** 关闭对话框。确认返回输入框里的值（确认框为空串），取消返回 null。 */
export function resolveDialog(value: string | null): void {
  const resolve = dialogResolve;
  dialogResolve = null;
  setState({ dialog: null });
  resolve?.(value);
}

async function confirmDialog(options: {
  title: string;
  message: string;
  confirmText: string;
  danger?: boolean;
}): Promise<boolean> {
  return (await requestDialog({ kind: "confirm", ...options })) !== null;
}

async function promptDialog(options: {
  title: string;
  label: string;
  defaultValue?: string;
  confirmText: string;
  validate?: (value: string) => string | null;
  multiline?: boolean;
}): Promise<string | null> {
  return requestDialog({ kind: "prompt", ...options });
}

/* ── 设置与工作区 ───────────────────────────────────────── */

function parseSettings(raw: string | null): Settings {
  const fallback: Settings = {
    lastVault: null,
    recent: [],
    favorites: [],
    recentCommands: [],
    spaceIcons: {},
    spaceNames: {},
    treeSorts: {},
  attachmentDirs: {},
  attachmentNames: {},
    gitConfigs: {},
    webdavConfigs: {},
    theme: "system",
    accent: "blue",
    space: { ...DEFAULT_SPACE },
    docStyle: { ...DEFAULT_DOC_STYLE },
    glass: true,
    keymap: {},
    globalShortcutsEnabled: true,
    globalShortcuts: {},
    translateEngine: DEFAULT_TRANSLATE_ENGINE,
    ai: { ...DEFAULT_AI },
    agent: { ...DEFAULT_AGENT },
    focusMode: false,
    typewriter: false,
    editorWidth: "content",
    pageZoom: 1,
    docZooms: {},
  };
  if (!raw) return fallback;
  try {
    const data = JSON.parse(raw) as Partial<Settings>;
    const ai = parseAiSettings(data.ai);
    const translateEngine = data.translateEngine !== undefined
      ? parseTranslateEngine(data.translateEngine)
      : ai.translateEngine;
    ai.translateEngine = translateEngine;
    return {
      lastVault: typeof data.lastVault === "string" ? data.lastVault : null,
      recent: Array.isArray(data.recent)
        ? data.recent.filter((p): p is string => typeof p === "string")
        : [],
      favorites: Array.isArray(data.favorites)
        ? data.favorites.filter((p): p is string => typeof p === "string")
        : [],
      recentCommands: Array.isArray(data.recentCommands)
        ? data.recentCommands.filter((id): id is string => typeof id === "string").slice(0, 5)
        : [],
      spaceIcons:
        data.spaceIcons && typeof data.spaceIcons === "object" && !Array.isArray(data.spaceIcons)
          ? Object.fromEntries(
              Object.entries(data.spaceIcons).filter(([, value]) => typeof value === "string"),
            )
          : {},
      spaceNames:
        data.spaceNames && typeof data.spaceNames === "object" && !Array.isArray(data.spaceNames)
          ? Object.fromEntries(
              Object.entries(data.spaceNames).filter(([, value]) => typeof value === "string"),
            )
          : {},
      treeSorts: parseTreeSorts(data.treeSorts),
      attachmentDirs: parseAttachmentDirs(data.attachmentDirs),
      attachmentNames: parseAttachmentNames(data.attachmentNames),
      gitConfigs: parseGitConfigs(data.gitConfigs),
      webdavConfigs: parseWebDavConfigs(data.webdavConfigs),
      theme: isThemeMode(data.theme) ? data.theme : "system",
      accent: isAccent(data.accent) ? data.accent : "blue",
      space: isSpaceTheme(data.space) ? clampSpaceTheme(data.space) : { ...DEFAULT_SPACE },
      docStyle: isDocStyle(data.docStyle)
        ? clampDocStyle(migrateDocStyle(data.docStyle))
        : { ...DEFAULT_DOC_STYLE },
      glass: data.glass !== false,
      keymap: parseKeymapOverrides(data.keymap),
      globalShortcutsEnabled: data.globalShortcutsEnabled !== false,
      globalShortcuts: parseGlobalShortcutOverrides(data.globalShortcuts),
      translateEngine,
      ai,
      agent: parseAgentSettings(data.agent),
      focusMode: data.focusMode === true,
      typewriter: data.typewriter === true,
      editorWidth: isEditorWidth(data.editorWidth) ? data.editorWidth : "content",
      pageZoom: normalizePageZoom(typeof data.pageZoom === "number" ? data.pageZoom : 1),
      docZooms: parseDocZooms(data.docZooms),
    };
  } catch {
    return fallback;
  }
}

/** 文件树排序方式（ArcMD sidebar.go:3062-3085）：只认 name / modified，目录键小写；其它丢掉。 */
function parseTreeSorts(raw: unknown): Record<string, Record<string, string>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, Record<string, string>> = {};
  for (const [vault, dirs] of Object.entries(raw as Record<string, unknown>)) {
    if (!dirs || typeof dirs !== "object" || Array.isArray(dirs)) continue;
    const map: Record<string, string> = {};
    for (const [dir, mode] of Object.entries(dirs as Record<string, unknown>)) {
      if (mode === "name" || mode === "modified") map[dir.toLowerCase()] = mode;
    }
    if (Object.keys(map).length > 0) out[vault] = map;
  }
  return out;
}

/** 每篇文档的页面缩放（ArcMD pagezoom.go:26-38）：只收有限数值，按 normalizePageZoom 归一；其它丢掉。 */
function parseDocZooms(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [path, zoom] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof zoom === "number" && Number.isFinite(zoom)) out[path] = normalizePageZoom(zoom);
  }
  return out;
}

/** 旧版把 AI 密钥存在设置文件里（`ai.apiKey`）；读出来搬进凭据库。 */
function readLegacyAiKey(raw: string | null): string {
  if (!raw) return "";
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || !isRecord(data.ai)) return "";
    return typeof data.ai.apiKey === "string" ? data.ai.apiKey : "";
  } catch {
    return "";
  }
}

/**
 * 设置写盘要串行：快速连按几个开关时，若让几次写并行，
 * 先发的请求可能后落地，磁盘上会留下旧状态（重启后开关对不上）。
 * 每次写的是调用当时的快照，所以后入队的必定是更新的状态。
 */
let settingsWrite: Promise<void> = Promise.resolve();

function saveSettings(): Promise<void> {
  const payload = JSON.stringify(settings);
  settingsWrite = settingsWrite
    .catch(() => undefined)
    .then(async () => {
      try {
        await bridge.writeSettings(payload);
      } catch (error) {
        // 写盘失败多是配置目录权限/磁盘问题：留在控制台方便排查，界面上不打断用户。
        // eslint-disable-next-line no-console
        console.warn("[kn] 设置没有写盘成功", error);
      }
    });
  return settingsWrite;
}

function parseWorkspace(raw: string | null): Workspace {
  const fallback: Workspace = {
    tabs: [],
    active: null,
    expanded: [],
    sidebarWidth: SIDEBAR_DEFAULT,
    layoutVersion: 2,
    // 写作默认：不摆出文件树，需要时再展开（Ctrl+B / 左缘浮出）。
    sidebarPinned: false,
    rightPinned: false,
    outlineOpen: true,
  };
  if (!raw) return fallback;
  try {
    const data = JSON.parse(raw) as Partial<Workspace>;
    const strings = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((p): p is string => typeof p === "string")
        : [];
    // 旧工作区没有版本号：sidebarPinned=true 多半只是旧默认，不是用户主动钉住。
    // 升到 v2 时按新默认收起一次；之后用户再展开会带着 v2 落盘，不会再被改掉。
    const layoutVersion = data.layoutVersion === 2 ? 2 : 1;
    return {
      tabs: strings(data.tabs),
      active: typeof data.active === "string" ? data.active : null,
      expanded: strings(data.expanded),
      layoutVersion: 2,
      sidebarWidth:
        typeof data.sidebarWidth === "number"
          ? clamp(data.sidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX)
          : SIDEBAR_DEFAULT,
      // v2 才信任用户保存的展开状态；旧键 sidebarOpen 不再读。
      sidebarPinned:
        layoutVersion === 2 && typeof data.sidebarPinned === "boolean" ? data.sidebarPinned : false,
      rightPinned: typeof data.rightPinned === "boolean" ? data.rightPinned : false,
      outlineOpen:
        layoutVersion === 2 && typeof data.outlineOpen === "boolean" ? data.outlineOpen : true,
    };
  } catch {
    return fallback;
  }
}

async function persistNow(): Promise<void> {
  const s = getState();
  if (!s.vault) return;
  const workspace: Workspace = {
    tabs: s.tabs.map((t) => t.path),
    active: s.active,
    expanded: s.expanded,
    sidebarWidth: s.sidebarWidth,
    layoutVersion: 2,
    sidebarPinned: s.sidebarOpen,
    rightPinned: s.rightOpen,
    outlineOpen: s.outlineOpen,
  };
  try {
    await bridge.writeVaultState(s.vault, JSON.stringify(workspace));
  } catch {
    /* 工作区状态丢了不影响笔记本身 */
  }
}

function schedulePersist(): void {
  if (persistTimer !== undefined) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = undefined;
    void persistNow();
  }, PERSIST_DELAY_MS);
}

// 标签页、展开状态、侧栏变化时落盘；只有路径参与比较，编辑导致的 dirty 变化不触发。
let lastPersistKey = "";
subscribe(() => {
  const s = getState();
  if (s.phase !== "ready" || !s.vault) return;
  const key = JSON.stringify([
    s.vault,
    s.tabs.map((t) => t.path),
    s.active,
    s.expanded,
    s.sidebarWidth,
    s.sidebarOpen,
    s.rightOpen,
    s.outlineOpen,
  ]);
  if (key === lastPersistKey) return;
  lastPersistKey = key;
  schedulePersist();
});

/* ── 编辑器 ─────────────────────────────────────────────── */

function ensureEditor(): Promise<EditorHandle> {
  if (!editorPromise) {
    const root = document.getElementById("kn-editor");
    if (!root) return Promise.reject(new Error("找不到编辑器挂载点"));
    editorPromise = createEditor({
      root,
      defaultValue: "",
      preserveSource: true,
      onDocChanged,
      onAi: openAiPanel,
      onSelection: handleSelection,
    })
      .then((handle) => {
        editor = handle;
        resolver = attachAssetResolver(root, () => loadedPath);
        handle.setDark(getState().dark);
        attachPaste(root);
        attachEditorClicks(root);
        suggest = attachEditorSuggest(root, {
          getView: () => editor?.getView() ?? null,
          getNotes: () => getState().notes,
          onChange: (state) => setState({ suggest: state }),
          onAccept: () => {
            /* 链接节点 / 表情 / 日期已经写进文档，剩下的交给自动保存和索引 */
          },
        });
        root.addEventListener("scroll", onEditorScroll, { passive: true });
        // 输入法组字期间不刷新界面；候选窗收起后再补一次轻量通知，别让最后一次
        // 组字提交停在「没标脏、没排保存」的状态里。
        root.addEventListener("compositionend", () => {
          window.setTimeout(() => {
            if (!editor || editor.isComposing()) return;
            onDocChanged(editor.getView().state.doc.content.size);
          }, 0);
        });
        return handle;
      })
      .catch((err) => {
        editorPromise = null;
        throw err;
      });
  }
  return editorPromise;
}

/** 编辑器里的链接和标签：单击 wikilink 跳转，Ctrl+单击标签查看这个标签。 */
function attachEditorClicks(root: HTMLElement): void {
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("span[data-type='wikilink']");
    if (link instanceof HTMLElement) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void followLink(link.dataset.target ?? "");
      return;
    }
    const tag = event.target.closest(".kn-tag");
    if (tag instanceof HTMLElement && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      openPalette("search", `tag:${tag.dataset.tag ?? ""}`);
    }
  });
}

/** 滚动时算出当前所在的小节，供大纲高亮。 */
function onEditorScroll(): void {
  if (scrollRaf !== 0) return;
  scrollRaf = window.requestAnimationFrame(() => {
    scrollRaf = 0;
    const view = editor?.getView();
    const root = document.getElementById("kn-editor");
    if (!view || !root) return;
    const top = root.getBoundingClientRect().top;
    const { outline } = getState();
    let active: number | null = null;
    if (outline.length > 0) {
      // 二分找「视口上方最后一个标题」。标题位置本来就是递增的，百万字文档有近
      // 两千个小节，从头数过去就是上千次 getBoundingClientRect，每滚一下都掉帧。
      let lo = 0;
      let hi = outline.length - 1;
      let measured = true;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const dom = view.nodeDOM(outline[mid].pos);
        if (!(dom instanceof HTMLElement)) {
          measured = false;
          break;
        }
        if (dom.getBoundingClientRect().top - top > 56) hi = mid - 1;
        else {
          active = mid;
          lo = mid + 1;
        }
      }
      if (!measured) {
        // 拿不到节点 DOM 就退回线性扫描（正常情况下走不到这里）。
        active = null;
        for (let i = 0; i < outline.length; i += 1) {
          const dom = view.nodeDOM(outline[i].pos);
          if (!(dom instanceof HTMLElement)) continue;
          if (dom.getBoundingClientRect().top - top > 56) break;
          active = i;
        }
      }
    }
    // 每滚一帧都写整份 state 会让界面跟着重算；值没变就不通知。
    if (getState().activeHeading !== active) setState({ activeHeading: active });
    // 悬浮的 AI 按钮用的是视口坐标，正文一滚就不准了，直接收起来。
    if (getState().aiSelection) setState({ aiSelection: null });
  });
}

function scheduleOutline(): void {
  if (outlineTimer !== undefined) window.clearTimeout(outlineTimer);
  outlineTimer = window.setTimeout(() => {
    outlineTimer = undefined;
    if (!editor) return;
    // 只扫标题节点、不序列化正文；但 150 ms 后无论标题变没变都会走到这里，
    // 只改了一个字时内容不变，就别让 React 整片重渲染。
    const next = editor.getOutline();
    const prev = getState().outline;
    const changed =
      next.length !== prev.length ||
      next.some(
        (item, i) => item.pos !== prev[i].pos || item.level !== prev[i].level || item.text !== prev[i].text,
      );
    if (changed) setState({ outline: next });
  }, OUTLINE_DELAY_MS);
}

function scheduleLinkStates(): void {
  if (linkStateTimer !== undefined) window.clearTimeout(linkStateTimer);
  linkStateTimer = window.setTimeout(() => {
    linkStateTimer = undefined;
    void refreshLinkStates();
  }, LINK_STATE_DELAY_MS);
}

/** 字数只给状态栏看：攒一会儿再通知 React，别在每次停顿/提交时同步重渲染整片界面。 */
function scheduleChars(docSize: number): void {
  if (charsTimer !== undefined) window.clearTimeout(charsTimer);
  charsTimerPath = loadedPath;
  charsTimer = window.setTimeout(() => {
    charsTimer = undefined;
    if (!editor || switching || loadedPath !== charsTimerPath) return;
    if (getState().chars !== docSize) setState({ chars: docSize });
  }, CHARS_DELAY_MS);
}

function cancelChars(): void {
  if (charsTimer !== undefined) window.clearTimeout(charsTimer);
  charsTimer = undefined;
  charsTimerPath = null;
}

function markTabDirty(path: string, value: boolean): void {
  setState((s) => {
    const tab = s.tabs.find((t) => t.path === path);
    if (!tab || tab.dirty === value) return {};
    return { tabs: s.tabs.map((t) => (t.path === path ? { ...t, dirty: value } : t)) };
  });
}

/**
 * 上一次「已保存」时编辑器里那份文档对象。ProseMirror 的 doc 是不可变的：内容一变
 * 就是新对象，所以「对象没换过」等于「一个字符都没动」。
 */
let savedDoc: object | null = null;
const currentDoc = (): object | null => (editor && !switching ? editor.getView().state.doc : null);

/** 记下「此刻编辑器里的内容已经落盘」，给 hasUnsaved 省掉一次读 Markdown。 */
function markSaved(): void {
  savedDoc = currentDoc();
}

/**
 * 读当前正文用于保存与比对。
 *
 * 大文档（≥ {@link LAZY_MARKDOWN_CHARS}）走 createEditor 的增量规范序列化：百万字
 * 文档从 3 秒降到 10 ms 级。小文档保持 preserveSource 的字节保真路径。**所有**和
 * `lastSaved` 比对的读法都必须经过这里，否则「保真」与「规范」两种写法会被当成一次
 * 改动，关标签时白问一句要不要保存。
 */
function readMarkdown(): string {
  if (!editor || switching) return lastSaved;
  const size = editor.getView().state.doc.content.size;
  return size >= LAZY_MARKDOWN_CHARS ? editor.getMarkdownFast() : editor.getMarkdown();
}

/**
 * 编辑器里还有没落盘的内容吗？编辑器的「内容变了」通知有 200 ms 防抖，刚敲完字时
 * dirty 还没来得及置位，所以不能只看 dirty。
 *
 * 先看文档对象换没换（O(1)）：没换过就一定没改过，不必读 Markdown；换过再读出来
 * 和 lastSaved 比对。
 */
function hasUnsaved(): boolean {
  if (dirty) return true;
  if (!editor || switching) return false;
  const doc = currentDoc();
  if (savedDoc !== null && doc === savedDoc) return false;
  return readMarkdown() !== lastSaved;
}

/**
 * 自动保存前等多久：整篇序列化大约每 1000 字符 0.7 ms（百万字实测 658 ms），
 * 文档越长越该等久一点，免得刚停手就卡一下。
 */
function saveDelayFor(chars: number): number {
  return Math.min(SAVE_DELAY_MAX_MS, Math.max(SAVE_DELAY_MS, Math.round(chars / 200)));
}

/**
 * 「内容变了」通知（所有大小的文档都走这条路，createEditor 的 listener.updated）。
 *
 * 这里刻意不读、不重排 Markdown：小文档以前每 200 ms 也全量序列化一遍，大文档一次
 * 要 600 ms 上下，敲字期间做会把主线程占满。字符数先用 ProseMirror 的文档尺寸当
 * 近似值，落盘时 flush 会用精确值覆盖。外部冲突对话框开着时本地预览要跟上，
 * 只有这种少见情形才现读一次正文（冲突的几个操作本来也都是现读，不依赖预览）。
 */
function onDocChanged(docSize: number): void {
  if (switching || !editor) return;
  // 输入法组字时（拼音还没选成汉字）不扫目录、不更新字数、不触发 React 重渲染：
  // 候选窗开着的那几百毫秒里，主线程应该只留给输入法。compositionend 会补通知。
  if (editor.isComposing()) return;
  scheduleChars(docSize);
  scheduleOutline();
  scheduleLinkStates();
  if (!loadedPath) {
    // 空白笔记第一次落字：先建出文件并接管，再走正常的保存。正文不在这里取，
    // adoptUntitled 落盘时由 flush 现读。
    if (!adopting) void adoptUntitled();
    return;
  }
  if (!dirty) {
    dirty = true;
    markTabDirty(loadedPath, true);
  }
  const conflict = getState().externalConflict;
  if (conflict?.path === loadedPath) {
    setState({ externalConflict: { ...conflict, local: readMarkdown() } });
  }
  if (saveTimer !== undefined) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    void flush();
  }, saveDelayFor(docSize));
}

/** 立即把当前文档落盘。 */
export async function flush(): Promise<void> {
  debug("flush", {
    path: loadedPath ? basename(loadedPath) : null,
    dirty,
    timer: saveTimer !== undefined,
    switching,
  });
  if (saveTimer !== undefined) {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  cancelChars();
  const path = loadedPath;
  // 不看 dirty，直接读编辑器现在的内容（见 hasUnsaved 的说明）：切标签、关窗口、
  // 保存按钮都靠这里兜底，否则防抖窗口里的最后几笔会丢。
  if (!path || !editor || switching || getState().externalConflict?.path === path) return;

  const previous = lastSaved;
  const markdown = readMarkdown();
  debug("flush-content", { chars: markdown.length, saved: lastSaved.length });
  if (markdown === lastSaved) {
    if (dirty) {
      dirty = false;
      markTabDirty(path, false);
    }
    return;
  }

  setState({ saveState: "saving" });
  try {
    await bridge.writeTextFile(path, markdown, loadedBom, loadedCrlf, previous);
  } catch (err) {
    if (errorMessage(err).startsWith("CONFLICT:")) {
      const remote = await quiet(bridge.readTextFile(path));
      setState({
        externalConflict: {
          path,
          local: readMarkdown(),
          remote: remote?.content ?? null,
        },
        saveState: "error",
      });
      return;
    }
    setState({ saveState: "error" });
    toast(`保存失败：${errorMessage(err)}`);
    return;
  }
  touchMemory(path, markdown, previous);
  if (path !== loadedPath) return; // 写盘期间已经切到别的文档
  debug("saved", { path: basename(path), chars: markdown.length });
  lastSaved = markdown;
  markSaved();
  // 写盘期间又敲了字：保持「未保存」，防抖通知到达后会重新排自动保存。
  if (readMarkdown() === markdown) {
    dirty = false;
    markTabDirty(path, false);
  } else {
    dirty = true;
    markTabDirty(path, true);
  }
  setState({ saveState: "saved", savedAt: Date.now(), chars: markdown.length });
  touchSelf(path);
  // 自己写盘后 watcher 会跳过这个文件（index.rs self_written），不会发 vault-changed，
  // 所以要主动重拉笔记列表：字数、mtime 这些索引派生字段才会跟着刷新。
  void quiet(bridge.indexUpsert(path, markdown)).then(() => {
    if (path === loadedPath) void refreshIndexData();
  });
}

/** 没有打开任何文档时直接打字：在库根目录建一篇「未命名」并接管它。 */
async function adoptUntitled(): Promise<void> {
  const { vault } = getState();
  if (adopting || !vault || !editor) return;
  adopting = true;
  try {
    const markdown = readMarkdown();
    if (!markdown.trim()) return;
    let name = "未命名.md";
    let n = 1;
    while (await bridge.pathExists(join(vault, name))) {
      n += 1;
      name = `未命名 ${n}.md`;
    }
    const path = join(vault, name);
    await bridge.createFile(path, "");
    touchSelf(path);
    // 建文件期间用户可能已经打开别的文档了：只有编辑器仍为空时才接管。
    if (loadedPath !== null) return;
    loadedPath = path;
    loadedBom = false;
    loadedCrlf = false;
    lastSaved = "";
    dirty = true;
    setState((s) => ({
      tabs: [...s.tabs, { path, title: basename(path), dirty: true }],
      active: path,
      docPath: path,
      saveState: "saving",
    }));
    applyDocZoom(path);
    await refreshDir(vault);
    await flush();
  } catch (err) {
    toast(`无法新建笔记：${errorMessage(err)}`);
  } finally {
    adopting = false;
  }
}

/**
 * 让编辑器载入当前的活动文档。调用串行执行，执行时才读取最新的 active，
 * 所以连续切换标签页只会载入最后一个。
 */
export function syncDoc(): Promise<void> {
  openChain = openChain.then(doSync).catch((err) => {
    toast(errorMessage(err));
  });
  return openChain;
}

async function doSync(): Promise<void> {
  // 切文档就退出记忆总览和复习界面。
  if (getState().memoryMode !== "none") {
    setState({ memoryMode: "none", review: null, memoryOverviewCurve: null });
  }
  const handle = await ensureEditor();
  const path = getState().active;
  if (path !== null && path === loadedPath) return;

  await flush();
  if (getState().externalConflict && loadedPath) {
    setState({ active: loadedPath });
    return;
  }
  switching = true;
  cancelChars();
  try {
    let content = "";
    let bom = false;
    let crlf = false;
    if (path !== null) {
      try {
        const file = await bridge.readTextFile(path);
        content = file.content;
        bom = file.bom;
        crlf = file.crlf;
      } catch (err) {
        toast(`无法打开「${basename(path)}」：${errorMessage(err)}`);
        const s = getState();
        const index = s.tabs.findIndex((t) => t.path === path);
        const tabs = s.tabs.filter((t) => t.path !== path);
        const next = (tabs[index] ?? tabs[index - 1])?.path ?? null;
        loadedPath = null;
        dirty = false;
        lastSaved = "";
        await handle.setMarkdown("");
        markSaved();
        setState({
          tabs,
          active: next,
          docPath: null,
          saveState: "idle",
          chars: 0,
          outline: [],
          activeHeading: null,
          backlinks: [],
          suggest: null,
        });
        applyDocZoom(null);
        return;
      }
    }

    loadedPath = path;
    loadedBom = bom;
    loadedCrlf = crlf;
    lastSaved = content;
    dirty = false;
    await handle.setMarkdown(content);
    markSaved();
    debug("doc-loaded", { path: path ? basename(path) : null, chars: content.length });
    resolver?.rescan();
    setState({
      docPath: path,
      saveState: path ? "saved" : "idle",
      savedAt: null,
      chars: content.length,
      outline: handle.getOutline(),
      activeHeading: null,
      backlinks: [],
      suggest: null,
    });
    applyDocZoom(path);
    void refreshBacklinks();
    void refreshLinkStates();
    // 面板开着时切笔记：把旧的对话存好，换成新笔记那份（每篇笔记各记各的）。
    syncAiChatToDoc(path);
  } finally {
    switching = false;
  }
  void refreshActiveCurve();
}

/* ── 图片 ───────────────────────────────────────────────── */

async function insertImageFile(file: File): Promise<void> {
  const docPath = loadedPath;
  if (!docPath) {
    toast("请先打开一篇笔记，再粘贴图片");
    return;
  }
  try {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    const ext = MIME_EXT[file.type] ?? "png";
    const rel = await bridge.saveAsset(docPath, bytes, ext, attachmentModeFor(getState().attachmentDirs, getState().vault), assetsNameFor(getState().attachmentNames, getState().vault));
    if (!editor?.insertImage(rel, stripExt(file.name) || "图片")) {
      toast("无法在当前位置插入图片");
    }
  } catch (err) {
    toast(`图片保存失败：${errorMessage(err)}`);
  }
}

async function insertImageFromPath(path: string): Promise<void> {
  const docPath = loadedPath;
  if (!docPath) {
    toast("请先打开一篇笔记，再拖入图片");
    return;
  }
  try {
    const bytes = await bridge.readBinaryFile(path);
    const ext = path.split(".").pop()?.toLowerCase() ?? "png";
    const rel = await bridge.saveAsset(docPath, bytes, ext, attachmentModeFor(getState().attachmentDirs, getState().vault), assetsNameFor(getState().attachmentNames, getState().vault));
    if (!editor?.insertImage(rel, stripExt(basename(path)) || "图片")) {
      toast("无法在当前位置插入图片");
    }
  } catch (err) {
    toast(`图片导入失败：${errorMessage(err)}`);
  }
}

function attachPaste(root: HTMLElement): void {
  // 捕获阶段拦截：Milkdown 的上传插件拿到的是 blob: 地址，保存后库里找不到它。
  root.addEventListener(
    "paste",
    (event) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      for (const file of files) void insertImageFile(file);
    },
    true,
  );
}

/* ── 库 ─────────────────────────────────────────────────── */

function normalizeVault(path: string): string {
  return path.length > 3 ? path.replace(/[\\/]+$/, "") : path;
}

export async function openVault(
  path: string,
  options: { openFile?: string } = {},
): Promise<void> {
  if (getState().externalConflict) {
    toast("请先解决当前笔记的外部修改冲突");
    return;
  }
  if (getState().graphOpen) closeGraph();
  const vault = normalizeVault(path);
  if (getState().phase === "ready") {
    await flush();
    // 先把当前库的工作区写完再切走，否则刚打开/关掉的标签页可能来不及落盘。
    await persistNow();
  }

  await bridge.initVault(vault);
  await openMemory(vault);
  const [tree, rawWorkspace] = await Promise.all([
    bridge.listDir(vault),
    bridge.readVaultState(vault).catch(() => null),
  ]);
  const workspace = parseWorkspace(rawWorkspace);

  const tabs: Tab[] = [];
  for (const p of workspace.tabs) {
    if (tabs.some((t) => samePath(t.path, p))) continue;
    if (await bridge.pathExists(p).catch(() => false)) tabs.push(makeTab(p));
  }
  const openFile = options.openFile;
  if (openFile && !tabs.some((t) => samePath(t.path, openFile))) {
    tabs.push(makeTab(openFile));
  }

  let active: string | null;
  if (openFile) active = openFile;
  else if (workspace.active && tabs.some((t) => t.path === workspace.active)) {
    active = workspace.active;
  } else active = tabs[0]?.path ?? null;

  const expanded = workspace.expanded.filter((p) => isWithin(vault, p));
  setState({
    phase: "ready",
    vault,
    tree,
    tabs,
    active,
    expanded,
    sidebarWidth: workspace.sidebarWidth,
    sidebarOpen: workspace.sidebarPinned,
    rightOpen: workspace.rightPinned,
    outlineOpen: workspace.outlineOpen,
    creating: null,
    renaming: null,
    error: null,
  });
  applyAgentChat(vault);
  if (getState().agentPanelOpen) {
    void quiet(ensureAgent(true));
  }

  settings = {
    ...settings,
    lastVault: vault,
    recent: [vault, ...settings.recent.filter((p) => !samePath(p, vault))].slice(
      0,
      8,
    ),
  };
  setState({ recent: settings.recent });
  void saveSettings();

  // 换库后自动提交的计时从头算，别在上一个库刚提交完立刻替新库提交。
  gitAutoAt = Date.now();
  setState({ gitStatus: null });
  // WebDAV 同样：换库后自动同步从新库的配置重新计时，并读一次密码 / 台账状态。
  webdavAutoAt = Date.now();
  setState({ webdavHasPassword: false, webdavSyncedCount: 0 });
  void refreshWebDavStatus(vault);
  // MCP 服务指向新库（没启动时忽略）。
  void bridge.mcpSetVault(vault).catch(() => undefined);
  // 立即探测已有仓库：没保存过配置时，远程地址、分支和默认提交间隔都靠它推断。
  void refreshGitStatus(vault);
  for (const dir of expanded) await loadDir(dir);
  void startVaultIndex(vault);
}

/**
 * 启动时挑一个库来打开：上次打开的优先，其次是「最近打开」里第一个还在的。
 *
 * 顺手把已经不存在的条目从最近列表里清掉——最多 8 个本地路径，开销可以忽略。
 */
async function pickStartupVault(): Promise<string | null> {
  const alive: string[] = [];
  for (const path of settings.recent) {
    if (await bridge.pathExists(path).catch(() => false)) alive.push(path);
  }
  if (alive.length !== settings.recent.length) {
    settings = { ...settings, recent: alive };
    setState({ recent: alive });
    void saveSettings();
  }
  const last = settings.lastVault;
  if (last && alive.some((p) => samePath(p, last))) return last;
  return alive[0] ?? null;
}

/** 打开库，失败时给出提示而不是抛出（界面按钮用）。 */
export async function tryOpenVault(path: string): Promise<void> {
  try {
    // 库被删掉、挪走、或者盘没挂上：给个明确提示，并把它从最近里清掉。
    if (!(await bridge.pathExists(path).catch(() => false))) {
      forgetVault(path);
      toast(`这个库已经不在了：${path}`);
      return;
    }
    await openVault(path);
  } catch (err) {
    toast(errorMessage(err));
  }
}

/** 把库从「最近打开」里去掉（路径没了，或者用户不想留）。 */
export function forgetVault(path: string): void {
  const recent = settings.recent.filter((p) => !samePath(p, path));
  if (recent.length === settings.recent.length) return;
  settings = { ...settings, recent };
  setState({ recent });
  void saveSettings();
}

export async function pickAndOpenVault(): Promise<void> {
  const picked = await openDialog({
    directory: true,
    multiple: false,
    title: "打开库",
  });
  if (typeof picked === "string") await openVault(picked);
}

/**
 * 把「按路径记」的设置从旧库根搬到新库根（ArcMD internal/app/spacefolder.go:418-424 relocateSpaceFolder：
 * 换根后空间的身份不变——名字、图标、排序、附件目录、文档缩放与收藏都跟着走）。
 */
function moveVaultPath<T>(record: Record<string, T>, from: string, to: string): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) next[replacePrefix(key, from, to) ?? key] = value;
  return next;
}

/** treeSorts 是「库路径 → 目录小写路径 → 排序方式」：外键与内键都跟着换根。 */
function moveTreeSorts(
  treeSorts: Record<string, Record<string, string>>,
  from: string,
  to: string,
): Record<string, Record<string, string>> {
  const next: Record<string, Record<string, string>> = {};
  for (const [key, byDir] of Object.entries(treeSorts)) {
    if (!samePath(key, from)) {
      next[key] = byDir;
      continue;
    }
    const moved: Record<string, string> = {};
    for (const [dir, mode] of Object.entries(byDir)) {
      moved[replacePrefix(dir, from.toLowerCase(), to.toLowerCase()) ?? dir] = mode;
    }
    next[to] = moved;
  }
  return next;
}

/**
 * 更换库的文件夹（ArcMD internal/app/spacefolder.go:343-432 relocateSpaceFolder / applySpaceFolderRelocation）：
 * 把当前库的根换到另一个文件夹；空间名字、图标、排序、附件目录、文档缩放与收藏都跟着搬到新根。
 * 同一条路径 = 刷新；路径打不开 / 不是文件夹就提示；外部修改冲突时不动。
 */
export async function relocateSpaceTo(dir: string): Promise<boolean> {
  const state = getState();
  const from = state.vault;
  if (!from) return false;
  const to = normalizeVault(dir.trim());
  if (!to) return false;
  const name = spaceDisplayName(from, state.spaceNames);
  if (samePath(from, to)) {
    await refreshTree();
    toast(`已刷新空间「${name}」。`);
    return false;
  }
  if (getState().externalConflict) {
    toast("请先解决当前笔记的外部修改冲突");
    return false;
  }
  if (!(await bridge.pathExists(to).catch(() => false))) {
    toast(`无法打开文件夹：${to}`);
    return false;
  }
  if (!(await bridge.listDir(to).then(() => true).catch(() => false))) {
    toast(`所选路径不是文件夹：${to}`);
    return false;
  }

  settings = {
    ...settings,
    spaceIcons: moveVaultPath(settings.spaceIcons, from, to),
    spaceNames: moveVaultPath(settings.spaceNames, from, to),
    treeSorts: moveTreeSorts(settings.treeSorts, from, to),
    attachmentDirs: moveVaultPath(settings.attachmentDirs, from, to),
    attachmentNames: moveVaultPath(settings.attachmentNames, from, to),
    gitConfigs: moveVaultPath(settings.gitConfigs, from, to),
    webdavConfigs: moveVaultPath(settings.webdavConfigs, from, to),
    docZooms: moveVaultPath(settings.docZooms, from, to),
    favorites: settings.favorites.map((p) => replacePrefix(p, from, to) ?? p),
    recent: settings.recent.map((p) => (samePath(p, from) ? to : p)),
  };
  setState({
    spaceIcons: settings.spaceIcons,
    spaceNames: settings.spaceNames,
    treeSorts: settings.treeSorts,
    attachmentDirs: settings.attachmentDirs,
    attachmentNames: settings.attachmentNames,
    gitConfigs: settings.gitConfigs,
    webdavConfigs: settings.webdavConfigs,
    docZooms: settings.docZooms,
    favorites: settings.favorites,
    recent: settings.recent,
  });
  void saveSettings();
  await openVault(to);
  toast(`已将「${name}」的文件夹更改为 ${to}。`);
  return true;
}

/** 「更换文件夹…」（ArcMD internal/app/spacefolder.go:343-361 relocateSpaceFolder）：选一个目录交给 relocateSpaceTo。 */
export async function relocateSpaceFolder(): Promise<void> {
  const picked = await openDialog({
    directory: true,
    multiple: false,
    title: "选择新的空间文件夹",
  });
  if (typeof picked === "string") await relocateSpaceTo(picked);
}

export async function pickAndCreateVault(): Promise<void> {
  const parent = await openDialog({
    directory: true,
    multiple: false,
    title: "选择新建库的位置",
  });
  if (typeof parent !== "string") return;
  const name = await promptDialog({
    title: "新建库",
    label: "库的名称",
    defaultValue: "我的知识库",
    confirmText: "创建",
    validate: validateName,
  });
  if (name === null) return;
  const vault = join(normalizeVault(parent), name.trim());
  if (await bridge.pathExists(vault)) {
    toast("同名文件夹已存在");
    return;
  }
  try {
    await bridge.createDir(vault);
  } catch (err) {
    toast(errorMessage(err));
    return;
  }
  await openVault(vault);
}

export function closeVault(): void {
  if (getState().externalConflict) {
    toast("请先解决当前笔记的外部修改冲突");
    return;
  }
  if (getState().graphOpen) closeGraph();
  void (async () => {
    await flush();
    await persistNow();
    stopVaultIndex();
    closeMemory();
    setState({
      phase: "welcome",
      vault: null,
      tree: [],
      expanded: [],
      tabs: [],
      active: null,
      docPath: null,
      creating: null,
      renaming: null,
      outline: [],
      activeHeading: null,
      backlinks: [],
      tags: [],
      notes: [],
      palette: null,
      suggest: null,
      gitOpen: false,
      gitStatus: null,
      readerOpen: false,
      booksOpen: false,
    });
    setState({
      agentPanelOpen: false,
      agentBusy: false,
      agentRunMessage: null,
      agentMessages: [],
      agentChatKey: null,
      agentStatus: null,
    });
    void quiet(stopAgent());
    applyDocZoom(null);
    settings = { ...settings, lastVault: null };
    void saveSettings();
    await syncDoc();
  })();
}

/* ── 文件树 ─────────────────────────────────────────────── */

/**
 * 重新读一个目录。已经加载过的子目录把子树接回去——否则「刷新父目录」会把
 * 展开着的后代整棵清空（拖拽搬文件夹时最容易撞上）。
 */
function reattachChildren(
  previous: TreeNode[] | undefined,
  entries: TreeNode[],
): TreeNode[] {
  if (!previous?.length) return entries;
  const byPath = new Map(previous.map((child) => [child.path.toLowerCase(), child]));
  return entries.map((entry) => {
    const old = byPath.get(entry.path.toLowerCase());
    return old?.children ? { ...entry, children: old.children } : entry;
  });
}

async function loadDir(dir: string): Promise<void> {
  try {
    const entries = await bridge.listDir(dir);
    setState((s) => ({
      tree: mapTree(s.tree, dir, (node) => ({
        ...node,
        children: reattachChildren(node.children, entries),
      })),
    }));
  } catch (err) {
    toast(errorMessage(err));
    return;
  }
  // 展开着的子目录跟着刷一遍：外部改动、拖拽搬移之后，光换一层列表会让
  // 已经展开的后代变成「没加载」的样子。
  const nested = getState().expanded.filter((p) => samePath(dirname(p), dir));
  await Promise.all(nested.map((p) => loadDir(p)));
}

/** 重新读取库根目录和所有已展开的目录（库外改过文件后用）。 */
export async function refreshTree(): Promise<void> {
  const { vault, expanded } = getState();
  if (!vault) return;
  try {
    setState({ tree: await bridge.listDir(vault) });
  } catch (err) {
    toast(errorMessage(err));
    return;
  }
  await Promise.all(expanded.map((dir) => loadDir(dir)));
}

async function refreshDir(dir: string): Promise<void> {
  const { vault } = getState();
  if (!vault) return;
  if (samePath(dir, vault)) await refreshTree();
  else await loadDir(dir);
}

export async function toggleDir(path: string): Promise<void> {
  const { expanded } = getState();
  if (expanded.includes(path)) {
    setState({ expanded: expanded.filter((p) => p !== path) });
    return;
  }
  setState({ expanded: [...expanded, path] });
  const node = findNode(getState().tree, path);
  if (node && node.children === undefined) await loadDir(path);
}

/**
 * 文件树里记下「选中了谁」。顶部的新建按钮据此决定建在哪儿，
 * 右键菜单里已经有明确的 target，不需要它。
 */
export function setTreeFocus(path: string | null): void {
  if (getState().treeFocus === path) return;
  // 路径相同就不通知；但「回退到同一个值」必须照样通知，否则订阅者手里的
  // 旧切片会把它挡掉（点文件夹 → 点它里面的笔记，最终值可能还是同一条路径），
  // 所以顺带换一个版本号，保证这次更新一定被认成「变了」。
  setState({ treeFocus: path, treeFocusSeq: (getState().treeFocusSeq ?? 0) + 1 });
}

/** 选中的是文件夹就建在里面，选中的是笔记就建在它旁边，什么都没选就建在库根。 */
export function createParent(): string | null {
  const { treeFocus, tree, vault } = getState();
  if (!vault) return null;
  // 库根本身（盘符根「D:\」带斜杠）要在剥离尾部分隔符之后再比，否则选中的笔记
  // 建在库根时会被判成「不在库里」而退回库根，选中的文件夹也会被忽略。
  if (!treeFocus || !isWithin(vault, treeFocus)) return vault;
  const node = findNode(tree, treeFocus);
  if (!node) return vault;
  return node.isDir ? node.path : dirname(node.path);
}

export async function beginCreate(
  parent: string,
  kind: "note" | "folder",
): Promise<void> {
  const { expanded } = getState();
  if (!expanded.includes(parent)) {
    setState({ expanded: [...expanded, parent] });
    const node = findNode(getState().tree, parent);
    if (node && node.children === undefined) await loadDir(parent);
  }
  setState({ creating: { parent, kind }, renaming: null });
}

export function beginRename(path: string): void {
  setState({ renaming: path, creating: null });
}

export function cancelEdit(): void {
  setState({ creating: null, renaming: null });
}

/** 新建笔记；返回 false 表示没建成，输入框要留着让用户改。 */
export async function createNote(
  parent: string,
  rawName: string,
): Promise<boolean> {
  const name = ensureMd(rawName.trim());
  const problem = validateName(name);
  if (problem) {
    toast(problem);
    return false;
  }
  const path = join(parent, name);
  try {
    await bridge.createFile(path, "");
  } catch (err) {
    toast(errorMessage(err));
    return false;
  }
  touchSelf(path);
  setState({ creating: null });
  await refreshDir(parent);
  openFile(path);
  await syncDoc();
  focusEditor();
  return true;
}

export async function createFolder(
  parent: string,
  rawName: string,
): Promise<boolean> {
  const name = rawName.trim();
  const problem = validateName(name);
  if (problem) {
    toast(problem);
    return false;
  }
  try {
    await bridge.createDir(join(parent, name));
  } catch (err) {
    toast(errorMessage(err));
    return false;
  }
  touchSelf(join(parent, name));
  setState({ creating: null });
  await refreshDir(parent);
  return true;
}

/**
 * 文件或文件夹换了路径之后，界面和记忆库要跟着改的东西：
 * 文件树、标签页、活动文档、已展开目录、当前载入的文档、记忆记录。
 *
 * 只改状态，不碰磁盘，也不刷目录内容——调用方按需自己刷。
 */
function applyPathChange(from: string, to: string, isDir: boolean): void {
  touchSelf(from, to);
  if (getState().memoryStatus) void quiet(memory.memoryRename(from, to));
  const replace = (p: string): string | null => replacePrefix(p, from, to);
  setState((s) => ({
    renaming: null,
    tree: isDir
      ? repathTree(s.tree, replace)
      : mapTree(s.tree, from, (n) => ({ ...n, name: basename(to), path: to })),
    tabs: s.tabs.map((t) => {
      const p = replace(t.path);
      return p ? { ...t, path: p, title: basename(p) } : t;
    }),
    active: (s.active && replace(s.active)) ?? s.active,
    docPath: (s.docPath && replace(s.docPath)) ?? s.docPath,
    docZooms: Object.fromEntries(Object.entries(s.docZooms).map(([p, zoom]) => [replace(p) ?? p, zoom])),
    expanded: s.expanded.map((p) => replace(p) ?? p),
    favorites: s.favorites.map((p) => replace(p) ?? p),
  }));
  if (loadedPath) loadedPath = replace(loadedPath) ?? loadedPath;
  const docZooms = getState().docZooms;
  if (docZooms !== settings.docZooms) {
    settings = { ...settings, docZooms };
    void saveSettings();
  }
}

/** 侧栏收藏：记下 / 去掉一篇笔记（ArcMD internal/app/favorites.go 的 favorites 瓷砖）。 */
export function toggleFavorite(path: string): boolean {
  const state = getState();
  const existing = state.favorites.some((p) => samePath(p, path));
  const favorites = existing
    ? state.favorites.filter((p) => !samePath(p, path))
    : [path, ...state.favorites];
  settings = { ...settings, favorites };
  setState({ favorites });
  void saveSettings();
  return !existing;
}

const RECENT_COMMANDS = 5;

/** 记下一次从命令面板执行的命令（ArcMD palette.go:944-957 rememberCommand）：最新在前，去重，最多 5 个。 */
export function rememberCommand(id: string): void {
  const recentCommands = [id, ...getState().recentCommands.filter((v) => v !== id)].slice(0, RECENT_COMMANDS);
  settings = { ...settings, recentCommands };
  setState({ recentCommands });
  void saveSettings();
}

/** 空间图标（ArcMD internal/app/spaceicons.go）：给某个库换 emoji / 图标集里的图标；传空串恢复显示名首字母。 */
export function setSpaceIcon(path: string, icon: string): void {
  const spaceIcons = { ...getState().spaceIcons };
  if (icon) spaceIcons[path] = icon;
  else delete spaceIcons[path];
  settings = { ...settings, spaceIcons };
  setState({ spaceIcons });
  void saveSettings();
}

/**
 * 空间显示名（ArcMD sidebar.go:2756 spaceEditMenu 的「重命名空间…」）：只改显示名，不动文件夹。
 * 传空串（或只有空白）就删掉自定义名，回落到文件夹名。
 */
export function setSpaceName(path: string, name: string): void {
  const spaceNames = { ...getState().spaceNames };
  const trimmed = name.trim();
  if (trimmed) spaceNames[path] = trimmed;
  else delete spaceNames[path];
  settings = { ...settings, spaceNames };
  setState({ spaceNames });
  void saveSettings();
}

/**
 * 文件夹排序方式（ArcMD sidebar.go:3062-3085 sortMenu / setSort）：按目录记在 settings.treeSorts。
 * mode 只认 "name" | "modified"；空串或其它值 = 手动排序（删掉该目录的覆盖，沿用默认树序）。
 */
export function setTreeSort(dir: string, mode: string): void {
  const state = getState();
  const vault = state.vault;
  if (!vault) return;
  const treeSorts = { ...state.treeSorts };
  const byVault = { ...(treeSorts[vault] ?? {}) };
  const key = dir.toLowerCase();
  if (mode === "name" || mode === "modified") byVault[key] = mode;
  else delete byVault[key];
  if (Object.keys(byVault).length > 0) treeSorts[vault] = byVault;
  else delete treeSorts[vault];
  settings = { ...settings, treeSorts };
  setState({ treeSorts });
  void saveSettings();
}

/**
 * 空间菜单「附件目录」子菜单（ArcMD attachmentdir.go:93-136 resolveDocAssetDest / sidebar.go:2764-2798）：
 * 三个「文档旁」模式写进 settings.attachmentDirs；默认的 assets 不存（删掉该库的覆盖）。
 */
export function setAttachmentDir(vaultPath: string, mode: string): void {
  const attachmentDirs = withAttachmentDir(getState().attachmentDirs, vaultPath, mode);
  settings = { ...settings, attachmentDirs };
  setState({ attachmentDirs });
  void saveSettings();
  const label = attachmentDirLabel(attachmentModeFor(attachmentDirs, vaultPath), assetsNameFor(getState().attachmentNames, vaultPath));
  toast("附件目录已设为「" + label + "」。");
}

/** 打开「自定义默认附件目录名」对话框（ArcMD attachmentdir.go:458-474 openAssetsDirNameModal）。 */
export function openAssetsNameDialog(): void {
  setState({ assetsNameOpen: true });
}

/* ── 工作空间版本管理（Git） ─────────────────────────────── */

/** 自动提交计时：距上一次检查 / 尝试的时间（换库、保存配置、每次触发后重置）。 */
let gitAutoAt = Date.now();
let gitAutoTimer: number | undefined;

/** 打开「版本管理」对话框并读一次仓库状态。 */
export function openGitDialog(): void {
  const vault = getState().vault;
  if (!vault) return;
  setState({ gitOpen: true, gitStatus: null });
  void refreshGitStatus();
}

/** 关掉「版本管理」对话框。 */
export function closeGitDialog(): void {
  setState({ gitOpen: false });
}

/* ── WebDAV 同步（PLAN §146） ─────────────────────────── */

/** 自动同步计时：距上一次尝试的时间（换库、保存配置、每次触发后重置）。 */
let webdavAutoAt = Date.now();
let webdavAutoTimer: number | undefined;

/** 当前库的同步配置（没记就用默认）以及是否已存密码。 */
export function webdavStateFor(vault: string | null): { config: WebDavConfig; hasPassword: boolean; configured: boolean } {
  const config = webdavConfigFor(settings.webdavConfigs, vault);
  const hasPassword = getState().webdavHasPassword;
  return { config, hasPassword, configured: webdavConfigured(config, hasPassword) };
}

/** 读一次当前库的同步状态：有没有密码、台账里多少条。 */
export async function refreshWebDavStatus(vaultPath?: string): Promise<void> {
  const vault = vaultPath ?? getState().vault;
  if (!vault) return;
  const config = webdavConfigFor(settings.webdavConfigs, vault);
  try {
    const status = await bridge.webdavStatus(vault, config as unknown as Record<string, unknown>);
    if (getState().vault !== vault) return;
    setState({ webdavHasPassword: status.hasPassword, webdavSyncedCount: status.syncedCount });
  } catch (err) {
    debug("webdav-status-error", { vault, message: errorMessage(err) });
  }
}

/** 打开「WebDAV 同步」对话框。 */
export function openWebDavDialog(): void {
  const vault = getState().vault;
  if (!vault) return;
  setState({ webdavOpen: true });
  void refreshWebDavStatus(vault);
}

/** 关掉「WebDAV 同步」对话框。 */
export function closeWebDavDialog(): void {
  setState({ webdavOpen: false });
}

/**
 * 保存当前库的 WebDAV 配置：地址 / 账号 / 自动同步间隔写进设置文件；密码单独写钥匙串
 * （不回显、不进设置文件、不进库）。空密码表示保持原有密码；`clearPassword` 才删除。
 */
export async function saveWebDavConfig(
  vaultPath: string,
  raw: WebDavConfig,
  password: string,
  options: { quiet?: boolean; clearPassword?: boolean } = {},
): Promise<boolean> {
  const clean = cleanWebDavConfig(raw);
  if (clean.url.trim() && !normalizeBaseUrl(clean.url)) {
    toast("网盘地址格式不正确");
    return false;
  }
  clean.remoteDir = normalizeRemoteDir(clean.remoteDir);
  if (options.clearPassword) {
    await bridge.webdavSavePassword(vaultPath, "");
  } else if (password) {
    await bridge.webdavSavePassword(vaultPath, password);
  }
  const webdavConfigs = withWebDavConfig(settings.webdavConfigs, vaultPath, clean);
  settings = { ...settings, webdavConfigs };
  setState({ webdavConfigs });
  void saveSettings();
  webdavAutoAt = Date.now();
  const hasPassword = options.clearPassword ? false : password ? true : getState().webdavHasPassword;
  if (getState().vault === vaultPath) setState({ webdavHasPassword: hasPassword });
  if (!options.quiet) {
    const timer = clean.enabled && clean.autoMinutes > 0 ? `每 ${clean.autoMinutes} 分钟自动同步` : "自动同步已关闭";
    toast(`WebDAV 设置已保存（${clean.remoteDir}，${timer}）。`);
  }
  debug("webdav-config", { vault: vaultPath, config: clean });
  return true;
}

/** 测试连接：用表单里当前的地址 / 账号 / 密码（密码空则沿用已存的）。只做 PROPFIND，不写台账。 */
export async function testWebDavConnection(input: {
  url: string;
  remoteDir: string;
  username: string;
  password: string;
}): Promise<bridge.WebDavTestResult | null> {
  const vault = getState().vault;
  if (!vault) return null;
  const error = webdavConfigError({
    preset: "custom",
    url: input.url,
    remoteDir: input.remoteDir,
    username: input.username,
    password: input.password,
    hasPassword: getState().webdavHasPassword,
    autoMinutes: 0,
  });
  if (error) {
    toast(`测试连接失败：${error}`);
    return null;
  }
  setState({ webdavBusy: true });
  try {
    const result = await bridge.webdavTest({
      url: normalizeBaseUrl(input.url) ?? input.url.trim(),
      remoteDir: normalizeRemoteDir(input.remoteDir),
      username: input.username.trim(),
      password: input.password,
    });
    toast(result.message);
    return result;
  } catch (err) {
    toast(`测试连接失败：${errorMessage(err)}`);
    return null;
  } finally {
    setState({ webdavBusy: false });
  }
}

/**
 * 立即同步一次当前库：先把正在编辑的文档落盘，再让 Rust 侧对比台账与两端，最终刷新文件树。
 * `auto=true` 表示定时触发，不看按钮。返回报告（失败返回 null）。
 */
export async function syncWebDavNow(auto = false): Promise<bridge.WebDavSyncReport | null> {
  const state = getState();
  const vault = state.vault;
  if (!vault || state.phase !== "ready") return null;
  if (state.webdavBusy) return null;
  const config = webdavConfigFor(settings.webdavConfigs, vault);
  if (!webdavConfigured(config, state.webdavHasPassword)) {
    if (!auto) toast("请先填写并保存 WebDAV 地址、账号和密码");
    return null;
  }
  setState({ webdavBusy: true });
  try {
    await flush();
    const payload = { ...config, lastSyncAt: 0, lastSyncSummary: "", lastSyncError: "" };
    const report = await bridge.webdavSyncNow(vault, payload as unknown as Record<string, unknown>);
    debug("webdav-sync", { auto, vault, report });
    const line = syncReportLine(report);
    await refreshWebDavStatus(vault);
    const nextConfig = {
      ...config,
      lastSyncAt: Date.now(),
      lastSyncSummary: line,
      lastSyncError: "",
    };
    const webdavConfigs = withWebDavConfig(settings.webdavConfigs, vault, nextConfig);
    settings = { ...settings, webdavConfigs };
    setState({ webdavConfigs });
    void saveSettings();
    if (!auto) {
      toast(
        report.uploaded + report.downloaded + report.remoteDeleted + report.localDeleted + report.conflicts === 0
          ? "已是最新，没有需要同步的改动。"
          : `WebDAV 同步完成：${line}`,
      );
    }
    // 远端删了 / 下载了新笔记：刷新文件树与当前打开的文档。
    if (getState().vault === vault) {
      try {
        const tree = await bridge.listDir(vault);
        setState({ tree });
        const active = getState().active;
        if (active && !(await bridge.pathExists(active))) {
          setState({ active: null, tabs: getState().tabs.filter((t) => t.path !== active) });
        }
      } catch (err) {
        debug("webdav-refresh-error", { vault, message: errorMessage(err) });
      }
    }
    return report;
  } catch (err) {
    const message = errorMessage(err);
    debug("webdav-sync-error", { auto, vault, message });
    const nextConfig = { ...config, lastSyncAt: Date.now(), lastSyncError: message };
    const webdavConfigs = withWebDavConfig(settings.webdavConfigs, vault, nextConfig);
    settings = { ...settings, webdavConfigs };
    setState({ webdavConfigs });
    void saveSettings();
    toast(`WebDAV 同步失败：${message}`);
    return null;
  } finally {
    setState({ webdavBusy: false });
    webdavAutoAt = Date.now();
  }
}

/** 断开同步：删密码 + 清台账（不动远端与本地笔记），并清掉该库的配置。 */
export async function disconnectWebDav(vaultPath: string): Promise<void> {
  try {
    await bridge.webdavDisconnect(vaultPath);
    const webdavConfigs = { ...settings.webdavConfigs };
    delete webdavConfigs[vaultPath];
    settings = { ...settings, webdavConfigs };
    setState({ webdavConfigs });
    void saveSettings();
    if (getState().vault === vaultPath) setState({ webdavHasPassword: false, webdavSyncedCount: 0 });
    toast("已断开 WebDAV 同步（远端与本地笔记都没动）。");
  } catch (err) {
    toast(`断开失败：${errorMessage(err)}`);
  }
}

/** 清空台账（不改两端文件，下次同步重新对一遍）。 */
export async function resetWebDavLedger(vaultPath: string): Promise<void> {
  try {
    await bridge.webdavResetLedger(vaultPath);
    if (getState().vault === vaultPath) setState({ webdavSyncedCount: 0 });
    toast("已清空同步台账，下次同步会重新对比两端。");
  } catch (err) {
    toast(`清空台账失败：${errorMessage(err)}`);
  }
}

/** 距上次尝试是否已到自动同步的间隔（给验收用；不触发同步）。 */
export function webdavAutoDue(now = Date.now()): boolean {
  const state = getState();
  if (state.phase !== "ready" || !state.vault || state.webdavBusy) return false;
  const config = webdavConfigFor(settings.webdavConfigs, state.vault);
  if (!webdavConfigured(config, state.webdavHasPassword)) return false;
  return autoSyncDue(webdavAutoAt, now, config.autoMinutes, config.enabled);
}

/** 定时器每次触发时看一眼：当前库开了自动同步、并且距上次尝试已到间隔就同步。 */
export function checkWebDavAutoSync(now = Date.now()): boolean {
  if (!webdavAutoDue(now)) return false;
  webdavAutoAt = now;
  void syncWebDavNow(true);
  return true;
}

/** 验收 / 调试用：把「上次尝试时间」拨到某个时刻（让定时触发的到点判断可测，不必真等）。 */
export function setWebdavAutoAt(ms: number): void {
  webdavAutoAt = ms;
}

/** 启动自动同步的检查定时器（每 15 秒看一次；间隔按分钟配置，误差最多十几秒）。 */
function startWebDavAutoTimer(): void {
  if (webdavAutoTimer !== undefined) return;
  webdavAutoTimer = window.setInterval(() => checkWebDavAutoSync(), 15_000);
}
/* ── 内嵌本机 MCP Server（PLAN §147） ─────────────────── */

/** 打开「MCP Server」对话框并读一次状态。 */
export function openMcpDialog(): void {
  setState({ mcpOpen: true });
  void refreshMcpStatus();
}

/** 关掉「MCP Server」对话框。 */
export function closeMcpDialog(): void {
  setState({ mcpOpen: false });
}

/** 读一次本机 MCP 服务状态（是否在跑、端口、令牌、工具清单）。 */
export async function refreshMcpStatus(): Promise<bridge.McpStatus | null> {
  try {
    const status = await bridge.mcpStatus();
    setState({ mcpStatus: status });
    return status;
  } catch (err) {
    debug("mcp-status-error", { message: errorMessage(err) });
    return null;
  }
}

/** 启动本机 MCP 服务（已在跑则只更新当前库）；不传 vault 就用当前库。 */
export async function startMcpServer(vaultPath?: string | null): Promise<bridge.McpStatus | null> {
  const vault = vaultPath === undefined ? getState().vault : vaultPath;
  setState({ mcpBusy: true });
  try {
    const status = await bridge.mcpStart(vault);
    setState({ mcpStatus: status });
    return status;
  } catch (err) {
    toast(`启动 MCP 服务失败：${errorMessage(err)}`);
    return null;
  } finally {
    setState({ mcpBusy: false });
  }
}

/** 停止本机 MCP 服务（删除发现文件；令牌保留）。 */
export async function stopMcpServer(): Promise<bridge.McpStatus | null> {
  setState({ mcpBusy: true });
  try {
    const status = await bridge.mcpStop();
    setState({ mcpStatus: status });
    return status;
  } catch (err) {
    toast(`停止 MCP 服务失败：${errorMessage(err)}`);
    return null;
  } finally {
    setState({ mcpBusy: false });
  }
}

/** 自检：真实连一次本机端口，initialize + tools/list。 */
export async function selfTestMcp(): Promise<{ ok: boolean; toolsCount: number } | null> {
  setState({ mcpBusy: true });
  try {
    const result = await bridge.mcpSelfTest();
    toast(mcpSelfTestLine(result));
    return result;
  } catch (err) {
    toast(`MCP 自检失败：${errorMessage(err)}`);
    return null;
  } finally {
    setState({ mcpBusy: false });
  }
}

/** 复制 MCP 客户端配置（通用 mcpServers JSON 或 Claude Code 命令），默认读写令牌。 */
export async function copyMcpConfig(
  kind: McpTokenKind = "write",
  format: "json" | "cli" = "json",
): Promise<boolean> {
  const status = getState().mcpStatus ?? (await refreshMcpStatus());
  if (!status || !status.running) {
    toast("MCP 服务还没启动");
    return false;
  }
  const text = format === "cli" ? mcpCliCommand(status, kind) : mcpClientConfig(status, kind);
  try {
    await copyText(text);
    toast(
      format === "cli"
        ? "已复制 Claude Code 命令"
        : `已复制 MCP 客户端配置（${kind === "write" ? "读写" : "只读"}令牌）`,
    );
    return true;
  } catch (err) {
    toast(`复制失败：${errorMessage(err)}`);
    return false;
  }
}
/* ── 社交连接器（PLAN §150） ─────────────────────────── */

/** 打开「社交连接器」对话框。 */
export function openSocialDialog(): void {
  setState({ socialOpen: true });
}

/** 关掉「社交连接器」对话框。 */
export function closeSocialDialog(): void {
  setState({ socialOpen: false });
}

/** 抓取一个社交连接器的公开条目（只读、不登录）；失败 toast 并返回 null。 */
export async function loadSocialFeed(
  platform: string,
  target: string,
  limit = 20,
): Promise<bridge.SocialFeed | null> {
  const error = socialTargetError(platform, target);
  if (error) {
    toast(error);
    return null;
  }
  setState({ socialBusy: true });
  try {
    const feed = await bridge.socialList(platform, target.trim(), limit);
    setState({ socialFeed: feed });
    debug("social-list", { platform, target, count: feed.items.length });
    return feed;
  } catch (err) {
    toast(`抓取失败：${errorMessage(err)}`);
    return null;
  } finally {
    setState({ socialBusy: false });
  }
}

/** 把一条社交条目存成库内笔记（复用 reader_save_clip，落到 `剪藏/社交：<标题>.md`）。 */
export async function saveSocialNote(item: SocialItem): Promise<string | null> {
  const vault = getState().vault;
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  try {
    const article = socialNoteArticle(item);
    const saved = await bridge.readerSaveClip(vault, article, ["社交"]);
    toast(socialSavedMessage(saved.title, saved.chars));
    void refreshTree();
    return saved.path;
  } catch (err) {
    toast(`存为笔记失败：${errorMessage(err)}`);
    return null;
  }
}

/* ── 阅读收件箱（RSS / Atom 订阅 + 网页剪藏，PLAN §110） ── */

/** 打开「阅读收件箱」对话框；可带一个要聚焦的条目 id（从今日简报点「阅读」进来）。 */
export function openReaderDialog(itemId?: string | null): void {
  if (!getState().vault) return;
  setState({ readerOpen: true, readerClipSeed: null, readerOpenItemId: itemId ?? null });
}

/** 打开「摸鱼背单词」小窗（独立 Webview 窗口，PLAN §113）。 */
export async function openVocabWindow(): Promise<void> {
  try {
    await bridge.vocabOpenWindow();
  } catch (e) {
    toast(`无法打开背单词小窗：${e}`);
  }
}

/** 关掉「阅读收件箱」对话框。 */
export function closeReaderDialog(): void {
  setState({ readerOpen: false, readerClipSeed: null, readerOpenItemId: null });
}

/* ── 书架（电子书与 PDF，PLAN §132） ── */

/** 打开「书架」对话框。 */
export function openBooksDialog(): void {
  if (!getState().vault) return;
  setState({ booksOpen: true });
}

/** 关掉「书架」对话框。 */
export function closeBooksDialog(): void {
  setState({ booksOpen: false });
}

/* ── 今日阅读（简报 + 探索目录，PLAN §140） ── */

/** 打开「今日阅读」对话框。 */
export function openBriefingDialog(): void {
  if (!getState().vault) return;
  setState({ briefingOpen: true });
}

/** 关掉「今日阅读」对话框。 */
export function closeBriefingDialog(): void {
  setState({ briefingOpen: false });
}

/* ── Hacker News 精读（PLAN §141） ── */

/** 打开「Hacker News 精读」对话框。 */
export function openHnDialog(): void {
  if (!getState().vault) return;
  setState({ hnOpen: true });
}

/** 关掉「Hacker News 精读」对话框。 */
export function closeHnDialog(): void {
  setState({ hnOpen: false });
}

export interface SubscribeFeedResult {
  state: bridge.ReaderState;
  added: boolean;
  title: string;
}

/**
 * 订阅一个地址（今日阅读的探索目录用）：先看订阅列表里是否已有同一地址
 * （归一后比较，并同时看 siteUrl），再调 `reader_add_feed` 抓取与自动发现。
 * 返回订阅后的状态、是否新增、以及解析出的显示名。
 */
export async function subscribeReaderUrl(url: string): Promise<SubscribeFeedResult> {
  const vault = getState().vault;
  if (!vault) throw new Error("没有打开的库");
  const cleaned = cleanReaderUrl(url).url;
  const before = await bridge.readerState(vault);
  const target = normalizeFeedUrl(cleaned);
  const existed = before.feeds.some(
    (feed) => normalizeFeedUrl(feed.url) === target || normalizeFeedUrl(feed.siteUrl ?? "") === target,
  );
  const next = await bridge.readerAddFeed(vault, cleaned);
  const feed = next.feeds.find(
    (candidate) =>
      normalizeFeedUrl(candidate.url) === target || normalizeFeedUrl(candidate.siteUrl ?? "") === target,
  );
  return {
    state: next,
    added: !existed,
    title: feed ? feedDisplayTitle(feed) : cleaned,
  };
}

/** 刷新当前库的 Git 状态（对话框里的仓库 / 分支 / 改动 / 上次提交）。 */
export async function refreshGitStatus(vault = getState().vault): Promise<void> {
  if (!vault) return;
  try {
    const status = await bridge.gitProbe(vault);
    if (getState().vault === vault) setState({ gitStatus: status });
  } catch (err) {
    if (getState().vault === vault) {
      setState({
        gitStatus: {
          available: false,
          is_repo: false,
          remote: null,
          branch: null,
          dirty: false,
          changed: 0,
          last_hash: null,
          last_subject: null,
          last_time: null,
          unpushed: null,
          error: errorMessage(err),
        },
      });
    }
  }
}

/** 保存一个库的版本管理配置：写进设置文件、重置自动提交计时；返回是否保存。 */
export function setGitConfig(vaultPath: string, raw: GitConfig, options: { quiet?: boolean } = {}): boolean {
  const config = cleanGitConfig(raw);
  const gitConfigs = withGitConfig(settings.gitConfigs, vaultPath, config);
  settings = { ...settings, gitConfigs };
  setState({ gitConfigs });
  void saveSettings();
  gitAutoAt = Date.now();
  if (getState().vault === vaultPath) {
    setState({ gitStatus: null });
    void refreshGitStatus(vaultPath);
  }
  if (!options.quiet) {
    const timer = config.autoMinutes > 0 ? `每 ${config.autoMinutes} 分钟自动提交` : "自动提交已关闭";
    toast(`版本管理设置已保存（分支 ${config.branch}，${timer}）。`);
  }
  debug("git-config", { vault: vaultPath, config });
  return true;
}

/**
 * 提交当前工作空间：先把正在编辑的文档落盘，再让 Rust 侧提交（首次会自动 init / 设远程 / 切分支）。
 * auto=true 表示定时触发，不看按钮。
 */
export async function commitWorkspace(auto = false): Promise<boolean> {
  const state = getState();
  const vault = state.vault;
  if (!vault || state.phase !== "ready") return false;
  if (state.gitBusy) return false;
  // 还没保存过配置、也还没来得及探测仓库时，先探一次，免得第一次「立即提交」丢掉已有的 origin。
  let status = state.gitStatus;
  if (!settings.gitConfigs[vault] && !status) {
    try {
      status = await bridge.gitProbe(vault);
      if (getState().vault === vault) setState({ gitStatus: status });
    } catch {
      /* 探测失败就按默认配置提交 */
    }
  }
  const config = effectiveGitConfig(settings.gitConfigs, vault, status);
  setState({ gitBusy: true });
  try {
    await flush();
    const result = await bridge.gitCommit(
      vault,
      config.remote,
      config.branch,
      gitCommitMessage(Date.now(), auto),
      config.push,
    );
    debug("git-commit", { auto, vault, result });
    if (result.committed && result.push_attempted) {
      if (result.pushed) {
        toast(`已提交并推送 ${result.hash ?? ""}（${result.branch}）`);
      } else {
        toast(`已提交 ${result.hash ?? ""}，但推送失败：${result.push_error ?? "未知错误"}`);
      }
    } else if (result.committed) {
      toast(`已提交 ${result.hash ?? ""}（${result.branch}）`);
    } else if (result.push_attempted) {
      if (result.pushed) toast("没有新改动，已推送到远程仓库。");
      else toast(`没有新改动；推送失败：${result.push_error ?? "未知错误"}`);
    } else {
      toast("没有可提交的改动。");
    }
    await refreshGitStatus(vault);
    return result.committed || result.pushed;
  } catch (err) {
    const message = errorMessage(err);
    debug("git-commit-error", { auto, vault, message });
    toast(`提交失败：${message}`);
    return false;
  } finally {
    setState({ gitBusy: false });
    gitAutoAt = Date.now();
  }
}

/** 定时器每次触发时看一眼：当前库开了自动提交、并且距上次尝试已到间隔就提交。 */
export function checkAutoCommit(now = Date.now()): boolean {
  const state = getState();
  if (state.phase !== "ready" || !state.vault || state.gitBusy) return false;
  const config = effectiveGitConfig(settings.gitConfigs, state.vault, state.gitStatus);
  if (!autoCommitDue(gitAutoAt, now, config.autoMinutes)) return false;
  gitAutoAt = now;
  void commitWorkspace(true);
  return true;
}

/** 启动自动提交的检查定时器（每 15 秒看一次；间隔按分钟配置，误差最多十几秒）。 */
function startGitAutoTimer(): void {
  if (gitAutoTimer !== undefined) return;
  gitAutoTimer = window.setInterval(() => checkAutoCommit(), 15_000);
}

/** 关掉「自定义默认附件目录名」对话框。 */
export function closeAssetsNameDialog(): void {
  setState({ assetsNameOpen: false });
}

/**
 * 设置这个库的默认附件目录名（ArcMD attachmentdir.go:446-456 setAssetsDirName）：
 * 空串 / assets 恢复默认；非法名返回 false 不改；成功写 settings.attachmentNames 并提示。
 */
export function setAttachmentName(vaultPath: string, raw: string): boolean {
  const clean = cleanAssetsDirName(raw);
  if (!clean.ok) return false;
  const attachmentNames = withAttachmentName(getState().attachmentNames, vaultPath, clean.name);
  settings = { ...settings, attachmentNames };
  setState({ attachmentNames });
  void saveSettings();
  toast("默认附件目录名已设为「" + assetsNameFor(attachmentNames, vaultPath) + "」。");
  return true;
}

/** 打开「重命名或合并标签」对话框（ArcMD tags.go:28 openTagRename）。 */
export function openTagRename(tag: string): void {
  const from = normalizeTagInput(tag).toLowerCase();
  if (!from) return;
  setState({ tagRenameFrom: from });
}

/** 关掉「重命名或合并标签」对话框。 */
export function closeTagRenameDialog(): void {
  setState({ tagRenameFrom: null });
}

/**
 * 重命名或合并标签（ArcMD tags.go:44-139 renameTag）：全库把 #from 与 #from/… 子标签
 * 改成 #to 与 #to/…；只改正文里的标签与 frontmatter 的 tags 条目，代码中的不变。
 * 返回改了几篇文档。
 */
export async function renameTagEverywhere(fromRaw: string, toRaw: string): Promise<number> {
  const from = normalizeTagInput(fromRaw).toLowerCase();
  const to = normalizeTagInput(toRaw).toLowerCase();
  if (!from || !validTagName(to) || from === to) return 0;
  const { vault } = getState();
  if (!vault) return 0;
  const merging = getState().tags.some((tag) => tag.tag.toLowerCase() === to);
  await flush();
  // 候选文档：索引里名字是 from 或 from/… 的标签各搜一遍（tag: 是精确匹配，子标签得逐个来），
  // 比把全库笔记一篇篇读过来省得多。
  const names = new Set<string>();
  for (const tag of getState().tags) {
    const lower = tag.tag.toLowerCase();
    if (lower === from || lower.startsWith(from + "/")) names.add(tag.tag);
  }
  const paths = new Set<string>();
  for (const name of names) {
    const found = await quiet(bridge.searchNotes(`tag:${name}`, 100000));
    for (const hit of found?.hits ?? []) paths.add(hit.path);
  }
  let changed = 0;
  const changedFiles: ReplacedFile[] = [];
  for (const path of paths) {
    const file = await quiet(bridge.readTextFile(path));
    if (!file) continue;
    const result = renameTags(file.content, from, to);
    if (!result.changed) continue;
    try {
      await bridge.writeTextFile(path, result.text, file.bom, file.crlf);
    } catch {
      continue;
    }
    changedFiles.push({ path, before: file.content, after: result.text, bom: file.bom, crlf: file.crlf });
    touchSelf(path);
    if (loadedPath !== null && samePath(loadedPath, path)) {
      // 与 rewriteLinksAfterMove 同法：先记成「已保存」，避免 onMarkdown 又把旧内容存一遍。
      lastSaved = result.text;
      dirty = false;
      markTabDirty(path, false);
      if (editor) await editor.setMarkdown(result.text);
      markSaved();
    }
    void quiet(bridge.indexUpsert(path, result.text));
    changed += 1;
  }
  if (changed > 0) {
    // 撤销：把这次改过的文件记下来（ArcMD tags.go:166 的 offerUndo → undoReplace）。
    lastReplaced = changedFiles;
    void refreshIndexData();
  }
  if (changed === 0) {
    toast(`没有文档使用 #${from}。`);
    return changed;
  }
  toast(`${merging ? "已合并到" : "已重命名"} #${to}，共 ${changed} 篇文档`, {
    label: "撤销",
    run: () => void undoReplaceAll(),
  });
  return changed;
}

export async function renameNode(
  path: string,
  rawName: string,
): Promise<boolean> {
  const node = findNode(getState().tree, path);
  if (!node) {
    setState({ renaming: null });
    return true;
  }
  const name = node.isDir ? rawName.trim() : ensureMd(rawName.trim());
  const problem = validateName(name);
  if (problem) {
    toast(problem);
    return false;
  }
  if (name === node.name) {
    setState({ renaming: null });
    return true;
  }

  const to = join(dirname(path), name);
  try {
    await bridge.renamePath(path, to);
  } catch (err) {
    toast(errorMessage(err));
    return false;
  }
  applyPathChange(path, to, node.isDir);

  if (node.isDir) await refreshTree();
  else await refreshDir(dirname(path));
  return true;
}

/** Markdown 里的图片和链接：`![alt](src "title")`、`[text](href)`。 */
const MARKDOWN_TARGET = /(!?\[[^\]]*\]\()\s*<?([^)\s>]+)>?(\s+"[^"]*")?(\))/g;

/** 笔记搬家后，把相对路径的图片/链接改成相对新位置的路径；改不了返回 null。 */
async function relocateTarget(
  target: string,
  fromDir: string,
  toDir: string,
): Promise<string | null> {
  if (
    !target ||
    target.startsWith("#") ||
    target.startsWith("/") ||
    /^[a-z][a-z0-9+.-]*:/i.test(target)
  ) {
    return null;
  }
  const hash = target.indexOf("#");
  const pathPart = hash >= 0 ? target.slice(0, hash) : target;
  if (!pathPart) return null;
  const abs = resolveRelative(join(fromDir, "x.md"), pathPart);
  if (!abs || !(await bridge.pathExists(abs))) return null;
  const rel = relativeFrom(toDir, abs)?.replace(/\\/g, "/");
  if (!rel) return null;
  const normalize = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  if (normalize(rel) === normalize(pathPart)) return null;
  return hash >= 0 ? rel + target.slice(hash) : rel;
}

/**
 * 笔记从 fromPath 搬到 toPath 之后，把正文里的相对图片/链接改成相对新位置。
 *
 * 只处理能落到实际文件上的相对路径：外链、锚点、`/` 开头的路径都不动。
 */
async function relocateLinks(
  markdown: string,
  fromPath: string,
  toPath: string,
): Promise<string> {
  if (!markdown.includes("](")) return markdown;
  const fromDir = dirname(fromPath);
  const toDir = dirname(toPath);
  let out = "";
  let last = 0;
  for (const match of markdown.matchAll(MARKDOWN_TARGET)) {
    const [whole, open, target, title = "", close] = match;
    const index = match.index ?? 0;
    out += markdown.slice(last, index);
    last = index + whole.length;
    const next = await relocateTarget(target, fromDir, toDir);
    out += next ? `${open}${next}${title}${close}` : whole;
  }
  return out + markdown.slice(last);
}

/** 同名时补的序号：`笔记.md` → `笔记 (2).md`。 */
function suffixedName(name: string, index: number, isDir: boolean): string {
  const dot = isDir ? -1 : name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem} (${index})${ext}`;
}

/**
 * 笔记搬家后修正文里的相对路径。
 *
 * 开着的时候走编辑器内容（先落盘再改），改完把编辑器也换成新内容，避免下次保存
 * 又把旧路径写回去。失败就算了，不能因为改链接把搬家本身搅黄。
 */
async function rewriteLinksAfterMove(from: string, to: string): Promise<void> {
  const open = loadedPath !== null && samePath(loadedPath, to);
  try {
    if (open) await flush();
    const source = open
      ? { content: readMarkdown(), bom: loadedBom, crlf: loadedCrlf }
      : await bridge.readTextFile(to);
    const next = await relocateLinks(source.content, from, to);
    if (next === source.content) return;
    await bridge.writeTextFile(to, next, source.bom, source.crlf);
    touchSelf(to);
    if (open) {
      // 先记成「已保存」，避免 onMarkdown 把它当成一次改动再存一遍。
      lastSaved = next;
      dirty = false;
      markTabDirty(to, false);
      await editor?.setMarkdown(next);
      markSaved();
    } else {
      void quiet(bridge.indexUpsert(to, next));
    }
  } catch {
    /* 改链接失败不影响搬家结果 */
  }
}

/**
 * 把笔记或文件夹搬到另一个文件夹里（文件树拖拽用）。
 *
 * 目标里已有同名项时不覆盖：自动补「 (2)」这样的序号。
 * 返回 false 表示没搬——目标就是当前目录、目标在它自己里面、或搬运失败。
 */
export async function moveNode(
  path: string,
  targetDir: string,
): Promise<boolean> {
  const { vault, tree } = getState();
  const node = findNode(tree, path);
  if (!vault || !node) return false;
  if (!isWithin(vault, targetDir)) return false;
  const from = dirname(path);
  if (samePath(from, targetDir)) return false;
  if (node.isDir && isWithin(path, targetDir)) {
    toast("不能把文件夹移到它自己里面");
    return false;
  }
  if (!samePath(targetDir, vault) && !findNode(tree, targetDir)?.isDir) {
    return false;
  }

  let to = join(targetDir, node.name);
  for (let index = 2; await bridge.pathExists(to); index += 1) {
    if (index > MOVE_SUFFIX_LIMIT) {
      toast("目标文件夹里同名项太多，换个文件夹试试");
      return false;
    }
    to = join(targetDir, suffixedName(node.name, index, node.isDir));
  }

  // 目录搬走后要把它已经加载的子树接回去，先留一份。
  const loadedChildren = node.children;
  try {
    await bridge.renamePath(path, to);
  } catch (err) {
    toast(errorMessage(err));
    return false;
  }

  applyPathChange(path, to, node.isDir);
  setState((s) => ({ tree: pruneTree(s.tree, to) }));

  // 笔记里的相对图片/链接要跟着改，否则搬走后图片全裂。
  if (!node.isDir) await rewriteLinksAfterMove(path, to);

  // 目标文件夹展开，搬过去的东西才看得见。
  if (!getState().expanded.includes(targetDir)) {
    setState((s) => ({ expanded: [...s.expanded, targetDir] }));
  }
  await refreshDir(targetDir);
  if (node.isDir && loadedChildren) {
    setState((s) => ({
      tree: mapTree(s.tree, to, (n) => ({ ...n, children: loadedChildren })),
    }));
  }
  if (!samePath(from, targetDir)) await refreshDir(from);
  return true;
}

export async function deleteNode(path: string): Promise<void> {
  const node = findNode(getState().tree, path);
  if (!node) return;
  const ok = await confirmDialog({
    title: node.isDir ? "删除文件夹" : "删除笔记",
    message: `确定删除「${node.name}」吗？${
      node.isDir ? "文件夹里的所有内容都会一起删除。" : ""
    }删除后可在「最近删除」里恢复（保留 30 天）。`,
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  const vault = getState().vault;
  if (!vault) return;

  const docDeleted = loadedPath !== null && isWithin(path, loadedPath);
  if (docDeleted) {
    await flush();
    // 之后不能再写回这个路径，否则会把删掉的文件重新建出来。
    loadedPath = null;
    dirty = false;
    lastSaved = "";
  }

  try {
    await bridge.trashDelete(vault, path);
  } catch (err) {
    toast(errorMessage(err));
    if (docDeleted) await syncDoc();
    return;
  }
  touchSelf(path);
  if (getState().memoryStatus) {
    const gone = getState().notes.filter((note) => isWithin(path, note.path));
    for (const note of gone) void quiet(memory.memoryForget(note.path));
    if (node.isDir || gone.length === 0) void quiet(memory.memoryForget(path));
  }
  setState((s) => {
    const tabs = s.tabs.filter((t) => !isWithin(path, t.path));
    let active = s.active;
    if (active !== null && isWithin(path, active)) {
      const index = s.tabs.findIndex((t) => t.path === active);
      active = (tabs[index] ?? tabs[index - 1])?.path ?? null;
    }
    return {
      tree: pruneTree(s.tree, path),
      expanded: s.expanded.filter((p) => !isWithin(path, p)),
      tabs,
      active,
      docPath: docDeleted ? null : s.docPath,
    };
  });
  await syncDoc();
}

/* ── 最近删除 ─────────────────────────────────────────────── */

/** 打开「最近删除」并刷新列表（ArcMD library.go:982-1160 的 libTrash 页）。 */
export function openTrash(): void {
  setState({ trashOpen: true });
  void refreshTrash();
}

export function closeTrash(): void {
  setState({ trashOpen: false });
}

/** 读库内 .kn/trash 的条目（过期 30 天的由 Rust 顺手清掉）。 */
export async function refreshTrash(): Promise<void> {
  const { vault } = getState();
  if (!vault) return;
  try {
    const trashItems = await bridge.trashList(vault);
    setState({ trashItems });
  } catch (err) {
    toast(`无法读取最近删除：${errorMessage(err)}`);
  }
}

/** 把一条放回原处（同名时 Rust 会编号，回的是最终相对路径）。 */
export async function restoreTrashItem(id: string): Promise<void> {
  const { vault, trashItems } = getState();
  if (!vault) return;
  const name = trashItems.find((item) => item.id === id)?.name ?? "";
  try {
    const rel = await bridge.trashRestore(vault, id);
    await refreshTrash();
    await refreshTree();
    await refreshIndexData();
    toast(`已恢复「${name || rel}」到 ${rel}`);
  } catch (err) {
    toast(errorMessage(err));
    await refreshTrash();
  }
}

/** 彻底删掉一条（先确认——回收站里的副本是唯一的一份）。 */
export async function purgeTrashItem(id: string): Promise<void> {
  const { vault, trashItems } = getState();
  if (!vault) return;
  const item = trashItems.find((entry) => entry.id === id);
  if (!item) return;
  const ok = await confirmDialog({
    title: "彻底删除",
    message: `确定彻底删除「${item.name}」吗？此操作无法撤销。`,
    confirmText: "彻底删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await bridge.trashPurge(vault, id);
    await refreshTrash();
  } catch (err) {
    toast(errorMessage(err));
    await refreshTrash();
  }
}

/* ── 清理未引用附件（ArcMD attachments_cleanup.go:334-600） ── */

/** 字节数写成「820 B」「12.3 KB」「1.25 MB」（ArcMD attachments_cleanup.go:404-413 formatAttachmentBytes）。 */
export function formatAttachmentBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function closeAttachmentCleanup(): void {
  setState({ cleanupOpen: false, cleanupItems: [] });
}

/**
 * 打开「清理未引用附件」并扫描（ArcMD attachments_cleanup.go:386-402 openAttachmentCleanup
 * / :334-384 scanUnusedAttachments）：没有未引用附件就直接提示，不弹空对话框。
 */
export async function openAttachmentCleanup(): Promise<void> {
  const { vault, spaceNames } = getState();
  if (!vault) return;
  let items: bridge.UnusedAttachment[];
  try {
    items = await bridge.unusedAttachments(vault, assetsNameFor(getState().attachmentNames, getState().vault));
  } catch (err) {
    toast(`无法扫描未引用附件：${errorMessage(err)}`);
    return;
  }
  if (items.length === 0) {
    toast(`空间「${spaceDisplayName(vault, spaceNames)}」没有未引用的附件。`);
    return;
  }
  setState({ cleanupOpen: true, cleanupItems: items });
}

/** 把选中的未引用附件移进「最近删除」（ArcMD attachments_cleanup.go:448-508 runAttachmentCleanup）。 */
export async function trashUnusedAttachments(rels: string[]): Promise<void> {
  const { vault, cleanupItems } = getState();
  if (!vault || rels.length === 0) return;
  const wanted = new Set(rels);
  let trashed = 0;
  let freed = 0;
  let failed = 0;
  const trashedRels: string[] = [];
  for (const item of cleanupItems) {
    if (!wanted.has(item.rel)) continue;
    try {
      await bridge.trashDelete(vault, join(vault, item.rel));
      trashed += 1;
      freed += item.size;
      trashedRels.push(item.rel);
    } catch {
      failed += 1;
    }
  }
  if (trashedRels.length > 0) {
    // 清掉后把变空的附件祖先目录一层层收掉（ArcMD attachments_cleanup.go:418-445、:485-497）。
    await bridge
      .pruneEmptyAttachmentDirs(vault, trashedRels, assetsNameFor(getState().attachmentNames, vault))
      .catch(() => []);
  }
  setState({ cleanupOpen: false, cleanupItems: [] });
  await refreshTrash();
  await refreshTree();
  await refreshIndexData();
  const size = formatAttachmentBytes(freed);
  if (trashed > 0 && failed > 0) toast(`已清理 ${trashed} 个未引用附件（释放 ${size}），另有 ${failed} 个失败。`);
  else if (trashed > 0) toast(`已清理 ${trashed} 个未引用附件（释放 ${size}），可在「最近删除」中恢复。`);
  else toast("清理未引用附件失败，请检查文件权限。");
}

/* ── 标签页 ─────────────────────────────────────────────── */

export function openFile(path: string): void {
  rememberTab(path);
  setState((s) => ({
    tabs: s.tabs.some((t) => t.path === path)
      ? s.tabs
      : [...s.tabs, makeTab(path)],
    active: path,
  }));
}

/**
 * 打开一篇笔记、等它载入完，然后把焦点交给编辑器。
 * 新建、点文件树、点标签页、跟链接之后都走这里：不点编辑区也能直接打字。
 */
export async function openFileAndFocus(path: string): Promise<void> {
  openFile(path);
  await syncDoc();
  if (getState().active === path) focusEditor();
}

export function closeTab(path: string): void {
  if (getState().externalConflict?.path === path) {
    toast("请先解决这篇笔记的外部修改冲突");
    return;
  }
  setState((s) => {
    const index = s.tabs.findIndex((t) => t.path === path);
    if (index < 0) return {};
    const tabs = s.tabs.filter((t) => t.path !== path);
    const active =
      s.active === path
        ? ((tabs[index] ?? tabs[index - 1])?.path ?? null)
        : s.active;
    return { tabs, active };
  });
}

function cycleTab(delta: number): void {
  const { tabs, active } = getState();
  if (tabs.length < 2 || !active) return;
  const index = tabs.findIndex((t) => t.path === active);
  const next = tabs[(index + delta + tabs.length) % tabs.length];
  openFile(next.path);
}

export function newNote(): void {
  const { vault, active } = getState();
  if (!vault) return;
  // 侧栏收起时没有行内输入框可画：先展开侧栏，否则 Ctrl+N / 命令面板按了像没反应。
  if (!getState().sidebarOpen) setState({ sidebarOpen: true });
  // 文件树里选中了目录/笔记就建在那儿，否则沿用「当前笔记旁边」的老习惯。
  void beginCreate(createParent() ?? (active ? dirname(active) : vault), "note");
}

export async function createNoteWithTitle(rawTitle: string): Promise<void> {
  const { vault, active } = getState();
  const title = rawTitle.trim();
  if (!vault || !title || validateName(ensureMd(title))) {
    toast("请输入有效的笔记标题");
    return;
  }
  // 和 Ctrl+N 一致：选中了目录就建在那儿。
  const path = join(createParent() ?? (active ? dirname(active) : vault), ensureMd(title));
  if (await bridge.pathExists(path)) {
    await openFileAndFocus(path);
    return;
  }
  try {
    await bridge.createFile(path, "");
    touchSelf(path);
    await refreshTree();
    await openFileAndFocus(path);
  } catch (err) {
    toast(`无法新建笔记：${errorMessage(err)}`);
  }
}

export async function createDailyNote(): Promise<void> {
  const { vault } = getState();
  if (!vault) return;
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const folder = join(vault, "Daily");
  try {
    if (!(await bridge.pathExists(folder))) await bridge.createDir(folder);
    const path = join(folder, `${day}.md`);
    if (!(await bridge.pathExists(path))) {
      const content = (await readTemplate("daily"))
        .replace(/\{\{date\}\}/g, day)
        .replace(/\{\{time\}\}/g, new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      await bridge.createFile(path, content);
      touchSelf(path);
      await refreshTree();
    }
    openFile(path);
    await syncDoc();
    focusEditor();
  } catch (err) {
    toast(`无法打开每日笔记：${errorMessage(err)}`);
  }
}

export async function createNoteFromTemplate(): Promise<void> {
  const { vault, active } = getState();
  if (!vault) return;
  const folder = join(vault, "Templates");
  let templates: bridge.DirEntry[] = [];
  try {
    if (await bridge.pathExists(folder)) templates = (await bridge.listDir(folder)).filter((entry) => !entry.isDir);
  } catch (err) {
    toast(`无法读取模板：${errorMessage(err)}`);
    return;
  }
  if (!templates.length) {
    toast("还没有模板：把 Markdown 模板放进 Templates 文件夹");
    return;
  }
  const chosen = await promptDialog({
    title: "从模板新建",
    label: `模板名称：${templates.map((item) => stripExt(item.name)).join("、")}`,
    defaultValue: stripExt(templates[0].name),
    confirmText: "继续",
  });
  if (!chosen) return;
  const template = templates.find((item) => stripExt(item.name).toLocaleLowerCase() === chosen.trim().toLocaleLowerCase());
  if (!template) {
    toast("没有这个模板名称");
    return;
  }
  const title = await promptDialog({ title: "新建笔记", label: "笔记名称", defaultValue: stripExt(template.name), confirmText: "创建", validate: validateName });
  if (!title) return;
  const path = join(active ? dirname(active) : vault, ensureMd(title.trim()));
  if (await bridge.pathExists(path)) {
    toast("同名笔记已存在");
    return;
  }
  try {
    const content = (await bridge.readTextFile(template.path)).content
      .replace(/\{\{title\}\}/g, title.trim())
      .replace(/\{\{date\}\}/g, new Date().toLocaleDateString("sv-SE"));
    await bridge.createFile(path, content);
    touchSelf(path);
    await refreshTree();
    openFile(path);
    await syncDoc();
  } catch (err) {
    toast(`从模板新建失败：${errorMessage(err)}`);
  }
}

export async function createNoteFromTitlePrompt(): Promise<void> {
  const title = await promptDialog({
    title: "新建笔记",
    label: "笔记标题",
    defaultValue: "未命名",
    confirmText: "创建",
    validate: validateName,
  });
  if (title) await createNoteWithTitle(title);
}

export interface AiPromptTemplate {
  name: string;
  prompt: string;
}

export async function listAiPromptTemplates(): Promise<AiPromptTemplate[]> {
  const { vault } = getState();
  if (!vault) return [];
  const folder = join(join(vault, "Templates"), "AI");
  try {
    if (!(await bridge.pathExists(folder))) return [];
    const entries = (await bridge.listDir(folder)).filter((entry) => !entry.isDir);
    return await Promise.all(entries.map(async (entry) => ({
      name: stripExt(entry.name),
      prompt: (await bridge.readTextFile(entry.path)).content.trim(),
    })));
  } catch (err) {
    toast(`无法读取 AI 提示词模板：${errorMessage(err)}`);
    return [];
  }
}

export async function createAiPromptTemplate(): Promise<AiPromptTemplate | null> {
  const { vault } = getState();
  if (!vault) return null;
  const name = await promptDialog({ title: "新建 AI 提示词模板", label: "模板名称", confirmText: "下一步", validate: validateName });
  if (!name) return null;
  const normalizedName = name.trim();
  const folder = join(join(vault, "Templates"), "AI");
  try {
    if (await bridge.pathExists(join(folder, `${normalizedName}.md`))) {
      toast("同名 AI 提示词模板已存在");
      return null;
    }
  } catch (err) {
    toast(`检查 AI 提示词模板失败：${errorMessage(err)}`);
    return null;
  }
  const prompt = await promptDialog({ title: `设置「${normalizedName}」的提示词`, label: "提示词内容（选择内容会自动作为上下文）", defaultValue: "请把选中的内容整理成清晰的要点。", confirmText: "保存模板", multiline: true, validate: (value) => value.trim() ? null : "提示词不能为空" });
  if (!prompt?.trim()) return null;
  try {
    await bridge.createDir(folder).catch(() => undefined);
    await bridge.createFile(join(folder, `${normalizedName}.md`), `${prompt.trim()}\n`);
    return { name: normalizedName, prompt: prompt.trim() };
  } catch (err) {
    toast(`保存 AI 提示词模板失败：${errorMessage(err)}`);
    return null;
  }
}

async function readTemplate(name: string): Promise<string> {
  const { vault } = getState();
  if (!vault) return "# {{title}}\n\n";
  const path = join(join(vault, "Templates"), `${name}.md`);
  if (await bridge.pathExists(path)) return (await bridge.readTextFile(path)).content;
  if (name === "daily") return "---\ntitle: {{date}}\ntags: [daily]\n---\n\n# {{date}}\n\n## 今日重点\n\n- \n\n## 随手记录\n\n\n## 回顾\n\n";
  return "# {{title}}\n\n";
}

export async function exportCurrentNote(format: "html" | "pdf"): Promise<void> {
  const path = getState().docPath;
  if (!path || !editor) {
    toast("先打开一篇笔记再导出");
    return;
  }
  const print = format === "pdf" ? window.open("", "kn-export", "width=1000,height=800") : null;
  if (format === "pdf" && !print) {
    toast("无法打开导出预览，请允许弹出窗口");
    return;
  }
  await flush();
  const rendered = await exportRenderedNote(path);
  if (rendered === null) {
    print?.close();
    toast("无法读取排版内容，请稍后重试");
    return;
  }
  if (format === "html") {
    const output = await pickSavePath({
      title: "导出 HTML",
      defaultPath: path.replace(/\.(md|markdown)$/i, ".html"),
      filters: [{ name: "HTML", extensions: ["html"] }],
    });
    if (!output) return;
    const html = htmlDocument(basename(path), rendered);
    try {
      await bridge.writeTextFile(output, html, false, false);
      toast("HTML 已导出");
    } catch (err) {
      toast(`HTML 导出失败：${errorMessage(err)}`);
    }
    return;
  }
  print!.document.write(htmlDocument(basename(path), rendered, true));
  print!.document.close();
}

async function exportRenderedNote(path: string): Promise<string | null> {
  const root = document.querySelector<HTMLElement>("#kn-editor .ProseMirror");
  if (!root) return null;
  const originalNodes = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  const content = root.cloneNode(true) as HTMLElement;
  const clonedNodes = [content, ...Array.from(content.querySelectorAll<HTMLElement>("*"))];
  const computedProperties = [
    "display", "position", "top", "right", "bottom", "left", "vertical-align",
    "width", "height", "min-width", "min-height", "max-width", "max-height",
    "margin-top", "margin-right", "margin-bottom", "margin-left",
    "padding-top", "padding-right", "padding-bottom", "padding-left",
    "border", "border-radius", "border-collapse", "border-spacing",
    "color", "background-color", "font-family", "font-size", "font-style",
    "font-weight", "line-height", "text-align", "text-decoration", "white-space",
    "opacity", "overflow", "transform", "float", "list-style-type",
  ];
  clonedNodes.forEach((node, index) => {
    const source = originalNodes[index];
    node.removeAttribute("style");
    if (!source) return;
    const computed = getComputedStyle(source);
    for (const property of computedProperties) {
      const value = computed.getPropertyValue(property);
      if (value && !/url\s*\(|expression\s*\(/i.test(value)) node.style.setProperty(property, value);
    }
  });
  content.querySelectorAll("script, style, link, meta, base, iframe, object, embed, form, button, input, textarea, select").forEach((node) => node.remove());
  content.querySelectorAll("*").forEach((node) => {
    for (const attribute of Array.from(node.attributes)) {
      if (/^on/i.test(attribute.name) || attribute.name === "contenteditable" || (attribute.name.startsWith("data-") && attribute.name !== "data-kn-src") || attribute.name.startsWith("aria-") || attribute.name === "tabindex" || attribute.name === "target") {
        node.removeAttribute(attribute.name);
      }
    }
    const href = node.getAttribute("href");
    if (href && /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^(https?:|mailto:|tel:)/i.test(href)) {
      node.removeAttribute("href");
    }
    const src = node.getAttribute("src");
    if (src && /^[a-z][a-z0-9+.-]*:/i.test(src) && !/^(https?:|data:image\/(png|jpeg|gif|webp|bmp|avif);base64,)/i.test(src)) {
      node.removeAttribute("src");
    }
  });
  for (const image of Array.from(content.querySelectorAll("img"))) {
    const original = image.dataset.knSrc ?? image.getAttribute("src") ?? "";
    const absolute = resolveRelative(path, decodeImagePath(original));
    if (!absolute) continue;
    try {
      const bytes = await bridge.readBinaryFile(absolute);
      image.setAttribute("src", `data:${imageMime(absolute)};base64,${bytesToBase64(bytes)}`);
    } catch {
      image.removeAttribute("src");
      image.setAttribute("alt", `${image.alt || "图片"}（文件无法读取）`);
    }
    delete image.dataset.knSrc;
  }
  return content.innerHTML;
}

function imageMime(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase();
  return ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml", avif: "image/avif" } as Record<string, string>)[extension ?? ""] ?? "application/octet-stream";
}

function bytesToBase64(bytes: number[]): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.slice(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function htmlDocument(title: string, content: string, print = false): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>*,*::before,*::after{box-sizing:border-box}body{max-width:860px;margin:48px auto;padding:0 24px;font:16px/1.8 system-ui,"Microsoft YaHei",sans-serif;color:#222}h1,h2,h3,h4,h5,h6{line-height:1.35;margin:1.5em 0 .6em}p{margin:.75em 0}blockquote{margin:1em 0;padding:.15em 1em;border-left:3px solid #8aa5bd;color:#555;background:#f7f9fb}pre{padding:14px 16px;background:#f5f5f5;border-radius:6px;overflow:auto;line-height:1.55}code{font-family:Consolas,"Cascadia Code",monospace;background:#f5f5f5;padding:.12em .3em;border-radius:3px}pre code{padding:0;background:none}img{max-width:100%;height:auto}table{width:100%;border-collapse:collapse;margin:1em 0}td,th{border:1px solid #d5d9de;padding:6px 10px;text-align:left}th{background:#f5f7f9}hr{border:0;border-top:1px solid #ddd;margin:2em 0}.kn-wikilink{color:#2866a0}.kn-tag{color:#2866a0;background:#eef5fa;border-radius:3px;padding:0 2px}.kn-frontmatter{padding:10px 14px;border:1px solid #ddd;border-radius:6px;background:#fafafa;margin-bottom:24px}.kn-frontmatter code{white-space:pre-wrap}@media print{body{max-width:none;margin:0;padding:0;color:#000}a{color:inherit;text-decoration:none}pre,blockquote,table,img{break-inside:avoid}h1,h2,h3{break-after:avoid}@page{margin:18mm}}</style></head><body>${content}${print ? "<script>window.onload=()=>window.print()</script>" : ""}</body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export function toggleRight(): void {
  setState((s) => ({ rightOpen: !s.rightOpen, rightPeek: false }));
}

/** 主区左边的大纲列：固定在写作区旁，不占右侧记忆/反向链接面板的位置。 */
export function toggleOutline(): void {
  setState((s) => ({ outlineOpen: !s.outlineOpen }));
}

export async function openGraph(): Promise<void> {
  const vault = getState().vault;
  if (!vault) {
    toast("先打开一个库，再查看关系图谱");
    return;
  }
  const requestId = ++graphRequestId;
  if (graphQueryTimer !== undefined) window.clearTimeout(graphQueryTimer);
  graphQueryTimer = undefined;
  setState({ graphOpen: true, graphLoading: true, graphQuery: "", graphData: null, graphDataQuery: "" });
  const data = await quiet(bridge.graphData());
  if (!getState().graphOpen || requestId !== graphRequestId || getState().vault !== vault) return;
  if (!data) {
    setState({ graphLoading: false });
    toast("关系图谱加载失败，请检查索引状态");
    return;
  }
  setState({ graphData: data, graphDataQuery: "", graphLoading: false });
}

export function closeGraph(): void {
  graphRequestId += 1;
  if (graphQueryTimer !== undefined) window.clearTimeout(graphQueryTimer);
  graphQueryTimer = undefined;
  setState({ graphOpen: false });
}

export function setGraphQuery(query: string): void {
  setState({ graphQuery: query });
  if (!getState().graphOpen) return;
  if (graphQueryTimer !== undefined) window.clearTimeout(graphQueryTimer);
  graphQueryTimer = window.setTimeout(() => {
    graphQueryTimer = undefined;
    void refreshGraphData();
  }, 180);
}

async function refreshGraphData(): Promise<void> {
  const { graphOpen, graphQuery, vault } = getState();
  if (!graphOpen || !vault) return;
  const requestId = ++graphRequestId;
  const data = await quiet(bridge.graphData(graphQuery));
  if (requestId !== graphRequestId) return;
  const current = getState();
  if (!data) {
    if (current.graphOpen && current.vault === vault && current.graphQuery === graphQuery) {
      setState({ graphQuery: current.graphDataQuery, graphLoading: false });
      toast("图谱搜索失败，已保留上一次的结果");
    }
    return;
  }
  if (current.graphOpen && current.vault === vault && current.graphQuery === graphQuery) {
    setState({ graphData: data, graphDataQuery: graphQuery, graphLoading: false });
  }
}

export async function openGraphNote(path: string): Promise<void> {
  closeGraph();
  openFile(path);
  await syncDoc();
  focusEditor();
}

/** 把当前的主题模式、强调色、正文排版和系统状态落到页面上。 */
function applyCurrentTheme(): void {
  const now = new Date();
  // 主题跟随系统 + 太阳周期开启时，纸色明暗按 ArcMD 的 Sun Paper Dark 走（20:05–05:12 深色纸）。
  const sunCycle =
    settings.theme === "system" && settings.space.timeGradient && settings.space.colors.length > 0;
  const dark = sunCycle ? sunPaperDark(now) : resolveDark(settings.theme, systemDark);
  applyTheme(dark, settings.accent);
  applySpaceTheme(settings.space, dark, now);
  applyDocStyle(settings.docStyle);
  applyGlass();
  syncSunTimer();
  setState({
    dark,
    themeMode: settings.theme,
    accent: settings.accent,
    space: settings.space,
    docStyle: settings.docStyle,
  });
  editor?.setDark(dark);
  // 窗口的云母底色也要跟着换：界面的面板是半透明的，底色不换的话深色下会发灰。
  void getCurrentWindow()
    .setTheme(dark ? "dark" : "light")
    .catch(() => {
      /* 个别 Windows 版本不支持改窗口主题，只影响底色 */
    });
}

/**
 * 时间梯度只在「有洗色 + 开了太阳渐变」时需要一个定时器；
 * 每 10 分钟重算一次就够了（钟点变了才看得出来），不必每分钟动一次 DOM。
 */
function syncSunTimer(): void {
  const wanted = settings.space.timeGradient && settings.space.colors.length > 0;
  if (wanted && sunTimer === undefined) {
    sunKey = new Date().getHours() * 60 + new Date().getMinutes();
    sunTimer = window.setInterval(() => {
      const now = new Date();
      const key = now.getHours() * 60 + now.getMinutes();
      if (key === sunKey) return;
      sunKey = key;
      // Sun Cycle 每过一分钟重算一次（天光插值 + 纸色在 20:05 / 05:12 翻面）。
      applyCurrentTheme();
    }, 30 * 1000);
  } else if (!wanted && sunTimer !== undefined) {
    window.clearInterval(sunTimer);
    sunTimer = undefined;
  }
}

/** 启动时调用一次；之后系统主题变化只在「跟随系统」时生效。 */
function initTheme(): void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  systemDark = media.matches;
  applyCurrentTheme();
  media.addEventListener("change", (event) => {
    systemDark = event.matches;
    if (settings.theme === "system") applyCurrentTheme();
  });
}

export function setThemeMode(theme: ThemeMode): void {
  if (settings.theme === theme) return;
  settings = { ...settings, theme };
  applyCurrentTheme();
  void saveSettings();
}

export function setAccent(accent: Accent): void {
  if (settings.accent === accent) return;
  settings = { ...settings, accent };
  applyCurrentTheme();
  void saveSettings();
}

/** 空间主题：改哪一项就传哪一项（颜色数组、浓度、颗粒、时间梯度）。 */
export function setSpace(patch: Partial<SpaceTheme>): void {
  const next = clampSpaceTheme({ ...settings.space, ...patch });
  if (
    next.colors.join(",") === settings.space.colors.join(",") &&
    next.intensity === settings.space.intensity &&
    next.noise === settings.space.noise &&
    next.timeGradient === settings.space.timeGradient
  ) {
    return;
  }
  settings = { ...settings, space: next };
  applyCurrentTheme();
  void saveSettings();
}

/** 正文排版：改哪一项就传哪一项（字号、行距、正文字重、标题字重、表格对齐）。 */
export function setDocStyle(patch: Partial<DocStyle>): void {
  const next = clampDocStyle({ ...settings.docStyle, ...patch });
  // 逐字段比：加了新字段（表头字重、纸色）却忘了比，改那两项会被这里吞掉。
  const unchanged = (Object.keys(next) as (keyof DocStyle)[]).every(
    (key) => next[key] === settings.docStyle[key],
  );
  if (unchanged) return;
  settings = { ...settings, docStyle: next };
  // 排版只用 CSS 变量，跟深浅色无关，所以不必整条 applyCurrentTheme 重跑一遍。
  applyDocStyle(next);
  setState({ docStyle: next });
  void saveSettings();
}

/** 玻璃窗口：窗口本身是 transparent + mica，这里只切一个根节点上的类名（见 PLAN §51）。 */
export function applyGlass(): void {
  document.documentElement.classList.toggle("kn-glass", settings.glass);
}

/** 开关玻璃窗口：外观面板里的复选框调它，默认开。 */
export function setGlass(next: boolean): void {
  if (settings.glass === next) return;
  settings = { ...settings, glass: next };
  applyGlass();
  setState({ glass: next });
  void saveSettings();
}

/* ── §49 步骤②：标题栏的 ← → 历史与首页 ─────────────────────────────
   ArcMD 的标题栏是「侧栏 / 后退 / 前进 / 主页 / 面包屑」，KN 的标签页本来就有，
   这里补一个打开过的文件栈（关掉标签不清理，和浏览器一致）。 */
const navStack: string[] = [];
let navIndex = -1;
let navGoing = false;

function syncNav(): void {
  setState({
    canBack: navIndex > 0,
    canForward: navIndex >= 0 && navIndex < navStack.length - 1,
  });
}

function rememberTab(path: string): void {
  if (navGoing) return;
  const current = navStack[navIndex];
  if (current !== undefined && current.toLowerCase() === path.toLowerCase()) {
    setState({ homeOpen: false });
    return;
  }
  navStack.splice(navIndex + 1);
  navStack.push(path);
  navIndex = navStack.length - 1;
  setState({ homeOpen: false });
  syncNav();
}

/** 后退：回到上一个打开过的文件。 */
export function goBack(): void {
  const next = navIndex - 1;
  const path = navStack[next];
  if (next < 0 || path === undefined) return;
  navIndex = next;
  navGoing = true;
  openFile(path);
  navGoing = false;
  syncNav();
}

/** 前进：和后退相反。 */
export function goForward(): void {
  const next = navIndex + 1;
  const path = navStack[next];
  if (!path) return;
  navIndex = next;
  navGoing = true;
  openFile(path);
  navGoing = false;
  syncNav();
}

/**
 * 最近展示过的文档（ArcMD search.go:857-875 recentPlaces）：倒着走导航历史，排除当前文档，
 * 跳过库外路径与已不在索引里的文件，最多 limit 篇。命令面板空查询的「最近」就按这条取。
 */
export function recentDocPlaces(limit: number): string[] {
  const { vault, active, docPath, notes } = getState();
  if (!vault) return [];
  const byKey = new Map(notes.map((note) => [note.path.toLowerCase(), note.path]));
  const seen = new Set<string>();
  const current = (active ?? docPath ?? "").toLowerCase();
  if (current) seen.add(current);
  const out: string[] = [];
  for (let i = navStack.length - 1; i >= 0 && out.length < limit; i--) {
    const path = navStack[i];
    const key = path.toLowerCase();
    if (seen.has(key) || !isWithin(vault, path)) continue;
    const known = byKey.get(key);
    if (!known) continue;
    seen.add(key);
    out.push(known);
  }
  return out;
}

/** 回首页：清空 active，主区换成首页（标签页还留着）。 */
export function openHome(): void {
  setState({ homeOpen: true, active: null });
}

export function openAppearance(): void {
  setState({ appearanceOpen: true, keymapOpen: false });
}

export function closeAppearance(): void {
  setState({ appearanceOpen: false });
}

export function openKeymap(): void {
  setState({ keymapOpen: true, appearanceOpen: false });
}

export function closeKeymap(): void {
  setState({ keymapOpen: false });
}

/** 生效键位表：默认值 + 用户覆盖。进 store，界面和分发都读它。 */
function applyKeymap(): void {
  setState({ keymap: resolveKeymap(settings.keymap) });
}

export interface KeymapBindResult {
  ok: boolean;
  cleared: string[];
  reason?: string;
}

/** 改一个动作的键位（key 传 null 表示清除）。冲突时顺手清掉占着这个键的动作。 */
export function setKeymapBinding(actionId: string, key: string | null): KeymapBindResult {
  const result = setBinding(settings.keymap, actionId, key);
  if (!result.ok) return { ok: false, cleared: [], reason: result.reason };
  settings = { ...settings, keymap: result.overrides };
  applyKeymap();
  void saveSettings();
  return { ok: true, cleared: result.cleared };
}

export function resetKeymap(): void {
  settings = { ...settings, keymap: {} };
  applyKeymap();
  void saveSettings();
}

/** 命令行提示里的键位：跟着用户改的键位走（没绑就不显示）。 */
export function keyHint(actionId: string): string | undefined {
  const key = getState().keymap[actionId];
  return key ? formatKey(key) : undefined;
}

/* ── 全局快捷键（PLAN §119） ─────────────────────────────── */

let globalShortcutSyncSeq = 0;
let globalShortcutUnlisten: (() => void) | null = null;
let lastClipboardClip: { text: string; at: number } | null = null;
let clipboardClipBusy = false;
let readerClipSeq = 0;

/** 生效表进 store（界面读它）。 */
function applyGlobalShortcuts(): void {
  setState({ globalShortcuts: resolveGlobalShortcuts(settings) });
}

/**
 * 把生效表里启用且非空的热键整体同步给 Rust 重新注册。
 * 每次同步带序号：快速连改时只认最后一次的结果，旧结果不覆盖新状态。
 */
export async function syncGlobalShortcuts(): Promise<void> {
  const seq = ++globalShortcutSyncSeq;
  const active = activeGlobalShortcutBindings(resolveGlobalShortcuts(settings));
  try {
    const result = await bridge.globalShortcutsSync(active);
    if (seq !== globalShortcutSyncSeq) return;
    const failures: Partial<Record<GlobalShortcutActionId, string>> = {};
    for (const failure of result.failed) {
      failures[failure.action as GlobalShortcutActionId] = failure.reason;
    }
    setState({ globalShortcutFailures: failures });
  } catch (err) {
    if (seq !== globalShortcutSyncSeq) return;
    const failures: Partial<Record<GlobalShortcutActionId, string>> = {};
    for (const item of active) failures[item.action] = errorMessage(err);
    setState({ globalShortcutFailures: failures });
  }
}

export interface GlobalShortcutBindResult {
  ok: boolean;
  /** 被交换掉键位的另一个动作标题（没有冲突就没有）。 */
  swapped?: string;
  reason?: string;
}

/**
 * 改一个全局动作的键位（key 传 null 表示清除）。
 * 撞上别的动作时互换键位（Sip 的「交换」语义），不把对方悄悄清空。
 */
export function setGlobalShortcutBinding(
  actionId: string,
  key: string | null,
): GlobalShortcutBindResult {
  const id = actionId as GlobalShortcutActionId;
  const resolved = resolveGlobalShortcuts(settings);
  if (!resolved.bindings[id]) return { ok: false, reason: "没有这个全局动作" };
  let nextKey: string | null = null;
  if (key !== null) {
    nextKey = normalizeGlobalShortcut(key);
    if (!nextKey) {
      return { ok: false, reason: "请至少配合 Ctrl / Alt 之一使用（或单独用 F1–F24）" };
    }
  }
  const conflict = nextKey ? findGlobalShortcutConflict(id, nextKey, resolved) : null;
  const bindingPatch: Partial<
    Record<GlobalShortcutActionId, { shortcut?: string | null; enabled?: boolean }>
  > = { [id]: { shortcut: nextKey } };
  if (conflict) {
    bindingPatch[conflict.id] = { shortcut: resolved.bindings[id].shortcut };
  }
  const patch = buildGlobalShortcutsPatch(settings, { binding: bindingPatch });
  settings = { ...settings, ...patch };
  applyGlobalShortcuts();
  void saveSettings();
  void syncGlobalShortcuts();
  return { ok: true, swapped: conflict?.title };
}

export function setGlobalShortcutEnabled(actionId: string, enabled: boolean): void {
  const id = actionId as GlobalShortcutActionId;
  if (!resolveGlobalShortcuts(settings).bindings[id]) return;
  const patch = buildGlobalShortcutsPatch(settings, { binding: { [id]: { enabled } } });
  settings = { ...settings, ...patch };
  applyGlobalShortcuts();
  void saveSettings();
  void syncGlobalShortcuts();
}

export function setGlobalShortcutsMaster(enabled: boolean): void {
  const patch = buildGlobalShortcutsPatch(settings, { masterEnabled: enabled });
  settings = { ...settings, ...patch };
  applyGlobalShortcuts();
  void saveSettings();
  void syncGlobalShortcuts();
}

export function resetGlobalShortcuts(): void {
  const patch = buildGlobalShortcutsPatch(settings, { resetAll: true });
  settings = { ...settings, ...patch };
  applyGlobalShortcuts();
  void saveSettings();
  void syncGlobalShortcuts();
}

/** 主窗口不在前台时补一条系统通知（静默剪藏时用户看不到应用内提示条）。 */
async function backgroundNotice(title: string, body: string): Promise<void> {
  try {
    const win = getCurrentWindow();
    const visible = await win.isVisible().catch(() => true);
    const focused = await win.isFocused().catch(() => true);
    if (visible && focused) return;
    const granted = await notificationPermission();
    if (!granted) return;
    const { sendNotification } = await import("@tauri-apps/plugin-notification");
    sendNotification({ title, body });
  } catch {
    /* 通知只是锦上添花，失败不影响剪藏本身 */
  }
}

/**
 * 静默剪藏剪贴板（Sip globalClipper.ts 的 KN 适配）：
 * 链接 → 抓正文存进「剪藏/」；纯文本 → 存成闪念笔记；2.5 秒内同一内容不重复剪。
 */
export async function clipClipboardNow(): Promise<boolean> {
  if (clipboardClipBusy) return false;
  clipboardClipBusy = true;
  try {
    let raw: string | null;
    try {
      raw = await bridge.readClipboardText();
    } catch (err) {
      toast(`读取剪贴板失败：${errorMessage(err)}`);
      return false;
    }
    const plan = classifyClipboardText(raw);
    if (plan.kind === "empty") {
      toast("剪贴板为空");
      return false;
    }
    if (plan.kind === "none") {
      toast("未识别到可剪藏内容");
      return false;
    }
    const now = Date.now();
    const trimmed = (raw ?? "").trim();
    if (lastClipboardClip && lastClipboardClip.text === trimmed && now - lastClipboardClip.at < 2500) {
      toast("刚刚已剪藏过此内容");
      return false;
    }
    const vault = getState().vault;
    if (!vault) {
      toast("请先打开一个库");
      return false;
    }
    if (plan.kind === "url") {
      const token = `global-clip-${now}`;
      const article = await bridge.readerFetchArticle(plan.url, vault, token);
      const saved = await bridge.readerSaveClip(vault, article);
      lastClipboardClip = { text: trimmed, at: now };
      touchSelf(saved.path);
      await refreshTree();
      toast(`已剪藏：${saved.title}`, { label: "查看", run: () => void openFileAndFocus(saved.path) });
      void backgroundNotice("KN 已剪藏", saved.title);
      return true;
    }
    const saved = await bridge.readerSaveSnippet(vault, plan.text, ["闪念"]);
    lastClipboardClip = { text: trimmed, at: now };
    touchSelf(saved.path);
    await refreshTree();
    toast(`已收进闪念：${saved.title}`, { label: "查看", run: () => void openFileAndFocus(saved.path) });
    void backgroundNotice("KN 已收进闪念", saved.title);
    return true;
  } catch (err) {
    toast(`剪藏失败：${errorMessage(err)}`);
    return false;
  } finally {
    clipboardClipBusy = false;
  }
}

/** 剪贴板链接直读：唤起主窗口，把链接送进阅读收件箱并自动抓正文预览。 */
export async function openClipboardLinkNow(): Promise<boolean> {
  let raw: string | null;
  try {
    raw = await bridge.readClipboardText();
  } catch (err) {
    toast(`读取剪贴板失败：${errorMessage(err)}`);
    return false;
  }
  const plan = classifyClipboardText(raw);
  if (plan.kind === "empty") {
    toast("剪贴板为空");
    return false;
  }
  if (plan.kind !== "url") {
    toast("剪贴板中未检测到链接");
    return false;
  }
  if (!getState().vault) {
    toast("请先打开一个库");
    return false;
  }
  await bridge.globalShowMainWindow().catch(() => undefined);
  readerClipSeq += 1;
  setState({
    readerOpen: true,
    readerClipSeed: { url: plan.url, seq: readerClipSeq },
    palette: null,
  });
  return true;
}

/** 唤起 / 隐藏主窗口；返回切换后是否可见。 */
export async function toggleMainWindowNow(): Promise<boolean> {
  try {
    return await bridge.globalToggleMainWindow();
  } catch (err) {
    toast(`无法切换主窗口：${errorMessage(err)}`);
    return true;
  }
}

/** 唤起主窗口并打开命令面板。 */
export async function openCommandFromGlobal(): Promise<void> {
  await bridge.globalShowMainWindow().catch(() => undefined);
  openPalette("all");
}

/** 唤起 / 隐藏摸鱼背单词小窗；返回切换后是否可见。 */
export async function toggleVocabFromGlobal(): Promise<boolean> {
  try {
    return await bridge.globalToggleVocabWindow();
  } catch (err) {
    toast(`无法切换背单词小窗：${errorMessage(err)}`);
    return true;
  }
}

/** 系统级热键按下后按动作 id 分发（Rust 发 `global-shortcut` 事件）。 */
export async function runGlobalShortcutAction(actionId: string): Promise<boolean> {
  switch (actionId) {
    case "clipClipboard":
      return clipClipboardNow();
    case "openClipboard":
      return openClipboardLinkNow();
    case "toggleWindow":
      return toggleMainWindowNow();
    case "openCommand":
      await openCommandFromGlobal();
      return true;
    case "toggleVocab":
      return toggleVocabFromGlobal();
    default:
      return false;
  }
}

/** 启动时接线：生效表进 store、同步注册、订阅热键事件。 */
function setupGlobalShortcuts(): void {
  applyGlobalShortcuts();
  void syncGlobalShortcuts();
  if (globalShortcutUnlisten) return;
  void bridge
    .onGlobalShortcut((payload) => {
      void runGlobalShortcutAction(payload.action);
    })
    .then((unlisten) => {
      globalShortcutUnlisten = unlisten;
    })
    .catch((err) => {
      console.warn("全局快捷键事件监听失败", err);
    });
}

/* ── AI 写作助手 ─────────────────────────────────────────── */

/** 一次发给模型的上下文上限（字符），防止把整本文档塞进去。 */
const AI_CONTEXT_CHARS = 2000;
/** 光标后的内容只取一小段，够让模型知道后面写了什么就行。 */
const AI_AFTER_CHARS = 800;

/**
 * 不同上下文范围下的参数。
 *
 * - 只给选中：短请求，2000 token 一次性给全，不裁剪。
 * - 整篇：几万字进上下文，`contextTokens` 交给 Rust 按估算裁到预算内
 *   （默认 24000：对 32k 窗口的模型也留得下回复）。
 * - 什么都不给：纯指令，靠 `before` 帮模型接着写。
 */
function aiBudget(scope: AiContextScope, hasContent: boolean): number {
  if (scope === "article" && hasContent) return 24000;
  return 2000;
}

/** 某一类模型（写作 / 生图）的连接配置：各用各的地址和密钥。 */
function aiConfig(kind: "text" | "image"): bridge.AiConfig {
  const { ai, aiSecrets } = getState();
  return { baseUrl: ai[kind].baseUrl, apiKey: aiSecrets[kind] };
}

/**
 * 多轮对话要带的历史：只保留最近几轮，太长的对话对模型没帮助，只是多花钱。
 *
 * 关掉多轮时返回空数组——每次请求只有 system + 这一轮的正文和要求，
 * 前面聊过的东西一个字都不带，等同于「重新开一局」。
 */
function aiHistory(turns: readonly AiTurn[]): AiTurn[] {
  if (!getState().aiMultiTurn) return [];
  return turns.slice(-AI_HISTORY_TURNS * 2);
}

/** 一轮成功拿到回复之后记进对话历史（失败的半截回复不记）。 */
function rememberAiTurn(instruction: string, reply: string): void {
  const text = reply.trim();
  if (!text) return;
  const { aiTurns } = getState();
  const next: AiTurn[] = [
    ...aiTurns,
    { role: "user", content: instruction.trim() || "接着往下写。" },
    { role: "assistant", content: text },
  ];
  setState({ aiTurns: next.slice(-AI_HISTORY_TURNS * 2) });
  persistAiChat();
}

/** 面板里手动清空对话（「清空」按钮）。 */
export function clearAiTurns(): void {
  setState({ aiTurns: [] });
}

/** 面板里切换「多轮对话 / 单轮」。关掉后下一次提问就不带前面的内容。 */
export function setAiMultiTurn(on: boolean): void {
  setState({ aiMultiTurn: on });
  persistAiChat();
}

/** 面板里切换「全库检索」：开着时每次发送前先拿这一问去库里找相关笔记。 */
export function setAiRetrieval(on: boolean): void {
  setState({ aiRetrieval: on });
}

/* ── AI 面板对话的保存与恢复 ──────────────────────────── */

let chatPersistTimer = 0;

/** 面板现在的对话存在哪个 key 上；切笔记时由 `applyAiChat` 换 key。 */
function chatKeyFor(path: string | null): string | null {
  const { vault } = getState();
  return aiChatKey(vault, path ? memoryRel(path) : null);
}

function chatSnapshot(): AiChatSession {
  const { aiMessages, aiTurns, aiMultiTurn, aiContext } = getState();
  return {
    messages: aiMessages,
    turns: aiTurns,
    multiTurn: aiMultiTurn,
    scope: aiContext.scope,
    updatedAt: Date.now(),
  };
}

/**
 * 把当前对话写回 localStorage。
 *
 * 流式输出每来一段就写一次太频繁，合并成一次延迟写；
 * 关面板/切笔记这种要马上换页的时候传 `now = true` 直接写。
 */
export function persistAiChat(now = false): void {
  const key = getState().aiChatKey;
  if (!key) return;
  if (now) {
    if (chatPersistTimer) {
      window.clearTimeout(chatPersistTimer);
      chatPersistTimer = 0;
    }
    saveAiChat(key, chatSnapshot());
    return;
  }
  if (chatPersistTimer) return;
  chatPersistTimer = window.setTimeout(() => {
    chatPersistTimer = 0;
    const current = getState().aiChatKey;
    if (current) saveAiChat(current, chatSnapshot());
  }, 300);
}

// 关窗、刷新前补一次落盘：最后一次合并写可能还剩几百毫秒没到点，
// 不能因为它整段对话丢了（重启应用后要接着聊）。
window.addEventListener("beforeunload", () => persistAiChat(true));

/** 打开面板/切笔记时把上下文快照抓一份（选区、光标前后、整篇）。 */
function captureAiContext(path: string | null): AiContext {
  return {
    selection: editor?.selectionText() ?? "",
    before: editor?.textBeforeCaret(AI_CONTEXT_CHARS) ?? "",
    after: editor?.textAfterCaret(AI_AFTER_CHARS) ?? "",
    // 整篇在这里就抓好：面板开着时接着改正文，也不会和这一轮请求错位。
    article: editor ? readMarkdown() : "",
    scope: "selection",
    title: path ? titleFromRel(memoryRel(path)) : "",
    path,
  };
}

/** 按笔记装载对话：没存过的就是空会话。 */
function applyAiChat(path: string | null): void {
  const context = captureAiContext(path);
  const key = chatKeyFor(path);
  const session = loadAiChat(key);
  // 整理卡片是跟着笔记走的：换一篇笔记，旧卡片和还在路上的整理结果都作废。
  const sameDoc = getState().aiContext.path === path;
  if (!sameDoc) organizeSeq += 1;
  setState({
    aiChatKey: key,
    aiMessages: session?.messages ?? [],
    aiTurns: session?.turns ?? [],
    // 多轮开关跟着会话走：上次聊的时候关掉了，重开时接着关。
    aiMultiTurn: session?.multiTurn ?? getState().aiMultiTurn,
    aiOrganize: sameDoc ? getState().aiOrganize : null,
    aiContext:
      session?.scope === "article" && context.article.trim()
        ? { ...context, scope: "article" }
        : context,
  });
}

/** 切笔记时把面板里的对话换成新笔记那份；旧的那份先存好。 */
function syncAiChatToDoc(path: string | null): void {
  if (!getState().aiPanelOpen) return;
  persistAiChat(true);
  applyAiChat(path);
}

/** 面板里新开一轮：先落两条消息（问 + 空的答），流式内容往答复上补。 */
export function startAiRound(ask: string): { userId: number; replyId: number } {
  const { aiMessages } = getState();
  const base = aiMessages.reduce((max, item) => Math.max(max, item.id), 0);
  const userId = base + 1;
  const replyId = base + 2;
  setState({
    aiMessages: [
      ...aiMessages,
      { id: userId, role: "user", content: ask },
      { id: replyId, role: "assistant", content: "", streaming: true },
    ],
  });
  persistAiChat();
  return { userId, replyId };
}

/** 流式输出追加一段。 */
export function appendAiChunk(id: number, chunk: string): void {
  if (!chunk) return;
  const { aiMessages } = getState();
  setState({
    aiMessages: aiMessages.map((item) =>
      item.id === id ? { ...item, content: item.content + chunk } : item,
    ),
  });
  persistAiChat();
}

/** 改一条消息（生成结束、报错、配图、复制失败提示都走这里）。 */
export function patchAiMessage(id: number, patch: Partial<AiChatMessage>): void {
  const { aiMessages } = getState();
  setState({
    aiMessages: aiMessages.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
  persistAiChat();
}

/** 「清空对话」：消息、多轮历史和存下来的那份一起清掉。 */
export function clearAiChat(): void {
  dropAiChat(getState().aiChatKey);
  setState({ aiMessages: [], aiTurns: [] });
}

export async function setAiSettings(next: AiSettings, secrets: AiSecrets): Promise<void> {
  const trimmed: AiSecrets = { text: secrets.text.trim(), image: secrets.image.trim() };
  await bridge.writeSecret(serializeAiSecrets(trimmed));
  const translateEngine = parseTranslateEngine(next.translateEngine);
  const ai: AiSettings = { ...next, translateEngine };
  settings = { ...settings, ai, translateEngine };
  setState({ ai, translateEngine, aiSecrets: trimmed });
  await saveSettings();
}

/** 设置页的「翻译引擎」下拉里选的那一项（PLAN §126）：写作模型 = `ai`，其余走 Rust 免费引擎。 */
export async function setTranslateEngine(engine: TranslateEngineId): Promise<void> {
  const next = parseTranslateEngine(engine);
  const ai: AiSettings = { ...settings.ai, translateEngine: next };
  settings = { ...settings, translateEngine: next, ai };
  setState({ translateEngine: next, ai });
  await saveSettings();
}

export function openAiSettings(): void {
  // 两个浮层别叠在一起：打开设置就把写作面板收起来。
  persistAiChat(true);
  if (getState().agentPanelOpen) persistAgentChat(true);
  setState({ aiSettingsOpen: true, aiPanelOpen: false, agentPanelOpen: false });
}

export function closeAiSettings(): void {
  setState({ aiSettingsOpen: false });
}

/** 设置页的「测试连接」（写作模型）；抛出的错误由对话框显示。传表单里还没保存的值。 */
export async function testAiConnection(endpoint: AiEndpoint, key: string): Promise<string> {
  if (!endpoint.baseUrl.trim()) throw new Error("还没填接口地址");
  if (!endpoint.model.trim()) throw new Error("还没填模型名");
  return bridge.aiTest({ baseUrl: endpoint.baseUrl.trim(), apiKey: key }, endpoint.model.trim());
}

/**
 * 设置页的「拉取模型」：让服务自己报一遍模型列表，省得手打 id。
 *
 * 用的是表单里当前的值，不用先保存。服务没有 `/models` 或返回空列表都不算
 * 错——那是「问过但没有」，由对话框提示手动填。
 */
export async function fetchAiModels(endpoint: AiEndpoint, key: string): Promise<bridge.AiModel[]> {
  const baseUrl = endpoint.baseUrl.trim();
  if (!baseUrl) throw new Error("还没填接口地址");
  return bridge.aiListModels({ baseUrl, apiKey: key });
}

/** 编辑器选区变了：有选中文字就把它和位置放进 store，供悬浮按钮用。 */
function handleSelection(info: SelectionInfo | null): void {
  const current = getState().aiSelection;
  if (!info) {
    if (current) setState({ aiSelection: null });
    return;
  }
  if (
    current &&
    current.text === info.text &&
    current.left === info.left &&
    current.top === info.top &&
    current.right === info.right &&
    current.bottom === info.bottom &&
    current.width === info.width
  ) {
    return;
  }
  setState({ aiSelection: info });
}

/** 打开写作面板：把此刻的选区、光标前后和整篇记下来，再按范围决定发什么。 */
export function openAiPanel(): void {
  const { phase, memoryMode, palette, aiSettingsOpen, appearanceOpen, keymapOpen } = getState();
  if (phase !== "ready" || memoryMode !== "none" || palette) return;
  // 别的对话框开着的时候不叠一层面板。
  if (aiSettingsOpen || appearanceOpen || keymapOpen) return;
  // 已经开着就别重开：那样会把正在聊的上下文和消息列表清掉，只把焦点送回输入框。
  if (getState().aiPanelOpen) {
    document.querySelector<HTMLTextAreaElement>(".kn-ai-input")?.focus();
    return;
  }
  // 打开面板时恢复这篇笔记上次的对话：关掉面板/重启应用之后还能接着聊。
  setState({ aiSelection: null });
  applyAiChat(getState().docPath);
  if (getState().agentPanelOpen) persistAgentChat(true);
  setState({ agentPanelOpen: false, aiPanelOpen: true });
}

/** 面板里切换上下文范围（只给选中 / 整篇）。 */
export function setAiContextScope(scope: AiContextScope): void {
  const { aiContext } = getState();
  if (aiContext.scope === scope) return;
  // 切到「整篇」时顺手重抓一遍正文：面板开着的时候用户可能还在接着改。
  setState({
    aiContext: { ...aiContext, scope, article: editor ? readMarkdown() : aiContext.article },
  });
  persistAiChat();
}

/** 面板里要重抓一次正文（比如生成后又往正文里写了东西）。 */
export function refreshAiContext(): void {
  const { aiContext } = getState();
  setState({
    aiContext: {
      ...aiContext,
      selection: editor?.selectionText() ?? aiContext.selection,
      before: editor?.textBeforeCaret(AI_CONTEXT_CHARS) ?? "",
      after: editor?.textAfterCaret(AI_AFTER_CHARS) ?? "",
      article: editor ? readMarkdown() : "",
    },
  });
}

export function closeAiPanel(): void {
  persistAiChat(true);
  setState({ aiPanelOpen: false });
}

/* ── Agent 面板（ACP 子进程，DeepSeek Harness） ──────────── */

/** 当前 Agent 进程的 runId：事件里带着它，换了进程（重启库/重连）后旧事件直接丢掉。 */
let agentRunId = 0;
/** Agent 对话写 localStorage 的防抖。 */
let agentPersistTimer = 0;
/** 正在等哪一条回复：只有它作为最后一条时才把事件归并进去。 */
let agentReplyId: number | null = null;

function agentKeyForVault(vault: string | null): string | null {
  return vault ? agentChatKey(vault) : null;
}

function agentSnapshot() {
  return { messages: getState().agentMessages, updatedAt: Date.now() };
}

function persistAgentChat(now = false): void {
  const key = getState().agentChatKey;
  if (!key) return;
  if (now) {
    if (agentPersistTimer) {
      window.clearTimeout(agentPersistTimer);
      agentPersistTimer = 0;
    }
    saveAgentChat(key, agentSnapshot(), window.localStorage);
    return;
  }
  if (agentPersistTimer) return;
  agentPersistTimer = window.setTimeout(() => {
    agentPersistTimer = 0;
    const current = getState().agentChatKey;
    if (current) saveAgentChat(current, agentSnapshot(), window.localStorage);
  }, 250);
}

/** 按库装载 Agent 对话：没存过就是空会话。 */
function applyAgentChat(vault: string | null): void {
  const key = agentKeyForVault(vault);
  const session = loadAgentChat(key, window.localStorage);
  setState({ agentChatKey: key, agentMessages: session?.messages ?? [] });
}

/** 同步更新一条消息（事件归并 / 结束 / 出错的统一入口）。 */
function updateAgentMessage(id: number, event: AgentEvent): void {
  const { agentMessages, agentRunMessage } = getState();
  if (agentRunMessage !== id) return;
  const last = agentMessages[agentMessages.length - 1];
  if (!last || last.id !== id) return;
  const next = applyAgentEvent(agentMessages, event);
  if (next === agentMessages) return;
  setState({ agentMessages: next });
  persistAgentChat();
}

/** 只改一条消息（结束、报错、复制提示）。 */
function patchAgentMessage(id: number, patch: Partial<AgentMessage>): void {
  const { agentMessages } = getState();
  setState({
    agentMessages: agentMessages.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
  persistAgentChat();
}

/** 订阅后端 `agent-event`（整个应用只订阅一次）。 */
async function listenAgentEvents(): Promise<void> {
  const unlisten = await quiet(
    bridge.onAgentEvent((event) => {
      if (!event || typeof event.kind !== "string") return;
      if ("runId" in event && typeof event.runId === "number" && agentRunId && event.runId !== agentRunId) {
        return;
      }
      if (event.kind === "exit") {
        const id = getState().agentRunMessage;
        if (id !== null) updateAgentMessage(id, event);
        setState({ agentBusy: false, agentRunMessage: null });
        const status = getState().agentStatus;
        if (status) setState({ agentStatus: { ...status, alive: false, busy: false } });
        return;
      }
      if (event.kind === "usage") return;
      const id = getState().agentRunMessage;
      if (id === null) return;
      updateAgentMessage(id, event);
    }),
  );
  // 监听挂着就好；库/窗口关掉时 Tauri 会一并清理。
  void unlisten;
}

/** 打开 Agent 面板。已经开着就把焦点放回输入框。 */
export function openAgentPanel(): void {
  const state = getState();
  if (state.phase !== "ready" || state.memoryMode !== "none") return;
  if (state.agentPanelOpen) {
    document.querySelector<HTMLTextAreaElement>(".kn-agent-input")?.focus();
    return;
  }
  if (state.agentSettingsOpen) return;
  if (state.aiPanelOpen) {
    persistAiChat(true);
  }
  applyAgentChat(state.vault);
  setState({ aiPanelOpen: false, agentPanelOpen: true });
  void listenAgentEventsOnce();
  void refreshAgentStatus();
}

let agentListenerStarted = false;
function listenAgentEventsOnce(): Promise<void> {
  if (agentListenerStarted) return Promise.resolve();
  agentListenerStarted = true;
  return listenAgentEvents();
}

export function closeAgentPanel(): void {
  persistAgentChat(true);
  setState({ agentPanelOpen: false });
}

export function openAgentSettings(): void {
  persistAgentChat(true);
  setState({ agentSettingsOpen: true, agentPanelOpen: false, aiPanelOpen: false });
}

export function closeAgentSettings(): void {
  setState({ agentSettingsOpen: false });
}

/** 保存 Agent 设置（只写设置文件，进程下次启动/重启时按新命令起）。 */
export async function setAgentSettings(next: AgentSettings): Promise<void> {
  const cleaned: AgentSettings = {
    command: next.command.trim() || DEFAULT_AGENT.command,
  };
  settings = { ...settings, agent: cleaned };
  setState({ agent: cleaned });
  await saveSettings();
}

/** 刷新后端进程状态到 store（不启动进程）。 */
export async function refreshAgentStatus(): Promise<AgentStatus | null> {
  const status = await quiet(bridge.agentStatus());
  if (status) {
    agentRunId = status.runId || agentRunId;
    setState({ agentStatus: status, agentBusy: status.busy });
  }
  return status ?? null;
}

/** 确保 Agent 进程与 ACP 会话已就绪（首次启动或换了库/命令时重启）。 */
export async function ensureAgent(fresh = false): Promise<AgentStatus> {
  const { agent, vault } = getState();
  if (!vault) throw new Error("先打开一个库：Agent 的工作目录是库根");
  const status = await bridge.agentStart({ command: agent.command, cwd: vault, fresh });
  agentRunId = status.runId || agentRunId;
  setState({ agentStatus: status });
  await listenAgentEventsOnce();
  return status;
}

/** 把一条用户消息发给 Agent；流式正文/思考/工具调用由事件推进 store。 */
export async function agentSend(text: string): Promise<void> {
  const ask = text.trim();
  if (!ask) return;
  if (getState().agentBusy) {
    toast("Agent 正在回复，等它说完或先点停止");
    return;
  }
  // 同一个 prompt 想换进程重试，必须把同一条回复的 id、忙碌态和旧 runId 都保持住：
  // 新进程的 runId 由 ensureAgent 更新，旧进程的事件在前端已按 runId 过滤掉。
  const { agentMessages } = getState();
  const base = agentMessages.reduce((max, item) => Math.max(max, item.id), 0);
  const userId = base + 1;
  const replyId = base + 2;
  setState({
    agentMessages: [
      ...agentMessages,
      { id: userId, role: "user", content: ask },
      { id: replyId, role: "assistant", content: "", streaming: true },
    ],
    agentBusy: true,
    agentRunMessage: replyId,
  });
  agentReplyId = replyId;
  persistAgentChat();
  try {
    let status = await ensureAgent();
    let result: AgentPromptResult;
    try {
      result = await bridge.agentPrompt(ask);
    } catch (err) {
      if (!isAcpBridgeDisposedError(err)) throw err;
      // ACP 桥已经 disposed：旧进程的会话永久失效（Rust 侧在 agent_prompt 出错时
      // 已顺手停掉旧进程）。自动重开一个会话并重试一次，不重复插入用户消息。
      toast("Agent 的 ACP 会话已失效，正在重启后重试");
      status = await ensureAgent(true);
      result = await bridge.agentPrompt(ask);
    }
    if (result.runId) agentRunId = result.runId;
    if (getState().agentRunMessage === replyId) {
      const current = getState().agentMessages.find((item) => item.id === replyId);
      if (current?.streaming) {
        if (result.stopReason === "cancelled") {
          patchAgentMessage(replyId, { streaming: false, stopped: "已停止" });
        } else {
          patchAgentMessage(replyId, { streaming: false });
        }
      }
      setState({ agentBusy: false, agentRunMessage: null });
      persistAgentChat(true);
      if (status.sessionId) {
        setState({ agentStatus: { ...status, busy: false } });
      }
    }
  } catch (err) {
    const message = errorMessage(err);
    if (getState().agentRunMessage === replyId) {
      patchAgentMessage(replyId, {
        streaming: false,
        error: getState().agentMessages.find((item) => item.id === replyId)?.content.trim()
          ? `回复中断：${message}`
          : message,
      });
      setState({ agentBusy: false, agentRunMessage: null });
    }
    toast(`Agent 出错：${message}`);
  } finally {
    if (agentReplyId === replyId) agentReplyId = null;
  }
}

/** 「停止」：让 Agent 取消当前这一轮，半截回复留在面板上。 */
export function cancelAgent(): void {
  const id = getState().agentRunMessage;
  void bridge.agentCancel().catch((err) => {
    toast(`停止失败：${errorMessage(err)}`);
  });
  if (id !== null) {
    const current = getState().agentMessages.find((item) => item.id === id);
    if (current?.streaming) {
      patchAgentMessage(id, { streaming: false, stopped: "已停止" });
    }
    setState({ agentBusy: false, agentRunMessage: null });
  }
}

/** 停掉 Agent 进程（换库、关闭面板后按需再起；保留对话记录）。 */
export async function stopAgent(): Promise<void> {
  await quiet(bridge.agentStop());
  const status = getState().agentStatus;
  if (status) setState({ agentStatus: { ...status, alive: false, busy: false } });
  setState({ agentBusy: false, agentRunMessage: null });
}

/** 「清空对话」：清掉面板消息和本地存储，并重启 ACP 会话，别让旧上下文接着用。 */
export async function clearAgentChat(): Promise<void> {
  const key = getState().agentChatKey;
  dropAgentChat(key, window.localStorage);
  setState({ agentMessages: [], agentRunMessage: null, agentBusy: false });
  await stopAgent();
  await quiet(ensureAgent(true));
}

/** 把一条 Agent 回答插入当前笔记光标处 / 追加到文末 / 存成新笔记（复用 AI 写作的操作）。 */
export function insertAgentOutput(markdown: string, keepOpen = true): boolean {
  return insertAiOutput(markdown, keepOpen);
}

export function appendAgentAnswerToDoc(markdown: string, keepOpen = true): Promise<boolean> {
  return appendAiAnswerToDoc(markdown, keepOpen);
}

export function saveAgentAnswerAsNote(markdown: string, keepOpen = true): Promise<string | null> {
  return saveAiAnswerAsNote(markdown, keepOpen);
}

/* ── AI 整理笔记 ────────────────────────────────────────── */

/** 每发起一次整理 +1：结果回来时对不上号（已关掉卡片、换了笔记、又整理了一次）就丢掉。 */
let organizeSeq = 0;

/**
 * 整理当前这篇笔记：把整篇正文交给模型，让它给出摘要、待办和标签。
 *
 * 结果只放在面板的卡片里，用户勾选之后由 `applyAiOrganize` 写回 frontmatter。
 * 整理期间换了笔记，这次的结果就作废——卡片是跟着笔记走的。
 */
export async function aiOrganizeNote(): Promise<void> {
  const { ai, docPath } = getState();
  if (!editor || !docPath) {
    toast("先打开一篇笔记");
    return;
  }
  if (getState().aiOrganize?.phase === "loading") return;
  const { body } = splitFrontmatter(readMarkdown());
  if (!body.trim()) {
    toast("这篇笔记还是空的，先写点东西再整理");
    return;
  }
  const existing = readOrganizeExisting(editor.getFrontmatter());
  const seq = (organizeSeq += 1);
  setState({ aiOrganize: { phase: "loading", result: null, error: null, existing } });
  try {
    if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
    if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
    const all = await quiet(bridge.listTags());
    // 已有标签按用得多的排前面：让模型优先复用同一套标签，而不是每篇造新词。
    const known = (all ?? [])
      .slice()
      .sort((a, b) => b.count - a.count)
      .slice(0, 40)
      .map((item) => item.tag);
    const raw = await bridge.aiChat({
      config: aiConfig("text"),
      model: ai.text.model.trim(),
      messages: buildOrganizeMessages(body, titleFromRel(memoryRel(docPath)), known),
      temperature: 0.2,
      maxTokens: 1024,
      contextTokens: 24000,
    });
    const result = parseOrganizeResult(raw);
    if (!result) throw new Error("模型没有按格式返回整理结果，可以再试一次");
    if (seq !== organizeSeq || getState().docPath !== docPath) return;
    setState({ aiOrganize: { phase: "ready", result, error: null, existing } });
  } catch (err) {
    if (seq !== organizeSeq || getState().docPath !== docPath) return;
    setState({ aiOrganize: { phase: "error", result: null, error: errorMessage(err), existing } });
  }
}

/**
 * 把卡片上勾选的内容写回当前笔记的 frontmatter。
 *
 * 只改 frontmatter 块里的文字：正文、光标和撤销历史都不动。
 * 摘要会覆盖笔记里原有的摘要；整理之后用户自己改过摘要的话，这次就不覆盖。
 */
export async function applyAiOrganize(pick: OrganizePick): Promise<boolean> {
  const { aiOrganize, docPath } = getState();
  if (!editor || !docPath || !aiOrganize || aiOrganize.phase !== "ready") return false;
  const summary = pick.summary?.trim() || null;
  const todos = pick.todos.map((item) => item.trim()).filter(Boolean);
  const tags = pick.tags.map((item) => item.trim()).filter(Boolean);
  if (!summary && !todos.length && !tags.length) {
    toast("先勾选要写回的内容");
    return false;
  }
  const yaml = editor.getFrontmatter();
  const current = readOrganizeExisting(yaml);
  // 整理之后用户自己改过摘要：覆盖会把人家的改动冲掉，这次先不写摘要。
  const stale = Boolean(
    summary &&
      current.summary &&
      current.summary !== aiOrganize.existing.summary &&
      current.summary !== summary,
  );
  const writeSummary = stale ? null : summary;
  const summaryChanged = Boolean(writeSummary && writeSummary !== current.summary);
  const addedTodos = addedItems(current.todos, todos);
  const addedTags = addedItems(current.tags, tags);
  if (!summaryChanged && !addedTodos.length && !addedTags.length) {
    toast(stale ? "笔记里的摘要在整理之后改过，这次没有覆盖" : "frontmatter 里已经有这些内容了");
    return false;
  }
  const write = mergeOrganize(current, { summary: writeSummary, todos, tags });
  if (!editor.setFrontmatter(updateFrontmatterYaml(yaml, write, stale))) return false;
  await flush();
  refreshAiContext();
  void refreshIndexData();
  const parts = [
    summaryChanged ? "摘要" : null,
    addedTodos.length ? `${addedTodos.length} 条待办` : null,
    addedTags.length ? `${addedTags.length} 个标签` : null,
  ].filter(Boolean);
  toast(
    stale
      ? `已写回 frontmatter：${parts.join("、")}；笔记里的摘要后来改过，这次没有覆盖`
      : `已写回 frontmatter：${parts.join("、")}`,
  );
  setState({ aiOrganize: { ...aiOrganize, phase: "written" } });
  return true;
}

/** 关掉整理卡片；还在整理中的话，结果回来了也不会再冒出来。 */
export function dismissAiOrganize(): void {
  organizeSeq += 1;
  setState({ aiOrganize: null });
}

/** 输入框里 @ 的笔记：按标题去库里找，最多读 4 篇。读不到的跳过，不拦这一问。 */
async function collectAiReferences(instruction: string): Promise<AiReference[]> {
  const titles = aiMentionTitles(instruction);
  if (!titles.length) return [];
  const { notes, docPath } = getState();
  const current = docPath ? memoryRel(docPath) : null;
  const refs: AiReference[] = [];
  for (const title of titles.slice(0, 4)) {
    const note = notes.find(
      (item) =>
        item.rel !== current &&
        (item.title === title ||
          item.rel === title ||
          item.title.toLowerCase() === title.toLowerCase()),
    );
    if (!note) continue;
    try {
      const file = await bridge.readTextFile(note.path);
      if (!file.content.trim()) continue;
      refs.push({ title: note.title, rel: note.rel, path: note.path, content: file.content });
    } catch {
      // 被删了或读不了：当没引用，继续发这一问。
    }
  }
  return refs;
}

/** 引用笔记会挤占上下文预算，按引用正文的量把预算往上抬一点。 */
function aiRefBudget(base: number, refs: readonly AiReference[]): number {
  if (!refs.length) return base;
  const used = refs.reduce((total, ref) => total + Math.min(ref.content.length, 4000), 0);
  return Math.min(base + used + 1000, 30000);
}

/**
 * 全库检索：拿这一问去库里找相关笔记，把命中片段当作「引用」一起给模型。
 *
 * 只取标题 + 命中行（不塞整篇），最多 4 篇、合计 3000 字；当前这篇和已经被
 * `@` 引进来的笔记跳过。检索失败（索引还没建好、命令出错）就当没检索，不拦这一问。
 */
async function collectAiRetrieval(ask: string, used: Set<string>): Promise<AiReference[]> {
  if (!getState().aiRetrieval) return [];
  const query = ask.trim();
  if (query.length < 2) return [];
  const docPath = getState().docPath;
  const current = docPath ? memoryRel(docPath) : null;

  let hits: bridge.SearchHit[];
  try {
    const res = await bridge.aiSearchNotes(query, 8);
    hits = res.hits;
  } catch {
    return [];
  }

  const refs: AiReference[] = [];
  let budget = 3000;
  for (const hit of hits) {
    if (refs.length >= 4 || budget <= 0) break;
    if (hit.rel === current || used.has(hit.path)) continue;
    const excerpt = hit.matches
      .map((match) => match.text.trim())
      .filter(Boolean)
      .join("\n");
    const content = (excerpt || hit.preview).trim().slice(0, Math.min(budget, 900));
    if (!content) continue;
    refs.push({ title: hit.title, rel: hit.rel, path: hit.path, content });
    used.add(hit.path);
    budget -= content.length;
  }
  return refs;
}

/** 让模型按指令写一段，返回正文（调用方负责显示和插入）。 */
export async function aiGenerate(instruction: string): Promise<string> {
  const { ai, aiContext, aiTurns } = getState();
  if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
  if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
  const history = aiHistory(aiTurns);
  const refs = await collectAiReferences(instruction);
  const ask = stripAiMentions(instruction);
  // 用户 @ 进来的放前面，全库检索到的补在后面；同一篇只给一次。
  const used = new Set(refs.map((ref) => ref.path));
  refs.push(...(await collectAiRetrieval(ask, used)));
  const text = await bridge.aiChat({
    config: aiConfig("text"),
    model: ai.text.model.trim(),
    messages: buildMessages(aiContext, ask, history, refs),
    temperature: 0.7,
    maxTokens: 2048,
    contextTokens: aiRefBudget(
      aiBudget(aiContext.scope, Boolean(aiContext.article.trim())),
      refs,
    ),
  });
  rememberAiTurn(ask, text);
  return text;
}

/**
 * 双语对照阅读（PLAN §121）：把一批外文段落交给写作模型逐项翻译。
 * 提示词与 JSON 解析改编自 Sip `walk_translation.rs:285-380`；接口与密钥复用「AI 设置」的写作模型。
 */
export async function aiTranslateParagraphs(
  texts: string[],
  meta: { title?: string; author?: string } = {},
): Promise<string[]> {
  if (texts.length === 0) return [];
  if (getState().translateEngine !== "ai") {
    return freeTranslateParagraphs(texts);
  }
  const { ai } = getState();
  if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
  if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
  const prompt = buildBilingualMessages(meta.title ?? "", meta.author ?? "", texts);
  const raw = await bridge.aiChat({
    config: aiConfig("text"),
    model: ai.text.model.trim(),
    messages: [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user },
    ],
    temperature: 0.2,
    maxTokens: 4096,
  });
  const parsed = parseTranslationResponse(raw, texts.length);
  if (!parsed) throw new Error("模型没有按条返回译文，请重试或换一个写作模型");
  return parsed;
}

export interface TranslateSelectionMeta {
  /** 目标语言：不传就按选区里有没有汉字自动判断（中文 → 英文，其余 → 中文）。 */
  target?: TranslateTarget;
  /** 选区所在段落（只用于消歧，不会整段送出去翻译）。 */
  context?: string;
  title?: string;
  author?: string;
}

/**
 * 划词翻译（PLAN §123）：把一条选区交给写作模型翻译成纯文本译文。
 * 提示词与解析改编自 Sip `book_ai.rs:694-810`（词条 / 句子两套提示词，句子带语境做消歧）；
 * 接口与密钥复用「AI 设置」里填写作模型，未配置时的提示与段落双语一致。
 * 选区里只有英文词 / 短语（≤ 6 词）时走词条提示词，其余按整句 / 整段译文处理。
 */
export async function aiTranslateSelection(
  rawText: string,
  meta: TranslateSelectionMeta = {},
): Promise<{ text: string; translation: string; target: TranslateTarget; term: string }> {
  const text = clampSelection(normalizeSelection(rawText));
  if (!text) throw new Error("请先在正文里选中一段文字");
  if (getState().translateEngine !== "ai") {
    const target = meta.target ?? selectionTarget(text);
    const term = englishTerm(text);
    const result = await bridge.freeTranslate([text], target, getState().translateEngine);
    const translation = result.translations[0]?.trim() ?? "";
    if (!translation) throw new Error("免费翻译没有返回译文，请重试或换一个翻译引擎");
    return { text, translation, target, term };
  }
  const { ai } = getState();
  if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
  if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
  const target = meta.target ?? selectionTarget(text);
  const term = englishTerm(text);
  const englishWord = Boolean(term) && target === "zh-CN";
  const prompt = buildSelectionPrompt(text, {
    target,
    context: meta.context ?? "",
    title: meta.title ?? meta.author ?? "",
    englishWord,
  });
  const raw = await bridge.aiChat({
    config: aiConfig("text"),
    model: ai.text.model.trim(),
    messages: [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user },
    ],
    temperature: 0.2,
    maxTokens: 1024,
  });
  const translation = parseSelectionTranslation(raw);
  if (!translation) throw new Error("模型没有返回译文，请重试或换一个写作模型");
  return { text, translation, target, term };
}

/** 免费翻译：一次把整批段落交给 Rust（§126），批量上限与 AI 模式相同（48 段）。 */
async function freeTranslateParagraphs(texts: string[]): Promise<string[]> {
  const result = await bridge.freeTranslate(texts, "zh-CN", getState().translateEngine);
  if (result.translations.length !== texts.length) {
    throw new Error("免费翻译没有按条返回译文，请重试或换一个翻译引擎");
  }
  return result.translations.map((t) => t.trim());
}

export async function aiGenerateStream(
  instruction: string,
  onChunk: (chunk: string) => void,
): Promise<{ stopped: boolean; sources: AiSource[] }> {
  const { ai, aiContext, aiTurns } = getState();
  if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
  if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
  const history = aiHistory(aiTurns);
  const refs = await collectAiReferences(instruction);
  const ask = stripAiMentions(instruction);
  const used = new Set(refs.map((ref) => ref.path));
  refs.push(...(await collectAiRetrieval(ask, used)));
  // 这条回答参考了哪些笔记：@ 引用进来的 + 当前这篇（真的给出去的时候才算）。
  const sources: AiSource[] = refs.map((ref) => ({ title: ref.title, path: ref.path }));
  const docPath = getState().docPath;
  const title = aiContext.title.trim();
  const sentWhole = aiContext.scope === "article" && Boolean(aiContext.article.trim());
  const sentPart = aiContext.scope === "selection" && Boolean(aiContext.selection.trim());
  if (docPath && aiContext.path === docPath && (sentWhole || sentPart)) {
    if (!sources.some((item) => item.path === docPath)) {
      sources.unshift({ title: title || basename(docPath), path: docPath });
    }
  }
  let text = "";
  let stopped = false;
  const unlisten = await bridge.onAiStream((chunk) => {
    text += chunk;
    onChunk(chunk);
  });
  try {
    stopped = await bridge.aiChatStream({
      config: aiConfig("text"),
      model: ai.text.model.trim(),
      messages: buildMessages(aiContext, ask, history, refs),
      temperature: 0.7,
      maxTokens: 2048,
      contextTokens: aiRefBudget(
        aiBudget(aiContext.scope, Boolean(aiContext.article.trim())),
        refs,
      ),
    });
  } finally {
    // 出错时 `text` 里可能是半截回复，但下面那行走不到，历史里不会留下断句。
    unlisten();
  }
  // 用户点了停止：半截回复留在面板上，但不进多轮历史，免得下一问拿着断句去生成。
  if (!stopped) rememberAiTurn(ask, text);
  return { stopped, sources };
}

/** 停止正在生成的回答/图片（用户点「停止」时调）。 */
export function cancelAi(): void {
  void bridge.aiCancel().catch(() => {});
}

export interface CompanionAskResult {
  stopped: boolean;
}

/**
 * 原文引用的 AI 伴读（PLAN §143）：把当前原文切成带编号的 `[S#]` 段落，
 * 连同历史与提问一起送进写作模型的流式通路。
 *
 * 和写作面板共用 `ai.text` 的接口配置与密钥，但不碰面板的对话历史（`aiTurns`）；
 * 伴读的上下文与对话只活在这篇原文的伴读栏里。
 */
export async function companionAskStream(
  article: { title: string; url: string },
  question: string,
  markdown: string,
  history: readonly CompanionMessage[],
  onChunk: (chunk: string) => void,
): Promise<CompanionAskResult> {
  const { ai } = getState();
  if (!ai.text.baseUrl.trim()) throw new Error("先到「AI 设置」里填写作模型的接口地址");
  if (!ai.text.model.trim()) throw new Error("先到「AI 设置」里填写作模型");
  const sources = companionSources(markdown);
  let text = "";
  const unlisten = await bridge.onAiStream((chunk) => {
    text += chunk;
    onChunk(chunk);
  });
  try {
    const stopped = await bridge.companionAskStream({
      config: aiConfig("text"),
      model: ai.text.model.trim(),
      messages: companionMessages({
        title: article.title,
        url: article.url,
        sources,
        question,
        history: companionHistory(history),
      }),
      temperature: 0.4,
      maxTokens: 1600,
      contextTokens: Math.max(2048, Math.ceil(COMPANION_CONTEXT_CHARS / 2.5)),
    });
    return { stopped };
  } finally {
    unlisten();
  }
}

export interface CompanionSaveInput {
  title: string;
  url: string;
  siteName?: string | null;
  question: string;
  answer: string;
  sources: readonly CompanionSource[];
}

/** 把一轮伴读问答存成 `伴读/` 下的笔记：提问、回答（保留 `[S#]`）、原文引用清单。 */
export async function saveCompanionNote(input: CompanionSaveInput): Promise<string | null> {
  const { vault } = getState();
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  const answer = input.answer.trim();
  if (!answer) return null;
  const path = await companionNotePath(vault, input.title, (candidate) => bridge.pathExists(candidate));
  const markdown = companionNoteMarkdown({
    title: input.title,
    url: input.url,
    siteName: input.siteName,
    dateKey: localDateKey(Date.now()),
    question: input.question,
    answer,
    sources: input.sources,
  });
  try {
    await bridge.createFile(path, markdown);
  } catch (err) {
    toast(`保存伴读笔记失败：${errorMessage(err)}`);
    return null;
  }
  touchSelf(path);
  await refreshTree();
  toast(`已存为伴读笔记：${basename(path)}`);
  return path;
}

/**
 * 让模型画一张图，存进笔记同级的 `assets/`，返回相对路径。
 *
 * 服务只给 URL 的话，交给 Rust 侧下载（WebView 里 fetch 别的域会被 CORS 挡）。
 */
export async function aiGenerateImage(instruction: string, keepOpen = false): Promise<string> {
  const { ai, aiContext, docPath } = getState();
  if (!ai.image.model.trim()) throw new Error("先到「AI 设置」里配好生图模型");
  if (!docPath) throw new Error("先打开一篇笔记，图片要存在笔记旁边");
  const prompt = buildImagePrompt(aiContext, stripAiMentions(instruction));
  if (!prompt) throw new Error("写一句话描述想要的图");

  const result = await bridge.aiImage({
    config: aiConfig("image"),
    model: ai.image.model.trim(),
    prompt,
  });
  const bytes = result.b64
    ? base64ToBytes(result.b64)
    : result.url
      ? await bridge.aiDownload(result.url)
      : [];
  if (bytes.length === 0) throw new Error("服务没有返回图片数据");

  const path = await bridge.saveAsset(docPath, bytes, "png", attachmentModeFor(getState().attachmentDirs, getState().vault), assetsNameFor(getState().attachmentNames, getState().vault));
  const alt = prompt.length > 40 ? `${prompt.slice(0, 40)}…` : prompt;
  editor?.insertImage(path, alt);
  // 面板里的对话还开着时别关：聊到一半配张图，关掉再重开就断了。
  if (!keepOpen) closeAiPanel();
  void flush();
  return path;
}

/** 把生成的内容插到光标处（有选区就替换掉）。 */
export function insertAiOutput(markdown: string, keepOpen = false): boolean {
  if (!editor?.insertMarkdown(markdown)) return false;
  if (!keepOpen) closeAiPanel();
  void flush();
  return true;
}

/**
 * 把一条回答追加到当前笔记末尾。
 *
 * 回答里的 `[《标题》]` 出处会转成 `[[标题]]`，来源不随纯文本丢掉。
 */
export async function appendAiAnswerToDoc(markdown: string, keepOpen = true): Promise<boolean> {
  if (!editor) return false;
  const text = citationsToLinks(markdown).trim();
  if (!text) return false;
  const current = readMarkdown().replace(/\s+$/, "");
  await editor.setMarkdown(current ? `${current}\n\n${text}\n` : `${text}\n`);
  syncDoc();
  refreshAiContext();
  toast("已追加到当前笔记");
  if (!keepOpen) closeAiPanel();
  return true;
}

/**
 * 把一条回答存成新笔记，放在当前笔记旁边（没打开笔记就放库根目录）。
 *
 * 文件名从回答第一行取，重名自动加序号；来源同样转成 `[[链接]]`，
 * 开头留一行说明这是 AI 生成的，方便以后核对。
 */
export async function saveAiAnswerAsNote(
  markdown: string,
  keepOpen = true,
): Promise<string | null> {
  const { vault, docPath } = getState();
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  const body = citationsToLinks(markdown).trim();
  if (!body) return null;
  const rawTitle = answerTitle(markdown);
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "AI 回答";
  const folder = docPath ? dirname(docPath) : vault;
  let path = join(folder, ensureMd(safeTitle));
  for (let index = 2; await bridge.pathExists(path); index += 1) {
    path = join(folder, ensureMd(`${safeTitle} ${index}`));
  }
  const day = new Date().toLocaleDateString("zh-CN");
  const content = `> 由 AI 生成 · ${day} · 来源在正文里用链接标出\n\n${body}\n`;
  try {
    await bridge.createFile(path, content);
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
  touchSelf(path);
  await refreshTree();
  toast(`已存为「${basename(path)}」`);
  if (!keepOpen) closeAiPanel();
  return path;
}

/**
 * 把 AI 回复里的图形 Artifact 导出成库里的「图形/<标题>.svg」。
 *
 * 思维导图现算静态 SVG，SVG 图解先清洗再补 XML 声明；同名覆盖，
 * 导出后刷新文件树并 toast 相对路径。
 */
export async function exportArtifact(artifact: Artifact): Promise<string | null> {
  const { vault } = getState();
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  const content = artifactExportContent(artifact);
  if (!content) {
    toast("图形内容为空，无法导出");
    return null;
  }
  const dir = `${vault.replace(/[\\/]+$/, "")}/${ARTIFACT_DIR}`;
  const path = artifactNotePath(vault, artifact.title, artifact.kind);
  try {
    if (!(await bridge.pathExists(dir))) await bridge.createDir(dir);
    await bridge.writeTextFile(path, content, false, false);
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
  touchSelf(path);
  await refreshTree();
  toast(`已导出图形：${artifactRelPath(artifact.title, artifact.kind)}`);
  return path;
}

/**
 * 把 AI 回复里的知识卡片导出到库里的「卡片/<套标题>/」：逐页 PNG（主进程文件树可读），
 * 外加一份带「知识卡片」标签的伴随笔记。同名覆盖；返回伴随笔记的绝对路径。
 *
 * 光栅化在 WebView 的离屏 canvas 里做（见 lib/cardRaster.ts），字节交给 Rust write_binary_file。
 */
export async function exportCardDeck(
  deck: CardDeck,
  options: { ratio?: CardRatio | string; theme?: CardThemeId | string } = {},
): Promise<string | null> {
  const { vault } = getState();
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  if (!deck || !deck.slides.length) {
    toast("卡片内容为空，无法导出");
    return null;
  }
  const ratio = normalizedCardRatio(options.ratio);
  const theme = options.theme;
  const root = vault.replace(/[\\/]+$/, "");
  const dirName = cardDeckDirName(deck.title);
  const dir = `${root}/${CARD_DIR}/${dirName}`;
  const base = { ratio, theme };
  try {
    if (!(await bridge.pathExists(dir))) await bridge.createDir(dir);
    const { renderCardPng } = await import("../lib/cardRaster");
    const fileNames: string[] = [];
    for (let index = 0; index < deck.slides.length; index += 1) {
      const png = await renderCardPng(deck, index, base);
      fileNames.push(png.fileName);
      await bridge.writeBinaryFile(`${dir}/${png.fileName}`, Array.from(png.bytes));
    }
    const notePath = `${root}/${cardNoteRelPath(deck.title)}`;
    await bridge.writeTextFile(notePath, cardDeckMarkdown(deck, fileNames, base), false, false);
    touchSelf(notePath);
    for (const fileName of fileNames) touchSelf(`${dir}/${fileName}`);
    await refreshTree();
    toast(`已导出卡片：${cardDeckRelDir(deck.title)} · ${fileNames.length} 张`);
    return notePath;
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
}

/** 导出单张卡片 PNG 到库里的「卡片/<套标题>/」，返回绝对路径与相对路径。 */
export async function exportCardSlide(
  deck: CardDeck,
  index: number,
  options: { ratio?: CardRatio | string; theme?: CardThemeId | string } = {},
): Promise<{ path: string; rel: string } | null> {
  const { vault } = getState();
  if (!vault) {
    toast("先打开一个库");
    return null;
  }
  if (!deck || !deck.slides.length) {
    toast("卡片内容为空，无法导出");
    return null;
  }
  const ratio = normalizedCardRatio(options.ratio);
  const root = vault.replace(/[\\/]+$/, "");
  const dir = `${root}/${CARD_DIR}/${cardDeckDirName(deck.title)}`;
  try {
    if (!(await bridge.pathExists(dir))) await bridge.createDir(dir);
    const { renderCardPng } = await import("../lib/cardRaster");
    const png = await renderCardPng(deck, index, { ratio, theme: options.theme });
    const abs = `${dir}/${png.fileName}`;
    await bridge.writeBinaryFile(abs, Array.from(png.bytes));
    touchSelf(abs);
    await refreshTree();
    const rel = cardSlideRelPath(deck.title, png.page, deck.slides[png.page]?.title ?? "");
    toast(`已导出卡片：${rel}`);
    return { path: abs, rel };
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
}

/** 从一段 AI 回复里解析知识卡片（验收 / 调试用；回复里没有合法卡片时返回 null）。 */
export function parseReplyCards(raw: string): CardDeck | null {
  return parseCardDeck(raw);
}

/* ── 专注 / 打字机 / 编辑区宽度 ─────────────────────────── */

/**
 * 这些是纯视图选项。设置存在设置文件里（跨库保留），同时写进 store，
 * 由 React 把 class 贴到 `#kn-editor` 上；控制器这边只管持久化。
 */
function applyWritingView(): void {
  applyTypewriterSpacing(settings.typewriter);
  editor?.setWritingMode({ focus: settings.focusMode, typewriter: settings.typewriter });
  setState({
    focusMode: settings.focusMode,
    typewriter: settings.typewriter,
    editorWidth: settings.editorWidth,
  });
}

/**
 * 打字机模式要把光标行顶到编辑区上方约 1/3 处，所以底部得留出足够空白，
 * 否则光标移到文末时滚不动，效果会失效。
 */
function applyTypewriterSpacing(on: boolean): void {
  const area = document.querySelector<HTMLElement>(".kn-editor-area");
  if (area) area.style.setProperty("--kn-typewriter-pad", on ? "38vh" : "0px");
}

export function toggleFocusMode(): void {
  settings = { ...settings, focusMode: !settings.focusMode };
  applyWritingView();
  void saveSettings();
}

export function toggleTypewriter(): void {
  settings = { ...settings, typewriter: !settings.typewriter };
  applyWritingView();
  void saveSettings();
}

export function setEditorWidth(width: EditorWidth): void {
  if (settings.editorWidth === width) return;
  settings = { ...settings, editorWidth: width };
  applyWritingView();
  void saveSettings();
}

/* ── 页面缩放（ArcMD pagezoom.go:14-158、prefs.go:24-27） ───────────── */

export const PAGE_ZOOM_MIN = 0.5;
export const PAGE_ZOOM_MAX = 2;
export const PAGE_ZOOM_STEP = 0.1;

/** 夹到 50%–200% 并四舍五入到整百分比（ArcMD prefs.go:354-367 NormalizePageZoom）。 */
export function normalizePageZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  const pct = Math.min(
    Math.round(PAGE_ZOOM_MAX * 100),
    Math.max(Math.round(PAGE_ZOOM_MIN * 100), Math.round(zoom * 100)),
  );
  return pct / 100;
}

/** 按整 10% 步进并归一化（ArcMD prefs.go:370-380 StepPageZoom）。 */
export function stepPageZoom(current: number, delta: number): number {
  return normalizePageZoom(current + delta * PAGE_ZOOM_STEP);
}

/**
 * 当前载入文档「打开时记下的默认缩放」（ArcMD document.go:300 的 baseZoom）。
 * 只在文档没有自己的 docZoom 时兜底，跟着每次载入重新记。
 */
let docZoomBase = 1;

/** 某篇文档的有效缩放：自己的 docZoom → 打开时记下的 baseZoom → 默认 settings.pageZoom（ArcMD pagezoom.go:26-38 pageZoomFor）。 */
export function pageZoomFor(path: string | null): number {
  if (path) {
    const saved = getState().docZooms[path];
    if (typeof saved === "number") return normalizePageZoom(saved);
  }
  return normalizePageZoom(path ? docZoomBase : settings.pageZoom);
}

/** 载入 / 关闭一篇文档后落定它自己的缩放（ArcMD pagezoom.go:26-38 pageZoomFor + document.go:300 d.baseZoom = a.defaultPageZoom()）。 */
function applyDocZoom(path: string | null): void {
  if (path !== null && getState().docZooms[path] === undefined) docZoomBase = normalizePageZoom(settings.pageZoom);
  setState({ pageZoom: pageZoomFor(path) });
}

/** 设置页面缩放：当前文档记下自己的 docZoom，同时把默认值改成新比例并存盘（ArcMD pagezoom.go:78-96 setPageZoomFor）；100% 也照常存 1。 */
export function setPageZoom(zoom: number): void {
  const next = normalizePageZoom(zoom);
  const { pageZoom, docPath, docZooms } = getState();
  const nextDocZooms = docPath ? { ...docZooms, [docPath]: next } : docZooms;
  if (pageZoom === next && nextDocZooms === docZooms && settings.pageZoom === next) return;
  settings = { ...settings, pageZoom: next, docZooms: nextDocZooms };
  setState({ pageZoom: next, docZooms: nextDocZooms });
  void saveSettings();
}

/** 更多菜单的 − / ＋ 按钮：按当前文档的缩放 ±10%，夹在 50%–200%（ArcMD pagezoom.go:99-131 stepPageZoomFor）。 */
export function zoomBy(delta: number): void {
  setPageZoom(stepPageZoom(getState().pageZoom, delta));
}

export function toggleSidebar(): void {
  setState((s) => ({ sidebarOpen: !s.sidebarOpen }));
}

/** 标题栏库菜单的展开状态：标题栏的库按钮与侧栏底部空间坞的 library 按钮共用（ArcMD sidebar.go:2821-2826 的 libraryFootButton）。 */
export function setVaultMenuOpen(open: boolean): void {
  if (getState().vaultMenuOpen !== open) setState({ vaultMenuOpen: open });
}

/** 鼠标蹭到窗口右边时临时浮出记忆 / 反向链接 / 标签：只改界面，不落盘。 */
export function peekRight(open: boolean): void {
  if (getState().rightPeek !== open) setState({ rightPeek: open });
}

export function setSidebarWidth(width: number): void {
  setState({ sidebarWidth: clamp(Math.round(width), SIDEBAR_MIN, SIDEBAR_MAX) });
}

export function resetSidebarWidth(): void {
  setState({ sidebarWidth: SIDEBAR_DEFAULT });
}

/* ── 窗口与快捷键 ───────────────────────────────────────── */

async function closeAll(): Promise<void> {
  if (getState().externalConflict) {
    throw new Error("请先在冲突对话框中解决外部修改，再关闭 KN");
  }
  await flush();
  if (persistTimer !== undefined) {
    window.clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  await persistNow();
  await saveSettings();
}

async function setupWindow(): Promise<void> {
  const win = getCurrentWindow();

  await win.onCloseRequested(async (event) => {
    event.preventDefault();
    let timeoutId: number | undefined;
    try {
      const timeout = new Promise<"timeout">((resolve) => {
        timeoutId = window.setTimeout(() => resolve("timeout"), CLOSE_TIMEOUT_MS);
      });
      const result = await Promise.race([closeAll().then(() => "closed" as const), timeout]);
      if (result === "timeout") {
        toast("保存仍在进行，已取消关闭，请稍后重试");
        return;
      }
      await win.destroy();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    }
  });

  const syncMaximized = async (): Promise<void> => {
    try {
      setState({ maximized: await win.isMaximized() });
    } catch {
      /* 窗口状态读不到不影响使用 */
    }
  };
  await win.onResized(() => void syncMaximized());
  await syncMaximized();

  await getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type !== "drop") return;
    for (const path of event.payload.paths) {
      if (IMAGE_EXT.test(path)) void insertImageFromPath(path);
    }
  });

  // 任务栏悬停提示里显示当前笔记。
  let lastTitle = "";
  subscribe(() => {
    const { vault, active } = getState();
    const title = [active ? basename(active) : null, spaceDisplayName(vault, getState().spaceNames)]
      .filter(Boolean)
      .join(" — ");
    const next = title || "KN";
    if (next === lastTitle) return;
    lastTitle = next;
    void win.setTitle(next).catch(() => undefined);
  });
}

/**
 * 焦点是不是在正文编辑器里（Crepe 的 ProseMirror 容器）。
 * 用来把「编辑器自己认领的」快捷键让出去，比如 Ctrl+B 加粗。
 */
function isEditorTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.closest(".ProseMirror") !== null;
}

/** 快捷键动作 → 实际要跑的东西（键位本身在 `keymap.ts` 里，跟着设置走）。 */
const KEYMAP_RUNNERS: Record<string, (event: KeyboardEvent) => void> = {
  save: () => void flush(),
  new: newNote,
  "close-tab": () => {
    const { active } = getState();
    if (active) closeTab(active);
  },
  "open-vault": () => void pickAndOpenVault(),
  switch: () => openPalette("all"),
  palette: () => openPalette("all"),
  "replace-all": openReplaceAll,
  search: () => openPalette("all"),
  "cycle-tab": (event) => cycleTab(event.shiftKey ? -1 : 1),
  sidebar: toggleSidebar,
  right: toggleRight,
  appearance: openAppearance,
  overview: () => void openOverview(),
  ai: openAiPanel,
  agent: openAgentPanel,
  focus: toggleFocusMode,
  typewriter: toggleTypewriter,
  "zoom-in": () => zoomBy(1),
  "zoom-out": () => zoomBy(-1),
  "zoom-reset": () => setPageZoom(1),
  "new-folder": () => {
    const { vault } = getState();
    if (vault) void beginCreate(vault, "folder");
  },
  daily: () => void createDailyNote(),
  back: goBack,
  forward: goForward,
  "full-width": () => setEditorWidth(getState().editorWidth === "full" ? "content" : "full"),
  reload: () => void reloadActive(),
};

function setupShortcuts(): void {
  window.addEventListener("keydown", (event) => {
    if (getState().dialog) return;
    // 快捷键设置页开着时全局键位一律让开：录制要用键盘，别录着录着把动作跑了。
    if (getState().keymapOpen) return;
    if (getState().graphOpen) return;
    // 复习界面自己处理键盘（空格、1–4、回车、Esc），全局快捷键一律让开。
    if (getState().memoryMode === "review") return;
    // 光标在正文里时，编辑器自己也认领的键要让开（眼下是 Ctrl+B 加粗）。
    // 只让「侧栏」这一条，而且只在它还绑在 Ctrl+B 上时：别的（Ctrl+S / Ctrl+O / Ctrl+P …）在正文里得照常生效。
    if (isEditorTarget(event.target) && event.key.toLowerCase() === "b" && getState().keymap["sidebar"] === "Ctrl+B") {
      return;
    }
    const hit = actionForEvent(getState().keymap, event);
    if (!hit) return;
    const run = KEYMAP_RUNNERS[hit.actionId];
    if (!run) return;
    event.preventDefault();
    run(event);
  });
}

/* ── 索引 ───────────────────────────────────────────────── */

function stopIndexPolling(): void {
  if (indexPollTimer !== undefined) {
    window.clearTimeout(indexPollTimer);
    indexPollTimer = undefined;
  }
}

/** 打开库后建索引：先清掉旧数据，后台扫描，扫描完再拉笔记和标签。 */
async function startVaultIndex(vault: string): Promise<void> {
  const epoch = ++indexEpoch;
  stopIndexPolling();
  setState({ indexStatus: null, notes: [], tags: [], backlinks: [] });
  const status = await quiet(bridge.startIndex(vault));
  if (!status || epoch !== indexEpoch) return;
  setState({ indexStatus: status });
  if (status.ready) await refreshIndexData(epoch);
  else pollIndex(epoch);
}

function pollIndex(epoch: number): void {
  indexPollTimer = window.setTimeout(async () => {
    indexPollTimer = undefined;
    if (epoch !== indexEpoch) return;
    const status = await quiet(bridge.indexStatus());
    if (!status || epoch !== indexEpoch) return;
    setState({ indexStatus: status });
    if (status.ready) await refreshIndexData(epoch);
    else pollIndex(epoch);
  }, INDEX_POLL_MS);
}

function stopVaultIndex(): void {
  indexEpoch += 1;
  stopIndexPolling();
  void quiet(bridge.stopIndex());
}

export async function rebuildVaultIndex(): Promise<void> {
  const epoch = indexEpoch;
  const status = await quiet(bridge.rebuildIndex());
  if (!status || epoch !== indexEpoch) return;
  setState({ indexStatus: status });
  if (status.ready) await refreshIndexData(epoch);
  else pollIndex(epoch);
  toast("索引已重建");
}

/** 重新拉取笔记、标签，并刷新当前文档的反向链接和链接状态。 */
export async function refreshIndexData(epoch = indexEpoch): Promise<void> {
  const [notes, tags] = await Promise.all([
    quiet(bridge.listNotes()),
    quiet(bridge.listTags()),
  ]);
  if (epoch !== indexEpoch) return;
  if (epoch !== indexEpoch) return;
  setState({ ...(notes ? { notes } : {}), ...(tags ? { tags } : {}) });
  if (getState().graphOpen) void refreshGraphData();
  await Promise.all([refreshBacklinks(), refreshLinkStates()]);
}

async function refreshBacklinks(): Promise<void> {
  const path = loadedPath;
  if (!path || !getState().vault) {
    setState({ backlinks: [] });
    return;
  }
  const links = await quiet(bridge.backlinks(path));
  if (path !== loadedPath || links === null) return;
  setState({ backlinks: links });
}

/** 给当前文档里的 wikilink 标上「指向的笔记不存在」。 */
async function refreshLinkStates(): Promise<void> {
  const root = document.getElementById("kn-editor");
  if (!root || !getState().vault) return;
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>("span[data-type='wikilink']"),
  );
  if (nodes.length === 0) return;
  const targets: string[] = [];
  for (const node of nodes) {
    const target = (node.dataset.target ?? "").split("#")[0].trim();
    if (target && !targets.includes(target)) targets.push(target);
  }
  if (targets.length === 0) return;
  const resolved = await quiet(bridge.resolveLinks(targets));
  if (!resolved || resolved.length !== targets.length) return;
  const exists = new Map<string, boolean>();
  targets.forEach((target, i) => exists.set(target, resolved[i].path !== null));
  for (const node of nodes) {
    const target = (node.dataset.target ?? "").split("#")[0].trim();
    node.classList.toggle("is-missing", target !== "" && exists.get(target) === false);
  }
}

/* ── 外部改动 ───────────────────────────────────────────── */

async function onVaultChanged(payload: bridge.VaultChangedPayload): Promise<void> {
  const s = getState();
  if (s.phase !== "ready" || !s.vault) return;
  let structural = payload.structural;
  debug(
    "vault-changed",
    payload.changes.map((change) => ({
      kind: change.kind,
      path: basename(change.path),
      self: isSelfTouched(change.path),
      active: loadedPath !== null && samePath(change.path, loadedPath),
    })),
  );
  for (const change of payload.changes) {
    if (change.kind === "removed") {
      // 删除一律处理：自己删的也要关掉对应的标签。
      await handleRemoved(change);
      continue;
    }
    if (!isSelfTouched(change.path) && change.kind !== "modified") structural = true;
    // 别的程序改了笔记：把磁盘上的新内容算作一次接触。
    if (!isSelfTouched(change.path) && change.path.toLowerCase().endsWith(".md")) {
      void touchMemoryExternal(change.path);
    }
    // 新建和修改只有落在当前文档上才可能影响编辑器。事件可能比「自写窗口」来得还慢
    // （大库上尤其如此），所以不靠时间判断，而是读一次磁盘：内容真的变了才重新载入。
    if (loadedPath !== null && samePath(change.path, loadedPath)) {
      await reloadIfChangedOnDisk();
    }
  }
  if (structural) await refreshTree();
  await refreshIndexData();
}

/** 当前文档来了一个新建或修改事件：磁盘上的内容确实变了才按外部改动处理。 */
async function reloadIfChangedOnDisk(): Promise<void> {
  const path = loadedPath;
  if (!path || switching || getState().saveState === "saving") return;
  const file = await quiet(bridge.readTextFile(path));
  if (file === null || path !== loadedPath || switching || file.content === lastSaved) return;
  if (hasUnsaved()) {
    const local = editor ? readMarkdown() : undefined;
    if (local !== undefined) {
      setState({ externalConflict: { path, local, remote: file.content } });
      debug("external-conflict", { path: basename(path), remote: "modified" });
    }
    return;
  }
  await reloadActive();
}

async function handleRemoved(change: bridge.VaultChange): Promise<void> {
  const path = loadedPath;
  if (path !== null && isWithin(change.path, path)) {
    if (hasUnsaved()) {
      setState({ externalConflict: { path, local: editor ? readMarkdown() : "", remote: null } });
    }
    else closeTab(path);
  } else {
    for (const tab of getState().tabs) {
      if (isWithin(change.path, tab.path)) closeTab(tab.path);
    }
  }
}

/** 当前文档在外部被改了：重新读入（此时文档没有未保存的改动）。 */
async function reloadActive(): Promise<void> {
  const path = loadedPath;
  if (!path || !editor) return;
  debug("reload", { path: basename(path), dirty });
  try {
    const file = await bridge.readTextFile(path);
    if (path !== loadedPath) return;
    if (hasUnsaved()) {
      setState({ externalConflict: { path, local: editor.getMarkdown(), remote: file.content } });
      return;
    }
    switching = true;
    try {
      loadedBom = file.bom;
      loadedCrlf = file.crlf;
      lastSaved = file.content;
      dirty = false;
      await editor.setMarkdown(file.content);
      markSaved();
    } finally {
      switching = false;
    }
    resolver?.rescan();
    setState({
      saveState: "saved",
      chars: file.content.length,
      outline: editor.getOutline(),
    });
    void refreshLinkStates();
  } catch (err) {
    toast(`无法重新载入「${basename(path)}」：${errorMessage(err)}`);
  }
}

export async function checkExternalConflict(): Promise<void> {
  const conflict = getState().externalConflict;
  if (!conflict || loadedPath !== conflict.path) return;
  const file = await quiet(bridge.readTextFile(conflict.path));
  if (file === null) {
    const exists = await quiet(bridge.pathExists(conflict.path));
    if (exists === false) setState({ externalConflict: { ...conflict, remote: null } });
    return;
  }
  if (hasUnsaved()) {
    setState({ externalConflict: { ...conflict, remote: file.content } });
  } else {
    setState({ externalConflict: null });
    await reloadActive();
  }
}

export async function keepLocalAfterExternalConflict(): Promise<void> {
  const conflict = getState().externalConflict;
  if (!conflict || loadedPath !== conflict.path || !editor) return;
  const latest = await quiet(bridge.readTextFile(conflict.path));
  const local = readMarkdown();
  if (latest === null) {
    const exists = await quiet(bridge.pathExists(conflict.path));
    if (exists !== false) return;
    try {
      await bridge.createFile(conflict.path, local);
    } catch (err) {
      toast(`恢复本地版本失败：${errorMessage(err)}`);
      return;
    }
    loadedBom = false;
    loadedCrlf = false;
    lastSaved = local;
    dirty = false;
    setState({ externalConflict: null, saveState: "saved", savedAt: Date.now() });
    markTabDirty(conflict.path, false);
    touchSelf(conflict.path);
    await refreshTree();
    void quiet(bridge.indexUpsert(conflict.path, local));
    toast("已在原位置恢复本地版本");
    return;
  }
  lastSaved = latest.content;
  loadedBom = latest.bom;
  loadedCrlf = latest.crlf;
  dirty = local !== latest.content;
  setState({ externalConflict: null });
  markTabDirty(conflict.path, dirty);
  if (dirty) await flush();
}

export async function useExternalVersion(): Promise<void> {
  const conflict = getState().externalConflict;
  if (!conflict || conflict.remote === null || loadedPath !== conflict.path || !editor) return;
  const latest = await quiet(bridge.readTextFile(conflict.path));
  if (latest === null) return;
  switching = true;
  try {
    loadedBom = latest.bom;
    loadedCrlf = latest.crlf;
    lastSaved = latest.content;
    dirty = false;
    await editor.setMarkdown(latest.content);
    setState({
      externalConflict: null,
      chars: latest.content.length,
      saveState: "saved",
      tabs: getState().tabs.map((tab) => tab.path === conflict.path ? { ...tab, dirty: false } : tab),
    });
  } finally {
    switching = false;
  }
}

export async function saveExternalCopy(): Promise<void> {
  const conflict = getState().externalConflict;
  if (!conflict || loadedPath !== conflict.path || !editor) return;
  const local = readMarkdown();
  const dot = conflict.path.lastIndexOf(".");
  const stem = dot > conflict.path.lastIndexOf("\\") ? conflict.path.slice(0, dot) : conflict.path;
  const extension = dot > conflict.path.lastIndexOf("\\") ? conflict.path.slice(dot) : ".md";
  let candidate = `${stem} (本地副本)${extension}`;
  let suffix = 2;
  while (await bridge.pathExists(candidate)) {
    candidate = `${stem} (本地副本 ${suffix})${extension}`;
    suffix += 1;
  }
  try {
    await bridge.createFile(candidate, local);
    touchSelf(candidate);
    loadedPath = candidate;
    loadedBom = false;
    loadedCrlf = false;
    lastSaved = local;
    dirty = false;
    setState({ externalConflict: null });
    await refreshTree();
    openFile(candidate);
    setState({
      docPath: candidate,
      chars: local.length,
      saveState: "saved",
      savedAt: Date.now(),
      outline: editor.getOutline(),
      tabs: getState().tabs.map((tab) => tab.path === candidate ? { ...tab, dirty: false } : tab),
    });
    applyDocZoom(candidate);
    resolver?.rescan();
    void quiet(bridge.indexUpsert(candidate, local));
    void refreshBacklinks();
    void refreshLinkStates();
    void refreshActiveCurve();
    toast(`本地版本已另存为「${basename(candidate)}」`);
  } catch (err) {
    toast(`另存本地版本失败：${errorMessage(err)}`);
  }
}

/* ── 链接 ───────────────────────────────────────────────── */

/** 跟一个 wikilink：指向的笔记存在就打开，不存在就在当前笔记旁边建一篇。 */
export async function followLink(raw: string): Promise<void> {
  const { vault } = getState();
  if (!vault) return;
  const target = raw.split("#")[0].trim();
  if (!target) return;
  const resolved = await quiet(bridge.resolveLinks([target]));
  const existing = resolved?.[0]?.path ?? null;
  if (existing) {
    await openFileAndFocus(existing);
    return;
  }

  const segments = target.replace(/\\/g, "/").split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." || segment === ".." || validateName(segment) !== null,
    )
  ) {
    toast("链接目标不是合法的文件名");
    return;
  }
  let dir = loadedPath ? dirname(loadedPath) : vault;
  for (const segment of segments.slice(0, -1)) dir = join(dir, segment);
  const path = join(dir, ensureMd(segments[segments.length - 1]));
  try {
    if (!(await bridge.pathExists(path))) {
      await bridge.createFile(path, "");
      touchSelf(path);
      debug("created", basename(path));
      await refreshTree();
    }
  } catch (err) {
    toast(`无法创建「${basename(path)}」：${errorMessage(err)}`);
    return;
  }
  await openFileAndFocus(path);
}

/* ── 面板与浮层 ─────────────────────────────────────────── */

export function openPalette(mode: PaletteMode, query = ""): void {
  paletteSeq += 1;
  suggest?.close();
  setState({ palette: { mode, query, seq: paletteSeq }, suggest: null });
}

export function closePalette(): void {
  setState({ palette: null });
}

/** 把键盘焦点还给编辑器（浮层关闭之后）。 */
export function focusEditor(): void {
  editor?.getView().focus();
}

/** 点击大纲里的一项：跳到那个标题。 */
export function revealOutline(index: number): void {
  const item = getState().outline[index];
  if (!item) return;
  focusEditor();
  editor?.revealPos(item.pos);
}

/** 点击补全里的一项（`[[` 笔记 / `:` 表情 / `@` 日期共用）。 */
export function acceptSuggest(index: number): void {
  suggest?.accept(index);
}

/** 全文搜索；返回 null 表示已经有更新的查询在跑，这次的结果作废。 */
export async function runSearch(
  query: string,
): Promise<bridge.SearchResponse | null> {
  const seq = ++searchSeq;
  if (!query.trim() || !getState().vault) {
    return { elapsedMs: 0, ready: true, total: 0, truncated: false, hits: [] };
  }
  const result = await quiet(bridge.searchNotes(query, SEARCH_LIMIT));
  if (seq !== searchSeq) return null;
  return result;
}

/** 打开一条搜索结果，并选中命中的文字。 */
export async function openSearchHit(
  hit: bridge.SearchHit,
  term?: string,
): Promise<void> {
  closePalette();
  openFile(hit.path);
  await syncDoc();
  if (!term) return;
  focusEditor();
  editor?.selectText(term);
}

/* ── 在所有文档中查找和替换（ArcMD replace.go） ─────────── */

/** ArcMD replace.go:32-44 openReplaceAll：编辑区里选中的单行短文字带进「查找」。 */
export function openReplaceAll(): void {
  const selected = window.getSelection()?.toString() ?? "";
  const seed =
    selected && !/[\r\n]/.test(selected) && Array.from(selected).length <= 80 ? selected : "";
  paletteSeq += 1;
  setState({ palette: null, replaceOpen: true, replaceSeed: seed });
}

/** 关掉「在所有文档中查找和替换」对话框。 */
export function closeReplaceAll(): void {
  setState({ replaceOpen: false });
}

/** 与 ArcMD replace.go:46 的 replaceLimit 同值：替换时最多扫这么多篇命中文档。 */
const REPLACE_LIMIT = 500;

interface ReplacedFile {
  path: string;
  before: string;
  after: string;
  bom: boolean;
  crlf: boolean;
}

/** 上一次替换过的文件：撤销时只把「内容还等于替换结果」的那些写回去。 */
let lastReplaced: ReplacedFile[] = [];

export interface ReplaceSummary {
  docs: number;
  count: number;
  failed: number;
}

/**
 * 在所有文档中查找和替换（ArcMD replace.go:107-216 replaceEverywhere / :77-105 replaceFold）：
 * 按索引搜出的命中逐篇读盘、大小写不敏感地全量替换、写回并更新索引；最后提示替换了
 * 多少篇、多少处，并在提示条上挂一个「撤销」。没有可替换的内容时照 ArcMD 的提示说话。
 */
export async function replaceAllAcross(findRaw: string, withText: string): Promise<ReplaceSummary> {
  const find = findRaw.trim();
  const summary: ReplaceSummary = { docs: 0, count: 0, failed: 0 };
  if (!find || !getState().vault) return summary;
  await flush();
  const response = await quiet(bridge.searchNotes(find, REPLACE_LIMIT));
  const hits = response?.hits ?? [];
  if (hits.length === 0) {
    toast("没有可替换的文档。");
    return summary;
  }
  const changed: ReplacedFile[] = [];
  for (const hit of hits) {
    const file = await quiet(bridge.readTextFile(hit.path));
    if (!file) {
      summary.failed += 1;
      continue;
    }
    const next = replaceFold(file.content, find, withText);
    if (next.count === 0 || next.text === file.content) continue;
    try {
      await bridge.writeTextFile(hit.path, next.text, file.bom, file.crlf, file.content);
    } catch {
      summary.failed += 1;
      continue;
    }
    changed.push({ path: hit.path, before: file.content, after: next.text, bom: file.bom, crlf: file.crlf });
    summary.docs += 1;
    summary.count += next.count;
    touchSelf(hit.path);
    if (loadedPath !== null && samePath(loadedPath, hit.path)) {
      // 与 renameTagEverywhere 同法：先记成「已保存」，避免 onMarkdown 又把旧内容存一遍。
      lastSaved = next.text;
      dirty = false;
      markTabDirty(hit.path, false);
      if (editor) await editor.setMarkdown(next.text);
      markSaved();
    }
    void quiet(bridge.indexUpsert(hit.path, next.text));
  }
  if (summary.docs === 0) {
    toast(summary.failed > 0 ? "没有可替换的文档，" + summary.failed + " 篇失败。" : "没有可替换的文档。");
    return summary;
  }
  lastReplaced = changed;
  await refreshIndexData();
  const note = summary.failed > 0 ? "，" + summary.failed + " 篇失败" : "";
  toast("已在 " + summary.docs + " 篇文档中替换 " + summary.count + " 处" + note, {
    label: "撤销",
    run: () => void undoReplaceAll(),
  });
  return summary;
}

/**
 * 撤销上一次全局替换（ArcMD replace.go:218-240 undoReplace）：磁盘上的内容还等于替换
 * 结果的文件写回原文；替换后又被改过的文档不动，最后提示有几篇没撤销。
 */
export async function undoReplaceAll(): Promise<number> {
  const changed = lastReplaced;
  lastReplaced = [];
  if (changed.length === 0) return 0;
  let restored = 0;
  let kept = 0;
  for (const item of changed) {
    const current = await quiet(bridge.readTextFile(item.path));
    if (!current || current.content !== item.after) {
      kept += 1;
      continue;
    }
    try {
      await bridge.writeTextFile(item.path, item.before, item.bom, item.crlf, item.after);
    } catch {
      kept += 1;
      continue;
    }
    restored += 1;
    touchSelf(item.path);
    if (loadedPath !== null && samePath(loadedPath, item.path)) {
      lastSaved = item.before;
      dirty = false;
      markTabDirty(item.path, false);
      if (editor) await editor.setMarkdown(item.before);
      markSaved();
    }
    void quiet(bridge.indexUpsert(item.path, item.before));
  }
  await refreshIndexData();
  if (kept > 0) toast(kept + " 篇文档在替换后又被修改，没有撤销。");
  else if (restored > 0) toast("已撤销：" + restored + " 篇文档恢复原样。");
  return restored;
}

/** 打开一条反向链接，并选中其中指向 path 的那个 wikilink。 */
export async function openBacklink(
  link: bridge.Backlink,
  path: string,
): Promise<void> {
  openFile(link.path);
  await syncDoc();
  focusEditor();
  const view = editor?.getView();
  if (!view) return;
  const nodes: { pos: number; target: string }[] = [];
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "wikilink") {
      nodes.push({ pos, target: String(node.attrs.target ?? "") });
    }
    return true;
  });
  if (nodes.length === 0) return;
  const resolved = await quiet(
    bridge.resolveLinks(nodes.map((node) => node.target.split("#")[0].trim())),
  );
  if (!resolved || resolved.length !== nodes.length) return;
  const index = resolved.findIndex(
    (item) => item.path !== null && samePath(item.path, path),
  );
  if (index >= 0) editor?.selectNode(nodes[index].pos);
}

export interface CommandItem {
  id: string;
  title: string;
  hint?: string;
  keywords: string;
  run: () => void;
  /** 分组小标签，画在标题左边（ArcMD palette.go:1094 的 kind）。 */
  group: string;
}

/** 系统文件管理器入口；测试 / 平台可替换（ArcMD app.go:306-307 的 revealFile 注入点同法）。 */
let revealFile: (path: string) => Promise<void> = revealItemInDir;

export function setRevealFile(fn: ((path: string) => Promise<void>) | null): void {
  revealFile = fn ?? revealItemInDir;
}

/** 在系统资源管理器里显示文件或文件夹；对应 ArcMD 的 app.go:2363-2373 revealIn。 */
export function revealInExplorer(path: string): void {
  void revealFile(path).catch((err) => toast(`无法在资源管理器中显示：${errorMessage(err)}`));
}

/** 剪贴板写入入口；验收可替换（ArcMD copyEntryPaths 走 ui.Current().WriteClipboard）。 */
let copyText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text);

export function setCopyText(fn: ((text: string) => Promise<void>) | null): void {
  copyText = fn ?? ((text) => navigator.clipboard.writeText(text));
}

/** 保存对话框入口（验收可替换，不弹原生对话框）；具体实现与 VocabWindow 共用 lib/saveDialog。 */
export { setSaveFile, pickSavePath, setOpenFile, pickOpenPath };

/** 复制节点路径（ArcMD copypath.go:15-38 / :94-117 copyEntryPaths）：相对路径按库根、正斜杠；绝对路径用系统路径。 */
export function copyEntryPath(path: string, absolute: boolean): void {
  const { vault } = getState();
  const text = absolute ? path : vault ? relativeCopyPath(vault, path) : null;
  if (!text) {
    toast("无法获取路径。");
    return;
  }
  void copyText(text)
    .then(() => toast(absolute ? "已复制绝对路径" : "已复制相对路径"))
    .catch((err) => toast(`无法复制路径：${errorMessage(err)}`));
}

export function getCommands(): CommandItem[] {
  return [
    {
      id: "keymap",
      group: "设置",
      title: "快捷键…",
      keywords: "keymap shortcut 快捷键 键位 绑定 设置",
      run: openKeymap,
    },
    {
      id: "search",
      group: "查找",
      title: "全文搜索",
      hint: keyHint("search"),
      keywords: "search 搜索 查找",
      run: () => openPalette("all"),
    },
    {
      id: "replace-all",
      group: "查找",
      title: "在所有文档中查找和替换",
      hint: keyHint("replace-all"),
      keywords: "replace all find 替换 查找 全部",
      run: openReplaceAll,
    },
    {
      id: "switch",
      group: "查找",
      title: "快速切换笔记",
      hint: keyHint("switch"),
      keywords: "open switch 打开 切换",
      run: () => openPalette("all"),
    },
    {
      id: "new",
      group: "文件",
      title: "新建笔记",
      hint: keyHint("new"),
      keywords: "new note 新建",
      run: newNote,
    },
    {
      id: "save",
      group: "文件",
      title: "保存当前笔记",
      hint: keyHint("save"),
      keywords: "save 保存",
      run: () => void flush(),
    },
    {
      id: "close-tab",
      group: "文件",
      title: "关闭当前标签页",
      hint: keyHint("close-tab"),
      keywords: "close tab 关闭",
      run: () => {
        const { active } = getState();
        if (active) closeTab(active);
      },
    },
    {
      id: "reveal-doc",
      group: "文件",
      title: "在资源管理器中显示文档",
      keywords: "reveal explorer folder 资源管理器 显示 文件夹 位置",
      run: () => {
        const { active } = getState();
        if (active) revealInExplorer(active);
      },
    },
    {
      id: "git-version",
      group: "文件",
      title: "版本管理…",
      keywords: "git github version 版本 仓库 分支 远程 自动提交 同步",
      run: openGitDialog,
    },
    {
      id: "git-commit",
      group: "文件",
      title: "立即提交到 Git",
      keywords: "git commit push 提交 推送 版本 保存",
      run: () => void commitWorkspace(false),
    },
    {
      id: "sidebar",
      group: "视图",
      title: "显示或隐藏侧栏",
      hint: keyHint("sidebar"),
      keywords: "sidebar 侧栏 文件",
      run: toggleSidebar,
    },
    {
      id: "right",
      group: "视图",
      title: "显示或隐藏右侧面板",
      hint: keyHint("right"),
      keywords: "memory backlinks tags 记忆 反向链接 标签",
      run: toggleRight,
    },
    {
      id: "outline",
      group: "视图",
      title: "显示或隐藏文章目录",
      keywords: "outline toc headings 大纲 目录 标题",
      run: toggleOutline,
    },
    {
      id: "rebuild",
      group: "索引",
      title: "重建索引",
      keywords: "index rebuild 索引",
      run: () => void rebuildVaultIndex(),
    },
    {
      id: "graph",
      group: "图谱",
      title: "关系图谱",
      keywords: "graph links 知识 网络 图谱",
      run: () => void openGraph(),
    },
    {
      id: "memory-overview",
      group: "记忆",
      title: "记忆总览",
      hint: keyHint("overview"),
      keywords: "memory 记忆 曲线 总览 遗忘",
      run: () => void openOverview(),
    },
    {
      id: "ai-write",
      group: "AI",
      title: "AI 写作…",
      hint: keyHint("ai"),
      keywords: "ai 写作 续写 改写 生成 助手",
      run: openAiPanel,
    },
    {
      id: "ai-settings",
      group: "AI",
      title: "AI 设置…",
      keywords: "ai 模型 接口 密钥 model api",
      run: openAiSettings,
    },
    {
      id: "agent-write",
      group: "AI",
      title: "Agent 对话…",
      hint: keyHint("agent"),
      keywords: "agent acp dsh 智能体 对话 工具",
      run: openAgentPanel,
    },
    {
      id: "agent-settings",
      group: "AI",
      title: "Agent 设置…",
      keywords: "agent acp dsh 命令 智能体设置",
      run: openAgentSettings,
    },
    {
      id: "memory-review",
      group: "记忆",
      title: "开始复习",
      keywords: "memory review 记忆 复习 今日",
      run: () => void startReview(),
    },
    {
      id: "new-title",
      group: "文件",
      title: "新建笔记…",
      keywords: "new note title 新建笔记 标题",
      run: () => void createNoteFromTitlePrompt(),
    },
    {
      id: "daily-note",
      group: "文件",
      title: "打开今日笔记",
      hint: keyHint("daily"),
      keywords: "daily note journal 每日 日记",
      run: () => void createDailyNote(),
    },
    {
      id: "new-folder",
      group: "文件",
      title: "新建文件夹",
      hint: keyHint("new-folder"),
      keywords: "new folder 新建 文件夹",
      run: () => {
        const { vault } = getState();
        if (vault) void beginCreate(vault, "folder");
      },
    },
    {
      id: "back",
      group: "导航",
      title: "后退",
      hint: keyHint("back"),
      keywords: "back history 后退 返回 历史",
      run: goBack,
    },
    {
      id: "forward",
      group: "导航",
      title: "前进",
      hint: keyHint("forward"),
      keywords: "forward history 前进 历史",
      run: goForward,
    },
    {
      id: "reload-doc",
      group: "文件",
      title: "从磁盘重新载入",
      hint: keyHint("reload"),
      keywords: "reload 重新载入 刷新 磁盘",
      run: () => void reloadActive(),
    },
    {
      id: "full-width",
      group: "视图",
      title: "切换全宽显示",
      hint: keyHint("full-width"),
      keywords: "full width 全宽 铺满 列宽",
      run: () => setEditorWidth(getState().editorWidth === "full" ? "content" : "full"),
    },
    {
      id: "template-note",
      group: "文件",
      title: "从模板新建笔记…",
      keywords: "template 模板 新建 笔记",
      run: () => void createNoteFromTemplate(),
    },
    {
      id: "export-html",
      group: "导出",
      title: "导出当前笔记为 HTML…",
      keywords: "export html 导出 网页",
      run: () => void exportCurrentNote("html"),
    },
    {
      id: "export-pdf",
      group: "导出",
      title: "打印 / 导出当前笔记为 PDF…",
      keywords: "export pdf print 导出 打印",
      run: () => void exportCurrentNote("pdf"),
    },
    {
      id: "focus-mode",
      group: "视图",
      title: "专注模式",
      hint: keyHint("focus"),
      keywords: "focus 专注 写作 沉浸",
      run: toggleFocusMode,
    },
    {
      id: "typewriter",
      group: "视图",
      title: "打字机模式",
      hint: keyHint("typewriter"),
      keywords: "typewriter 打字机 居中 滚动",
      run: toggleTypewriter,
    },
    ...EDITOR_WIDTHS.map((item) => ({
      id: `width-${item.id}`,
      group: "视图",
      title: `编辑区宽度：${item.label}`,
      keywords: `width 宽度 列宽 ${item.label}`,
      run: () => setEditorWidth(item.id),
    })),
    {
      id: "zoom-in",
      group: "视图",
      title: "放大页面",
      hint: keyHint("zoom-in"),
      keywords: "zoom in 放大 页面 缩放",
      run: () => zoomBy(1),
    },
    {
      id: "zoom-out",
      group: "视图",
      title: "缩小页面",
      hint: keyHint("zoom-out"),
      keywords: "zoom out 缩小 页面 缩放",
      run: () => zoomBy(-1),
    },
    {
      id: "zoom-reset",
      group: "视图",
      title: "重置页面缩放为 100%",
      hint: keyHint("zoom-reset"),
      keywords: "zoom reset 重置 100 页面 缩放",
      run: () => setPageZoom(1),
    },
    {
      id: "memory-review-note",
      group: "记忆",
      title: "复习当前笔记",
      keywords: "memory review 记忆 复习 当前",
      run: () => void reviewNoteNow(),
    },
    {
      id: "open-vault",
      group: "文件",
      title: "打开库…",
      hint: keyHint("open-vault"),
      keywords: "vault 库 打开",
      run: () => void pickAndOpenVault(),
    },
    {
      id: "new-vault",
      group: "文件",
      title: "新建库…",
      keywords: "vault 库 新建",
      run: () => void pickAndCreateVault(),
    },
    {
      id: "close-vault",
      group: "文件",
      title: "关闭库",
      keywords: "vault 库 关闭",
      run: closeVault,
    },
  ];
}

/* ── 记忆曲线与复习 ─────────────────────────────────────── */

const MEMORY_REFRESH_MS = 250;
const MEMORY_TICK_MS = 60_000;
let lastBackupCheckMs = 0;

/** 每次打开或关闭库加一，用来丢弃过期的记忆查询结果。 */
let memoryEpoch = 0;
let memoryCurveSeq = 0;
let memoryRefreshTimer: number | undefined;
let memoryTickTimer: number | undefined;
let memoryReminderTimer: number | undefined;

/** 现在的时刻、今天零点（本地）和本地时区偏移（毫秒，东为正）。 */
function nowParts(): { nowMs: number; dayStartMs: number; tzOffsetMs: number } {
  const now = Date.now();
  const d = new Date(now);
  return {
    nowMs: now,
    dayStartMs: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
    tzOffsetMs: -d.getTimezoneOffset() * 60_000,
  };
}

/** 绝对路径 → 记忆库用的相对路径（`/` 分隔）。 */
function memoryRel(path: string): string {
  const { vault } = getState();
  if (!vault) return path.replace(/\\/g, "/");
  return relativeTo(vault, path).replace(/\\/g, "/");
}

/** 文件树指示用：某篇笔记现在的记忆强度。 */
export function briefOf(path: string): MemoryBrief | undefined {
  return getState().memoryBriefs[memoryRel(path).toLowerCase()];
}

/** 笔记相对路径 → 绝对路径。 */
function absOf(rel: string): string {
  const { vault } = getState();
  return vault ? join(vault, rel.replace(/\//g, "\\")) : rel;
}

/** 记忆强度表；内容没变时返回原来的对象，免得文件树整棵重画。 */
function briefMap(briefs: MemoryBrief[]): Record<string, MemoryBrief> {
  const next: Record<string, MemoryBrief> = {};
  for (const brief of briefs) next[brief.rel.toLowerCase()] = brief;
  const prev = getState().memoryBriefs;
  const keys = Object.keys(next);
  const same =
    keys.length === Object.keys(prev).length &&
    keys.every((key) => {
      const a = prev[key];
      const b = next[key];
      return (
        a !== undefined &&
        a.strength === b.strength &&
        a.dueMs === b.dueMs &&
        Math.abs(a.retention - b.retention) < 0.005
      );
    });
  return same ? prev : next;
}

async function openMemory(vault: string): Promise<void> {
  memoryEpoch += 1;
  const epoch = memoryEpoch;
  // 后端进程里的记忆库可能还开着上一个库（或者页面重载前同一个库）：先关掉。
  await quiet(memory.memoryClose());
  try {
    const status = await memory.memoryOpen(vault);
    const autoBackup = await memory.memoryBackupSettings().catch(() => true);
    if (epoch !== memoryEpoch) return;
    setState({
      memoryStatus: status,
      memorySettings: status.settings,
      memoryAutoBackup: autoBackup,
      memoryBackup: null,
      memoryCurve: null,
      memoryDue: null,
      memoryOverview: null,
      memoryForecast: null,
      memoryOverviewCurve: null,
      memoryBriefs: {},
      memoryMode: "none",
      review: null,
    });
    if (status.corruptRecovered) toast("记忆数据损坏，已重新建立；复习历史无法恢复");
    const backup = autoBackup ? await memory.memoryMaybeBackup().catch(() => null) : null;
    if (backup) setState({ memoryBackup: backup });
    void refreshMemory();
    void refreshActiveCurve();
    if (memoryTickTimer === undefined) {
      memoryTickTimer = window.setInterval(scheduleMemoryRefresh, MEMORY_TICK_MS);
    }
    void checkMemoryReminder();
    if (memoryReminderTimer === undefined) {
      memoryReminderTimer = window.setInterval(() => void checkMemoryReminder(), 20_000);
    }
  } catch (err) {
    if (epoch !== memoryEpoch) return;
    setState({ memoryStatus: null });
    toast(`记忆数据打开失败：${errorMessage(err)}`);
  }
}

function closeMemory(): void {
  memoryEpoch += 1;
  if (memoryTickTimer !== undefined) {
    window.clearInterval(memoryTickTimer);
    memoryTickTimer = undefined;
  }
  if (memoryRefreshTimer !== undefined) {
    window.clearTimeout(memoryRefreshTimer);
    memoryRefreshTimer = undefined;
  }
  void quiet(memory.memoryClose());
  setState({
    memoryStatus: null,
    memoryCurve: null,
    memoryCurveLoading: false,
    memoryDue: null,
    memoryOverview: null,
    memoryForecast: null,
    memoryOverviewCurve: null,
    memoryBackup: null,
    memoryBriefs: {},
    memoryMode: "none",
    memoryBusy: false,
    review: null,
  });
}

/** 重新取一遍待复习、概览、预测和强度表。 */
export async function refreshMemory(): Promise<void> {
  const s = getState();
  if (!s.vault || !s.memoryStatus) return;
  const epoch = memoryEpoch;
  const t = nowParts();
  try {
    const [status, due, overview, forecast, briefs] = await Promise.all([
      memory.memoryStatus(),
      memory.memoryDue(t.nowMs, t.dayStartMs),
      memory.memoryOverview(t.nowMs, t.dayStartMs, t.tzOffsetMs),
      memory.memoryForecast(s.memoryForecastDays, t.nowMs, t.dayStartMs),
      memory.memoryBriefs(t.nowMs),
    ]);
    if (epoch !== memoryEpoch) return;
    setState({
      memoryStatus: status,
      memorySettings: status.settings,
      memoryDue: due,
      memoryOverview: overview,
      memoryForecast: forecast,
      memoryBriefs: briefMap(briefs),
    });
  } catch (err) {
    if (epoch === memoryEpoch) debug("memory-refresh-failed", errorMessage(err));
  }
  void refreshActiveCurve();
}

/** 后端说记忆数据变了（也可能只是时间在走）：合并成一次刷新。 */
function scheduleMemoryRefresh(): void {
  if (!getState().memoryStatus) return;
  if (getState().memoryAutoBackup && Date.now() - lastBackupCheckMs > 15 * 60_000) {
    lastBackupCheckMs = Date.now();
    void memory.memoryMaybeBackup().then((backup) => {
      if (backup) setState({ memoryBackup: backup });
    }).catch((err: unknown) => debug("auto-backup-failed", errorMessage(err)));
  }
  if (memoryRefreshTimer !== undefined) window.clearTimeout(memoryRefreshTimer);
  memoryRefreshTimer = window.setTimeout(() => {
    memoryRefreshTimer = undefined;
    void refreshMemory();
  }, MEMORY_REFRESH_MS);
}

/** 当前文档的记忆曲线；没建档或被排除的笔记没有曲线。 */
export async function refreshActiveCurve(): Promise<void> {
  const path = getState().docPath;
  const seq = ++memoryCurveSeq;
  if (!path || !getState().memoryStatus) {
    setState({ memoryCurve: null, memoryCurveLoading: false });
    return;
  }
  setState({ memoryCurveLoading: true });
  const curve = await quiet(memory.memoryCurve(path));
  if (seq !== memoryCurveSeq) return;
  setState({ memoryCurve: curve, memoryCurveLoading: false });
}

/** 应用自己保存了一篇笔记：告诉后端改了多少，它决定算不算一次接触。 */
function touchMemory(path: string, markdown: string, previous: string): void {
  if (!getState().memoryStatus) return;
  void quiet(memory.memoryTouch(path, markdown, changedChars(previous, markdown)));
}

/** 别的程序改了库里的笔记：读一次盘，把新内容算作一次接触。 */
async function touchMemoryExternal(path: string): Promise<void> {
  if (!getState().memoryStatus) return;
  const file = await quiet(bridge.readTextFile(path));
  if (file === null) return;
  await quiet(memory.memoryTouch(path, file.content, file.content.length));
}

export async function openOverview(): Promise<void> {
  if (getState().phase !== "ready" || !getState().memoryStatus) return;
  setState({ memoryMode: "overview", memoryBusy: true });
  try {
    await refreshMemory();
    const s = getState();
    // 优先画当前文档的曲线；没有的话，拿最濒临遗忘的那篇来画。
    let pick: { curve: MemoryCurve; title: string } | null =
      s.memoryCurve && s.docPath
        ? { curve: s.memoryCurve, title: titleFromRel(memoryRel(s.docPath)) }
        : null;
    if (!pick) {
      const item = s.memoryOverview?.atRisk[0];
      const curve = item ? await quiet(memory.memoryCurve(absOf(item.rel))) : null;
      if (curve && item) pick = { curve, title: titleFromRel(item.rel) };
    }
    if (pick && getState().memoryMode === "overview") {
      setState({ memoryOverviewCurve: pick });
    }
  } finally {
    setState({ memoryBusy: false });
  }
}

export function closeMemoryView(): void {
  if (getState().memoryMode === "none") return;
  setState({ memoryMode: "none", review: null, memoryOverviewCurve: null });
  focusEditor();
}

/** 从总览或复习界面打开一篇笔记。 */
export function openMemoryNote(rel: string): void {
  openFile(absOf(rel));
}

export async function startReview(): Promise<void> {
  const s = getState();
  if (s.phase !== "ready" || !s.memoryStatus || s.memoryBusy) return;
  setState({ memoryBusy: true });
  try {
    await flush();
    const t = nowParts();
    const due = await memory.memoryDue(t.nowMs, t.dayStartMs);
    setState({ memoryDue: due });
    if (due.items.length === 0) {
      toast("今天没有要复习的笔记");
      return;
    }
    setState({
      memoryMode: "review",
      review: {
        items: due.items,
        index: 0,
        card: null,
        outcome: null,
        outcomeCurve: null,
        done: false,
        reviewed: 0,
      },
    });
    await loadReviewCard(0);
  } catch (err) {
    toast(`无法开始复习：${errorMessage(err)}`);
  } finally {
    setState({ memoryBusy: false });
  }
}

/** 不管到没到期，现在就复习当前这篇。 */
export async function reviewNoteNow(): Promise<void> {
  const s = getState();
  if (s.phase !== "ready" || !s.memoryStatus || s.memoryBusy || !s.docPath) return;
  setState({ memoryBusy: true });
  try {
    await flush();
    const curve = await memory.memoryCurve(s.docPath);
    const item: DueItem = {
      rel: curve.rel,
      stability: curve.stability,
      difficulty: curve.difficulty,
      retention: curve.retentionNow,
      dueMs: curve.dueMs,
      lastContactMs: curve.lastContactMs,
      overdueDays: 0,
      isNew: false,
    };
    setState({
      memoryMode: "review",
      review: {
        items: [item],
        index: 0,
        card: null,
        outcome: null,
        outcomeCurve: null,
        done: false,
        reviewed: 0,
      },
    });
    await loadReviewCard(0);
  } catch (err) {
    toast(`这篇笔记还不能复习：${errorMessage(err)}`);
  } finally {
    setState({ memoryBusy: false });
  }
}

async function loadReviewCard(index: number): Promise<void> {
  const review = getState().review;
  if (!review) return;
  const item = review.items[index];
  if (!item) {
    setState({ review: { ...review, index, card: null, outcome: null, outcomeCurve: null, done: true } });
    return;
  }
  const absPath = absOf(item.rel);
  setState({
    review: {
      ...review,
      index,
      card: {
        rel: item.rel,
        absPath,
        title: titleFromRel(item.rel),
        markdown: "",
        curve: null,
        loading: true,
        error: null,
      },
      outcome: null,
      outcomeCurve: null,
    },
  });
  const [file, curve] = await Promise.all([
    quiet(bridge.readTextFile(absPath)),
    quiet(memory.memoryCurve(absPath)),
  ]);
  const cur = getState().review;
  // 读盘期间用户可能已经翻到别的卡片了。
  if (!cur || !cur.card || cur.index !== index || cur.card.rel !== item.rel) return;
  setState({
    review: {
      ...cur,
      card: {
        ...cur.card,
        markdown: file?.content ?? "",
        curve,
        loading: false,
        error: file === null ? "无法读取这篇笔记" : null,
      },
    },
  });
}

export async function rateReview(rating: 1 | 2 | 3 | 4): Promise<void> {
  const s = getState();
  const review = s.review;
  if (!review || !review.card || review.outcome || s.memoryBusy) return;
  const rel = review.card.rel;
  setState({ memoryBusy: true });
  try {
    const outcome = await memory.memoryReview(review.card.absPath, rating);
    const curve = await quiet(memory.memoryCurve(review.card.absPath));
    const cur = getState().review;
    if (!cur || cur.card?.rel !== rel) return;
    setState({ review: { ...cur, outcome, outcomeCurve: curve, reviewed: cur.reviewed + 1 } });
    scheduleMemoryRefresh();
  } catch (err) {
    toast(`打分失败：${errorMessage(err)}`);
  } finally {
    setState({ memoryBusy: false });
  }
}

export async function nextReview(): Promise<void> {
  const review = getState().review;
  if (!review || !review.outcome || getState().memoryBusy) return;
  await loadReviewCard(review.index + 1);
}

/** 跳过这一篇（不打分）：它仍然算今天到期，下次打开复习还会出现。 */
export function skipReview(): void {
  const review = getState().review;
  if (!review || getState().memoryBusy) return;
  void loadReviewCard(review.index + 1);
}

export async function saveMemorySettings(next: MemorySettings): Promise<void> {
  if (!getState().memoryStatus) return;
  setState({ memoryBusy: true });
  try {
    const saved = await memory.memorySetSettings(next);
    setState({ memorySettings: saved });
    toast("记忆设置已保存");
    await refreshMemory();
  } catch (err) {
    toast(`保存设置失败：${errorMessage(err)}`);
  } finally {
    setState({ memoryBusy: false });
  }
}

export async function backupMemory(): Promise<void> {
  if (!getState().memoryStatus || getState().memoryBusy) return;
  setState({ memoryBusy: true });
  try {
    const info = await memory.memoryBackup();
    setState({ memoryBackup: info });
    toast("记忆数据已备份");
    await refreshMemory();
  } catch (err) {
    toast(`备份失败：${errorMessage(err)}`);
  } finally {
    setState({ memoryBusy: false });
  }
}

export async function setMemoryAutoBackup(enabled: boolean): Promise<void> {
  if (!getState().memoryStatus) return;
  try {
    await memory.memorySetBackupSettings(enabled);
    setState({ memoryAutoBackup: enabled });
    if (enabled) {
      const backup = await memory.memoryMaybeBackup().catch(() => null);
      if (backup) setState({ memoryBackup: backup });
    }
    toast(enabled ? "已开启每日自动备份" : "已关闭每日自动备份");
  } catch (err) {
    toast(`自动备份设置失败：${errorMessage(err)}`);
  }
}

export async function setMemoryReminder(enabled: boolean, time = getState().memoryReminderTime): Promise<void> {
  if (enabled) {
    const granted = await notificationPermission();
    if (!granted) {
      toast("系统通知权限未开启，无法发送复习提醒");
      return;
    }
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    toast("提醒时间格式无效");
    return;
  }
  setState({ memoryReminderEnabled: enabled, memoryReminderTime: time });
  localStorage.setItem("kn-memory-reminder", JSON.stringify({ enabled, time }));
  toast(enabled ? `已设置每日 ${time} 复习提醒` : "已关闭每日复习提醒");
}

async function notificationPermission(): Promise<boolean> {
  try {
    const { isPermissionGranted, requestPermission } = await import("@tauri-apps/plugin-notification");
    return await isPermissionGranted() || await requestPermission() === "granted";
  } catch {
    return false;
  }
}

async function checkMemoryReminder(): Promise<void> {
  const { memoryReminderEnabled, memoryReminderTime, memoryDue } = getState();
  if (!memoryReminderEnabled || !memoryDue || memoryDue.total === 0) return;
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [hour, minute] = memoryReminderTime.split(":").map(Number);
  if (currentMinutes < hour * 60 + minute) return;
  const key = `kn-memory-reminder-last:${new Date(now.getFullYear(), now.getMonth(), now.getDate()).toDateString()}`;
  if (localStorage.getItem(key)) return;
  try {
    const { sendNotification } = await import("@tauri-apps/plugin-notification");
    sendNotification({ title: "KN 复习提醒", body: `今天有 ${memoryDue.total} 篇笔记待复习。` });
    localStorage.setItem(key, "1");
  } catch {
    toast("发送复习提醒失败，请检查系统通知设置");
  }
}

export function setForecastDays(days: number): void {
  if (days !== 30 && days !== 90) return;
  setState({ memoryForecastDays: days });
  void refreshMemory();
}

/* ── 启动 ───────────────────────────────────────────────── */

export function boot(): void {
  if (booted) return; // StrictMode 下 effect 会跑两次
  booted = true;

  void (async () => {
    try {
      // 先读设置并应用主题，再建编辑器：否则深色下编辑器会先闪一下浅色。
      // 读设置最多等 2 秒，超时就按默认主题继续，不能让编辑器一直建不起来。
      const [raw, file] = await Promise.all([
        Promise.race([
          bridge.readSettings().catch(() => null),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
        ]),
        bridge.startupFile().catch(() => null),
      ]);
      settings = parseSettings(raw);
      applyKeymap();
      // 密钥在 Windows 凭据库（两类一条记录）；旧版把密钥存在设置文件里，读到就搬过去。
      let aiSecrets: AiSecrets = { ...EMPTY_AI_SECRETS };
      try {
        aiSecrets = parseAiSecrets(await bridge.readSecret());
      } catch {
        /* 凭据库读不出来就当没配密钥，请求时会给出明确报错 */
      }
      const legacySecret = readLegacyAiKey(raw);
      let legacySecretNeedsAttention = false;
      if (!aiSecrets.text && !aiSecrets.image && legacySecret) {
        aiSecrets = { text: legacySecret, image: "" };
        try {
          await bridge.writeSecret(serializeAiSecrets(aiSecrets));
          debug("ai-secret-migrated");
        } catch (err) {
          console.warn("AI 密钥无法迁移到 Windows 凭据库", err);
          legacySecretNeedsAttention = true;
        }
      }
      initTheme();
      setState({ recent: settings.recent, favorites: settings.favorites, recentCommands: settings.recentCommands, spaceIcons: settings.spaceIcons, spaceNames: settings.spaceNames, treeSorts: settings.treeSorts, attachmentDirs: settings.attachmentDirs, attachmentNames: settings.attachmentNames, gitConfigs: settings.gitConfigs, pageZoom: settings.pageZoom, docZooms: settings.docZooms, translateEngine: settings.translateEngine, ai: settings.ai, aiSecrets });
      setState({ webdavConfigs: settings.webdavConfigs, webdavHasPassword: false });
      setState({ agent: settings.agent });
      if (legacySecret && !legacySecretNeedsAttention) void saveSettings();
      if (legacySecretNeedsAttention) toast("旧版 AI 密钥还没搬进 Windows 凭据库；本次仍可用，但请检查凭据库后重新保存一次 AI 设置");
      try {
        const reminder = JSON.parse(localStorage.getItem("kn-memory-reminder") ?? "null") as { enabled?: unknown; time?: unknown } | null;
        if (reminder?.enabled === true && typeof reminder.time === "string" && /^\d{2}:\d{2}$/.test(reminder.time)) {
          setState({ memoryReminderEnabled: true, memoryReminderTime: reminder.time });
        }
      } catch {
        localStorage.removeItem("kn-memory-reminder");
      }
      await ensureEditor();
      // 编辑器建好之后再应用一次：建之前 editor 还是 null，专注/打字机/列宽会丢掉。
      applyWritingView();

      setupShortcuts();
      setupGlobalShortcuts();
      startGitAutoTimer();
      startWebDavAutoTimer();
      // 本机 MCP 服务随应用启动（只监听 127.0.0.1，令牌保护；失败不打断启动）。
      void startMcpServer();
      void quiet(bridge.onVaultChanged(onVaultChanged));
      void quiet(memory.onMemoryChanged(() => scheduleMemoryRefresh()));
      // Agent 面板的事件订阅：面板打开后按需重启进程，平时不拉起子进程。
      void listenAgentEventsOnce();
      try {
        await setupWindow();
      } catch (err) {
        console.error("窗口事件注册失败", err);
      }
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) void flush();
      });

      if (file) {
        await openVault(dirname(file), { openFile: file });
        return;
      }
      const target = await pickStartupVault();
      if (target) {
        await openVault(target);
        return;
      }
      setState({ phase: "welcome" });
    } catch (err) {
      setState({ phase: "welcome", error: errorMessage(err) });
    } finally {
      resolveReady();
    }
  })();
}

/* ── 调试钩子（自动化验收用） ───────────────────────────── */

interface KnDebug {
  ready: Promise<void>;
  getState: typeof getState;
  /** 编辑器里实际载入的文档（切换文档是异步的，状态里的 active 会先变）。 */
  loadedPath: () => string | null;
  /** 是否正在切换文档；为 true 时 loadedPath 已经是新路径，但内容还没写进编辑器。 */
  isSwitching: () => boolean;
  /** 最近的事件记录：提示、保存、外部改动、重新载入。 */
  debugLog: () => DebugEntry[];
  openVaultAt: (path: string) => Promise<void>;
  relocateSpaceTo: (dir: string) => Promise<boolean>;
  closeVault: () => void;
  syncDoc: () => Promise<void>;
  flush: () => Promise<void>;
  getMarkdown: () => string;
  /** 增量规范序列化（大文档保存用的那条路）。 */
  getMarkdownFast: () => string;
  /** 绕开块缓存整篇跑一次分段器：给性能探针校验「增量 == 整篇」用。 */
  getMarkdownFull: () => string;
  /** 空间主题的当前值 / 改一项（自动化与截图脚本用，界面走 setSpace）。 */
  spaceTheme: () => SpaceTheme;
  setSpace: (patch: Partial<SpaceTheme>) => void;
  /** 正文排版的当前值 / 改一项（自动化与截图脚本用，界面走设置面板）。 */
  docStyle: () => DocStyle;
  glass: () => boolean;
  goBack: () => void;
  goForward: () => void;
  openHome: () => void;
  setDocStyle: (patch: Partial<DocStyle>) => void;
  setGlass: (next: boolean) => void;
  /** 打开外观设置面板（验收脚本用它驱动界面，而不是直接改设置）。 */
  openAppearance: () => void;
  /** 快捷键：生效表 / 改一个 / 恢复默认 / 开关设置页（自动化脚本用）。 */
  keymap: () => ResolvedKeymap;
  bindKey: (actionId: string, key: string | null) => KeymapBindResult;
  resetKeymap: () => void;
  openKeymap: () => void;
  closeKeymap: () => void;
  /** 全局快捷键（PLAN §119）：生效表 / 注册失败 / 改键 / 启停 / 总开关 / 恢复默认 / 同步 / 分发。 */
  globalShortcuts: () => ResolvedGlobalShortcuts;
  globalShortcutFailures: () => Partial<Record<GlobalShortcutActionId, string>>;
  bindGlobalShortcut: typeof setGlobalShortcutBinding;
  setGlobalShortcutEnabled: typeof setGlobalShortcutEnabled;
  setGlobalShortcutsMaster: typeof setGlobalShortcutsMaster;
  resetGlobalShortcuts: typeof resetGlobalShortcuts;
  syncGlobalShortcuts: typeof syncGlobalShortcuts;
  runGlobalShortcutAction: typeof runGlobalShortcutAction;
  globalShortcutsRegistered: () => Promise<bridge.GlobalShortcutBinding[]>;
  globalWindowState: () => Promise<bridge.GlobalWindowState>;
  focusMainWindow: () => Promise<void>;
  /** 剪贴板与静默剪藏（验收脚本用）。 */
  clipboard: {
    read: () => Promise<string | null>;
    clip: typeof clipClipboardNow;
    open: typeof openClipboardLinkNow;
  };
  /** 主题模式（跟随系统 / 浅色 / 深色），截图脚本要对比深浅两套外观。 */
  setTheme: typeof setThemeMode;
  search: (query: string) => Promise<bridge.SearchResponse | null>;
  openPalette: (mode: PaletteMode, query?: string) => void;
  closePalette: () => void;
  openFile: (path: string) => void;
  /** 侧栏收藏（ArcMD favorites 瓷砖）：收藏 / 取消收藏一篇笔记。 */
  toggleFavorite: typeof toggleFavorite;
  /** 命令面板最近用过的命令（ArcMD palette.go:944-957）。 */
  rememberCommand: typeof rememberCommand;
  /** 空间图标（ArcMD spaceicons.go）：换 emoji / 图标，传空串清掉。 */
  setSpaceIcon: typeof setSpaceIcon;
  /** 空间显示名（ArcMD spaceEditMenu「重命名空间…」）：改显示名，传空串回落到文件夹名。 */
  setSpaceName: typeof setSpaceName;
  /** 文件夹排序方式（ArcMD sortMenu）：传空串恢复手动排序（默认树序）。 */
  setTreeSort: typeof setTreeSort;
  /** 附件目录（ArcMD attachmentdir.go）：改这个库的附件目录模式，默认档传 "assets"。 */
  setAttachmentDir: typeof setAttachmentDir;
  /** 自定义默认附件目录名（ArcMD attachmentdir.go:446-456）：空串恢复 assets；非法名返回 false。 */
  setAttachmentName: typeof setAttachmentName;
  /** 重命名或合并标签（ArcMD tags.go:44-139）：全库把 #from 与 #from/… 子标签改成 #to；返回改动的文档数。 */
  renameTagEverywhere: typeof renameTagEverywhere;
  /** 在所有文档中查找和替换（ArcMD replace.go）：返回替换了几篇文档、几处。 */
  replaceAllAcross: typeof replaceAllAcross;
  /** 撤销上一次全局替换；返回被恢复的文档数。 */
  undoReplaceAll: typeof undoReplaceAll;
  /** 打开「在所有文档中查找和替换」对话框。 */
  openReplaceAll: typeof openReplaceAll;
  /** 版本管理（Git）：打开对话框、保存配置、立即提交、查状态（验收脚本用）。 */
  openGitDialog: typeof openGitDialog;
  closeGitDialog: typeof closeGitDialog;
  /** 阅读收件箱（RSS / Atom 订阅 + 网页剪藏）：打开 / 关闭对话框（验收脚本用）。 */
  openReaderDialog: typeof openReaderDialog;
  closeReaderDialog: typeof closeReaderDialog;
  /** 书架（电子书与 PDF）：打开 / 关闭对话框（验收脚本用）。 */
  openBooksDialog: typeof openBooksDialog;
  closeBooksDialog: typeof closeBooksDialog;
  /** 今日阅读（简报 + 探索目录）：打开 / 关闭对话框与目录订阅（验收脚本用）。 */
  openBriefingDialog: typeof openBriefingDialog;
  closeBriefingDialog: typeof closeBriefingDialog;
  briefing: {
    subscribe: (url: string) => Promise<SubscribeFeedResult>;
  };
  /** Hacker News 精读（PLAN §141）：打开 / 关闭对话框与 Rust 命令（验收脚本用）。 */
  openHnDialog: typeof openHnDialog;
  closeHnDialog: typeof closeHnDialog;
  hn: {
    endpoints: () => Promise<bridge.HnEndpoints>;
    setEndpoints: (apiBase?: string | null, webBase?: string | null) => Promise<bridge.HnEndpoints>;
    list: (kind?: string | null, limit?: number | null) => Promise<bridge.HnListResult>;
    story: (id: string) => Promise<bridge.HnStoryDetail>;
  };
  /** 摸鱼背单词：打开小窗 + 本地词库命令（验收脚本用；界面走 VocabWindow）。 */
  openVocabWindow: typeof openVocabWindow;
  vocab: {
    state: (offsetMs?: number) => Promise<vocab.VocabSnapshot>;
    selectBook: (activeBook: string) => Promise<vocab.VocabSnapshot>;
    rate: (
      activeBook: string,
      word: string,
      grade: number,
      offsetMs?: number,
    ) => Promise<vocab.VocabSnapshot>;
    importBook: (name: string, content: string, kind?: string, asNew?: boolean) => Promise<vocab.VocabSnapshot>;
    setSettings: (dailyNew?: number | null, targetRetention?: number | null) => Promise<vocab.VocabSnapshot>;
    /** 离线查词（PLAN §123）：预置词本 / 我的生词本 / 真人例句库首条译文，不联网。 */
    lookup: (word: string) => Promise<vocab.VocabLookup>;
    /** 把划词结果加入「我的生词本」（已存在时不重复写入）。 */
    addWord: (word: string, ipa: string, meaning: string) => Promise<vocab.VocabAddResult>;
    /** 把词库里的全部生词导出成 Anki 牌组包（.apkg，PLAN §125）：只写本机文件，不联网。 */
    ankiExport: (path: string, deck?: string | null) => Promise<vocab.AnkiExportResult>;
  };
  /** 阅读收件箱的 Rust 命令（验收脚本用；界面走 ReaderDialog）。 */
  reader: {
    state: () => Promise<bridge.ReaderState>;
    addFeed: (url: string) => Promise<bridge.ReaderState>;
    /** 登记本地 Markdown 库为只读订阅源（PLAN §142）。 */
    addLocalVault: (path: string) => Promise<bridge.ReaderState>;
    refresh: (feedId?: string | null) => Promise<bridge.ReaderState>;
    removeFeed: (feedId: string) => Promise<bridge.ReaderState>;
    setRead: (itemId: string, read: boolean) => Promise<bridge.ReaderState>;
    importOpml: (xml: string) => Promise<bridge.OpmlImportResult>;
    exportOpml: () => Promise<string>;
    fetchArticle: (url: string, token?: string | null) => Promise<bridge.ReaderArticle>;
    articleForItem: (itemId: string, token?: string | null) => Promise<bridge.ReaderArticle>;
    saveClip: (article: bridge.ReaderArticle, tags?: string[]) => Promise<bridge.SavedClip>;
    /** 把字幕 / 转写稿文本存成时间戳笔记（PLAN §133）。 */
    saveTranscript: (
      title: string,
      source: string,
      content: string,
      options?: { audioUrl?: string | null; tags?: string[]; hint?: string | null },
    ) => Promise<bridge.SavedTranscript>;
    /** 抓取播客条目的 `<podcast:transcript>` 地址（只返回文本，不落盘）。 */
    fetchTranscript: (url: string, hint?: string | null) => Promise<string>;
  };
  /** 书架（电子书与 PDF）的 Rust 命令（验收脚本用；界面走 BooksDialog）。 */
  books: {
    state: () => Promise<bridge.BooksState>;
    import: (path: string) => Promise<bridge.BookImportResult>;
    open: (bookId: string) => Promise<bridge.BookContent>;
    progress: (
      bookId: string,
      fraction: number,
      options?: {
        location?: string | null;
        chapter?: string | null;
        status?: string | null;
        page?: number | null;
        totalPages?: number | null;
        readingSecondsDelta?: number | null;
      },
    ) => Promise<bridge.BooksState>;
    addHighlight: (
      bookId: string,
      page: number,
      text: string,
      color: string,
      rects: bridge.HighlightRect[],
    ) => Promise<bridge.BooksState>;
    removeHighlight: (bookId: string, highlightId: string) => Promise<bridge.BooksState>;
    delete: (bookId: string) => Promise<bridge.BooksState>;
  };
  setGitConfig: typeof setGitConfig;
  commitWorkspace: typeof commitWorkspace;
  gitConfigs: () => Record<string, GitConfig>;
  refreshGitStatus: typeof refreshGitStatus;
  checkAutoCommit: typeof checkAutoCommit;
  /** WebDAV 同步（PLAN §146；验收脚本用）。 */
  webdav: {
    open: typeof openWebDavDialog;
    close: typeof closeWebDavDialog;
    state: () => { config: WebDavConfig; hasPassword: boolean; configured: boolean };
    configs: () => Record<string, WebDavConfig>;
    save: typeof saveWebDavConfig;
    test: typeof testWebDavConnection;
    sync: typeof syncWebDavNow;
    disconnect: typeof disconnectWebDav;
    resetLedger: typeof resetWebDavLedger;
    refresh: typeof refreshWebDavStatus;
    checkAuto: typeof checkWebDavAutoSync;
    autoDue: typeof webdavAutoDue;
    setAutoAt: typeof setWebdavAutoAt;
    ledgerCount: (vault: string) => Promise<number>;
  };
  /** 内嵌本机 MCP Server（PLAN §147；验收脚本用）。 */
  mcp: {
    open: typeof openMcpDialog;
    close: typeof closeMcpDialog;
    status: () => bridge.McpStatus | null;
    refresh: typeof refreshMcpStatus;
    start: typeof startMcpServer;
    stop: typeof stopMcpServer;
    selfTest: typeof selfTestMcp;
    copyConfig: typeof copyMcpConfig;
  };
  /** 社交连接器（PLAN §150；验收脚本用）。 */
  social: {
    open: typeof openSocialDialog;
    close: typeof closeSocialDialog;
    load: typeof loadSocialFeed;
    save: typeof saveSocialNote;
    state: () => bridge.SocialFeed | null;
    setEndpoints: typeof bridge.socialSetEndpoints;
    endpoints: typeof bridge.socialEndpoints;
  };
  /** 把「在资源管理器中显示」的落点换成给定的函数（验收用）；传 null 恢复 tauri opener。 */
  setRevealFile: typeof setRevealFile;
  /** 把「复制路径」的剪贴板写入换成给定的函数（验收用）；传 null 恢复 navigator.clipboard。 */
  setCopyText: typeof setCopyText;
  /** 把保存对话框换成给定的函数（验收用）；传 null 恢复 tauri 对话框。 */
  setSaveFile: typeof setSaveFile;
  /** 把打开对话框换成给定的函数（验收用）；传 null 恢复 tauri 对话框。 */
  setOpenFile: typeof setOpenFile;
  renameNode: typeof renameNode;
  /** 把笔记或文件夹移到另一个文件夹里（拖拽用）。 */
  moveNode: typeof moveNode;
  deleteNode: (path: string) => Promise<void>;
  /** AI 写作助手（验收脚本用）。 */
  ai: {
    open: () => void;
    close: () => void;
    openSettings: () => void;
    /** 改保存的配置（验收脚本用）；不传密钥就保持当前密钥。 */
    settings: (next: AiSettings, secrets?: AiSecrets) => Promise<void>;
    /** 当前配置和密钥（验收脚本改完要还原）。 */
    state: () => { settings: AiSettings; secrets: AiSecrets };
    /** 设置页的「拉取模型」（验收脚本用）。 */
    listModels: (kind?: "text" | "image") => Promise<bridge.AiModel[]>;
    generate: (instruction: string) => Promise<string>;
    image: (instruction: string) => Promise<string>;
    insert: (markdown: string) => boolean;
    /** 把一条回答追加到当前笔记末尾（验收脚本用）。 */
    appendAnswer: (markdown: string) => Promise<boolean>;
    /** 把一条回答存成新笔记，返回新笔记的绝对路径（验收脚本用）。 */
    saveAnswer: (markdown: string) => Promise<string | null>;
    context: () => AiContext;
    /** 面板里的「只给选中 / 整篇」切换（验收脚本用）。 */
    setScope: (scope: AiContextScope) => void;
    refreshContext: () => void;
    /** 多轮对话开着时带上的历史轮次（验收脚本用）。 */
    turns: () => AiTurn[];
    /** 面板消息列表（验收脚本用）：关掉面板再打开、换笔记之后都还能读到。 */
    messages: () => AiChatMessage[];
    /** 当前对话存在 localStorage 的哪个 key 上。 */
    chatKey: () => string | null;
    clearChat: () => void;
    setMultiTurn: (on: boolean) => void;
    /** 「全库检索」开关（验收脚本用）。 */
    setRetrieval: (on: boolean) => void;
    clearTurns: () => void;
    /** 整理当前笔记（验收脚本用）。 */
    organize: () => Promise<void>;
  applyOrganize: (pick: OrganizePick) => Promise<boolean>;
    dismissOrganize: () => void;
    /** 双语对照段落翻译（验收脚本用）：复用写作模型的接口与密钥。 */
    translate: (texts: string[], meta?: { title?: string; author?: string }) => Promise<string[]>;
    /** 划词翻译（验收脚本用）：一条选区走写作模型，返回纯文本译文与判定出的目标语言。 */
    translateSelection: typeof aiTranslateSelection;
    /** 当前翻译引擎（验收脚本用，PLAN §126）：`ai` 或缺省走写作模型，其余走 Rust 免费引擎。 */
    translateEngine: () => TranslateEngineId;
    setTranslateEngine: (engine: TranslateEngineId) => Promise<void>;
    /** 直接调免费翻译命令（验收脚本用）：验证引擎回退与错误文案，不经过写作模型。 */
    freeTranslate: (texts: string[], target: string, engine?: string) => Promise<{ translations: string[]; engine: string }>;
    /** 导出回复里的图形 Artifact 到「图形/」目录（验收脚本用）。 */
    exportArtifact: typeof exportArtifact;
  };
    /** 图形 Artifact（PLAN §144；验收脚本用）。 */
    artifacts: {
      export: typeof exportArtifact;
    };
    /** 知识卡片（PLAN §145；验收脚本用）：解析回复里的卡片 JSON、导出整套或单张 PNG。 */
    cards: {
      parse: typeof parseReplyCards;
      exportDeck: typeof exportCardDeck;
      exportSlide: typeof exportCardSlide;
    };
  /** 原文引用的 AI 伴读（PLAN §143；验收脚本用）。 */
  companion: {
    ask: typeof companionAskStream;
    save: typeof saveCompanionNote;
    sources: (markdown: string, limit?: number) => CompanionSource[];
  };
  /** Agent 对话面板（验收脚本用）。 */
  agent: {
    open: () => void;
    close: () => void;
    openSettings: () => void;
    settings: (next: AgentSettings) => Promise<void>;
    state: () => { settings: AgentSettings; status: AgentStatus | null };
    messages: () => AgentMessage[];
    chatKey: () => string | null;
    send: (text: string) => Promise<void>;
    cancel: () => void;
    stop: () => Promise<void>;
    clear: () => Promise<void>;
    start: (fresh?: boolean) => Promise<AgentStatus>;
    status: () => Promise<AgentStatus | null>;
    insert: (markdown: string) => boolean;
    appendAnswer: (markdown: string) => Promise<boolean>;
    saveAnswer: (markdown: string) => Promise<string | null>;
  };
  toggleFocusMode: () => void;
  toggleTypewriter: () => void;
  setEditorWidth: (width: EditorWidth) => void;
  setPageZoom: (zoom: number) => void;
  /** 写作视图验收要量不同列宽，先把左右两栏收起来腾出宽度。 */
  toggleSidebar: () => void;
  setVaultMenuOpen: (open: boolean) => void;
  toggleRight: () => void;
  toggleOutline: () => void;
  /** 鼠标蹭右边缘时临时浮出的右栏（验收脚本用）；固定展开还是 toggleRight。 */
  peekRight: (open: boolean) => void;
  openGraph: typeof openGraph;
  closeGraph: typeof closeGraph;
  /** 记忆模块：原始命令和界面入口（验收脚本用）。 */
  memory: {
    status: () => Promise<memory.MemoryStatus>;
    due: (nowMs: number, dayStartMs: number) => Promise<memory.DueList>;
    overview: (
      nowMs: number,
      dayStartMs: number,
      tzOffsetMs: number,
    ) => Promise<memory.MemoryOverview>;
    forecast: (
      days: number,
      nowMs: number,
      dayStartMs: number,
    ) => Promise<memory.Forecast>;
    curve: (path: string) => Promise<memory.MemoryCurve>;
    briefs: (nowMs: number) => Promise<memory.MemoryBrief[]>;
    refresh: () => Promise<void>;
    openOverview: () => Promise<void>;
    closeView: () => void;
    startReview: () => Promise<void>;
    reviewNoteNow: () => Promise<void>;
    rate: (rating: 1 | 2 | 3 | 4) => Promise<void>;
    next: () => Promise<void>;
    skip: () => void;
  };
}

declare global {
  interface Window {
    __kn?: KnDebug;
  }
}

window.__kn = {
  ready,
  getState,
  loadedPath: () => loadedPath,
  isSwitching: () => switching,
  debugLog: () => debugLog,
  openVaultAt: (path) => openVault(path),
  relocateSpaceTo,
  closeVault,
  syncDoc,
  flush,
  getMarkdown: () => editor?.getMarkdown() ?? "",
  getMarkdownFast: () => editor?.getMarkdownFast() ?? "",
  getMarkdownFull: () => editor?.getMarkdownFull() ?? "",
  spaceTheme: () => settings.space,
  setSpace,
  docStyle: () => settings.docStyle,
  glass: () => settings.glass,
  setDocStyle,
  setGlass,
  goBack,
  goForward,
  openHome,
  openAppearance,
  keymap: () => getState().keymap,
  bindKey: setKeymapBinding,
  resetKeymap,
  openKeymap,
  closeKeymap,
  globalShortcuts: () => getState().globalShortcuts,
  globalShortcutFailures: () => getState().globalShortcutFailures,
  bindGlobalShortcut: setGlobalShortcutBinding,
  setGlobalShortcutEnabled,
  setGlobalShortcutsMaster,
  resetGlobalShortcuts,
  syncGlobalShortcuts,
  runGlobalShortcutAction,
  globalShortcutsRegistered: () => bridge.globalShortcutsRegistered(),
  globalWindowState: () => bridge.globalWindowState(),
  focusMainWindow: () => bridge.globalShowMainWindow(),
  clipboard: {
    read: () => bridge.readClipboardText(),
    clip: clipClipboardNow,
    open: openClipboardLinkNow,
  },
  setTheme: setThemeMode,
  search: runSearch,
  openPalette,
  closePalette,
  openFile,
  toggleFavorite,
  rememberCommand,
  setSpaceIcon,
  setSpaceName,
  setTreeSort,
  setAttachmentDir,
  setAttachmentName,
  renameTagEverywhere,
  replaceAllAcross,
  undoReplaceAll,
  openReplaceAll,
  openGitDialog,
  closeGitDialog,
  openReaderDialog,
  closeReaderDialog,
  openBooksDialog,
  closeBooksDialog,
  openBriefingDialog,
  closeBriefingDialog,
  briefing: {
    subscribe: (url) => subscribeReaderUrl(url),
  },
  openHnDialog,
  closeHnDialog,
  hn: {
    endpoints: () => bridge.hnEndpoints(),
    setEndpoints: (apiBase, webBase) => bridge.hnSetEndpoints(apiBase, webBase),
    list: (kind, limit) => bridge.hnList(kind, limit),
    story: (id) => bridge.hnStory(id),
  },
  openVocabWindow,
  vocab: {
    state: (offsetMs) => vocab.vocabState(offsetMs),
    selectBook: (activeBook) => vocab.vocabSelectBook(activeBook),
    rate: (activeBook, word, grade, offsetMs) => vocab.vocabRate(activeBook, word, grade, offsetMs),
    importBook: (name, content, kind, asNew) => vocab.vocabImport(name, content, kind, asNew),
    setSettings: (dailyNew, targetRetention) => vocab.vocabSetSettings(dailyNew, targetRetention),
    lookup: (word) => vocab.vocabLookup(word),
    addWord: (word, ipa, meaning) => vocab.vocabAddWord(word, ipa, meaning),
    ankiExport: (path, deck) => vocab.vocabAnkiExport(path, deck),
  },
  reader: {
    state: () => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerState(vault);
    },
    addFeed: (url) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerAddFeed(vault, url);
    },
    addLocalVault: (path) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerAddLocalVault(vault, path);
    },
    refresh: (feedId) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerRefreshFeeds(vault, feedId);
    },
    removeFeed: (feedId) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerRemoveFeed(vault, feedId);
    },
    setRead: (itemId, read) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerSetRead(vault, itemId, read);
    },
    importOpml: (xml) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerImportOpml(vault, xml);
    },
    exportOpml: () => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerExportOpml(vault);
    },
    fetchArticle: (url, token) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerFetchArticle(url, vault, token);
    },
    articleForItem: (itemId, token) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerArticleForItem(vault, itemId, token);
    },
    saveClip: (article, tags) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerSaveClip(vault, article, tags);
    },
    saveTranscript: (title, source, content, options) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.readerSaveTranscript(vault, title, source, content, options);
    },
    fetchTranscript: (url, hint) => bridge.readerFetchTranscript(url, hint),
  },
  /** 书架（电子书与 PDF）的 Rust 命令（验收脚本用；界面走 BooksDialog）。 */
  books: {
    state: () => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksState(vault);
    },
    import: (path) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksImport(vault, path);
    },
    open: (bookId) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksOpen(vault, bookId);
    },
    progress: (bookId, fraction, options) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksProgress(vault, bookId, fraction, options);
    },
    addHighlight: (bookId, page, text, color, rects) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksAddHighlight(vault, bookId, page, text, color, rects);
    },
    removeHighlight: (bookId, highlightId) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksRemoveHighlight(vault, bookId, highlightId);
    },
    delete: (bookId) => {
      const vault = getState().vault;
      if (!vault) return Promise.reject(new Error("没有打开的库"));
      return bridge.booksDelete(vault, bookId);
    },
  },
  setGitConfig,
  commitWorkspace,
  gitConfigs: () => settings.gitConfigs,
  webdav: {
    open: openWebDavDialog,
    close: closeWebDavDialog,
    state: () => webdavStateFor(getState().vault),
    configs: () => settings.webdavConfigs,
    save: saveWebDavConfig,
    test: testWebDavConnection,
    sync: syncWebDavNow,
    disconnect: disconnectWebDav,
    resetLedger: resetWebDavLedger,
    refresh: refreshWebDavStatus,
    checkAuto: checkWebDavAutoSync,
    autoDue: webdavAutoDue,
    setAutoAt: setWebdavAutoAt,
    ledgerCount: (vault: string) => bridge.webdavLedgerCount(vault),
  },
  mcp: {
    open: openMcpDialog,
    close: closeMcpDialog,
    status: () => getState().mcpStatus,
    refresh: refreshMcpStatus,
    start: startMcpServer,
    stop: stopMcpServer,
    selfTest: selfTestMcp,
    copyConfig: copyMcpConfig,
  },
  social: {
    open: openSocialDialog,
    close: closeSocialDialog,
    load: loadSocialFeed,
    save: saveSocialNote,
    state: () => getState().socialFeed,
    setEndpoints: bridge.socialSetEndpoints,
    endpoints: bridge.socialEndpoints,
  },
  refreshGitStatus,
  checkAutoCommit,
  setRevealFile,
  setCopyText,
  setSaveFile,
  setOpenFile,
  renameNode,
  moveNode,
  deleteNode,
  ai: {
    open: openAiPanel,
    close: closeAiPanel,
    openSettings: openAiSettings,
    settings: (next, secrets) => setAiSettings(next, secrets ?? getState().aiSecrets),
    state: () => ({ settings: getState().ai, secrets: getState().aiSecrets }),
    listModels: (kind = "text") => {
      const { ai, aiSecrets } = getState();
      return fetchAiModels(ai[kind], aiSecrets[kind]);
    },
    generate: aiGenerate,
    translate: aiTranslateParagraphs,
    translateSelection: aiTranslateSelection,
    translateEngine: () => getState().translateEngine,
    setTranslateEngine,
    freeTranslate: (texts, target, engine) => bridge.freeTranslate(texts, target, engine),
    image: aiGenerateImage,
    insert: insertAiOutput,
    appendAnswer: appendAiAnswerToDoc,
    saveAnswer: saveAiAnswerAsNote,
    context: () => getState().aiContext,
    setScope: setAiContextScope,
    refreshContext: refreshAiContext,
    turns: () => getState().aiTurns,
    messages: () => getState().aiMessages,
    chatKey: () => getState().aiChatKey,
    clearChat: clearAiChat,
    setMultiTurn: setAiMultiTurn,
    setRetrieval: setAiRetrieval,
    clearTurns: clearAiTurns,
    organize: aiOrganizeNote,
    applyOrganize: applyAiOrganize,
    dismissOrganize: dismissAiOrganize,
    exportArtifact,
  },
  artifacts: {
    export: exportArtifact,
  },
  cards: {
    parse: parseReplyCards,
    exportDeck: exportCardDeck,
    exportSlide: exportCardSlide,
  },
  companion: {
    ask: companionAskStream,
    save: saveCompanionNote,
    sources: (markdown, limit) => companionSources(markdown, limit),
  },
  agent: {
    open: openAgentPanel,
    close: closeAgentPanel,
    openSettings: openAgentSettings,
    settings: setAgentSettings,
    state: () => ({ settings: getState().agent, status: getState().agentStatus }),
    messages: () => getState().agentMessages,
    chatKey: () => getState().agentChatKey,
    send: agentSend,
    cancel: cancelAgent,
    stop: stopAgent,
    clear: clearAgentChat,
    start: ensureAgent,
    status: refreshAgentStatus,
    insert: insertAgentOutput,
    appendAnswer: appendAgentAnswerToDoc,
    saveAnswer: saveAgentAnswerAsNote,
  },
  toggleFocusMode,
  toggleTypewriter,
  setEditorWidth,
  setPageZoom,
  toggleSidebar,
  setVaultMenuOpen,
  toggleRight,
  toggleOutline,
  peekRight,
  openGraph,
  closeGraph,
  memory: {
    status: () => memory.memoryStatus(),
    due: (nowMs, dayStartMs) => memory.memoryDue(nowMs, dayStartMs),
    overview: (nowMs, dayStartMs, tzOffsetMs) =>
      memory.memoryOverview(nowMs, dayStartMs, tzOffsetMs),
    forecast: (days, nowMs, dayStartMs) => memory.memoryForecast(days, nowMs, dayStartMs),
    curve: (path) => memory.memoryCurve(path),
    briefs: (nowMs) => memory.memoryBriefs(nowMs),
    refresh: refreshMemory,
    openOverview,
    closeView: closeMemoryView,
    startReview,
    reviewNoteNow,
    rate: rateReview,
    next: nextReview,
    skip: skipReview,
  },
};

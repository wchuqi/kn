import { useSyncExternalStore } from "react";
import type { ReviewCard } from "../components/memory/ReviewView";
import type { Backlink, DirEntry, GitStatus, GraphData, IndexStatus, NoteSummary, TagCount, TrashItem, UnusedAttachment } from "./bridge";
import type { GitConfig } from "./git";
import type { WebDavConfig } from "./webdav";
import type { McpStatus } from "./mcp";
import type { SocialFeed } from "./social";
import type {
  BackupInfo,
  DueItem,
  DueList,
  Forecast,
  MemoryBrief,
  MemoryCurve,
  MemoryOverview,
  MemorySettings,
  MemoryStatus,
  ReviewOutcome,
} from "./memory";
import {
  DEFAULT_AI,
  EMPTY_AI_SECRETS,
  emptyAiContext,
  type AiContext,
  type AiSecrets,
  type AiSettings,
  type AiTurn,
  type TranslateEngineId,
} from "./ai";
import {
  DEFAULT_AGENT,
  type AgentMessage,
  type AgentSettings,
  type AgentStatus,
} from "./agent";
import { DEFAULT_SETTINGS } from "./memory";
import type { Accent, EditorWidth, ThemeMode } from "./theme";
import { DEFAULT_SPACE, type SpaceTheme } from "./spaceTheme";
import { DEFAULT_DOC_STYLE, type DocStyle } from "./docStyle";
import { resolveKeymap, type ResolvedKeymap } from "./keymap";
import {
  resolveGlobalShortcuts,
  type GlobalShortcutActionId,
  type ResolvedGlobalShortcuts,
} from "./globalShortcuts";
import type { AiChatMessage } from "./aiChat";
import type { OrganizeExisting, OrganizeResult } from "./organize";
import type { SuggestKind } from "./triggers";

/** 「AI 整理笔记」这次整理的状态；不存盘，换笔记或关掉面板再开别的笔记就没了。 */
export interface AiOrganizeState {
  phase: "loading" | "ready" | "error" | "written";
  /** 模型给出的整理结果；出错时是 null。 */
  result: OrganizeResult | null;
  error: string | null;
  /** 整理那一刻笔记里已有的 frontmatter 内容：写回时合并，也用来提示「会覆盖」。 */
  existing: OrganizeExisting;
}

export interface TreeNode extends DirEntry {
  /** 已加载的子项；undefined 表示这个目录还没展开过。 */
  children?: TreeNode[];
}

export interface Tab {
  path: string;
  title: string;
  dirty: boolean;
}

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface DialogRequest {
  kind: "confirm" | "prompt";
  title: string;
  message?: string;
  label?: string;
  defaultValue?: string;
  confirmText: string;
  danger?: boolean;
  multiline?: boolean;
  /** 返回错误文案表示不允许提交。 */
  validate?: (value: string) => string | null;
}

export interface ExternalConflict {
  path: string;
  local: string;
  remote: string | null;
}

/** 大纲里的一项；pos 是标题节点在 ProseMirror 文档里的位置。 */
export interface OutlineItem {
  level: number;
  text: string;
  pos: number;
}

export type PaletteMode = "all" | "search" | "switch" | "command";

/** seq 每次打开都加一，组件靠它判断「这是一个新开的面板」并重置输入。 */
export interface PaletteState {
  mode: PaletteMode;
  query: string;
  seq: number;
}

/** 补全浮层里的一项：`[[`、`:`、`@` 三种触发共用一个形状。 */
export interface SuggestItem {
  /** React key 与去重用的稳定标识。 */
  id: string;
  /** 主行文字：笔记标题 / 表情本身 / 日期。 */
  title: string;
  /** 次要提示：相对路径 / `:短码 中文名` / `2026-12-18 周五`。 */
  hint: string;
  /** 接受后写进文档的文字（笔记补全是 wikilink 的 target）。 */
  insert: string;
  /** 笔记补全才有：确切的库内路径。 */
  path?: string;
}

/** 输入 `[[`、`:`、`@` 后的补全浮层；x/y 是浮层左上角的视口坐标。 */
export interface SuggestState {
  kind: SuggestKind;
  query: string;
  items: SuggestItem[];
  active: number;
  /** 没有匹配项但浮层仍保留时的提示（只有笔记补全有「回车创建」）。 */
  emptyHint: string;
  x: number;
  y: number;
}

/** 复习界面的会话：队列、当前卡片、刚打完分的结果。 */
export interface ReviewState {
  items: DueItem[];
  index: number;
  card: ReviewCard | null;
  outcome: ReviewOutcome | null;
  outcomeCurve: MemoryCurve | null;
  done: boolean;
  /** 这次会话里已经打了分的篇数。 */
  reviewed: number;
}

export interface AppState {
  phase: "boot" | "welcome" | "ready";
  error: string | null;
  toast: string | null;
  /** 提示条上的动作按钮文案（如「撤销」）；null 表示只有文字。 */
  toastAction: string | null;
  vault: string | null;
  recent: string[];
  /** 标题栏库菜单是否展开：标题栏的库按钮与侧栏底部空间坞的 library 按钮共用同一个菜单（ArcMD sidebar.go:2821-2826）。 */
  vaultMenuOpen: boolean;
  /** 侧栏收藏的笔记（ArcMD favorites 瓷砖）。存绝对路径，改名/移动跟着变。 */
  favorites: string[];
  /** 命令面板最近用过的命令 id（ArcMD palette.go:944-957 RecentCommands，最新在前，最多 5 个）。 */
  recentCommands: string[];
  /** 每个库自选的空间图标（ArcMD spaceicons.go）：绝对路径 → emoji 或 "icon:<IconName>"，没记就用显示名首字母（spaceGlyph 的 monogram 档）。 */
  spaceIcons: Record<string, string>;
  /** 每个库的自定义空间名（ArcMD spaceEditMenu 的「重命名空间…」）：绝对路径 → 显示名；空串或没记就用文件夹名。 */
  spaceNames: Record<string, string>;
  /** 每个库每个目录的排序方式（ArcMD sortMenu 三项）：库路径 → 目录小写路径 → "name" | "modified"；没记 = 手动排序。 */
  treeSorts: Record<string, Record<string, string>>;
  /** 每个库的附件目录模式（ArcMD attachmentdir.go:93-136 resolveDocAssetDest 的两个非默认「文档旁」档）：库路径 → "assets-subdir" | "per-doc"；没记 = 文档旁的 assets（默认）。 */
  attachmentDirs: Record<string, string>;
  /** 每个库自定义的默认附件目录名（ArcMD attachmentdir.go:458-522 CleanAssetsDirName）：库路径 → 名字；没记 = assets。 */
  attachmentNames: Record<string, string>;
  /** 每个库的版本管理（Git）配置：库路径 → 远程、分支、自动提交间隔、是否推送。 */
  gitConfigs: Record<string, GitConfig>;
  webdavConfigs: Record<string, WebDavConfig>;
  tree: TreeNode[];
  expanded: string[];
  tabs: Tab[];
  active: string | null;
  /** 编辑器里当前载入的文档路径；标签页已切换但文档还没载入时与 active 不同。 */
  docPath: string | null;
  saveState: SaveState;
  savedAt: number | null;
  chars: number;
  sidebarWidth: number;
  /** 文件树是否展开；默认收起，只由标题栏按钮 / Ctrl+B 切换。 */
  sidebarOpen: boolean;
  /** 写作时浮在正文左边的文章目录（ArcMD outline）；跟工作区一起记住开关，不自动展开。 */
  outlineOpen: boolean;
  maximized: boolean;
  dark: boolean;
  /** 主题模式（跟随系统 / 浅色 / 深色）和强调色。 */
  themeMode: ThemeMode;
  accent: Accent;
  /** 空间主题：窗口底色的洗染（颜色 / 浓度 / 颗粒 / 时间梯度）。 */
  space: SpaceTheme;
  /** 正文排版（字号、行距、字重、标题字重、表格对齐）。 */
  docStyle: DocStyle;
  glass: boolean;
  appearanceOpen: boolean;
  /** 可改快捷键：生效的键位表（`keymap.ts` 的默认值 + 用户覆盖）。 */
  keymap: ResolvedKeymap;
  /** 全局快捷键生效表（PLAN §119）：总开关 + 5 个系统级动作的键位与启用状态。 */
  globalShortcuts: ResolvedGlobalShortcuts;
  /** 全局快捷键注册失败原因：动作 id → 原因（空对象 = 全部生效）。 */
  globalShortcutFailures: Partial<Record<GlobalShortcutActionId, string>>;
  /** 快捷键设置页是否打开。 */
  keymapOpen: boolean;
  /** §49 步骤③：主区正在显示首页（ArcMD 的「主页」）。 */
  homeOpen: boolean;
  /** 标题栏 ← → 现在能不能按。 */
  canBack: boolean;
  canForward: boolean;
  /** AI 写作助手的设置（接口地址、密钥、模型），跟库无关，存在设置文件里。 */
  ai: AiSettings;
  /** 翻译引擎选择（PLAN §126）：`ai`（写作模型）或某个免费引擎（Rust 侧回退链）。 */
  translateEngine: TranslateEngineId;
  /** 两类模型的密钥；只进 Windows 凭据库，不进设置文件。 */
  aiSecrets: AiSecrets;
  /** AI 设置对话框是否打开。 */
  aiSettingsOpen: boolean;
  /** 写作时的 AI 面板是否打开。 */
  aiPanelOpen: boolean;
  /** Agent（ACP 子进程，DeepSeek Harness）的启动命令，跟库无关，存在设置文件里。 */
  agent: AgentSettings;
  /** Agent 面板是否打开。 */
  agentPanelOpen: boolean;
  /** Agent 设置对话框是否打开。 */
  agentSettingsOpen: boolean;
  /** Agent 进程当前状态；没启动过时是 null。 */
  agentStatus: AgentStatus | null;
  /** Agent 面板里的对话：按库各存一份。 */
  agentMessages: AgentMessage[];
  /** 当前对话存在 localStorage 里的 key（库路径）；没打开库时是 null。 */
  agentChatKey: string | null;
  /** Agent 正在生成的那一条：true 时面板显示「停止」。 */
  agentBusy: boolean;
  /** 正在生成的那一条回答的 id（用来过滤旧 run 的事件）。 */
  agentRunMessage: number | null;
  /** 打开 AI 面板那一刻的上下文：选中的内容、光标前的内容。 */
  aiContext: AiContext;
  /** 面板里这个会话聊过的轮次（用户要求 + 模型回复），只在面板这次打开期间存在。 */
  aiTurns: AiTurn[];
  /** 面板里的消息列表：跟着笔记一起存在本地，关掉面板再打开还能接着看。 */
  aiMessages: AiChatMessage[];
  /** 当前对话存在 localStorage 里的 key（库 + 笔记相对路径）；没打开笔记时是 null。 */
  aiChatKey: string | null;
  /** 多轮对话开关：开着时后面的提问会带上前面几轮，关掉就每问都是单轮。 */
  aiMultiTurn: boolean;
  /** 「全库检索」开关：发送前先拿这一问去库里找相关笔记，找得到的摘要一起给模型。 */
  aiRetrieval: boolean;
  /** 「AI 整理笔记」的结果卡片；没整理过或者已经关掉时是 null。 */
  aiOrganize: AiOrganizeState | null;
  /** 正文里选中的文字以及它的位置（视口坐标），用来浮出「AI」小按钮。 */
  aiSelection: {
    text: string;
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
  } | null;
  /** 专注模式：只留当前段落，其余压暗。 */
  focusMode: boolean;
  /** 打字机滚动：光标行固定在编辑区偏上位置。 */
  typewriter: boolean;
  /** 编辑区宽度：content 正常，wide 放宽，full 铺满窗口。 */
  editorWidth: EditorWidth;
  /** 页面缩放比例（1 = 100%，0.5–2，ArcMD prefs.go:24-27）。 */
  pageZoom: number;
  /** 每篇文档自己的页面缩放（ArcMD pagezoom.go:26-38 pageZoomFor 的 docZoom）：绝对路径 → 比例。 */
  docZooms: Record<string, number>;
  /** 文件树里正在输入名称的新建项。 */
  creating: { parent: string; kind: "note" | "folder" } | null;
  /**
   * 文件树里最近一次选中的路径。顶部「新建」按钮用它决定建在哪儿：
   * 选中的是文件夹就建在里面，选中的是笔记就建在它旁边，什么都没选就建在库根。
   */
  treeFocus: string | null;
  /** 选中项每次变化都 +1：同一个路径值回退时，靠它让订阅者认得出「变了」。 */
  treeFocusSeq: number;
  renaming: string | null;
  dialog: DialogRequest | null;
  /** 「最近删除」对话框是否打开（ArcMD library.go:982-1160 的 libTrash）。 */
  trashOpen: boolean;
  /** 最近删除的条目（Rust .kn/trash 列出来的，按删除时间倒序）。 */
  trashItems: TrashItem[];
  /** 「清理未引用附件」对话框是否打开（ArcMD attachments_cleanup.go:510-600）。 */
  cleanupOpen: boolean;
  /** 扫描出的未引用附件（库内相对路径 + 字节数），按 rel 排序。 */
  cleanupItems: UnusedAttachment[];
  /** 「自定义默认附件目录名」对话框是否打开（ArcMD attachmentdir.go:458-522）。 */
  assetsNameOpen: boolean;
  /** 「版本管理」对话框是否打开。 */
  gitOpen: boolean;
  /** 当前库的 Git 状态（打开对话框 / 提交完刷新）。 */
  gitStatus: GitStatus | null;
  /** 正在提交或查询 Git 状态。 */
  gitBusy: boolean;
  /** 「WebDAV 同步」对话框是否打开（PLAN §146）。 */
  webdavOpen: boolean;
  /** 当前库是否已存 WebDAV 密码（不回显密码本身）。 */
  webdavHasPassword: boolean;
  /** 台账里的同步条目数。 */
  webdavSyncedCount: number;
  /** 正在同步 / 测试连接。 */
  webdavBusy: boolean;
  /** 「MCP Server」对话框是否打开（PLAN §147）。 */
  mcpOpen: boolean;
  /** 本机 MCP 服务状态（是否在跑、端口、令牌、工具清单）。 */
  mcpStatus: McpStatus | null;
  /** 正在启动 / 停止 / 自检 MCP。 */
  mcpBusy: boolean;
  /** 「社交连接器」对话框是否打开（PLAN §150）。 */
  socialOpen: boolean;
  /** 最近一次抓取的社交条目。 */
  socialFeed: SocialFeed | null;
  /** 正在抓取社交条目。 */
  socialBusy: boolean;
  /** 「阅读收件箱」（RSS 订阅 + 网页剪藏）对话框是否打开。 */
  readerOpen: boolean;
  /** 「书架」（电子书与 PDF）对话框是否打开（PLAN §132）。 */
  booksOpen: boolean;
  /** 「今日阅读」（简报 + 探索目录）对话框是否打开（PLAN §140）。 */
  briefingOpen: boolean;
  /** 「Hacker News 精读」对话框是否打开（PLAN §141）。 */
  hnOpen: boolean;
  /** 打开阅读收件箱时要聚焦的条目 id（从今日简报点「阅读」进来）；null 表示不指定。 */
  readerOpenItemId: string | null;
  /** 剪贴板链接直读：打开阅读收件箱时预填并自动抓取的链接（seq 递增触发）。 */
  readerClipSeed: { url: string; seq: number } | null;
  /** 「在所有文档中查找和替换」对话框是否打开（ArcMD replace.go:32-44 openReplaceAll）。 */
  replaceOpen: boolean;
  /** 打开替换对话框时从编辑区选区带进来的查找词（单行、80 字以内），没有就给空串。 */
  replaceSeed: string;
  /** 「重命名或合并标签」对话框的起始标签（ArcMD tags.go:28 openTagRename）；null 即关着。 */
  tagRenameFrom: string | null;
  externalConflict: ExternalConflict | null;
  /** 右侧面板（记忆 / 反向链接 / 标签）是否展开。 */
  rightOpen: boolean;
  /** 鼠标蹭到窗口右边时临时浮出右侧面板：不占布局、不落盘，移开就收回去。 */
  rightPeek: boolean;
  /** 当前文档的大纲，由编辑器实时算出，显示在主区左边的大纲列。 */
  outline: OutlineItem[];
  /** 大纲里当前所在小节的下标；null 表示在文档开头之前。 */
  activeHeading: number | null;
  backlinks: Backlink[];
  tags: TagCount[];
  /** 库里全部笔记的摘要，供快速切换和 `[[` 补全使用。 */
  notes: NoteSummary[];
  indexStatus: IndexStatus | null;
  palette: PaletteState | null;
  suggest: SuggestState | null;
  graphOpen: boolean;
  graphData: GraphData | null;
  graphDataQuery: string;
  graphLoading: boolean;
  graphQuery: string;
  /** 编辑区现在显示的是记忆总览（overview）还是复习界面（review）；none 是正常编辑。 */
  memoryMode: "none" | "overview" | "review";
  /** 后端记忆库的状态；null 表示没打开库或记忆库打开失败。 */
  memoryStatus: MemoryStatus | null;
  memorySettings: MemorySettings;
  memoryAutoBackup: boolean;
  memoryReminderEnabled: boolean;
  memoryReminderTime: string;
  /** 当前文档的记忆曲线（右侧面板用）。 */
  memoryCurve: MemoryCurve | null;
  memoryCurveLoading: boolean;
  memoryDue: DueList | null;
  memoryOverview: MemoryOverview | null;
  memoryForecast: Forecast | null;
  /** 总览里画的曲线：当前文档没有曲线时，用最濒临遗忘的那篇。 */
  memoryOverviewCurve: { curve: MemoryCurve; title: string } | null;
  memoryForecastDays: number;
  memoryBackup: BackupInfo | null;
  memoryBusy: boolean;
  review: ReviewState | null;
  /** 每篇笔记的记忆强度（文件树指示用），键是相对库的路径（小写、`/` 分隔）。 */
  memoryBriefs: Record<string, MemoryBrief>;
}

const initialState: AppState = {
  phase: "boot",
  error: null,
  toast: null,
  toastAction: null,
  vault: null,
  recent: [],
  vaultMenuOpen: false,
  favorites: [],
  recentCommands: [],
  spaceIcons: {},
  spaceNames: {},
  treeSorts: {},
  attachmentDirs: {},
  attachmentNames: {},
  gitConfigs: {},
  webdavConfigs: {},
  tree: [],
  expanded: [],
  tabs: [],
  active: null,
  docPath: null,
  saveState: "idle",
  savedAt: null,
  chars: 0,
  sidebarWidth: 260,
  // 写作优先：文件树默认收起，点标题栏按钮才展开；左下角空间坞独立常显。
  sidebarOpen: false,
  outlineOpen: true,
  maximized: false,
  dark: false,
  themeMode: "system",
  accent: "blue",
  space: { ...DEFAULT_SPACE },
  docStyle: { ...DEFAULT_DOC_STYLE },
  glass: true,
  appearanceOpen: false,
  keymap: resolveKeymap(),
  globalShortcuts: resolveGlobalShortcuts(),
  globalShortcutFailures: {},
  keymapOpen: false,
  homeOpen: false,
  canBack: false,
  canForward: false,
  ai: DEFAULT_AI,
  translateEngine: DEFAULT_AI.translateEngine,
  aiSecrets: { ...EMPTY_AI_SECRETS },
  aiSettingsOpen: false,
  aiPanelOpen: false,
  agent: DEFAULT_AGENT,
  agentPanelOpen: false,
  agentSettingsOpen: false,
  agentStatus: null,
  agentMessages: [],
  agentChatKey: null,
  agentBusy: false,
  agentRunMessage: null,
  aiContext: emptyAiContext(),
  aiTurns: [],
  aiMessages: [],
  aiChatKey: null,
  aiMultiTurn: true,
  aiRetrieval: true,
  aiOrganize: null,
  aiSelection: null,
  focusMode: false,
  typewriter: false,
  editorWidth: "content",
  pageZoom: 1,
  docZooms: {},
  creating: null,
  treeFocus: null,
  treeFocusSeq: 0,
  renaming: null,
  dialog: null,
  trashOpen: false,
  trashItems: [],
  cleanupOpen: false,
  cleanupItems: [],
  assetsNameOpen: false,
  gitOpen: false,
  gitStatus: null,
  gitBusy: false,
  webdavOpen: false,
  webdavHasPassword: false,
  webdavSyncedCount: 0,
  webdavBusy: false,
  mcpOpen: false,
  mcpStatus: null,
  mcpBusy: false,
  socialOpen: false,
  socialFeed: null,
  socialBusy: false,
  readerOpen: false,
  booksOpen: false,
  briefingOpen: false,
  hnOpen: false,
  readerOpenItemId: null,
  readerClipSeed: null,
  replaceOpen: false,
  replaceSeed: "",
  tagRenameFrom: null,
  externalConflict: null,
  rightOpen: false,
  rightPeek: false,
  outline: [],
  activeHeading: null,
  backlinks: [],
  tags: [],
  notes: [],
  indexStatus: null,
  palette: null,
  suggest: null,
  graphOpen: false,
  graphData: null,
  graphDataQuery: "",
  graphLoading: false,
  graphQuery: "",
  memoryMode: "none",
  memoryStatus: null,
  memorySettings: DEFAULT_SETTINGS,
  memoryAutoBackup: true,
  memoryReminderEnabled: false,
  memoryReminderTime: "09:00",
  memoryCurve: null,
  memoryCurveLoading: false,
  memoryDue: null,
  memoryOverview: null,
  memoryForecast: null,
  memoryOverviewCurve: null,
  memoryForecastDays: 30,
  memoryBackup: null,
  memoryBusy: false,
  review: null,
  memoryBriefs: {},
};

let state: AppState = initialState;
const listeners = new Set<() => void>();

export function getState(): AppState {
  return state;
}

export function setState(
  patch: Partial<AppState> | ((prev: AppState) => Partial<AppState>),
): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  let changed = false;
  for (const key of Object.keys(next) as (keyof AppState)[]) {
    if (!Object.is(state[key], next[key])) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 订阅状态的一个切片。selector 必须返回稳定的引用（状态里的字段或原始值），
 * 不要在 selector 里新建对象，否则 useSyncExternalStore 每次都会认为状态变了。
 */
export function useStore<T>(selector: (state: AppState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(state),
  );
}

/* ── 文件树的不可变更新 ─────────────────────────────────── */

/** 对路径为 path 的节点做一次更新；path 为 null 表示根这一层。 */
export function mapTree(
  nodes: TreeNode[],
  path: string | null,
  fn: (node: TreeNode) => TreeNode,
): TreeNode[] {
  if (path === null) return nodes.map(fn);
  return nodes.map((node) => {
    if (node.path === path) return fn(node);
    if (!node.children) return node;
    const children = mapTree(node.children, path, fn);
    return children === node.children ? node : { ...node, children };
  });
}

export function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const hit = findNode(node.children, path);
      if (hit) return hit;
    }
  }
  return null;
}

export function pruneTree(nodes: TreeNode[], path: string): TreeNode[] {
  return nodes
    .filter((node) => node.path !== path)
    .map((node) =>
      node.children ? { ...node, children: pruneTree(node.children, path) } : node,
    );
}

/** 目录改名后，把它和所有后代节点的路径一起换掉。 */
export function repathTree(
  nodes: TreeNode[],
  replace: (path: string) => string | null,
): TreeNode[] {
  return nodes.map((node) => {
    const path = replace(node.path) ?? node.path;
    const children = node.children ? repathTree(node.children, replace) : undefined;
    if (path === node.path && children === node.children) return node;
    return { ...node, path, children };
  });
}

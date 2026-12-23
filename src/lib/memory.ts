/**
 * 记忆曲线与复习：前端这一侧的类型、桥接函数和纯函数。
 *
 * 模型在 Rust（`src-tauri/src/memory.rs`）里：FSRS-6 的稳定性 / 难度、遗忘曲线、
 * 每日计划。前端只负责取数、画图、交互。这里所有结构体字段都用 camelCase，
 * 与 Rust 侧 `#[serde(rename_all = "camelCase")]` 对应。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Strength = "green" | "yellow" | "red";

export interface MemorySettings {
  /** 目标保留率，0.7–0.98，默认 0.9。 */
  targetRetention: number;
  /** 每天最多复习多少篇；0 表示不限。 */
  dailyLimit: number;
  /** 这么多分钟内对同一篇的多次编辑合并成一次。 */
  mergeMinutes: number;
  /** 去空白后不足这么多字符的笔记不参与复习。 */
  minChars: number;
  /** 不参与复习的文件夹，相对库的路径。 */
  excludedFolders: string[];
}

export interface MemoryStatus {
  vault: string | null;
  tracked: number;
  excluded: number;
  missing: number;
  backfilling: boolean;
  corruptRecovered: boolean;
  dbBytes: number;
  lastBackupMs: number | null;
  settings: MemorySettings;
}

export interface MemoryNote {
  rel: string;
  stability: number;
  difficulty: number;
  lastContactMs: number;
  dueMs: number;
  createdMs: number;
  contentLen: number;
  excluded: boolean;
  missing: boolean;
  reviews: number;
  edits: number;
  retention: number;
  strength: Strength;
}

export interface ReviewOutcome {
  note: MemoryNote;
  intervalDays: number;
  stabilityBefore: number;
  stabilityAfter: number;
  difficultyBefore: number;
  difficultyAfter: number;
}

export type EventKind = "create" | "edit" | "review";

export interface CurveEvent {
  atMs: number;
  kind: EventKind;
  /** 1 忘记 / 2 模糊 / 3 记得 / 4 太简单；创建和编辑固定为 3。 */
  rating: number | null;
  stabilityBefore: number;
  stabilityAfter: number;
  difficultyAfter: number;
  intervalDays: number;
  changedChars: number | null;
}

export interface CurvePoint {
  tMs: number;
  /** 此刻的保留率，0–1。 */
  r: number;
  phase: "history" | "forecast";
  mark: "sample" | "event" | "due" | "now";
}

export interface MemoryCurve {
  rel: string;
  stability: number;
  difficulty: number;
  lastContactMs: number;
  dueMs: number;
  createdMs: number;
  target: number;
  retentionNow: number;
  intervalDays: number;
  /** 此刻分别打 1–4 分会得到的间隔（天）。 */
  previewIntervals: number[];
  events: CurveEvent[];
  points: CurvePoint[];
}

export interface DueItem {
  rel: string;
  stability: number;
  difficulty: number;
  retention: number;
  dueMs: number;
  lastContactMs: number;
  overdueDays: number;
  /** 从没被显式复习过。 */
  isNew: boolean;
}

export interface DueList {
  items: DueItem[];
  /** 不考虑每日上限时今天该复习多少篇。 */
  total: number;
  limit: number | null;
  /** 因为每日上限被顺延到明天的篇数。 */
  deferred: number;
  reviewedToday: number;
}

export interface ForecastDay {
  day: number;
  dayStartMs: number;
  count: number;
  postponedIn: number;
  postponedOut: number;
}

export interface Forecast {
  days: ForecastDay[];
  overdue: number;
  overflow: number;
  limit: number | null;
  target: number;
}

export interface AtRiskItem {
  rel: string;
  retention: number;
  dueMs: number;
  lastContactMs: number;
}

export interface MemoryOverview {
  tracked: number;
  excluded: number;
  dueToday: number;
  reviewedToday: number;
  streakDays: number;
  avgRetention: number;
  atRisk: AtRiskItem[];
  reviewsTotal: number;
  editsTotal: number;
  strength: { green: number; yellow: number; red: number };
  dbBytes: number;
  lastBackupMs: number | null;
  backfilling: boolean;
  corruptRecovered: boolean;
}

export interface MemoryBrief {
  rel: string;
  retention: number;
  dueMs: number;
  strength: Strength;
}

export interface BackupInfo {
  path: string;
  bytes: number;
  atMs: number;
}

export interface MemoryChangedPayload {
  reason: string;
}

/* ── 桥接 ───────────────────────────────────────────────── */

export function memoryOpen(vault: string): Promise<MemoryStatus> {
  return invoke<MemoryStatus>("memory_open", { vault });
}

export function memoryClose(): Promise<void> {
  return invoke<void>("memory_close");
}

export function memoryStatus(): Promise<MemoryStatus> {
  return invoke<MemoryStatus>("memory_status");
}

/** 应用保存了一篇笔记：告诉后端内容和改动量，由它决定算不算一次「接触」。 */
export function memoryTouch(
  path: string,
  content: string,
  changedChars: number,
  nowMs?: number,
): Promise<MemoryNote> {
  return invoke<MemoryNote>("memory_touch", { path, content, changedChars, nowMs });
}

export function memoryReview(
  path: string,
  rating: number,
  nowMs?: number,
): Promise<ReviewOutcome> {
  return invoke<ReviewOutcome>("memory_review", { path, rating, nowMs });
}

export function memoryForget(path: string): Promise<void> {
  return invoke<void>("memory_forget", { path });
}

export function memoryRename(oldPath: string, newPath: string): Promise<void> {
  return invoke<void>("memory_rename", { oldPath, newPath });
}

export function memoryCurve(
  path: string,
  nowMs?: number,
  horizonDays?: number,
): Promise<MemoryCurve> {
  return invoke<MemoryCurve>("memory_curve", { path, nowMs, horizonDays });
}

export function memoryDue(nowMs: number, dayStartMs: number): Promise<DueList> {
  return invoke<DueList>("memory_due", { nowMs, dayStartMs });
}

export function memoryForecast(
  days: number,
  nowMs: number,
  dayStartMs: number,
): Promise<Forecast> {
  return invoke<Forecast>("memory_forecast", { days, nowMs, dayStartMs });
}

export function memoryOverview(
  nowMs: number,
  dayStartMs: number,
  tzOffsetMs: number,
): Promise<MemoryOverview> {
  return invoke<MemoryOverview>("memory_overview", { nowMs, dayStartMs, tzOffsetMs });
}

export function memoryBriefs(nowMs: number): Promise<MemoryBrief[]> {
  return invoke<MemoryBrief[]>("memory_briefs", { nowMs });
}

export function memorySettings(): Promise<MemorySettings> {
  return invoke<MemorySettings>("memory_settings");
}

export function memorySetSettings(settings: MemorySettings): Promise<MemorySettings> {
  return invoke<MemorySettings>("memory_set_settings", { settings });
}

export function memoryBackup(): Promise<BackupInfo> {
  return invoke<BackupInfo>("memory_backup");
}

export function memoryMaybeBackup(): Promise<BackupInfo | null> {
  return invoke<BackupInfo | null>("memory_maybe_backup");
}

export function memoryBackupSettings(): Promise<boolean> {
  return invoke<boolean>("memory_backup_settings");
}

export function memorySetBackupSettings(enabled: boolean): Promise<void> {
  return invoke<void>("memory_set_backup_settings", { enabled });
}

/** 后端的数据变了（保存、打分、改设置、回溯完成……）。 */
export function onMemoryChanged(
  handler: (payload: MemoryChangedPayload) => void,
): Promise<UnlistenFn> {
  return listen<MemoryChangedPayload>("memory-changed", (event) =>
    handler(event.payload),
  );
}

/* ── 纯函数 ─────────────────────────────────────────────── */

/**
 * 两段文本之间改动了多少个字符：去掉公共前缀和公共后缀后剩下的长度之和。
 * 只是一个便宜的「改动量」估计，和 Rust 侧的 `changed_chars` 是同一个算法。
 */
export function changedChars(oldText: string, newText: string): number {
  const a = Array.from(oldText);
  const b = Array.from(newText);
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return a.length + b.length - 2 * (prefix + suffix);
}

export const DAY_MS = 86_400_000;

export function titleFromRel(rel: string): string {
  const name = rel.split("/").pop() ?? rel;
  return name.replace(/\.md$/i, "");
}

export function retentionPercent(r: number): string {
  return `${Math.round(Math.max(0, Math.min(1, r)) * 100)}%`;
}

/** 把间隔（天）说成人话：12 小时 / 3 天 / 2.5 个月。 */
export function formatInterval(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return "马上";
  if (days < 1) return `${Math.max(1, Math.round(days * 24))} 小时`;
  if (days < 30) {
    const rounded = Math.round(days * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} 天`;
  }
  if (days < 365) return `${(days / 30).toFixed(1)} 个月`;
  return `${(days / 365).toFixed(1)} 年`;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 到期时间相对现在怎么说：已逾期 3 天 / 今天到期 / 明天 / 5 天后。 */
export function formatDue(dueMs: number, nowMs: number): string {
  const days = Math.round((startOfDay(dueMs) - startOfDay(nowMs)) / DAY_MS);
  if (days < 0) return `已逾期 ${-days} 天`;
  if (days === 0) return "今天到期";
  if (days === 1) return "明天到期";
  return `${days} 天后到期`;
}

/** 上次接触相对现在：刚刚 / 3 小时前 / 2 天前。 */
export function formatAgo(atMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - atMs);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} 分钟前`;
  if (diff < DAY_MS) return `${Math.round(diff / 3_600_000)} 小时前`;
  return `${Math.round(diff / DAY_MS)} 天前`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function formatShortDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const hh = `${d.getHours()}`.padStart(2, "0");
  const mm = `${d.getMinutes()}`.padStart(2, "0");
  return `${formatDate(ms)} ${hh}:${mm}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function strengthLabel(strength: Strength): string {
  if (strength === "green") return "记得牢";
  if (strength === "yellow") return "开始模糊";
  return "快忘了";
}

export function strengthOf(retention: number): Strength {
  if (retention >= 0.9) return "green";
  if (retention >= 0.7) return "yellow";
  return "red";
}

export const RATING_LABELS = ["忘记", "模糊", "记得", "太简单"] as const;

export const RATING_HINTS = [
  "完全想不起来",
  "想起来很吃力",
  "想起来了",
  "毫不费力",
] as const;

export const DEFAULT_SETTINGS: MemorySettings = {
  targetRetention: 0.9,
  dailyLimit: 30,
  mergeMinutes: 30,
  minChars: 50,
  excludedFolders: [],
};

/**
 * 首页（§49 步骤③ + §54 + §57）：ArcMD 的主页是「页眉（日期行 + 问候语，右侧搜索胶囊与记一笔）
 * + 最近编辑卡片（带正文预览，4 列，最多 4 张）+ 文件夹近况卡片」。
 *
 * 对齐出处（ArcMD 源码工作副本 internal/app/spacehome.go）：
 * - 外框与页眉：:749-787（内宽 max 1080、pad 28/36、段间距 20）、:871-998（页眉行
 *   space-between / align end / gap 16 可换行；日期行 13px faint；问候语 30px、字重 600、
 *   宋体；右侧搜索胶囊 228×36 r18、padding 0 4 0 13、gap 8，尾部 28×28 强调色圆形上箭头；
 *   「记一笔」幽灵按钮 36 高、r9、gap 6，加号强调色，「N」键帽 17×17 r4）
 * - 最近编辑：:1558-1592（4 列，gap 16，<860 → 2 列、<480 → 1 列；最多 4 张；标题 16.5/650）
 *   、:1648-1692（卡高 142、r16、padding 11 13 10 13、gap 8、1px 描边、阴影 0 4 14；
 *   上半正文预览裁切，下半标题行（文件图标 13.5 + 标题 13.5/600）与副行 11px）
 * - 文件夹近况：:1870-1960（卡体 r16/padding 16/gap 10、标题 15/650、状态点 6×6 r3、
 *   14 天柱高 28、chip、末行「最近：<题名>」11.5px）
 * - 四套色板：internal/app/theme.go:2415-2522（浅色与深色各四档，索引 (i%4+4)%4）
 *
 * 页眉统计照 ArcMD spacehome.go:871-998、:3459-3487：日期「M 月 D 日 · 星期X」，
 * 「本周 N 篇更新 · X 字 · 连续 D 天」；字数由 Rust 索引按 countHomeWords 口径算好
 * （汉字按字、字母数字按词）。文件夹卡副行显示「N 篇文稿 · X 字」。正文预览由顶部
 * 4 篇笔记按需读文件生成（readTextFile），不做索引。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createDailyNote,
  newNote,
  openAiPanel,
  openFile,
  openPalette,
} from "../app/controller";
import { readTextFile, type NoteSummary } from "../lib/bridge";
import { spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

function greeting(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const DAY_MS = 86_400_000;
const FOLDER_DAYS = 14;
const RECENT_LIMIT = 4;
const PREVIEW_CHARS = 140;

function relTime(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const date = new Date(ms);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const hhmm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return `今天 ${hhmm}`;
  if (diff < 7 * DAY_MS) return `${Math.floor(diff / DAY_MS)} 天前`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 把 Markdown 压成纯文本预览（去 frontmatter、标记与图片，保留文字）。 */
function previewOf(markdown: string): string {
  let text = markdown.replace(/^\uFEFF/, "");
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, "");
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1");
  text = text.replace(/~~~[^\n]*\n([\s\S]*?)~~~/g, "$1");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => alias || target);
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  text = text.replace(/^\s{0,3}>\s?/gm, "");
  text = text.replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, "");
  text = text.replace(/^\s*\d+[.)]\s+/gm, "");
  text = text.replace(/^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm, " ");
  text = text.replace(/\|/g, " ");
  text = text.replace(/[*_`~]{1,3}/g, "");
  text = text.replace(/<[^>]+>/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

type FolderCard = {
  name: string;
  hue: number;
  docs: number;
  words: number;
  updated7: number;
  bars: number[];
  maxBar: number;
  latest: number;
  latestTitle: string;
  openPath: string;
};

/** 顶层目录名；根目录下的笔记归到「根目录」。 */
function folderOf(rel: string): string {
  const cut = rel.lastIndexOf("/");
  if (cut < 0) return "根目录";
  const seg = rel.slice(0, cut).split("/")[0];
  return seg.length > 0 ? seg : "根目录";
}

/** ArcMD 的 homeFolderHueIndex（internal/app/spacehome.go:3106）也是按名字取模四档。 */
function folderHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 4;
  return hash;
}

function midnightOf(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

const HOME_CAL_WEEKS = 53;

/** 字数口径照 ArcMD spacehome.go:3561：一万以下带千分位，一万以上「X.X 万字」。 */
function formatWords(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万字`;
  return `${Math.round(n).toLocaleString("en-US")} 字`;
}

/** 连续写作天数（ArcMD fillHomeCalendar，spacehome.go:3028-3075）：53 周窗口内连续有更新的最长天数。 */
function writingStreak(notes: NoteSummary[], now: number): number {
  const days = new Set<number>();
  for (const note of notes) days.add(midnightOf(note.mtimeMs));
  const today = new Date(midnightOf(now));
  const cursor = new Date(today.getTime());
  cursor.setDate(cursor.getDate() - (today.getDay() + (HOME_CAL_WEEKS - 1) * 7));
  let best = 0;
  let cur = 0;
  while (cursor.getTime() <= today.getTime()) {
    if (days.has(cursor.getTime())) {
      cur += 1;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return best;
}

type HeatCell = {
  date: number;
  docs: number;
  level: number;
  isToday: boolean;
  isFuture: boolean;
};

type HeatMonth = { label: string; col: number };

type HeatCalendar = {
  cells: HeatCell[];
  months: HeatMonth[];
  longestStreak: number;
  halfDocs: number;
};

/** 53 周热力日历（ArcMD fillHomeCalendar，spacehome.go:3027-3080）：周日开头，共 371 格。 */
function buildHeatCalendar(notes: NoteSummary[], now: number): HeatCalendar {
  const today = new Date(midnightOf(now));
  const byDay = new Map<number, number>();
  for (const note of notes) {
    const day = midnightOf(note.mtimeMs);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const start = new Date(today.getTime());
  start.setDate(start.getDate() - (today.getDay() + (HOME_CAL_WEEKS - 1) * 7));

  const cells: HeatCell[] = [];
  const months: HeatMonth[] = [];
  let lastMonth = -1;
  let longest = 0;
  let cur = 0;
  let half = 0;
  const cursor = new Date(start.getTime());
  for (let i = 0; i < HOME_CAL_WEEKS * 7; i += 1) {
    const date = cursor.getTime();
    const isFuture = date > today.getTime();
    // 月标签落在该月第一天所在的那一列（ArcMD calMonths 同口径）。
    if (cursor.getMonth() !== lastMonth && cursor.getDate() <= 7) {
      lastMonth = cursor.getMonth();
      months.push({ label: `${lastMonth + 1} 月`, col: Math.floor(i / 7) });
    }
    const docs = byDay.get(date) ?? 0;
    const level = docs >= 8 ? 4 : docs >= 4 ? 3 : docs >= 2 ? 2 : docs >= 1 ? 1 : 0;
    if (!isFuture) {
      if (docs > 0) {
        half += docs;
        cur += 1;
        if (cur > longest) longest = cur;
      } else {
        cur = 0;
      }
    }
    cells.push({ date, docs, level, isToday: date === today.getTime(), isFuture });
    cursor.setDate(cursor.getDate() + 1);
  }
  return { cells, months, longestStreak: longest, halfDocs: half };
}

type HeatGeometry = {
  labelW: number;
  monthH: number;
  visibleCols: number;
  startCol: number;
  gap: number;
  cell: number;
  stride: number;
  gridW: number;
  gridH: number;
  radius: number;
};

/** 热力格子尺寸（ArcMD renderHalfYearCalendar，spacehome.go:2509-2538）。 */
function heatGeometry(availW: number): HeatGeometry {
  const labelW = 24;
  const monthH = 17;
  const visibleCols = availW < 580 ? 26 : HOME_CAL_WEEKS;
  const startCol = HOME_CAL_WEEKS - visibleCols;
  const maxGridW = Math.max(120, availW - labelW);
  const gap = maxGridW >= 900 ? 3.5 : maxGridW < 420 ? 2.5 : 3;
  const raw = ((maxGridW - (visibleCols - 1) * gap) / visibleCols) * 2;
  const cell = Math.min(14.5, Math.max(7, Math.floor(raw) / 2));
  return {
    labelW,
    monthH,
    visibleCols,
    startCol,
    gap,
    cell,
    stride: cell + gap,
    gridW: visibleCols * cell + (visibleCols - 1) * gap,
    gridH: 7 * cell + 6 * gap,
    radius: Math.min(3, Math.max(1.8, cell * 0.22)),
  };
}

function heatDayLabel(date: number, now: number): string {
  const d = new Date(date);
  const base = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return date === midnightOf(now) ? `${base}（今天）` : base;
}

function folderStatus(latest: number, now: number): { text: string; active: boolean } {
  const days = Math.floor((midnightOf(now) - midnightOf(latest)) / DAY_MS);
  if (days <= 0) return { text: "今天更新", active: true };
  if (days < 7) return { text: `${days} 天前更新`, active: true };
  if (days < 30) return { text: `${Math.floor(days / 7)} 周前更新`, active: false };
  return { text: "很久没动", active: false };
}

function buildFolders(notes: NoteSummary[], now: number): FolderCard[] {
  const today = midnightOf(now);
  const cards = new Map<string, FolderCard>();
  for (const note of notes) {
    const name = folderOf(note.rel);
    let card = cards.get(name);
    if (!card) {
      card = {
        name,
        hue: folderHue(name),
        docs: 0,
        words: 0,
        updated7: 0,
        bars: new Array<number>(FOLDER_DAYS).fill(0),
        maxBar: 1,
        latest: 0,
        latestTitle: "",
        openPath: note.path,
      };
      cards.set(name, card);
    }
    card.docs += 1;
    card.words += note.words ?? 0;
    if (now - note.mtimeMs < 7 * DAY_MS) card.updated7 += 1;
    const dayIndex = Math.floor((today - midnightOf(note.mtimeMs)) / DAY_MS);
    if (dayIndex >= 0 && dayIndex < FOLDER_DAYS) card.bars[FOLDER_DAYS - 1 - dayIndex] += 1;
    if (note.mtimeMs >= card.latest) {
      card.latest = note.mtimeMs;
      card.latestTitle = note.title;
      card.openPath = note.path;
    }
  }
  const list = [...cards.values()].sort((a, b) => b.latest - a.latest);
  for (const card of list) card.maxBar = Math.max(1, ...card.bars);
  return list;
}

export function Home() {
  const notes = useStore((s) => s.notes);
  const vault = useStore((s) => s.vault);
  const spaceNames = useStore((s) => s.spaceNames);
  const now = Date.now();
  const today = new Date(now);
  const weekNotes = notes.filter((note) => now - note.mtimeMs < 7 * DAY_MS);
  const weekCount = weekNotes.length;
  const weekWords = weekNotes.reduce((sum, note) => sum + (note.words ?? 0), 0);
  const totalWords = notes.reduce((sum, note) => sum + (note.words ?? 0), 0);
  const streak = writingStreak(notes, now);
  const pulse =
    (weekCount > 0
      ? `本周 ${weekCount} 篇更新 · ${formatWords(weekWords)}`
      : `共 ${notes.length} 篇文稿 · ${formatWords(totalWords)}`) +
    (streak > 0 ? ` · 连续 ${streak} 天` : "");
  const recent = useMemo(
    () => [...notes].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, RECENT_LIMIT),
    [notes],
  );
  const folders = useMemo(() => buildFolders(notes, now), [notes, now]);
  const dateText = `${today.getMonth() + 1} 月 ${today.getDate()} 日 · 星期${WEEKDAYS[today.getDay()]}`;

  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [recordOpen, setRecordOpen] = useState(false);
  const [footprintOpen, setFootprintOpen] = useState(false);
  const [heatHover, setHeatHover] = useState(-1);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [heatWidth, setHeatWidth] = useState(0);
  const heatRef = useRef<HTMLDivElement>(null);
  const recentKey = recent.map((note) => `${note.path}:${note.mtimeMs}`).join("|");
  const calendar = useMemo(() => buildHeatCalendar(notes, now), [notes, now]);
  const heat = heatGeometry(Math.max(180, (heatWidth || 1040) - 40));
  const todayCell = calendar.cells.find((cell) => cell.isToday) ?? null;
  const selectedCell = selectedDay === null ? null : calendar.cells.find((cell) => cell.date === selectedDay) ?? null;
  const hoveredCell = heatHover >= 0 ? calendar.cells[heatHover] ?? null : null;
  const readoutCell = hoveredCell ?? selectedCell ?? todayCell;
  const readoutText = readoutCell
    ? `${heatDayLabel(readoutCell.date, now)} · ${
        readoutCell.docs > 0 ? `修改 ${readoutCell.docs.toLocaleString("en-US")} 篇` : "无更新"
      }`
    : "";
  const selectedNotes =
    selectedDay === null
      ? []
      : notes
          .filter((note) => midnightOf(note.mtimeMs) === selectedDay)
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 3);
  const heatMonths = calendar.months
    .filter((month) => month.col >= heat.startCol)
    .reduce<{ col: number; label: string; left: number }[]>((list, month) => {
      const previous = list.length > 0 ? list[list.length - 1].col : heat.startCol - 4;
      if (month.col - previous >= 3) {
        list.push({ ...month, left: (month.col - heat.startCol) * heat.stride });
      }
      return list;
    }, []);
  const heatCells = calendar.cells
    .map((cell, idx) => ({ cell, idx }))
    .slice(heat.startCol * 7)
    .filter(({ cell }) => !cell.isFuture);

  useEffect(() => {
    let cancelled = false;
    const paths = recent.map((note) => note.path);
    if (paths.length === 0) {
      setPreviews({});
      return undefined;
    }
    void (async () => {
      const out: Record<string, string> = {};
      await Promise.all(
        paths.map(async (path) => {
          try {
            const file = await readTextFile(path);
            out[path] = previewOf(file.content).slice(0, PREVIEW_CHARS);
          } catch {
            out[path] = "";
          }
        }),
      );
      if (!cancelled) setPreviews(out);
    })();
    return () => {
      cancelled = true;
    };
    // recentKey 拼了路径与 mtime，内容没改就不会重复读文件。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recentKey]);

  useEffect(() => {
    if (!recordOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRecordOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [recordOpen]);

  useEffect(() => {
    if (!footprintOpen) return undefined;
    const el = heatRef.current;
    if (!el) return undefined;
    const measure = () => setHeatWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [footprintOpen]);

  const runRecord = (action: () => void) => () => {
    setRecordOpen(false);
    action();
  };

  return (
    <div className="kn-home">
      <div className="kn-home-inner">
        <div className="kn-home-head">
          <div className="kn-home-head-copy">
            <div className="kn-home-meta">
              <span className="kn-home-meta-date">{dateText}</span>
              <button
                type="button"
                className={`kn-home-footprint-toggle${footprintOpen ? " is-open" : ""}`}
                aria-label="写作足迹"
                aria-expanded={footprintOpen}
                title="写作足迹"
                onClick={() => {
                  setHeatHover(-1);
                  setFootprintOpen((open) => !open);
                }}
              >
                <span>{pulse}</span>
                <Icon name={footprintOpen ? "chevron-up" : "chevron-down"} size={11.5} />
              </button>
            </div>
            <h1 className="kn-home-greet">
              {greeting(today.getHours())}，这里是 {vault ? spaceDisplayName(vault, spaceNames) : "你的库"}
            </h1>
          </div>
          <div className="kn-home-head-tools">
            <button type="button" className="kn-home-search" onClick={() => openPalette("all")}>
              <Icon name="search" size={15} />
              <span className="kn-home-search-text">搜索文档…</span>
              <span className="kn-home-search-go" aria-hidden="true">
                <Icon name="arrow-up" size={14} />
              </span>
            </button>
            <div className="kn-home-record">
              <button
                type="button"
                className="kn-home-primary"
                aria-haspopup="menu"
                aria-expanded={recordOpen}
                title="新建与速记"
                onClick={() => setRecordOpen((v) => !v)}
              >
                <Icon name="plus" size={14} />
                <span>记一笔</span>
                <kbd className="kn-home-kbd">N</kbd>
              </button>
              {recordOpen && (
                <>
                  <div
                    className="kn-home-record-backdrop"
                    aria-hidden="true"
                    onClick={() => setRecordOpen(false)}
                  />
                  <div className="kn-home-record-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="kn-home-record-item"
                      onClick={runRecord(() => void createDailyNote())}
                    >
                      <span className="kn-home-record-name">随手速记</span>
                      <span className="kn-home-record-desc">记入今日笔记</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="kn-home-record-item"
                      onClick={runRecord(() => newNote())}
                    >
                      <span className="kn-home-record-name">新建文档</span>
                      <span className="kn-home-record-desc">空白 Markdown 文稿</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="kn-home-record-item"
                      onClick={runRecord(() => openAiPanel())}
                    >
                      <span className="kn-home-record-name">问问 AI</span>
                      <span className="kn-home-record-desc">检索当前库并回答</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {footprintOpen && (
          <div className="kn-home-footprint" ref={heatRef}>
            <div className="kn-heat-card">
              <div className="kn-heat-head">
                <div className="kn-heat-title-row">
                  <span className="kn-heat-title">足迹</span>
                  <span className="kn-heat-hint">点任意一天查看当天更新，再点一次取消。</span>
                </div>
                <div className="kn-heat-head-right">
                  <span className="kn-heat-meta">
                    近一年 {calendar.halfDocs} 次更新 · 最长连续 {calendar.longestStreak} 天
                  </span>
                  <button
                    type="button"
                    className="kn-heat-close"
                    aria-label="收起足迹"
                    title="收起足迹"
                    onClick={() => setFootprintOpen(false)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              </div>
              <div className="kn-heat-cal" role="img" aria-label="文档更新日历">
                <div
                  className="kn-heat-months"
                  style={{ width: heat.gridW, marginLeft: heat.labelW }}
                >
                  {heatMonths.map((month) => (
                    <span
                      key={month.col}
                      className="kn-heat-month"
                      style={
                        month.left + 52 > heat.gridW
                          ? { right: 0 }
                          : { left: month.left }
                      }
                    >
                      {month.label}
                    </span>
                  ))}
                </div>
                <div className="kn-heat-body">
                  <div
                    className="kn-heat-weekdays"
                    aria-hidden="true"
                    style={{
                      width: heat.labelW,
                      gridTemplateRows: `repeat(7, ${heat.cell}px)`,
                      gap: heat.gap,
                    }}
                  >
                    <span style={{ gridRow: 2 }}>一</span>
                    <span style={{ gridRow: 4 }}>三</span>
                    <span style={{ gridRow: 6 }}>五</span>
                  </div>
                  <div
                    className="kn-heat-grid"
                    style={{
                      gridTemplateColumns: `repeat(${heat.visibleCols}, ${heat.cell}px)`,
                      gap: heat.gap,
                    }}
                    onMouseLeave={() => setHeatHover(-1)}
                  >
                    {heatCells.map(({ cell, idx }) => (
                      <span
                        key={idx}
                        className={`kn-heat-cell kn-heat-l${cell.level}${cell.isToday ? " is-today" : ""}${
                          selectedDay === cell.date ? " is-selected" : ""
                        }${heatHover === idx ? " is-hover" : ""}`}
                        style={{
                          width: heat.cell,
                          height: heat.cell,
                          borderRadius: heat.radius,
                          // 选中某一天后，其余有更新的格朝 heat[0] 混 45%（ArcMD spacehome.go:2646-2648、homeRangeBounds :1463-1470）。
                          ...(selectedDay !== null && cell.date !== selectedDay && cell.level > 0
                            ? { background: `color-mix(in srgb, var(--kn-heat-${cell.level}) 55%, var(--kn-heat-0))` }
                            : {}),
                        }}
                        onMouseEnter={() => setHeatHover(idx)}
                        onClick={() => {
                          setSelectedDay((day) => (day === cell.date ? null : cell.date));
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <div className="kn-heat-foot">
                <div className="kn-heat-readout-row">
                  <span className="kn-heat-readout">{readoutText}</span>
                  {selectedDay !== null &&
                    selectedNotes.map((note) => (
                      <button
                        key={note.path}
                        type="button"
                        className="kn-heat-doc"
                        onClick={() => openFile(note.path)}
                        title={note.path}
                      >
                        {note.title}
                      </button>
                    ))}
                  {selectedDay !== null && (
                    <button
                      type="button"
                      className="kn-heat-clear"
                      onClick={() => setSelectedDay(null)}
                    >
                      取消选中日期
                      <Icon name="x" size={10} />
                    </button>
                  )}
                </div>
                <div className="kn-heat-legend" aria-hidden="true">
                  <span className="kn-heat-legend-text">少</span>
                  {[0, 1, 2, 3, 4].map((level) => (
                    <span key={level} className={`kn-heat-swatch kn-heat-l${level}`} />
                  ))}
                  <span className="kn-heat-legend-text">多</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {recent.length === 0 ? (
          <>
            <p className="kn-home-label">最近编辑</p>
            <p className="kn-home-empty">这个库还没有笔记。点左侧的「＋ 新建」写下第一篇。</p>
          </>
        ) : (
          <div className="kn-home-section">
            <div className="kn-home-label-row">
              <p className="kn-home-label">最近编辑</p>
            </div>
            <div className="kn-home-grid">
              {recent.map((note) => (
                <button
                  key={note.path}
                  type="button"
                  className="kn-home-card"
                  onClick={() => openFile(note.path)}
                  title={note.path}
                >
                  <span className="kn-home-card-preview">
                    {previews[note.path] || "空白笔记"}
                  </span>
                  <span className="kn-home-card-meta">
                    <span className="kn-home-card-title-row">
                      <Icon name="file" size={14} />
                      <span className="kn-home-card-title">{note.title}</span>
                    </span>
                    <span className="kn-home-card-sub">
                      {relTime(note.mtimeMs, now)} · {folderOf(note.rel)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {folders.length > 0 && (
          <div className="kn-home-section">
            <div className="kn-home-label-row">
              <p className="kn-home-label">文件夹近况</p>
              <button type="button" className="kn-home-link" onClick={() => openPalette("all")}>
                全部文档
              </button>
            </div>
            <div className="kn-folder-grid">
              {folders.map((folder) => {
                const status = folderStatus(folder.latest, now);
                return (
                  <button
                    key={folder.name}
                    type="button"
                    className={`kn-folder-card kn-folder-h${folder.hue}`}
                    onClick={() => openFile(folder.openPath)}
                    title={`${folder.name} · ${folder.docs} 篇文稿`}
                  >
                    <span className="kn-folder-tab" aria-hidden="true" />
                    <span className="kn-folder-sheet" aria-hidden="true" />
                    <span className="kn-folder-sheet kn-folder-sheet2" aria-hidden="true" />
                    <span className="kn-folder-body">
                      <span className="kn-folder-top">
                        <span className="kn-folder-name">{folder.name}</span>
                        <span className={`kn-folder-dot${status.active ? " is-active" : ""}`} aria-hidden="true" />
                        <span className="kn-folder-status">{status.text}</span>
                      </span>
                      <span className="kn-folder-meta">
                        {folder.docs} 篇文稿 · {formatWords(folder.words)}
                      </span>
                      <span className="kn-folder-bars" aria-hidden="true">
                        {folder.bars.map((value, index) => (
                          <span
                            key={index}
                            className={`kn-folder-bar${index < FOLDER_DAYS - 7 ? " is-old" : ""}${
                              value === 0 ? " is-zero" : ""
                            }`}
                            style={{
                              height: `${value === 0 ? 3 : Math.max(5, Math.round((value / folder.maxBar) * 28))}px`,
                            }}
                          />
                        ))}
                      </span>
                      <span className="kn-folder-chip">
                        {folder.updated7 > 0 ? `+${folder.updated7} 篇更新` : "这段时间没动"}
                      </span>
                      <span className="kn-folder-recent">
                        最近：{folder.latestTitle || "还没有文档，点进去新建一篇吧"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

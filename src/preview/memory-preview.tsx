/* M3 记忆组件的临时预览页：用真实感的假数据把各状态摆出来截图自检，验证完删除。 */
import { StrictMode, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../App.css";
import "../styles/memory.css";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import frameDark from "@milkdown/crepe/theme/frame-dark.css?inline";
import { Icon, type IconName } from "../components/icons";
import { MemoryPanel } from "../components/memory/MemoryPanel";
import { OverviewPanel } from "../components/memory/OverviewPanel";
import { readonlyDocDebug } from "../components/memory/ReadonlyDoc";
import { ReviewView, type ReviewCard } from "../components/memory/ReviewView";
import {
  DAY_MS,
  DEFAULT_SETTINGS,
  strengthOf,
  titleFromRel,
  type AtRiskItem,
  type BackupInfo,
  type CurveEvent,
  type CurvePoint,
  type DueItem,
  type DueList,
  type Forecast,
  type ForecastDay,
  type MemoryCurve,
  type MemoryNote,
  type MemoryOverview,
  type MemorySettings,
  type ReviewOutcome,
} from "../lib/memory";

/* ── 环境 ─────────────────────────────────────────────── */

// 预览页不在 Tauri 里：把 convertFileSrc 换成开发服务器能直接取到的地址。
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  convertFileSrc: (path: string) =>
    `/${path.replace(/^[A-Za-z]:[\\/]kn[\\/]/i, "").replace(/\\/g, "/")}`,
};

const params = new URLSearchParams(window.location.search);
const view = params.get("view") ?? "overview";
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");

// 和 createEditor.ts 一样：深色主题是同一组 .milkdown 变量，自己注入。
const darkStyle = document.createElement("style");
darkStyle.dataset.knTheme = "dark";
darkStyle.textContent = frameDark;
document.head.append(darkStyle);
const syncDark = (): void => {
  darkStyle.disabled = !document.documentElement.classList.contains("dark");
};
syncDark();
new MutationObserver(syncDark).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class"],
});

/* ── 假数据 ───────────────────────────────────────────── */

const NOW = new Date(2026, 11, 11, 10, 30, 0).getTime();
const HOUR = 3_600_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// FSRS-4.5 的遗忘曲线：R = (1 + 19/81 · t/S)^(-1/2)，目标 90% 时间隔正好等于稳定性。
const DECAY = 19 / 81;
const RATING_GAIN = [1, 0.85, 1.25, 1.9, 2.6];
const RATING_DIFFICULTY = [0, 1.2, 0.5, 0, -0.3];

function retentionAt(elapsedDays: number, stability: number): number {
  return elapsedDays <= 0 ? 1 : Math.pow(1 + (DECAY * elapsedDays) / stability, -0.5);
}

function intervalFor(stability: number, target: number): number {
  return (stability / DECAY) * (Math.pow(target, -2) - 1);
}

interface Step {
  daysAgo: number;
  kind: CurveEvent["kind"];
  rating?: 1 | 2 | 3 | 4;
  changedChars?: number;
}

function buildCurve(rel: string, steps: Step[], target = 0.9): MemoryCurve {
  const ordered = [...steps].sort((a, b) => b.daysAgo - a.daysAgo);
  const events: CurveEvent[] = [];
  const points: CurvePoint[] = [];
  let stability = 1.2;
  let difficulty = 5;
  let createdMs = NOW;
  let lastMs = NOW;
  let interval = 0;

  const sample = (from: number, to: number, phase: CurvePoint["phase"], stepMs: number): void => {
    for (let t = from + stepMs; t < to - 1; t += stepMs) {
      points.push({
        tMs: t,
        r: retentionAt((t - from) / DAY_MS, stability),
        phase,
        mark: "sample",
      });
    }
  };

  for (const step of ordered) {
    const atMs = NOW - step.daysAgo * DAY_MS;
    if (step.kind === "create") {
      createdMs = atMs;
      points.push({ tMs: atMs, r: 1, phase: "history", mark: "event" });
      lastMs = atMs;
      continue;
    }
    sample(lastMs, atMs, "history", 6 * HOUR);
    const before = retentionAt((atMs - lastMs) / DAY_MS, stability);
    const stabilityBefore = stability;
    if (step.kind === "edit") {
      stability *= 1.12;
    } else {
      const rating = step.rating ?? 3;
      stability *= RATING_GAIN[rating];
      difficulty = Math.min(10, Math.max(1, difficulty + RATING_DIFFICULTY[rating]));
    }
    interval = intervalFor(stability, target);
    points.push({ tMs: atMs - 1, r: before, phase: "history", mark: "event" });
    points.push({ tMs: atMs, r: 1, phase: "history", mark: "event" });
    events.push({
      atMs,
      kind: step.kind,
      rating: step.kind === "review" ? (step.rating ?? 3) : null,
      stabilityBefore,
      stabilityAfter: stability,
      difficultyAfter: difficulty,
      intervalDays: interval,
      changedChars: step.kind === "edit" ? (step.changedChars ?? 180) : null,
    });
    lastMs = atMs;
  }

  const retentionNow = retentionAt((NOW - lastMs) / DAY_MS, stability);
  sample(lastMs, NOW, "history", 6 * HOUR);
  points.push({ tMs: NOW, r: retentionNow, phase: "history", mark: "now" });

  const dueMs = lastMs + interval * DAY_MS;
  if (dueMs > NOW + HOUR) {
    for (let t = NOW + 12 * HOUR; t < dueMs - 1; t += 12 * HOUR) {
      points.push({
        tMs: t,
        r: retentionAt((t - lastMs) / DAY_MS, stability),
        phase: "forecast",
        mark: "sample",
      });
    }
    points.push({ tMs: dueMs, r: target, phase: "forecast", mark: "due" });
  } else {
    // 已经逾期：没有下一个复习点，预测只画到 horizon。
    for (let t = NOW + 12 * HOUR; t <= NOW + 10 * DAY_MS; t += 12 * HOUR) {
      points.push({
        tMs: t,
        r: retentionAt((t - lastMs) / DAY_MS, stability),
        phase: "forecast",
        mark: "sample",
      });
    }
  }

  return {
    rel,
    stability,
    difficulty,
    lastContactMs: lastMs,
    dueMs,
    createdMs,
    target,
    retentionNow,
    intervalDays: interval,
    previewIntervals: [1, 2, 3, 4].map((rating) =>
      intervalFor(stability * RATING_GAIN[rating], target),
    ),
    events,
    points,
  };
}

const REVIEW_MD = [
  "---",
  "title: 注意力机制与 Transformer",
  "tags: [机器学习, 深度学习]",
  "updated: 2026-12-08",
  "---",
  "",
  "# 注意力机制与 Transformer",
  "",
  "注意力机制让模型在处理某个位置时，能够直接「看到」序列里其他位置的信息，不再像 RNN 那样把一切压进一个隐状态里。它和 [[残差连接]]、[[层归一化]] 这些配套设计一起，把网络做到了几十层。",
  "",
  "## 缩放点积注意力",
  "",
  "给定查询 $Q$、键 $K$、值 $V$，注意力输出为：",
  "",
  "$$",
  "\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V",
  "$$",
  "",
  "除以 $\\sqrt{d_k}$ 是为了把点积的方差拉回 1 附近，否则 softmax 会过早饱和、梯度消失。",
  "",
  "![注意力计算示意图](assets/example.png)",
  "",
  "## 为什么要多头",
  "",
  "- 不同的头可以关注不同类型的关系：句法、指代、位置……",
  "- 每个头的维度变小，总计算量基本不变。",
  "- 头数太多时收益递减，通常 8～16 个就够。",
  "",
  "## 复杂度对比",
  "",
  "| 方案 | 每层复杂度 | 顺序操作数 | 最大路径长度 |",
  "| --- | --- | --- | --- |",
  "| 自注意力 | O(n²·d) | O(1) | O(1) |",
  "| 循环网络 | O(n·d²) | O(n) | O(n) |",
  "| 卷积 | O(k·n·d²) | O(1) | O(log_k n) |",
  "",
  "## 代码片段",
  "",
  "```python",
  "def scaled_dot_product(q, k, v, mask=None):",
  "    scores = q @ k.transpose(-2, -1) / math.sqrt(q.size(-1))",
  "    if mask is not None:",
  "        scores = scores.masked_fill(mask == 0, -1e9)",
  "    return scores.softmax(dim=-1) @ v",
  "```",
  "",
  "## 复习要点",
  "",
  "1. 说出缩放点积注意力的公式，并解释 $\\sqrt{d_k}$ 的作用。",
  "2. 多头注意力的参数量和单头相比怎么变？",
  "3. 自注意力的 O(n²) 复杂度在长序列上有什么替代方案？",
  "",
  "> 提示：以上要点在 [[Transformer 面试题]] 里也常被问到。 #深度学习",
  "",
].join("\n");

interface QueueNote {
  rel: string;
  absPath: string;
  markdown: string;
  steps: Step[];
}

const VAULT = "D:\\kn\\samples";

const QUEUE: QueueNote[] = [
  {
    rel: "notes/机器学习/注意力机制与 Transformer.md",
    absPath: `${VAULT}\\注意力机制与 Transformer.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 41, kind: "create" },
      { daysAgo: 39.8, kind: "review", rating: 3 },
      { daysAgo: 37.2, kind: "review", rating: 3 },
      { daysAgo: 33.1, kind: "review", rating: 2 },
      { daysAgo: 31.6, kind: "edit", changedChars: 246 },
      { daysAgo: 25, kind: "review", rating: 3 },
      { daysAgo: 14, kind: "review", rating: 1 },
    ],
  },
  {
    rel: "notes/系统设计/一致性哈希与虚拟节点.md",
    absPath: `${VAULT}\\一致性哈希与虚拟节点.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 22, kind: "create" },
      { daysAgo: 20.8, kind: "review", rating: 2 },
      { daysAgo: 19, kind: "review", rating: 3 },
      { daysAgo: 16, kind: "review", rating: 1 },
      { daysAgo: 13.5, kind: "review", rating: 2 },
      { daysAgo: 11.5, kind: "edit", changedChars: 132 },
      { daysAgo: 9, kind: "review", rating: 1 },
    ],
  },
  {
    rel: "notes/机器学习/梯度消失与残差连接.md",
    absPath: `${VAULT}\\梯度消失与残差连接.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 24, kind: "create" },
      { daysAgo: 22.8, kind: "review", rating: 3 },
      { daysAgo: 20.4, kind: "review", rating: 2 },
      { daysAgo: 17.2, kind: "review", rating: 3 },
      { daysAgo: 15.8, kind: "edit", changedChars: 88 },
      { daysAgo: 8, kind: "review", rating: 3 },
    ],
  },
  {
    rel: "notes/语言/Rust 所有权与借用检查.md",
    absPath: `${VAULT}\\Rust 所有权与借用检查.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 16, kind: "create" },
      { daysAgo: 14.8, kind: "review", rating: 3 },
      { daysAgo: 12.2, kind: "review", rating: 3 },
      { daysAgo: 10.9, kind: "edit", changedChars: 310 },
      { daysAgo: 4.8, kind: "review", rating: 3 },
    ],
  },
  {
    rel: "notes/系统设计/LSM-Tree 写入放大.md",
    absPath: `${VAULT}\\LSM-Tree 写入放大.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 12, kind: "create" },
      { daysAgo: 10.8, kind: "review", rating: 3 },
      { daysAgo: 8.3, kind: "review", rating: 2 },
      { daysAgo: 7, kind: "edit", changedChars: 64 },
      { daysAgo: 2.6, kind: "review", rating: 3 },
    ],
  },
  {
    rel: "notes/读书/《思考，快与慢》摘录.md",
    absPath: `${VAULT}\\《思考，快与慢》摘录.md`,
    markdown: REVIEW_MD,
    steps: [
      { daysAgo: 18, kind: "create" },
      { daysAgo: 16.8, kind: "review", rating: 3 },
      { daysAgo: 14.2, kind: "review", rating: 3 },
      { daysAgo: 12.9, kind: "edit", changedChars: 520 },
      { daysAgo: 3.4, kind: "review", rating: 3 },
    ],
  },
];

const queueCurves = QUEUE.map((note) => buildCurve(note.rel, note.steps));

function dueItemOf(curve: MemoryCurve): DueItem {
  const overdueDays = Math.round((startOfDay(NOW) - startOfDay(curve.dueMs)) / DAY_MS);
  return {
    rel: curve.rel,
    stability: curve.stability,
    difficulty: curve.difficulty,
    retention: curve.retentionNow,
    dueMs: curve.dueMs,
    lastContactMs: curve.lastContactMs,
    overdueDays: Math.max(0, overdueDays),
    isNew: false,
  };
}

const dueItems = queueCurves.map(dueItemOf);
const due: DueList = { items: dueItems, total: dueItems.length, limit: 30, deferred: 0, reviewedToday: 3 };

const atRisk: AtRiskItem[] = [...queueCurves]
  .sort((a, b) => a.retentionNow - b.retentionNow)
  .map((curve) => ({
    rel: curve.rel,
    retention: curve.retentionNow,
    dueMs: curve.dueMs,
    lastContactMs: curve.lastContactMs,
  }));

const overview: MemoryOverview = {
  tracked: 128,
  excluded: 6,
  dueToday: dueItems.length,
  reviewedToday: 3,
  streakDays: 12,
  avgRetention: 0.87,
  atRisk,
  reviewsTotal: 412,
  editsTotal: 96,
  strength: { green: 84, yellow: 33, red: 11 },
  dbBytes: 2_345_678,
  lastBackupMs: NOW - 2 * DAY_MS - 3 * HOUR,
  backfilling: false,
  corruptRecovered: false,
};

const DAY_START = startOfDay(NOW);
const forecast: Forecast = {
  days: Array.from({ length: 90 }, (_, i): ForecastDay => {
    const dayStartMs = DAY_START + i * DAY_MS;
    const count =
      i === 0
        ? dueItems.length
        : Math.max(
            0,
            Math.round(3 + 2.4 * Math.sin(i * 0.9 + 0.4) + 1.6 * Math.sin(i * 0.37 + 1.2) + i * 0.04),
          );
    return { day: Math.floor(dayStartMs / DAY_MS), dayStartMs, count, postponedIn: 0, postponedOut: 0 };
  }),
  overdue: 3,
  overflow: 0,
  limit: 30,
  target: 0.9,
};

// 总览里展示的那篇：事件跨 30 天，现在在两个复习点之间。
const mainCurve = buildCurve("notes/机器学习/Transformer 架构总览.md", [
  { daysAgo: 30, kind: "create" },
  { daysAgo: 28.6, kind: "review", rating: 3 },
  { daysAgo: 26.2, kind: "review", rating: 3 },
  { daysAgo: 25, kind: "edit", changedChars: 412 },
  { daysAgo: 20.6, kind: "review", rating: 2 },
  { daysAgo: 14.2, kind: "review", rating: 3 },
  { daysAgo: 4, kind: "review", rating: 3 },
]);

const newCurve: MemoryCurve = {
  rel: "notes/临时/未命名.md",
  stability: 0,
  difficulty: 0,
  lastContactMs: 0,
  dueMs: 0,
  createdMs: NOW,
  target: 0.9,
  retentionNow: 0,
  intervalDays: 0,
  previewIntervals: [0, 0, 0, 0],
  events: [],
  points: [],
};

/* ── 调试接口（截图脚本用） ───────────────────────────── */

interface PreviewDebug {
  getMarkdown: () => string | null;
  dom: () => {
    editable: string | null;
    blocks: string[];
    masked: number;
    revealed: number;
    hint: boolean;
  };
}

(window as unknown as { __memPreview: PreviewDebug }).__memPreview = {
  getMarkdown: () => {
    const root = document.querySelector<HTMLElement>(".kn-mem-doc-body");
    const crepe = root ? readonlyDocDebug.get(root) : undefined;
    return crepe ? crepe.getMarkdown() : null;
  },
  dom: () => ({
    editable:
      document.querySelector(".kn-mem-doc .ProseMirror")?.getAttribute("contenteditable") ?? null,
    blocks: Array.from(document.querySelectorAll(".kn-mem-doc .ProseMirror > *")).map(
      (el) => `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).replace(/\s+/g, ".")}` : ""}`,
    ),
    masked: document.querySelectorAll(".kn-mem-doc .kn-mem-mask:not(.kn-mem-revealed)").length,
    revealed: document.querySelectorAll(".kn-mem-doc .kn-mem-revealed").length,
    hint: document.querySelector(".kn-mem-doc-hint") !== null,
  }),
};

/* ── 各视图 ───────────────────────────────────────────── */

function OverviewDemo({ withBackup }: { withBackup: boolean }) {
  const [forecastDays, setForecastDays] = useState(30);
  const [settings, setSettings] = useState<MemorySettings>({
    ...DEFAULT_SETTINGS,
    excludedFolders: ["templates", "archive"],
  });
  const [backup, setBackup] = useState<BackupInfo | null>(
    withBackup
      ? { path: "D:\\kn\\samples\\.kn\\memory-20261211-103000.db", bytes: 2_346_112, atMs: NOW }
      : null,
  );

  return (
    <div className="kn-main" style={{ height: "100vh" }}>
      <OverviewPanel
        overview={overview}
        due={due}
        forecast={forecast}
        forecastDays={forecastDays}
        curve={mainCurve}
        curveTitle={titleFromRel(mainCurve.rel)}
        settings={settings}
        backup={backup}
        nowMs={NOW}
        busy={false}
        onStartReview={() => {
          window.location.search = "?view=review";
        }}
        onOpenNote={(rel) => console.log("[preview] open", rel)}
        onChangeForecastDays={setForecastDays}
        onSaveSettings={setSettings}
        onBackup={() =>
          setBackup({
            path: "D:\\kn\\samples\\.kn\\memory-20261211-103000.db",
            bytes: 2_346_112,
            atMs: NOW,
          })
        }
        autoBackup={true}
        onToggleAutoBackup={() => undefined}
        reminderEnabled={false}
        reminderTime="09:00"
        onSetReminder={() => undefined}
        onClose={() => console.log("[preview] close")}
      />
    </div>
  );
}

function ReviewDemo({ startDone }: { startDone: boolean }) {
  const [index, setIndex] = useState(startDone ? QUEUE.length : 0);
  const [rated, setRated] = useState<{ outcome: ReviewOutcome; curve: MemoryCurve } | null>(null);
  const current = QUEUE[index];
  const curve = useMemo(
    () => (current ? buildCurve(current.rel, current.steps) : null),
    [current],
  );

  const card: ReviewCard | null =
    current && curve
      ? {
          rel: current.rel,
          absPath: current.absPath,
          title: titleFromRel(current.rel),
          markdown: current.markdown,
          curve,
          loading: false,
          error: null,
        }
      : null;

  const rate = (rating: 1 | 2 | 3 | 4): void => {
    if (!current || !curve) return;
    const next = buildCurve(current.rel, [...current.steps, { daysAgo: 0, kind: "review", rating }]);
    const note: MemoryNote = {
      rel: current.rel,
      stability: next.stability,
      difficulty: next.difficulty,
      lastContactMs: NOW,
      dueMs: next.dueMs,
      createdMs: next.createdMs,
      contentLen: current.markdown.length,
      excluded: false,
      missing: false,
      reviews: next.events.filter((event) => event.kind === "review").length,
      edits: next.events.filter((event) => event.kind === "edit").length,
      retention: 1,
      strength: strengthOf(1),
    };
    setRated({
      outcome: {
        note,
        intervalDays: next.intervalDays,
        stabilityBefore: curve.stability,
        stabilityAfter: next.stability,
        difficultyBefore: curve.difficulty,
        difficultyAfter: next.difficulty,
      },
      curve: next,
    });
  };

  return (
    <div className="kn-main" style={{ height: "100vh" }}>
      <ReviewView
        items={dueItems}
        index={index}
        card={card}
        outcome={rated?.outcome ?? null}
        outcomeCurve={rated?.curve ?? null}
        done={index >= QUEUE.length}
        summary={{ reviewed: index, streak: 12, remaining: Math.max(0, QUEUE.length - index) }}
        nowMs={NOW}
        busy={false}
        onRate={rate}
        onSkip={() => {
          setRated(null);
          setIndex((value) => value + 1);
        }}
        onNext={() => {
          setRated(null);
          setIndex((value) => value + 1);
        }}
        onOpenNote={(rel) => console.log("[preview] open", rel)}
        onExit={() => {
          window.location.search = "?view=overview";
        }}
      />
    </div>
  );
}

function Section({
  title,
  icon,
  count,
  children,
}: {
  title: string;
  icon: IconName;
  count: string;
  children: ReactNode;
}) {
  return (
    <section className="kn-panel-section">
      <button type="button" className="kn-panel-head" aria-expanded>
        <Icon name="chevron-down" size={12} />
        <Icon name={icon} size={14} />
        <span className="kn-panel-title">{title}</span>
        <span className="kn-panel-count">{count}</span>
      </button>
      <div className="kn-panel-body">{children}</div>
    </section>
  );
}

function PanelDemo() {
  const noop = (): void => console.log("[preview] click");
  return (
    <aside className="kn-right" style={{ height: "100vh" }}>
      <Section title="记忆" icon="brain" count="87%">
        <MemoryPanel
          curve={queueCurves[0]}
          loading={false}
          nowMs={NOW}
          onReviewNow={noop}
          onOpenOverview={noop}
        />
      </Section>
      <Section title="记忆 · 新笔记" icon="brain" count="—">
        <MemoryPanel curve={newCurve} loading={false} nowMs={NOW} onReviewNow={noop} onOpenOverview={noop} />
      </Section>
      <Section title="记忆 · 没有打开笔记" icon="brain" count="">
        <MemoryPanel curve={null} loading={false} nowMs={NOW} onReviewNow={noop} onOpenOverview={noop} />
      </Section>
      <Section title="记忆 · 加载中" icon="brain" count="">
        <MemoryPanel curve={null} loading nowMs={NOW} onReviewNow={noop} onOpenOverview={noop} />
      </Section>
    </aside>
  );
}

const root = createRoot(document.getElementById("root") as HTMLElement);
root.render(
  <StrictMode>
    {view === "overview" ? (
      <OverviewDemo withBackup={params.get("backup") === "1"} />
    ) : view === "review" ? (
      <ReviewDemo startDone={false} />
    ) : view === "review-done" ? (
      <ReviewDemo startDone />
    ) : (
      <PanelDemo />
    )}
  </StrictMode>,
);

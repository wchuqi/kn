import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  DAY_MS,
  RATING_LABELS,
  formatAgo,
  formatDateTime,
  formatDue,
  formatShortDate,
  retentionPercent,
  type CurveEvent,
  type CurvePoint,
  type MemoryCurve,
} from "../../lib/memory";

export interface MemoryChartProps {
  curve: MemoryCurve;
  nowMs: number;
  height?: number;
  compact?: boolean;
  targetRetention?: number;
}

export type RetentionTone = "good" | "warn" | "bad";

/** 保持率着色：达到目标用绿，差 15 个点以内用琥珀，其余用红。 */
export function retentionTone(r: number, target = 0.9): RetentionTone {
  if (r >= target) return "good";
  if (r >= target - 0.15) return "warn";
  return "bad";
}

const EMPTY_TEXT = "还没有复习记录";
const MAX_SAMPLES = 200;
const MAX_DOTS = 48;

interface Sample {
  t: number;
  r: number;
  phase: "history" | "forecast";
}

interface EventInfo {
  event: CurveEvent;
  before: number | null;
  after: number;
}

interface ChartModel {
  samples: Sample[];
  events: EventInfo[];
  t0: number;
  t1: number;
  split: number;
}

const KIND_LABEL: Record<CurveEvent["kind"], string> = {
  create: "创建笔记",
  edit: "编辑",
  review: "复习",
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

/** 按时间排序、去掉同一时刻的重复点，并截到下一个复习点为止。 */
function normalizePoints(points: CurvePoint[]): CurvePoint[] {
  const sorted = [...points].sort((a, b) => a.tMs - b.tMs);
  const dueIndex = sorted.findIndex((p) => p.mark === "due");
  const end = dueIndex >= 0 ? dueIndex : sorted.length - 1;
  const out: CurvePoint[] = [];
  for (let i = 0; i <= end; i++) {
    const point = sorted[i];
    const last = out[out.length - 1];
    if (last && point.tMs - last.tMs < 1) {
      // 同一时刻：保留信息更多的那一个（事件点优先于普通采样）。
      if (point.mark !== "sample" || last.mark === "sample") out[out.length - 1] = point;
      continue;
    }
    out.push(point);
  }
  return out;
}

/** 抽稀：标记点（事件、现在、到期）全留，普通采样等距取。 */
function thin(points: CurvePoint[]): Sample[] {
  if (points.length <= MAX_SAMPLES) {
    return points.map((p) => ({ t: p.tMs, r: clamp01(p.r), phase: p.phase }));
  }
  const keep = new Set<number>();
  const plain: number[] = [];
  points.forEach((p, i) => {
    if (p.mark === "sample") plain.push(i);
    else keep.add(i);
  });
  const budget = Math.max(2, MAX_SAMPLES - keep.size);
  for (let k = 0; k < budget && plain.length > 0; k++) {
    keep.add(plain[Math.min(plain.length - 1, Math.floor((k * plain.length) / budget))]);
  }
  return points
    .filter((_, i) => keep.has(i))
    .map((p) => ({ t: p.tMs, r: clamp01(p.r), phase: p.phase }));
}

function buildModel(curve: MemoryCurve): ChartModel {
  const points = normalizePoints(curve.points);
  const t0 = points.length > 0 ? points[0].tMs : 0;
  const t1 = points.length > 0 ? points[points.length - 1].tMs : 0;

  let split = points.findIndex((p) => p.phase === "forecast");
  if (split < 0) split = points.length;

  const events: EventInfo[] = [];
  for (const event of curve.events) {
    if (points.length === 0 || event.atMs < t0 || event.atMs > t1) continue;
    let before: number | null = null;
    let after = 1;
    let foundAfter = false;
    for (const p of points) {
      if (p.tMs < event.atMs) before = clamp01(p.r);
      else {
        after = clamp01(p.r);
        foundAfter = true;
        break;
      }
    }
    if (!foundAfter) after = 1;
    events.push({ event, before, after });
  }

  return { samples: thin(points), events, t0, t1, split };
}

function f(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

/** 单调三次插值（Fritsch–Carlson）：曲线平滑，不会冲出数据点围成的范围。 */
function monotonePath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M${f(pts[0].x)} ${f(pts[0].y)}`;

  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    d.push(dx > 0 ? (pts[i + 1].y - pts[i].y) / dx : 0);
  }
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }

  let path = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (pts[i + 1].x - pts[i].x) / 3;
    path +=
      `C${f(pts[i].x + h)} ${f(pts[i].y + m[i] * h)} ` +
      `${f(pts[i + 1].x - h)} ${f(pts[i + 1].y - m[i + 1] * h)} ` +
      `${f(pts[i + 1].x)} ${f(pts[i + 1].y)}`;
  }
  return path;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function MemoryChart({
  curve,
  nowMs,
  height = 200,
  compact = false,
  targetRetention,
}: MemoryChartProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = (): void => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setWidth(w);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const target = clamp01(targetRetention ?? curve.target ?? 0.9);
  const model = useMemo(() => buildModel(curve), [curve]);
  const empty = model.samples.length === 0;

  if (empty) {
    return (
      <div className="kn-mem-chart is-empty" style={{ minHeight: compact ? height : Math.max(height, 120) }}>
        <span>{EMPTY_TEXT}</span>
      </div>
    );
  }

  const pad = compact
    ? { l: 32, r: 10, t: 10, b: 18 }
    : { l: 40, r: 16, t: 24, b: 26 };
  const plotW = Math.max(10, width - pad.l - pad.r);
  const plotH = Math.max(10, height - pad.t - pad.b);
  const span = model.t1 - model.t0;
  const xOf = (t: number): number =>
    span > 0 ? pad.l + ((t - model.t0) / span) * plotW : pad.l + plotW / 2;
  const yOf = (r: number): number => pad.t + (1 - clamp01(r)) * plotH;

  const all = model.samples.map((s) => ({ x: xOf(s.t), y: yOf(s.r) }));
  const split = Math.min(Math.max(model.split, 0), all.length);
  const history = all.slice(0, Math.max(split, 1));
  const forecast = split > 0 && split < all.length ? all.slice(split - 1) : [];
  const historyPath = monotonePath(history);
  const forecastPath = forecast.length > 1 ? monotonePath(forecast) : "";
  const baseY = pad.t + plotH;
  const areaPath =
    history.length > 1
      ? `${historyPath}L${f(history[history.length - 1].x)} ${f(baseY)}L${f(history[0].x)} ${f(baseY)}Z`
      : "";

  const nowX = xOf(nowMs);
  const nowVisible = nowMs >= model.t0 && nowMs <= model.t1;

  // X 轴刻度：间距不够就拉大步长，保证标签不重叠。
  const ticks: { x: number; label: string }[] = [];
  const minGap = compact ? 84 : 86;
  const maxTicks = Math.max(1, Math.floor(plotW / minGap));
  if (span < 2 * DAY_MS) {
    const hours = span / 3_600_000;
    const stepH = [0.5, 1, 2, 3, 6, 12].find((s) => hours / s <= maxTicks) ?? 12;
    for (let t = model.t0; t <= model.t1; t += stepH * 3_600_000) {
      const d = new Date(t);
      ticks.push({ x: xOf(t), label: `${formatShortDate(t)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` });
    }
  } else {
    const days = span / DAY_MS;
    const stepD = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365].find((s) => days / s <= maxTicks) ?? 365;
    for (let t = model.t0; t <= model.t1; t += stepD * DAY_MS) {
      ticks.push({ x: xOf(t), label: formatShortDate(t) });
    }
  }

  const yTicks = compact ? [0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
  const showDots = model.events.length <= MAX_DOTS;
  const hovered = hover !== null ? model.events[hover] : null;
  const hoverX = hovered ? xOf(hovered.event.atMs) : 0;

  const hasReview = model.events.some((e) => e.event.kind === "review");
  const hasEdit = model.events.some((e) => e.event.kind === "edit");
  const hasCreate = model.events.some((e) => e.event.kind === "create");
  const tone = retentionTone(curve.retentionNow, target);
  const targetLabel = `目标 ${Math.round(target * 100)}%`;
  const lastContact = curve.lastContactMs > 0 ? formatAgo(curve.lastContactMs, nowMs) : "—";

  return (
    <div className={`kn-mem-chart${compact ? " is-compact" : ""}`}>
      <div className="kn-mem-chart-plot" ref={wrapRef}>
        <svg
          className="kn-mem-chart-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="记忆保持率曲线"
        >
          <defs>
            <linearGradient id={`kn-mem-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--kn-accent)", stopOpacity: 0.24 }} />
              <stop offset="100%" style={{ stopColor: "var(--kn-accent)", stopOpacity: 0.02 }} />
            </linearGradient>
            <clipPath id={`kn-mem-clip-${uid}`}>
              <rect x={pad.l} y={pad.t - 6} width={plotW} height={plotH + 6} />
            </clipPath>
          </defs>

          {yTicks.map((v) => (
            <g key={v}>
              <line className="kn-mem-chart-grid" x1={pad.l} x2={pad.l + plotW} y1={yOf(v)} y2={yOf(v)} />
              <text className="kn-mem-chart-ylabel" x={pad.l - 6} y={yOf(v) + 3.5} textAnchor="end">
                {Math.round(v * 100)}%
              </text>
            </g>
          ))}

          {target > 0 ? (
            <g className="kn-mem-chart-target">
              <line x1={pad.l} x2={pad.l + plotW} y1={yOf(target)} y2={yOf(target)} />
              {compact ? null : (
                <text x={pad.l + plotW} y={yOf(target) + 13} textAnchor="end">
                  {targetLabel}
                </text>
              )}
            </g>
          ) : null}

          <g clipPath={`url(#kn-mem-clip-${uid})`}>
            {areaPath ? <path className="kn-mem-chart-area" d={areaPath} fill={`url(#kn-mem-grad-${uid})`} /> : null}

            {model.events.map((info, i) => (
              <line
                key={`l${info.event.atMs}-${i}`}
                className={`kn-mem-chart-event is-${info.event.kind}${hover === i ? " is-hover" : ""}`}
                x1={xOf(info.event.atMs)}
                x2={xOf(info.event.atMs)}
                y1={baseY}
                y2={yOf(info.after)}
              />
            ))}

            {nowVisible ? (
              <line className="kn-mem-chart-now" x1={nowX} x2={nowX} y1={pad.t - 4} y2={baseY} />
            ) : null}

            {historyPath ? (
              <path
                key={curve.rel}
                className="kn-mem-chart-line"
                d={historyPath}
                pathLength={1}
                fill="none"
              />
            ) : null}
            {forecastPath ? (
              <path className="kn-mem-chart-forecast" d={forecastPath} fill="none" />
            ) : null}
          </g>

          {showDots
            ? model.events.map((info, i) => (
                <circle
                  key={`d${info.event.atMs}-${i}`}
                  className={`kn-mem-chart-dot is-${info.event.kind}`}
                  cx={xOf(info.event.atMs)}
                  cy={yOf(info.after)}
                  r={compact ? 2 : hover === i ? 4.5 : 3.2}
                />
              ))
            : null}

          {nowVisible && !compact ? (
            <text
              className="kn-mem-chart-nowlabel"
              x={nowX}
              y={pad.t - 9}
              textAnchor={nowX > width - 24 ? "end" : nowX < pad.l + 14 ? "start" : "middle"}
            >
              现在
            </text>
          ) : null}

          {ticks.map((tick) => (
            <text
              key={`t${tick.x}`}
              className="kn-mem-chart-xlabel"
              x={tick.x}
              y={height - 7}
              textAnchor={tick.x > width - 18 ? "end" : tick.x < 16 ? "start" : "middle"}
            >
              {tick.label}
            </text>
          ))}

          {!compact && showDots
            ? model.events.map((info, i) => (
                <rect
                  key={`h${info.event.atMs}-${i}`}
                  className="kn-mem-chart-hit"
                  x={xOf(info.event.atMs) - 8}
                  y={pad.t - 6}
                  width={16}
                  height={plotH + 6}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover((cur) => (cur === i ? null : cur))}
                />
              ))
            : null}
        </svg>

        {hovered && !compact ? (
          <div
            className="kn-mem-chart-tip"
            style={
              hoverX > width * 0.6
                ? { right: width - hoverX + 10, top: pad.t + 2 }
                : { left: hoverX + 10, top: pad.t + 2 }
            }
          >
            <div className="kn-mem-chart-tip-date">
              {formatDateTime(hovered.event.atMs)} · {formatAgo(hovered.event.atMs, nowMs)}
            </div>
            <div className="kn-mem-chart-tip-kind">
              <span className={`kn-mem-dot is-${hovered.event.kind}`} />
              {KIND_LABEL[hovered.event.kind]}
              {hovered.event.kind === "review" &&
              hovered.event.rating !== null &&
              hovered.event.rating >= 1 &&
              hovered.event.rating <= 4
                ? ` · ${RATING_LABELS[hovered.event.rating - 1]}`
                : ""}
              {hovered.event.kind === "edit" && hovered.event.changedChars !== null
                ? ` · 改动 ${hovered.event.changedChars} 字`
                : ""}
            </div>
            <div className="kn-mem-chart-tip-row">
              <span>保持率</span>
              <b>
                {hovered.before === null ? "—" : retentionPercent(hovered.before)}
                {" → "}
                <span className={`is-${retentionTone(hovered.after, target)}`}>
                  {retentionPercent(hovered.after)}
                </span>
              </b>
            </div>
            {hovered.event.kind !== "create" ? (
              <div className="kn-mem-chart-tip-row">
                <span>稳定性</span>
                <b>
                  {hovered.event.stabilityBefore.toFixed(1)} → {hovered.event.stabilityAfter.toFixed(1)} 天
                </b>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {compact ? null : (
        <>
          <div className="kn-mem-chart-legend">
            {hasReview ? (
              <span className="kn-mem-legend-item">
                <i className="kn-mem-dot is-review" />
                复习
              </span>
            ) : null}
            {hasEdit ? (
              <span className="kn-mem-legend-item">
                <i className="kn-mem-dot is-edit" />
                编辑
              </span>
            ) : null}
            {hasCreate ? (
              <span className="kn-mem-legend-item">
                <i className="kn-mem-dot is-create" />
                创建
              </span>
            ) : null}
            {target > 0 ? (
              <span className="kn-mem-legend-item">
                <i className="kn-mem-legend-dash" />
                {targetLabel}
              </span>
            ) : null}
          </div>
          <div className="kn-mem-chart-stats">
            <div className="kn-mem-stat">
              <span className="kn-mem-stat-label">当前保持率</span>
              <span className={`kn-mem-stat-value is-${tone}`}>{retentionPercent(curve.retentionNow)}</span>
            </div>
            <div className="kn-mem-stat">
              <span className="kn-mem-stat-label">距上次复习</span>
              <span className="kn-mem-stat-value">{lastContact}</span>
            </div>
            <div className="kn-mem-stat">
              <span className="kn-mem-stat-label">下次复习</span>
              <span className="kn-mem-stat-value">{formatDue(curve.dueMs, nowMs)}</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import { DAY_MS, formatDate, formatShortDate, type Forecast, type ForecastDay } from "../../lib/memory";

export interface ForecastChartProps {
  forecast: Forecast;
  days: number;
  height?: number;
}

const EMPTY_TEXT = "还没有安排复习";

function niceMax(max: number): number {
  if (max <= 1) return 1;
  const steps = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200];
  for (const step of steps) if (max <= step) return step;
  return Math.ceil(max / 100) * 100;
}

/** 一天在图里的位置；今天、明天、后天用文字，其余用日期。 */
function dayLabel(dayStartMs: number, todayStartMs: number): string {
  const diff = Math.round((dayStartMs - todayStartMs) / DAY_MS);
  if (diff === 0) return `今天 · ${formatDate(dayStartMs)}`;
  if (diff === 1) return `明天 · ${formatDate(dayStartMs)}`;
  if (diff === 2) return `后天 · ${formatDate(dayStartMs)}`;
  return `${formatDate(dayStartMs)} · ${diff} 天后`;
}

export function ForecastChart({ forecast, days, height = 180 }: ForecastChartProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(420);
  const [hover, setHover] = useState<number | null>(null);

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

  const bars = useMemo<ForecastDay[]>(
    () => [...forecast.days].sort((a, b) => a.dayStartMs - b.dayStartMs).slice(0, Math.max(0, days)),
    [forecast.days, days],
  );

  const total = bars.reduce((sum, d) => sum + d.count, 0);
  const busiest = bars.reduce<ForecastDay | null>(
    (best, d) => (best === null || d.count > best.count ? d : best),
    null,
  );
  const summary =
    total === 0 || busiest === null
      ? EMPTY_TEXT
      : `未来 ${days} 天共 ${total} 次复习，最忙的一天 ${busiest.count} 次（${formatShortDate(busiest.dayStartMs)}）`;

  if (bars.length === 0) {
    return (
      <div className="kn-mem-fc">
        <div className="kn-mem-fc-summary">{EMPTY_TEXT}</div>
        <div className="kn-mem-fc-empty" style={{ height }}>
          <span>{EMPTY_TEXT}</span>
        </div>
      </div>
    );
  }

  const pad = { l: 28, r: 10, t: 10, b: 24 };
  const plotW = Math.max(10, width - pad.l - pad.r);
  const plotH = Math.max(10, height - pad.t - pad.b);
  const baseY = pad.t + plotH;
  const yMax = niceMax(Math.max(1, ...bars.map((d) => d.count)));
  const yOf = (v: number): number => baseY - (Math.min(v, yMax) / yMax) * plotH;

  const slot = plotW / bars.length;
  const gap = slot >= 8 ? 3 : slot >= 4 ? 1.4 : 0.8;
  const barW = Math.max(1, Math.min(22, slot - gap));
  const radius = barW >= 6 ? 2.5 : barW >= 3 ? 1 : 0;
  const xOf = (i: number): number => pad.l + i * slot + (slot - barW) / 2;

  // 第一根柱子就是今天（后端从今天零点开始给数据）。
  const todayStart = bars[0].dayStartMs;
  const backlog = Math.max(0, Math.min(forecast.overdue, bars[0].count));

  // X 轴：30 天按周（周一）打标签，90 天按月初；间距太近的标签丢掉。
  const ticks: { x: number; label: string }[] = [];
  let lastX = -Infinity;
  bars.forEach((day, i) => {
    const date = new Date(day.dayStartMs);
    const isTick = days > 31 ? date.getDate() === 1 : date.getDay() === 1;
    if (!isTick) return;
    const x = pad.l + i * slot + slot / 2;
    if (x - lastX < 46) return;
    lastX = x;
    ticks.push({ x, label: formatShortDate(day.dayStartMs) });
  });
  if (ticks.length === 0) ticks.push({ x: pad.l + slot / 2, label: formatShortDate(todayStart) });

  const yTicks = yMax >= 4 && yMax % 2 === 0 ? [0, yMax / 2, yMax] : [0, yMax];
  const hovered = hover !== null ? bars[hover] : null;
  const hoverX = hover !== null ? pad.l + hover * slot + slot / 2 : 0;
  const hoverTop = hover !== null ? yOf(bars[hover].count) : 0;
  const tipBottom = Math.min(baseY - hoverTop + 8, height - 6);

  return (
    <div className="kn-mem-fc">
      <div className="kn-mem-fc-summary">{summary}</div>
      <div className="kn-mem-fc-plot" ref={wrapRef}>
        <svg
          className="kn-mem-fc-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="未来复习安排"
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line className="kn-mem-fc-grid" x1={pad.l} x2={pad.l + plotW} y1={yOf(v)} y2={yOf(v)} />
              <text className="kn-mem-fc-ylabel" x={pad.l - 6} y={yOf(v) + 3.5} textAnchor="end">
                {v}
              </text>
            </g>
          ))}

          {bars.map((day, i) => {
            const x = xOf(i);
            const top = yOf(day.count);
            const h = Math.max(day.count > 0 ? 1.5 : 0, baseY - top);
            const isToday = i === 0;
            const backlogH = isToday && backlog > 0 ? Math.min(h, (backlog / Math.max(day.count, 1)) * h) : 0;
            const path =
              radius > 0 && h > radius
                ? `M${x} ${baseY}V${top + radius}Q${x} ${top} ${x + radius} ${top}H${x + barW - radius}Q${x + barW} ${top} ${x + barW} ${top + radius}V${baseY}Z`
                : `M${x} ${baseY}V${top}H${x + barW}V${baseY}Z`;
            return (
              <g key={day.dayStartMs}>
                {h > 0 ? (
                  <path
                    className={`kn-mem-fc-bar${isToday ? " is-today" : ""}${hover === i ? " is-hover" : ""}`}
                    d={path}
                  />
                ) : null}
                {backlogH > 0 ? (
                  <rect className="kn-mem-fc-backlog" x={x} y={baseY - backlogH} width={barW} height={backlogH} />
                ) : null}
              </g>
            );
          })}

          {ticks.map((tick) => (
            <text
              key={`t${tick.x}`}
              className="kn-mem-fc-xlabel"
              x={tick.x}
              y={height - 7}
              textAnchor={tick.x > width - 18 ? "end" : tick.x < 16 ? "start" : "middle"}
            >
              {tick.label}
            </text>
          ))}

          {bars.map((day, i) => (
            <rect
              key={`h${day.dayStartMs}`}
              className="kn-mem-fc-hit"
              x={pad.l + i * slot}
              y={pad.t}
              width={slot}
              height={plotH}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover((cur) => (cur === i ? null : cur))}
            />
          ))}
        </svg>

        {hovered && hover !== null ? (
          <div
            className="kn-mem-fc-tip"
            style={{
              left: Math.min(Math.max(hoverX, 78), Math.max(78, width - 78)),
              bottom: tipBottom,
            }}
          >
            <div className="kn-mem-fc-tip-date">{dayLabel(hovered.dayStartMs, todayStart)}</div>
            <div className="kn-mem-fc-tip-row">
              <span>复习</span>
              <b>{hovered.count} 次</b>
            </div>
            {hover === 0 && backlog > 0 ? (
              <div className="kn-mem-fc-tip-row">
                <span>其中逾期</span>
                <b className="is-warn">{backlog} 篇</b>
              </div>
            ) : null}
            {hovered.postponedIn > 0 || hovered.postponedOut > 0 ? (
              <div className="kn-mem-fc-tip-row">
                <span>负载均衡</span>
                <b>
                  {hovered.postponedIn > 0 ? `调入 ${hovered.postponedIn}` : ""}
                  {hovered.postponedIn > 0 && hovered.postponedOut > 0 ? " · " : ""}
                  {hovered.postponedOut > 0 ? `调出 ${hovered.postponedOut}` : ""}
                </b>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

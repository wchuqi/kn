import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  RATING_HINTS,
  RATING_LABELS,
  formatDate,
  formatDue,
  formatInterval,
  titleFromRel,
  type DueItem,
  type MemoryCurve,
  type ReviewOutcome,
} from "../../lib/memory";
import { Icon } from "../icons";
import { MemoryChart, retentionTone } from "./MemoryChart";
import { ReadonlyDoc } from "./ReadonlyDoc";

export interface ReviewCard {
  rel: string;
  absPath: string;
  title: string;
  markdown: string;
  curve: MemoryCurve | null;
  loading: boolean;
  error: string | null;
}

export interface ReviewViewProps {
  items: DueItem[];
  index: number;
  card: ReviewCard | null;
  outcome: ReviewOutcome | null;
  outcomeCurve: MemoryCurve | null;
  done: boolean;
  summary: { reviewed: number; streak: number; remaining: number };
  nowMs: number;
  busy: boolean;
  onRate: (rating: 1 | 2 | 3 | 4) => void;
  onSkip: () => void;
  onNext: () => void;
  onOpenNote: (rel: string) => void;
  onExit: () => void;
}

type Rating = 1 | 2 | 3 | 4;
const RATINGS: readonly Rating[] = [1, 2, 3, 4];

type DueStatus = "overdue" | "today" | "later";

function dueStatus(dueMs: number, nowMs: number): DueStatus {
  const due = new Date(dueMs);
  due.setHours(0, 0, 0, 0);
  const now = new Date(nowMs);
  now.setHours(0, 0, 0, 0);
  if (due.getTime() < now.getTime()) return "overdue";
  if (due.getTime() === now.getTime()) return "today";
  return "later";
}

export function ReviewView({
  items,
  index,
  card,
  outcome,
  outcomeCurve,
  done,
  summary,
  nowMs,
  busy,
  onRate,
  onSkip,
  onNext,
  onOpenNote,
  onExit,
}: ReviewViewProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  const [rated, setRated] = useState<Rating | null>(null);
  const cardRel = card?.rel ?? null;

  // 换卡片：重新盖住文档，文档区滚回顶部。
  useEffect(() => {
    setRevealed(false);
    setRated(null);
    if (docRef.current) docRef.current.scrollTop = 0;
  }, [cardRel]);

  // 挂载时把焦点从编辑器里移走，键盘操作才落到复习界面上。
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("#kn-editor")) active.blur();
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const rate = useCallback(
    (rating: Rating) => {
      if (busy) return;
      setRated(rating);
      onRate(rating);
    },
    [busy, onRate],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const key = event.key;
      const isSpace = key === " " || event.code === "Space";
      const isConfirm = isSpace || key === "Enter";
      const target = event.target;
      const onControl =
        target instanceof HTMLElement &&
        target.closest("button, input, textarea, select, a[href], [contenteditable='true']") !== null;

      if (key === "Escape") {
        event.preventDefault();
        onExit();
        return;
      }
      // 焦点在按钮上时，空格和回车留给按钮自己。
      if (isConfirm && onControl) return;
      if (isSpace) event.preventDefault();

      if (done) return;
      if (outcome) {
        if (isConfirm) onNext();
        return;
      }
      if (!card) return;
      if (!revealed) {
        if (isConfirm) setRevealed(true);
        return;
      }
      if (key >= "1" && key <= "4") rate(Number(key) as Rating);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done, outcome, card, revealed, rate, onNext, onExit]);

  const progress = items.length === 0 ? 0 : Math.min(100, Math.max(0, (index / items.length) * 100));
  const showResult = outcome !== null;

  return (
    <div className="kn-mem-rv" ref={rootRef} tabIndex={-1}>
      <aside className="kn-mem-rv-queue">
        <div className="kn-mem-rv-queue-head">
          <span className="kn-mem-rv-queue-title">
            <Icon name="brain" size={15} />
            今日复习
          </span>
          <span className="kn-mem-rv-progress">
            {Math.min(index, items.length)} / {items.length}
          </span>
        </div>
        <div className="kn-mem-rv-progressbar" aria-hidden="true">
          <i style={{ width: `${progress}%` }} />
        </div>

        {items.length === 0 ? (
          <div className="kn-mem-rv-queue-empty">
            <span className="kn-mem-rv-queue-check">
              <Icon name="check" size={16} />
            </span>
            <span>今天的复习完成了</span>
          </div>
        ) : (
          <ol className="kn-mem-rv-list">
            {items.map((item, i) => {
              const reviewed = i < index;
              const current = i === index && !done;
              const tone = retentionTone(item.retention);
              const status = dueStatus(item.dueMs, nowMs);
              return (
                <li
                  key={item.rel}
                  className={`${reviewed ? "is-done" : ""}${current ? " is-current" : ""}`}
                  aria-current={current ? "true" : undefined}
                >
                  <span className="kn-mem-rv-idx">
                    {reviewed ? <Icon name="check" size={12} /> : i + 1}
                  </span>
                  <span className="kn-mem-rv-item-title" title={item.rel}>
                    {titleFromRel(item.rel)}
                  </span>
                  <span className="kn-mem-rv-item-meta">
                    <span className="kn-mem-bar is-mini" aria-hidden="true">
                      <i className={`is-${tone}`} style={{ width: `${Math.round(item.retention * 100)}%` }} />
                    </span>
                    <span className={`kn-mem-rv-item-due is-${status}`}>{formatDue(item.dueMs, nowMs)}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </aside>

      <main className="kn-mem-rv-main">
        {done ? (
          <div className="kn-mem-rv-done">
            <div className="kn-mem-card kn-mem-rv-done-card">
              <span className="kn-mem-rv-done-icon">
                <Icon name="check" size={26} />
              </span>
              <h1>今天的复习完成了</h1>
              <div className="kn-mem-rv-done-stats">
                <div>
                  <b>{summary.reviewed}</b>
                  <span>本次复习（篇）</span>
                </div>
                <div>
                  <b>{summary.streak}</b>
                  <span>连续（天）</span>
                </div>
                <div>
                  <b>{summary.remaining}</b>
                  <span>今日剩余</span>
                </div>
              </div>
              <div className="kn-mem-rv-done-actions">
                <button type="button" className="kn-btn kn-mem-btn is-primary" onClick={onExit}>
                  <Icon name="brain" size={15} />
                  查看记忆总览
                </button>
                <button type="button" className="kn-btn kn-mem-btn" onClick={onExit}>
                  <Icon name="arrow-left" size={15} />
                  回到笔记
                </button>
              </div>
            </div>
          </div>
        ) : card ? (
          <>
            <header className="kn-mem-rv-head">
              <div className="kn-mem-rv-head-text">
                <h1>{card.title}</h1>
                <span className="kn-mem-rv-path" title={card.rel}>
                  {card.rel}
                </span>
              </div>
              <div className="kn-mem-rv-head-actions">
                <button
                  type="button"
                  className="kn-btn kn-mem-btn"
                  disabled={busy}
                  onClick={() => onOpenNote(card.rel)}
                >
                  <Icon name="enter" size={14} />
                  在编辑器中打开
                </button>
                <button type="button" className="kn-btn kn-mem-btn" disabled={busy} onClick={onSkip}>
                  <Icon name="skip" size={14} />
                  跳过
                </button>
              </div>
            </header>

            <div className="kn-mem-rv-doc" ref={docRef}>
              {card.loading ? (
                <div className="kn-mem-rv-skeleton" aria-hidden="true">
                  <span className="kn-mem-bone" style={{ width: "42%", height: 22 }} />
                  <span className="kn-mem-bone" style={{ width: "100%" }} />
                  <span className="kn-mem-bone" style={{ width: "94%" }} />
                  <span className="kn-mem-bone" style={{ width: "78%" }} />
                  <span className="kn-mem-bone" style={{ width: "100%" }} />
                  <span className="kn-mem-bone" style={{ width: "88%" }} />
                  <span className="kn-mem-bone" style={{ width: "60%" }} />
                </div>
              ) : card.error ? (
                <div className="kn-mem-rv-error">
                  <Icon name="x" size={16} />
                  <span>{card.error}</span>
                </div>
              ) : (
                <ReadonlyDoc
                  key={card.rel}
                  markdown={card.markdown}
                  docPath={card.absPath}
                  masked={!revealed}
                  revealAll={revealed || showResult}
                />
              )}
            </div>

            {showResult && outcome ? (
              <div className="kn-mem-rv-bar is-result">
                <div className="kn-mem-rv-result">
                  <div className="kn-mem-rv-result-info">
                    <div className="kn-mem-rv-result-title">
                      <span className="kn-mem-rv-result-check">
                        <Icon name="check" size={13} />
                      </span>
                      <span>
                        已记录
                        {rated ? (
                          <>
                            {" · "}
                            <b className={`is-r${rated}`}>{RATING_LABELS[rated - 1]}</b>
                          </>
                        ) : null}
                      </span>
                    </div>
                    <div className="kn-mem-rv-result-row">
                      <span>下次复习</span>
                      <b>
                        {outcome.intervalDays > 0 ? `${formatInterval(outcome.intervalDays)}后` : "马上"}（
                        {formatDate(outcome.note.dueMs)}）
                      </b>
                    </div>
                    <div className="kn-mem-rv-result-row">
                      <span>稳定性</span>
                      <b>
                        {outcome.stabilityBefore.toFixed(1)} 天 → {outcome.stabilityAfter.toFixed(1)} 天
                      </b>
                    </div>
                  </div>
                  <div className="kn-mem-rv-result-chart">
                    {outcomeCurve ? (
                      <MemoryChart curve={outcomeCurve} nowMs={nowMs} height={160} compact />
                    ) : (
                      <div className="kn-mem-empty is-small">
                        <span>评分后的曲线还在计算</span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="kn-btn kn-mem-btn is-primary kn-mem-rv-next"
                    disabled={busy}
                    onClick={onNext}
                  >
                    继续
                    <kbd>Enter</kbd>
                  </button>
                </div>
              </div>
            ) : (
              <div className="kn-mem-rv-bar">
                <div className="kn-mem-rv-bar-inner">
                  {!revealed ? (
                    <button
                      type="button"
                      className="kn-btn kn-mem-btn is-primary kn-mem-rv-reveal"
                      disabled={busy || card.loading}
                      onClick={() => setRevealed(true)}
                    >
                      <Icon name="eye" size={16} />
                      显示答案
                      <kbd>Space</kbd>
                    </button>
                  ) : (
                    <div className="kn-mem-rv-ratings" role="group" aria-label="这次记得怎么样">
                      {RATINGS.map((rating) => {
                        const interval = card.curve?.previewIntervals[rating - 1];
                        return (
                          <button
                            key={rating}
                            type="button"
                            className={`kn-mem-rate is-r${rating}`}
                            disabled={busy}
                            title={RATING_HINTS[rating - 1]}
                            onClick={() => rate(rating)}
                          >
                            <kbd>{rating}</kbd>
                            <span className="kn-mem-rate-text">
                              <b>{RATING_LABELS[rating - 1]}</b>
                              <span>{interval === undefined ? "—" : formatInterval(interval)}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="kn-mem-rv-idle">
            <span>正在载入复习内容…</span>
          </div>
        )}
      </main>
    </div>
  );
}

import { useEffect, useState } from "react";
import {
  backupMemory,
  setMemoryAutoBackup,
  setMemoryReminder,
  closeMemoryView,
  nextReview,
  openMemoryNote,
  rateReview,
  saveMemorySettings,
  setForecastDays,
  skipReview,
  startReview,
} from "../../app/controller";
import { useStore } from "../../lib/store";
import { OverviewPanel } from "./OverviewPanel";
import { ReviewView } from "./ReviewView";

/** 每分钟重画一次，让「还有 3 天到期」这类相对时间保持新鲜。 */
function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** 记忆总览：接上仓库和控制器。 */
export function MemoryOverviewView() {
  const overview = useStore((s) => s.memoryOverview);
  const due = useStore((s) => s.memoryDue);
  const forecast = useStore((s) => s.memoryForecast);
  const forecastDays = useStore((s) => s.memoryForecastDays);
  const curveState = useStore((s) => s.memoryOverviewCurve);
  const settings = useStore((s) => s.memorySettings);
  const backup = useStore((s) => s.memoryBackup);
  const autoBackup = useStore((s) => s.memoryAutoBackup);
  const reminderEnabled = useStore((s) => s.memoryReminderEnabled);
  const reminderTime = useStore((s) => s.memoryReminderTime);
  const busy = useStore((s) => s.memoryBusy);
  const nowMs = useMinuteTick();

  if (!overview || !due || !forecast) {
    return <div className="kn-memory-loading">正在读取记忆数据…</div>;
  }

  return (
    <OverviewPanel
      overview={overview}
      due={due}
      forecast={forecast}
      forecastDays={forecastDays}
      curve={curveState?.curve ?? null}
      curveTitle={curveState?.title ?? ""}
      settings={settings}
      backup={backup}
      nowMs={nowMs}
      busy={busy}
      onStartReview={() => void startReview()}
      onOpenNote={(rel) => openMemoryNote(rel)}
      onChangeForecastDays={(days) => setForecastDays(days)}
      onSaveSettings={(next) => void saveMemorySettings(next)}
      onBackup={() => void backupMemory()}
      autoBackup={autoBackup}
      onToggleAutoBackup={(enabled) => void setMemoryAutoBackup(enabled)}
      reminderEnabled={reminderEnabled}
      reminderTime={reminderTime}
      onSetReminder={(enabled, time) => void setMemoryReminder(enabled, time)}
      onClose={() => closeMemoryView()}
    />
  );
}

/** 复习界面：接上仓库和控制器。 */
export function MemoryReviewView() {
  const review = useStore((s) => s.review);
  const busy = useStore((s) => s.memoryBusy);
  const streak = useStore((s) => s.memoryOverview?.streakDays ?? 0);
  const nowMs = useMinuteTick();

  if (!review) return null;

  // 还没打分的当前卡片也算在「剩余」里；打分后它就翻篇了。
  const remaining = Math.max(
    0,
    review.items.length - review.index - (review.outcome ? 1 : 0),
  );

  return (
    <ReviewView
      items={review.items}
      index={review.index}
      card={review.card}
      outcome={review.outcome}
      outcomeCurve={review.outcomeCurve}
      done={review.done}
      summary={{ reviewed: review.reviewed, streak, remaining }}
      nowMs={nowMs}
      busy={busy}
      onRate={(rating) => void rateReview(rating)}
      onSkip={() => skipReview()}
      onNext={() => void nextReview()}
      onOpenNote={(rel) => openMemoryNote(rel)}
      onExit={() => closeMemoryView()}
    />
  );
}

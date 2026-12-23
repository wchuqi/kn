import type { JSX } from "react";
import { formatDue, retentionPercent, type MemoryCurve } from "../../lib/memory";
import { Icon } from "../icons";
import { MemoryChart, retentionTone } from "./MemoryChart";

export interface MemoryPanelProps {
  curve: MemoryCurve | null;
  loading: boolean;
  nowMs: number;
  onReviewNow: () => void;
  onOpenOverview: () => void;
}

export function MemoryPanel({
  curve,
  loading,
  nowMs,
  onReviewNow,
  onOpenOverview,
}: MemoryPanelProps): JSX.Element {
  if (!curve) {
    if (loading) {
      return (
        <div className="kn-mem-side-skeleton" aria-hidden="true">
          <span className="kn-mem-bone" style={{ width: "100%", height: 96 }} />
          <span className="kn-mem-bone" style={{ width: "72%", height: 12 }} />
          <span className="kn-mem-bone" style={{ width: "100%", height: 30 }} />
        </div>
      );
    }
    return (
      <div className="kn-mem-side-empty">
        <Icon name="brain" size={18} />
        <span>打开一篇笔记查看它的记忆曲线</span>
      </div>
    );
  }

  // 从没复习过、也没有稳定性可算的笔记，没有可复习的内容。
  const isNew = curve.events.length === 0 || !(curve.stability > 0);
  const tone = retentionTone(curve.retentionNow, curve.target);

  return (
    <div className="kn-mem-side">
      <MemoryChart curve={curve} nowMs={nowMs} height={96} compact />
      <div className="kn-mem-side-row">
        <i className={`kn-mem-dot is-${tone}`} />
        <span>
          当前保持率 <b className={`is-${tone}`}>{retentionPercent(curve.retentionNow)}</b> ·{" "}
          {formatDue(curve.dueMs, nowMs)}
        </span>
      </div>
      <div className="kn-mem-side-actions">
        <button
          type="button"
          className="kn-btn kn-mem-btn is-primary"
          disabled={isNew}
          title={isNew ? "这篇笔记还没有复习记录" : undefined}
          onClick={onReviewNow}
        >
          现在复习
        </button>
        <button type="button" className="kn-btn kn-mem-btn" onClick={onOpenOverview}>
          总览
        </button>
      </div>
    </div>
  );
}

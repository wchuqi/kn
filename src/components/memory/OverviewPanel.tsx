import { useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import {
  DEFAULT_SETTINGS,
  formatBytes,
  formatDate,
  formatDateTime,
  formatDue,
  retentionPercent,
  strengthLabel,
  titleFromRel,
  type BackupInfo,
  type DueList,
  type Forecast,
  type MemoryCurve,
  type MemoryOverview,
  type MemorySettings,
} from "../../lib/memory";
import { Icon, type IconName } from "../icons";
import { ForecastChart } from "./ForecastChart";
import { MemoryChart, retentionTone } from "./MemoryChart";

export interface OverviewPanelProps {
  overview: MemoryOverview;
  due: DueList;
  forecast: Forecast;
  forecastDays: number;
  curve: MemoryCurve | null;
  curveTitle: string;
  settings: MemorySettings;
  backup: BackupInfo | null;
  nowMs: number;
  busy: boolean;
  onStartReview: () => void;
  onOpenNote: (rel: string) => void;
  onChangeForecastDays: (days: number) => void;
  onSaveSettings: (settings: MemorySettings) => void;
  onBackup: () => void;
  autoBackup: boolean;
  onToggleAutoBackup: (enabled: boolean) => void;
  reminderEnabled: boolean;
  reminderTime: string;
  onSetReminder: (enabled: boolean, time: string) => void;
  onClose: () => void;
}

interface SettingsForm {
  targetRetention: number;
  dailyLimit: string;
  mergeMinutes: string;
  minChars: string;
  folders: string;
}

function toForm(settings: MemorySettings): SettingsForm {
  return {
    targetRetention: settings.targetRetention,
    dailyLimit: String(settings.dailyLimit),
    mergeMinutes: String(settings.mergeMinutes),
    minChars: String(settings.minChars),
    folders: settings.excludedFolders.join(", "),
  };
}

function parseCount(text: string, fallback: number, max: number): number {
  const raw = text.trim();
  if (raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(0, Math.round(value)));
}

function toSettings(form: SettingsForm): MemorySettings {
  return {
    targetRetention: Math.round(form.targetRetention * 100) / 100,
    dailyLimit: parseCount(form.dailyLimit, 0, 100000),
    mergeMinutes: parseCount(form.mergeMinutes, DEFAULT_SETTINGS.mergeMinutes, 1440),
    minChars: parseCount(form.minChars, DEFAULT_SETTINGS.minChars, 100000),
    excludedFolders: form.folders
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** 和 formatDue 同一套日历日规则：到期日早于今天才算逾期。 */
function isOverdue(dueMs: number, nowMs: number): boolean {
  const due = new Date(dueMs);
  due.setHours(0, 0, 0, 0);
  const now = new Date(nowMs);
  now.setHours(0, 0, 0, 0);
  return due.getTime() < now.getTime();
}

function sameSettings(a: MemorySettings, b: MemorySettings): boolean {
  return (
    a.targetRetention === b.targetRetention &&
    a.dailyLimit === b.dailyLimit &&
    a.mergeMinutes === b.mergeMinutes &&
    a.minChars === b.minChars &&
    a.excludedFolders.length === b.excludedFolders.length &&
    a.excludedFolders.every((folder, i) => folder === b.excludedFolders[i])
  );
}

function StatCard({
  icon,
  label,
  value,
  unit,
  note,
}: {
  icon: IconName;
  label: string;
  value: number;
  unit?: string;
  note?: { text: string; tone: "bad" } | null;
}) {
  return (
    <div className="kn-mem-card kn-mem-statcard">
      <div className="kn-mem-statcard-label">
        <Icon name={icon} size={15} />
        <span>{label}</span>
      </div>
      <div className="kn-mem-statcard-value">
        <b>{value}</b>
        {unit ? <span>{unit}</span> : null}
        {note ? <em className={`is-${note.tone}`}>{note.text}</em> : null}
      </div>
    </div>
  );
}

export function OverviewPanel({
  overview,
  due,
  forecast,
  forecastDays,
  curve,
  curveTitle,
  settings,
  backup,
  nowMs,
  busy,
  onStartReview,
  onOpenNote,
  onChangeForecastDays,
  onSaveSettings,
  onBackup,
  autoBackup,
  onToggleAutoBackup,
  reminderEnabled,
  reminderTime,
  onSetReminder,
  onClose,
}: OverviewPanelProps): JSX.Element {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const settingsKey = JSON.stringify(settings);
  const [form, setForm] = useState<SettingsForm>(() => toForm(settings));

  // props 里的设置变成新值（保存成功，或者别处改了）时，表单跟着回填。
  useEffect(() => {
    setForm(toForm(settingsRef.current));
  }, [settingsKey]);

  // Esc 关闭总览（和复习页一致）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const dirty = !sameSettings(toSettings(form), settings);

  const overdueCount = useMemo(() => due.items.filter((item) => item.overdueDays > 0).length, [due.items]);
  const next7 = useMemo(
    () =>
      [...forecast.days]
        .sort((a, b) => a.dayStartMs - b.dayStartMs)
        .slice(0, 7)
        .reduce((sum, day) => sum + day.count, 0),
    [forecast.days],
  );
  const atRisk = useMemo(() => overview.atRisk.slice(0, 5), [overview.atRisk]);

  // due.items 才是今天真正要复习的队列（已扣掉今日已复习、并按每日上限截断）；
  // due.total 只是「不考虑上限时今天到期多少篇」。
  const queueCount = due.items.length;
  const startLabel =
    queueCount > 0
      ? `开始复习（${queueCount}）`
      : due.total > 0
        ? "今日额度已用完"
        : overview.reviewedToday > 0
          ? "今日已完成"
          : "开始复习";
  const startDisabled = busy || queueCount === 0;
  const lastBackupMs = backup?.atMs ?? overview.lastBackupMs;

  const setField = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]): void =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="kn-mem-ov">
      <div className="kn-mem-ov-inner">
        <header className="kn-mem-ov-head">
          <div className="kn-mem-ov-title">
            <h1>记忆与复习</h1>
            <span>{formatDate(nowMs)}</span>
          </div>
          <div className="kn-mem-ov-actions">
            <button
              type="button"
              className="kn-btn kn-mem-btn is-primary"
              disabled={startDisabled}
              onClick={onStartReview}
            >
              <Icon name="brain" size={15} />
              {startLabel}
            </button>
            <button
              type="button"
              className="kn-btn kn-mem-iconbtn"
              title="关闭"
              aria-label="关闭"
              onClick={onClose}
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </header>

        <section className="kn-mem-ov-stats">
          <StatCard
            icon="calendar"
            label="今日待复习"
            value={due.total}
            unit="篇"
            note={overdueCount > 0 ? { text: `逾期 ${overdueCount}`, tone: "bad" } : null}
          />
          <StatCard icon="check" label="今日已复习" value={overview.reviewedToday} unit="篇" />
          <StatCard icon="flame" label="连续复习" value={overview.streakDays} unit="天" />
          <StatCard icon="trending-down" label="未来 7 天" value={next7} unit="篇" />
        </section>

        <section className="kn-mem-ov-strength" aria-label="记忆强度分布">
          <div className="kn-mem-ov-strength-head">
            <h2>记忆强度</h2>
            <span>
              平均保持率 <b>{retentionPercent(overview.avgRetention)}</b> · 参与复习{" "}
              {overview.tracked} 篇
            </span>
          </div>
          <div className="kn-mem-ov-strength-bar">
            {overview.strength.green > 0 ? (
              <i className="is-good" style={{ flexGrow: overview.strength.green }} />
            ) : null}
            {overview.strength.yellow > 0 ? (
              <i className="is-warn" style={{ flexGrow: overview.strength.yellow }} />
            ) : null}
            {overview.strength.red > 0 ? (
              <i className="is-bad" style={{ flexGrow: overview.strength.red }} />
            ) : null}
          </div>
          <div className="kn-mem-ov-strength-legend">
            <span>
              <i className="is-good" />
              {strengthLabel("green")} {overview.strength.green}
            </span>
            <span>
              <i className="is-warn" />
              {strengthLabel("yellow")} {overview.strength.yellow}
            </span>
            <span>
              <i className="is-bad" />
              {strengthLabel("red")} {overview.strength.red}
            </span>
          </div>
        </section>

        <div className="kn-mem-ov-main">
          <section className="kn-mem-card kn-mem-ov-curve">
            <div className="kn-mem-card-head">
              <h2>记忆保持率</h2>
              {curve ? <span title={curveTitle}>{curveTitle}</span> : null}
            </div>
            {curve ? (
              <MemoryChart curve={curve} nowMs={nowMs} targetRetention={settings.targetRetention} />
            ) : (
              <div className="kn-mem-empty">
                <Icon name="brain" size={20} />
                <span>打开一篇笔记查看它的记忆曲线</span>
              </div>
            )}

            <div className="kn-mem-atrisk">
              <div className="kn-mem-atrisk-head">
                <h3>濒临遗忘</h3>
                {overview.atRisk.length > 0 ? <span>共 {overview.atRisk.length} 篇</span> : null}
              </div>
              {atRisk.length === 0 ? (
                <div className="kn-mem-atrisk-none">目前没有保持率偏低的笔记</div>
              ) : (
                <ul>
                  {atRisk.map((item) => {
                    const tone = retentionTone(item.retention, settings.targetRetention);
                    const overdue = isOverdue(item.dueMs, nowMs);
                    return (
                      <li key={item.rel}>
                        <button type="button" className="kn-mem-atrisk-row" onClick={() => onOpenNote(item.rel)}>
                          <span className="kn-mem-atrisk-title" title={item.rel}>
                            {titleFromRel(item.rel)}
                          </span>
                          <span className="kn-mem-bar" aria-hidden="true">
                            <i className={`is-${tone}`} style={{ width: `${Math.round(item.retention * 100)}%` }} />
                          </span>
                          <span className={`kn-mem-atrisk-pct is-${tone}`}>{retentionPercent(item.retention)}</span>
                          <span className={`kn-mem-atrisk-due${overdue ? " is-overdue" : ""}`}>
                            {formatDue(item.dueMs, nowMs)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          <section className="kn-mem-card kn-mem-ov-forecast">
            <div className="kn-mem-card-head">
              <h2>复习安排</h2>
              <div className="kn-mem-seg" role="group" aria-label="预测范围">
                {[30, 90].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={forecastDays === n ? "is-on" : undefined}
                    aria-pressed={forecastDays === n}
                    onClick={() => onChangeForecastDays(n)}
                  >
                    {n} 天
                  </button>
                ))}
              </div>
            </div>
            <ForecastChart forecast={forecast} days={forecastDays} />
            <div className="kn-mem-legend">
              <span className="kn-mem-legend-item">
                <i className="kn-mem-swatch is-today" />
                今天
              </span>
              <span className="kn-mem-legend-item">
                <i className="kn-mem-swatch is-plan" />
                计划复习
              </span>
              <span className="kn-mem-legend-item">
                <i className="kn-mem-swatch is-backlog" />
                逾期积压
              </span>
            </div>
          </section>
        </div>

        <section className="kn-mem-card kn-mem-ov-settings">
          <div className="kn-mem-card-head">
            <h2>设置</h2>
          </div>
          <div className="kn-mem-form">
            <label className="kn-mem-field">
              <span className="kn-mem-field-name">目标保持率</span>
              <span className="kn-mem-field-control">
                <input
                  type="range"
                  min={0.7}
                  max={0.97}
                  step={0.01}
                  value={form.targetRetention}
                  onChange={(e) => setField("targetRetention", Number(e.target.value))}
                />
                <output>{Math.round(form.targetRetention * 100)}%</output>
              </span>
              <span className="kn-mem-field-hint">到期时间按这个保持率推算</span>
            </label>

            <label className="kn-mem-field">
              <span className="kn-mem-field-name">每日复习上限</span>
              <span className="kn-mem-field-control">
                <input
                  type="number"
                  className="kn-mem-input"
                  min={0}
                  max={100000}
                  step={1}
                  inputMode="numeric"
                  value={form.dailyLimit}
                  onChange={(e) => setField("dailyLimit", e.target.value)}
                />
                <span className="kn-mem-field-unit">篇</span>
              </span>
              <span className="kn-mem-field-hint">0 = 不限</span>
            </label>

            <label className="kn-mem-field">
              <span className="kn-mem-field-name">编辑合并窗口</span>
              <span className="kn-mem-field-control">
                <input
                  type="number"
                  className="kn-mem-input"
                  min={0}
                  max={1440}
                  step={1}
                  inputMode="numeric"
                  value={form.mergeMinutes}
                  onChange={(e) => setField("mergeMinutes", e.target.value)}
                />
                <span className="kn-mem-field-unit">分钟</span>
              </span>
              <span className="kn-mem-field-hint">这段时间内的连续编辑算一次复习</span>
            </label>

            <label className="kn-mem-field">
              <span className="kn-mem-field-name">最小字数</span>
              <span className="kn-mem-field-control">
                <input
                  type="number"
                  className="kn-mem-input"
                  min={0}
                  max={100000}
                  step={1}
                  inputMode="numeric"
                  value={form.minChars}
                  onChange={(e) => setField("minChars", e.target.value)}
                />
                <span className="kn-mem-field-unit">字</span>
              </span>
              <span className="kn-mem-field-hint">短于这个字数的笔记不参与复习</span>
            </label>

            <label className="kn-mem-field is-wide">
              <span className="kn-mem-field-name">排除文件夹</span>
              <span className="kn-mem-field-control">
                <input
                  type="text"
                  className="kn-mem-input"
                  placeholder="例如：归档, templates"
                  value={form.folders}
                  onChange={(e) => setField("folders", e.target.value)}
                />
              </span>
              <span className="kn-mem-field-hint">这些文件夹里的笔记不参与复习，用逗号分隔</span>
            </label>
          </div>
          <div className="kn-mem-form-foot">
            <span className="kn-mem-form-note">{dirty ? "有未保存的修改" : "设置已保存"}</span>
            <button
              type="button"
              className="kn-btn kn-mem-btn is-primary"
              disabled={!dirty || busy}
              onClick={() => onSaveSettings(toSettings(form))}
            >
              保存设置
            </button>
          </div>
        </section>

        <section className="kn-mem-card kn-mem-ov-data">
          <div className="kn-mem-data-item">
            <Icon name="database" size={15} />
            <span className="kn-mem-data-label">数据库大小</span>
            <b>{formatBytes(overview.dbBytes)}</b>
          </div>
          <div className="kn-mem-data-item">
            <Icon name="clock" size={15} />
            <span className="kn-mem-data-label">最近备份</span>
            <b>{lastBackupMs !== null ? formatDateTime(lastBackupMs) : "尚未备份"}</b>
          </div>
          {backup ? (
            <div className="kn-mem-data-item is-path">
              <span className="kn-mem-data-label">备份文件</span>
              <b title={backup.path}>{backup.path}</b>
            </div>
          ) : null}
          <label className="kn-mem-auto-backup">
            <input type="checkbox" checked={autoBackup} onChange={(event) => onToggleAutoBackup(event.target.checked)} />
            <span>每天自动备份记忆数据，最多保留 10 份</span>
          </label>
          <label className="kn-mem-auto-backup">
            <input type="checkbox" checked={reminderEnabled} onChange={(event) => onSetReminder(event.target.checked, reminderTime)} />
            <span>应用运行时每日提醒（关闭 KN 时不会发送）</span>
            <input aria-label="复习提醒时间" type="time" value={reminderTime} onChange={(event) => onSetReminder(reminderEnabled, event.target.value)} />
          </label>
          <button type="button" className="kn-btn kn-mem-btn" disabled={busy} onClick={onBackup}>
            立即备份
          </button>
        </section>
      </div>
    </div>
  );
}

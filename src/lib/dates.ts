/**
 * `@` 日期补全的纯逻辑。
 *
 * 接受后写进文档的是普通日期文字 `YYYY-MM-DD`——不是 wikilink、不是私有语法，
 * 任何 markdown 工具都能读。支持中文别名（今天 / 明天 / 下周一…）、ISO 日期
 * （2026-01-02、2026/1/2）、月日（1月2日、12-25、1225）。
 */

export interface DateSuggestion {
  /** 接受后写进文档的文字。 */
  insert: string;
  /** 列表里的主行。 */
  label: string;
  /** 次要提示：完整日期 + 星期。 */
  hint: string;
}

export const DATE_LIMIT = 8;

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const ALIASES: { keys: string[]; label: string; days?: number; weekday?: number }[] = [
  { keys: ["今天", "今日", "today", "tdy"], label: "今天", days: 0 },
  { keys: ["明天", "明日", "tomorrow", "tmr"], label: "明天", days: 1 },
  { keys: ["后天"], label: "后天", days: 2 },
  { keys: ["昨天", "昨日", "yesterday"], label: "昨天", days: -1 },
  { keys: ["前天"], label: "前天", days: -2 },
  { keys: ["下周一", "nextmonday"], label: "下周一", weekday: 1 },
  { keys: ["下周二", "nexttuesday"], label: "下周二", weekday: 2 },
  { keys: ["下周三", "nextwednesday"], label: "下周三", weekday: 3 },
  { keys: ["下周四", "nextthursday"], label: "下周四", weekday: 4 },
  { keys: ["下周五", "nextfriday"], label: "下周五", weekday: 5 },
  { keys: ["下周六", "nextsaturday"], label: "下周六", weekday: 6 },
  { keys: ["下周日", "下周天", "nextsunday"], label: "下周日", weekday: 0 },
];

export function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function weekdayLabel(d: Date): string {
  return WEEKDAYS[d.getDay()];
}

function shiftDays(now: Date, days: number): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

/** 下个自然周的那个星期几：本周已经过了就 +7，当天是那天也取下一周。 */
function nextWeekday(now: Date, weekday: number): Date {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const delta = ((weekday - today.getDay()) + 7) % 7 || 7;
  return shiftDays(today, delta);
}

function makeDate(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
    ? date
    : null;
}

/** 解析 2026-01-02 / 2026/1/2 / 1月2日 / 12-25 / 1225 / 20260102 这类数字写法。 */
function parseNumeric(query: string, now: Date): Date | null {
  const y = now.getFullYear();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(query);
  if (m) return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})月(\d{1,2})日?$/.exec(query);
  if (m) return makeDate(y, Number(m[1]), Number(m[2]));
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(query);
  if (m) return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})$/.exec(query);
  if (m) return makeDate(y, Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})(\d{1,2})$/.exec(query);
  if (m) return makeDate(y, Number(m[1]), Number(m[2]));
  return null;
}

/** 给定输入，返回按顺序排好的日期候选；空查询给前几个常用别名。 */
export function dateSuggestions(
  query: string,
  now = new Date(),
  limit = DATE_LIMIT,
): DateSuggestion[] {
  const q = query.trim();
  const out: DateSuggestion[] = [];
  const parsed = parseNumeric(q, now);
  if (parsed) {
    out.push({
      insert: formatDate(parsed),
      label: formatDate(parsed),
      hint: `${weekdayLabel(parsed)} · 按你输入解析`,
    });
  }
  const needle = q.toLowerCase();
  for (const alias of ALIASES) {
    const matched =
      !needle ||
      alias.keys.some((key) => key.includes(needle)) ||
      alias.label.includes(needle);
    if (!matched) continue;
    const date =
      alias.weekday === undefined
        ? shiftDays(now, alias.days ?? 0)
        : nextWeekday(now, alias.weekday);
    out.push({
      insert: formatDate(date),
      label: alias.label,
      hint: `${formatDate(date)} ${weekdayLabel(date)}`,
    });
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

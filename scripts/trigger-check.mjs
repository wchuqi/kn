// 触发式输入自检：node scripts/trigger-check.mjs
// `[[` / `:` / `@` 的识别与边界（时间、URL、邮箱、全角冒号、已闭合短码）、
// 表情表的完整性、表情搜索排序、日期别名的解析与格式化。
import { detectTrigger, emptyHint } from "../src/lib/triggers.ts";
import { EMOJIS, EMOJI_LIMIT, searchEmoji } from "../src/lib/emoji.ts";
import { DATE_LIMIT, dateSuggestions, formatDate, weekdayLabel } from "../src/lib/dates.ts";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`✅ ${name}`);
  } else {
    failed += 1;
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// ── 触发识别 ─────────────────────────────────────────────

const POS = 1000;

check(
  "`[[` 触发笔记补全，范围含两个方括号",
  (() => {
    const hit = detectTrigger("看这个 [[笔", POS);
    return hit?.kind === "note" && hit.query === "笔" && hit.from === POS - 3 && hit.to === POS;
  })(),
  JSON.stringify(detectTrigger("看这个 [[笔", POS)),
);

check(
  "`:sm` 触发表情，范围含冒号",
  (() => {
    const hit = detectTrigger("前面的话 :sm", POS);
    return hit?.kind === "emoji" && hit.query === "sm" && hit.from === POS - 3 && hit.to === POS;
  })(),
  JSON.stringify(detectTrigger("前面的话 :sm", POS)),
);

check(
  "行首的 `:` 也算触发",
  detectTrigger(":sm", POS)?.kind === "emoji",
  JSON.stringify(detectTrigger(":sm", POS)),
);

check(
  "`@` 空查询就能列出日期别名",
  (() => {
    const hit = detectTrigger("记一下 @", POS);
    return hit?.kind === "date" && hit.query === "" && hit.from === POS - 1;
  })(),
  JSON.stringify(detectTrigger("记一下 @", POS)),
);

check(
  "`@明` 带查询触发",
  detectTrigger("@明", POS)?.kind === "date" && detectTrigger("@明", POS)?.query === "明",
  JSON.stringify(detectTrigger("@明", POS)),
);

const negatives = [
  ["时间 12:30", "12:30"],
  ["网址 https://x", "https://x"],
  ["邮箱 a@b.com", "a@b.com"],
  ["冒号后跟空格 `: `", ": "],
  ["全角冒号 `：sm`", "：sm"],
  ["已闭合的短码 `:smile:`", ":smile:"],
  ["中间有空格 `: sm`", ": sm"],
  ["`@` 后面接了空格", "@ x"],
  ["下划线在 `@` 前（word 边界）", "word@x"],
];
for (const [name, text] of negatives) {
  const hit = detectTrigger(text, POS);
  check(`不该触发：${name}`, hit === null, JSON.stringify(hit));
}

check(
  "`[[` 优先于别的触发（`[[@x` 当笔记处理）",
  (() => {
    const hit = detectTrigger("[[@x", POS);
    return hit?.kind === "note" && hit.query === "@x";
  })(),
  JSON.stringify(detectTrigger("[[@x", POS)),
);

check(
  "超长查询不再触发表情（避免误弹）",
  detectTrigger(`:${"a".repeat(40)}`, POS) === null,
  JSON.stringify(detectTrigger(`:${"a".repeat(40)}`, POS)),
);

check(
  "三种触发的空列表提示都不为空",
  ["note", "emoji", "date"].every((kind) => emptyHint(kind, "x").length > 4) &&
    emptyHint("note", "笔").includes("笔"),
  JSON.stringify(["note", "emoji", "date"].map((kind) => emptyHint(kind, "x"))),
);

// ── 表情表 ───────────────────────────────────────────────

check(
  `表情表有 ${EMOJIS.length} 个（至少 100）`,
  EMOJIS.length >= 100,
  String(EMOJIS.length),
);
check(
  "短码唯一、只含小写短码字符",
  new Set(EMOJIS.map((e) => e.code)).size === EMOJIS.length &&
    EMOJIS.every((e) => /^[a-z0-9_+-]+$/.test(e.code)),
  JSON.stringify(EMOJIS.filter((e) => !/^[a-z0-9_+-]+$/.test(e.code)).map((e) => e.code)),
);
check(
  "每个都有字符和中文名",
  EMOJIS.every((e) => e.char.length > 0 && e.label.length > 0),
  "",
);

const sm = searchEmoji("sm");
check(
  "`:sm` 首选 😄（短码前缀优先）",
  sm.length > 0 && sm[0].code === "smile" && sm[0].char === "😄",
  JSON.stringify(sm.map((e) => e.code)),
);
check(
  "中文名能搜：`笑` 至少命中一个带「笑」的",
  searchEmoji("笑").some((e) => e.label.includes("笑")),
  JSON.stringify(searchEmoji("笑").map((e) => `${e.code}/${e.label}`)),
);
check(
  "短码包含也能搜：`heart` 命中 ❤️",
  searchEmoji("heart").some((e) => e.code === "heart"),
  JSON.stringify(searchEmoji("heart").map((e) => e.code)),
);
check(
  "空查询给常用的一屏（≤ 上限）",
  searchEmoji("").length === EMOJI_LIMIT,
  String(searchEmoji("").length),
);
check(
  "没有匹配就返回空数组（不是全表）",
  searchEmoji("zzzz").length === 0,
  JSON.stringify(searchEmoji("zzzz").map((e) => e.code)),
);
check(
  "limit 生效",
  searchEmoji("a", 2).length <= 2,
  String(searchEmoji("a", 2).length),
);

// ── 日期 ─────────────────────────────────────────────────

const now = new Date(2026, 11, 18, 10, 30); // 2026-12-18 固定，星期几由系统算

check(
  "formatDate 补零",
  formatDate(new Date(2026, 0, 2)) === "2026-01-02",
  formatDate(new Date(2026, 0, 2)),
);
check(
  "weekdayLabel 返回中文星期",
  ["周日", "周一", "周二", "周三", "周四", "周五", "周六"].includes(weekdayLabel(now)),
  weekdayLabel(now),
);

const first = dateSuggestions("", now);
check(
  "空查询第一项是今天，插入文本是 ISO 日期",
  first[0]?.label === "今天" && first[0]?.insert === formatDate(now),
  JSON.stringify(first[0]),
);
check(
  "`明天` / `昨天` 各差一天",
  dateSuggestions("明天", now)[0]?.insert === formatDate(new Date(2026, 11, 19)) &&
    dateSuggestions("昨天", now)[0]?.insert === formatDate(new Date(2026, 11, 17)),
  JSON.stringify([dateSuggestions("明天", now)[0], dateSuggestions("昨天", now)[0]]),
);
check(
  "`下周一` 落在周一、且在将来",
  (() => {
    const item = dateSuggestions("下周一", now)[0];
    if (!item) return false;
    const d = new Date(`${item.insert}T00:00:00`);
    return d.getDay() === 1 && d.getTime() > new Date(2026, 11, 18).getTime();
  })(),
  JSON.stringify(dateSuggestions("下周一", now)[0]),
);

const parsed = [
  ["2026-01-02", "2026-01-02"],
  ["2026/1/2", "2026-01-02"],
  ["1月2日", "2026-01-02"],
  ["1月2", "2026-01-02"],
  ["12-25", "2026-12-25"],
  ["1225", "2026-12-25"],
  ["20260102", "2026-01-02"],
];
for (const [query, expect] of parsed) {
  const item = dateSuggestions(query, now)[0];
  check(`解析 ${query} → ${expect}`, item?.insert === expect, JSON.stringify(item));
}

check(
  "`0229` 在非闰年不给候选",
  dateSuggestions("0229", now).length === 0,
  JSON.stringify(dateSuggestions("0229", now)),
);
check(
  "随便打字不弹日期（没有候选）",
  dateSuggestions("张三", now).length === 0,
  JSON.stringify(dateSuggestions("张三", now)),
);
check(
  "limit 生效且都符合 ISO 形状",
  dateSuggestions("", now, 3).length === 3 &&
    dateSuggestions("", now, 3).every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.insert)),
  JSON.stringify(dateSuggestions("", now, 3)),
);
check(
  `默认上限是 ${DATE_LIMIT}`,
  dateSuggestions("", now).length === DATE_LIMIT,
  String(dateSuggestions("", now).length),
);
check(
  "每条候选都带完整日期 + 星期的提示",
  dateSuggestions("", now).every((d) => d.hint.includes(d.insert) && d.hint.includes("周")),
  JSON.stringify(dateSuggestions("", now).map((d) => d.hint)),
);

console.log(`\n通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

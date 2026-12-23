// 命令面板模糊打分的纯函数自检（ArcMD internal/fuzzy/fuzzy.go:14-134 的字面部分）。
// Node 直接跑 TypeScript（与 keymap-check.mjs 一样 import "../src/lib/x.ts"）。
import {
  FUZZY_RECENT_BONUS,
  fuzzyScore,
  fuzzyScoreWithHint,
} from "../src/lib/fuzzy.ts";

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`✓ ${name}`);
  } else {
    failed += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ""}`);
  }
}

// ── 字面分：ArcMD fuzzy_test.go 的用例（拼音用例不搬） ──
check(
  "空查询总是命中、分 0",
  fuzzyScore("", "anything").ok && fuzzyScore("  ", "x").ok && fuzzyScore("  ", "x").score === 0,
);
check("xyz 不是 Daily notes 的子序列 → 不命中", !fuzzyScore("xyz", "Daily notes").ok);
check(
  "dn 命中 Daily notes（d 在串首 +8、n 在词首 +5）得分 1889",
  fuzzyScore("dn", "Daily notes").ok && fuzzyScore("dn", "Daily notes").score === 1889,
  JSON.stringify(fuzzyScore("dn", "Daily notes")),
);
check(
  "dn 词首命中（Daily notes 1889）比词中命中（Random thoughts and 581）高",
  fuzzyScore("dn", "Daily notes").score > fuzzyScore("dn", "Random thoughts and").score,
);
check(
  "前缀命中（New note 2292）比连击但非前缀（Renew subscription 1482）高",
  fuzzyScore("new", "New note").score === 2292 && fuzzyScore("new", "Renew subscription").score === 1482,
);
check(
  "汉字子序列命中：日记 → 我的日记本（795）",
  fuzzyScore("日记", "我的日记本").ok && fuzzyScore("日记", "我的日记本").score === 795,
);
check("大小写不敏感：NOTES → Daily notes", fuzzyScore("NOTES", "Daily notes").ok);
check(
  "多词 AND：notes daily 命中 Daily notes（乱序）8278；daily notes 顺序整串命中另有 +500+分/4 → 12675",
  fuzzyScore("notes daily", "Daily notes").ok &&
    fuzzyScore("notes daily", "Daily notes").score === 8278 &&
    fuzzyScore("daily notes", "Daily notes").score === 12675,
  JSON.stringify([fuzzyScore("notes daily", "Daily notes"), fuzzyScore("daily notes", "Daily notes")]),
);
check("多词有任一词不中 → 全不中（daily missing）", !fuzzyScore("daily missing", "Daily notes").ok);
check(
  "多词可分散在串里：d n 命中 Daily notes（每词各自打分再相加）",
  fuzzyScore("d n", "Daily notes").ok && fuzzyScore("d n", "Daily notes").score === 2975,
  JSON.stringify(fuzzyScore("d n", "Daily notes")),
);

// ── ScoreWithHint ──
check(
  "标题整串命中：报 → 周报/杂项 = 298+5000 = 5298；只有提示命中：杂 → 周报/杂项 = floor(1098/2) = 549",
  fuzzyScoreWithHint("报", "周报", "杂项").score === 5298 &&
    fuzzyScoreWithHint("杂", "周报", "杂项").score === 549,
  JSON.stringify([fuzzyScoreWithHint("报", "周报", "杂项"), fuzzyScoreWithHint("杂", "周报", "杂项")]),
);
check(
  "标题自己全命中的（5298）排在只靠提示拼出来的（549）前面",
  fuzzyScoreWithHint("报", "周报", "杂项").score > fuzzyScoreWithHint("杂", "周报", "杂项").score,
);
check(
  "多词可分词归属：杂 报 → 周报 + 提示「杂项」→ 549+598 = 1147",
  fuzzyScoreWithHint("杂 报", "周报", "杂项").ok &&
    fuzzyScoreWithHint("杂 报", "周报", "杂项").score === 1147,
  JSON.stringify(fuzzyScoreWithHint("杂 报", "周报", "杂项")),
);
check(
  "提示为空或缺词时不命中；提示词可跨词只给 分/2",
  !fuzzyScoreWithHint("xyz", "周报", "").ok && !fuzzyScoreWithHint("杂 叉", "周报", "杂项").ok,
);
check("最近用过的命令加分常量 = 12（ArcMD palette.go:944-948）", FUZZY_RECENT_BONUS === 12);

if (failed > 0) {
  console.error(`fuzzy 自检：通过 ${passed}/${passed + failed}，失败 ${failed}`);
  process.exitCode = 1;
} else {
  console.log(`fuzzy 自检：通过 ${passed}/${passed + failed}`);
}

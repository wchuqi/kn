// 同步 FSRS 复习进度到 Anki（PLAN §149）自检：Rust 源码（进度计划 / 标签 / 搜索查询 / 命令动作）、
// 前端接线（vocab.ts / VocabWindow / __knVocab）、文档与脚本清单断言。
// 用法：node scripts/vocab-progress-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
}

const anki = read("src-tauri/src/vocab_anki.rs");
const lib = read("src-tauri/src/lib.rs");
const vocabTs = read("src/lib/vocab.ts");
const windowTsx = read("src/components/VocabWindow.tsx");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

check("Rust：AnkiProgressItem / AnkiProgressResult 结构（camelCase）", anki.includes("pub struct AnkiProgressItem") && anki.includes("pub struct AnkiProgressResult") && anki.includes("pub due_date: String") && anki.includes("pub updated: usize") && anki.includes("pub skipped: usize"));
check("Rust：build_progress_plan 只收已学过（reps > 0）且词非空的卡片、按小写去重", anki.includes("pub fn build_progress_plan") && anki.includes("card.reps <= 0") && anki.includes("seen.insert(word.to_lowercase())"));
check("Rust：due_date_string 把毫秒时间戳写成 YYYY-MM-DD（due<=0 用当前时间兜底）", anki.includes("pub fn due_date_string") && anki.includes("format(\"%Y-%m-%d\")") && anki.includes("if due_ms > 0 { due_ms } else { fallback_ms }"));
check("Rust：progress_tags 写 kn-fsrs 标记 + reps / lapses / state / due / stability / difficulty", ["\"kn-fsrs\"", "kn-fsrs-reps-", "kn-fsrs-lapses-", "kn-fsrs-state-", "kn-fsrs-due-", "kn-fsrs-stability-", "kn-fsrs-difficulty-"].every((s) => anki.includes(s)));
check("Rust：old_fsrs_tags 只挑 kn-fsrs* 并去重（先移除旧标签再写新值）", anki.includes("pub fn old_fsrs_tags") && anki.includes("starts_with(\"kn-fsrs\")"));
check("Rust：anki_search_query 按牌组 + Word 字段搜索并转义引号 / 反斜杠", anki.includes("pub fn anki_search_query") && anki.includes("deck:\\\"{}\\\" Word:\\\"{}\\\"") && anki.includes("replace('\\\\', \"\\\\\\\\\")"));
check("Rust：命令 vocab_anki_sync_progress 依次 findCards → cardsInfo → removeTags（有旧标签时）→ addTags → setDueDate", anki.includes("pub async fn vocab_anki_sync_progress") && ["\"findCards\"", "\"cardsInfo\"", "\"removeTags\"", "\"addTags\"", "\"setDueDate\""].every((a) => anki.includes(a)));
check("Rust：只更新已存在的卡片（找不到就 skipped，不新建笔记），成功后保存地址与牌组", anki.includes("if ids.is_empty() {") && anki.includes("skipped += 1;") && anki.includes("vocab::save_anki_config(&url, &deck)?;"));
check("Rust：单测覆盖进度计划 / 标签 / 旧标签过滤 / 搜索转义（vocab_anki 共 10 个单测）", (anki.match(/#\[test\]/g) ?? []).length >= 10 && anki.includes("progress_plan_only_includes_studied_words_deduped") && anki.includes("progress_tags_cover_marker_and_fsrs_fields") && anki.includes("old_fsrs_tags_filters_and_dedupes") && anki.includes("search_query_escapes_quotes_and_backslashes"));
check("lib.rs 注册 vocab_anki::vocab_anki_sync_progress", lib.includes("vocab_anki::vocab_anki_sync_progress"));
check("vocab.ts：AnkiProgressResult 与 vocabAnkiSyncProgress invoke", vocabTs.includes("export interface AnkiProgressResult") && vocabTs.includes('invoke<AnkiProgressResult>("vocab_anki_sync_progress"') && vocabTs.includes("export function vocabAnkiSyncProgress"));
check("VocabWindow：引入 vocabAnkiSyncProgress、syncAnkiProgress 处理函数与按钮 kn-vocab-anki-progress", windowTsx.includes("vocabAnkiSyncProgress") && windowTsx.includes("const syncAnkiProgress = async () => {") && windowTsx.includes("kn-vocab-anki-progress") && windowTsx.includes("同步复习进度到 Anki"));
check("VocabWindow：结果文案（更新 N 张 / 跳过 N 张 / 共 N 个已学词）与空词库提示", windowTsx.includes("已同步复习进度到 Anki 牌组") && windowTsx.includes("更新 ${result.updated} 张，跳过 ${result.skipped} 张（共 ${result.total} 个已学词）") && windowTsx.includes("还没有学过任何词，先背几个词再同步复习进度"));
check("VocabWindow：__knVocab 暴露 syncProgress（验收用）", windowTsx.includes("syncProgress: (url, deck) => vocabAnkiSyncProgress(url, deck ?? null)"));
check("README 写入用户可见行为与脚本清单", readme.includes("同步复习进度到 Anki") && readme.includes("vocab-progress-check.mjs") && readme.includes("vocab-progress-accept.mjs"));
check("PLAN 记录 §149 并带来源 / 决策 / 验收", /^## 149\./m.test(plan) && plan.includes("vocab_anki.rs") && plan.includes("vocab-progress-accept"));
check("Sip 路线图更新（FSRS 复习进度同步已完成）", route.includes("同步 FSRS 复习进度") && route.includes("PLAN §149"));
check("third_party/sip 记 FSRS 进度同步为 KN 自有（Sip 未实现）", third.includes("§149") && third.includes("FSRS"));

console.log(`\nvocab-progress-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

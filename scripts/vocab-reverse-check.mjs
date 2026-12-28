// 生词 Anki 反向导入与 TSV 导出/导入（PLAN §131）纯计算自检：
// 三个 Rust 模块的格式 / 常量 / 字段映射 / 错误文案、命令接线、FSRS 进度不变约定、
// 网络边界（只有 vocab_anki_pull 访问 AnkiConnect，其余只读写本机文件）与前端管理面板按钮。
// 不启动窗口、不联网。
// 用法：node scripts/vocab-reverse-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(root, rel));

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

const reverseRs = exists("src-tauri/src/vocab_reverse.rs") ? read("src-tauri/src/vocab_reverse.rs") : "";
const tsvRs = exists("src-tauri/src/vocab_tsv.rs") ? read("src-tauri/src/vocab_tsv.rs") : "";
const apkgReadRs = exists("src-tauri/src/vocab_apkg_read.rs") ? read("src-tauri/src/vocab_apkg_read.rs") : "";
const vocabRs = read("src-tauri/src/vocab.rs");
const ankiRs = read("src-tauri/src/vocab_anki.rs");
const libRs = read("src-tauri/src/lib.rs");
const vocabTs = read("src/lib/vocab.ts");
const vocabWindow = read("src/components/VocabWindow.tsx");
const saveDialog = read("src/lib/saveDialog.ts");
const cargo = read("src-tauri/Cargo.toml");
const plan = read("PLAN.md");
// 测试里的 `state.cards.push` 是构造已学卡片，不是生产路径；网络/FSRS 边界只检查非测试代码。
const reverseProd = reverseRs.split("#[cfg(test)]")[0];

/* ── Rust 模块与格式 ── */
check(
  "vocab_reverse.rs / vocab_tsv.rs / vocab_apkg_read.rs 存在且模块头标 PLAN §131",
  reverseRs.includes("PLAN §131") && tsvRs.includes("PLAN §131") && apkgReadRs.includes("PLAN §131"),
);
check(
  "三个模块注明直接改编 Sip 的出处",
  reverseRs.includes("PLAN §122") &&
    reverseRs.includes("PLAN §125") &&
    tsvRs.includes("ext/subcast-core/src/vocab.rs:476-506 to_csv") &&
    tsvRs.includes("ext/sip-native/src/knowledge.rs:878-885 export_vocab_csv"),
);
check(
  "反向导入固定词本：custom_anki_import / 「Anki 导入」",
  reverseRs.includes('const ANKI_IMPORT_BOOK_ID: &str = "custom_anki_import";') &&
    reverseRs.includes('const ANKI_IMPORT_BOOK_NAME: &str = "Anki 导入";'),
);
check(
  "merge_words 只更新释义与音标，不触碰 state.cards（FSRS 进度不变）",
  reverseRs.includes("pub(crate) fn merge_words(") &&
    reverseRs.includes("if !new_meaning.is_empty() && new_meaning != old.meaning.trim()") &&
    reverseRs.includes("if !new_ipa.is_empty() && new_ipa != old.ipa.trim()") &&
    !/state\.cards\s*(\.push|\.retain|\.iter_mut|\[)/.test(reverseProd) &&
    !reverseProd.includes("old.stability") &&
    !reverseProd.includes("old.due"),
);
check(
  "拉取两步：findNotes(deck:\"…\") 与 notesInfo(notes)，带 version: 6 的封装复用 vocab_anki",
  reverseRs.includes("pub(crate) fn find_notes_params(deck: &str) -> Value") &&
    reverseRs.includes('format!("deck:\\"{deck}\\"")') &&
    reverseRs.includes("pub(crate) fn notes_info_params(ids: &[i64]) -> Value") &&
    reverseRs.includes('vocab_anki::anki_invoke(') &&
    reverseRs.includes("vocab_anki::anki_client()?") &&
    reverseRs.includes("vocab_anki::resolve_anki_config(url.as_deref(), deck.as_deref(), &state)") &&
    reverseRs.includes('"findNotes"') &&
    reverseRs.includes('"notesInfo"'),
);
check(
  "notesInfo 两种形状（{value,order} / 字符串）都认，按 order 排序后交给 word_from_note",
  reverseRs.includes("pub(crate) fn words_from_notes_info(result: &Value) -> Vec<Word>") &&
    reverseRs.includes('o.get("value").and_then(Value::as_str)') &&
    reverseRs.includes('o.get("order").and_then(Value::as_i64)') &&
    reverseRs.includes("Value::String(s) => (s.clone(), 0)") &&
    reverseRs.includes("ordered.sort_by_key(|(order, _, _)| *order)") &&
    reverseRs.includes('join("\\u{1f}")') &&
    reverseRs.includes("vocab_apkg_read::word_from_note(&raw_flds, &model_fields)"),
);
check(
  "pull 返回 AnkiPullResult（camelCase：ok/added/updated/total/deck/url），无笔记时也保存配置并返回 0",
  reverseRs.includes('#[serde(rename_all = "camelCase")]') &&
    reverseRs.includes("pub struct AnkiPullResult") &&
    reverseRs.includes("pub added: usize,") &&
    reverseRs.includes("pub updated: usize,") &&
    reverseRs.includes("pub total: usize,") &&
    reverseRs.includes("pub deck: String,") &&
    reverseRs.includes("pub url: String,") &&
    (reverseRs.match(/AnkiPullResult \{ ok: true, added: 0, updated: 0, total: 0, deck, url \}/g) ?? []).length >= 2,
);
check(
  "pull 成功后刷新日期、写盘并调用 save_anki_config 记住地址与牌组",
  reverseRs.includes("vocab::refresh_day(&mut state, &vocab::today_str())") &&
    reverseRs.includes("vocab::write_state_raw(&state)?") &&
    reverseRs.includes("vocab::save_anki_config(&url, &deck)?") &&
    reverseRs.includes("VOCAB_LOCK.lock()"),
);
check(
  "TSV 10 列表头与 Sip to_csv 一致，UTF-8 BOM + \\n 结尾",
  tsvRs.includes('pub(crate) const TSV_HEADERS: [&str; 10] = [') &&
    tsvRs.includes('"Word",') &&
    tsvRs.includes('"IPA",') &&
    tsvRs.includes('"Meaning",') &&
    tsvRs.includes('"Context",') &&
    tsvRs.includes('"Sentence",') &&
    tsvRs.includes('"Translation",') &&
    tsvRs.includes('"Show",') &&
    tsvRs.includes('"Episode",') &&
    tsvRs.includes('"Time",') &&
    tsvRs.includes('"Added",') &&
    tsvRs.includes('format!("\\u{feff}{}\\n", out.join("\\n"))'),
);
check(
  "TSV 引号规则：含制表符 / 逗号 / 引号 / 换行时加双引号并双写引号",
  tsvRs.includes("fn tsv_cell(value: &str) -> String") &&
    tsvRs.includes("if value.contains(['\\t', ',', '\"', '\\n', '\\r'])") &&
    tsvRs.includes(`format!("\\"{}\\"", value.replace('"', "\\"\\""))`),
);
check(
  "tsv_rows 只取 state.cards（已学卡片）、小写去重，Context/Sentence 取首条例句英文、Translation 取中文、Added 为本地日期",
  reverseRs.includes("pub(crate) fn tsv_rows(cards: &[Card]) -> Vec<vocab_tsv::TsvRow>") &&
    reverseRs.includes("let example = vocab::vocab_examples(word.to_string()).into_iter().next();") &&
    reverseRs.includes("let context = example.as_ref().map(|e| e.en.clone()).unwrap_or_default();") &&
    reverseRs.includes("let translation = example") &&
    reverseRs.includes(".replace('\\n', \" \")") &&
    reverseRs.includes("added: vocab_tsv::day_of_ms(card.added),") &&
    reverseRs.includes("vocab::vocab_examples"),
);
check(
  "normalize_tsv_path：空路径报错、补 .tsv（大小写不敏感）、建父目录",
  reverseRs.includes("pub(crate) fn normalize_tsv_path(path: &str) -> Result<String, String>") &&
    reverseRs.includes('return Err("请选择 .tsv 的保存位置".to_string());') &&
    reverseRs.includes('if lower.ends_with(".tsv") || lower.ends_with(".csv")') &&
    reverseRs.includes('format!("{trimmed}.tsv")') &&
    reverseRs.includes("fs::create_dir_all(parent)"),
);
check(
  "TSV 导出：空词库报错不落盘，写文件返回 TsvExportResult（camelCase：ok/path/rows/bytes）",
  reverseRs.includes("pub fn vocab_anki_tsv_export(path: String) -> Result<TsvExportResult, String>") &&
    reverseRs.includes('return Err("词库里还没有生词卡片，先学几个词再导出".to_string());') &&
    reverseRs.includes("let text = vocab_tsv::render_tsv(&rows);") &&
    reverseRs.includes('fs::write(&target, text.as_bytes()).map_err(|e| format!("写入 TSV 失败：{e}"))?;') &&
    reverseRs.includes("pub struct TsvExportResult") &&
    reverseRs.includes("pub rows: usize,") &&
    reverseRs.includes("pub bytes: usize,"),
);
check(
  "vocab_anki_import 按扩展名分派 .apkg → read_apkg_words、TSV/CSV/TXT → parse_tsv；其它报错",
  reverseRs.includes("pub fn vocab_anki_import(path: String, name: Option<String>) -> Result<AnkiFileImportResult, String>") &&
    reverseRs.includes('let is_apkg = lower.ends_with(".apkg");') &&
    reverseRs.includes('lower.ends_with(".tsv") || lower.ends_with(".csv") || lower.ends_with(".txt")') &&
    reverseRs.includes("vocab_apkg_read::read_apkg_words(&bytes)?") &&
    reverseRs.includes("vocab_tsv::parse_tsv(&text)?") &&
    reverseRs.includes('return Err("只支持导入 .apkg 牌组包或 TSV / CSV 词表文件".to_string());') &&
    reverseRs.includes('return Err("没有识别到单词".to_string());') &&
    reverseRs.includes("vocab::MAX_IMPORT_WORDS"),
);
check(
  "导入成新词本：push_new_book 冲突加 _2/_3，切到新词本，返回 source=apkg/tsv、book、rows",
  reverseRs.includes("fn push_new_book(state: &mut VocabState, name: &str, words: &[Word]) -> String") &&
    reverseRs.includes('id = format!("{base_id}_{n}");') &&
    reverseRs.includes("state.active_book = id;") &&
    reverseRs.includes('source: if is_apkg { "apkg".to_string() } else { "tsv".to_string() },') &&
    reverseRs.includes("pub struct AnkiFileImportResult") &&
    reverseRs.includes("pub book: String,") &&
    reverseRs.includes("pub source: String,"),
);
check(
  "TSV 解析：BOM 可省、首行含 tab 用 tab 否则逗号、有表头按列名取（缺 Meaning 由 Translation 兜底）、无表头按纯文本逐行、引号内换行与 \"\"、去 HTML、小写去重",
  tsvRs.includes("text.trim_start_matches('\\u{feff}')") &&
    tsvRs.includes("let sep = if header_probe.contains('\\t') { '\\t' } else { ',' };") &&
    tsvRs.includes('first.iter().any(|h| h == "word")') &&
    tsvRs.includes('first.iter().any(|h| h == "meaning") && first.iter().any(|h| h == "ipa" || h == "translation")') &&
    tsvRs.includes("if meaning.is_empty() && !translation.is_empty() {") &&
    tsvRs.includes("if !has_header {") &&
    tsvRs.includes('chars.peek() == Some(&\'"\')') &&
    tsvRs.includes("strip_html("),
);
check(
  "TSV 解析错误文案：内容是空的 / 没有识别到单词；跳过 # 与 // 开头的注释行",
  tsvRs.includes('return Err("内容是空的".to_string());') &&
    tsvRs.includes('return Err("没有识别到单词".to_string());') &&
    tsvRs.includes('line.starts_with(\'#\') || line.starts_with("//")'),
);
check(
  "vocab_apkg_read 手解 ZIP：EOCD → 中央目录 → 本地头，支持 stored(0) 与 deflate(8)，用后删临时文件",
  apkgReadRs.includes("pub(crate) fn zip_read_entry(data: &[u8], name: &str) -> Result<Option<Vec<u8>>, String>") &&
    apkgReadRs.includes('b"PK\\x05\\x06"') &&
    apkgReadRs.includes('b"PK\\x01\\x02"') &&
    apkgReadRs.includes('b"PK\\x03\\x04"') &&
    apkgReadRs.includes("0 => Ok(Some(raw.to_vec()))") &&
    apkgReadRs.includes("8 => {") &&
    apkgReadRs.includes("DeflateDecoder::new(raw)") &&
    apkgReadRs.includes('"kn-apkg-read-{}-{}-{}"') &&
    apkgReadRs.includes("let _ = fs::remove_file(&tmp);"),
);
check(
  "apkg 读取优先 collection.anki2 否则 collection.anki21，rusqlite 读 col.models / notes(mid, flds)",
  apkgReadRs.includes('zip_read_entry(bytes, "collection.anki2")?') &&
    apkgReadRs.includes('zip_read_entry(bytes, "collection.anki21")?') &&
    apkgReadRs.includes('SELECT models FROM col LIMIT 1') &&
    apkgReadRs.includes('SELECT mid, flds FROM notes') &&
    apkgReadRs.includes("rusqlite::Connection::open(&tmp)"),
);
check(
  "模型字段映射：Word/Front/Term/Vocabulary、Meaning/Definition/Trans/Translation/Back、IPA/Phonetic；字段以 \\u{1f} 分",
  apkgReadRs.includes("pub(crate) fn word_from_note(raw_flds: &str, model_fields: &[String]) -> Option<Word>") &&
    apkgReadRs.includes('&["word", "front", "term", "vocabulary"]') &&
    apkgReadRs.includes('"meaning",') &&
    apkgReadRs.includes('"definition",') &&
    apkgReadRs.includes('"trans",') &&
    apkgReadRs.includes('"translation",') &&
    apkgReadRs.includes('"back",') &&
    apkgReadRs.includes('&["ipa", "phonetic", "音标"]') &&
    apkgReadRs.includes("raw.split('\\u{1f}')") &&
    apkgReadRs.includes("fn model_field_maps(models_json: &str)"),
);
check(
  "word_from_fields：去 HTML / <br>、`/.../` 行当 IPA、空词跳过、reps=0 的新卡",
  apkgReadRs.includes("pub(crate) fn word_from_fields(") &&
    apkgReadRs.includes("trimmed.starts_with('/') && trimmed.ends_with('/')") &&
    apkgReadRs.includes("if clean_word.is_empty() {") &&
    apkgReadRs.includes("return None;"),
);
check(
  "三个模块都带 Rust 单测（reverse 3 条 / tsv 4 条 / apkg_read 3 条）",
  (reverseRs.match(/#\[test\]/g) ?? []).length >= 3 &&
    (tsvRs.match(/#\[test\]/g) ?? []).length >= 4 &&
    (apkgReadRs.match(/#\[test\]/g) ?? []).length >= 3 &&
    ["merge_adds_new_words_and_updates_changed_meaning_without_touching_fsrs", "parses_notes_info_both_shapes_and_dedupe", "tsv_rows_use_learned_cards_with_examples_and_paths_normalize"].every((n) => reverseRs.includes(`fn ${n}()`)) &&
    ["render_has_bom_header_and_ten_columns", "parse_reads_header_tsv_and_commas_with_bom", "parse_handles_quotes_newlines_and_plain_lines", "day_of_ms_formats_positive_only"].every((n) => tsvRs.includes(`fn ${n}()`)) &&
    ["reads_back_kn_exported_apkg", "maps_other_models_and_strips_html", "word_from_fields_extracts_ipa_line_and_handles_empty"].every((n) => apkgReadRs.includes(`fn ${n}()`)),
);
check(
  "网络边界：只有 vocab_reverse 的 vocab_anki_pull 通过 reqwest（复用 vocab_anki），TSV 与 apkg 读取模块无任何网络调用",
  reverseRs.includes("vocab_anki::anki_invoke") &&
    !/reqwest|TcpStream|UdpSocket|ureq/.test(reverseRs) &&
    !/reqwest|TcpStream|UdpSocket|https?:\/\/|fetch\(/.test(tsvRs) &&
    !/reqwest|TcpStream|UdpSocket|https?:\/\/|fetch\(/.test(apkgReadRs) &&
    reverseRs.includes("全程只有 `vocab_anki_pull` 一个命令会访问 AnkiConnect 地址"),
);
check(
  "lib.rs 注册三个模块与三个命令（vocab_anki_pull / vocab_anki_import / vocab_anki_tsv_export）",
  libRs.includes("mod vocab_apkg_read;") &&
    libRs.includes("mod vocab_tsv;") &&
    libRs.includes("mod vocab_reverse;") &&
    libRs.includes("vocab_reverse::vocab_anki_pull,") &&
    libRs.includes("vocab_reverse::vocab_anki_import,") &&
    libRs.includes("vocab_reverse::vocab_anki_tsv_export,"),
);
check(
  "Cargo.toml 没有新增 zip / sha1 / uuid / anyhow 依赖，复用 flate2 与 rusqlite",
  !/^\s*(zip|sha1|uuid|anyhow)\s*=/m.test(cargo) && /^\s*flate2\s*=/m.test(cargo) && /^\s*rusqlite\s*=/m.test(cargo),
);
check(
  "vocab.rs / vocab_anki.rs 只把既有辅助函数扩为 pub(crate)，供反向模块复用",
  vocabRs.includes("pub(crate) const MAX_IMPORT_WORDS: usize = 20_000;") &&
    vocabRs.includes("pub(crate) static VOCAB_LOCK: Mutex<()> = Mutex::new(());") &&
    vocabRs.includes("pub(crate) fn write_state_raw(state: &VocabState) -> Result<(), String>") &&
    vocabRs.includes("pub(crate) fn today_str() -> String") &&
    vocabRs.includes("pub(crate) fn safe_book_id(raw: &str) -> String") &&
    vocabRs.includes("pub(crate) fn refresh_day(state: &mut VocabState, now_day: &str) -> bool") &&
    ankiRs.includes("pub(crate) fn anki_client()") &&
    ankiRs.includes("pub(crate) async fn anki_invoke("),
);

/* ── 前端接线 ── */
check(
  "lib/vocab.ts：AnkiPullResult / AnkiFileImportResult / TsvExportResult 与三个 invoke 函数",
  vocabTs.includes("export interface AnkiPullResult") &&
    vocabTs.includes("export interface AnkiFileImportResult") &&
    vocabTs.includes("export interface TsvExportResult") &&
    vocabTs.includes("export function vocabAnkiPull(url?: string | null, deck?: string | null): Promise<AnkiPullResult>") &&
    vocabTs.includes('invoke<AnkiPullResult>("vocab_anki_pull"') &&
    vocabTs.includes("export function vocabAnkiImport(path: string, name?: string | null): Promise<AnkiFileImportResult>") &&
    vocabTs.includes('invoke<AnkiFileImportResult>("vocab_anki_import"') &&
    vocabTs.includes("export function vocabAnkiTsvExport(path: string): Promise<TsvExportResult>") &&
    vocabTs.includes('invoke<TsvExportResult>("vocab_anki_tsv_export", { path })'),
);
check(
  "VocabWindow：管理面板有「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」按钮",
  vocabWindow.includes("onClick={() => void pullAnki()}") &&
    vocabWindow.includes("onClick={() => void exportAnkiTsv()}") &&
    vocabWindow.includes("onClick={() => void pickAnkiFile()}") &&
    vocabWindow.includes("从 Anki 导入") &&
    vocabWindow.includes("导出 TSV") &&
    vocabWindow.includes("导入 .apkg / TSV") &&
    vocabWindow.includes("const pullAnki = async () => {") &&
    vocabWindow.includes("const exportAnkiTsv = async () => {") &&
    vocabWindow.includes("const pickAnkiFile = async () => {"),
);
check(
  "从 Anki 导入：成功回显「已从 Anki 导入到「Anki 导入」：新增 N 个，更新 M 个（共 T 个）」；无笔记时提示先在 Anki 里添加或同步",
  vocabWindow.includes("已从 Anki 导入到「Anki 导入」：新增 ${result.added} 个，更新 ${result.updated} 个（共 ${result.total} 个）") &&
    vocabWindow.includes("里还没有笔记，先在 Anki 里添加或同步后再导入") &&
    vocabWindow.includes("const result = await vocabAnkiPull(ankiUrl.trim(), ankiDeck.trim());"),
);
check(
  "导出 TSV：保存对话框默认 KN-生词表.tsv / tsv 过滤、结果行 #kn-vocab-tsv-message 回显条数 / 字节 / 路径",
  vocabWindow.includes('title: "导出 TSV 词表"') &&
    vocabWindow.includes('defaultPath: "KN-生词表.tsv"') &&
    vocabWindow.includes('filters: [{ name: "TSV 词表", extensions: ["tsv"] }]') &&
    vocabWindow.includes("const result = await vocabAnkiTsvExport(target);") &&
    vocabWindow.includes('id="kn-vocab-tsv-message"') &&
    vocabWindow.includes("已导出 TSV 词表（{tsvExportMessage.rows} 个词，{tsvExportMessage.bytes} 字节）到"),
);
check(
  "导入 .apkg / TSV：打开对话框（apkg/tsv/csv/txt 过滤）、取消不调用导入、结果行 #kn-vocab-tsv-import-message",
  vocabWindow.includes('title: "选择要导入的文件（.apkg / .tsv / .csv）"') &&
    vocabWindow.includes('extensions: ["apkg", "tsv", "csv", "txt"]') &&
    vocabWindow.includes("if (!picked || Array.isArray(picked)) return;") &&
    vocabWindow.includes("const result = await vocabAnkiImport(picked);") &&
    vocabWindow.includes('id="kn-vocab-tsv-import-message"') &&
    vocabWindow.includes('已从${result.source === "apkg" ? " .apkg 牌组包" : " TSV 词表"}导入「${result.book}」，共 ${result.rows} 个词'),
);
check(
  "VocabWindow 提示说明：从 Anki 导入合并到「Anki 导入」词本且 FSRS 不变；TSV 导出/导入不访问网络",
  vocabWindow.includes("点「从 Anki 导入」会把牌组里的笔记拉回来合并到「Anki 导入」词本（已学词的 FSRS 进度不变）") &&
    vocabWindow.includes("「导出 TSV」把已学词写成 10 列词表，「导入 .apkg / TSV」读取本机文件另建词本，这两种都不访问网络"),
);
check(
  "VocabWindow 与 lib/vocab.ts 仍没有任何网络请求（走 Rust 命令）",
  !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabWindow) &&
    !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabTs),
);
check(
  "saveDialog.ts 提供可替换的 pickOpenPath / setOpenFile（默认走 plugin-dialog open）",
  saveDialog.includes("export function setOpenFile(") &&
    saveDialog.includes("export function pickOpenPath(options?: OpenDialogOptions)") &&
    saveDialog.includes('import {\n  open as openDialog,') &&
    saveDialog.includes("openFile = fn ?? ((options) => openDialog(options));"),
);
check(
  "小窗验收钩子 __knVocab 暴露 setOpenFile / pullAnki / importAnki / tsvExport 并在卸载时还原",
  vocabWindow.includes("setOpenFile: (path) => {") &&
    vocabWindow.includes("pullAnki: (url, deck) => vocabAnkiPull(url, deck ?? null)") &&
    vocabWindow.includes("importAnki: (path, name) => vocabAnkiImport(path, name ?? null)") &&
    vocabWindow.includes("tsvExport: (path) => vocabAnkiTsvExport(path)") &&
    vocabWindow.includes("setOpenFile(null);"),
);

/* ── 文档 ── */
check(
  "PLAN.md 有 §131 并修订 §122/§125 旧边界（不再说不做反向导入 / TSV）",
  /^## 130\./m.test(plan) &&
    plan.includes("见 §131") &&
    !plan.includes("不做自动推送或 Anki → KN 反向导入") &&
    !plan.includes("只导出、不做 Anki → KN 反向导入与 TSV"),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

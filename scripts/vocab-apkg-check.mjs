// 生词导出 Anki 牌组包（.apkg，PLAN §125）纯计算自检：Rust schema 11 SQLite + 手写 ZIP、
// 固定 id / 字段 / 校验值、命令接线、前端管理面板按钮与「纯本机写文件、零网络」边界。
// 不启动窗口、不联网。
// 用法：node scripts/vocab-apkg-check.mjs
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

const apkgRs = exists("src-tauri/src/vocab_apkg.rs") ? read("src-tauri/src/vocab_apkg.rs") : "";
const libRs = read("src-tauri/src/lib.rs");
const vocabTs = read("src/lib/vocab.ts");
const vocabWindow = read("src/components/VocabWindow.tsx");
const saveDialog = read("src/lib/saveDialog.ts");
const controller = read("src/app/controller.ts");
const cargo = read("src-tauri/Cargo.toml");

/* ── Rust 模块与格式 ── */
check("vocab_apkg.rs 存在，模块头标 PLAN §125 并注明直接改编 Sip anki.rs", apkgRs.includes("PLAN §125") && apkgRs.includes("ext/subcast-core/src/anki.rs"));
check(
  "固定 id 沿用 Sip：模型 1731900000101 / 牌组 1731900000202 / 标签 kn-vocab",
  apkgRs.includes("const APKG_MODEL_ID: i64 = 1_731_900_000_101;") &&
    apkgRs.includes("const APKG_DECK_ID: i64 = 1_731_900_000_202;") &&
    apkgRs.includes('const APKG_TAG: &str = "kn-vocab";'),
);
check(
  "模型字段 Word / Meaning / Context，模板与 CSS 在文件内定义",
  apkgRs.includes('let fields: Vec<_> = ["Word", "Meaning", "Context"]') &&
    apkgRs.includes('"name": "Recognize", "ord": 0, "qfmt": FRONT, "afmt": BACK') &&
    apkgRs.includes('const FRONT: &str = r#"<div class="word">{{Word}}</div>"#;') &&
    apkgRs.includes("{{Meaning}}") &&
    apkgRs.includes("{{Context}}") &&
    apkgRs.includes("const CSS: &str = "),
);
check(
  "schema 11 SQLite：col 写入 ver 11 与 models / decks / dconf JSON",
  apkgRs.includes("const SCHEMA: &str = ") &&
    apkgRs.includes("CREATE TABLE col (") &&
    apkgRs.includes("CREATE TABLE notes (") &&
    apkgRs.includes("CREATE TABLE cards (") &&
    apkgRs.includes("INSERT INTO col VALUES (1,?1,?2,?2,11,0,0,0,?3,?4,?5,?6,'{}')") &&
    apkgRs.includes("conf.to_string(),") &&
    apkgRs.includes("models.to_string(),") &&
    apkgRs.includes("decks.to_string(),") &&
    apkgRs.includes("dconf.to_string()"),
);
check(
  "ZIP 手写：local / central / EOCD 签名、DEFLATE(8)、UTF-8 标志 0x0800",
  apkgRs.includes("0x0403_4b50u32") &&
    apkgRs.includes("0x0201_4b50u32") &&
    apkgRs.includes("0x0605_4b50u32") &&
    apkgRs.includes("let method: u16 = 8;") &&
    apkgRs.includes("let flags: u16 = 0x0800;"),
);
check(
  "包内只有 collection.anki2 与 media（{}）两个条目",
  apkgRs.includes('let media = b"{}".to_vec();') &&
    apkgRs.includes('build_zip(&[("collection.anki2", &db_bytes), ("media", &media)])'),
);
check(
  "SHA-1 / CRC32 / strip_html 自实现，csum 取 SHA-1 前 4 字节大端",
  apkgRs.includes("fn sha1(data: &[u8]) -> [u8; 20]") &&
    apkgRs.includes("fn crc32(data: &[u8]) -> u32") &&
    apkgRs.includes("pub fn strip_html(s: &str) -> String") &&
    apkgRs.includes("i64::from(u32::from_be_bytes([h[0], h[1], h[2], h[3]]))") &&
    apkgRs.includes("pub fn checksum(first: &str) -> i64"),
);
check(
  "笔记行：guid kn-vocab:<小写词>、mid、标签 kn-vocab、字段以 \\u001f 拼接、sfld / csum",
  apkgRs.includes('let guid = format!("kn-vocab:{}", word.trim().to_lowercase());') &&
    apkgRs.includes('format!(" {APKG_TAG} ")') &&
    apkgRs.includes("strip_html(word),") &&
    apkgRs.includes("checksum(word)") &&
    apkgRs.includes('let fields = [word, meaning, context]') &&
    apkgRs.includes('join("\\u{1f}")'),
);
check(
  "卡片行：did 为固定牌组、ord 0、type 0、queue 0、due 递增",
  apkgRs.includes('"INSERT INTO cards VALUES (?1,?2,?3,0,?4,-1,0,0,?5,0,0,0,0,0,0,0,0,\'\')"') &&
    apkgRs.includes("APKG_DECK_ID, now, i as i64 + 1"),
);
check(
  "build_apkg_bytes 在临时目录建库、用后清理并读回字节",
  apkgRs.includes("pub fn build_apkg_bytes(notes: &[AnkiNote], deck: &str, now_ms_value: i64) -> Result<Vec<u8>, String>") &&
    apkgRs.includes("std::env::temp_dir().join(") &&
    apkgRs.includes("let _ = fs::remove_dir_all(&work);") &&
    apkgRs.includes("let db_bytes = fs::read(&db_path)"),
);
check(
  "normalize_apkg_path：去空白、空路径报错、缺 .apkg 后缀自动补上（大小写不敏感）",
  apkgRs.includes("pub fn normalize_apkg_path(path: &str) -> Result<String, String>") &&
    apkgRs.includes('return Err("请选择 .apkg 的保存位置".to_string());') &&
    apkgRs.includes('if lower.ends_with(".apkg")') &&
    apkgRs.includes('Ok(format!("{trimmed}.apkg"))'),
);
check(
  "export_anki_apkg：复用 resolve_anki_config / build_anki_notes、空词库报错、建目录后写文件",
  apkgRs.includes("pub fn export_anki_apkg(") &&
    apkgRs.includes("vocab_anki::resolve_anki_config(None, deck, state)") &&
    apkgRs.includes("vocab_anki::build_anki_notes(&state.cards, &deck)") &&
    apkgRs.includes('return Err("词库里还没有生词卡片，先学几个词再导出".to_string());') &&
    apkgRs.includes("fs::create_dir_all(parent)") &&
    apkgRs.includes('fs::write(out, &bytes).map_err(|e| format!("写入 .apkg 文件失败（{}）：{e}", out.display()))?;'),
);
check(
  "Tauri 命令 vocab_anki_export(path, deck) 读本机词库状态并导出",
  apkgRs.includes("#[tauri::command]") &&
    apkgRs.includes("pub fn vocab_anki_export(path: String, deck: Option<String>) -> Result<AnkiExportResult, String>") &&
    apkgRs.includes("let state = vocab::read_state_raw();") &&
    apkgRs.includes("export_anki_apkg(&path, deck.as_deref(), &state)"),
);
check(
  "AnkiExportResult 序列化为 camelCase：ok / path / deck / notes / bytes",
  apkgRs.includes('#[serde(rename_all = "camelCase")]') &&
    apkgRs.includes("pub struct AnkiExportResult") &&
    apkgRs.includes("pub ok: bool,") &&
    apkgRs.includes("pub path: String,") &&
    apkgRs.includes("pub deck: String,") &&
    apkgRs.includes("pub notes: usize,") &&
    apkgRs.includes("pub bytes: usize,"),
);
check(
  "vocab_apkg.rs 带 3 条 Rust 单测（向量 / 包结构 / 落盘与错误）",
  (apkgRs.match(/#\[test\]/g) ?? []).length >= 3 &&
    [
      "sha1_crc32_and_strip_html_vectors",
      "package_is_schema_11_with_notes_cards_and_media",
      "export_writes_file_appends_extension_and_rejects_empty_deck",
    ].every((name) => apkgRs.includes(`fn ${name}()`)),
);
check("vocab_apkg.rs 没有任何网络调用", !/reqwest|TcpStream|UdpSocket|https?:\/\/|fetch\(/.test(apkgRs));
check("lib.rs 注册 mod vocab_apkg 与 vocab_apkg::vocab_anki_export", libRs.includes("mod vocab_apkg;") && libRs.includes("vocab_apkg::vocab_anki_export,"));
check(
  "Cargo.toml 没有为 .apkg 新增 zip / sha1 / uuid 依赖，复用 flate2 与 rusqlite",
  !/^\s*(zip|sha1|uuid|anyhow)\s*=/m.test(cargo) && /^\s*flate2\s*=/m.test(cargo) && /^\s*rusqlite\s*=/m.test(cargo),
);

/* ── 前端接线 ── */
check(
  "lib/vocab.ts：AnkiExportResult 与 vocabAnkiExport(path, deck) 调 vocab_anki_export",
  vocabTs.includes("export interface AnkiExportResult") &&
    vocabTs.includes("ok: boolean;") &&
    vocabTs.includes("path: string;") &&
    vocabTs.includes("deck: string;") &&
    vocabTs.includes("notes: number;") &&
    vocabTs.includes("bytes: number;") &&
    vocabTs.includes("export function vocabAnkiExport(path: string, deck?: string | null): Promise<AnkiExportResult>") &&
    vocabTs.includes('invoke<AnkiExportResult>("vocab_anki_export"') &&
    vocabTs.includes("deck: deck ?? null,"),
);
check(
  "VocabWindow：管理面板有「导出 .apkg 牌组包」按钮、保存对话框（默认 KN-生词本.apkg / apkg 过滤）、结果行",
  vocabWindow.includes("const exportAnkiApkg = async () => {") &&
    vocabWindow.includes("const target = await pickSavePath({") &&
    vocabWindow.includes('title: "导出 Anki 牌组包"') &&
    vocabWindow.includes('defaultPath: "KN-生词本.apkg"') &&
    vocabWindow.includes('filters: [{ name: "Anki 牌组包", extensions: ["apkg"] }]') &&
    vocabWindow.includes("if (!target) return;") &&
    vocabWindow.includes("const result = await vocabAnkiExport(target, ankiDeck.trim());") &&
    vocabWindow.includes("导出 .apkg 牌组包") &&
    vocabWindow.includes('id="kn-vocab-anki-export-message"') &&
    vocabWindow.includes("已导出 Anki 牌组包（牌组「") &&
    vocabWindow.includes("条笔记，") &&
    vocabWindow.includes("不需要 Anki 桌面端正在运行"),
);
check(
  "VocabWindow 提示说明 .apkg 导出不需要 Anki 桌面端在运行、不访问网络",
  vocabWindow.includes("点「导出 .apkg 牌组包」把全部生词写成本机 Anki 牌组包文件，再在 Anki 里导入（不需要 Anki 桌面端正在运行，也不访问网络）"),
);
check(
  "VocabWindow 与 lib/vocab.ts 仍没有任何网络请求（默认地址由 Rust 提供）",
  !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabWindow) &&
    !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabTs),
);
check("saveDialog.ts 提供可替换的 pickSavePath / setSaveFile", saveDialog.includes("export function pickSavePath(") && saveDialog.includes("export function setSaveFile("));
check(
  "小窗验收钩子 __knVocab 只替换保存对话框与直调导出",
  vocabWindow.includes("__knVocab") &&
    vocabWindow.includes("setSaveFile(path == null ? null : () => Promise.resolve(path))") &&
    vocabWindow.includes("exportApkg: (path, deck) => vocabAnkiExport(path, deck ?? null)"),
);
check(
  "controller.ts 调试口 ankiExport 接线到 vocabAnkiExport",
  controller.includes("ankiExport: (path, deck) => vocab.vocabAnkiExport(path, deck),"),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

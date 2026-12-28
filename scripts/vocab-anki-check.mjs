// 生词本同步到 Anki（PLAN §122）纯计算自检：Rust AnkiConnect 客户端、设置字段、命令接线、
// 前端管理面板与「学习仍然离线」边界。不启动窗口、不联网。
// 用法：node scripts/vocab-anki-check.mjs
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

const ankiRs = exists("src-tauri/src/vocab_anki.rs") ? read("src-tauri/src/vocab_anki.rs") : "";
const vocabRs = read("src-tauri/src/vocab.rs");
const libRs = read("src-tauri/src/lib.rs");
const vocabTs = read("src/lib/vocab.ts");
const vocabWindow = read("src/components/VocabWindow.tsx");
const cargo = read("src-tauri/Cargo.toml");

check("vocab_anki.rs 存在", ankiRs.length > 0);
check(
  "默认 AnkiConnect 地址 / 牌组 / 模型 / 标签",
  ankiRs.includes('ANKI_DEFAULT_URL: &str = "http://127.0.0.1:8765"') &&
    ankiRs.includes('ANKI_DEFAULT_DECK: &str = "KN · 生词本"') &&
    ankiRs.includes('ANKI_MODEL: &str = "KN Vocabulary"') &&
    ankiRs.includes('ANKI_TAG: &str = "kn-vocab"'),
);
check(
  "AnkiConnect 动作齐全：version / createDeck / modelNames / createModel / canAddNotes / addNotes",
  ["version", "createDeck", "modelNames", "createModel", "canAddNotes", "addNotes"].every((action) =>
    ankiRs.includes(`"${action}"`),
  ),
);
check("请求体带 version: 6 与 action / params", ankiRs.includes('json!({ "action": action, "version": 6, "params": params })'));
check(
  "笔记字段 Word / Meaning / Context 与模型定义",
  ankiRs.includes('rename = "Word"') &&
    ankiRs.includes('rename = "Meaning"') &&
    ankiRs.includes('rename = "Context"') &&
    ankiRs.includes('"inOrderFields": ["Word", "Meaning", "Context"]') &&
    ankiRs.includes("{{Word}}") &&
    ankiRs.includes("{{Meaning}}") &&
    ankiRs.includes("{{Context}}"),
);
check(
  "笔记选项：不允许重复、按牌组去重、带 kn-vocab 标签",
  ankiRs.includes("allow_duplicate: false") &&
    ankiRs.includes('duplicate_scope: "deck"') &&
    ankiRs.includes("tags: vec![ANKI_TAG.to_string()]"),
);
check(
  "Meaning 附音标、Context 取首条真人例句",
  ankiRs.includes("vocab::vocab_examples(word.to_string())") &&
    ankiRs.includes(".map(|e| e.en)") &&
    ankiRs.includes("meaning.push('/')"),
);
check(
  "错误文案：连接失败提示 Anki 桌面端与插件 2055492159，HTTP 状态与 AnkiConnect error 分别报",
  ankiRs.includes("无法连接本机 AnkiConnect（{url}），请确认 Anki 桌面端已打开且已安装插件 2055492159") &&
    ankiRs.includes('format!("AnkiConnect HTTP {}", resp.status())') &&
    ankiRs.includes('format!("AnkiConnect 错误：{err}")'),
);
check("请求超时 12 秒", ankiRs.includes("const ANKI_TIMEOUT_SECS: u64 = 12") && ankiRs.includes("Duration::from_secs(ANKI_TIMEOUT_SECS)"));
check(
  "命令 vocab_anki_sync(url, deck, test_only) 返回 Result<AnkiSyncResult, String>",
  ankiRs.includes("#[tauri::command]") &&
    ankiRs.includes("pub async fn vocab_anki_sync(") &&
    ankiRs.includes("url: Option<String>,") &&
    ankiRs.includes("deck: Option<String>,") &&
    ankiRs.includes("test_only: Option<bool>,") &&
    ankiRs.includes("Result<AnkiSyncResult, String>"),
);
check(
  "test_only 只调 version；同步先 ensure_anki_model 再 canAddNotes 过滤后 addNotes",
  ankiRs.includes('anki_invoke(&client, &url, "version", json!({})).await?') &&
    ankiRs.includes("ensure_anki_model(&client, &url, &deck).await?") &&
    ankiRs.includes("filter_addable(&notes, &allowed)") &&
    ankiRs.includes('anki_invoke(&client, &url, "addNotes", json!({ "notes": &fresh })).await?'),
);
check(
  "配置优先级：请求参数 > 本机设置 > 默认值",
  ankiRs.includes("pub fn resolve_anki_config(") &&
    ankiRs.includes("state.settings.anki_url") &&
    ankiRs.includes("state.settings.anki_deck") &&
    ankiRs.includes("unwrap_or_else(|| ANKI_DEFAULT_URL.to_string())") &&
    ankiRs.includes("unwrap_or_else(|| ANKI_DEFAULT_DECK.to_string())"),
);
check(
  "vocab_anki.rs 带 6 条 Rust 单测",
  (ankiRs.match(/#\[test\]/g) ?? []).length >= 6 &&
    [
      "builds_notes_with_meaning_ipa_and_first_example",
      "model_definition_has_three_fields_and_template",
      "parses_anki_response_and_surfaces_error",
      "filters_addable_notes_by_allowed_flags",
      "resolves_config_with_payload_then_state_then_default",
      "request_uses_version_6_and_action",
    ].every((name) => ankiRs.includes(`fn ${name}()`)),
);
check(
  "vocab.rs 设置含 anki_url / anki_deck，默认值来自 vocab_anki，保存走 save_anki_config",
  vocabRs.includes("pub anki_url: String,") &&
    vocabRs.includes("pub anki_deck: String,") &&
    vocabRs.includes("anki_url: crate::vocab_anki::default_anki_url(),") &&
    vocabRs.includes("anki_deck: crate::vocab_anki::default_anki_deck(),") &&
    vocabRs.includes("pub(crate) fn save_anki_config(url: &str, deck: &str)") &&
    vocabRs.includes("state.settings.anki_url = url.trim().to_string();") &&
    vocabRs.includes("state.settings.anki_deck = deck.trim().to_string();"),
);
check(
  "vocab_set_settings 新增 anki_url / anki_deck 参数",
  /pub fn vocab_set_settings\([\s\S]*?anki_url: Option<String>,[\s\S]*?anki_deck: Option<String>,[\s\S]*?\) -> Result<VocabSnapshot, String>/.test(vocabRs) &&
    vocabRs.includes("if let Some(url) = anki_url {") &&
    vocabRs.includes("if let Some(deck) = anki_deck {"),
);
check("vocab.rs 仍然没有任何网络调用（网络代码只在 vocab_anki.rs）", !/reqwest|ureq|TcpStream|UdpSocket|http:\/\/|https:\/\/|fetch\(/.test(vocabRs));
check("lib.rs 注册 mod vocab_anki 与 vocab_anki::vocab_anki_sync", libRs.includes("mod vocab_anki;") && libRs.includes("vocab_anki::vocab_anki_sync,"));
check("Cargo.toml 没有为 Anki 新增依赖（复用 reqwest）", !/anki/i.test(cargo));
check(
  "lib/vocab.ts：VocabSettings 含 ankiUrl / ankiDeck，AnkiSyncResult 与 vocabAnkiSync 接线",
  vocabTs.includes("ankiUrl: string;") &&
    vocabTs.includes("ankiDeck: string;") &&
    vocabTs.includes("export interface AnkiSyncResult") &&
    vocabTs.includes("export function vocabAnkiSync(") &&
    vocabTs.includes('invoke<AnkiSyncResult>("vocab_anki_sync"') &&
    vocabTs.includes("testOnly,") &&
    vocabTs.includes("ankiUrl: ankiUrl ?? null,") &&
    vocabTs.includes("ankiDeck: ankiDeck ?? null,"),
);
check(
  "VocabWindow 管理面板有 Anki 区：地址 / 牌组 / 测试连接 / 同步生词到 Anki / 状态行",
  vocabWindow.includes("vocabAnkiSync") &&
    vocabWindow.includes('aria-label="AnkiConnect 地址"') &&
    vocabWindow.includes('aria-label="Anki 牌组"') &&
    vocabWindow.includes("测试连接") &&
    vocabWindow.includes("同步生词到 Anki") &&
    vocabWindow.includes("已连接 AnkiConnect") &&
    vocabWindow.includes("已同步到 Anki 牌组") &&
    vocabWindow.includes("role=\"status\"") &&
    vocabWindow.includes("2055492159") &&
    vocabWindow.includes("Word / Meaning / Context"),
);
check(
  "VocabWindow 与 lib/vocab.ts 没有任何网络请求（默认地址由 Rust 提供）",
  !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabWindow) &&
    !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabTs),
);
check(
  "VocabWindow 底部文案说明生词可手动同步到 Anki",
  vocabWindow.includes("纯本地离线 · 生词可手动同步到 Anki"),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

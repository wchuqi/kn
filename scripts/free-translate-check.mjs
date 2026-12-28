// 免费翻译端点（PLAN §126）纯计算自检：Rust 侧六个免费引擎的协议 / 回退顺序 / 冷却 /
// 命令接线、前端引擎选择与免费分支，以及「不走写作模型、不沿用 Sip 私有中转」的边界。
// 不启动窗口、不联网、不依赖构建。用法：node scripts/free-translate-check.mjs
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

const translateRs = exists("src-tauri/src/translate.rs") ? read("src-tauri/src/translate.rs") : "";
const libRs = read("src-tauri/src/lib.rs");
const cargo = read("src-tauri/Cargo.toml");
const bridgeTs = read("src/lib/bridge.ts");
const aiTs = read("src/lib/ai.ts");
const controller = read("src/app/controller.ts");
const dialog = read("src/components/AiSettingsDialog.tsx");

check("translate.rs 存在", translateRs.length > 0);
check(
  "文件头标注改编自 Sip 三个源文件（translate.rs / translate_bilibili.rs / translation_parts.rs）",
  translateRs.includes("ext/subcast-core/src/translate.rs") &&
    translateRs.includes("ext/subcast-core/src/translate_bilibili.rs") &&
    translateRs.includes("ext/subcast-core/src/translation_parts.rs") &&
    translateRs.includes("PLAN §126"),
);
const translateCode = translateRs
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");
check("不沿用 Sip 私有中转（代码里不出现 elon.qiaomu.ai / qiaomu.ai，仅文件头注释可提）", !/qiaomu\.ai|elon\./i.test(translateCode));
check(
  "六个免费引擎 id 与解析别名齐全（bilibili / microsoft / google / google2 / yandex / deepl）",
  ['"bilibili" | "bili" | "index-translate"', '"microsoft" | "bing" | "edge"', '"google" =>', '"google2" =>', '"yandex" | "yandexfree"', '"deepl" | "deeplfree"'].every(
    (needle) => translateRs.includes(needle),
  ) && translateRs.includes('pub fn parse(s: &str) -> Self') && translateRs.includes('_ => Self::Auto'),
);
check(
  "Auto 回退顺序：bilibili → microsoft → google2 → google → yandex → deepl",
  /FreeEngine::Auto => &\[[\s\S]*?FreeEngine::Bilibili,[\s\S]*?FreeEngine::Microsoft,[\s\S]*?FreeEngine::Google2,[\s\S]*?FreeEngine::Google,[\s\S]*?FreeEngine::Yandex,[\s\S]*?FreeEngine::Deepl,/.test(translateRs),
);
check(
  "六个端点都有 KN_FREE_TRANSLATE_*_URL 环境变量覆盖",
  ["BILIBILI", "MICROSOFT", "GOOGLE", "GOOGLE2", "YANDEX", "DEEPL"].every((name) =>
    translateRs.includes(`KN_FREE_TRANSLATE_${name}_URL`),
  ) && translateRs.includes("fn endpoint_url(env_var: &str, default_url: &str) -> String"),
);
check(
  "冷却 300 秒：失败标记、冷却中跳过备选、显式首选仍尝试",
  translateRs.includes("const COOLDOWN_TTL: Duration = Duration::from_secs(300)") &&
    translateRs.includes("fn mark_endpoint_failed(key: &'static str)") &&
    translateRs.includes("fn is_endpoint_cooled_down(key: &'static str) -> bool") &&
    translateRs.includes("let explicit = idx == 0 && engine != FreeEngine::Auto;") &&
    /if !explicit \{[\s\S]*?if is_endpoint_cooled_down\(key\) \{\s*continue;/.test(translateRs),
);
check(
  "命令 free_translate(texts, target, engine) 返回 Result<FreeTranslateResult, String>",
  translateRs.includes("#[tauri::command]") &&
    translateRs.includes("pub async fn free_translate(") &&
    translateRs.includes("texts: Vec<String>,") &&
    translateRs.includes("target: String,") &&
    translateRs.includes("engine: Option<String>,") &&
    translateRs.includes("Result<FreeTranslateResult, String>") &&
    translateRs.includes("缺少翻译目标语言"),
);
check(
  "Google 直连：client=gtx / sl=auto / dt=t / tl 与表单 q，解析 v[0][] 与 v[2]",
  translateRs.includes('"https://translate.googleapis.com/translate_a/single"') &&
    translateRs.includes('.query(&[("client", "gtx"), ("sl", "auto"), ("dt", "t"), ("tl", tl)])') &&
    translateRs.includes('.form(&[("q", text)])') &&
    translateRs.includes("fn parse_google_gtx(v: &Value) -> Option<(String, String)>") &&
    translateRs.includes('v.get(2).and_then(Value::as_str)'),
);
check(
  "微软批量：JSON 数组请求 + zh-Hans 映射 + 译文数组与 detectedLanguage 解析",
  translateRs.includes('"https://edge.microsoft.com/translate/translatetext"') &&
    translateRs.includes('"zh-CN" | "zh" | "zh-Hans" => "zh-Hans"') &&
    translateRs.includes('.json(&lines)') &&
    translateRs.includes('item["translations"]') &&
    translateRs.includes('item["detectedLanguage"]["language"]'),
);
check(
  "Google2：json+protobuf 头 + X-Goog-API-Key + [[lines, auto, tl], wt_lib] 请求体",
  translateRs.includes('"https://translate-pa.googleapis.com/v1/translateHtml"') &&
    translateRs.includes('.header("Content-Type", "application/json+protobuf")') &&
    translateRs.includes('.header("X-Goog-API-Key", google2_key())') &&
    translateRs.includes('json!([[lines, "auto", tl], "wt_lib"])') &&
    translateRs.includes('data.get(1).and_then(Value::as_array)'),
);
check(
  "Yandex：query 参数 id/srv/source_lang/target_lang/text，解析 text[0] 与 lang",
  translateRs.includes('"https://translate.yandex.net/api/v1/tr.json/translate"') &&
    translateRs.includes('("id", id.as_str())') &&
    translateRs.includes('("srv", "android")') &&
    translateRs.includes('("text", text)') &&
    translateRs.includes('data["text"]'),
);
check(
  "DeepL：JSON-RPC LMT_handle_texts（timestamp 取整规则）与 result.texts[0].text",
  translateRs.includes('"https://www2.deepl.com/jsonrpc"') &&
    translateRs.includes('"method": "LMT_handle_texts"') &&
    translateRs.includes('"texts": [{ "text": text, "requestAlternatives": 1 }]') &&
    translateRs.includes('data["result"]["texts"]'),
);
check(
  "哔哩哔哩 Index：模型名 / max_tokens / finish_reason 长度截断报错 / 批量 JSON translations 解析",
  translateRs.includes('"https://index-translate.bilibili.com/v1/chat/completions"') &&
    translateRs.includes('const BILIBILI_TRANSLATE_MODEL: &str = "Index-Translate-35B-A3B"') &&
    translateRs.includes('"max_tokens": INDEX_TRANSLATE_OUTPUT_LIMIT') &&
    translateRs.includes('Some("length" | "max_tokens")') &&
    translateRs.includes("B 站翻译达到输出上限，译文不完整") &&
    translateRs.includes("fn parse_bilibili_translations_json(raw: &str, expected: usize) -> Option<Vec<String>>") &&
    translateRs.includes("B 站免费翻译批量 JSON 格式不匹配"),
);
check(
  "各引擎失败错误文案（连接失败 / 返回状态 / 格式异常）与兜底「翻译失败，请检查网络或代理设置」",
  translateRs.includes("谷歌翻译连接失败：{e}") &&
    translateRs.includes("微软翻译连接失败：{e}") &&
    translateRs.includes("Google2 翻译连接失败：{e}") &&
    translateRs.includes("Yandex 翻译连接失败：{e}") &&
    translateRs.includes("DeepL 免费翻译连接失败：{e}") &&
    translateRs.includes("B 站免费翻译连接失败：{e}") &&
    translateRs.includes("翻译失败，请检查网络或代理设置") &&
    translateRs.includes("翻译返回为空"),
);
check(
  "translate.rs 带 9 条 Rust 单测（含分片、锚点解析、引擎解析、冷却、语言映射）",
  (translateRs.match(/#\[test\]/g) ?? []).length >= 9 &&
    [
      "long_paragraphs_preserve_all_characters_and_fail_as_one_unit",
      "breaks_between_sentences_and_restores_blank_subtitle_positions",
      "balances_small_unbroken_tails_and_rejects_empty_translations",
      "dense_subtitle_batches_respect_both_limits_and_keep_order",
      "chunking",
      "anchored_parsing_recovers_merged_and_cjk_brackets",
      "engine_parsing_supports_all_free_engines",
      "cooldown_marks_skips_and_clears",
      "language_maps_match_sip",
    ].every((name) => translateRs.includes(`fn ${name}()`)),
);
check("lib.rs 注册 mod translate 与 translate::free_translate 命令", libRs.includes("mod translate;") && libRs.includes("translate::free_translate,"));
const cargoDeps = (cargo.match(/^\[dependencies\][\s\S]*?(?=^\[)/m) ?? [""])[0];
check(
  "Cargo.toml 没有为免费翻译新增依赖，复用 reqwest 的 json / query / form 特性",
  /reqwest = .*features = \[[^\]]*"json"[^\]]*"query"[^\]]*"form"/.test(cargo) &&
    !/^\s*(translate|sip|bilibili)\s*=/im.test(cargoDeps),
);
check(
  "bridge.ts：FreeTranslateResult 与 freeTranslate invoke(\"free_translate\", { texts, target, engine ?? null })",
  bridgeTs.includes("export interface FreeTranslateResult {") &&
    bridgeTs.includes("export function freeTranslate(") &&
    bridgeTs.includes('invoke<FreeTranslateResult>("free_translate", { texts, target, engine: engine ?? null })'),
);
check(
  "ai.ts：8 个引擎选项（含写作模型 ai），默认 ai，非法值回落 ai",
  aiTs.includes('{ id: "ai", label: "写作模型（AI 设置）" }') &&
    aiTs.includes('{ id: "auto", label: "免费翻译 · 自动回退" }') &&
    aiTs.includes('{ id: "bilibili", label: "免费翻译 · 哔哩哔哩 Index" }') &&
    aiTs.includes('{ id: "microsoft", label: "免费翻译 · 微软" }') &&
    aiTs.includes('{ id: "google2", label: "免费翻译 · Google2" }') &&
    aiTs.includes('{ id: "google", label: "免费翻译 · 谷歌" }') &&
    aiTs.includes('{ id: "yandex", label: "免费翻译 · Yandex" }') &&
    aiTs.includes('{ id: "deepl", label: "免费翻译 · DeepL" }') &&
    aiTs.includes('export const DEFAULT_TRANSLATE_ENGINE: TranslateEngineId = "ai";') &&
    aiTs.includes("export function parseTranslateEngine(value: unknown): TranslateEngineId"),
);
check(
  "AI 设置对话框：翻译引擎下拉 #kn-ai-translate-engine，文案说明免费端点会发到服务商、失败回退、冷却 300 秒",
  dialog.includes('data-kind="translate"') &&
    dialog.includes('id="kn-ai-translate-engine"') &&
    dialog.includes('aria-label="翻译引擎"') &&
    dialog.includes("FREE_TRANSLATE_ENGINES.map") &&
    dialog.includes("失败时自动换下一个") &&
    dialog.includes("冷却 300 秒") &&
    dialog.includes("免费端点会把要翻译的文字发到对应服务商") &&
    dialog.includes("translateEngine: form.translateEngine,"),
);
check(
  "controller：段落双语在引擎非 ai 时走 freeTranslateParagraphs（批量一次、目标 zh-CN、长度校验错误）",
  controller.includes('if (getState().translateEngine !== "ai") {\n    return freeTranslateParagraphs(texts);') &&
    controller.includes("async function freeTranslateParagraphs(texts: string[]): Promise<string[]>") &&
    controller.includes('bridge.freeTranslate(texts, "zh-CN", getState().translateEngine)') &&
    controller.includes("免费翻译没有按条返回译文，请重试或换一个翻译引擎"),
);
check(
  "controller：划词翻译在引擎非 ai 时走免费分支（保留 AI 分支与空译文错误）",
  /export async function aiTranslateSelection\([\s\S]*?if \(getState\(\)\.translateEngine !== "ai"\) \{[\s\S]*?bridge\.freeTranslate\(\[text\], target, getState\(\)\.translateEngine\)[\s\S]*?免费翻译没有返回译文，请重试或换一个翻译引擎[\s\S]*?\n  const \{ ai \} = getState\(\);[\s\S]*?bridge\.aiChat\(/.test(
    controller,
  ),
);
check(
  "设置持久化与调试钩子：setAiSettings / setTranslateEngine 写盘，__kn.ai 暴露 translateEngine / setTranslateEngine / freeTranslate",
  controller.includes("translateEngine = parseTranslateEngine(next.translateEngine);") &&
    controller.includes("settings = { ...settings, ai, translateEngine };") &&
    controller.includes("export async function setTranslateEngine(engine: TranslateEngineId): Promise<void>") &&
    controller.includes("translateEngine: () => getState().translateEngine,") &&
    controller.includes("setTranslateEngine,") &&
    controller.includes("freeTranslate: (texts, target, engine) => bridge.freeTranslate(texts, target, engine),"),
);
check(
  "Rust 侧只从 env 覆盖端点、只发 reqwest 请求（不调用 AI 命令、不读密钥）；六个默认端点均为内置免费服务",
  (translateRs.match(/reqwest|\.send\(\)/g) ?? []).length >= 6 &&
    !/keyring|ai\.rs|chat\/completions.*openai|api\.openai\.com/.test(translateRs.replace(/bilibili\.com\/v1\/chat\/completions/g, "")),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);

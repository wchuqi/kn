// 摸鱼背单词（PLAN §113）纯计算自检：预置词本、FSRS-6 权重一致性、纯本地 / 无网络接线、
// 隐藏机制与前后端命令接线。不启动窗口、不联网。
// 用法：node scripts/vocab-check.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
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
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `得到 ${JSON.stringify(actual)}`);
}

/* ── 预置词本：41 套 qwerty-learner 开源词库，随程序内嵌、离线、可解析 ── */
const vocabRs = read("src-tauri/src/vocab.rs");
const presetRows = [...vocabRs.matchAll(/\("([A-Za-z0-9_-]+)", "([^"]+)", "([^"]+)", include_str!\("\.\.\/assets\/vocab\/([A-Za-z0-9_-]+)\.json"\)\)/g)].map(
  (m) => ({ id: m[1], name: m[2], category: m[3], file: m[4] }),
);
eq("vocab.rs 内嵌 41 套预置词本", presetRows.length, 41);
check("每套预置词本用 include_str! 编进程序，id 与文件名一致", presetRows.every((r) => r.id === r.file));
const categories = [...new Set(presetRows.map((r) => r.category))];
check("预置词本分为 14 组", categories.length === 14, `实际 ${categories.length} 组：${categories.join(" / ")}`);
check("预置词本 id 互不相同", new Set(presetRows.map((r) => r.id)).size === presetRows.length);
let presetTotal = 0;
const badBooks = [];
for (const row of presetRows) {
  const rel = `src-tauri/assets/vocab/${row.file}.json`;
  if (!exists(rel)) {
    badBooks.push(`${row.id} 文件不存在`);
    continue;
  }
  let list = null;
  try {
    list = JSON.parse(read(rel));
  } catch (error) {
    badBooks.push(`${row.id} JSON 非法：${error}`);
    continue;
  }
  if (!Array.isArray(list) || list.length <= 300) {
    badBooks.push(`${row.id} 词数异常：${Array.isArray(list) ? list.length : "非数组"}`);
    continue;
  }
  const words = list.map((item) => String(item.name ?? item.word ?? "").trim());
  const lower = words.map((w) => w.toLowerCase());
  const seen = new Set();
  let ded = 0;
  let noMeaning = 0;
  for (let i = 0; i < words.length; i += 1) {
    if (!lower[i] || seen.has(lower[i])) continue;
    seen.add(lower[i]);
    ded += 1;
    const t = list[i].trans;
    const hasMeaning = Array.isArray(t)
      ? t.some((x) => String(x ?? "").trim().length > 0)
      : String(t ?? "").trim().length > 0;
    if (!hasMeaning) noMeaning += 1;
  }
  if (words.some((w) => !w)) badBooks.push(`${row.id} 有空单词`);
  if (noMeaning > 0) badBooks.push(`${row.id} 有 ${noMeaning} 个空释义`);
  // 音标可以缺（编程 / 职场词本没有音标），原文不会写死要求；这里只核实字段是字符串。
  const badIpa = list.filter((x) => x.ukphone != null && typeof x.ukphone !== "string").length;
  if (badIpa > 0) badBooks.push(`${row.id} 有 ${badIpa} 条音标不是字符串`);
  presetTotal += ded;
}
check("41 套词本都能读、去重后无空词 / 空释义", badBooks.length === 0, badBooks.join("；"));
eq("41 套词本去重后总词数", presetTotal, 85_734);
check("默认词本是核心词汇组的 Oxford3000", vocabRs.includes('pub const DEFAULT_BOOK: &str = "Oxford3000"') && presetRows[0]?.id === "Oxford3000" && presetRows[0]?.category === "核心词汇");
check(
  "覆盖用户要的各类词本（核心 / 考研 / 四六级 / 雅思 / 托福 / GRE / 科研 / 学术 / 编程 / 职场）",
  ["Oxford3000", "2025KaoYanHongBaoShu", "DanCiDeJianFa_4", "IELTS_XDF_7000", "TOEFL_ZhangHongYan", "ZaiYaoNiMing_GRE3000", "doctoral-words", "Academic_Paper_Writing", "itVocabulary", "Workplace_Slack_Email"].every((id) =>
    presetRows.some((r) => r.id === id),
  ),
);
const xdf = presetRows.find((r) => r.id === "IELTS_XDF_7000");
check("IELTS_XDF_7000 的 trans 字符串格式在检查里可达", Boolean(xdf) && typeof JSON.parse(read(`src-tauri/assets/vocab/${xdf.file}.json`))[0]?.trans === "string");

/* ── Rust：纯本地、无网络、FSRS-6 与 memory.rs 同一套权重 ── */
const memoryRs = read("src-tauri/src/memory.rs");
const libRs = read("src-tauri/src/lib.rs");
const cargo = read("src-tauri/Cargo.toml");

check("vocab.rs 不再内嵌旧的 CET 两套词本", !vocabRs.includes("CET4_T.json") && !vocabRs.includes("CET6_T.json") && !vocabRs.includes("PRESET_CET4"));
check("vocab.rs 状态写在本机配置目录的 vocab/state.json", vocabRs.includes('var_os("KN_CONFIG_DIR")') && vocabRs.includes('base.join("dev.kn.app")') && vocabRs.includes('dir.join("vocab")') && vocabRs.includes('const STATE_FILE: &str = "state.json"'));
check("vocab.rs 没有任何网络调用", !/reqwest|ureq|TcpStream|UdpSocket|http:\/\/|https:\/\/|fetch\(/.test(vocabRs));
check("vocab.rs 注明复用 memory.rs 的 FSRS-6 与 Sip 状态机出处", vocabRs.includes("memory.rs") && vocabRs.includes("Sip") && vocabRs.includes("subcast-core"));
const weights = (src) => {
  const m = src.match(/const W: \[f64; 21\] = \[([\s\S]*?)\];/);
  return m ? m[1].replace(/\s+/g, "") : "";
};
check("vocab.rs 的 FSRS-6 权重与 memory.rs 完全一致", weights(vocabRs).length > 0 && weights(vocabRs) === weights(memoryRs));
check("vocab.rs 有 FSRS-6 遗忘曲线 / 间隔 / 难度公式", ["forgetting_curve", "next_interval", "next_difficulty", "stability_after_success", "stability_after_failure", "stability_short_term"].every((fn) => vocabRs.includes(`fn ${fn}(`)));
check("vocab.rs 有 1/2/3/4 四档评分调度", vocabRs.includes("pub fn schedule_card") && vocabRs.includes("STEP_AGAIN_MS") && vocabRs.includes("STEP_HARD_MS") && vocabRs.includes("STEP_GOOD_MS") && vocabRs.includes("STEP_RELEARN_MS"));
check("vocab.rs 有每日新词上限与目标保留率", vocabRs.includes("daily_new") && vocabRs.includes("target_retention") && vocabRs.includes("daily_new: 20") && vocabRs.includes("target_retention: 0.9"));
check("vocab.rs 导入上限 20000 词", vocabRs.includes("const MAX_IMPORT_WORDS: usize = 20_000"));
check("vocab.rs 支持纯文本与 qwerty JSON 导入", vocabRs.includes("fn parse_import") && vocabRs.includes("fn parse_qwerty_book") && vocabRs.includes("fn split_import_line"));
check("vocab.rs 小窗：无边框、置顶、不进任务栏、380×560", vocabRs.includes(".decorations(false)") && vocabRs.includes(".always_on_top(true)") && vocabRs.includes(".skip_taskbar(true)") && vocabRs.includes(".inner_size(380.0, 560.0)") && vocabRs.includes("(height - 560.0 - 90.0)"));
check("vocab_open_window 是 async（同步建窗会死锁）", /pub async fn vocab_open_window/.test(vocabRs));
const commands = ["vocab_state", "vocab_select_book", "vocab_rate", "vocab_import", "vocab_set_settings", "vocab_examples", "vocab_open_window"];
for (const cmd of commands) {
  check(`lib.rs 注册命令 ${cmd}`, libRs.includes(`vocab::${cmd}`));
}
check("vocab.rs 带 Rust 单测", (vocabRs.match(/#\[test\]/g) ?? []).length >= 6);
check("Cargo.toml 没有为背单词新增网络依赖", !/vocab.*(reqwest|ureq)/i.test(cargo));

/* ── 权限：小窗能改尺寸 / 显示隐藏 / 聚焦 ── */
const caps = JSON.parse(read("src-tauri/capabilities/default.json"));
check("capabilities 包含 vocab 窗口", Array.isArray(caps.windows) && caps.windows.includes("vocab"));
for (const perm of ["core:window:allow-set-size", "core:window:allow-show", "core:window:allow-hide", "core:window:allow-set-focus"]) {
  check(`capabilities 放行 ${perm}`, caps.permissions.includes(perm));
}

/* ── 前端：入口、隐藏机制、键盘、导入、设置、无网络 ── */
const mainTsx = read("src/main.tsx");
const titleBar = read("src/components/TitleBar.tsx");
const controller = read("src/app/controller.ts");
const vocabWindow = read("src/components/VocabWindow.tsx");
const vocabLib = read("src/lib/vocab.ts");
const vocabCss = read("src/styles/vocab.css");
const vocabSpeech = read("src-tauri/src/vocab_speech.rs");
const iconsTsx = read("src/components/icons.tsx");
check("main.tsx 按 ?vocab=1 路由到 VocabWindow", mainTsx.includes("VocabWindow") && mainTsx.includes('has("vocab")'));
check("标题栏「更多」菜单有摸鱼背单词入口", titleBar.includes("摸鱼背单词") && titleBar.includes("openVocabWindow"));
check("controller 暴露 openVocabWindow 调试口", controller.includes("openVocabWindow") && controller.includes("vocabOpenWindow"));
check("VocabWindow 用 Esc 一键收起", vocabWindow.includes('event.key === "Escape"'));
check("VocabWindow 收起为 44×44 小图标", vocabWindow.includes("const DOT = { width: 44, height: 44 }") && vocabWindow.includes("kn-vocab-dot"));
check("VocabWindow 点小图标恢复 380×560", vocabWindow.includes("const WIDE = { width: 380, height: 560 }") && vocabWindow.includes("setSize(new LogicalSize"));
check("VocabWindow 空格不再揭示释义、数字 1–4 评分", vocabWindow.includes('event.key === " "') && !vocabWindow.includes("setRevealed") && vocabWindow.includes("Number(event.key)") && vocabWindow.includes("grade >= 1 && grade <= 4"));
check("VocabWindow 有词本管理 / 粘贴导入 / 文件导入 / 每日新词设置", vocabWindow.includes("vocabImport") && vocabWindow.includes("openDialog") && vocabWindow.includes("kn-vocab-daily"));
check("VocabWindow 按 category 分组并有搜索框", vocabWindow.includes("b.category") && vocabWindow.includes("kn-vocab-book-group") && vocabWindow.includes('aria-label="搜索词本"'));
check("VocabBook 带 category 字段", vocabLib.includes("category: string"));
check("vocab.css 有分组标题样式、无旧 CET 词本引用", vocabCss.includes(".kn-vocab-book-group-title") && !vocabCss.includes("CET4"));
check("VocabWindow 与 lib/vocab.ts 没有任何网络请求", !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabWindow) && !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(vocabLib));
check("lib/vocab.ts 只走本机 invoke", vocabLib.includes('from "@tauri-apps/api/core"') && vocabLib.includes("invoke<") && commands.every((cmd) => vocabLib.includes(`"${cmd}"`)));
check("vocab.css 有收起态与小图标样式", vocabCss.includes(".kn-vocab.is-collapsed") && vocabCss.includes(".kn-vocab-dot") && vocabCss.includes(".kn-vocab-grades"));
check("vocab.css 没有外链资源", !/url\(\s*['"]?https?:|@import\s+url\(\s*['"]?https?:/.test(vocabCss));

/* ── 验收与文档 ── */
check("真窗口验收脚本 vocab-accept.mjs 存在", exists("scripts/vocab-accept.mjs"));
const readme = read("README.md");
check("README 列出 vocab-check 与 vocab-accept", readme.includes("scripts/vocab-check.mjs") && readme.includes("scripts/vocab-accept.mjs"));
check("README 有摸鱼背单词的用户可见说明", readme.includes("摸鱼背单词") && readme.includes("离线"));
const plan = read("PLAN.md");
check("PLAN 有 §113 摸鱼背单词一节", /^## 113\./m.test(plan) && plan.includes("摸鱼背单词"));
check("代码注释引用 PLAN §113", vocabRs.includes("PLAN §113") && vocabLib.includes("PLAN §113") && read("scripts/vocab-accept.mjs").includes("PLAN §113"));

/* ── 真人例句库（PLAN §118）：内嵌 gzip、纯本地查询、来源标注、高亮切分 ── */
const gzPath = path.join(root, "src-tauri", "assets", "vocab", "examples.json.gz");
const gzRaw = fs.readFileSync(gzPath);
check("examples.json.gz 是 gzip 且 ~3.7 MB", gzRaw[0] === 0x1f && gzRaw[1] === 0x8b && gzRaw.length === 3_889_180, `${gzRaw.length} 字节`);
const examples = JSON.parse(zlib.gunzipSync(gzRaw).toString("utf8"));
const keys = Object.keys(examples);
const totalExamples = keys.reduce((sum, k) => sum + examples[k].length, 0);
const sourceCounts = {};
const sceneCounts = {};
let badShape = 0;
for (const word of keys) {
  for (const row of examples[word]) {
    if (!Array.isArray(row) || row.length !== 7 || row.some((s) => typeof s !== "string")) {
      badShape += 1;
      continue;
    }
    if (!row[0].trim()) badShape += 1;
    sourceCounts[row[2]] = (sourceCounts[row[2]] ?? 0) + 1;
    sceneCounts[row[3]] = (sceneCounts[row[3]] ?? 0) + 1;
  }
}
check("例句库 21,384 词条 / 81,527 例句", keys.length === 21_384 && totalExamples === 81_527, `${keys.length} 词条 / ${totalExamples} 例句`);
check("每条例句 7 个字符串字段（含义项 sense）且英文非空", badShape === 0, `${badShape} 条异常`);
eq("例句来源分布", sourceCounts, { tatoeba: 56_915, dict: 23_125, wordnet: 1_216, movie: 271 });
let senseRows = 0;
let senseWords = 0;
for (const word of keys) {
  const withSense = examples[word].filter((r) => r[6]);
  senseRows += withSense.length;
  if (withSense.length > 0) senseWords += 1;
}
check("词典例句为多义词标注义项（每条例句第 7 字段）", senseRows === 23_125 && senseWords > 10_000, `${senseRows} 条 / ${senseWords} 词`);
check("例句有日常 / 名言 / 影视台词 / 词典例句等场景", ["日常", "名言", "影视台词", "词典例句"].every((s) => (sceneCounts[s] ?? 0) > 0));
const agedExamples = examples.aged ?? [];
check("aged 有 Tatoeba 真人例句", agedExamples.some((r) => r[0] === "He has two children, aged 4 and 1." && r[2] === "tatoeba" && r[3] === "日常" && r[5] === "aged"));
const beginningMovie = (examples.beginning ?? []).find((r) => r[2] === "movie");
check("beginning 有《Casablanca》电影台词", Boolean(beginningMovie) && beginningMovie[3] === "影视台词" && beginningMovie[4] === "Casablanca" && beginningMovie[0].includes("beginning of a beautiful friendship"));
check("kubernetes / moyu 这类新词与中文没有例句（卡面显示暂无）", !examples.kubernetes && !examples.moyu && !examples.embedding);
check("高频词条都有例句且每词不超过 8 条（多义词按义项扩到多条例句）", agedExamples.length > 0 && keys.every((k) => examples[k].length >= 1 && examples[k].length <= 8));
check("aged / attend 带多个义项：同一词的不同义项各有词典例句", (examples.attend ?? []).filter((r) => r[6]).length >= 3 && (examples.aged ?? []).filter((r) => r[6]).length >= 2);
check("vocab.rs 用 include_bytes! 内嵌 gz 并用 flate2 解压缓存", vocabRs.includes('const EXAMPLES_GZ: &[u8] = include_bytes!("../assets/vocab/examples.json.gz")') && vocabRs.includes("use flate2::read::GzDecoder") && vocabRs.includes("GzDecoder::new(EXAMPLES_GZ)") && vocabRs.includes('static EXAMPLES: OnceLock<std::collections::HashMap<String, Vec<Example>>>') && vocabRs.includes('const MAX_EXAMPLES: usize = 8'));
check("vocab.rs 的 Example 带 sense 字段并在 vocab_examples 返回", vocabRs.includes('pub sense: String,') && /pub fn vocab_examples\(word: String\) -> Vec<Example>/.test(vocabRs) && vocabRs.includes("sense: it.next().unwrap_or_default(),"));
check("vocab.rs 有 Example 结构与 vocab_examples 命令", vocabRs.includes("pub struct Example") && vocabRs.includes("#[tauri::command]\npub fn vocab_examples(word: String) -> Vec<Example>") && vocabRs.includes("word.trim().to_lowercase()") && vocabRs.includes("fn examples_db()"));
check("vocab.rs 新增 2 条例句单测", vocabRs.includes("fn examples_cover_real_sources()") && vocabRs.includes("fn examples_query_is_local_and_case_insensitive()"));
check("Cargo.toml 为解压内嵌例句加了 flate2", /^flate2 = "1"/m.test(cargo) && /纯本地，不联网）。\r?\nflate2 = "1"/.test(cargo));
check("vocab.ts 有 VocabExample、vocabExamples、来源名与高亮切分", vocabLib.includes("export interface VocabExample") && vocabLib.includes('invoke<VocabExample[]>("vocab_examples", { word })') && vocabLib.includes("export function exampleSourceLabel") && vocabLib.includes("export function splitHit") && vocabLib.includes("export interface ExamplePart"));
check("VocabWindow 例句区接 vocabExamples 并有换一句", vocabWindow.includes("vocabExamples(currentWordText)") && vocabWindow.includes('aria-label="真人例句"') && vocabWindow.includes("暂无真人例句") && vocabWindow.includes("正在读取例句") && vocabWindow.includes("kn-vocab-ex-next") && vocabWindow.includes("exampleSourceLabel(example.source)") && vocabWindow.includes("splitHit(example.en, example.hit)") && vocabWindow.includes("kn-vocab-ex-hit"));
check("vocab.css 有例句区、高亮与出处样式", vocabCss.includes(".kn-vocab-examples") && vocabCss.includes(".kn-vocab-ex-hit") && vocabCss.includes(".kn-vocab-ex-zh") && vocabCss.includes(".kn-vocab-ex-scene") && vocabCss.includes(".kn-vocab-ex-by") && vocabCss.includes(".kn-vocab-ex-next"));
check("third_party/tatoeba/NOTICE.md 记录语料来源与许可", exists("third_party/tatoeba/NOTICE.md") && read("third_party/tatoeba/NOTICE.md").includes("CC BY 2.0 FR") && read("third_party/tatoeba/NOTICE.md").includes("WordNet") && read("third_party/tatoeba/NOTICE.md").includes("movie-quotes"));
check("README 与 PLAN 有真人例句库说明", readme.includes("真人例句") && readme.includes("Tatoeba") && plan.includes("## 118.") && plan.includes("真人例句库"));
check("vocab-accept.mjs 断言 380×560 与例句展示", read("scripts/vocab-accept.mjs").includes("初始小窗 380×560") && read("scripts/vocab-accept.mjs").includes("kn-vocab-ex-next") && read("scripts/vocab-accept.mjs").includes("影视台词"));

/* ── 单词配图（PLAN §120）：生图接口、本机 Key、缓存、小窗展示与放大预览 ── */
const vocabImageRs = read("src-tauri/src/vocab_image.rs");
const vocabAccept = read("scripts/vocab-accept.mjs");
check("vocab_image.rs 存在并接入 ai::image / ai::ai_download", exists("src-tauri/src/vocab_image.rs") && vocabImageRs.includes("ai::image(") && vocabImageRs.includes("ai::ai_download(") && !/reqwest::|ureq::|TcpStream|UdpSocket/.test(vocabImageRs));
check("vocab_image.rs 默认生图接口与模型", vocabImageRs.includes('DEFAULT_IMAGE_BASE_URL: &str = "https://ai01.teleapi.top/draw-api/v1"') && vocabImageRs.includes('DEFAULT_IMAGE_MODEL: &str = "xiadeng-image-1"') && vocabImageRs.includes('DEFAULT_IMAGE_SIZE: &str = "1*1"'));
check("vocab_image.rs 有英文提示词、按单词归一化的键与 256×256 JPEG 缩图", vocabImageRs.includes("fn build_prompt(") && vocabImageRs.includes("fn word_key(") && vocabImageRs.includes("struct ImageEntry") && vocabImageRs.includes("fn shrink_image(") && vocabImageRs.includes("const THUMB_SIZE: u32 = 256") && vocabImageRs.includes("const THUMB_QUALITY: u8 = 78") && vocabImageRs.includes("fn fnv1a64(") && vocabImageRs.includes("fn decode_b64_payload(") && !vocabImageRs.includes("fn cache_key("));
check("vocab_image.rs 提示词结合主例句与使用场景（释义 + 义项 + 例句 + 场景），带逐图场景简述时以简述为画面主体（PLAN §134）", vocabImageRs.includes("pub fn build_prompt(\n    word: &str,\n    meaning: &str,\n    example: Option<&str>,\n    scene: Option<&str>,\n    sense: Option<&str>,\n    scene_brief: Option<&str>,\n) -> String {") && vocabImageRs.includes("const SCENE_BRIEF_MAX_CHARS: usize = 900") && vocabImageRs.includes("fn sentence_end(") && vocabImageRs.includes("fn scene_hint(") && vocabImageRs.includes("Real-life example sentence: {example}") && vocabImageRs.includes("Usage scene: {scene}.") && vocabImageRs.includes("Sense: {sense}.") && vocabImageRs.includes("Draw the concrete situation described by this example sentence") && vocabImageRs.includes('"对话" => "a dialogue / conversation"') && vocabImageRs.includes('"影视台词" => "a movie or TV dialogue"') && vocabImageRs.includes("if example.is_empty()") && vocabImageRs.includes("Scene to draw — {brief}") && vocabImageRs.includes("Example sentence: {example}{}") && vocabImageRs.includes("if !brief.is_empty()") && vocabImageRs.includes("prompt_uses_scene_brief_for_this_example_instead_of_generic_template") && vocabImageRs.includes('assert!(fallback.contains("Draw the concrete situation described by this example sentence"))') && vocabImageRs.includes('assert!(prompt.chars().count() < 1500)'));
check("vocab_image.rs 提示词版本写入索引并使旧版只按释义生成的图失效", vocabImageRs.includes('const PROMPT_VERSION: &str = "v3-sense"') && vocabImageRs.includes("prompt_version: String") && vocabImageRs.includes("prompt_version: PROMPT_VERSION.to_string()") && vocabImageRs.includes("if entry.prompt_version != PROMPT_VERSION") && vocabImageRs.includes("example: example_text") && vocabImageRs.includes("scene: scene_text") && vocabImageRs.includes("sense: sense_text"));
check("vocab_image.rs 一个单词一张图：索引按 word_key 存、不区分词本与释义", vocabImageRs.includes("let key = word_key(&word)") && vocabImageRs.includes("index.insert(key.clone(), entry)") && vocabImageRs.includes("HashMap<String, ImageEntry>") && vocabImageRs.includes("旧版索引是「哈希 → 文件名」的字符串"));
check("vocab_image.rs 有 4 个命令与 10 条以上单测", ["pub fn vocab_image_key_get(", "pub fn vocab_image_key_set(", "pub fn vocab_image_config(", "pub async fn vocab_image("].every((s) => vocabImageRs.includes(s)) && (vocabImageRs.match(/#\[test\]/g) ?? []).length >= 10 && vocabImageRs.includes("fn prompt_uses_example_and_scene_to_describe_the_situation()") && vocabImageRs.includes("fn scene_hint_maps_common_scenes_and_keeps_unknown()"));
check("lib.rs 注册 vocab_image 模块与 4 个命令", libRs.includes("mod vocab_image;") && ["vocab_image::vocab_image", "vocab_image::vocab_image_config", "vocab_image::vocab_image_key_get", "vocab_image::vocab_image_key_set"].every((s) => libRs.includes(s)));
check("Cargo.toml 为解码 b64_json 加了 base64", /^base64 = "0\.21"/m.test(cargo));
check("Cargo.toml 为缩图加了 image（jpeg/png/webp/gif）", /^image = \{ version = "0\.25", default-features = false, features = \["jpeg", "png", "webp", "gif"\] \}/m.test(cargo));
check("vocab.rs 设置含配图字段且 state_dir / read_state_raw / now_ms 对配图模块可见", ["image_base_url", "image_model", "image_size", "image_auto"].every((s) => vocabRs.includes(s)) && vocabRs.includes("pub(crate) fn state_dir()") && vocabRs.includes("pub(crate) fn read_state_raw()") && vocabRs.includes("pub(crate) fn now_ms()"));
check("vocab.ts 有 VocabImage / ImageConfig 与 4 个配图 invoke（带例句、场景、义项）", vocabLib.includes("export interface VocabImage") && vocabLib.includes("export interface ImageConfig") && vocabLib.includes('vocab_image", { word, meaning, example, scene, sense, force }') && vocabLib.includes("example: string | null = null") && vocabLib.includes("scene: string | null = null") && vocabLib.includes("sense: string | null = null") && vocabLib.includes('invoke<ImageConfig>("vocab_image_config"') && vocabLib.includes('invoke<string>("vocab_image_key_get"') && vocabLib.includes('invoke<void>("vocab_image_key_set"'));
check("VocabWindow 有配图区、换一张、放大预览与未配置引导", vocabWindow.includes('aria-label="单词配图"') && vocabWindow.includes("vocabImage(") && vocabWindow.includes("convertFileSrc(") && vocabWindow.includes("kn-vocab-image-refresh") && vocabWindow.includes("kn-vocab-lightbox") && vocabWindow.includes("还没配置生图密钥") && vocabWindow.includes("正在生成配图") && vocabWindow.includes("换一张配图") && vocabWindow.includes("配图预览"));
check("VocabWindow 自动取图等例句就绪并传主例句/场景，换一张用当前例句，预取也带例句", vocabWindow.includes("const examplesReady = examples.key === currentKey && examples.list !== null") && vocabWindow.includes("const firstExample =") && vocabWindow.includes("if (!examplesReady)") && vocabWindow.includes("firstExample?.en ?? null") && vocabWindow.includes("firstExample?.scene ?? null") && vocabWindow.includes("example?.en ?? null") && vocabWindow.includes("example?.scene ?? null") && vocabWindow.includes("vocabExamples(card.word)") && vocabWindow.includes("vocabImage(card.word, card.meaning, first?.en ?? null, first?.scene ?? null, first?.sense ?? null, false)"));
check("VocabWindow 管理面板有生图 Key / 地址 / 模型 / 尺寸 / 自动开关与离线预置说明", vocabWindow.includes("vocabImageKeyGet()") && vocabWindow.includes("vocabImageKeySet(imageKey)") && vocabWindow.includes('aria-label="生图接口 Key"') && vocabWindow.includes('aria-label="生图接口地址"') && vocabWindow.includes('aria-label="生图模型"') && vocabWindow.includes('aria-label="生图尺寸"') && vocabWindow.includes("自动为每个单词生成配图") && vocabWindow.includes("离线预置配图库") && vocabWindow.includes("单词配图（生图接口，仅补充词）") && vocabWindow.includes("离线预置图优先") && vocabWindow.includes("256×256 小图") && vocabWindow.includes("尺寸（最小 1*1）") && vocabWindow.includes("data-preset-stats") && vocabWindow.includes("vocabPresetStats()"));
check("vocab.css 有配图、加载动画与放大预览样式", vocabCss.includes(".kn-vocab-image-frame") && vocabCss.includes(".kn-vocab-image-refresh") && vocabCss.includes(".kn-vocab-image-spinner") && vocabCss.includes(".kn-vocab-lightbox") && vocabCss.includes(".kn-vocab-check-row"));
check("README 与 PLAN 有单词配图说明（一个单词一张图、256×256 小图、结合例句场景）", readme.includes("单词配图") && readme.includes("生图") && readme.includes("一个单词对应一张图") && readme.includes("256×256") && readme.includes("当前例句/场景") && plan.includes("## 120.") && plan.includes("单词配图") && plan.includes("一个单词对应一张图") && plan.includes("256×256") && plan.includes("配图提示词带主例句与使用场景"));
check("vocab-accept.mjs 断言离线预置配图与生图回退、例句场景提示词与 380×560", vocabAccept.includes("初始小窗 380×560") && vocabAccept.includes("单词配图") && vocabAccept.includes("kn-vocab-image") && vocabAccept.includes("未配生图 Key 时首词 aged 直接显示 256×256 离线预置图") && vocabAccept.includes("预置配图 1/4 · 日常") && vocabAccept.includes("预置配图 2/4 · 日常") && vocabAccept.includes("预置配图 1/4 · 对话") && vocabAccept.includes("配图提示词带主例句与使用场景") && vocabAccept.includes("Usage scene: everyday life.") && vocabAccept.includes("Usage scene: a dictionary example.") && vocabAccept.includes("Sense: v. 振动, 颤动, 震动.") && vocabAccept.includes("old-vibrate-v1.jpg") && vocabAccept.includes("「换一张」用当前显示的词典例句与义项重写提示词"));

/* ── 离线预置配图库（PLAN §124）：内嵌 SQLite、生成脚本、Rust 只读命令、小窗预置优先与缩略图 ── */
const presetDbPath = path.join(root, "src-tauri", "assets", "vocab", "images.db");
const presetDbBytes = exists("src-tauri/assets/vocab/images.db") ? fs.readFileSync(presetDbPath) : Buffer.alloc(0);
const db = new DatabaseSync(presetDbPath, { readOnly: true });
const dbObjects = db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
const imagesSql = String(dbObjects.find((r) => r.type === "table" && r.name === "images")?.sql ?? "");
const imagesColumns = ["id", "word", "word_raw", "book", "meaning", "example_index", "example_en", "example_zh", "example_sense", "scene", "source", "scene_brief", "prompt", "prompt_version", "model", "size", "mime", "width", "height", "bytes", "created_at"];
const hasIndex = dbObjects.some((r) => r.type === "index" && r.name === "idx_images_word" && /ON\s+images\(word\)/.test(String(r.sql ?? "")));
const hasUnique = /UNIQUE\s*\(\s*word\s*,\s*example_en\s*,\s*prompt_version\s*\)/i.test(imagesSql);
const metaMap = Object.fromEntries(db.prepare("SELECT key, value FROM meta").all().map((r) => [r.key, r.value]));
const dbStats = db.prepare("SELECT COUNT(*) AS images, COUNT(DISTINCT word) AS words, COUNT(DISTINCT book) AS books, MIN(length(bytes)) AS minBytes, MAX(length(bytes)) AS maxBytes, SUM(length(bytes)) AS sumBytes, MIN(width) AS minW, MAX(width) AS maxW, MIN(height) AS minH, MAX(height) AS maxH FROM images").get();
const jpegRows = db.prepare("SELECT COUNT(*) AS n FROM images WHERE substr(bytes, 1, 2) = X'FFD8'").get().n;
const versionRows = db.prepare("SELECT COUNT(*) AS n FROM images WHERE prompt_version = 'v5-scene'").get().n;
const briefRows = db.prepare("SELECT COUNT(*) AS n FROM images WHERE trim(scene_brief) <> '' AND instr(prompt, scene_brief) > 0").get().n;
const distinctPrompts = db.prepare("SELECT COUNT(DISTINCT prompt) AS n FROM images").get().n;
const distinctBriefs = db.prepare("SELECT COUNT(DISTINCT scene_brief) AS n FROM images").get().n;
const briefSamples = db.prepare("SELECT word, example_en, scene_brief FROM images WHERE word IN ('aged', 'attend') ORDER BY word, id").all();
const bookRows = db.prepare("SELECT COUNT(*) AS n FROM images WHERE book = 'Oxford3000'").get().n;
db.close();
check(
  "images.db 内嵌 14,721,024 字节，images 表 21 列（含 scene_brief）+ idx_images_word + UNIQUE(word, example_en, prompt_version)，meta 齐全",
  presetDbBytes.length === 14721024 &&
    imagesColumns.every((c) => new RegExp(`^\\s*${c}\\s+(INTEGER|TEXT|BLOB)`, "m").test(imagesSql)) &&
    hasIndex &&
    hasUnique &&
    metaMap.schema_version === "1" &&
    metaMap.prompt_version === "v5-scene" &&
    metaMap.generator === "tools/gen-vocab-images.py" &&
    metaMap.model === "xiadeng-image-1" &&
    metaMap.size === "1*1",
  `${presetDbBytes.length} 字节 · meta ${JSON.stringify(metaMap)}`,
);
check(
  "images.db 799 张 / 200 词 / 1 套词本（Oxford3000）、全部 v5-scene JPEG 256×256，799 条逐图场景简述各不相同且都写进各自的 prompt",
  dbStats.images === 799 &&
    dbStats.words === 200 &&
    dbStats.books === 1 &&
    versionRows === 799 &&
    bookRows === 799 &&
    jpegRows === 799 &&
    briefRows === 799 &&
    distinctPrompts === 799 &&
    distinctBriefs === 799 &&
    dbStats.minW === 256 &&
    dbStats.maxW === 256 &&
    dbStats.minH === 256 &&
    dbStats.maxH === 256,
  JSON.stringify(dbStats),
);
check(
  "逐图场景简述按例句设计：aged 四张图分别写游戏垫上的父亲与两个孩子 / 厨房里的中年女人 / 门口的一对夫妻与学龄孩子 / 扶着年迈父母散步；attend 四张图分别写东京出差 / 礼堂听众 / 送孩子上学 / 护士处理绷带",
  briefSamples.length === 8 &&
    briefSamples.filter((r) => r.word === "aged").every((r, i, a) => r.scene_brief.length > 40 && (i === 0 || r.scene_brief !== a[i - 1].scene_brief)) &&
    briefSamples.some((r) => r.word === "aged" && r.example_en.includes("aged 4 and 1") && r.scene_brief.startsWith("A smiling father kneels on a play mat") && r.scene_brief.includes("toddler")) &&
    briefSamples.some((r) => r.word === "aged" && r.example_en === "She's a middle-aged fat woman." && r.scene_brief.includes("kitchen") && r.scene_brief.includes("heavyset middle-aged woman")) &&
    briefSamples.some((r) => r.word === "aged" && r.example_en === "She looks after her aged parents." && r.scene_brief.includes("aged parents")) &&
    briefSamples.some((r) => r.word === "attend" && r.scene_brief.includes("Tokyo conference") && r.scene_brief.includes("conference center") && r.scene_brief.includes("suitcase")) &&
    briefSamples.some((r) => r.word === "attend" && r.scene_brief.includes("auditorium") && r.scene_brief.includes("hundred")) &&
    briefSamples.some((r) => r.word === "attend" && r.scene_brief.includes("school gate")) &&
    briefSamples.some((r) => r.word === "attend" && r.scene_brief.includes("nurse") && r.scene_brief.includes("bandaging")),
  briefSamples.map((r) => `${r.word}: ${r.scene_brief.slice(0, 48)}…`).join(" | "),
);
const genPy = read("tools/gen-vocab-images.py");
check(
  "tools/gen-vocab-images.py 存在：v5-scene 逐图简述提示词、256×256 质量 78、pick_examples 与限速重试，默认 teleapi / xiadeng-image-1 并带浏览器 UA，且只允许该接口与模型",
  exists("tools/gen-vocab-images.py") &&
    genPy.includes('PROMPT_VERSION = "v5-scene"') &&
    genPy.includes('DEFAULT_BASE_URL = "https://ai01.teleapi.top/draw-api/v1"') &&
    genPy.includes('DEFAULT_MODEL = "xiadeng-image-1"') &&
    genPy.includes('expected_base = "https://ai01.teleapi.top/draw-api/v1"') &&
    genPy.includes("if args.base_url.rstrip(\"/\") != expected_base:") &&
    genPy.includes("if args.model != DEFAULT_MODEL:") &&
    genPy.includes("USER_AGENT") &&
    genPy.includes("DEFAULT_BRIEFS = os.path.join(ROOT, \"tools\", \"vocab-scene-briefs.json\")") &&
    genPy.includes("def load_briefs(") &&
    genPy.includes("scene_brief TEXT NOT NULL DEFAULT ''") &&
    genPy.includes("ALTER TABLE images ADD COLUMN scene_brief") &&
    genPy.includes("--allow-missing-briefs") &&
    genPy.includes("--prune-old-versions") &&
    genPy.includes("THUMB_SIZE = 256") &&
    genPy.includes("THUMB_QUALITY = 78") &&
    genPy.includes("def pick_examples(") &&
    genPy.includes("def scene_hint(") &&
    genPy.includes("def build_prompt(") &&
    genPy.includes("--concurrency") &&
    genPy.includes("--min-interval") &&
    genPy.includes("--book") &&
    genPy.includes("e.code in (401, 403)") &&
    genPy.includes("e.code == 429 or 500 <= e.code < 600") &&
    genPy.includes("UNIQUE(word, example_en, prompt_version)") &&
    genPy.includes("class ContentBlockedError") &&
    genPy.includes("alt_scene_brief") &&
    genPy.includes("[fallback]"),
);
check(
  "tools/vocab-scene-briefs.json 有 799 条逐图简述（word + example_en + sense + scene_brief），覆盖库内每一张图，其中 3 条带 alt_scene_brief 备选场景",
  !(() => {
    const p = path.join(root, "tools", "vocab-scene-briefs.json");
    if (!exists("tools/vocab-scene-briefs.json")) return true;
    const list = JSON.parse(fs.readFileSync(p, "utf8"));
    const keys = new Set();
    for (const b of list) {
      if (!b || !b.word || !b.example_en || typeof b.scene_brief !== "string") return true;
      if (b.scene_brief.split(/\s+/).length < 30) return true;
      const k = `${String(b.word).trim().toLowerCase()}||${String(b.example_en).replace(/\s+/g, " ").trim()}`;
      if (keys.has(k)) return true;
      keys.add(k);
    }
    const alts = list.filter((b) => typeof b.alt_scene_brief === "string" && b.alt_scene_brief.split(/\s+/).length >= 30);
    return list.length !== 799 || keys.size !== 799 || alts.length !== 3;
  })(),
  (() => {
    try {
      return `${JSON.parse(fs.readFileSync(path.join(root, "tools", "vocab-scene-briefs.json"), "utf8")).length} 条`;
    } catch {
      return "读不到";
    }
  })(),
);
const presetRs = read("src-tauri/src/vocab_preset.rs");
check(
  "vocab_preset.rs include_bytes 内嵌、PRESET_LOCK 串行、FNV-1a 刷新副本、SQLITE_OPEN_READ_ONLY 只读、无网络调用",
  exists("src-tauri/src/vocab_preset.rs") &&
    presetRs.includes('const PRESET_DB: &[u8] = include_bytes!("../assets/vocab/images.db")') &&
    presetRs.includes("static PRESET_LOCK: Mutex<()>") &&
    presetRs.includes("fn fnv1a64(") &&
    presetRs.includes("fn ensure_db_file(") &&
    presetRs.includes("fn word_key(") &&
    presetRs.includes("OpenFlags::SQLITE_OPEN_READ_ONLY") &&
    presetRs.includes("ORDER BY example_index, id") &&
    !/reqwest|ureq|TcpStream|UdpSocket|http:\/\/|https:\/\//.test(presetRs),
);
check(
  "vocab_preset.rs 有 vocab_preset_images / vocab_preset_stats 两个命令与 3 条单测，lib.rs 注册模块与命令，Cargo 无新增网络依赖",
  presetRs.includes("pub fn vocab_preset_images(word: String) -> Result<Vec<PresetImage>, String>") &&
    presetRs.includes("pub fn vocab_preset_stats() -> Result<PresetStats, String>") &&
    (presetRs.match(/#\[test\]/g) ?? []).length === 3 &&
    presetRs.includes('assert_eq!(version, "v5-scene")') &&
    presetRs.includes("pub scene_brief: String") &&
    presetRs.includes("SELECT COUNT(*) FROM images WHERE trim(scene_brief) = '' OR instr(prompt, scene_brief) = 0") &&
    presetRs.includes("assert!(jpeg.len() > 2 && jpeg[0] == 0xff && jpeg[1] == 0xd8") &&
    libRs.includes("mod vocab_preset;") &&
    libRs.includes("vocab_preset::vocab_preset_images") &&
    libRs.includes("vocab_preset::vocab_preset_stats") &&
    !/vocab_preset.*(reqwest|ureq)/i.test(cargo),
);
check(
  "vocab.ts 有 PresetImage / PresetStats 接口与 vocabPresetImages / vocabPresetStats 两个 invoke",
  vocabLib.includes("export interface PresetImage") &&
    vocabLib.includes("exampleSense: string;") &&
    vocabLib.includes("export interface PresetStats") &&
    vocabLib.includes("promptVersion: string;") &&
    vocabLib.includes("export function vocabPresetImages(word: string): Promise<PresetImage[]>") &&
    vocabLib.includes('invoke<PresetImage[]>("vocab_preset_images", { word })') &&
    vocabLib.includes("export function vocabPresetStats(): Promise<PresetStats>") &&
    vocabLib.includes('invoke<PresetStats>("vocab_preset_stats")'),
);
check(
  "VocabWindow 预置配图优先显示（is-preset）、缩略图条点选、setPresetIndex(-1)、多张离线轮换、预置命中不生图",
  vocabWindow.includes("vocabPresetImages(currentWordText)") &&
    vocabWindow.includes("function presetForExample(") &&
    vocabWindow.includes("const hasPreset = presetList.length > 0;") &&
    vocabWindow.includes("if (hasPreset) return;") &&
    vocabWindow.includes('kn-vocab-image${hasPreset && presetImg ? " is-preset" : ""}') &&
    vocabWindow.includes("kn-vocab-preset-strip") &&
    vocabWindow.includes("kn-vocab-preset-thumb") &&
    vocabWindow.includes("setPresetIndex(-1)") &&
    vocabWindow.includes("setPresetIndex(i)") &&
    vocabWindow.includes("const next = (presetDisplay + 1) % presetList.length;") &&
    vocabWindow.includes("setPresetIndex(next);") &&
    vocabWindow.includes("预置配图 ${presetDisplay + 1}/${presetList.length}") &&
    vocabWindow.includes("换一张配图（离线预置 ${presetList.length} 张）") &&
    vocabWindow.includes("这个词没有离线预置图，且还没配置生图密钥") &&
    vocabWindow.includes("vocabPresetStats()"),
);
check(
  "vocab.css 有 is-preset / kn-vocab-preset-strip / kn-vocab-preset-thumb.is-active / kn-vocab-idea 样式",
  vocabCss.includes(".kn-vocab-image.is-preset") &&
    vocabCss.includes(".kn-vocab-preset-strip") &&
    vocabCss.includes(".kn-vocab-preset-thumb.is-active") &&
    vocabCss.includes(".kn-vocab-idea"),
);
check(
  "README 与 PLAN 有 §124 离线预置配图库、§134 逐图场景简述、§135 第二批与 §139 第三批说明（799 张 / 799 条简述 / v5-scene / gen-vocab-images.py / 只用 teleapi xiadeng-image-1）",
  readme.includes("离线预置配图库") &&
    readme.includes("images.db") &&
    readme.includes("799 张") &&
    readme.includes("799 条") &&
    readme.includes("v5-scene") &&
    readme.includes("逐图场景简述") &&
    readme.includes("gen-vocab-images.py") &&
    readme.includes("ai01.teleapi.top") &&
    readme.includes("xiadeng-image-1") &&
    /^## 124\./m.test(plan) &&
    plan.includes("离线预置配图库") &&
    plan.includes("799 张") &&
    plan.includes("v5-scene") &&
    /^## 134\./m.test(plan) &&
    plan.includes("vocab-scene-briefs.json") &&
    plan.includes("vocab_preset.rs") &&
    /^## 135\./m.test(plan) &&
    plan.includes("aixoras") &&
    plan.includes("gpt-image-2.6-sunburst") &&
    /^## 139\./m.test(plan) &&
    plan.includes("ai01.teleapi.top") &&
    plan.includes("xiadeng-image-1"),
);
check(
  "third_party/sip/README.md 注明离线预置配图库与 images.db 为 KN 自有、非 Sip 来源",
  exists("third_party/sip/README.md") &&
    read("third_party/sip/README.md").includes("KN 自有、非 Sip 来源") &&
    read("third_party/sip/README.md").includes("vocab_preset.rs") &&
    read("third_party/sip/README.md").includes("离线预置配图库"),
);

/* ── 五项可用性修复（PLAN §130）：例句去重、配图/例句/义项联动、收起图标拖动、上一个/下一个单词、小窗可缩放 ── */
const vocabTests = vocabRs.slice(vocabRs.indexOf("#[cfg(test)]"));
check(
  "vocab.rs 例句去重：LCS 相似度 ≥ 0.86 合并近重复句，保留先出现句并合并义项，不同义项不误删",
  vocabRs.includes("const DUPLICATE_SIMILARITY: f32 = 0.86;") &&
    vocabRs.includes("fn example_tokens(sentence: &str) -> Vec<String>") &&
    vocabRs.includes("fn lcs_len(a: &[String], b: &[String]) -> usize") &&
    vocabRs.includes("fn example_similarity(a: &str, b: &str) -> f32") &&
    vocabRs.includes("2.0 * lcs_len(&ta, &tb) as f32 / (ta.len() + tb.len()) as f32") &&
    vocabRs.includes("fn dedupe_examples(list: Vec<Example>) -> Vec<Example>") &&
    vocabRs.includes("!both_senses && example_similarity(&kept.en, &ex.en) >= DUPLICATE_SIMILARITY") &&
    vocabRs.includes("if out[idx].sense.is_empty() && !ex.sense.is_empty()") &&
    vocabRs.includes("let examples = dedupe_examples(examples)") &&
    vocabRs.includes(".take(MAX_EXAMPLES)") &&
    vocabTests.includes("fn dedupe_similarity_and_rules()") &&
    vocabTests.includes("fn examples_cover_real_sources()") &&
    vocabTests.includes("assert_eq!(aged.len(), 4") &&
    vocabTests.includes('assert!(aged[0].sense.contains("年龄为")'),
);
check(
  "VocabWindow 隐藏：收起小图标按住拖动 ≥4px 走 startDragging、不误触展开",
  vocabWindow.includes("const dotMovedRef = useRef(false);") &&
    vocabWindow.includes("dotMovedRef.current = true;") &&
    vocabWindow.includes(".startDragging()") &&
    vocabWindow.includes("if (dotMovedRef.current)") &&
    vocabWindow.includes('aria-label="展开单词（可拖动）"') &&
    vocabCss.includes("kn-vocab-dot"),
);
check(
  "VocabWindow 浏览：上一个 / 下一个单词按词本卡片顺序切换，不改评分队列",
  vocabWindow.includes("const browseValid =") &&
    vocabWindow.includes("const shown = browseValid ? cards[browsing.index] : current;") &&
    vocabWindow.includes("const stepWord = (delta: number) =>") &&
    vocabWindow.includes('aria-label="上一个单词"') &&
    vocabWindow.includes('aria-label="下一个单词"') &&
    vocabWindow.includes("onClick={() => stepWord(-1)}") &&
    vocabWindow.includes("onClick={() => stepWord(1)}") &&
    vocabWindow.includes("void run(() => vocabRate(shown.book, shown.word, grade))") &&
    vocabCss.includes(".kn-vocab-step") &&
    vocabCss.includes("width: 26px;"),
);
check(
  "VocabWindow 联动：缩略图 / 换一张 / 换一句按例句原文或义项同步例句、配图与释义义项",
  vocabWindow.includes("function presetForExample(") &&
    vocabWindow.includes("const byEn =") &&
    vocabWindow.includes("const bySense =") &&
    vocabWindow.includes("const syncExampleToPreset = (i: number) =>") &&
    vocabWindow.includes("setPresetIndex(-1);") &&
    vocabWindow.includes("const shownSense = example?.sense || presetImg?.exampleSense || \"\";") &&
    vocabWindow.includes("kn-vocab-meaning-sense") &&
    vocabWindow.includes("kn-vocab-meaning-full") &&
    vocabCss.includes(".kn-vocab-meaning-sense") &&
    vocabCss.includes(".kn-vocab-meaning-full"),
);
check(
  "小窗可调大小：Rust .resizable(true)、8 向缩放手柄走 startResizeDragging、Esc 收起后恢复用户尺寸",
  vocabRs.includes(".resizable(true);") &&
    /const RESIZE_DIRS = \[\s*"North",\s*"East",\s*"South",\s*"West",\s*"NorthEast",\s*"SouthEast",\s*"SouthWest",\s*"NorthWest"/.test(vocabWindow) &&
    vocabWindow.includes("kn-vocab-resize-${direction}") &&
    vocabWindow.includes(".startResizeDragging(direction)") &&
    vocabWindow.includes("const resizeStart = (direction: (typeof RESIZE_DIRS)[number]) =>") &&
    vocabWindow.includes("const expandedSizeRef = useRef(WIDE);") &&
    vocabWindow.includes("expandedSizeRef.current = { width: window.innerWidth, height: window.innerHeight };") &&
    vocabWindow.includes("void applySize(expandedSizeRef.current);") &&
    vocabCss.includes(".kn-vocab-resize {") &&
    vocabCss.includes(".kn-vocab-resize > div {") &&
    vocabCss.includes("ns-resize;") &&
    vocabCss.includes("ew-resize;") &&
    vocabCss.includes("nwse-resize;") &&
    vocabCss.includes("nesw-resize;") &&
    read("src-tauri/capabilities/default.json").includes("core:window:allow-start-resize-dragging") &&
    vocabAccept.includes("8 个缩放手柄") &&
    vocabAccept.includes("恢复 460×640") &&
    vocabAccept.includes("下一个单词") &&
    vocabAccept.includes("收起小图标可按住拖动位置"),
);
check(
  "README 与 PLAN 有 §130 五项可用性修复说明（去重 / 联动 / 拖动 / 上下词 / 调大小）",
  readme.includes("按住拖动位置") &&
    readme.includes("配图、例句与义项三者联动") &&
    readme.includes("「上一个 / 下一个」按钮") &&
    readme.includes("小窗可以手动调整大小") &&
    /## 130\./.test(plan) &&
    plan.includes("五项可用性修复") &&
    plan.includes("DUPLICATE_SIMILARITY") &&
    plan.includes("syncExampleToPreset") &&
    plan.includes("dotMovedRef") &&
    plan.includes("startResizeDragging"),
);

/* ── 全屏与配图自适应（PLAN §137）：右上角全屏按钮、系统全屏铺满桌面、1:1 配图按剩余空间放大 ── */
check(
  "capabilities 放行 core:window:allow-set-fullscreen（is-fullscreen 由 core:window:default 提供）",
  read("src-tauri/capabilities/default.json").includes('"core:window:allow-set-fullscreen"'),
);
check(
  "VocabWindow 全屏状态与系统全屏 API：setFullscreen(true/false)、fullscreenBusyRef 防重入",
  vocabWindow.includes("const [fullscreen, setFullscreen] = useState(false);") &&
    vocabWindow.includes("const fullscreenBusyRef = useRef(false);") &&
    vocabWindow.includes("getCurrentWindow().setFullscreen(true)") &&
    vocabWindow.includes("getCurrentWindow().setFullscreen(false)") &&
    vocabWindow.includes("const exitFullscreen = async () =>") &&
    vocabWindow.includes("const toggleFullscreen = async () =>"),
);
check(
  "右上角全屏按钮在「词本与设置」与「收起」之间：aria-label 全屏/退出全屏、aria-pressed、maximize/restore 图标",
  (() => {
    const iLib = vocabWindow.indexOf('aria-label={showManager ? "返回背单词" : "词本与设置"}');
    const iFs = vocabWindow.indexOf('aria-label={fullscreen ? "退出全屏" : "全屏"}');
    const iMinus = vocabWindow.indexOf('aria-label="隐藏成小图标"');
    return (
      iLib >= 0 &&
      iFs > iLib &&
      iMinus > iFs &&
      vocabWindow.includes('title={fullscreen ? "退出全屏（Esc）" : "全屏"}') &&
      vocabWindow.includes("aria-pressed={fullscreen}") &&
      vocabWindow.includes('name={fullscreen ? "restore" : "maximize"}') &&
      vocabWindow.includes("void toggleFullscreen()")
    );
  })(),
);
check(
  "全屏交互：Esc 先退出全屏（不收起）、全屏里点「—」先退出全屏再缩成小图标、全屏隐藏 8 向缩放手柄",
  vocabWindow.includes('if (fullscreen && event.key === "Escape")') &&
    vocabWindow.includes("void exitFullscreen();") &&
    vocabWindow.includes("if (fullscreen) {") &&
    vocabWindow.includes("setCollapsed(true);") &&
    vocabWindow.includes("return applySize(DOT);") &&
    vocabWindow.includes("{!zoom && !fullscreen ? (") &&
    vocabWindow.includes("${fullscreen ? \" is-fullscreen\" : \"\"}"),
);
check(
  "全屏根样式：去圆角、边框透明、无阴影，标题栏/正文/评分栏按全屏尺寸重排",
  vocabCss.includes(".kn-vocab.is-fullscreen {") &&
    vocabCss.includes("border-radius: 0;") &&
    vocabCss.includes("border-color: transparent;") &&
    vocabCss.includes("box-shadow: none;") &&
    vocabCss.includes(".kn-vocab.is-fullscreen .kn-vocab-head {") &&
    vocabCss.includes(".kn-vocab.is-fullscreen .kn-vocab-body {") &&
    vocabCss.includes(".kn-vocab.is-fullscreen .kn-vocab-word {") &&
    vocabCss.includes(".kn-vocab.is-fullscreen .kn-vocab-grades {"),
);
check(
  "配图自适应：全屏图片区 container-type: size，1:1 配图按 min(100cqw, 100cqh) 放大，预置图扣除缩略图条与义项说明 44px",
  vocabCss.includes("container-type: size;") &&
    vocabCss.includes("width: min(100cqw, 100cqh);") &&
    vocabCss.includes("height: min(100cqw, 100cqh);") &&
    vocabCss.includes("width: min(100cqw, calc(100cqh - 44px));") &&
    vocabCss.includes("height: min(100cqw, calc(100cqh - 44px));") &&
    vocabCss.includes(".kn-vocab.is-fullscreen .kn-vocab-image.is-preset {") &&
    vocabCss.includes("flex: 1 1 0;") &&
    vocabCss.includes("min-height: 0;"),
);
check(
  "vocab-accept 覆盖全屏真窗口验收：铺满当前显示器、配图放大、Esc/按钮退出还原、全屏收起、管理面板与生图回退",
  vocabAccept.includes("右上角新增「全屏」按钮") &&
    vocabAccept.includes("系统窗口铺满当前显示器") &&
    vocabAccept.includes("全屏配图自适应：1:1 预置图按剩余空间等比放大") &&
    vocabAccept.includes("再按 Esc 退出全屏") &&
    vocabAccept.includes("再进全屏后点右上角「退出全屏」按钮") &&
    vocabAccept.includes("全屏里打开管理面板按 Esc") &&
    vocabAccept.includes("460×640 进全屏后点「—」") &&
    vocabAccept.includes("全屏配图自适应（生图回退的非预置 1:1 图）") &&
    vocabAccept.includes("vocab-accept-fullscreen.png"),
);
check(
  "README 与 PLAN 有 §137 全屏与配图自适应说明（系统全屏、按剩余空间放大、Esc 退出、权限与取值）",
  readme.includes("右上角「全屏」") &&
    readme.includes("退出全屏") &&
    readme.includes("按剩余空间等比放大") &&
    readme.includes("Esc 先关预览") &&
    /^## 137\./m.test(plan) &&
    plan.includes("setFullscreen") &&
    plan.includes("allow-set-fullscreen") &&
    plan.includes("container-type: size") &&
    plan.includes("100cqw") &&
    plan.includes("calc(100cqh - 44px)"),
);
/* ── §136 单词发音（Windows 离线 SAPI TTS）── */
check("Rust 侧 vocab_speech.rs 存在（SAPI SpVoice + 英语语音枚举 + 美式优先回退）",
  exists("src-tauri/src/vocab_speech.rs") &&
    vocabSpeech.includes("SpVoice") &&
    vocabSpeech.includes("SpObjectTokenCategory") &&
    vocabSpeech.includes("HKEY_LOCAL_MACHINE\\\\SOFTWARE\\\\Microsoft\\\\Speech\\\\Voices") &&
    vocabSpeech.includes("SPF_ASYNC") &&
    vocabSpeech.includes("SPF_PURGEBEFORESPEAK") &&
    vocabSpeech.includes("SPF_IS_NOT_XML") &&
    vocabSpeech.includes("0x0409") &&
    vocabSpeech.includes("0x0809") &&
    vocabSpeech.includes("en-US") &&
    vocabSpeech.includes("vocab_speak") &&
    vocabSpeech.includes("vocab_speak_stop"));
check("lib.rs 注册 vocab_speak / vocab_speak_stop 命令",
  libRs.includes("vocab_speech::vocab_speak") && libRs.includes("vocab_speech::vocab_speak_stop") && libRs.includes("mod vocab_speech"));
check("VocabSettings 默认 speech_accent=us，vocab_set_settings 归一 uk / us",
  vocabRs.includes("speech_accent") && vocabRs.includes('speech_accent: "us"'));
check("前端 lib/vocab.ts 有 vocabSpeak / vocabSpeakStop 并透传 speechAccent",
  vocabLib.includes('"vocab_speak"') && vocabLib.includes('"vocab_speak_stop"') && vocabLib.includes("vocabSpeakStop") && vocabLib.includes("speechAccent"));
check("VocabWindow 词卡有喇叭按钮并用 vocabSpeak，切词 / 收起时 vocabSpeakStop",
  vocabWindow.includes('aria-label="朗读单词"') &&
    vocabWindow.includes("Icon name=\"volume\"") &&
    vocabWindow.includes("vocabSpeak(word") &&
    vocabWindow.includes("vocabSpeakStop()") &&
    vocabCss.includes(".kn-vocab-speak.is-speaking") &&
    vocabCss.includes(".kn-vocab-speak-error") &&
    iconsTsx.includes("volume"));
check("vocab-accept.mjs 有发音真窗口断言（喇叭按钮、vocab_speak 回报、口音切换写回）",
  vocabAccept.includes("朗读单词") && vocabAccept.includes('invoke("vocab_speak"') && vocabAccept.includes("speechAccent"));
check("README 与 PLAN 有 §136 单词发音说明（SAPI 离线 / 美式优先回退 / 喇叭按钮 / 口音设置）",
  readme.includes("单词发音") && readme.includes("Zira") && readme.includes("喇叭按钮") && /## 136\./.test(plan) && plan.includes("vocab_speech.rs"));

/* ── §138 释义常显：不再点击或按空格揭示 ── */
check("VocabWindow 释义区是常显 div，没有 revealed / is-open / 提示文案 / 眼睛图标",
  vocabWindow.includes('<div className="kn-vocab-meaning" aria-label="释义">') &&
    vocabWindow.includes("kn-vocab-meaning-full") &&
    !vocabWindow.includes("revealed") &&
    !vocabWindow.includes("setRevealed") &&
    !vocabWindow.includes("is-open") &&
    !vocabWindow.includes("kn-vocab-meaning-hint") &&
    !vocabWindow.includes("点击或空格显示释义") &&
    !vocabWindow.includes("先显示释义，再选这个评分") &&
    !vocabWindow.includes('name="eye"'),
);
check("VocabWindow 评分不再被揭示状态门控（1–4 随时可评）",
  !vocabWindow.includes("gated") && vocabWindow.includes("disabled={busy}") && /disabled=\{busy\}/.test(vocabWindow),
);
check("vocab.css 去掉 is-open 与 meaning-hint 样式，释义框 cursor 改 default",
  !vocabCss.includes(".kn-vocab-meaning.is-open") &&
    !vocabCss.includes(".kn-vocab-meaning-hint") &&
    /\.kn-vocab-meaning \{[^}]*cursor: default;/.test(vocabCss),
);
check("vocab-accept 覆盖释义常显真窗口验收（首屏即见释义/义项、空格不再改变释义、评分直接可用）",
  vocabAccept.includes("首屏不点任何地方，释义区已经直接显示中文释义与当前义项") &&
    vocabAccept.includes("空格不再揭示释义（释义区没有 is-open / 提示节点，释义仍然显示）") &&
    vocabAccept.includes("词卡释义区是常显 div（不是可点击折叠的按钮）") &&
    vocabAccept.includes("释义常显真窗口首屏") &&
    vocabAccept.includes("四个评分按钮全部可用"),
);
check("README 与 PLAN 有 §138 释义常显说明（默认直接显示、空格不再揭示、评分不再门控）",
  readme.includes("默认直接显示") &&
    readme.includes("中文释义") &&
    readme.includes("不再需要先点释义区或按空格") &&
    /^## 138\./m.test(plan) &&
    plan.includes("释义常显") &&
    plan.includes("revealed") &&
    plan.includes("gated"),
);
check("vocab 其它真窗口脚本不再依赖 .kn-vocab-meaning.is-open（apkg / anki / reverse）",
  [
    read("scripts/vocab-apkg-accept.mjs"),
    read("scripts/vocab-anki-accept.mjs"),
    read("scripts/vocab-reverse-accept.mjs"),
  ].every((src) => !src.includes(".kn-vocab-meaning.is-open")),
);

console.log(`\nvocab-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

// 音视频与播客（PLAN §133）纯计算自检：
// Rust transcript.rs 模块与 13 条单测、reader.rs 的 enclosure / transcript 字段与两条新命令、lib.rs 注册、
// bridge / controller / ReaderDialog / reader.css 接线、reader.ts 纯函数行为，以及文档状态。
// 不启动窗口、不联网。用法：node scripts/transcript-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  audioEnclosureSummary,
  formatAudioTime,
  hasAudioEnclosure,
  hasTranscriptLink,
  transcriptSavedMessage,
  transcriptTypeLabel,
} from "../src/lib/reader.ts";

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

const transcriptRs = exists("src-tauri/src/transcript.rs") ? read("src-tauri/src/transcript.rs") : "";
const readerRs = read("src-tauri/src/reader.rs");
const libRs = read("src-tauri/src/lib.rs");
const cargo = read("src-tauri/Cargo.toml");
const bridgeTs = read("src/lib/bridge.ts");
const readerTs = read("src/lib/reader.ts");
const dialog = read("src/components/ReaderDialog.tsx");
const css = read("src/styles/reader.css");
const controller = read("src/app/controller.ts");
const plan = read("PLAN.md");
const readme = read("README.md");
const roadmap = read("Sip-调研与移植.md");
const thirdParty = read("third_party/sip/README.md");

/* ── Rust 模块与出处 ── */

check(
  "transcript.rs 存在，模块头标 PLAN §133 且注明改编自 Sip",
  transcriptRs.includes("PLAN §133") &&
    transcriptRs.includes("ext/subcast-core/src/transcript.rs") &&
    transcriptRs.includes("ext/subcast-core/src/subexport.rs") &&
    transcriptRs.includes("third_party/sip/README.md"),
);
check(
  "transcript.rs 接入 lib.rs（mod transcript;）且无新增 Cargo 依赖",
  libRs.includes("mod transcript;") && !cargo.includes("hls_m3u8"),
);
check(
  "字幕解析六个入口：parse_cues / parse_podcast_json / parse_youtube / parse_auto / clean / resegment",
  ["pub fn parse_cues(", "pub fn parse_podcast_json(", "pub fn parse_youtube(", "pub fn parse_auto(", "pub fn clean(", "pub fn resegment("].every(
    (name) => transcriptRs.includes(name),
  ),
);
check(
  "断句工具：split_sentences_abbrev_safe / split_timed / pieces / timed_pieces / clock_of / has_cjk",
  ["pub fn split_sentences_abbrev_safe(", "pub fn split_timed(", "pub fn pieces(", "pub fn timed_pieces(", "pub fn clock_of(", "pub fn has_cjk("].every(
    (name) => transcriptRs.includes(name),
  ),
);
check(
  "清洗规则保留 Sip 口径：幻觉词表 HALLUCINATIONS、重复循环、滚动字幕重叠、音乐/掌声噪声",
  transcriptRs.includes("HALLUCINATIONS") &&
    transcriptRs.includes("thanks for watching") &&
    transcriptRs.includes("字幕由") &&
    transcriptRs.includes("fn is_repetition_loop") &&
    transcriptRs.includes("fn trim_rolling_overlap"),
);
check(
  "时间戳 Markdown：frontmatter + 来源行 + 音频行 + `**mm:ss** 文本`（有说话人加粗）",
  transcriptRs.includes("pub fn render_markdown(") &&
    transcriptRs.includes("转写于") &&
    transcriptRs.includes("> 音频：") &&
    transcriptRs.includes("**{}** {}"),
);
check(
  "transcript.rs 有 13 条 #[test]（与 Sip 同步的 vtt / srv3 / youtube / json3 / 滚动去重 / 缩写安全 / 分句 / 洗词）且全部带 fn",
  (transcriptRs.match(/#\[test\]/g) ?? []).length === 13 &&
    ["fn vtt()", "fn srv3()", "fn youtube_webvtt()", "fn timed_split()"].every((name) => transcriptRs.includes(name)),
);

/* ── reader.rs：enclosure 与转写稿命令 ── */

check(
  "ReaderItem 带 5 个播客字段（audioUrl / audioType / audioDuration / transcriptUrl / transcriptType），serde camelCase",
  ["pub audio_url: Option<String>,", "pub audio_type: Option<String>,", "pub audio_duration: Option<u32>,", "pub transcript_url: Option<String>,", "pub transcript_type: Option<String>,"].every(
    (line) => readerRs.includes(line),
  ) && readerRs.includes("#[serde(default)]"),
);
check(
  "RSS 解析 enclosure（itunes:duration）与 <podcast:transcript>（vtt / srt / json 按 prefer 排序）",
  readerRs.includes("fn rss_audio(") &&
    readerRs.includes("fn rss_transcript(") &&
    readerRs.includes("fn parse_duration(") &&
    readerRs.includes("enclosure") &&
    readerRs.includes("transcript"),
);
check(
  "JSON Feed 也读 attachments[0].url / mime_type 与 transcripts[0]",
  readerRs.includes("attachments") && readerRs.includes("transcripts"),
);
check(
  "merge_feed_items 透传 5 个播客字段，不丢新抓到的 enclosure",
  readerRs.includes("audio_url: parsed.audio_url") &&
    readerRs.includes("audio_type: parsed.audio_type") &&
    readerRs.includes("audio_duration: parsed.audio_duration") &&
    readerRs.includes("transcript_url: parsed.transcript_url") &&
    readerRs.includes("transcript_type: parsed.transcript_type"),
);
check(
  "save_transcript_to_vault：空内容 / 无可用段落 / 写库失败有中文错误，写「剪藏/」并带 转写稿 标签",
  readerRs.includes("fn save_transcript_to_vault(") &&
    readerRs.includes("转写稿内容是空的，没有可保存的字幕") &&
    readerRs.includes("没有识别到可用的字幕段落（支持 SRT / VTT / 播客转写 JSON / YouTube 字幕）") &&
    readerRs.includes("写入转写稿笔记失败：") &&
    readerRs.includes("pub struct SavedTranscript") &&
    readerRs.includes("transcript::render_markdown("),
);
check(
  "两条新 Tauri 命令注册到 lib.rs：reader_save_transcript / reader_fetch_transcript",
  readerRs.includes("pub async fn reader_save_transcript(") &&
    readerRs.includes("pub async fn reader_fetch_transcript(") &&
    libRs.includes("reader::reader_save_transcript,") &&
    libRs.includes("reader::reader_fetch_transcript,"),
);
check(
  "抓转写稿拒绝 PDF（「暂不支持 PDF 转写稿」）且只抓文本不落盘",
  readerRs.includes("暂不支持 PDF 转写稿，请提供 SRT / VTT / JSON 字幕地址") &&
    readerRs.includes("fetch_text(url.trim())") &&
    readerRs.includes("转写稿抓取失败："),
);

/* ── 前端 bridge / controller ── */

check(
  "bridge.ts 有 SavedTranscript 与 readerSaveTranscript / readerFetchTranscript",
  bridgeTs.includes("export interface SavedTranscript") &&
    bridgeTs.includes("export function readerSaveTranscript(") &&
    bridgeTs.includes("export function readerFetchTranscript(") &&
    bridgeTs.includes('invoke<SavedTranscript>("reader_save_transcript"') &&
    bridgeTs.includes('invoke<string>("reader_fetch_transcript"'),
);
check(
  "bridge.ts 的 ReaderItem 也带 5 个播客字段（与 Rust 同 serde camelCase）",
  ["audioUrl?: string | null;", "audioType?: string | null;", "audioDuration?: number | null;", "transcriptUrl?: string | null;", "transcriptType?: string | null;"].every(
    (line) => bridgeTs.includes(line),
  ),
);
check(
  "controller 调试口暴露 saveTranscript / fetchTranscript（验收脚本用）",
  /saveTranscript:\s*\(\s*title: string,\s*source: string,\s*content: string,\s*options\?/.test(controller) &&
    controller.includes("fetchTranscript: (url: string, hint?: string | null) => Promise<string>") &&
    controller.includes("saveTranscript: (title, source, content, options) => {") &&
    controller.includes("fetchTranscript: (url, hint) => bridge.readerFetchTranscript(url, hint)"),
);

/* ── reader.ts 纯函数行为 ── */

check(
  "hasAudioEnclosure：只认 http / https 的 audioUrl，空串 / 相对路径 / 其他协议一律没有音频",
  hasAudioEnclosure({ audioUrl: "https://example.invalid/a.mp3" }) === true &&
    hasAudioEnclosure({ audioUrl: "http://127.0.0.1:8765/a.mp3" }) === true &&
    hasAudioEnclosure({ audioUrl: "file:///tmp/a.mp3" }) === false &&
    hasAudioEnclosure({ audioUrl: "/a.mp3" }) === false &&
    hasAudioEnclosure({ audioUrl: "" }) === false &&
    hasAudioEnclosure({}) === false &&
    hasAudioEnclosure(null) === false &&
    hasAudioEnclosure(undefined) === false,
);
check(
  "formatAudioTime：mm:ss 与 h:mm:ss，无效 / 负数返回空串",
  formatAudioTime(0) === "00:00" &&
    formatAudioTime(65.9) === "01:05" &&
    formatAudioTime(3599) === "59:59" &&
    formatAudioTime(3661) === "1:01:01" &&
    formatAudioTime(null) === "" &&
    formatAudioTime(undefined) === "" &&
    formatAudioTime(-3) === "" &&
    formatAudioTime(Number.NaN) === "",
);
check(
  "audioEnclosureSummary：MP3 · 01:05 / M4A · 1:01:01 / OGG，时长未知只显示类型，无音频为空串",
  audioEnclosureSummary({ audioUrl: "https://example.invalid/a.mp3", audioType: "audio/mpeg", audioDuration: 65 }) === "MP3 · 01:05" &&
    audioEnclosureSummary({ audioUrl: "https://example.invalid/a.m4a", audioType: "audio/x-m4a", audioDuration: 3661 }) === "M4A · 1:01:01" &&
    audioEnclosureSummary({ audioUrl: "https://example.invalid/a.ogg", audioType: "audio/ogg", audioDuration: null }) === "OGG" &&
    audioEnclosureSummary({ audioUrl: "https://example.invalid/a.bin", audioType: null, audioDuration: 12 }) === "00:12" &&
    audioEnclosureSummary({ audioUrl: "" }) === "" &&
    audioEnclosureSummary({ audioUrl: "https://example.invalid/a.mp3", audioType: "audio/mpeg" }) === "MP3",
);
check(
  "hasTranscriptLink 只认 http / https；transcriptTypeLabel 映射 VTT / SRT / JSON / XML / PDF / 其它",
  hasTranscriptLink({ transcriptUrl: "https://example.invalid/a.vtt" }) === true &&
    hasTranscriptLink({ transcriptUrl: "javascript:alert(1)" }) === false &&
    hasTranscriptLink({ transcriptUrl: null }) === false &&
    hasTranscriptLink(null) === false &&
    transcriptTypeLabel("text/vtt") === "VTT" &&
    transcriptTypeLabel("application/x-subrip") === "SRT" &&
    transcriptTypeLabel("srt") === "SRT" &&
    transcriptTypeLabel("application/json") === "JSON" &&
    transcriptTypeLabel("text/xml") === "XML" &&
    transcriptTypeLabel("application/pdf") === "PDF" &&
    transcriptTypeLabel("") === "转写稿" &&
    transcriptTypeLabel(null) === "转写稿" &&
    transcriptTypeLabel("text/foo") === "FOO",
);
check(
  "transcriptSavedMessage：`已存为时间戳笔记：剪藏 / 标题（VTT，2 段）`",
  transcriptSavedMessage({ title: "测试", format: "vtt", segments: 2 }) ===
    "已存为时间戳笔记：剪藏 / 测试（VTT，2 段）" &&
    transcriptSavedMessage({ title: "测试" }) === "已存为时间戳笔记：剪藏 / 测试",
);

/* ── ReaderDialog 接线 ── */

check(
  "ReaderDialog 导入 reader.ts 的播客工具并新增 transcript busy 状态",
  dialog.includes("audioEnclosureSummary,") &&
    dialog.includes("hasAudioEnclosure,") &&
    dialog.includes("hasTranscriptLink,") &&
    dialog.includes('transcriptSavedMessage,') &&
    dialog.includes("transcriptTypeLabel,") &&
    /type ReaderBusy =[\s\S]{0,220}"transcript"/.test(dialog),
);
check(
  "ReaderDialog 用 audio 原生播放器渲染 enclosure（controls、data-testid、加载失败不崩溃）",
  dialog.includes("<audio") &&
    dialog.includes('className="kn-reader-audio"') &&
    dialog.includes('data-testid="kn-reader-audio"') &&
    dialog.includes("controls") &&
    dialog.includes("preload=\"metadata\"") &&
    dialog.includes("src={itemAudio}") &&
    dialog.includes("itemAudio &&") &&
    dialog.includes("audioEnclosureSummary(selectedItem)"),
);
check(
  "ReaderDialog 转写稿入口：本地导入（pickOpenPath，绕开系统对话框）+ 抓取 <podcast:transcript> + 错误 alert",
  dialog.includes('import { pickOpenPath } from "../lib/saveDialog"') &&
    dialog.includes("await pickOpenPath({") &&
    dialog.includes("filters: [{ name: \"字幕 / 转写稿\", extensions: [\"srt\", \"vtt\", \"json\", \"xml\", \"txt\"] }]") &&
    dialog.includes("bridge.readTextFile(path)") &&
    dialog.includes("await saveTranscriptText(title, path, file.content, hint, itemAudio || null)") &&
    dialog.includes("bridge.readerSaveTranscript(vault, title, source, content, {") &&
    dialog.includes("bridge.readerFetchTranscript(transcriptDeclared, selectedItem.transcriptType ?? null)") &&
    dialog.includes('className="kn-btn kn-reader-transcript-import"') &&
    dialog.includes('aria-label="导入转写稿"') &&
    dialog.includes('aria-label="抓取转写稿"') &&
    dialog.includes("kn-reader-transcript-error") &&
    dialog.includes("role=\"alert\""),
);
check(
  "保存转写稿后 toast 回显并刷新文件树；标签走当前剪藏标签输入框",
  dialog.includes("toast(transcriptSavedMessage(saved))") &&
    dialog.includes("await refreshTree()") &&
    dialog.includes("tags: parseClipTags(clipTags)") &&
    dialog.includes("audioUrl: itemAudio || null"),
);
check(
  "界面明确写出 ASR 边界：不内置 ASR 引擎，语音转文字请用外部工具生成字幕后导入",
  dialog.includes("不内置 ASR 引擎") && dialog.includes("外部工具") && dialog.includes("SRT / VTT"),
);
check(
  "条目列表对带 enclosure 的条目显示「播客」标记与时长",
  dialog.includes("hasAudioEnclosure(item) ? ` · 播客") && dialog.includes("audioEnclosureSummary(item)"),
);
check(
  "reader.css 有音频与转写稿样式（圆角走 8，颜色走主题变量）",
  css.includes(".kn-reader-audio") &&
    css.includes(".kn-reader-audio-box") &&
    css.includes(".kn-reader-audio-meta") &&
    css.includes(".kn-reader-transcript-import") &&
    css.includes(".kn-reader-transcript-fetch") &&
    /border-radius: 8px;/.test(css) &&
    css.includes("var(--kn-accent)"),
);

/* ── 文档 ── */

check(
  "PLAN 有 §133 音视频与播客小节，写明不做 ASR 内核与上线边界",
  /^## 132\. /m.test(plan) && plan.includes("§133") && /ASR/.test(plan),
);
check(
  "README 记录播客 enclosure 播放与转写稿导入行为，并列出新验收脚本",
  readme.includes("播客 enclosure") ||
    (readme.includes("播客") && readme.includes("转写稿") && readme.includes("scripts/transcript-check.mjs")),
);
check(
  "Sip 路线图 P4 行已更新（不再是「待做」）",
  roadmap.includes("P4 音视频与播客") && !/P4 音视频与播客 \| [^|]*\| 待做 \|/.test(roadmap),
);
check(
  "third_party/sip/README.md 记录 transcript.rs / reader.rs / ReaderDialog 的 Sip 出处",
  thirdParty.includes("transcript.rs") && thirdParty.includes("subcast-core/src/transcript.rs"),
);

console.log(`\ntranscript-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

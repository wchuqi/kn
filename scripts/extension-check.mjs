// 浏览器扩展（PLAN §151）自检：Chrome MV3 扩展文件（manifest / popup.html / popup.js / README）、
// KN 侧剪藏端点（reader_clip_from_extension + MCP `/api/clip`）、文档与脚本清单断言。
// 用法：node scripts/extension-check.mjs
import { spawnSync } from "node:child_process";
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

const extDir = "extensions/kn-extension";
const manifestRaw = read(`${extDir}/manifest.json`);
const manifest = JSON.parse(manifestRaw);
const html = read(`${extDir}/popup.html`);
const js = read(`${extDir}/popup.js`);
const extReadme = read(`${extDir}/README.md`);
const reader = read("src-tauri/src/reader.rs");
const mcp = read("src-tauri/src/mcp.rs");
const lib = read("src-tauri/src/lib.rs");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

/* ── 扩展文件 ── */
check("manifest：MV3、名称 KN 剪藏、版本 0.1.0、弹窗 popup.html", manifest.manifest_version === 3 && manifest.name === "KN 剪藏" && manifest.version === "0.1.0" && manifest.action?.default_popup === "popup.html");
check("manifest：权限只有 activeTab / scripting / storage", JSON.stringify(manifest.permissions) === JSON.stringify(["activeTab", "scripting", "storage"]), JSON.stringify(manifest.permissions));
check("manifest：host_permissions 只有 127.0.0.1 与 localhost", JSON.stringify(manifest.host_permissions) === JSON.stringify(["http://127.0.0.1/*", "http://localhost/*"]), JSON.stringify(manifest.host_permissions));
check("manifest：没有 background / content_scripts / web_accessible_resources / <all_urls>", !manifest.background && !manifest.content_scripts && !manifest.web_accessible_resources && !manifestRaw.includes("<all_urls>"));
check("popup.html：引用 popup.js，有令牌 / 端口输入、剪藏当前页 / 选中文字按钮与状态区", html.includes('<script src="popup.js"></script>') && html.includes('id="token"') && html.includes('id="port"') && html.includes('id="clip-page"') && html.includes('id="clip-selection"') && html.includes('id="status"') && html.includes("剪藏当前页") && html.includes("剪藏选中文字"));
check("popup.js：POST /api/clip + Bearer 令牌 + chrome.storage.local + scripting.executeScript + tabs.query", js.includes("/api/clip") && js.includes("Authorization") && js.includes("Bearer ${token}") && js.includes("chrome.storage.local") && js.includes("chrome.scripting.executeScript") && js.includes("chrome.tabs.query") && js.includes("isHttpUrl"));
check("popup.js：只连 127.0.0.1，不出现外部主机地址", js.includes("http://127.0.0.1:${port}/api/clip") && !/https?:\/\/(?!127\.0\.0\.1)/.test(js.replace(/\^https\?:\\\/\\\//g, "")), (js.match(/https?:\/\/[^\s"'`]+/g) ?? []).join(" | "));
const syntax = spawnSync(process.execPath, ["--check", path.join(root, extDir, "popup.js")], { encoding: "utf8" });
check("popup.js 语法检查（node --check）通过", syntax.status === 0, syntax.stderr ?? "");
check("扩展 README：安装步骤、令牌来源、两个按钮、接口与边界", extReadme.includes("chrome://extensions") && extReadme.includes("kn_rw_") && extReadme.includes("剪藏当前页") && extReadme.includes("剪藏选中文字") && extReadme.includes("POST http://127.0.0.1:<端口>/api/clip") && extReadme.includes("不访问外部网络"));

/* ── KN 侧剪藏端点 ── */
check("reader.rs：reader_clip_from_extension（validate_url → fetch_article → 标题 / 选中文字 → save_clip_to_vault）", reader.includes("pub async fn reader_clip_from_extension") && reader.includes("validate_url(&url)?") && reader.includes("fetch_article(parsed.as_str(), Some(&vault)") && reader.includes("## 选中文字") && reader.includes('&["浏览器扩展".to_string()]'));
check("reader.rs：reader_save_clip 仍带 #[tauri::command]（插入新函数没吃掉属性）", /#\[tauri::command\]\s*\n\s*pub async fn reader_save_clip\(/.test(reader));
check("mcp.rs：POST /api/clip 路由（读写令牌才可写、缺 url / 非法 JSON / 无库 / 抓取失败都回 400）", mcp.includes('path == "/api/clip"') && mcp.includes("mcp_write_forbidden") && mcp.includes("缺少 url") && mcp.includes("请求不是合法 JSON") && mcp.includes("还没有打开库") && mcp.includes("reader_clip_from_extension"));
check("mcp.rs：/api/clip 用 tauri::async_runtime::block_on 调异步剪藏", mcp.includes("tauri::async_runtime::block_on(crate::reader::reader_clip_from_extension"));
check("mcp.rs：Origin 允许 chrome-extension:// / moz-extension:// / safari-web-extension://", mcp.includes('clean.starts_with("chrome-extension://")') && mcp.includes('clean.starts_with("moz-extension://")') && mcp.includes('clean.starts_with("safari-web-extension://")'));
check("mcp.rs：单测覆盖扩展 Origin（10 个单测）", (mcp.match(/#\[test\]/g) ?? []).length >= 10 && mcp.includes('origin_allowed("chrome-extension://'));
check("lib.rs 仍注册 reader_save_clip（没被新函数挤掉）", lib.includes("reader::reader_save_clip"));

/* ── 文档与脚本清单 ── */
check("README 写入浏览器扩展用法与脚本清单", readme.includes("浏览器扩展") && readme.includes("kn-extension") && readme.includes("extension-check.mjs") && readme.includes("extension-accept.mjs"));
check("PLAN 记录 §151 并带来源 / 决策 / 验收", /^## 151\./m.test(plan) && plan.includes("kn-extension") && plan.includes("extension-accept") && plan.includes("/api/clip"));
check("Sip 路线图更新（浏览器扩展已完成）", route.includes("浏览器扩展") && route.includes("PLAN §151"));
check("third_party/sip 记浏览器扩展为 KN 自有（参考 Sip 扩展形态）", third.includes("§151") && third.includes("kn-extension"));

console.log(`\nextension-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

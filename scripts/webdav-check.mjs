// WebDAV 同步（PLAN §146）自检：前端纯函数（预设 / 地址与目录归一 / 校验 / 配置清洗 / 自动同步计时 /
// 结果行）+ 前后端接线是否齐。
// 用法：node scripts/webdav-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_WEBDAV_CONFIG,
  WEBDAV_AUTO_MINUTES_DEFAULT,
  WEBDAV_AUTO_MINUTES_MAX,
  WEBDAV_DEFAULT_PRESET,
  WEBDAV_DEFAULT_REMOTE_DIR,
  WEBDAV_PRESETS,
  autoSyncDue,
  cleanWebDavConfig,
  formatSyncTime,
  isLoopbackUrl,
  isWebDavPresetId,
  normalizeBaseUrl,
  normalizeRemoteDir,
  parseWebDavConfigs,
  presetUrl,
  syncReportLine,
  webdavConfigError,
  webdavConfigFor,
  webdavConfigured,
  webdavPreset,
  withWebDavConfig,
} from "../src/lib/webdav.ts";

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
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `得到 ${JSON.stringify(actual)}`);
}

/* ── 预设与默认值 ── */

eq("五个网盘预设：坚果云 / Nextcloud / 群晖 NAS / Alist / 自建", WEBDAV_PRESETS.map((p) => p.id), ["nutstore", "nextcloud", "synology", "alist", "custom"]);
eq("默认预设坚果云、默认远端目录 /KN、最新版本自动同步默认关闭", [WEBDAV_DEFAULT_PRESET, WEBDAV_DEFAULT_REMOTE_DIR, DEFAULT_WEBDAV_CONFIG.autoMinutes, DEFAULT_WEBDAV_CONFIG.enabled], ["nutstore", "/KN", 0, false]);
check("坚果云预设带官方 WebDAV 地址", webdavPreset("nutstore").url === "https://dav.jianguoyun.com/dav/" && webdavPreset("nutstore").httpsOnly === true);
check("自建预设不强制 https（允许本机 http://127.0.0.1）", webdavPreset("custom").httpsOnly === false);
eq("自动同步间隔上限 1440 分钟（一天）", WEBDAV_AUTO_MINUTES_MAX, 1440);
eq("默认自动同步间隔常量存在", typeof WEBDAV_AUTO_MINUTES_DEFAULT, "number");
check("isWebDavPresetId 只认五个预设", isWebDavPresetId("nutstore") && isWebDavPresetId("custom") && !isWebDavPresetId("dropbox") && !isWebDavPresetId(null));
eq("预设切换给出的默认地址", presetUrl("nutstore"), "https://dav.jianguoyun.com/dav/");
eq("未知预设回退到最后一个（自建）", webdavPreset("nope").id, "custom");

/* ── 地址与远端目录归一 ── */

eq("normalizeBaseUrl：去尾斜杠、去空白", normalizeBaseUrl(" https://dav.jianguoyun.com/dav/// "), "https://dav.jianguoyun.com/dav");
eq("normalizeBaseUrl：拒绝非 http(s) 与空串", [normalizeBaseUrl("ftp://x"), normalizeBaseUrl("   "), normalizeBaseUrl("dav.example.com")], [null, null, null]);
eq("normalizeBaseUrl：接受本机 http 回环", normalizeBaseUrl("http://127.0.0.1:41234/dav/"), "http://127.0.0.1:41234/dav");
eq("normalizeRemoteDir：补前导 /、去尾 /、去 . 与 ..", [normalizeRemoteDir("KN/笔记/"), normalizeRemoteDir("/a/../b/./c"), normalizeRemoteDir(""), normalizeRemoteDir(" /KN/notes / ")], ["/KN/笔记", "/a/b/c", "/", "/KN/notes"]);
eq("normalizeRemoteDir：反斜杠当分隔符", normalizeRemoteDir("a\\b"), "/a/b");
check("isLoopbackUrl：127.0.0.1 / localhost / [::1] 是，其余不是", isLoopbackUrl("http://127.0.0.1:1") && isLoopbackUrl("http://localhost:1") && isLoopbackUrl("http://[::1]:1") && !isLoopbackUrl("https://dav.jianguoyun.com/dav"));

/* ── 表单校验 ── */

const good = {
  preset: "nutstore",
  url: "https://dav.jianguoyun.com/dav/",
  remoteDir: "/KN",
  username: "me@example.com",
  password: "app-pass",
  hasPassword: false,
  autoMinutes: "15",
};
eq("合规表单无错误", webdavConfigError(good), null);
check("缺地址报错", webdavConfigError({ ...good, url: "" }) === "请先填写网盘地址。");
check("地址非 http(s) 报错", webdavConfigError({ ...good, url: "dav.example.com" }).includes("https:// 或 http://"));
check("坚果云预设用 http 非回环报错", webdavConfigError({ ...good, url: "http://dav.jianguoyun.com/dav" }).includes("需要 https://"));
eq("自建预设用本机 http 回环可以", webdavConfigError({ ...good, preset: "custom", url: "http://127.0.0.1:41234/dav" }), null);
check("缺账号报错", webdavConfigError({ ...good, username: "  " }) === "请填写账号。");
check("没密码也没存过密码报错", webdavConfigError({ ...good, password: "", hasPassword: false }) === "请填写密码（坚果云用网页版生成的应用密码）。");
eq("没密码但已存过密码可以", webdavConfigError({ ...good, password: "", hasPassword: true }), null);
check("自动同步间隔必须是 0–1440 的整数", webdavConfigError({ ...good, autoMinutes: "-1" }).includes("自动同步间隔") && webdavConfigError({ ...good, autoMinutes: "1441" }).includes("自动同步间隔") && webdavConfigError({ ...good, autoMinutes: "1.5" }).includes("自动同步间隔") && webdavConfigError({ ...good, autoMinutes: "abc" }).includes("自动同步间隔"));
eq("间隔 0 与 1440 是合法边界", [webdavConfigError({ ...good, autoMinutes: "0" }), webdavConfigError({ ...good, autoMinutes: "1440" })], [null, null]);
check("超长远端目录报错", webdavConfigError({ ...good, remoteDir: "/" + "a".repeat(201) }).includes("远端目录名太长了"));

/* ── 配置清洗 / 解析 / 存取 ── */

const cleaned = cleanWebDavConfig({
  enabled: true,
  preset: "nextcloud",
  url: " https://cloud.example.com/remote.php/dav/files/me/ ",
  remoteDir: "KN/",
  username: " me ",
  autoMinutes: 9999,
  lastSyncAt: 1700000000000,
  lastSyncSummary: "上传 1",
  lastSyncError: "",
  password: "should-never-be-stored",
});
eq("cleanWebDavConfig：归一 + 钳制间隔 + 丢掉未知字段（password 不进配置）", [cleaned.enabled, cleaned.preset, cleaned.url, cleaned.remoteDir, cleaned.username, cleaned.autoMinutes, cleaned.lastSyncAt, cleaned.lastSyncSummary], [true, "nextcloud", "https://cloud.example.com/remote.php/dav/files/me", "/KN", "me", 1440, 1700000000000, "上传 1"]);
check("cleanWebDavConfig 不保留 password / secrets 字段", !("password" in cleaned) && !JSON.stringify(cleaned).includes("should-never-be-stored"));
eq("cleanWebDavConfig：坏输入退回默认", [cleanWebDavConfig(null).url, cleanWebDavConfig("x").autoMinutes, cleanWebDavConfig({ url: "ftp://x" }).url], ["", 0, ""]);
check("parseWebDavConfigs 只收对象值、保留库路径键", (() => {
  const parsed = parseWebDavConfigs({ "D:\\a": { url: "https://x.example/dav", username: "u" }, "D:\\b": "bad", "D:\\c": null });
  return Object.keys(parsed).length === 1 && parsed["D:\\a"].url === "https://x.example/dav";
})());

const oldConfig = { ...DEFAULT_WEBDAV_CONFIG, url: "https://a.example/dav", username: "u", enabled: true };
const configs = { "D:\\v": oldConfig };
eq("webdavConfigFor：有配置取配置，没有取默认", [webdavConfigFor(configs, "D:\\v").url, webdavConfigFor(configs, "D:\\other").url, webdavConfigFor(configs, null).url], ["https://a.example/dav", "", ""]);
const allDefault = cleanWebDavConfig({});
const afterDefault = withWebDavConfig(configs, "D:\\v", allDefault);
check("withWebDavConfig：改回全默认时删掉该库的覆盖", !("D:\\v" in afterDefault));
const afterChange = withWebDavConfig(configs, "D:\\v", { ...oldConfig, remoteDir: "/Notes" });
check("withWebDavConfig：改远端目录写回且不动原对象", afterChange["D:\\v"].remoteDir === "/Notes" && configs["D:\\v"].remoteDir === "/KN");

/* ── 是否可同步 / 自动同步计时 / 结果行 ── */

check("webdavConfigured：地址 + 账号 + 有密码才算配置好", webdavConfigured(oldConfig, true) && !webdavConfigured(oldConfig, false) && !webdavConfigured({ ...oldConfig, url: "" }, true) && !webdavConfigured({ ...oldConfig, username: "" }, true));
check("autoSyncDue：关了开关 / 间隔 0 / 未到点都不触发，到点才触发", !autoSyncDue(0, 10 * 60_000, 5, false) && !autoSyncDue(0, 10 * 60_000, 0, true) && !autoSyncDue(0, 4 * 60_000, 5, true) && autoSyncDue(0, 5 * 60_000, 5, true) && autoSyncDue(1000, 5 * 60_000 + 1000, 5, true));
check("autoSyncDue：倒挂时间 / NaN 不触发", !autoSyncDue(1000, 0, 5, true) && !autoSyncDue(NaN, 5 * 60_000, 5, true));
eq("syncReportLine：五项计数拼接", syncReportLine({ uploaded: 2, downloaded: 1, remoteDeleted: 0, localDeleted: 1, conflicts: 1 }), "上传 2 · 下载 1 · 远端删除 0 · 本地删除 1 · 冲突 1");
eq("syncReportLine：缺字段按 0", syncReportLine({}), "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0");
check("formatSyncTime：未同步过返回空串，同步过给 YYYY-MM-DD HH:mm", formatSyncTime(0) === "" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(formatSyncTime(1700000000000)));

/* ── 前后端接线 ── */
const rust = read("src-tauri/src/webdav.rs");
const lib = read("src-tauri/src/lib.rs");
const cargo = read("src-tauri/Cargo.toml");
const bridge = read("src/lib/bridge.ts");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const app = read("src/App.tsx");
const dialog = read("src/components/WebDavDialog.tsx");
const titlebar = read("src/components/TitleBar.tsx");
const css = read("src/styles/webdav.css");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

check("Rust 模块存在且注册（mod webdav + 8 个命令）", lib.includes("mod webdav;") && ["webdav_status", "webdav_test", "webdav_sync_now", "webdav_save_password", "webdav_has_password", "webdav_disconnect", "webdav_reset_ledger", "webdav_ledger_count"].every((n) => lib.includes(`webdav::${n}`)));
check("Rust 命令都带 tauri::command 宏", (rust.match(/#\[tauri::command\]/g) ?? []).length >= 8);
check("Rust 不新增下载：sha2 / percent-encoding 直接声明（已锁版本）", cargo.includes('sha2 = "0.11"') && cargo.includes('percent-encoding = "2"'));
check("Rust 协议层改写自 Sip（Basic 认证 / PROPFIND / MKCOL / PUT / GET / DELETE）", ["Basic {token}", "PROPFIND", "MKCOL", "PUT", "GET", "DELETE"].every((k) => rust.includes(k)));
check("Rust 兼容坚果云：PUT 409 自动建父目录、PROPFIND 404/409 自动建根、403 当已存在", rust.includes("StatusCode::CONFLICT") && rust.includes("ensure_dir(parent)") && rust.includes("无法读取网盘目录") && rust.includes("StatusCode::FORBIDDEN"));
check("Rust 重试：429/503 退避（Retry-After，最多 4 次）且本机回环不用等", rust.includes("TOO_MANY_REQUESTS") && rust.includes("SERVICE_UNAVAILABLE") && rust.includes("max_retries = 4") && rust.includes("Retry-After") && rust.includes("is_loopback_url"));
check("Rust 路径安全：拒绝 .. 与绝对路径、跳过隐藏 / 依赖目录、只收 .md", rust.includes("safe_rel_path") && rust.includes("syncable_rel") && rust.includes("is_ignored_dir_name") && rust.includes("has_markdown_ext"));
check("Rust 台账存 .kn/webdav.json（不进版本库 / 索引）", rust.includes('const WEBDAV_STATE_FILE') && rust.includes("webdav.json") && rust.includes(".kn"));
check("Rust 计划矩阵：上传 / 下载 / 远端删 / 本地删 / 冲突 / 认领 / 忘记台账", ["SyncAction::Upload", "SyncAction::Download", "SyncAction::RemoteDelete", "SyncAction::LocalDelete", "SyncAction::Conflict", "SyncAction::Adopt", "SyncAction::Forget"].every((a) => rust.includes(a)) && rust.includes("fn plan_sync"));
check("Rust 冲突走「本地保留 + 远端冲突副本」：副本名带 .conflict-<stamp>、两端都写", rust.includes("conflict_copy_rel") && rust.includes(".conflict-") && rust.includes("write_local_note(root, &conflict_rel") && rust.includes("put_bytes(&conflict_rel"));
check("Rust 单测覆盖：plan 矩阵 / 远端未变判断 / PROPFIND 解析 / 路径安全 / SHA-256", (rust.match(/#\[test\]/g) ?? []).length >= 10 && rust.includes("sha256_known_vector"));
check("Rust 密码存 keyring（测试 / 自动化隔离到 KN-AUTOMATION）", rust.includes("webdav_secret_entry") && rust.includes("KN-AUTOMATION") && rust.includes("set_password"));

check("bridge 暴露 WebDAV 调用（status/test/sync/password/disconnect/reset/ledgerCount）", ["webdav_status", "webdav_test", "webdav_sync_now", "webdav_save_password", "webdav_has_password", "webdav_disconnect", "webdav_reset_ledger", "webdav_ledger_count"].every((n) => bridge.includes(`invoke<` ) && bridge.includes(`"${n}"`)));
check("store 有 webdavConfigs / webdavOpen / webdavHasPassword / webdavSyncedCount / webdavBusy", ["webdavConfigs", "webdavOpen", "webdavHasPassword", "webdavSyncedCount", "webdavBusy"].every((key) => store.includes(key)));
check("控制器解析与写盘 webdavConfigs（设置文件）", controller.includes("parseWebDavConfigs(data.webdavConfigs)") && controller.includes("webdavConfigs: {}") && controller.includes("webdavConfigs: moveVaultPath(settings.webdavConfigs, from, to)"));
check("控制器密码只走桥接（不进设置文件）", controller.includes("bridge.webdavSavePassword(vaultPath") && !controller.includes("settings = { ...settings, webdavConfigs: { ...settings.webdavConfigs, password"));
check("控制器函数：打开/关闭/保存/测试/同步/断开/清台账/自动同步", ["export function openWebDavDialog", "export function closeWebDavDialog", "export async function saveWebDavConfig", "export async function testWebDavConnection", "export async function syncWebDavNow", "export async function disconnectWebDav", "export async function resetWebDavLedger", "export function checkWebDavAutoSync"].every((fn) => controller.includes(fn)));
check("控制器同步前先落盘、同步后刷新文件树", controller.includes("await flush();") && controller.includes("bridge.webdavSyncNow(vault") && controller.includes("const tree = await bridge.listDir(vault);"));
check("控制器自动同步定时器 15 秒 + 启动 + 换库重置", controller.includes("startWebDavAutoTimer") && controller.includes("15_000") && controller.includes("startWebDavAutoTimer();") && controller.includes("webdavAutoAt = Date.now()"));
check("调试钩子暴露 WebDAV（window.__kn.webdav + KnDebug）", controller.includes("  webdav: {") && controller.includes("open: openWebDavDialog") && controller.includes("sync: syncWebDavNow") && controller.includes("ledgerCount: (vault: string) => bridge.webdavLedgerCount(vault)") && controller.includes("setState({ webdavHasPassword: false, webdavSyncedCount: 0 });"));
check("App 挂载 WebDavDialog 与样式", app.includes("import { WebDavDialog }") && app.includes("<WebDavDialog />") && app.includes('./styles/webdav.css'));
check("标题栏更多菜单入口", titlebar.includes("WebDAV 同步…") && titlebar.includes("openWebDavDialog"));
check("对话框控件与调用", ["aria-label=\"网盘地址\"", "aria-label=\"远端目录\"", "aria-label=\"账号\"", "aria-label=\"密码\"", "aria-label=\"自动同步间隔\"", "aria-label=\"启用自动同步\"", "kn-webdav-preset", "kn-webdav-test", "kn-webdav-sync", "kn-webdav-disconnect", "kn-webdav-clear-ledger", "kn-webdav-save", "测试连接", "立即同步", "断开", "清空台账"].every((s) => dialog.includes(s)));
check("样式类存在", css.includes(".kn-dialog.kn-webdav") && css.includes(".kn-webdav-preset") && css.includes(".kn-webdav-sync") && css.includes("min(580px"));
check("README 写入用户可见行为与脚本清单", readme.includes("WebDAV 同步") && readme.includes("webdav-check.mjs") && readme.includes("webdav-accept.mjs"));
check("PLAN 记录 §146 并带来源 / 决策 / 验收", /^## 146\./m.test(plan) && plan.includes("webdav_client.rs") && plan.includes("webdav-accept"));
check("Sip 路线图 P6 更新（WebDAV 已完成）", route.includes("WebDAV 同步") && route.includes("PLAN §146"));
check("third_party/sip 记 WebDAV 来源", third.includes("webdav_client.rs") && third.includes("§146"));

console.log(`\nwebdav-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

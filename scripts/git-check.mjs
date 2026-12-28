// 版本管理（Git）自检：前端纯函数（配置校验 / 归一 / 自动提交计时 / 提交说明）+ 前后端接线是否齐。
// 用法：node scripts/git-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_GIT_CONFIG,
  GIT_AUTO_MINUTES_DEFAULT,
  GIT_AUTO_MINUTES_MAX,
  effectiveGitConfig,
  autoCommitDue,
  cleanGitConfig,
  gitCommitMessage,
  gitConfigError,
  gitConfigFor,
  nextAutoCommitInMs,
  parseGitConfigs,
  validGitBranch,
  validGitRemote,
  withGitConfig,
} from "../src/lib/git.ts";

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

/* ── 默认值与归一 ── */
eq("默认配置", DEFAULT_GIT_CONFIG, { remote: "", branch: "main", autoMinutes: 0, push: true });
eq("非法输入退回默认", cleanGitConfig(null), DEFAULT_GIT_CONFIG);
eq("数组退回默认", cleanGitConfig([]), DEFAULT_GIT_CONFIG);
eq("去掉首尾空白并保留合法字段", cleanGitConfig({ remote: " https://github.com/a/b.git ", branch: " dev ", autoMinutes: 15, push: false }), {
  remote: "https://github.com/a/b.git",
  branch: "dev",
  autoMinutes: 15,
  push: false,
});
eq("空分支回落 main", cleanGitConfig({ branch: "  " }).branch, "main");
eq("非法分支回落 main", cleanGitConfig({ branch: "-bad" }).branch, "main");
eq("非法远程清空", cleanGitConfig({ remote: "--upload-pack=evil" }).remote, "");
eq("间隔四舍五入并夹取上限", cleanGitConfig({ autoMinutes: 99999 }).autoMinutes, GIT_AUTO_MINUTES_MAX);
eq("负数间隔夹到 0", cleanGitConfig({ autoMinutes: -5 }).autoMinutes, 0);
eq("push 缺省为 true、显式 false 保留", [cleanGitConfig({}).push, cleanGitConfig({ push: false }).push], [true, false]);

/* ── 校验 ── */
for (const branch of ["main", "master", "feature/git-sync", "release/1.2"]) {
  check(`合法分支 ${branch}`, validGitBranch(branch));
}
for (const branch of ["", " ", "-b", "a b", "a..b", "a~1", "a^", "bad:name", "x.lock", "end/", "end.", "@{0}"]) {
  check(`非法分支 ${JSON.stringify(branch)}`, !validGitBranch(branch));
}
for (const remote of [
  "",
  "https://github.com/user/repo.git",
  "http://example.com/r.git",
  "ssh://git@github.com/user/repo.git",
  "git@github.com:user/repo.git",
  "C:\\repo\\bare.git",
  "D:/repo/bare.git",
  "./bare.git",
]) {
  check(`合法远程 ${JSON.stringify(remote)}`, validGitRemote(remote));
}
for (const remote of ["-x", "--upload-pack=evil", "https://exa mple.com/r.git", "not a url", "https://x\nnext"]) {
  check(`非法远程 ${JSON.stringify(remote)}`, !validGitRemote(remote));
}
check("合法表单通过", gitConfigError({ remote: "git@github.com:a/b.git", branch: "main", autoMinutes: "5" }) === null);
check("空远程只本地提交也通过", gitConfigError({ remote: "", branch: "main", autoMinutes: "0" }) === null);
check("远程非法给错误", gitConfigError({ remote: "-x", branch: "main", autoMinutes: "5" }));
check("分支非法给错误", gitConfigError({ remote: "", branch: "a b", autoMinutes: "5" }));
check("间隔负数给错误", gitConfigError({ remote: "", branch: "main", autoMinutes: "-1" }));
check("间隔小数给错误", gitConfigError({ remote: "", branch: "main", autoMinutes: "1.5" }));
check("间隔超上限给错误", gitConfigError({ remote: "", branch: "main", autoMinutes: "9999" }));
check("间隔为空字符串按 0 处理通过", gitConfigError({ remote: "", branch: "main", autoMinutes: "" }) === null);

/* ── 按库的配置集合 ── */
const vaultA = "D:\\notes\\a";
const vaultB = "D:\\notes\\b";
let configs = {};
check("没记时取默认", gitConfigFor(configs, vaultA).autoMinutes === 0);
configs = withGitConfig(configs, vaultA, { remote: "https://github.com/u/a.git", branch: "main", autoMinutes: 10, push: true });
eq("保存一个库的配置", gitConfigsCount(configs), 1);
eq("按库取出配置", gitConfigFor(configs, vaultA), {
  remote: "https://github.com/u/a.git",
  branch: "main",
  autoMinutes: 10,
  push: true,
});
eq("另一个库仍是默认", gitConfigFor(configs, vaultB), DEFAULT_GIT_CONFIG);
configs = withGitConfig(configs, vaultA, DEFAULT_GIT_CONFIG);
eq("存回默认就删掉覆盖", gitConfigsCount(configs), 0);
eq("空路径取默认", gitConfigFor(configs, null), DEFAULT_GIT_CONFIG);
function gitConfigsCount(map) {
  return Object.keys(map).length;
}
const parsed = parseGitConfigs({
  [vaultA]: { remote: "https://github.com/u/a.git", branch: "dev", autoMinutes: 30, push: false },
  [vaultB]: "bad",
  bad: { branch: "-x", autoMinutes: -1, remote: "https://github.com/u/b.git" },
});
check("解析只留有对象的库", Object.keys(parsed).length === 2 && Boolean(parsed.bad) && !parsed[vaultB]);
eq("解析归一字段", parsed[vaultA], { remote: "https://github.com/u/a.git", branch: "dev", autoMinutes: 30, push: false });
eq("解析纠正非法字段", parsed.bad, { remote: "https://github.com/u/b.git", branch: "main", autoMinutes: 0, push: true });
eq("非对象输入得空表", parseGitConfigs("x"), {});

/* ── 已有仓库的推断配置：远程 / 分支 / 默认 5 分钟 ── */
eq("默认自动间隔是 5 分钟常量", GIT_AUTO_MINUTES_DEFAULT, 5);
eq(
  "探测到已有仓库：带出 origin / 当前分支 / 默认 5 分钟",
  effectiveGitConfig({}, vaultA, {
    available: true,
    is_repo: true,
    remote: "https://github.com/wchuqi/blog_1.git",
    branch: "main",
    error: null,
  }),
  { remote: "https://github.com/wchuqi/blog_1.git", branch: "main", autoMinutes: 5, push: true },
);
eq(
  "已有仓库但远程 / 分支为空时保留默认值，仍给 5 分钟",
  effectiveGitConfig({}, vaultA, { available: true, is_repo: true, remote: null, branch: null, error: null }),
  { remote: "", branch: "main", autoMinutes: 5, push: true },
);
eq(
  "没有仓库（尚未 init）不擅自打开自动提交",
  effectiveGitConfig({}, vaultA, { available: true, is_repo: false, remote: null, branch: "main", error: null }),
  DEFAULT_GIT_CONFIG,
);
eq(
  "探测失败不推断",
  effectiveGitConfig({}, vaultA, { available: true, is_repo: true, remote: "https://github.com/a/b.git", branch: "dev", error: "故障" }),
  DEFAULT_GIT_CONFIG,
);
eq(
  "保存过的配置原样尊重（显式 0 分钟 = 关闭，远程为空也不被覆盖）",
  effectiveGitConfig({ [vaultA]: { remote: "", branch: "dev", autoMinutes: 0, push: false } }, vaultA, {
    available: true,
    is_repo: true,
    remote: "https://github.com/a/b.git",
    branch: "main",
    error: null,
  }),
  { remote: "", branch: "dev", autoMinutes: 0, push: false },
);
eq(
  "非法探测结果被忽略",
  effectiveGitConfig({}, vaultA, { available: true, is_repo: true, remote: "--upload-pack=x", branch: "a b", error: null }),
  { remote: "", branch: "main", autoMinutes: 5, push: true },
);
eq(
  "没有当前库或 Git 不可用时取默认",
  [effectiveGitConfig({}, null, { is_repo: true, remote: "https://github.com/a/b.git", branch: "main" }), effectiveGitConfig({}, vaultA, { available: false, is_repo: true })],
  [DEFAULT_GIT_CONFIG, DEFAULT_GIT_CONFIG],
);

/* ── 自动提交计时 ── */
const min = 60_000;
check("间隔 0 永不触发", !autoCommitDue(0, 10 * min, 0));
check("满 5 分钟前不触发", !autoCommitDue(1000, 1000 + 5 * min - 1, 5));
check("满 5 分钟触发", autoCommitDue(1000, 1000 + 5 * min, 5));
check("超过间隔也触发", autoCommitDue(1000, 1000 + 9 * min, 5));
check("非法时间不触发", !autoCommitDue(NaN, 1000, 5));
check("下一次等待秒数", nextAutoCommitInMs(1000, 1000 + 2 * min, 5) === 3 * min);
check("关闭时没有下一次", nextAutoCommitInMs(1000, 1000, 0) === null);

/* ── 提交说明 ── */
const autoMsg = gitCommitMessage(new Date(2026, 11, 23, 14, 5).getTime(), true);
const manualMsg = gitCommitMessage(new Date(2026, 11, 23, 14, 5).getTime(), false);
check("自动提交说明", autoMsg === "KN 自动提交 · 2026-12-23 14:05", autoMsg);
check("手动提交说明", manualMsg === "KN 手动提交 · 2026-12-23 14:05", manualMsg);

/* ── 前后端接线 ── */
const rust = read("src-tauri/src/git.rs");
const lib = read("src-tauri/src/lib.rs");
const bridge = read("src/lib/bridge.ts");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const app = read("src/App.tsx");
const dialog = read("src/components/GitDialog.tsx");
const sidebar = read("src/components/Sidebar.tsx");
const titlebar = read("src/components/TitleBar.tsx");
const css = read("src/styles/git.css");

check("Rust 模块存在且注册", lib.includes("mod git;") && lib.includes("git::git_probe") && lib.includes("git::git_commit"));
check("Rust 命令名", rust.includes("pub async fn git_probe") && rust.includes("pub async fn git_commit"));
check("Rust 排除 .kn 目录", rust.includes('":(exclude).kn"'));
check("Rust 禁交互登录", rust.includes('"GIT_TERMINAL_PROMPT", "0"'));
check("Rust 首次提交自动初始化", rust.includes('"init", "-b"'));
check("Rust 设置远程地址", rust.includes('"remote", "add", "origin"') && rust.includes('"remote", "set-url", "origin"'));
check("Rust 推送用 -u origin", rust.includes('"push", "-u", "origin"'));
check("Rust 单测覆盖 init/排除/推送/远程基线/校验", (rust.match(/#\[test\]/g) ?? []).length >= 5);
check("Rust 首次提交接远程已有分支的基线", rust.includes('"fetch", "origin"') && rust.includes('"checkout", "-B", &branch, &format!("origin/{branch}")'));
check("Rust 禁凭据管理器交互弹窗", rust.includes('"GCM_INTERACTIVE", "never"'));
check("bridge 暴露 gitProbe / gitCommit", bridge.includes('invoke<GitStatus>("git_probe"') && bridge.includes('invoke<GitCommitResult>("git_commit"'));
check("store 有 gitConfigs / gitOpen / gitStatus / gitBusy", ["gitConfigs", "gitOpen", "gitStatus", "gitBusy"].every((key) => store.includes(key)));
check("控制器解析与写盘 gitConfigs", controller.includes("parseGitConfigs(data.gitConfigs)") && controller.includes("gitConfigs: {}"));
check("控制器保存配置 / 立即提交 / 查状态", controller.includes("export function setGitConfig") && controller.includes("export async function commitWorkspace") && controller.includes("export async function refreshGitStatus"));
check("控制器自动提交定时器 15 秒", controller.includes("startGitAutoTimer") && controller.includes("15_000") && controller.includes("checkAutoCommit"));
check("控制器打开库即探测仓库，提交与自动提交都走推断配置", controller.includes("void refreshGitStatus(vault);") && controller.includes("!settings.gitConfigs[vault] && !status") && controller.includes("effectiveGitConfig(settings.gitConfigs, vault, status)") && controller.includes("effectiveGitConfig(settings.gitConfigs, state.vault, state.gitStatus)"));
check("对话框在探测到已有仓库后回填 origin / 分支 / 5 分钟，且不覆盖用户已动过的字段", dialog.includes("effectiveGitConfig(null, vault, status)") && dialog.includes("touchedRef") && dialog.includes("GIT_AUTO_MINUTES_DEFAULT"));
check("控制器提交前先落盘", controller.includes("await flush();") && controller.includes("bridge.gitCommit("));
check("控制器调换库时搬配置", controller.includes("gitConfigs: moveVaultPath(settings.gitConfigs, from, to)"));
check("命令面板有版本管理与立即提交", controller.includes('id: "git-version"') && controller.includes('id: "git-commit"'));
check("调试钩子暴露版本管理", controller.includes("openGitDialog: typeof openGitDialog") && controller.includes("commitWorkspace: typeof commitWorkspace"));
check("App 挂载 GitDialog 与样式", app.includes("import { GitDialog }") && app.includes("<GitDialog />") && app.includes('./styles/git.css'));
check("对话框控件与调用", dialog.includes('aria-label="远程仓库地址"') && dialog.includes('aria-label="分支"') && dialog.includes('aria-label="自动提交间隔"') && dialog.includes('aria-label="提交后推送"') && dialog.includes("立即提交") && dialog.includes("setGitConfig") && dialog.includes("commitWorkspace"));
check("空间菜单入口", sidebar.includes('label="版本管理…"') && sidebar.includes("openGitDialog"));
check("标题栏更多菜单入口", titlebar.includes("版本管理…") && titlebar.includes("立即提交") && titlebar.includes("commitWorkspace"));
check("样式类存在", css.includes(".kn-dialog.kn-git") && css.includes(".kn-git-commit") && css.includes("min(460px"));
check("README 写入用户可见行为", read("README.md").includes("版本管理") && read("README.md").includes("git-check.mjs"));
check("PLAN 记录该节", read("PLAN.md").includes("## 104.") && read("PLAN.md").includes("Git"));

console.log(`git-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);

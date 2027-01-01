#!/usr/bin/env node
/**
 * GitHub Actions Windows AMD64 出包流水线与 PR 流程的静态自检。
 *
 * 只用 Node 内置模块，不改任何文件。核对 `.github/workflows/windows-setup.yml`、
 * `.github/pull_request_template.md`、`README.md`、`AGENTS.md` 与出包配置之间
 * 是否还彼此对得上（触发条件、action 版本、工具链版本、产物名、SHA256、PR 清单）。
 *
 * 用法：node scripts/ci-check.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => {
  try {
    return fs.readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
};
const exists = (rel) => fs.existsSync(path.join(root, rel));
const json = (rel) => {
  const text = read(rel);
  return text === null ? null : JSON.parse(text);
};

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`✓ ${name}`);
  } else {
    failed += 1;
    console.error(`✗ ${name}${detail ? `\n    ${detail}` : ""}`);
  }
}

const workflowPath = ".github/workflows/windows-setup.yml";
const templatePath = ".github/pull_request_template.md";
const workflow = read(workflowPath);
const template = read(templatePath);
const readme = read("README.md") ?? "";
const agents = read("AGENTS.md") ?? "";
const pkg = json("package.json");
const tauri = json("src-tauri/tauri.conf.json");
const cargo = read("src-tauri/Cargo.toml") ?? "";
const lockfile = read("pnpm-lock.yaml") ?? "";
const verifyScript = read("scripts/verify-setup.mjs") ?? "";
const prePushHook = read(".githooks/pre-push") ?? "";

const pins = {
  checkout: "actions/checkout@v7.0.1",
  pnpm: "pnpm/action-setup@v6.1.1",
  node: "actions/setup-node@v7.2.0",
  rust: "dtolnay/rust-toolchain@v1",
  cache: "Swatinem/rust-cache@v2.9.3",
  artifact: "actions/upload-artifact@v7.0.2",
  downloadArtifact: "actions/download-artifact@v8.0.2",
  release: "softprops/action-gh-release@v3.1.1",
};
const allowedUses = new Set(Object.values(pins));

check("工作流文件存在", workflow !== null, workflowPath);
check("PR 模板存在", template !== null, templatePath);
check("只有 pull_request 到 main 触发（不用不安全的 pull_request_target）", workflow !== null && !workflow.includes("pull_request_target"));
check(
  "PR 到 main、push 到 main、workflow_dispatch 三种触发齐全",
  workflow !== null &&
    /pull_request:\s*\n\s*branches:\s*\[main\]/.test(workflow) &&
    /push:\s*\n\s*branches:\s*\[main\]/.test(workflow) &&
    /workflow_dispatch:/.test(workflow),
);
check(
  "工作流默认权限只读：contents: read，没有 write-all",
  workflow !== null &&
    /permissions:\s*\n\s*contents:\s*read/.test(workflow) &&
    !/write-all/.test(workflow),
);
check(
  "发布 Release 的写权限只给独立 job：contents: write + actions: read 只出现一次，构建 job 不持有写权限",
  workflow !== null &&
    (workflow.match(/contents:\s*write/g) ?? []).length === 1 &&
    /needs:\s*windows-amd64[\s\S]*?permissions:\s*\n\s*contents:\s*write\s*\n\s*actions:\s*read\s*\n/.test(workflow),
);
check(
  "job 固定为 windows-amd64（Windows x64 runner）",
  workflow !== null && /^  windows-amd64:\s*\n\s*name:\s*windows-amd64\s*$/m.test(workflow) && /runs-on:\s*windows-latest/.test(workflow) && !/runs-on:\s*(ubuntu|macos)/.test(workflow),
);
check(
  "PR 运行有 concurrency 取消旧运行，防止重复占 runner",
  workflow !== null && /concurrency:/.test(workflow) && /cancel-in-progress:/.test(workflow),
);
check(
  "八个 action 都固定在核对过的版本标签上",
  workflow !== null &&
    Object.values(pins).every((pin) => workflow.includes(`uses: ${pin}`)) &&
    [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].every((m) => allowedUses.has(m[1])),
  JSON.stringify([...((workflow ?? "").matchAll(/uses:\s*([^\s#]+)/g))].map((m) => m[1])),
);
check(
  "工具链版本写死：Node 22、pnpm 12.8.1、Rust 1.96.1",
  workflow !== null &&
    /node-version:\s*["']?22["']?/.test(workflow) &&
    /version:\s*["']?12\.8\.1["']?/.test(workflow) &&
    /toolchain:\s*["']?1\.96\.1["']?/.test(workflow),
);
check(
  "缓存配置：pnpm 锁文件、Cargo 在 src-tauri 与 target、shared-key 为 windows-amd64",
  workflow !== null &&
    /cache:\s*pnpm/.test(workflow) &&
    /cache-dependency-path:\s*["']?pnpm-lock\.yaml/.test(workflow) &&
    /workspaces:\s*["']?src-tauri -> target/.test(workflow) &&
    /shared-key:\s*windows-amd64/.test(workflow),
);
check("pnpm 锁文件存在且 lockfileVersion 为 9", /lockfileVersion:\s*['"]?9(\.0)?['"]?/.test(lockfile), "pnpm-lock.yaml");
check(
  "编译内存纪律：CARGO_BUILD_JOBS=2、CARGO_INCREMENTAL=0",
  workflow !== null &&
    /CARGO_BUILD_JOBS:\s*["']?2["']?/.test(workflow) &&
    /CARGO_INCREMENTAL:\s*["']?0["']?/.test(workflow),
);
check("CI 用冻结锁文件安装依赖：pnpm install --frozen-lockfile", workflow !== null && /run:\s*pnpm install --frozen-lockfile/.test(workflow));
check(
  "package 脚本 = tauri build + verify-setup 校验，CI 直接跑 pnpm package",
  pkg?.scripts?.package === "tauri build && node scripts/verify-setup.mjs" &&
    verifyScript.includes("NSIS CRC") &&
    verifyScript.includes("0xdeadbeef") &&
    workflow !== null &&
    /run:\s*pnpm package/.test(workflow),
);
check(
  "tauri.conf：bundle.active、targets 含 nsis、currentUser 中文安装包",
  tauri?.bundle?.active === true &&
    Array.isArray(tauri?.bundle?.targets) &&
    tauri.bundle.targets.includes("nsis") &&
    tauri?.bundle?.windows?.nsis?.installMode === "currentUser" &&
    tauri?.bundle?.windows?.nsis?.languages?.includes("SimpChinese"),
);
const cargoVersion = cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1] ?? "";
check(
  "版本号三处一致：package.json、tauri.conf.json、src-tauri/Cargo.toml",
  pkg?.version !== undefined && pkg.version === tauri?.version && pkg.version === cargoVersion,
  `package=${pkg?.version} tauri=${tauri?.version} cargo=${cargoVersion}`,
);
const productName = tauri?.productName ?? "";
const setupName = `${productName}_${tauri?.version ?? ""}_x64-setup.exe`;
check("按当前配置推出的安装包名符合 Tauri NSIS 命名", setupName === "KN_0.11.0_x64-setup.exe", setupName);
check(
  "CI 从 bundle/nsis 取最新 *-setup.exe，而不是写死文件名",
  workflow !== null &&
    workflow.includes("$bundleDir = \"src-tauri/target/release/bundle/nsis\"") &&
    workflow.includes("-Filter \"*-setup.exe\"") &&
    workflow.includes("Sort-Object LastWriteTime -Descending"),
);
check(
  "CI 计算 SHA256、写 SHA256SUMS.txt、写到 step summary",
  workflow !== null &&
    workflow.includes("Get-FileHash $target -Algorithm SHA256") &&
    workflow.includes("SHA256SUMS.txt") &&
    workflow.includes("$env:GITHUB_STEP_SUMMARY"),
);
check(
  "上传 artifact kn-windows-amd64-setup，路径为 ci-artifact/windows-amd64/*，缺失即失败",
  workflow !== null &&
    workflow.includes("name: kn-windows-amd64-setup") &&
    workflow.includes("path: src-tauri/target/ci-artifact/windows-amd64/*") &&
    workflow.includes("if-no-files-found: error"),
);
const order = [
  `uses: ${pins.checkout}`,
  `uses: ${pins.pnpm}`,
  `uses: ${pins.node}`,
  `uses: ${pins.rust}`,
  `uses: ${pins.cache}`,
  "- name: 读取版本号（用于 Release 标签）",
  "run: pnpm install --frozen-lockfile",
  "run: pnpm package",
  "- name: 准备产物与 SHA256",
  `uses: ${pins.artifact}`,
].map((needle) => workflow?.indexOf(needle) ?? -1);
check(
  "构建 job 步骤顺序正确：检出→pnpm→Node→Rust→缓存→版本号→依赖→出包→产物→上传",
  order.every((i) => i >= 0) && order.every((i, n) => n === 0 || i > order[n - 1]),
  JSON.stringify(order),
);
check("出包与校验步骤不允许失败继续（没有 continue-on-error: true）", workflow !== null && !/continue-on-error:\s*true/.test(workflow));
check("工作流不使用 secrets、不依赖未签名密钥", workflow !== null && !/secrets\./i.test(workflow));
check(
  "PR 模板要求临时分支、main、作业须知、本地验收与 ci-check",
  template !== null &&
    ["临时分支", "`main`", "node tools/agents-check.mjs", "pnpm build", "node scripts/ci-check.mjs"].every((s) => template.includes(s)),
);
check(
  "PR 模板要求 windows-amd64 绿灯、artifact kn-windows-amd64-setup、SHA256SUMS.txt 与 verify-setup",
  template !== null &&
    ["windows-amd64", "kn-windows-amd64-setup", "SHA256SUMS.txt", "scripts/verify-setup.mjs"].every((s) => template.includes(s)),
);
check(
  "README 写明临时分支 / origin/main / PR 到 main 的流程",
  readme.includes("临时分支") && readme.includes("origin/main") && readme.includes("main"),
);
check(
  "README 写明工作流文件、job、artifact、SHA256 校验与 ci-check",
  readme.includes(workflowPath) && readme.includes("windows-amd64") && readme.includes("kn-windows-amd64-setup") && readme.includes("SHA256SUMS.txt") && readme.includes("scripts/ci-check.mjs"),
);
check(
  "README 与 AGENTS 都记录仓库已公开且 main 已启用服务端分支保护（required check windows-amd64）",
  readme.includes("服务端分支保护") &&
    readme.includes("仓库已公开") &&
    readme.includes("windows-amd64") &&
    agents.includes("服务端分支保护") &&
    agents.includes("仓库已公开") &&
    agents.includes("windows-amd64"),
);
check(
  "README 写明公开仓库下载 Release 无需登录，不再保留私有仓库需登录的旧说法",
  readme.includes("无需登录") && !readme.includes("私有仓库需登录"),
);
check(
  "AGENTS 新增「分支与出包」规矩并引用工作流、PR 模板、ci-check",
  agents.includes("分支与出包") &&
    agents.includes("主分支是 `main`") &&
    agents.includes("临时分支") &&
    agents.includes(workflowPath) &&
    agents.includes(".github/pull_request_template.md") &&
    agents.includes("scripts/ci-check.mjs") &&
    agents.includes("kn-windows-amd64-setup") &&
    agents.includes("SHA256SUMS.txt") &&
    agents.includes("windows-amd64"),
);
check(
  "本地 pre-push 钩子拦截直推 main，保留删除分支与显式绕过口子，README 写明启用方式",
  prePushHook.includes("refs/heads/main") &&
    prePushHook.includes("exit 1") &&
    prePushHook.includes("(delete)") &&
    prePushHook.includes("KN_ALLOW_PUSH_MAIN") &&
    readme.includes("core.hooksPath .githooks") &&
    readme.includes(".githooks/pre-push"),
);
const releaseJob = workflow?.slice(workflow.indexOf("  publish-release:")) ?? "";
check(
  "发布 job 只在 main 的 push / workflow_dispatch 运行，PR 不触发；依赖 windows-amd64 成功",
  workflow !== null &&
    /^  publish-release:\s*\n\s*name:\s*发布 GitHub Release\s*\n\s*needs:\s*windows-amd64\s*\n\s*if:\s*github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'\s*\n\s*runs-on:\s*windows-latest/m.test(workflow),
);
check(
  "发布 job 用 actions/download-artifact 下载本次运行的 kn-windows-amd64-setup",
  releaseJob.includes("uses: actions/download-artifact@v8.0.2") &&
    releaseJob.includes("name: kn-windows-amd64-setup") &&
    releaseJob.includes("path: release/windows-amd64"),
);
check(
  "发布 job 上传前重新校验下载包的 SHA256（对照 SHA256SUMS.txt）并跑 verify-setup 的 NSIS CRC",
  releaseJob.includes("Get-FileHash $setup.FullName -Algorithm SHA256") &&
    releaseJob.includes("SHA256SUMS.txt") &&
    releaseJob.includes("node scripts/verify-setup.mjs $setup.FullName"),
);
check(
  "Release 标签 v<package.json version>，使用 softprops/action-gh-release 固定版本，目标为本次 commit",
  releaseJob.includes("uses: softprops/action-gh-release@v3.1.1") &&
    releaseJob.includes("tag_name: v${{ needs.windows-amd64.outputs.version }}") &&
    releaseJob.includes("name: KN v${{ needs.windows-amd64.outputs.version }}") &&
    releaseJob.includes("target_commitish: ${{ github.sha }}") &&
    /"version=\$\(\$package\.version\)" >> \$env:GITHUB_OUTPUT/.test(workflow ?? ""),
);
check(
  "Release 附件为 setup.exe 与 SHA256SUMS.txt，缺失即失败，覆盖同名附件，标为最新版，并生成说明",
  releaseJob.includes("body_path: release-body.md") &&
    releaseJob.includes("generate_release_notes: true") &&
    releaseJob.includes("release/windows-amd64/*-setup.exe") &&
    releaseJob.includes("release/windows-amd64/SHA256SUMS.txt") &&
    releaseJob.includes("fail_on_unmatched_files: true") &&
    releaseJob.includes("overwrite_files: true") &&
    releaseJob.includes("make_latest: true"),
);
check(
  "发布 job 里没有 continue-on-error、没有 secrets、没有本地路径",
  !/continue-on-error:\s*true/.test(releaseJob) && !/secrets\./i.test(releaseJob) && !/[A-Z]:\\\\|D:\/kn/.test(releaseJob),
);
check(
  "PR 模板提醒：Release 由合并后 main 运行自动发布，PR 只验证构建与 Artifact",
  template !== null && template.includes("Releases") && template.includes("合并后"),
);
check(
  "README 与 AGENTS 写明 GitHub Release 自动发布（v<版本>、附件、写权限只在发布 job）",
  readme.includes("GitHub Release") &&
    readme.includes("v0.11.0") &&
    readme.includes("publish-release") &&
    agents.includes("GitHub Release") &&
    agents.includes("publish-release"),
);

const total = passed + failed;
if (failed > 0) {
  console.error(`CI 自检：通过 ${passed}/${total}，失败 ${failed}`);
  process.exitCode = 1;
} else {
  console.log(`CI 自检：通过 ${passed}/${total}`);
}

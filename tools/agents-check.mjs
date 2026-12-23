#!/usr/bin/env node
/**
 * 核对 AGENTS.md 的规矩条目还在，以及它引用的文档/脚本真的存在。
 *
 * `build-setup.bat` 每次运行（成功、失败、中止）都会调用它：只警告、不挡打包，
 * 但少了哪一条会逐条打印出来。改了 AGENTS.md 的结构就顺手改这里的 needles。
 *
 * 用法：node tools/agents-check.mjs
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

const agents = read("AGENTS.md");
const groups = [
  {
    label: "先读什么：四份必读与 ArcMD 源码副本",
    needles: ["PLAN.md", "README.md", "ArcMD-调研与借鉴.md", "arcmd-inspect", "internal/prefs/style.go"],
  },
  {
    label: "红线：不换栈、不 fork、不搬内核、不做虚拟化、不做复制品",
    needles: ["不换技术栈", "不 fork ArcMD", "Fenwick", "IME 内核", "不做虚拟化渲染", "复制品"],
  },
  {
    label: "观感：规格即源码、要写出处、改观感要同时改断言与文档",
    needles: ["规格即源码", "文件:行号", "theme.go:360-371", "pick(light, dark, darknessOf(bg))", "行高 28"],
  },
  {
    label: "性能：边界是记录（打开/保存/打字的实测数字）",
    needles: ["打开约 1.3 s", "快路径", "120 ms/键", "perf-large"],
  },
  {
    label: "验收与文档：check/accept 两种脚本、必跑清单、README 清单",
    needles: ["*-check.mjs", "*-accept.mjs", "tsc --noEmit", "space-check.mjs", "geometry-accept.mjs", "KN_EXE=1"],
  },
  {
    label: "补丁纪律：锚点唯一、别跨文件拿注释、tmp 脚本清零",
    needles: ["锚点必须唯一", "只存在于另一个文件里的注释", "scripts/tmp-*.mjs", "清零"],
  },
  {
    label: "这份文件自己有检查",
    needles: ["tools/agents-check.mjs", "build-setup.bat"],
  },
  {
    label: "记忆库：开工前读 index、收工前写日志、与 PLAN/README 分工",
    needles: ["memory/index.md", "memory/日志/", "长期记忆"],
  },
];

const referenced = [
  "PLAN.md",
  "README.md",
  "ArcMD-调研与借鉴.md",
  "scripts/space-check.mjs",
  "scripts/geometry-accept.mjs",
  "build-setup.bat",
  "memory/index.md",
];

let bad = 0;
if (agents === null) {
  console.log("  ✗ AGENTS.md 不存在——这份「作业须知」是规矩的落点，必须留在工作区根目录。");
  process.exit(1);
}

for (const group of groups) {
  const missing = group.needles.filter((needle) => !agents.includes(needle));
  if (missing.length === 0) {
    console.log(`  ✓ ${group.label}`);
  } else {
    bad += 1;
    console.log(`  ✗ ${group.label}：少了 ${missing.map((m) => `「${m}」`).join("、")}`);
  }
}

const lost = referenced.filter((rel) => !fs.existsSync(path.join(root, rel)));
if (lost.length > 0) {
  bad += 1;
  console.log(`  ✗ AGENTS.md 提到的文件不在工作区：${lost.join("、")}`);
} else {
  console.log(`  ✓ AGENTS.md 提到的 ${referenced.length} 个文件都在`);
}

console.log(`  AGENTS.md 规矩：通过 ${groups.length + 1 - bad}/${groups.length + 1} 项`);
process.exit(bad === 0 ? 0 : 1);

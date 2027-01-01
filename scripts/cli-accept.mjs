// KN 命令行（PLAN §148）验收：直接跑编译好的 `src-tauri/target/debug/kn-cli.exe`（不启动窗口）。
// 覆盖：--version / --help、vault / list / search / read / tags / new / write / doctor 的文本与 --json 输出、
// --vault / --vault= / KN_VAULT / 当前目录四种库定位、--folder / --limit / --max-chars / --content / --append、
// 同名新建 -2 后缀、路径穿越与隐藏目录被拒（退出码 1）、未知命令 / 缺参数 / 未知选项（退出码 2）、
// 缺库（退出码 1）、mcp stdio（initialize / notifications 不回 / tools/list 只读 5 个与 --write 8 个 /
// tools/call 搜笔记 / 只读调写工具被拒 / 写工具新建与追加 / ping / 未知方法 / 非法 JSON -32700）。
//
// 用法：
//   node scripts/cli-accept.mjs
//   KN_CLI_EXE=<路径> node scripts/cli-accept.mjs   # 指定别的 kn-cli.exe
//
// 报告写到 samples/reports/cli-accept.json。
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.env.KN_CLI_EXE ?? path.join(root, "src-tauri", "target", "debug", "kn-cli.exe");
const VERSION = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-cli-accept-${process.pid}`);
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail ?? "") });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

function run(args, options = {}) {
  const res = spawnSync(EXE, args, {
    cwd: options.cwd ?? vault,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: "utf8",
    timeout: 20000,
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", error: res.error ? String(res.error) : "" };
}

function writeVault(rel, text) {
  const p = path.join(vault, ...rel.split("/"));
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
  return p;
}

/** 跑 `kn-cli mcp` stdio：喂入若干行，收集 stdout 的 JSON 行。 */
function runStdio(args, lines) {
  return new Promise((resolve) => {
    const child = spawn(EXE, args, { cwd: vault, env: { ...process.env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      err += d.toString("utf8");
    });
    child.on("close", (code) => {
      const responses = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return { raw: l };
          }
        });
      resolve({ code, responses, stderr: err });
    });
    for (const line of lines) child.stdin.write(`${line}\n`);
    child.stdin.end();
  });
}

async function main() {
  mkdirSync(reports, { recursive: true });
  rmSync(vault, { recursive: true, force: true });
  writeVault("会议纪要.md", "# 会议纪要\n\n第一段：离线索引每五分钟刷新一次。\n\n第二段：增量同步只发送变更过的文件。\n");
  writeVault("笔记/读书.md", "---\ntags: [读书, 方法]\n---\n\n# 读书\n\n深度工作的四步法 #专注 #方法\n");
  writeVault("assets/附件.txt", "非 Markdown 附件");
  writeVault(".kn/state.json", "{}");
  writeVault("README.md", "# 库说明");

  check("找到 kn-cli.exe（先 cargo build --bin kn-cli --offline）", existsSync(EXE), EXE);

  // ① 版本与帮助。
  const ver = run(["--version"]);
  check(`--version → kn-cli ${VERSION}，退出码 0`, ver.status === 0 && ver.stdout.trim() === `kn-cli ${VERSION}`, JSON.stringify(ver));
  const help = run(["--help"]);
  check("--help 列出全部子命令与全局选项，退出码 0", help.status === 0 && ["vault", "list", "search", "read", "tags", "new", "write", "doctor", "mcp", "--vault", "--json"].every((s) => help.stdout.includes(s)), help.stdout.slice(0, 120));
  const noArgs = run([]);
  check("无参数等同 --help（退出码 0）", noArgs.status === 0 && noArgs.stdout.includes("用法："));

  // ② 库定位：当前目录 / --vault / --vault= / KN_VAULT。
  const vaultDefault = run(["vault"]);
  check("vault（缺省用当前目录）→ 文本含库路径与「笔记：3 篇」", vaultDefault.status === 0 && vaultDefault.stdout.includes("笔记：3 篇") && vaultDefault.stdout.includes(vault), vaultDefault.stdout);
  const vaultJson = run(["vault", "--json"]);
  const vaultData = JSON.parse(vaultJson.stdout);
  check("vault --json → noteCount=3、totalBytes>0、vault 路径", vaultJson.status === 0 && vaultData.noteCount === 3 && vaultData.totalBytes > 0 && vaultData.vault.replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase(), JSON.stringify(vaultData));
  const vaultFlag = run(["vault", "--vault", vault], { cwd: os.tmpdir() });
  check("--vault <路径> 从别的目录也能定位库", vaultFlag.status === 0 && vaultFlag.stdout.includes("笔记：3 篇"), vaultFlag.stdout);
  const vaultEq = run(["vault", `--vault=${vault}`], { cwd: os.tmpdir() });
  check("--vault=<路径> 等号写法同样可用", vaultEq.status === 0 && vaultEq.stdout.includes("笔记：3 篇"));
  const vaultEnv = run(["vault"], { cwd: os.tmpdir(), env: { KN_VAULT: vault } });
  check("KN_VAULT 环境变量定位库", vaultEnv.status === 0 && vaultEnv.stdout.includes("笔记：3 篇"), vaultEnv.stdout);

  // ③ list / search / read / tags。
  const list = run(["list"]);
  check("list → 列出 会议纪要.md 与 笔记/读书.md", list.status === 0 && list.stdout.includes("会议纪要.md") && list.stdout.includes("笔记/读书.md"), list.stdout);
  const listFolder = run(["list", "--folder", "笔记", "--json"]);
  const listFolderData = JSON.parse(listFolder.stdout);
  check("list --folder 笔记 --json → 只列 笔记/读书.md", listFolder.status === 0 && listFolderData.notes.length === 1 && listFolderData.notes[0].path === "笔记/读书.md", JSON.stringify(listFolderData.notes?.map((n) => n.path)));
  const listLimit = run(["list", "--limit", "1", "--json"]);
  check("list --limit 1 → 只返回 1 条", listLimit.status === 0 && JSON.parse(listLimit.stdout).notes.length === 1);

  const search = run(["search", "增量同步"]);
  check("search 增量同步 → 命中 会议纪要.md:5 与片段", search.status === 0 && search.stdout.includes("会议纪要.md:5") && search.stdout.includes("增量同步"), search.stdout);
  const searchJson = run(["search", "增量同步", "--json"]);
  const searchData = JSON.parse(searchJson.stdout);
  check("search --json → hits[0].path=会议纪要.md、line=5、score>0", searchJson.status === 0 && searchData.hits[0].path === "会议纪要.md" && searchData.hits[0].line === 5 && searchData.hits[0].score > 0, JSON.stringify(searchData.hits[0]));
  const searchNone = run(["search", "不存在的词xyz"]);
  check("search 无命中 → 文本「没有找到「…」。」、退出码 0", searchNone.status === 0 && searchNone.stdout.includes("没有找到"), searchNone.stdout);

  const read = run(["read", "笔记/读书.md"]);
  check("read 笔记/读书.md → 输出正文（含「深度工作的四步法」）", read.status === 0 && read.stdout.includes("深度工作的四步法"), read.stdout.slice(0, 80));
  const readJson = run(["read", "笔记/读书.md", "--max-chars", "10", "--json"]);
  const readData = JSON.parse(readJson.stdout);
  check("read --max-chars 10 --json → truncated=true、content 恰好 10 个字符、title=读书", readJson.status === 0 && readData.truncated === true && [...readData.content].length === 10 && readData.title === "读书", JSON.stringify({ truncated: readData.truncated, len: [...(readData.content ?? "")].length, title: readData.title }));

  const tags = run(["tags"]);
  check("tags → 含 #读书 ×1、#方法 ×2、#专注 ×1", tags.status === 0 && tags.stdout.includes("#读书 ×1") && tags.stdout.includes("#方法 ×2") && tags.stdout.includes("#专注 ×1"), tags.stdout);
  const tagsJson = run(["tags", "--json"]);
  const tagsData = JSON.parse(tagsJson.stdout);
  check("tags --json → tags 数组含 读书 / 方法 / 专注", tagsJson.status === 0 && ["读书", "方法", "专注"].every((t) => tagsData.tags.some((x) => x.tag === t)), JSON.stringify(tagsData.tags));

  // ④ new / write（覆盖与追加）/ 同名后缀 / 路径安全。
  const created = run(["new", "CLI 验收", "--content", "# CLI 验收\n\n第一行。"]);
  check("new 'CLI 验收' → 新建 CLI 验收.md 并写盘", created.status === 0 && created.stdout.includes("已新建：CLI 验收.md") && existsSync(path.join(vault, "CLI 验收.md")), created.stdout);
  const createdAgain = run(["new", "CLI 验收", "--json"]);
  check("同名再 new → 自动加 -2 后缀（CLI 验收-2.md）", createdAgain.status === 0 && JSON.parse(createdAgain.stdout).path === "CLI 验收-2.md", createdAgain.stdout);
  const appended = run(["write", "CLI 验收.md", "--content", "第二行。", "--append"]);
  const afterAppend = readFileSync(path.join(vault, "CLI 验收.md"), "utf8");
  check("write --append → 追加到末尾（第一行与第二行都在）", appended.status === 0 && appended.stdout.includes("append") && afterAppend.includes("第一行。") && afterAppend.includes("第二行。"), afterAppend.slice(0, 80));
  const overwritten = run(["write", "CLI 验收.md", "--content", "覆盖后的内容", "--json"]);
  check("write（默认覆盖）→ 文件内容变成「覆盖后的内容」", overwritten.status === 0 && JSON.parse(overwritten.stdout).mode === "overwrite" && readFileSync(path.join(vault, "CLI 验收.md"), "utf8") === "覆盖后的内容");

  const traversal = run(["write", "../escape.md", "--content", "x"]);
  check("write '../escape.md' → 退出码 1、stderr 提示 ..、库外没有写出文件", traversal.status === 1 && traversal.stderr.includes("..") && !existsSync(path.join(path.dirname(vault), "escape.md")), JSON.stringify(traversal));
  const hidden = run(["write", ".kn/x.md", "--content", "x"]);
  check("write '.kn/x.md' → 退出码 1、stderr 提示隐藏项", hidden.status === 1 && hidden.stderr.includes("隐藏项") && !existsSync(path.join(vault, ".kn", "x.md")), JSON.stringify(hidden));
  const nonMd = run(["write", "assets/x.txt", "--content", "x"]);
  check("write 非 .md → 退出码 1", nonMd.status === 1 && nonMd.stderr.includes(".md"), JSON.stringify(nonMd));

  // ⑤ doctor。
  const doctor = run(["doctor", "--json"]);
  const doctorData = JSON.parse(doctor.stdout);
  check("doctor --json → version / vault / noteCount / toolsCount=8 / protocolVersion=2025-03-26 / mcpPreferredPort=41938", doctor.status === 0 && doctorData.version === VERSION && doctorData.toolsCount === 8 && doctorData.protocolVersion === "2025-03-26" && doctorData.mcpPreferredPort === 41938 && doctorData.noteCount >= 3, JSON.stringify(doctorData));
  const doctorText = run(["doctor"]);
  check("doctor 文本含 kn-cli 版本、库、工具数与 MCP 首选端口", doctorText.status === 0 && doctorText.stdout.includes(`kn-cli ${VERSION}`) && doctorText.stdout.includes("工具") && doctorText.stdout.includes("41938"), doctorText.stdout);

  // ⑥ 用法错误（退出码 2）与运行错误（退出码 1）。
  const unknown = run(["nope"]);
  check("未知命令 → 退出码 2、stderr 提示未知命令", unknown.status === 2 && unknown.stderr.includes("未知命令"), JSON.stringify(unknown));
  const missingQuery = run(["search"]);
  check("search 缺关键字 → 退出码 2", missingQuery.status === 2 && missingQuery.stderr.includes("需要关键字"), JSON.stringify(missingQuery));
  const missingContent = run(["write", "a.md"]);
  check("write 缺 --content → 退出码 2", missingContent.status === 2 && missingContent.stderr.includes("--content"), JSON.stringify(missingContent));
  const badFlag = run(["list", "--bogus"]);
  check("未知选项 → 退出码 2", badFlag.status === 2 && badFlag.stderr.includes("未知选项"), JSON.stringify(badFlag));
  const badLimit = run(["list", "--limit", "abc"]);
  check("--limit 非数字 → 退出码 2", badLimit.status === 2 && badLimit.stderr.includes("非负整数"), JSON.stringify(badLimit));
  const missingVault = run(["vault", "--vault", path.join(os.tmpdir(), `kn-cli-missing-${process.pid}`)], { cwd: os.tmpdir() });
  check("缺库 → 退出码 1、stderr 提示库目录不存在", missingVault.status === 1 && missingVault.stderr.includes("库目录不存在"), JSON.stringify(missingVault));

  // ⑦ mcp stdio（只读）。
  const readLines = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "cli-accept", version: "1" } } }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "kn_search_notes", arguments: { query: "增量同步" } } }),
    JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "kn_write_note", arguments: { path: "stdio 不该写.md", content: "x" } } }),
    JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" }),
    JSON.stringify({ jsonrpc: "2.0", id: 6, method: "nope/nope" }),
    "not json",
  ];
  const stdioRead = await runStdio(["mcp"], readLines);
  const byId = (id) => stdioRead.responses.find((r) => r.id === id);
  check("mcp stdio 只读：8 行输入 → 7 条响应（通知不回）", stdioRead.code === 0 && stdioRead.responses.length === 7, JSON.stringify({ code: stdioRead.code, count: stdioRead.responses.length, stderr: stdioRead.stderr.slice(0, 120) }));
  check("stdio initialize → serverInfo.name=kn-cli、protocolVersion=2025-03-26", byId(1)?.result?.serverInfo?.name === "kn-cli" && byId(1)?.result?.protocolVersion === "2025-03-26", JSON.stringify(byId(1)?.result?.serverInfo ?? byId(1)));
  check("stdio 只读 tools/list → 5 个工具，不含写工具", (byId(2)?.result?.tools ?? []).length === 5 && !(byId(2)?.result?.tools ?? []).some((t) => ["kn_write_note", "kn_create_note", "kn_append_note"].includes(t.name)), JSON.stringify((byId(2)?.result?.tools ?? []).map((t) => t.name)));
  check("stdio tools/call kn_search_notes → 命中 会议纪要.md", byId(3)?.result?.isError === false && byId(3)?.result?.structuredContent?.hits?.[0]?.path === "会议纪要.md", JSON.stringify(byId(3)?.result?.structuredContent?.hits?.[0] ?? byId(3)));
  check("stdio 只读调 kn_write_note → isError=true、文件未创建", byId(4)?.result?.isError === true && !existsSync(path.join(vault, "stdio 不该写.md")), JSON.stringify(byId(4)?.result?.content?.[0]?.text ?? byId(4)));
  check("stdio ping → result {}；未知方法 → -32601；非法 JSON → -32700", byId(5)?.result && Object.keys(byId(5).result).length === 0 && byId(6)?.error?.code === -32601 && stdioRead.responses.some((r) => r.error?.code === -32700), JSON.stringify({ ping: byId(5), unknown: byId(6)?.error, parse: stdioRead.responses.find((r) => r.error?.code === -32700)?.error }));

  // ⑧ mcp stdio（--write）：8 个工具、新建与追加。
  const writeLines = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "kn_create_note", arguments: { title: "stdio 新建", content: "# stdio 新建\n\n第一行。" } } }),
    JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "kn_append_note", arguments: { path: "stdio 新建.md", content: "第二行。" } } }),
  ];
  const stdioWrite = await runStdio(["mcp", "--write"], writeLines);
  const wById = (id) => stdioWrite.responses.find((r) => r.id === id);
  check("mcp --write tools/list → 8 个工具（含写工具）", (wById(2)?.result?.tools ?? []).length === 8 && (wById(2)?.result?.tools ?? []).some((t) => t.name === "kn_write_note"), JSON.stringify((wById(2)?.result?.tools ?? []).map((t) => t.name)));
  const stdioFile = path.join(vault, "stdio 新建.md");
  const stdioText = existsSync(stdioFile) ? readFileSync(stdioFile, "utf8") : "";
  check("mcp --write kn_create_note + kn_append_note → 新建并追加（两行都在）", wById(3)?.result?.isError === false && wById(4)?.result?.isError === false && stdioText.includes("第一行。") && stdioText.includes("第二行。"), stdioText.slice(0, 80));

  writeFileSync(
    path.join(reports, "cli-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        exe: EXE,
        results,
        createdFiles: ["CLI 验收.md", "CLI 验收-2.md", "stdio 新建.md"].filter((f) => existsSync(path.join(vault, f))),
        stdioReadResponses: stdioRead.responses.length,
        stdioWriteResponses: stdioWrite.responses.length,
      },
      null,
      2,
    ),
    "utf8",
  );
}

main()
  .catch((err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    console.log(String(err?.stack ?? err));
  })
  .finally(() => {
    if (process.env.KEEP_VAULT !== "1") {
      try {
        rmSync(vault, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\ncli-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });

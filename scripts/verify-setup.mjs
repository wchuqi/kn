/**
 * 校验 Tauri 生成的 NSIS 安装包是否完整。
 *
 * 只解压/运行安装包不够：文件可能能打开但 NSIS 头里的 CRC 已经对不上，
 * 双击时会直接报 "NSIS Error: Installer integrity check has failed"。
 * 这里按 NSIS stub 的规则重算 CRC，打包后立刻发现被改坏或被截断的包。
 *
 * 用法：
 *   node scripts/verify-setup.mjs                # 校验 bundle/nsis 下最新的 setup.exe
 *   node scripts/verify-setup.mjs "C:\...\KN_0.1.0_x64-setup.exe"
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(root, "src-tauri", "target", "release", "bundle", "nsis");

const fail = (message) => {
  console.error(`[错误] ${message}`);
  process.exit(1);
};

const setupPath = process.argv[2]
  ? resolve(process.argv[2])
  : (() => {
      if (!existsSync(bundleDir)) fail(`找不到打包目录：${bundleDir}`);
      const latest = readdirSync(bundleDir)
        .filter((name) => /setup\.exe$/i.test(name))
        .map((name) => {
          const path = join(bundleDir, name);
          return { path, mtime: statSync(path).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime)[0];
      if (!latest) fail(`打包目录里没有 setup.exe：${bundleDir}`);
      return latest.path;
    })();

if (!existsSync(setupPath)) fail(`安装包不存在：${setupPath}`);

const bytes = readFileSync(setupPath);
if (bytes.length < 1024 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
  fail(`不是有效的 Windows 安装包：${setupPath}`);
}

const signatureOffset = bytes.indexOf(Buffer.from("NullsoftInst"));
if (signatureOffset < 8) fail("没有找到 NSIS 头，文件可能不是 Tauri/NSIS 安装包。");

const firstHeader = signatureOffset - 8;
const flags = bytes.readUInt32LE(firstHeader);
const siginfo = bytes.readUInt32LE(firstHeader + 4);
const headerLength = bytes.readUInt32LE(firstHeader + 20);
const allFollowingData = bytes.readUInt32LE(firstHeader + 24);

if (siginfo !== 0xdeadbeef) fail("NSIS 头签名不正确。");
if (headerLength <= 0) fail("NSIS 头长度无效。");
if (firstHeader + allFollowingData !== bytes.length) {
  fail(
    `文件长度和 NSIS 头不一致：头记录 ${firstHeader + allFollowingData} 字节，实际 ${bytes.length} 字节。`,
  );
}
if (flags & 0x04) fail("安装包没有启用 NSIS CRC，无法校验完整性。");

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

const crc32 = (data) => {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

// NSIS stub 从第一个 512 字节块之后开始累计 CRC，最后一个 4 字节是 CRC 本身。
const actual = crc32(bytes.subarray(512, bytes.length - 4));
const stored = bytes.readUInt32LE(bytes.length - 4);
if (actual !== stored) {
  fail(
    `NSIS CRC 不匹配：记录 0x${stored.toString(16).padStart(8, "0")}，` +
      `实际 0x${actual.toString(16).padStart(8, "0")}。` +
      "请重新打包；若重复出现，先关闭其它打包窗口并检查杀毒软件是否拦截。",
  );
}

console.log(
  `[ok] 安装包完整性校验通过：${setupPath}（${(bytes.length / 1024 / 1024).toFixed(2)} MiB，` +
    `CRC 0x${actual.toString(16).padStart(8, "0")}）`,
);

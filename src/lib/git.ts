/**
 * 工作空间版本管理（Git）的前端纯函数与取值：
 * - 每个库单独配置：远程地址（如 GitHub 仓库）、分支、自动提交间隔（分钟）、提交后是否推送；
 * - 配置记在设置文件的 `gitConfigs`（库路径 → 配置），跟库本身无关；
 * - 自动提交按「距上次尝试的时间 ≥ 间隔」判断，0 分钟 = 关闭。
 */

export interface GitConfig {
  /** 远程仓库地址（https://… 或 git@…；空串 = 只提交到本地）。 */
  remote: string;
  /** 提交的分支；缺省 main。 */
  branch: string;
  /** 自动提交间隔（分钟）；0 = 关闭自动提交。 */
  autoMinutes: number;
  /** 提交后是否推送到远程（远程为空时无效）。 */
  push: boolean;
}

export const DEFAULT_GIT_CONFIG: GitConfig = {
  remote: "",
  branch: "main",
  autoMinutes: 0,
  push: true,
};

/** 已存在 Git 仓库且没有单独保存过配置时，默认每 5 分钟自动提交一次。 */
export const GIT_AUTO_MINUTES_DEFAULT = 5;

/** 自动提交间隔的上限：一天（分钟）。 */
export const GIT_AUTO_MINUTES_MAX = 1440;

/** 分支名：非空、不以 - 开头、没有空白 / 控制字符 / 非法字符。 */
export function validGitBranch(raw: string): boolean {
  const branch = raw.trim();
  if (branch === "" || branch.startsWith("-")) return false;
  if (branch.length > 200) return false;
  if (/[\s~^:?*[\\\u0000-\u001f]/.test(branch)) return false;
  if (branch.includes("..") || branch.includes("@{") || branch.endsWith("/") || branch.endsWith(".lock")) return false;
  if (branch.startsWith("/") || branch.endsWith(".")) return false;
  return true;
}

/** 远程地址校验：空串合法（只本地提交）；否则禁用以 - 开头的选项注入，允许常见 URL / SSH / 本地路径。 */
export function validGitRemote(raw: string): boolean {
  const remote = raw.trim();
  if (remote === "") return true;
  if (remote.startsWith("-")) return false;
  if (/[\u0000-\u001f\u007f]/.test(remote)) return false;
  if (/\s/.test(remote)) return false;
  return (
    /^(https?|ssh|git|file):\/\//i.test(remote) ||
    /^[^@\s]+@[^:\s]+:.+$/.test(remote) ||
    /^[A-Za-z]:[\\/]/.test(remote) ||
    /^\\\\/.test(remote) ||
    remote.startsWith("/") ||
    remote.startsWith("./") ||
    remote.startsWith("../")
  );
}

/** 表单输入的校验：返回错误文案，没有问题时返回 null。 */
export function gitConfigError(input: { remote: string; branch: string; autoMinutes: string | number }): string | null {
  const remote = input.remote.trim();
  const branch = input.branch.trim();
  const minutes = typeof input.autoMinutes === "number" ? input.autoMinutes : Number(String(input.autoMinutes).trim());
  if (!validGitRemote(remote)) return "远程仓库地址格式不正确（支持 https://、ssh://、git@host:path 或本地路径）。";
  if (!validGitBranch(branch)) return "分支名不能为空，也不能包含空格、~ ^ : ? * 等字符或以 - 开头。";
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes) || minutes < 0 || minutes > GIT_AUTO_MINUTES_MAX) {
    return `自动提交间隔必须是 0–${GIT_AUTO_MINUTES_MAX} 之间的整数（分钟，0 表示关闭）。`;
  }
  return null;
}

/** 把任意输入归一成合法配置：字段缺失 / 非法就退回默认值。 */
export function cleanGitConfig(raw: unknown): GitConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_GIT_CONFIG };
  const data = raw as Record<string, unknown>;
  const remote = typeof data.remote === "string" ? data.remote.trim() : "";
  const branch = typeof data.branch === "string" && data.branch.trim() !== "" ? data.branch.trim() : "main";
  let autoMinutes = 0;
  if (typeof data.autoMinutes === "number" && Number.isFinite(data.autoMinutes)) {
    autoMinutes = Math.min(GIT_AUTO_MINUTES_MAX, Math.max(0, Math.round(data.autoMinutes)));
  }
  return {
    remote: validGitRemote(remote) ? remote : "",
    branch: validGitBranch(branch) ? branch : "main",
    autoMinutes,
    push: data.push !== false,
  };
}

/** 当前库保存过的 Git 配置：没记就用默认。 */
export function gitConfigFor(configs: Record<string, GitConfig> | null | undefined, vault: string | null): GitConfig {
  const found = vault ? configs?.[vault] : undefined;
  return found ? { ...found } : { ...DEFAULT_GIT_CONFIG };
}

/** 探测到的仓库信息里，前端只关心这几个字段（与 bridge.GitStatus 兼容）。 */
export interface GitRepoProbe {
  available?: boolean;
  is_repo?: boolean;
  remote?: string | null;
  branch?: string | null;
  error?: string | null;
}

/**
 * 没保存过配置时，从已有仓库推断远程 / 分支，并给已存在的仓库一个 5 分钟的默认自动提交间隔。
 * 已经保存过的配置原样尊重（包括用户明确选的 0 分钟 = 关闭）。
 */
export function effectiveGitConfig(
  configs: Record<string, GitConfig> | null | undefined,
  vault: string | null,
  status: GitRepoProbe | null | undefined,
): GitConfig {
  if (!vault) return { ...DEFAULT_GIT_CONFIG };
  const saved = configs?.[vault];
  if (saved) return { ...saved };
  const next = { ...DEFAULT_GIT_CONFIG };
  if (status && status.is_repo && !status.error && status.available !== false) {
    const remote = typeof status.remote === "string" ? status.remote.trim() : "";
    if (remote && validGitRemote(remote)) next.remote = remote;
    const branch = typeof status.branch === "string" ? status.branch.trim() : "";
    if (branch && validGitBranch(branch)) next.branch = branch;
    next.autoMinutes = GIT_AUTO_MINUTES_DEFAULT;
  }
  return next;
}

/** 改一个库的配置，返回新对象；全默认时删掉覆盖。 */
export function withGitConfig(configs: Record<string, GitConfig>, vault: string, config: GitConfig): Record<string, GitConfig> {
  const clean = cleanGitConfig(config);
  const next = { ...configs };
  const isDefault =
    clean.remote === "" &&
    clean.branch === DEFAULT_GIT_CONFIG.branch &&
    clean.autoMinutes === 0 &&
    clean.push === true;
  if (isDefault) delete next[vault];
  else next[vault] = clean;
  return next;
}

/** 设置文件里的 gitConfigs：只收合法字段，库键保持原路径。 */
export function parseGitConfigs(raw: unknown): Record<string, GitConfig> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, GitConfig> = {};
  for (const [vault, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    out[vault] = cleanGitConfig(value);
  }
  return out;
}

/** 到没到自动提交的时间：间隔 ≤ 0 永远不触发；距上次尝试满间隔触发。 */
export function autoCommitDue(lastAtMs: number, nowMs: number, minutes: number): boolean {
  if (!Number.isFinite(minutes) || minutes <= 0) return false;
  if (!Number.isFinite(lastAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - lastAtMs >= minutes * 60_000;
}

/** 提交说明：带「自动 / 手动」与本地时间（YYYY-MM-DD HH:mm）。 */
export function gitCommitMessage(nowMs: number, auto: boolean): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `KN ${auto ? "自动提交" : "手动提交"} · ${stamp}`;
}

/** 自动提交下一次的等待毫秒数（给界面显示用）；关闭时为 null。 */
export function nextAutoCommitInMs(lastAtMs: number, nowMs: number, minutes: number): number | null {
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return Math.max(0, lastAtMs + minutes * 60_000 - nowMs);
}

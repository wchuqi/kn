/**
 * WebDAV 同步（PLAN §146）的前端纯函数与取值：
 * - 每个库单独配置（端点、远端目录、账号、自动同步间隔），存在设置文件的 `webdavConfigs`
 *   （库路径 → 配置），跟库本身无关；密码只进 Rust 侧钥匙串，不进设置文件、不进库。
 * - 预设（坚果云 / Nextcloud / 群晖 NAS / Alist / 自建）与 Sip `WebDavSettings.tsx:28-92` 同口径，
 *   地址只作占位提示，点「测试连接」前不发起任何请求。
 * - 自动同步按「距上次尝试的时间 ≥ 间隔」判断，0 分钟 / 关闭 = 不自动同步。
 */

export type WebDavPresetId = "nutstore" | "nextcloud" | "synology" | "alist" | "custom";

export interface WebDavPreset {
  id: WebDavPresetId;
  label: string;
  url: string;
  placeholder: string;
  userLabel: string;
  userPlaceholder: string;
  passPlaceholder: string;
  hint: string;
  /** 这个预设的地址是否要求 https（自建可填本机 http）。 */
  httpsOnly: boolean;
}

/** 与 Sip `WebDavSettings.tsx:28-92` 的 PRESETS 同口径（坚果云地址为官方 WebDAV 入口）。 */
export const WEBDAV_PRESETS: WebDavPreset[] = [
  {
    id: "nutstore",
    label: "坚果云",
    url: "https://dav.jianguoyun.com/dav/",
    placeholder: "https://dav.jianguoyun.com/dav/",
    userLabel: "坚果云邮箱",
    userPlaceholder: "name@example.com",
    passPlaceholder: "粘贴坚果云生成的应用密码",
    hint: "坚果云网页版「安全选项 → 第三方应用管理」新建一个应用密码，填到下面的密码框里。",
    httpsOnly: true,
  },
  {
    id: "nextcloud",
    label: "Nextcloud",
    url: "",
    placeholder: "https://你的域名/remote.php/dav/files/用户名/",
    userLabel: "用户名",
    userPlaceholder: "Nextcloud 登录用户名",
    passPlaceholder: "应用密码",
    hint: "支持 Nextcloud 与 ownCloud，填 WebDAV 地址与账号即可。",
    httpsOnly: true,
  },
  {
    id: "synology",
    label: "群晖 NAS",
    url: "",
    placeholder: "https://nas.example.com:5006",
    userLabel: "NAS 账号",
    userPlaceholder: "群晖用户名",
    passPlaceholder: "密码",
    hint: "需在群晖套件中心开启 WebDAV Server（默认 HTTPS 端口 5006）。",
    httpsOnly: true,
  },
  {
    id: "alist",
    label: "Alist / OpenList",
    url: "",
    placeholder: "https://你的域名/dav",
    userLabel: "账号",
    userPlaceholder: "Alist 用户名",
    passPlaceholder: "密码",
    hint: "可直接指向网盘里已有的文件夹，同步只处理 .md 笔记。",
    httpsOnly: true,
  },
  {
    id: "custom",
    label: "自建 / 其他",
    url: "",
    placeholder: "https://example.com/dav/",
    userLabel: "账号",
    userPlaceholder: "WebDAV 用户名",
    passPlaceholder: "密码",
    hint: "支持任意标准 WebDAV 服务；本机验收用的 http://127.0.0.1 也可以。",
    httpsOnly: false,
  },
];

export const WEBDAV_DEFAULT_PRESET: WebDavPresetId = "nutstore";
export const WEBDAV_DEFAULT_REMOTE_DIR = "/KN";
export const WEBDAV_AUTO_MINUTES_DEFAULT = 15;
export const WEBDAV_AUTO_MINUTES_MAX = 1440;

export interface WebDavConfig {
  enabled: boolean;
  preset: WebDavPresetId;
  url: string;
  remoteDir: string;
  username: string;
  /** 自动同步间隔（分钟）；0 = 关闭。 */
  autoMinutes: number;
  lastSyncAt: number;
  lastSyncSummary: string;
  lastSyncError: string;
}

export const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  enabled: false,
  preset: WEBDAV_DEFAULT_PRESET,
  url: "",
  remoteDir: WEBDAV_DEFAULT_REMOTE_DIR,
  username: "",
  autoMinutes: 0,
  lastSyncAt: 0,
  lastSyncSummary: "",
  lastSyncError: "",
};

export function isWebDavPresetId(raw: unknown): raw is WebDavPresetId {
  return typeof raw === "string" && WEBDAV_PRESETS.some((p) => p.id === raw);
}

export function webdavPreset(id: WebDavPresetId): WebDavPreset {
  return WEBDAV_PRESETS.find((p) => p.id === id) ?? WEBDAV_PRESETS[WEBDAV_PRESETS.length - 1];
}

/** 把地址归一成不带尾斜杠的 http(s) 地址；非法返回 null。 */
export function normalizeBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) return null;
  } catch {
    return null;
  }
  return trimmed;
}

/** 远端目录规范形：以 `/` 开头、不带尾斜杠；去 `.` / `..`；空 = `/`。 */
export function normalizeRemoteDir(raw: string): string {
  const segs = raw
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s !== "" && s !== "." && s !== "..");
  return segs.length === 0 ? "/" : `/${segs.join("/")}`;
}

/** 本机回环地址（验收的本机假 WebDAV）允许 http；其余非自建预设要求 https。 */
export function isLoopbackUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.startsWith("http://127.0.0.1") || lower.startsWith("http://localhost") || lower.startsWith("http://[::1]");
}

/** 表单校验：返回错误文案，没有问题时返回 null。 */
export function webdavConfigError(input: {
  preset: WebDavPresetId;
  url: string;
  remoteDir: string;
  username: string;
  password: string;
  hasPassword: boolean;
  autoMinutes: string | number;
}): string | null {
  const url = input.url.trim();
  if (!url) return "请先填写网盘地址。";
  if (!/^https?:\/\//i.test(url)) return "网盘地址需以 https:// 或 http:// 开头。";
  const normalized = normalizeBaseUrl(url);
  if (!normalized) return "网盘地址格式不正确。";
  if (!/^https:\/\//i.test(normalized) && !isLoopbackUrl(normalized)) {
    const preset = webdavPreset(input.preset);
    if (preset.id !== "custom") return `${preset.label} 需要 https:// 地址（本机 127.0.0.1 调试除外）。`;
  }
  if (!input.username.trim()) return "请填写账号。";
  if (!input.password && !input.hasPassword) return "请填写密码（坚果云用网页版生成的应用密码）。";
  const minutes = typeof input.autoMinutes === "number" ? input.autoMinutes : Number(String(input.autoMinutes).trim());
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes) || minutes < 0 || minutes > WEBDAV_AUTO_MINUTES_MAX) {
    return `自动同步间隔必须是 0–${WEBDAV_AUTO_MINUTES_MAX} 之间的整数（分钟，0 表示关闭）。`;
  }
  if (normalizeRemoteDir(input.remoteDir).length > 200) return "远端目录名太长了（最多 200 个字符）。";
  return null;
}

export function cleanWebDavConfig(raw: unknown): WebDavConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_WEBDAV_CONFIG };
  const data = raw as Record<string, unknown>;
  const url = typeof data.url === "string" ? normalizeBaseUrl(data.url) ?? "" : "";
  const username = typeof data.username === "string" ? data.username.trim() : "";
  const preset = isWebDavPresetId(data.preset) ? data.preset : WEBDAV_DEFAULT_PRESET;
  let autoMinutes = 0;
  if (typeof data.autoMinutes === "number" && Number.isFinite(data.autoMinutes)) {
    autoMinutes = Math.min(WEBDAV_AUTO_MINUTES_MAX, Math.max(0, Math.round(data.autoMinutes)));
  }
  return {
    enabled: data.enabled === true,
    preset,
    url,
    remoteDir: normalizeRemoteDir(typeof data.remoteDir === "string" ? data.remoteDir : WEBDAV_DEFAULT_REMOTE_DIR),
    username,
    autoMinutes,
    lastSyncAt: typeof data.lastSyncAt === "number" && Number.isFinite(data.lastSyncAt) ? data.lastSyncAt : 0,
    lastSyncSummary: typeof data.lastSyncSummary === "string" ? data.lastSyncSummary : "",
    lastSyncError: typeof data.lastSyncError === "string" ? data.lastSyncError : "",
  };
}

export function parseWebDavConfigs(raw: unknown): Record<string, WebDavConfig> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, WebDavConfig> = {};
  for (const [vault, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    out[vault] = cleanWebDavConfig(value);
  }
  return out;
}

export function webdavConfigFor(configs: Record<string, WebDavConfig> | null | undefined, vault: string | null): WebDavConfig {
  const found = vault ? configs?.[vault] : undefined;
  return found ? { ...found } : { ...DEFAULT_WEBDAV_CONFIG };
}

/** 改一个库的配置，返回新对象；全默认时删掉覆盖。 */
export function withWebDavConfig(configs: Record<string, WebDavConfig>, vault: string, config: WebDavConfig): Record<string, WebDavConfig> {
  const clean = cleanWebDavConfig(config);
  const next = { ...configs };
  const isDefault =
    !clean.enabled &&
    clean.preset === DEFAULT_WEBDAV_CONFIG.preset &&
    clean.url === "" &&
    clean.remoteDir === DEFAULT_WEBDAV_CONFIG.remoteDir &&
    clean.username === "" &&
    clean.autoMinutes === 0 &&
    clean.lastSyncAt === 0 &&
    clean.lastSyncSummary === "" &&
    clean.lastSyncError === "";
  if (isDefault) delete next[vault];
  else next[vault] = clean;
  return next;
}

/** 到没到自动同步的时间：间隔 ≤ 0 或没开自动同步不触发；距上次尝试满间隔触发。 */
export function autoSyncDue(lastAtMs: number, nowMs: number, minutes: number, enabled: boolean): boolean {
  if (!enabled) return false;
  if (!Number.isFinite(minutes) || minutes <= 0) return false;
  if (!Number.isFinite(lastAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - lastAtMs >= minutes * 60_000;
}

/** 同步是否已配置好：地址、账号、密码都在（密码只看「有没有存」）。 */
export function webdavConfigured(config: WebDavConfig, hasPassword: boolean): boolean {
  return config.url.trim() !== "" && config.username.trim() !== "" && hasPassword;
}

/** 上次同步时间的显示（相对 / 绝对），未同步过返回空串。 */
export function formatSyncTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 同步结果的用户可读一句：`上传 2 · 下载 1 · 远端删除 0 · 本地删除 0 · 冲突 1`。 */
export function syncReportLine(report: {
  uploaded?: number;
  downloaded?: number;
  remoteDeleted?: number;
  localDeleted?: number;
  conflicts?: number;
  tracked?: number;
}): string {
  const parts = [
    `上传 ${report.uploaded ?? 0}`,
    `下载 ${report.downloaded ?? 0}`,
    `远端删除 ${report.remoteDeleted ?? 0}`,
    `本地删除 ${report.localDeleted ?? 0}`,
    `冲突 ${report.conflicts ?? 0}`,
  ];
  return parts.join(" · ");
}

/** 预设切换时给出要填进地址框的值（用户没改过才自动填）。 */
export function presetUrl(preset: WebDavPresetId): string {
  return webdavPreset(preset).url ?? "";
}

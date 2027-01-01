/**
 * 社交连接器（PLAN §150）的前端纯函数与取值：
 * - 五个公开、无需登录的社交源：Reddit / GitHub / Bluesky / V2EX / Mastodon；
 * - 平台规格（目标输入提示、默认目标、说明）、目标校验、条目元信息、时间格式化、
 *   存笔记的标题与 `ReaderArticle`（复用 `reader_save_clip` 写 `剪藏/社交：<标题>.md`）。
 * - 与 Rust `src-tauri/src/social.rs` 的 `SOCIAL_PLATFORMS` / `SocialItem` / `SocialFeed` 同口径。
 */

export type SocialPlatformId = "reddit" | "github" | "bluesky" | "v2ex" | "mastodon";

export interface SocialPlatformSpec {
  id: SocialPlatformId;
  label: string;
  targetLabel: string;
  placeholder: string;
  defaultTarget: string;
  hint: string;
}

export const SOCIAL_PLATFORMS: SocialPlatformSpec[] = [
  {
    id: "reddit",
    label: "Reddit",
    targetLabel: "子版块 / 用户",
    placeholder: "rust 或 r/rust 或 u/spez",
    defaultTarget: "rust",
    hint: "填子版块名（rust 或 r/rust）看热帖；填 u/用户名 看该用户的投稿。只读公开 JSON，不登录。",
  },
  {
    id: "github",
    label: "GitHub",
    targetLabel: "搜索条件",
    placeholder: "language:rust stars:>1000",
    defaultTarget: "language:rust stars:>1000",
    hint: "按 GitHub 仓库搜索语法填条件（如 language:rust stars:>1000 或 topic:ai），按星数倒序。",
  },
  {
    id: "bluesky",
    label: "Bluesky",
    targetLabel: "账号",
    placeholder: "bsky.app 或 jay.bsky.team",
    defaultTarget: "bsky.app",
    hint: "填 Bluesky 账号（handle，可带 @），读该账号的公开动态。",
  },
  {
    id: "v2ex",
    label: "V2EX",
    targetLabel: "节点 / hot",
    placeholder: "hot 或 tech",
    defaultTarget: "hot",
    hint: "填 hot 看热门主题，或填节点名（如 tech / qna）看该节点主题。",
  },
  {
    id: "mastodon",
    label: "Mastodon",
    targetLabel: "账号（user@instance）",
    placeholder: "Gargron@mastodon.social",
    defaultTarget: "Gargron@mastodon.social",
    hint: "填 user@instance（如 Gargron@mastodon.social），读该账号的公开动态。",
  },
];

export const SOCIAL_DEFAULT_PLATFORM: SocialPlatformId = "reddit";
export const SOCIAL_DEFAULT_LIMIT = 20;
export const SOCIAL_MAX_LIMIT = 50;

export interface SocialItem {
  id: string;
  platform: string;
  title: string;
  author: string;
  authorHandle: string;
  url: string;
  score: number | null;
  comments: number | null;
  createdAt: string | null;
  excerpt: string;
  content: string;
  tags: string[];
}

export interface SocialFeed {
  platform: string;
  target: string;
  label: string;
  items: SocialItem[];
  fetchedAt: string;
}

export interface SocialEndpoints {
  reddit: string;
  github: string;
  bluesky: string;
  v2ex: string;
  mastodon: string;
}

export function isSocialPlatformId(raw: unknown): raw is SocialPlatformId {
  return typeof raw === "string" && SOCIAL_PLATFORMS.some((p) => p.id === raw);
}

export function socialPlatform(id: string): SocialPlatformSpec {
  return SOCIAL_PLATFORMS.find((p) => p.id === id) ?? SOCIAL_PLATFORMS[0];
}

export function socialPlatformLabel(id: string): string {
  return socialPlatform(id).label;
}

/** 目标输入校验：返回错误文案，没有问题时返回 null。 */
export function socialTargetError(platform: string, target: string): string | null {
  const clean = target.trim();
  if (!clean) return `请填写${socialPlatform(platform).targetLabel}。`;
  if (clean.length > 200) return "目标太长了（最多 200 个字符）。";
  if (/[\u0000-\u001f]/.test(clean)) return "目标里不能有控制字符。";
  switch (platform) {
    case "reddit": {
      const body = clean.replace(/^(r|u|user)\//, "");
      if (!body || body.includes("/") || /\s/.test(body)) return "Reddit 目标格式：rust、r/rust 或 u/用户名。";
      return null;
    }
    case "github":
      return null;
    case "bluesky": {
      const handle = clean.replace(/^@/, "");
      if (!handle || handle.includes("/") || /\s/.test(handle)) return "Bluesky 账号格式：bsky.app 或 jay.bsky.team。";
      return null;
    }
    case "v2ex":
      if (clean.includes("/") || /\s/.test(clean)) return "V2EX 目标格式：hot 或节点名（如 tech）。";
      return null;
    case "mastodon": {
      const body = clean.replace(/^@/, "");
      const [user, instance, ...rest] = body.split("@");
      if (!user || !instance || rest.length > 0 || /\s/.test(body)) return "Mastodon 账号格式是 user@instance（如 Gargron@mastodon.social）。";
      return null;
    }
    default:
      return `不支持的社交平台：${platform}`;
  }
}

/** 条目元信息：作者 · 分数 / 评论 · 时间（按平台给不同的量词）。 */
export function socialItemMeta(item: Pick<SocialItem, "platform" | "author" | "authorHandle" | "score" | "comments" | "createdAt">): string {
  const parts: string[] = [];
  const author = item.author?.trim() || item.authorHandle?.trim() || "";
  if (author) parts.push(author.startsWith("@") ? author : `@${author}`);
  if (item.authorHandle && item.authorHandle !== item.author && item.platform === "reddit") parts.push(item.authorHandle);
  if (item.score !== null && item.score !== undefined) {
    const label = item.platform === "github" ? "★" : item.platform === "reddit" ? "分" : item.platform === "mastodon" ? "收藏" : "赞";
    parts.push(`${label} ${item.score}`);
  }
  if (item.comments !== null && item.comments !== undefined) {
    const label = item.platform === "github" ? "开放 issue" : item.platform === "mastodon" ? "回复" : "评论";
    parts.push(`${label} ${item.comments}`);
  }
  const when = formatSocialTime(item.createdAt);
  if (when) parts.push(when);
  return parts.join(" · ");
}

/** ISO 时间 → 本地 `YYYY-MM-DD HH:mm`；解析不了返回空串。 */
export function formatSocialTime(raw: string | null | undefined): string {
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 列表状态行：`Reddit · rust · 20 条 · 抓取于 12:30`。 */
export function socialFeedLine(feed: SocialFeed | null | undefined): string {
  if (!feed) return "还没有抓取。选一个平台、填目标后点「抓取」。";
  const when = formatSocialTime(feed.fetchedAt);
  const time = when ? ` · 抓取于 ${when.slice(11)}` : "";
  return `${feed.label} · ${feed.items.length} 条${time}`;
}

export function socialItemDomain(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export function isSocialExternalUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

/** 存笔记标题：`社交：<平台> · <标题>`，去掉文件名非法字符并截断。 */
export function socialNoteTitle(item: Pick<SocialItem, "platform" | "title">): string {
  const raw = `社交：${socialPlatformLabel(item.platform)} · ${item.title.trim() || "未命名"}`;
  const cleaned = raw.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  const chars = [...cleaned];
  return chars.length > 80 ? `${chars.slice(0, 80).join("")}…` : cleaned;
}

function mdLink(text: string, url: string): string {
  const safe = text.replace(/[[\]]/g, "\\$&");
  return `[${safe}](${url})`;
}

/**
 * 条目 → `ReaderArticle`（喂给既有 `reader_save_clip`，落到 `剪藏/社交：<标题>.md`）。
 * 正文：来源行、作者 / 分数 / 评论 / 时间、正文或摘要、标签、原帖链接。
 */
export function socialNoteArticle(item: SocialItem): {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  leadImage: string | null;
  markdown: string;
  imagesSaved: number;
  imagesFailed: number;
} {
  const platform = socialPlatformLabel(item.platform);
  const lines: string[] = [];
  const link = isSocialExternalUrl(item.url) ? item.url : "";
  lines.push(`> 来源：${link ? mdLink(`${platform} · ${item.author || "原帖"}`, link) : `${platform} · ${item.author || "原帖"}`}`);
  const meta = socialItemMeta(item);
  if (meta) lines.push(`> ${meta}`);
  lines.push("");
  if (item.content.trim()) {
    lines.push("## 正文");
    lines.push("");
    lines.push(item.content.trim());
    lines.push("");
  } else if (item.excerpt.trim()) {
    lines.push("## 摘要");
    lines.push("");
    lines.push(item.excerpt.trim());
    lines.push("");
  }
  if (item.tags.length > 0) {
    lines.push(`标签：${item.tags.map((t) => `#${t}`).join(" ")}`);
    lines.push("");
  }
  if (link) {
    lines.push(`原帖：${link}`);
    lines.push("");
  }
  const markdown = lines.join("\n");
  return {
    url: link || `social://${item.platform}/${item.id}`,
    title: socialNoteTitle(item),
    byline: item.author ? `@${item.author}` : null,
    siteName: platform,
    excerpt: item.excerpt || item.title,
    publishedTime: item.createdAt,
    leadImage: null,
    markdown,
    imagesSaved: 0,
    imagesFailed: 0,
  };
}

/** 「存为笔记」成功后的提示。 */
export function socialSavedMessage(title: string, chars: number): string {
  return `已存为笔记：${title}（${chars} 字）`;
}

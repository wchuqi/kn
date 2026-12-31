/**
 * 探索目录（PLAN §140）：离线内置的精选订阅源地址，按分类浏览、搜索、一键订阅。
 *
 * 目录只是「地址簿」：不联网、不预抓内容；点「订阅」后交给阅读收件箱的
 * `reader_add_feed` 去抓取与自动发现。个别站点可能调整地址或需要网络可达，
 * 订阅失败会在目录里显示错误，不影响其它源。
 */
import type { ReaderFeed } from "./reader.ts";

export type DirectoryKind = "rss" | "atom" | "json" | "podcast" | "site";

export interface DirectoryEntry {
  id: string;
  name: string;
  url: string;
  description: string;
  kind: DirectoryKind;
  category: string;
  tags: string[];
}

export interface DirectoryCategory {
  id: string;
  name: string;
}

export const DIRECTORY_CATEGORIES: DirectoryCategory[] = [
  { id: "all", name: "全部" },
  { id: "tech", name: "技术与工程" },
  { id: "ai", name: "AI 与大模型" },
  { id: "writing", name: "中文与写作" },
  { id: "design", name: "设计与产品" },
  { id: "science", name: "科学与思考" },
  { id: "podcast", name: "播客" },
  { id: "tools", name: "效率与工具" },
];

const KIND_LABELS: Record<DirectoryKind, string> = {
  rss: "RSS",
  atom: "Atom",
  json: "JSON Feed",
  podcast: "播客",
  site: "网页",
};

export const DIRECTORY_ENTRIES: DirectoryEntry[] = [
  // 技术与工程
  {
    id: "hacker-news",
    name: "Hacker News",
    url: "https://news.ycombinator.com/rss",
    description: "Hacker News 首页热榜：技术、创业与开源讨论。",
    kind: "rss",
    category: "tech",
    tags: ["技术", "社区", "创业"],
  },
  {
    id: "lobsters",
    name: "Lobsters",
    url: "https://lobste.rs/rss",
    description: "Lobsters 技术社区最新文章，偏编程与系统。",
    kind: "rss",
    category: "tech",
    tags: ["技术", "编程", "社区"],
  },
  {
    id: "github-blog",
    name: "GitHub Blog",
    url: "https://github.blog/feed/",
    description: "GitHub 官方博客：产品更新、开源与工程实践。",
    kind: "rss",
    category: "tech",
    tags: ["开源", "工程", "GitHub"],
  },
  {
    id: "rust-blog",
    name: "Rust Blog",
    url: "https://blog.rust-lang.org/feed.xml",
    description: "Rust 语言官方博客：版本发布与社区动态。",
    kind: "rss",
    category: "tech",
    tags: ["Rust", "编程语言"],
  },
  {
    id: "go-blog",
    name: "Go Blog",
    url: "https://go.dev/blog/feed.atom",
    description: "Go 语言官方博客：发布说明与工程文章。",
    kind: "atom",
    category: "tech",
    tags: ["Go", "编程语言"],
  },
  {
    id: "python-insider",
    name: "Python Insider",
    url: "https://blog.python.org/feeds/posts/default",
    description: "Python 官方发布动态与版本说明。",
    kind: "atom",
    category: "tech",
    tags: ["Python", "编程语言"],
  },
  {
    id: "simon-willison",
    name: "Simon Willison's Weblog",
    url: "https://simonwillison.net/atom/everything/",
    description: "Simon Willison：AI 工具、数据与开源观察。",
    kind: "atom",
    category: "tech",
    tags: ["AI", "开源", "数据"],
  },
  {
    id: "julia-evans",
    name: "Julia Evans",
    url: "https://jvns.ca/atom.xml",
    description: "Julia Evans：系统编程、调试与漫画笔记。",
    kind: "atom",
    category: "tech",
    tags: ["系统", "调试", "Linux"],
  },
  {
    id: "mdn-blog",
    name: "MDN Blog",
    url: "https://developer.mozilla.org/en-US/blog/rss.xml",
    description: "MDN 官方 Web 开发博客。",
    kind: "rss",
    category: "tech",
    tags: ["Web", "前端"],
  },
  {
    id: "kubernetes-blog",
    name: "Kubernetes Blog",
    url: "https://kubernetes.io/feed.xml",
    description: "Kubernetes 官方博客：云原生与运维实践。",
    kind: "rss",
    category: "tech",
    tags: ["云原生", "运维"],
  },
  {
    id: "chrome-developers",
    name: "Chrome for Developers",
    url: "https://developer.chrome.com/blog/feed.xml",
    description: "Chrome 开发者博客：Web 平台与浏览器新特性。",
    kind: "rss",
    category: "tech",
    tags: ["Web", "浏览器"],
  },
  {
    id: "v8-blog",
    name: "V8 Blog",
    url: "https://v8.dev/blog.atom",
    description: "V8 引擎博客：JavaScript 性能与实现。",
    kind: "atom",
    category: "tech",
    tags: ["JavaScript", "引擎"],
  },

  // AI 与大模型
  {
    id: "openai-news",
    name: "OpenAI News",
    url: "https://openai.com/news/rss.xml",
    description: "OpenAI 官方新闻与产品发布。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "大模型"],
  },
  {
    id: "deepmind-blog",
    name: "Google DeepMind Blog",
    url: "https://deepmind.google/blog/rss.xml",
    description: "DeepMind 研究博客：模型、智能体与科学发现。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "研究"],
  },
  {
    id: "huggingface-blog",
    name: "Hugging Face Blog",
    url: "https://huggingface.co/blog/feed.xml",
    description: "Hugging Face 开源模型、数据集与教程。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "开源", "模型"],
  },
  {
    id: "google-ai-blog",
    name: "Google AI Blog",
    url: "https://blog.google/technology/ai/rss/",
    description: "Google AI 产品与研究动态。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "大模型"],
  },
  {
    id: "microsoft-research",
    name: "Microsoft Research Blog",
    url: "https://www.microsoft.com/en-us/research/feed/",
    description: "微软研究院博客：AI、系统与基础研究。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "研究"],
  },
  {
    id: "arxiv-cs-ai",
    name: "arXiv cs.AI",
    url: "https://rss.arxiv.org/rss/cs.AI",
    description: "arXiv 人工智能论文每日新到。",
    kind: "rss",
    category: "ai",
    tags: ["论文", "AI"],
  },
  {
    id: "the-gradient",
    name: "The Gradient",
    url: "https://thegradient.pub/rss/",
    description: "The Gradient：AI 评论、访谈与研究解读。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "评论"],
  },
  {
    id: "lesswrong",
    name: "LessWrong",
    url: "https://www.lesswrong.com/feed.xml",
    description: "LessWrong：理性、认知与 AI 安全讨论。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "思考", "安全"],
  },
  {
    id: "alignment-forum",
    name: "Alignment Forum",
    url: "https://www.alignmentforum.org/feed.xml",
    description: "AI 对齐研究讨论与综述。",
    kind: "rss",
    category: "ai",
    tags: ["AI", "对齐"],
  },

  // 中文与写作
  {
    id: "ruanyifeng",
    name: "阮一峰的网络日志",
    url: "https://www.ruanyifeng.com/blog/atom.xml",
    description: "科技爱好者周刊与编程随笔。",
    kind: "atom",
    category: "writing",
    tags: ["中文", "编程", "周刊"],
  },
  {
    id: "coolshell",
    name: "酷 壳 – CoolShell",
    url: "https://coolshell.cn/feed",
    description: "陈皓的技术博客：编程、架构与职业思考。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "编程"],
  },
  {
    id: "sspai",
    name: "少数派",
    url: "https://sspai.com/feed",
    description: "高效工作、数字生活与软件评测。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "效率", "软件"],
  },
  {
    id: "appinn",
    name: "小众软件",
    url: "https://www.appinn.com/feed/",
    description: "独立软件与工具推荐。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "软件", "工具"],
  },
  {
    id: "williamlong",
    name: "月光博客",
    url: "https://www.williamlong.info/rss.xml",
    description: "互联网与科技评论。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "互联网"],
  },
  {
    id: "liqi",
    name: "利器",
    url: "https://liqi.io/feed/",
    description: "访谈：创造者与他们的工具。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "访谈", "工具"],
  },
  {
    id: "jandan",
    name: "煎蛋",
    url: "https://jandan.net/feed",
    description: "有趣、新鲜的资讯与奇闻。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "资讯"],
  },
  {
    id: "cnblogs",
    name: "博客园",
    url: "https://feed.cnblogs.com/blog/sitehome/rss",
    description: "博客园首页文章：中文开发者社区。",
    kind: "rss",
    category: "writing",
    tags: ["中文", "编程", "社区"],
  },

  // 设计与产品
  {
    id: "smashing-magazine",
    name: "Smashing Magazine",
    url: "https://www.smashingmagazine.com/feed/",
    description: "Web 设计、前端开发与用户体验。",
    kind: "rss",
    category: "design",
    tags: ["设计", "前端"],
  },
  {
    id: "a-list-apart",
    name: "A List Apart",
    url: "https://alistapart.com/main/feed/",
    description: "Web 标准、设计与内容。",
    kind: "rss",
    category: "design",
    tags: ["设计", "Web"],
  },
  {
    id: "nngroup",
    name: "Nielsen Norman Group",
    url: "https://www.nngroup.com/feed/rss/",
    description: "可用性与用户体验研究。",
    kind: "rss",
    category: "design",
    tags: ["设计", "可用性"],
  },
  {
    id: "ux-collective",
    name: "UX Collective",
    url: "https://uxdesign.cc/feed",
    description: "UX 设计、产品与用户研究文章。",
    kind: "rss",
    category: "design",
    tags: ["设计", "产品"],
  },
  {
    id: "figma-blog",
    name: "Figma Blog",
    url: "https://www.figma.com/blog/rss.xml",
    description: "Figma 产品更新与设计实践。",
    kind: "rss",
    category: "design",
    tags: ["设计", "工具"],
  },

  // 科学与思考
  {
    id: "quanta",
    name: "Quanta Magazine",
    url: "https://www.quantamagazine.org/feed/",
    description: "数学、物理与生命科学的深度报道。",
    kind: "rss",
    category: "science",
    tags: ["科学", "数学"],
  },
  {
    id: "nature",
    name: "Nature",
    url: "https://www.nature.com/nature.rss",
    description: "Nature 最新研究论文与新闻。",
    kind: "rss",
    category: "science",
    tags: ["科学", "论文"],
  },
  {
    id: "mit-tech-review",
    name: "MIT Technology Review",
    url: "https://www.technologyreview.com/feed/",
    description: "科技趋势与深度报道。",
    kind: "rss",
    category: "science",
    tags: ["科技", "评论"],
  },
  {
    id: "marginalian",
    name: "The Marginalian",
    url: "https://www.themarginalian.org/feed/",
    description: "Maria Popova 的阅读、艺术与思考。",
    kind: "rss",
    category: "science",
    tags: ["阅读", "思考"],
  },
  {
    id: "farnam-street",
    name: "Farnam Street",
    url: "https://fs.blog/feed/",
    description: "心智模型、决策与终身学习。",
    kind: "rss",
    category: "science",
    tags: ["思考", "决策"],
  },
  {
    id: "aeon",
    name: "Aeon",
    url: "https://aeon.co/feed.rss",
    description: "哲学、心理与文化的长文。",
    kind: "rss",
    category: "science",
    tags: ["思想", "长文"],
  },

  // 播客
  {
    id: "talk-python",
    name: "Talk Python To Me",
    url: "https://talkpython.fm/episodes/rss",
    description: "Python 生态访谈播客。",
    kind: "podcast",
    category: "podcast",
    tags: ["Python", "播客"],
  },
  {
    id: "python-bytes",
    name: "Python Bytes",
    url: "https://pythonbytes.fm/episodes/rss",
    description: "Python 每周新闻播客。",
    kind: "podcast",
    category: "podcast",
    tags: ["Python", "播客"],
  },
  {
    id: "the-changelog",
    name: "The Changelog",
    url: "https://changelog.com/podcast/feed",
    description: "开源与软件工程访谈播客。",
    kind: "podcast",
    category: "podcast",
    tags: ["开源", "播客"],
  },
  {
    id: "rustacean-station",
    name: "Rustacean Station",
    url: "https://rustacean-station.org/podcast.rss",
    description: "Rust 社区播客：访谈与项目介绍。",
    kind: "podcast",
    category: "podcast",
    tags: ["Rust", "播客"],
  },
  {
    id: "syntax",
    name: "Syntax",
    url: "https://feed.syntax.fm/rss",
    description: "Web 开发播客：前端与全栈话题。",
    kind: "podcast",
    category: "podcast",
    tags: ["Web", "播客"],
  },
  {
    id: "thetype",
    name: "字谈字畅",
    url: "https://www.thetype.com/feed/",
    description: "字体排印与设计播客。",
    kind: "podcast",
    category: "podcast",
    tags: ["中文", "设计", "播客"],
  },

  // 效率与工具
  {
    id: "obsidian-blog",
    name: "Obsidian Blog",
    url: "https://obsidian.md/blog/rss.xml",
    description: "Obsidian 官方博客：更新与工作流。",
    kind: "rss",
    category: "tools",
    tags: ["笔记", "工具"],
  },
  {
    id: "raycast-blog",
    name: "Raycast Blog",
    url: "https://www.raycast.com/blog/rss",
    description: "Raycast 更新与效率技巧。",
    kind: "rss",
    category: "tools",
    tags: ["效率", "工具"],
  },
  {
    id: "kottke",
    name: "Kottke.org",
    url: "https://kottke.org/feed",
    description: "Jason Kottke 的精选链接与短评。",
    kind: "rss",
    category: "tools",
    tags: ["阅读", "精选"],
  },
  {
    id: "lifehacker",
    name: "Lifehacker",
    url: "https://lifehacker.com/feed/rss",
    description: "生活与效率技巧。",
    kind: "rss",
    category: "tools",
    tags: ["效率", "生活"],
  },
];

export function directoryKindLabel(kind: DirectoryKind): string {
  return KIND_LABELS[kind] ?? kind;
}

/** 某个分类下的条目数；`all` 返回全部。 */
export function directoryCategoryCount(entries: DirectoryEntry[], categoryId: string): number {
  if (categoryId === "all") return entries.length;
  return entries.filter((entry) => entry.category === categoryId).length;
}

/** 站点主机名（去掉 www.），给目录条目做副标题。 */
export function directoryHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./i, "");
  } catch {
    return url.replace(/^https?:\/\//i, "").split("/")[0] ?? url;
  }
}

/** 地址归一：去空白、小写协议与主机、去末尾斜杠，用于判断是否已订阅。 */
export function normalizeFeedUrl(url: string): string {
  const clean = (url ?? "").trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return clean.replace(/\/+$/, "").toLowerCase();
  }
}

/** 目录条目是否已经在订阅列表里（按地址归一比较；`site` 类型也看订阅的 siteUrl）。 */
export function isDirectorySubscribed(
  entry: Pick<DirectoryEntry, "url" | "kind">,
  feeds: Pick<ReaderFeed, "url" | "siteUrl">[],
): boolean {
  const target = normalizeFeedUrl(entry.url);
  if (!target) return false;
  return feeds.some((feed) => {
    if (normalizeFeedUrl(feed.url) === target) return true;
    return entry.kind === "site" && normalizeFeedUrl(feed.siteUrl ?? "") === target;
  });
}

/** 订阅按钮文案：订阅中… / 已订阅 / 订阅。 */
export function subscribeLabel(
  entry: Pick<DirectoryEntry, "url" | "kind">,
  feeds: Pick<ReaderFeed, "url" | "siteUrl">[],
  busy: boolean,
): string {
  if (busy) return "订阅中…";
  return isDirectorySubscribed(entry, feeds) ? "已订阅" : "订阅";
}

/**
 * 过滤目录：分类（`all` 为全部）+ 搜索词（空格分词，每个词都要命中名称、描述、标签、分类名或主机名）。
 * 保持内置顺序，不重新排序。
 */
export function filterDirectory(
  entries: DirectoryEntry[],
  query: string,
  categoryId = "all",
): DirectoryEntry[] {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const categoryName = DIRECTORY_CATEGORIES.find((cat) => cat.id === categoryId)?.name ?? "";
  return entries.filter((entry) => {
    if (categoryId !== "all" && entry.category !== categoryId) return false;
    if (tokens.length === 0) return true;
    const haystack = [
      entry.name,
      entry.description,
      entry.tags.join(" "),
      categoryName,
      directoryHost(entry.url),
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

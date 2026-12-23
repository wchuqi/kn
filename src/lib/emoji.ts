/**
 * `:` 表情补全的数据表。
 *
 * 只收常用的一小把，短码沿用 GitHub 的写法。**插进文档的是表情本身，不是短码**：
 * markdown 里放字符，别的编辑器打开、导出、搜索都能直接用，也不会变成私有语法。
 * 中文名用来搜——`:笑` 也能找到 😄。
 */

export interface EmojiEntry {
  /** GitHub 风格的短码（不带冒号）。 */
  code: string;
  /** 表情字符。 */
  char: string;
  /** 中文名，用来搜。 */
  label: string;
}

/** 顺序就是「空查询时先给哪几个」的顺序，常用的放前面。 */
export const EMOJIS: EmojiEntry[] = [
  { code: "smile", char: "😄", label: "开心" },
  { code: "joy", char: "😂", label: "笑哭" },
  { code: "laughing", char: "😆", label: "大笑" },
  { code: "grin", char: "😁", label: "咧嘴笑" },
  { code: "wink", char: "😉", label: "眨眼" },
  { code: "blush", char: "😊", label: "害羞" },
  { code: "heart_eyes", char: "😍", label: "花痴" },
  { code: "kissing_heart", char: "😘", label: "飞吻" },
  { code: "thinking", char: "🤔", label: "思考" },
  { code: "neutral_face", char: "😐", label: "无语" },
  { code: "rolling_eyes", char: "🙄", label: "翻白眼" },
  { code: "smirk", char: "😏", label: "坏笑" },
  { code: "sweat_smile", char: "😅", label: "苦笑" },
  { code: "sob", char: "😭", label: "大哭" },
  { code: "cry", char: "😢", label: "流泪" },
  { code: "angry", char: "😠", label: "生气" },
  { code: "rage", char: "😡", label: "愤怒" },
  { code: "fearful", char: "😨", label: "害怕" },
  { code: "scream", char: "😱", label: "尖叫" },
  { code: "sleepy", char: "😪", label: "困" },
  { code: "sleeping", char: "😴", label: "睡觉" },
  { code: "mask", char: "😷", label: "口罩" },
  { code: "nerd_face", char: "🤓", label: "书呆子" },
  { code: "sunglasses", char: "😎", label: "酷" },
  { code: "partying_face", char: "🥳", label: "庆祝" },
  { code: "star_struck", char: "🤩", label: "星星眼" },
  { code: "exploding_head", char: "🤯", label: "爆炸头" },
  { code: "dizzy_face", char: "😵", label: "晕" },
  { code: "hot_face", char: "🥵", label: "热" },
  { code: "cold_face", char: "🥶", label: "冷" },
  { code: "hugging_face", char: "🤗", label: "抱抱" },
  { code: "wave", char: "👋", label: "挥手" },
  { code: "clap", char: "👏", label: "鼓掌" },
  { code: "pray", char: "🙏", label: "拜托" },
  { code: "muscle", char: "💪", label: "加油" },
  { code: "ok_hand", char: "👌", label: "好的" },
  { code: "+1", char: "👍", label: "赞" },
  { code: "-1", char: "👎", label: "踩" },
  { code: "raised_hands", char: "🙌", label: "举手" },
  { code: "handshake", char: "🤝", label: "握手" },
  { code: "fist", char: "✊", label: "拳头" },
  { code: "victory", char: "✌️", label: "胜利" },
  { code: "point_up", char: "☝️", label: "指上面" },
  { code: "eyes", char: "👀", label: "看" },
  { code: "brain", char: "🧠", label: "大脑" },
  { code: "heart", char: "❤️", label: "心" },
  { code: "broken_heart", char: "💔", label: "心碎" },
  { code: "sparkling_heart", char: "💖", label: "爱心" },
  { code: "fire", char: "🔥", label: "火" },
  { code: "star", char: "⭐", label: "星" },
  { code: "sparkles", char: "✨", label: "闪光" },
  { code: "tada", char: "🎉", label: "撒花" },
  { code: "rocket", char: "🚀", label: "火箭" },
  { code: "bulb", char: "💡", label: "灵感" },
  { code: "warning", char: "⚠️", label: "警告" },
  { code: "zap", char: "⚡", label: "闪电" },
  { code: "boom", char: "💥", label: "爆炸" },
  { code: "white_check_mark", char: "✅", label: "完成" },
  { code: "heavy_check_mark", char: "✔️", label: "对" },
  { code: "x", char: "❌", label: "错" },
  { code: "question", char: "❓", label: "疑问" },
  { code: "exclamation", char: "❗", label: "感叹" },
  { code: "100", char: "💯", label: "满分" },
  { code: "coffee", char: "☕", label: "咖啡" },
  { code: "tea", char: "🍵", label: "茶" },
  { code: "beer", char: "🍺", label: "啤酒" },
  { code: "cake", char: "🎂", label: "蛋糕" },
  { code: "apple", char: "🍎", label: "苹果" },
  { code: "pizza", char: "🍕", label: "披萨" },
  { code: "sunny", char: "☀️", label: "晴天" },
  { code: "moon", char: "🌙", label: "月亮" },
  { code: "cloud", char: "☁️", label: "云" },
  { code: "umbrella", char: "☂️", label: "伞" },
  { code: "snowflake", char: "❄️", label: "雪花" },
  { code: "rainbow", char: "🌈", label: "彩虹" },
  { code: "book", char: "📖", label: "书" },
  { code: "books", char: "📚", label: "书堆" },
  { code: "memo", char: "📝", label: "便签" },
  { code: "pencil2", char: "✏️", label: "铅笔" },
  { code: "pushpin", char: "📌", label: "图钉" },
  { code: "paperclip", char: "📎", label: "回形针" },
  { code: "calendar", char: "📅", label: "日历" },
  { code: "clock1", char: "🕐", label: "时钟" },
  { code: "hourglass", char: "⏳", label: "沙漏" },
  { code: "bell", char: "🔔", label: "铃铛" },
  { code: "lock", char: "🔒", label: "锁" },
  { code: "key", char: "🔑", label: "钥匙" },
  { code: "mag", char: "🔍", label: "搜索" },
  { code: "link", char: "🔗", label: "链接" },
  { code: "globe_with_meridians", char: "🌏", label: "地球" },
  { code: "computer", char: "💻", label: "电脑" },
  { code: "iphone", char: "📱", label: "手机" },
  { code: "camera", char: "📷", label: "相机" },
  { code: "musical_note", char: "🎵", label: "音乐" },
  { code: "headphones", char: "🎧", label: "耳机" },
  { code: "clapper", char: "🎬", label: "电影" },
  { code: "video_game", char: "🎮", label: "游戏" },
  { code: "trophy", char: "🏆", label: "奖杯" },
  { code: "medal", char: "🏅", label: "奖牌" },
  { code: "gift", char: "🎁", label: "礼物" },
  { code: "moneybag", char: "💰", label: "钱" },
  { code: "chart_with_upwards_trend", char: "📈", label: "上涨" },
  { code: "chart_with_downwards_trend", char: "📉", label: "下跌" },
  { code: "dart", char: "🎯", label: "目标" },
  { code: "recycle", char: "♻️", label: "回收" },
  { code: "seedling", char: "🌱", label: "幼苗" },
  { code: "herb", char: "🌿", label: "草" },
  { code: "four_leaf_clover", char: "🍀", label: "四叶草" },
  { code: "dog", char: "🐶", label: "狗" },
  { code: "cat", char: "🐱", label: "猫" },
  { code: "bird", char: "🐦", label: "鸟" },
  { code: "fish", char: "🐟", label: "鱼" },
  { code: "bug", char: "🐛", label: "虫子" },
  { code: "skull", char: "💀", label: "骷髅" },
  { code: "alien", char: "👽", label: "外星人" },
  { code: "robot", char: "🤖", label: "机器人" },
  { code: "ghost", char: "👻", label: "鬼" },
  { code: "poop", char: "💩", label: "便便" },
];

export const EMOJI_LIMIT = 8;

/**
 * 按匹配程度排序取前 limit 个：短码完全相同 > 短码前缀 > 中文名前缀 > 短码包含 > 中文名包含。
 * 空查询给表里最靠前的几个（常用的）。
 */
export function searchEmoji(query: string, limit = EMOJI_LIMIT): EmojiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return EMOJIS.slice(0, limit);
  const scored: { entry: EmojiEntry; score: number; index: number }[] = [];
  EMOJIS.forEach((entry, index) => {
    let score = 0;
    if (entry.code === q) score = 5;
    else if (entry.code.startsWith(q)) score = 4;
    else if (entry.label.startsWith(q)) score = 3;
    else if (entry.code.includes(q)) score = 2;
    else if (entry.label.includes(q)) score = 1;
    if (score > 0) scored.push({ entry, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((row) => row.entry);
}

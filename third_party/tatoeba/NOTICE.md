# 真人例句库（内嵌离线）

`src-tauri/assets/vocab/examples.json.gz`（gzip 后约 2.5 MB，解压后的键为小写词条，
值是一个 `[英文原句, 中文译文, source, scene, by, hit]` 列表，每个词条最多 4 条）。

它是「摸鱼背单词」（PLAN §113）的例句来源，和 41 套预置词本一样，用 `include_bytes!`
随程序内嵌、由 flate2 在本机解压到内存缓存；**没有任何网络请求，也不上传。**

## 词条覆盖

- 21,356 个词条 / 58,402 条例句（每个词条 1–4 条）。
- 来源分布：Tatoeba 56,915 例；WordNet 1,216 例；movie-quotes 271 例。
- 场景标签由源数据的标签映射到 50 类：日常、名言、影视台词、词典例句、新闻、交际、
  习语、数量、天气、体育、谚语、家庭、科普、科学、对话、科技、饮食、健康、时间、爱情、
  音乐、校园、旅行、口语、交通、幽默、节日、购物、工作、动物、问路、宗教、年龄、金钱、
  艺术、政治、电话、自然、战争、教育、影视、俚语、正式、法律、商务、颜色、历史、文学、
  书籍、环境。

## 数据来源与许可

| 来源 | 条数 | 许可 | 出处 |
|---|---|---|---|
| Tatoeba `eng-cmn` 句对 | 56,915 | CC BY 2.0 FR | <https://tatoeba.org>（导出文件带每句的作者与归属） |
| WordNet 3.0 例句（Princeton） | 1,216 | WordNet 3.0 License | <https://wordnet.princeton.edu> |
| movie-quotes（Lucas Vilaboim） | 271 | MIT | <https://github.com/LucasVilaboim/movie-quotes>（Network、Casablanca 等影片台词与片名） |

- 构建期用 OpenCC（Apache 2.0，仅在构建脚本里做繁转简，不进入运行时）。
- Tatoeba 句对有 CC BY 的要求：这是 KN 自用的内嵌数据，不对外分发；将来若对外分发，
  需保留 Tatoeba 的署名信息并重新评估各来源的继续分发条件。
- 构建脚本过滤了原始数据里的 vulgar / offensive 等标签，不收录带标记的句子；
  译文为空时只显示英文原句；每个词条只保留前 4 条。

## 构建与抽检

- 构建脚本与原始下载物留在 `%TEMP%\kn-tatoeba\`（未入库）。
- 数值抽检：`node scripts/vocab-check.mjs` 读 `examples.json.gz` 校验词条数 / 例句数、
  来源分布和各字段结构。
- 真窗口抽检：`node scripts/vocab-accept.mjs` 断言 `aged` 的 Tatoeba 例句与高亮、「换一句」、
  `beginning` 的《Casablanca》电影台词（场景 / 出处 / 来源 / 无译文）、`attend` 的对话例句，
  以及 `moyu` 的「暂无真人例句」空态；同时断言全程无外部网络请求。

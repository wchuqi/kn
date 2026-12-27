# third_party/qwerty-learner · 词库来源与许可

`src-tauri/assets/vocab/*.json` 的 41 套词本来自 **Qwerty Learner** 的开源词库
（`https://github.com/RealKai42/qwerty-learner`，词库目录 `public/dicts/*.json`）。

- 许可：**GPL-3.0**（本目录 `LICENSE` 为上游原样副本，`README.md` 为上游项目说明）。
- 用法：这 41 个 `.json` 文件**原样**拷入 `src-tauri/assets/vocab/`，由 `src-tauri/src/vocab.rs`
  的 `PRESET_BOOKS` 用 `include_str!` 编进 `kn.exe`，运行时**不请求**任何远程资源、不联网。
  上游 qwerty-learner 本身是 Vue 网页应用（浏览器加载词本），KN 只取其词本数据文件，不搬其代码与界面。
- 词本字段：`name`（单词）、`trans`（释义，字符串数组或单个字符串）、`ukphone` / `usphone`（音标，
  部分编程 / 职场词本没有）。
- 词本列表与显示名 / 分组见 `src-tauri/src/vocab.rs` 的 `PRESET_BOOKS` 与 `PLAN.md` §113。

## 若将来对外分发

GPL-3.0 的词本数据随程序分发时，需按 GPL-3.0 履行对应许可与源码 / 数据提供义务，或替换为
自有许可的词库。KN 目前仅个人本地自用（见 `LICENSE.md`）。

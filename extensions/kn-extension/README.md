# KN 剪藏 · Chrome 扩展（MV3）

把当前网页或选中文字剪藏到本机 KN 知识库。只连 `127.0.0.1` 的 KN MCP 服务（`POST /api/clip`），不访问外部网络；令牌只存在本机浏览器的 `chrome.storage.local`。

## 安装

1. 打开 Chrome 的 `chrome://extensions`，开启右上角「开发者模式」。
2. 点「加载已解压的扩展程序」，选择本目录（含 `manifest.json` 的 `extensions/kn-extension/`）。
3. 打开 KN 桌面端并打开一个库；标题栏「更多」→「MCP Server…」确认服务「运行中」，复制**读写令牌**（`kn_rw_…`）。
4. 点浏览器工具栏的「KN 剪藏」，把读写令牌粘进「KN MCP 读写令牌」，端口默认 `41938`（被占用时以 KN 对话框里显示的端口为准）。

## 使用

- **剪藏当前页**：抓取当前标签页的网址与标题，交给 KN 抓正文并写进当前库 `剪藏/<标题>.md`（frontmatter `tags: [剪藏, 浏览器扩展]`，正文含来源行、正文与图片本地化）。
- **剪藏选中文字**：先抓取当前页正文，再把页面上选中的文字以 `## 选中文字` 引用块追加到笔记末尾；没有选中文字时提示改用「剪藏当前页」。
- 成功时弹窗显示 `已剪藏：<路径>（N 字）`；失败时显示 KN 返回的中文错误（令牌不对 / 没有打开库 / 网址不支持 / 抓取失败）或「连不上本机 KN」。

## 接口

`POST http://127.0.0.1:<端口>/api/clip`，请求头 `Authorization: Bearer <读写令牌>`、`Content-Type: application/json`，请求体：

```json
{ "url": "https://example.com/article", "title": "页面标题", "selection": "可选：选中文字" }
```

成功返回 `{ "ok": true, "path": "…/剪藏/标题.md", "title": "标题", "chars": 1234 }`；只读令牌返回 403（`mcp_write_forbidden`），缺失 / 错误令牌返回 401，缺少 `url` 或网址不是 http(s) 返回 400。`GET /api/clip` 返回 405，`OPTIONS` 返回 204 预检；`Origin` 允许 `chrome-extension://` / `moz-extension://` / `safari-web-extension://` 与 localhost。

## 边界

- 只做「剪藏当前页 / 选中文字」这一件事；不搬 Sip 扩展的侧边栏伴读、双语翻译、划词词典、悬浮球、视频字幕、独立模型与 IndexedDB 离线同步。
- 不请求 `<all_urls>` 之外的权限：`activeTab` + `scripting`（只读当前页选中文字）+ `storage`（存令牌与端口）；`host_permissions` 只有 `http://127.0.0.1/*` 与 `http://localhost/*`。
- 不访问外部网络、不加载远程脚本、不收集遥测。

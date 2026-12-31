---
title: 踩坑-SAPI语音枚举与Attributes子键
tags: [踩坑, 摸鱼背单词, 发音]
updated: 2026-12-30
---

# 踩坑：SAPI 语音枚举与 Attributes 子键

## 现象

`vocab_speech.rs` 用 `ISpObjectTokenCategory::EnumTokens` 枚举 `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices` 后，对每个 token 直接 `GetStringValue(w!("Language"))` / `GetStringValue(w!("Name"))`，结果全是空串，`pick_index` 找不到英语语音，界面报「本机没有安装英语语音包」；真窗口 `vocab-accept` 第一轮 94/96 失败（发音回报失败 + 点喇叭出现报错条）。

## 根因

注册表里的语音 token 把 `Language` / `Name` 放在 token 的 **`Attributes` 子键**下，直接对 token 调 `ISpObjectToken::GetStringValue` 返回 `SPCERR_NOATTRIBUTE`（`HRESULT(0x8004503A)`）。实测：

- `token.OpenKey(w!("Attributes"))` → `Ok`；再 `GetStringValue(w!("Language"))` → `"804"`（zh-CN）/ `"409"`（en-US），`GetStringValue(w!("Name"))` → `"Microsoft Huihui Desktop"` / `"Microsoft Zira Desktop"`。
- 直接 `token.GetStringValue(w!("Language"))` → `Err(0x8004503A)`。

## 下次怎么避免

- 读 SAPI token 属性统一走 `read_string`：先 `token.OpenKey(w!("Attributes"))` 再 `GetStringValue`，失败才退回 token 本身；`PWSTR` 读完必须 `CoTaskMemFree(Some(pw.0 as *const c_void))`。
- 枚举语音后先打一条调试输出核对 `name` / `lang` 非空，再跑真窗口验收；`vocab_speech` 的 `pick_index` 单测只测纯函数，测不到 COM 枚举，真窗口 `vocab-accept` 的 `vocab_speak` 回报才是端到端证据。
- 本机只有 `Microsoft Zira Desktop`（en-US）与 `Microsoft Huihui Desktop`（zh-CN），没有英式语音；`accent=uk` 会回退 Zira 并回报 `lang=en-US`，验收断言按「`us` 必须 `en-US`、`uk` 只要 `en-*`」写。

## 出处

- `src-tauri/src/vocab_speech.rs` `read_string` / `enumerate_voices` / `pick_index`。
- `PLAN.md` §136 踩坑；`scripts/vocab-accept.mjs` 发音断言。

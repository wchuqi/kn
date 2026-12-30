---
title: 踩坑-逐图场景简述与content_blocked
tags: [踩坑, 背单词, 配图, 提示词, 审核]
updated: 2026-12-29
---

# 踩坑 · 逐图场景简述出图与 content_blocked（PLAN §134）

- **现象**：全量 399 张按逐图 `scene_brief` 生图，首轮 395 成功 / 4 失败，失败全部是 `HTTP 502 {"error": {"message": "prompt rejected by upstream audit", "code": "content_blocked"}}`，重试 3 次仍一样（:79 日志 `[fail] appear #4`、`accompany #0`、`alarm #6`、`all #0`）。
- **定位**：① 原样重发 `all` 的整段 prompt → 仍 502（22.6s）；② 同一例句 + 单词改用旧的通用模板（不带 brief）→ HTTP 200 成功；③ `appear` 的 brief 即使换一个胡乱填的释义也 2.7s 被拒 → 触发点是 `scene_brief` 里的措辞，不是单词或例句本身。
- **解法**：把 4 条 `scene_brief` 换一版措辞写回 `tools/vocab-scene-briefs.json`（appear →「outside the window waving hello」、accompany →「a cozy living room with a grand piano … friend sings along」、alarm →「stands open a little … speaks gently to keep her calm」、all →「a classic floral dress … raises her chin with a hopeful smile」），再 `python tools/gen-vocab-images.py --words appear,accompany,alarm,all --examples-per-word 4 --db <临时库>` 断点续跑（已有 395 张跳过）。`all` 第二条还不行，再改成「At sunset … country porch … storybook illustration」后通过；补出 4 张后 `VACUUM`、`PRAGMA integrity_check`。
- **下次**：这类审核拒绝先拿「同例句 + 通用模板」对照判断是内容还是 prompt 文字；改 `scene_brief` 不要改例句；改完先跑 `--dry-run` 看拼出的 prompt，再用 `--words` 只补缺的词。
- **临时库**：生成用 `%TEMP%\kn-images-v5.db`，验证后再覆盖 `src-tauri/assets/vocab/images.db`；`tools/__pycache__/` 是副产物，提交前删。
- **重编 exe**：换了 `images.db` 要重编 `kn.exe`（`include_bytes!`），并且验收前 `pnpm dev` 的 vite 要在 1420 上，否则验收找不到应用页面（0/2）。

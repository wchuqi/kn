//! 全局快捷键（PLAN §119）：Sip `src/utils/globalShortcuts.ts` / `globalClipper.ts` 的 KN 适配。
//!
//! 前端把「动作 → 快捷键」清单算好后调 [`global_shortcuts_sync`]，Rust 只负责：
//! 1. 用 `tauri-plugin-global-shortcut` 注册 / 注销系统级热键，按下时向前端发 `global-shortcut` 事件；
//! 2. 用 `arboard` 读系统剪贴板文本（静默剪藏与剪贴板链接直读共用）；
//! 3. 显示 / 隐藏主窗口与摸鱼背单词小窗（全局热键在窗口隐藏时也要能唤起）。
//!
//! 快捷键的合法性、冲突互换、总开关与逐项开关都在前端 `src/lib/globalShortcuts.ts` 里算，
//! 这里不做第二套规则，避免两边不一致。

use std::sync::Mutex;

use arboard::Clipboard;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// 热键按下时发给前端的 Tauri 事件名；载荷是 [`GlobalShortcutEventPayload`]。
pub const GLOBAL_SHORTCUT_EVENT: &str = "global-shortcut";

/// 当前已注册的热键（给设置页状态与验收脚本看）。
#[derive(Clone, Serialize)]
pub struct RegisteredShortcut {
    pub action: String,
    pub shortcut: String,
}

/// 前端同步过来的单条绑定。
#[derive(Deserialize)]
pub struct GlobalShortcutBinding {
    pub action: String,
    pub shortcut: String,
}

/// 单条注册失败的原因（被别的应用占用、格式不被系统接受等）。
#[derive(Serialize)]
pub struct GlobalShortcutFailure {
    pub action: String,
    pub reason: String,
}

/// [`global_shortcuts_sync`] 的结果：成功的与失败的分开报，前端据此标「已生效 / 需处理」。
#[derive(Serialize)]
pub struct GlobalShortcutSyncResult {
    pub registered: Vec<RegisteredShortcut>,
    pub failed: Vec<GlobalShortcutFailure>,
}

#[derive(Clone, Serialize)]
struct GlobalShortcutEventPayload {
    action: String,
    shortcut: String,
}

#[derive(Default)]
pub struct GlobalShortcutsState {
    registered: Mutex<Vec<RegisteredShortcut>>,
}

/// 按前端给的最新清单整体重注册：先全部注销，再逐条注册。
/// 设置改动、总开关、录制期间暂停都走这一条路，Rust 侧不保留旧状态。
#[tauri::command]
pub fn global_shortcuts_sync(
    app: AppHandle,
    state: State<'_, GlobalShortcutsState>,
    shortcuts: Vec<GlobalShortcutBinding>,
) -> Result<GlobalShortcutSyncResult, String> {
    let mut registered = state.registered.lock().unwrap_or_else(|e| e.into_inner());
    let _ = app.global_shortcut().unregister_all();
    registered.clear();

    let mut result = GlobalShortcutSyncResult {
        registered: Vec::new(),
        failed: Vec::new(),
    };
    for binding in shortcuts {
        let action = binding.action.trim().to_string();
        let shortcut = binding.shortcut.trim().to_string();
        if action.is_empty() || shortcut.is_empty() {
            continue;
        }
        let handler_action = action.clone();
        let handler_shortcut = shortcut.clone();
        let res = app
            .global_shortcut()
            .on_shortcut(shortcut.as_str(), move |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = app.emit(
                        GLOBAL_SHORTCUT_EVENT,
                        GlobalShortcutEventPayload {
                            action: handler_action.clone(),
                            shortcut: handler_shortcut.clone(),
                        },
                    );
                }
            });
        match res {
            Ok(()) => {
                let entry = RegisteredShortcut { action, shortcut };
                registered.push(entry.clone());
                result.registered.push(entry);
            }
            Err(err) => result.failed.push(GlobalShortcutFailure {
                action,
                reason: err.to_string(),
            }),
        }
    }
    Ok(result)
}

/// 当前实际注册成功的快捷键（验收脚本用来确认真窗口里确实注册上了）。
#[tauri::command]
pub fn global_shortcuts_registered(state: State<'_, GlobalShortcutsState>) -> Vec<RegisteredShortcut> {
    state
        .registered
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// 读系统剪贴板文本。剪贴板里是图片 / 空时返回 `None`，不当作错误。
#[tauri::command]
pub fn read_clipboard_text() -> Result<Option<String>, String> {
    let mut clipboard = Clipboard::new().map_err(|e| format!("无法访问剪贴板：{e}"))?;
    match clipboard.get_text() {
        Ok(text) => Ok(Some(text)),
        Err(arboard::Error::ContentNotAvailable) => Ok(None),
        Err(err) => Err(format!("读取剪贴板失败：{err}")),
    }
}

fn main_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())
}

/// 显示并聚焦主窗口（剪贴板链接直读、全局速搜用）。
#[tauri::command]
pub fn global_show_main_window(app: AppHandle) -> Result<(), String> {
    let window = main_window(&app)?;
    let _ = window.unminimize();
    window.show().map_err(|e| format!("无法显示主窗口：{e}"))?;
    let _ = window.set_focus();
    Ok(())
}

/// 唤起 / 隐藏主窗口（Sip `toggleWindow`）：可见且聚焦时隐藏，否则还原、显示并聚焦。
/// 返回切换后是否可见。
#[tauri::command]
pub fn global_toggle_main_window(app: AppHandle) -> Result<bool, String> {
    let window = main_window(&app)?;
    let visible = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if visible && focused {
        window.hide().map_err(|e| format!("无法隐藏主窗口：{e}"))?;
        return Ok(false);
    }
    let _ = window.unminimize();
    window.show().map_err(|e| format!("无法显示主窗口：{e}"))?;
    let _ = window.set_focus();
    Ok(true)
}

/// 唤起 / 隐藏摸鱼背单词小窗（Sip `togglePlayback` 的 KN 对应动作）。
/// 小窗还没建过时复用 `vocab_open_window` 的创建逻辑；返回切换后是否可见。
/// 小窗始终置顶，所以「可见」就等于用户看得到——可见时直接隐藏，不再要求聚焦。
#[tauri::command]
pub async fn global_toggle_vocab_window(app: AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window("vocab") {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            window.hide().map_err(|e| format!("无法隐藏摸鱼小窗：{e}"))?;
            return Ok(false);
        }
        let _ = window.unminimize();
        window.show().map_err(|e| format!("无法显示摸鱼小窗：{e}"))?;
        let _ = window.set_focus();
        return Ok(true);
    }
    crate::vocab::vocab_open_window(app).await?;
    Ok(true)
}

/// 主窗口与背单词小窗的可见 / 聚焦状态（验收脚本用来确认「真的隐藏了」）。
#[derive(Serialize)]
pub struct GlobalWindowState {
    pub main_visible: bool,
    pub main_focused: bool,
    pub vocab_visible: bool,
    pub vocab_focused: bool,
}

#[tauri::command]
pub fn global_window_state(app: AppHandle) -> GlobalWindowState {
    let main = app.get_webview_window("main");
    let vocab = app.get_webview_window("vocab");
    GlobalWindowState {
        main_visible: main.as_ref().and_then(|w| w.is_visible().ok()).unwrap_or(false),
        main_focused: main.as_ref().and_then(|w| w.is_focused().ok()).unwrap_or(false),
        vocab_visible: vocab.as_ref().and_then(|w| w.is_visible().ok()).unwrap_or(false),
        vocab_focused: vocab.as_ref().and_then(|w| w.is_focused().ok()).unwrap_or(false),
    }
}

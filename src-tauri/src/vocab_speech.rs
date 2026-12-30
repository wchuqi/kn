//! 摸鱼背单词发音（PLAN §136）：Windows SAPI 离线 TTS。
//!
//! - 只用系统自带的 SAPI 桌面语音，不联网、不下载音频、不把单词发给任何服务。
//! - 优先美式英语（en-US，如 Microsoft Zira Desktop），没有就回退英式（en-GB）或任意英语语音。
//! - COM 接口不是 Send/Sync，所以由一条专用工作线程持有 `ISpVoice`，命令通过 channel 投递；
//!   每次朗读用 `SPF_ASYNC | SPF_PURGEBEFORESPEAK`，点下一个词会打断上一个词。
//! - 前端只负责按钮和状态，真正的语音选择与朗读都在这里完成。

#![allow(unsafe_op_in_unsafe_fn)]

use serde::Serialize;

/// 一次朗读实际使用的语音信息，返回给前端显示 / 验收断言。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SpeechInfo {
    /// 语音显示名，例如 `Microsoft Zira Desktop`。
    pub voice: String,
    /// 语言标签，例如 `en-US` / `en-GB`。
    pub lang: String,
    /// 口音标签：`us` / `uk` / `en`。
    pub accent: String,
}

/// 朗读一个单词；`accent` 默认 `us`，可传 `uk`。
pub fn speak(word: &str, accent: &str) -> Result<SpeechInfo, String> {
    imp::speak(word, accent)
}

/// 停止当前朗读（切换单词 / 关闭小窗时调用）。
pub fn stop() -> Result<(), String> {
    imp::stop()
}

#[tauri::command]
pub fn vocab_speak(word: String, accent: Option<String>) -> Result<SpeechInfo, String> {
    let text = word.trim();
    if text.is_empty() {
        return Err("没有可朗读的单词".to_string());
    }
    speak(text, accent.as_deref().unwrap_or("us"))
}

#[tauri::command]
pub fn vocab_speak_stop() -> Result<(), String> {
    stop()
}

#[cfg(windows)]
mod imp {
    use super::SpeechInfo;
    use std::sync::mpsc::{self, Receiver, Sender, SyncSender};
    use std::sync::{Mutex, OnceLock};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Media::Speech::{
        ISpObjectToken, ISpObjectTokenCategory, ISpVoice, SpObjectTokenCategory, SpVoice, SPF_ASYNC,
        SPF_IS_NOT_XML, SPF_PURGEBEFORESPEAK,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED,
    };

    struct Voice {
        token: ISpObjectToken,
        name: String,
        lang: String,
        lcid: u32,
        accent: &'static str,
    }

    enum Command {
        Speak {
            text: String,
            accent: String,
            reply: SyncSender<Result<SpeechInfo, String>>,
        },
        Stop {
            reply: SyncSender<Result<(), String>>,
        },
    }

    static SPEAKER: OnceLock<Mutex<Option<Sender<Command>>>> = OnceLock::new();

    fn lang_label(lcid: u32) -> String {
        match lcid {
            0x0409 => "en-US".to_string(),
            0x0809 => "en-GB".to_string(),
            _ => format!("en-{lcid:04X}"),
        }
    }

    fn accent_label(lcid: u32) -> &'static str {
        match lcid {
            0x0409 => "us",
            0x0809 => "uk",
            _ => "en",
        }
    }

    /// 读取 SAPI token 的字符串属性；PWSTR 由 COM 分配，读完要 CoTaskMemFree。
    ///
    /// 注册表里的语音把 `Language` / `Name` 放在 token 的 `Attributes` 子键下；直接在 token 上
    /// `GetStringValue` 会返回 `SPCERR_NOATTRIBUTE`（0x8004503A），枚举到的列表会是空的。
    /// 所以先试 `Attributes`，读不到再退到 token 本身（部分 ISpObjectToken 实现直接挂着属性）。
    unsafe fn read_string(token: &ISpObjectToken, key: PCWSTR) -> String {
        if let Ok(attrs) = token.OpenKey(w!("Attributes")) {
            if let Ok(pw) = attrs.GetStringValue(key) {
                let text = pw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(pw.0 as *const core::ffi::c_void));
                return text;
            }
        }
        match token.GetStringValue(key) {
            Ok(pw) => {
                let text = pw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(pw.0 as *const core::ffi::c_void));
                text
            }
            Err(_) => String::new(),
        }
    }

    /// 枚举 SAPI 桌面语音，只保留英语（LCID 主语言 0x09）。
    unsafe fn enumerate_voices() -> Result<Vec<Voice>, String> {
        let category: ISpObjectTokenCategory =
            CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL)
                .map_err(|e| format!("无法读取 Windows 语音列表：{e}"))?;
        category
            .SetId(
                w!("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech\\Voices"),
                false,
            )
            .map_err(|e| format!("无法打开 Windows 语音目录：{e}"))?;
        let enumerator = category
            .EnumTokens(PCWSTR::null(), PCWSTR::null())
            .map_err(|e| format!("无法枚举 Windows 语音：{e}"))?;
        let mut voices = Vec::new();
        loop {
            let mut token: Option<ISpObjectToken> = None;
            let mut fetched = 0u32;
            let _ = enumerator.Next(1, &mut token, Some(&mut fetched));
            if fetched == 0 {
                break;
            }
            let Some(token) = token else { break };
            let lang_raw = read_string(&token, w!("Language"));
            let name = read_string(&token, w!("Name"));
            let Ok(lcid) = u32::from_str_radix(lang_raw.trim(), 16) else {
                continue;
            };
            if (lcid & 0x3ff) != 0x09 {
                continue;
            }
            voices.push(Voice {
                token,
                name,
                lang: lang_label(lcid),
                lcid,
                accent: accent_label(lcid),
            });
        }
        Ok(voices)
    }

    /// 在已过滤成英语语音的列表里按口音挑下标：要的口音优先；没有就美式；再没有就英式；
    /// 再没有就用任意英语语音（列表里只有英语语音）。拆出来是为了能单测，不依赖真实 COM token。
    fn pick_index(lcids: &[u32], accent: &str) -> Option<usize> {
        let want = match accent.trim().to_ascii_lowercase().as_str() {
            "uk" | "gb" | "en-gb" | "british" => 0x0809,
            _ => 0x0409,
        };
        lcids
            .iter()
            .position(|l| *l == want)
            .or_else(|| lcids.iter().position(|l| *l == 0x0409))
            .or_else(|| lcids.iter().position(|l| *l == 0x0809))
            .or_else(|| if lcids.is_empty() { None } else { Some(0) })
    }

    /// 美式优先；没有美式就英式；再没有就用任意英语语音。
    fn pick_voice<'a>(voices: &'a [Voice], accent: &str) -> Option<&'a Voice> {
        let lcids: Vec<u32> = voices.iter().map(|v| v.lcid).collect();
        pick_index(&lcids, accent).map(|i| &voices[i])
    }

    fn reply_error(cmd: Command, message: &str) {
        match cmd {
            Command::Speak { reply, .. } => {
                let _ = reply.send(Err(message.to_string()));
            }
            Command::Stop { reply } => {
                let _ = reply.send(Err(message.to_string()));
            }
        }
    }

    fn worker(rx: Receiver<Command>) {
        unsafe {
            let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if init.is_err() {
                for cmd in rx {
                    reply_error(cmd, "无法初始化 Windows 语音组件");
                }
                return;
            }
            let voice: ISpVoice = match CoCreateInstance(&SpVoice, None, CLSCTX_ALL) {
                Ok(v) => v,
                Err(e) => {
                    let message = format!("无法创建 Windows 语音对象：{e}");
                    for cmd in rx {
                        reply_error(cmd, &message);
                    }
                    CoUninitialize();
                    return;
                }
            };
            let voices = match enumerate_voices() {
                Ok(v) => v,
                Err(e) => {
                    for cmd in rx {
                        reply_error(cmd, &e);
                    }
                    CoUninitialize();
                    return;
                }
            };
            let mut current: Option<usize> = None;
            for cmd in rx {
                match cmd {
                    Command::Speak {
                        text,
                        accent,
                        reply,
                    } => {
                        let result = (|| -> Result<SpeechInfo, String> {
                            let picked = pick_voice(&voices, &accent).ok_or_else(|| {
                                "本机没有安装英语语音包（Windows 设置 → 时间和语言 → 语音 → 添加语音）"
                                    .to_string()
                            })?;
                            let index = voices
                                .iter()
                                .position(|v| v.lcid == picked.lcid && v.name == picked.name)
                                .unwrap_or(0);
                            if current != Some(index) {
                                voice
                                    .SetVoice(&picked.token)
                                    .map_err(|e| format!("切换英语语音失败：{e}"))?;
                                current = Some(index);
                            }
                            let wide: Vec<u16> =
                                text.encode_utf16().chain(std::iter::once(0)).collect();
                            let flags =
                                (SPF_ASYNC.0 | SPF_PURGEBEFORESPEAK.0 | SPF_IS_NOT_XML.0) as u32;
                            voice
                                .Speak(PCWSTR::from_raw(wide.as_ptr()), flags, None)
                                .map_err(|e| format!("朗读失败：{e}"))?;
                            Ok(SpeechInfo {
                                voice: picked.name.clone(),
                                lang: picked.lang.clone(),
                                accent: picked.accent.to_string(),
                            })
                        })();
                        let _ = reply.send(result);
                    }
                    Command::Stop { reply } => {
                        let result = voice
                            .Speak(
                                PCWSTR::null(),
                                SPF_PURGEBEFORESPEAK.0 as u32,
                                None,
                            )
                            .map_err(|e| format!("停止朗读失败：{e}"));
                        let _ = reply.send(result);
                    }
                }
            }
            CoUninitialize();
        }
    }

    fn sender() -> Result<Sender<Command>, String> {
        let cell = SPEAKER.get_or_init(|| Mutex::new(None));
        let mut guard = cell.lock().map_err(|_| "语音通道锁不可用".to_string())?;
        if let Some(tx) = guard.as_ref() {
            return Ok(tx.clone());
        }
        let (tx, rx) = mpsc::channel::<Command>();
        std::thread::Builder::new()
            .name("kn-vocab-speech".to_string())
            .spawn(move || worker(rx))
            .map_err(|e| format!("无法启动语音线程：{e}"))?;
        *guard = Some(tx.clone());
        Ok(tx)
    }

    fn reset_sender() {
        if let Some(cell) = SPEAKER.get() {
            if let Ok(mut guard) = cell.lock() {
                *guard = None;
            }
        }
    }

    pub fn speak(word: &str, accent: &str) -> Result<SpeechInfo, String> {
        let text = word.trim().to_string();
        if text.is_empty() {
            return Err("没有可朗读的单词".to_string());
        }
        let accent = accent.trim().to_string();
        for attempt in 0..2 {
            let tx = sender()?;
            let (reply_tx, reply_rx) = mpsc::sync_channel(1);
            if tx
                .send(Command::Speak {
                    text: text.clone(),
                    accent: accent.clone(),
                    reply: reply_tx,
                })
                .is_err()
            {
                reset_sender();
                if attempt == 0 {
                    continue;
                }
                return Err("语音线程已退出".to_string());
            }
            match reply_rx.recv() {
                Ok(result) => return result,
                Err(_) => {
                    reset_sender();
                    if attempt == 0 {
                        continue;
                    }
                    return Err("语音线程没有响应".to_string());
                }
            }
        }
        Err("语音线程没有响应".to_string())
    }

    pub fn stop() -> Result<(), String> {
        for attempt in 0..2 {
            let tx = sender()?;
            let (reply_tx, reply_rx) = mpsc::sync_channel(1);
            if tx.send(Command::Stop { reply: reply_tx }).is_err() {
                reset_sender();
                if attempt == 0 {
                    continue;
                }
                return Err("语音线程已退出".to_string());
            }
            match reply_rx.recv() {
                Ok(result) => return result,
                Err(_) => {
                    reset_sender();
                    if attempt == 0 {
                        continue;
                    }
                    return Err("语音线程没有响应".to_string());
                }
            }
        }
        Err("语音线程没有响应".to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::pick_index;

        #[test]
        fn us_accent_prefers_en_us_then_falls_back_to_uk_then_any_english() {
            assert_eq!(pick_index(&[0x0809, 0x0409], "us"), Some(1));
            assert_eq!(pick_index(&[0x0c09, 0x0809], "us"), Some(1));
            assert_eq!(pick_index(&[0x0c09], "us"), Some(0));
            assert_eq!(pick_index(&[], "us"), None);
        }

        #[test]
        fn uk_accent_prefers_en_gb_then_falls_back_to_us() {
            assert_eq!(pick_index(&[0x0409, 0x0809], "uk"), Some(1));
            assert_eq!(pick_index(&[0x0409], "uk"), Some(0));
            assert_eq!(pick_index(&[0x0809], "UK"), Some(0));
        }

        #[test]
        fn unknown_accent_is_treated_as_us() {
            assert_eq!(pick_index(&[0x0809, 0x0409], "banana"), Some(1));
            assert_eq!(pick_index(&[0x0409, 0x0809], " en-US "), Some(0));
        }

    }
}

#[cfg(not(windows))]
mod imp {
    use super::SpeechInfo;

    pub fn speak(_word: &str, _accent: &str) -> Result<SpeechInfo, String> {
        Err("当前平台不支持 Windows 离线语音".to_string())
    }

    pub fn stop() -> Result<(), String> {
        Ok(())
    }
}

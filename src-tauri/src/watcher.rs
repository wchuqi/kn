//! 文件监听：notify 的事件 → 去抖 → 增量更新索引 → 用 `vault-changed` 通知前端。
//!
//! 监听线程只做三件事：收事件、按 250ms 去抖成一批、把这一批交给 [`IndexState`]。
//! 任何一步出错都只写到 stderr，不会让线程崩掉、更不会拖垮应用。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use notify::event::{ModifyKind, RenameMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Manager};

use crate::index::{rel_from, IndexState};
use crate::{is_ignored_rel, is_markdown};

/// 一批事件的去抖窗口：安静这么多毫秒就处理。
const DEBOUNCE: Duration = Duration::from_millis(250);
/// 一批最多攒这么久，防止持续写入时一直不处理。
const MAX_BATCH: Duration = Duration::from_millis(2000);
/// 没有事件时多久看一次停止标记。
const IDLE_TICK: Duration = Duration::from_millis(200);

/// 监听器的句柄。丢掉它（或调 [`WatcherHandle::stop`]）就停止监听。
pub struct WatcherHandle {
    stop: Arc<AtomicBool>,
    watcher: Option<RecommendedWatcher>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl WatcherHandle {
    /// 停掉监听并等线程退出。重复调用无害。
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // 丢掉 notify 的 watcher：后台线程随之结束，事件通道断开，recv 立刻返回。
        self.watcher.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for WatcherHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

/// 给一个库启动递归监听。
pub fn start(app: AppHandle, vault: PathBuf, generation: u64) -> Result<WatcherHandle, String> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let _ = tx.send(res);
    })
    .map_err(|e| format!("无法创建文件监听器：{e}"))?;
    watcher
        .watch(&vault, RecursiveMode::Recursive)
        .map_err(|e| format!("无法监听目录 {}：{e}", vault.display()))?;

    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let thread = std::thread::Builder::new()
        .name("kn-watcher".into())
        .spawn(move || run(app, vault, rx, thread_stop, generation))
        .map_err(|e| format!("无法启动监听线程：{e}"))?;

    Ok(WatcherHandle {
        stop,
        watcher: Some(watcher),
        thread: Some(thread),
    })
}

fn run(
    app: AppHandle,
    vault: PathBuf,
    rx: Receiver<notify::Result<Event>>,
    stop: Arc<AtomicBool>,
    generation: u64,
) {
    while !stop.load(Ordering::Relaxed) {
        let first = match rx.recv_timeout(IDLE_TICK) {
            Ok(event) => event,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => break,
        };

        let mut batch = vec![first];
        let deadline = Instant::now() + MAX_BATCH;
        let mut disconnected = false;
        while !stop.load(Ordering::Relaxed) {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            match rx.recv_timeout((deadline - now).min(DEBOUNCE)) {
                Ok(event) => batch.push(event),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    disconnected = true;
                    break;
                }
            }
        }

        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            process_batch(&app, &vault, batch, generation);
        }));
        if outcome.is_err() {
            eprintln!("[kn] 处理文件变化时出错，这一批已丢弃");
        }
        if disconnected {
            break;
        }
    }
}

/// 处理一批事件：
/// 1. 丢掉隐藏路径和非 Markdown 路径（被删掉/移走的除外，那种情况只能全量同步）；
/// 2. 剩下的全是前端自己刚写过的文件 → 整批忽略；
/// 3. 有创建/删除/改名或目录 → 全量同步；
/// 4. 否则只重读这几个文件。
fn process_batch(
    app: &AppHandle,
    vault: &Path,
    batch: Vec<notify::Result<Event>>,
    generation: u64,
) {
    let state = app.state::<IndexState>();
    {
        let mut inner = state.lock();
        if inner.generation != generation {
            return; // 库已经换了，这个监听器过期
        }
        if inner.scanning {
            inner.watch_dirty = true; // 扫描结束后补一次全量同步
            return;
        }
    }

    let mut need_full = false;
    let mut kept: Vec<PathBuf> = Vec::new();

    for item in batch {
        let event = match item {
            Ok(event) => event,
            Err(e) => {
                eprintln!("[kn] 监听事件出错：{e}");
                continue;
            }
        };
        let is_remove = matches!(event.kind, EventKind::Remove(_));
        let is_rename = matches!(event.kind, EventKind::Modify(ModifyKind::Name(_)));
        let is_create = matches!(event.kind, EventKind::Create(_));
        let gone = is_remove
            || matches!(
                event.kind,
                EventKind::Modify(ModifyKind::Name(RenameMode::From))
            );

        for path in event.paths {
            let Some(rel) = rel_from(vault, &path) else {
                continue;
            };
            if is_ignored_rel(&rel) {
                continue; // 隐藏路径、依赖 / 构建目录与根 README 从来不在索引里
            }
            if gone {
                // 删掉或移走的可能是笔记，也可能是装着笔记的目录：只能全量同步。
                need_full = true;
                continue;
            }
            if path.is_dir() {
                need_full = true;
                continue;
            }
            if !is_markdown(&path) {
                continue;
            }
            if is_create || is_rename {
                need_full = true;
            }
            kept.push(path);
        }
    }

    kept.sort();
    kept.dedup();

    if !need_full && kept.is_empty() {
        return;
    }

    // 自写文件的判断放在 refresh_files 里做：自己刚写过的文件，如果大小和修改时间
    // 都没变就跳过；变了说明别的程序又写过，不能当成自己的写入丢掉。

    if need_full {
        state.full_sync(vault, Some(app));
    } else if state.refresh_files(vault, &kept, Some(app)).is_none() {
        // 有文件在事件和读取之间没了：当作结构变化处理。
        state.full_sync(vault, Some(app));
    }
}

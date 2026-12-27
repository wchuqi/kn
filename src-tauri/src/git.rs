//! 工作空间的版本管理：直接用系统里的 `git`（不引入 libgit2），把库目录当普通仓库提交。
//!
//! 约定：
//! - 没有仓库时首次提交会自动 `git init`，并把当前分支切成配置的分支；
//! - 配置了远程地址就写进 `origin`（已存在则 `set-url`），提交后可选推送；
//! - `.kn/` 是应用的索引、回收站等隐藏数据，永远不纳入提交（用 pathspec 排除，不改用户 .gitignore）；
//! - 不弹交互式登录：`GIT_TERMINAL_PROMPT=0`，凭据靠系统 Git 凭据管理器。

use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct GitStatus {
    /// 系统里能不能跑 git。
    pub available: bool,
    /// 库根是不是一个 Git 仓库（有 `.git`）。
    pub is_repo: bool,
    /// `origin` 的地址。
    pub remote: Option<String>,
    /// 当前分支（还没有提交时也能读出来）。
    pub branch: Option<String>,
    pub dirty: bool,
    /// 未提交的改动条数（不含 `.kn/` 与被忽略的文件）。
    pub changed: u32,
    pub last_hash: Option<String>,
    pub last_subject: Option<String>,
    pub last_time: Option<String>,
    /// 本地领先上游的提交数；没设上游或没有远程时为 null。
    pub unpushed: Option<u32>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct GitCommitResult {
    pub committed: bool,
    pub hash: Option<String>,
    pub message: String,
    pub branch: String,
    pub remote: String,
    pub push_attempted: bool,
    pub pushed: bool,
    pub push_error: Option<String>,
}

struct GitOutput {
    code: i32,
    stdout: String,
    stderr: String,
}

impl GitOutput {
    fn ok(&self) -> bool {
        self.code == 0
    }

    fn out_trim(&self) -> String {
        self.stdout.trim().to_string()
    }

    fn detail(&self) -> String {
        let text = if self.stderr.trim().is_empty() {
            self.stdout.trim()
        } else {
            self.stderr.trim()
        };
        let text = text.trim_start_matches("fatal: ").trim_start_matches("error: ");
        if text.chars().count() > 600 {
            text.chars().take(600).collect::<String>() + "…"
        } else {
            text.to_string()
        }
    }
}

fn run(dir: &Path, args: &[&str]) -> Result<GitOutput, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_PAGER", "cat");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // 不留闪一下的黑框（CREATE_NO_WINDOW）。
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("无法运行 git（请确认已安装 Git 并加入 PATH）：{e}"))?;
    Ok(GitOutput {
        code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

fn is_repo(dir: &Path) -> bool {
    dir.join(".git").exists()
}

fn clean_remote(raw: &str) -> Result<String, String> {
    let remote = raw.trim();
    if remote.is_empty() {
        return Ok(String::new());
    }
    if remote.starts_with('-') {
        return Err("远程仓库地址不能以 - 开头".to_string());
    }
    if remote.chars().any(|c| c.is_control()) {
        return Err("远程仓库地址里有不可见的控制字符".to_string());
    }
    Ok(remote.to_string())
}

fn clean_branch(raw: &str) -> Result<String, String> {
    let branch = raw.trim();
    if branch.is_empty() {
        return Ok(String::new());
    }
    if branch.starts_with('-') {
        return Err("分支名不能以 - 开头".to_string());
    }
    if branch.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("分支名不能包含空白或控制字符".to_string());
    }
    if branch.contains("..") || branch.contains("~") || branch.contains("^") || branch.contains(":") {
        return Err("分支名里有 Git 不允许的字符".to_string());
    }
    Ok(branch.to_string())
}

/// 当前分支：`symbolic-ref` 在还没有提交（unborn）时也能读。
fn current_branch(dir: &Path) -> Option<String> {
    if let Ok(out) = run(dir, &["symbolic-ref", "--short", "HEAD"]) {
        if out.ok() && !out.out_trim().is_empty() {
            return Some(out.out_trim());
        }
    }
    if let Ok(out) = run(dir, &["rev-parse", "--abbrev-ref", "HEAD"]) {
        if out.ok() && !out.out_trim().is_empty() && out.out_trim() != "HEAD" {
            return Some(out.out_trim());
        }
    }
    None
}

/// 查看仓库状态；任何一步失败都尽量以状态里的 error 返回，不打断界面。
pub fn probe(vault: &str) -> GitStatus {
    let mut status = GitStatus {
        available: false,
        is_repo: false,
        remote: None,
        branch: None,
        dirty: false,
        changed: 0,
        last_hash: None,
        last_subject: None,
        last_time: None,
        unpushed: None,
        error: None,
    };
    let dir = Path::new(vault);
    if !dir.is_dir() {
        status.error = Some(format!("库目录不存在：{vault}"));
        return status;
    }
    match run(dir, &["--version"]) {
        Ok(out) if out.ok() => status.available = true,
        Ok(out) => {
            status.error = Some(out.detail());
            return status;
        }
        Err(err) => {
            status.error = Some(err);
            return status;
        }
    }
    if !is_repo(dir) {
        return status;
    }
    status.is_repo = true;
    if let Ok(out) = run(dir, &["remote", "get-url", "origin"]) {
        if out.ok() && !out.out_trim().is_empty() {
            status.remote = Some(out.out_trim());
        }
    }
    status.branch = current_branch(dir);
    if let Ok(out) = run(
        dir,
        &["status", "--porcelain", "--", ".", ":(exclude).kn"],
    ) {
        if out.ok() {
            let count = out
                .stdout
                .lines()
                .filter(|line| !line.trim().is_empty())
                .count() as u32;
            status.changed = count;
            status.dirty = count > 0;
        }
    }
    if let Ok(out) = run(dir, &["log", "-1", "--format=%h%x1f%s%x1f%cI"]) {
        if out.ok() {
            let text = out.out_trim();
            let mut parts = text.split('\u{1f}');
            status.last_hash = parts.next().filter(|s| !s.is_empty()).map(str::to_string);
            status.last_subject = parts.next().filter(|s| !s.is_empty()).map(str::to_string);
            status.last_time = parts.next().filter(|s| !s.is_empty()).map(str::to_string);
        }
    }
    if let Ok(out) = run(dir, &["rev-list", "--count", "@{u}..HEAD"]) {
        if out.ok() {
            status.unpushed = out.out_trim().parse().ok();
        }
    }
    status
}

fn git_identity_args(dir: &Path) -> Vec<String> {
    let mut args = Vec::new();
    let has_name = run(dir, &["config", "--get", "user.name"])
        .ok()
        .is_some_and(|out| out.ok() && !out.out_trim().is_empty());
    if !has_name {
        args.push("-c".to_string());
        args.push("user.name=KN".to_string());
    }
    let has_email = run(dir, &["config", "--get", "user.email"])
        .ok()
        .is_some_and(|out| out.ok() && !out.out_trim().is_empty());
    if !has_email {
        args.push("-c".to_string());
        args.push("user.email=kn@localhost".to_string());
    }
    args
}

fn run_strs(dir: &Path, args: &[String]) -> Result<GitOutput, String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    run(dir, &refs)
}

/// 提交一次（必要时初始化仓库、设置远程与分支、推送）。
///
/// 没有新改动时 `committed=false`，但若配了远程且请求推送，仍会尝试把本地领先的提交推上去。
pub fn commit(
    vault: &str,
    remote_raw: &str,
    branch_raw: &str,
    message_raw: &str,
    push: bool,
) -> Result<GitCommitResult, String> {
    let dir = Path::new(vault);
    if !dir.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    let remote = clean_remote(remote_raw)?;
    let branch = clean_branch(branch_raw)?;
    let message: String = {
        let m = message_raw.trim();
        if m.is_empty() { "KN 提交".to_string() } else { m.to_string() }
    };

    let version = run(dir, &["--version"])?;
    if !version.ok() {
        return Err(version.detail());
    }

    // 1. 没有仓库就初始化。
    if !is_repo(dir) {
        let init = if branch.is_empty() {
            run(dir, &["init"])?
        } else {
            run(dir, &["init", "-b", &branch])?
        };
        if !init.ok() {
            // 很老的 git 不认 `-b`：退回 init + 建分支。
            let plain = run(dir, &["init"])?;
            if !plain.ok() {
                return Err(format!("初始化 Git 仓库失败：{}", init.detail()));
            }
            if !branch.is_empty() {
                let create = run(dir, &["checkout", "-b", &branch])?;
                if !create.ok() {
                    return Err(format!("创建分支 {branch} 失败：{}", create.detail()));
                }
            }
        }
    }

    // 2. 远程地址写进 origin。
    if !remote.is_empty() {
        let existing = run(dir, &["remote", "get-url", "origin"])?;
        if existing.ok() {
            if existing.out_trim() != remote {
                let set = run(dir, &["remote", "set-url", "origin", &remote])?;
                if !set.ok() {
                    return Err(format!("设置远程仓库失败：{}", set.detail()));
                }
            }
        } else {
            let add = run(dir, &["remote", "add", "origin", &remote])?;
            if !add.ok() {
                return Err(format!("添加远程仓库失败：{}", add.detail()));
            }
        }
    }

    // 3. 切到配置的分支。
    // 本地还没有任何提交、而远程已有同名分支时（比如把一个空的 GitHub 仓库配给已有笔记的库），
    // 先 fetch 再以远程分支为起点，避免首次推送因 unrelated histories / non-fast-forward 被拒。
    let has_head = run(dir, &["rev-parse", "--verify", "HEAD"])
        .map(|out| out.ok())
        .unwrap_or(false);
    let remote_based = if !has_head && !remote.is_empty() && !branch.is_empty() {
        match run(dir, &["fetch", "origin", &branch]) {
            Ok(fetch) if fetch.ok() => run(
                dir,
                &["rev-parse", "--verify", "--quiet", &format!("refs/remotes/origin/{branch}")],
            )
            .map(|out| out.ok())
            .unwrap_or(false),
            Ok(fetch) => {
                let detail = fetch.detail();
                let missing_ref = detail.contains("couldn't find remote ref")
                    || detail.contains("could not find remote ref")
                    || detail.contains("No such remote ref");
                if !missing_ref {
                    return Err(format!(
                        "无法读取远程仓库分支 {branch}（首次提交要以远程历史为起点，请检查地址、网络与凭据）：{detail}"
                    ));
                }
                false
            }
            Err(err) => return Err(err),
        }
    } else {
        false
    };
    if remote_based {
        let co = run(dir, &["checkout", "-B", &branch, &format!("origin/{branch}")])?;
        if !co.ok() {
            return Err(format!(
                "切换到远程分支 {branch} 失败（本地有同名文件冲突？）：{}",
                co.detail()
            ));
        }
    } else if !branch.is_empty() && current_branch(dir).as_deref() != Some(branch.as_str()) {
        let exists = run(dir, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")])?;
        if exists.ok() {
            let co = run(dir, &["checkout", &branch])?;
            if !co.ok() {
                return Err(format!("切换分支 {branch} 失败：{}", co.detail()));
            }
        } else {
            let co = run(dir, &["checkout", "-b", &branch])?;
            if !co.ok() {
                return Err(format!("创建并切换分支 {branch} 失败：{}", co.detail()));
            }
        }
    }

    // 4. 暂存全部改动，但排除应用自己的 `.kn/` 隐藏目录。
    // 若仓库自己的 `.gitignore` 已经忽略了 `.kn/`（如 blog_1 的 `.gitignore`），
    // 再带 `:(exclude).kn` 会让 git 报「The following paths are ignored by one of your
    // .gitignore files: .kn」并退出 1；此时直接 `add -A -- .`，被忽略的 `.kn/` 不会入库。
    let kn_ignored = run(dir, &["check-ignore", "--quiet", "--no-index", ".kn"])
        .map(|out| out.ok())
        .unwrap_or(false);
    let add = if kn_ignored {
        run(dir, &["add", "-A", "--", "."])?
    } else {
        run(dir, &["add", "-A", "--", ".", ":(exclude).kn"])?
    };
    if !add.ok() {
        return Err(format!("暂存改动失败：{}", add.detail()));
    }
    let staged = run(dir, &["diff", "--cached", "--quiet"])?;
    let mut committed = false;
    let mut hash = None;
    if staged.code == 0 {
        // 没有可提交的改动。
    } else if staged.code == 1 {
        let mut args = git_identity_args(dir);
        args.push("commit".to_string());
        args.push("-m".to_string());
        args.push(message.clone());
        let result = run_strs(dir, &args)?;
        if !result.ok() {
            return Err(format!("提交失败：{}", result.detail()));
        }
        committed = true;
        if let Ok(head) = run(dir, &["rev-parse", "--short", "HEAD"]) {
            if head.ok() {
                hash = Some(head.out_trim());
            }
        }
    } else {
        return Err(format!("检查暂存区失败：{}", staged.detail()));
    }

    // 5. 需要时推送。
    let mut push_attempted = false;
    let mut pushed = false;
    let mut push_error = None;
    let active_branch = current_branch(dir).unwrap_or_else(|| branch.clone());
    if push && !remote.is_empty() {
        push_attempted = true;
        let target = if branch.is_empty() { active_branch.as_str() } else { branch.as_str() };
        match run(dir, &["push", "-u", "origin", target]) {
            Ok(out) if out.ok() => pushed = true,
            Ok(out) => push_error = Some(out.detail()),
            Err(err) => push_error = Some(err),
        }
    }

    Ok(GitCommitResult {
        committed,
        hash,
        message,
        branch: active_branch,
        remote,
        push_attempted,
        pushed,
        push_error,
    })
}

/* ── Tauri 命令 ─────────────────────────────────────────── */

#[tauri::command]
pub async fn git_probe(vault: String) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || probe(&vault))
        .await
        .map_err(|e| format!("Git 状态查询失败：{e}"))
}

#[tauri::command]
pub async fn git_commit(
    vault: String,
    remote: String,
    branch: String,
    message: String,
    push: bool,
) -> Result<GitCommitResult, String> {
    tauri::async_runtime::spawn_blocking(move || commit(&vault, &remote, &branch, &message, push))
        .await
        .map_err(|e| format!("Git 提交失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "kn-git-test-{name}-{}-{stamp}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn vault_str(dir: &std::path::Path) -> String {
        dir.to_string_lossy().into_owned()
    }

    #[test]
    fn commit_initializes_repo_excludes_kn_and_tracks_changes() {
        let dir = temp_dir("basic");
        let vault = vault_str(&dir);
        fs::write(dir.join("note.md"), "# 一\n").unwrap();
        fs::create_dir_all(dir.join(".kn")).unwrap();
        fs::write(dir.join(".kn").join("index.bin"), "secret").unwrap();

        let before = probe(&vault);
        assert!(before.available);
        assert!(!before.is_repo);
        assert!(!before.dirty);

        let first = commit(&vault, "", "main", "KN 手动提交", false).unwrap();
        assert!(first.committed);
        assert_eq!(first.branch, "main");
        assert!(first.hash.is_some());
        assert!(!first.push_attempted);
        assert!(!first.pushed);

        // `.kn/` 不能进版本库。
        let files = run(&dir, &["ls-files"]).unwrap();
        assert!(files.out_trim().contains("note.md"));
        assert!(!files.stdout.contains(".kn"));

        // 没改动时不产生空提交。
        let again = commit(&vault, "", "main", "KN 自动提交", false).unwrap();
        assert!(!again.committed);
        assert!(again.hash.is_none());

        // 改动后状态变脏，再提交成功。
        fs::write(dir.join("note.md"), "# 一\n\n改了。\n").unwrap();
        let mid = probe(&vault);
        assert!(mid.is_repo);
        assert!(mid.dirty);
        assert_eq!(mid.changed, 1);
        assert_eq!(mid.last_subject.as_deref(), Some("KN 手动提交"));
        let second = commit(&vault, "", "main", "KN 自动提交", false).unwrap();
        assert!(second.committed);
        let after = probe(&vault);
        assert!(!after.dirty);
        assert_eq!(after.last_subject.as_deref(), Some("KN 自动提交"));

        // 切到另一个配置的分支并提交新改动。
        fs::write(dir.join("note.md"), "# 一\n\n分支上的改动。\n").unwrap();
        let branch = commit(&vault, "", "dev", "换分支", false).unwrap();
        assert!(branch.committed);
        assert_eq!(branch.branch, "dev");
        assert_eq!(probe(&vault).branch.as_deref(), Some("dev"));
        // 不改文件只切换分支：分支要切过去，但不产生空提交。
        let switched = commit(&vault, "", "main", "切回主干", false).unwrap();
        assert!(!switched.committed);
        assert_eq!(switched.branch, "main");
        assert_eq!(probe(&vault).branch.as_deref(), Some("main"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn commit_sets_remote_and_pushes_to_bare_repo() {
        let vault_dir = temp_dir("vault");
        let bare_dir = temp_dir("bare");
        let vault = vault_str(&vault_dir);
        let bare = vault_str(&bare_dir);

        let init_bare = run(&bare_dir, &["init", "--bare"]).unwrap();
        assert!(init_bare.ok(), "{}", init_bare.stderr);
        fs::write(vault_dir.join("a.md"), "# A\n").unwrap();

        let result = commit(&vault, &bare, "main", "首次推送", true).unwrap();
        assert!(result.committed);
        assert!(result.push_attempted);
        assert!(result.pushed, "{:?}", result.push_error);
        assert!(result.push_error.is_none());

        let status = probe(&vault);
        assert_eq!(status.remote.as_deref(), Some(bare.as_str()));
        assert_eq!(status.unpushed, Some(0));

        // 裸仓库真的收到了提交。
        let log = run(&bare_dir, &["log", "--all", "--format=%s"]).unwrap();
        assert!(log.ok());
        assert!(log.out_trim().contains("首次推送"));

        // 改远程地址会更新 origin。
        let bare2_dir = temp_dir("bare2");
        let bare2 = vault_str(&bare2_dir);
        assert!(run(&bare2_dir, &["init", "--bare"]).unwrap().ok());
        fs::write(vault_dir.join("a.md"), "# A2\n").unwrap();
        let moved = commit(&vault, &bare2, "main", "换远程", true).unwrap();
        assert!(moved.pushed, "{:?}", moved.push_error);
        assert_eq!(probe(&vault).remote.as_deref(), Some(bare2.as_str()));

        let _ = fs::remove_dir_all(&vault_dir);
        let _ = fs::remove_dir_all(&bare_dir);
        let _ = fs::remove_dir_all(&bare2_dir);
    }

    #[test]
    fn rejects_unsafe_remote_and_branch() {
        let dir = temp_dir("validate");
        let vault = vault_str(&dir);
        assert!(commit(&vault, "--upload-pack=evil", "main", "x", false).is_err());
        assert!(commit(&vault, "https://example.com/a.git", "-b", "x", false).is_err());
        assert!(commit(&vault, "https://example.com/a.git", "a b", "x", false).is_err());
        assert!(commit(&vault, "", "a..b", "x", false).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn first_commit_builds_on_existing_remote_branch() {
        // 模拟空的 GitHub 仓库：远程 main 已有一个初始提交（README/.gitignore）。
        let seed_dir = temp_dir("seed");
        let bare_dir = temp_dir("bare-existing");
        let vault_dir = temp_dir("vault-existing");
        let bare = vault_str(&bare_dir);
        assert!(run(&bare_dir, &["init", "--bare"]).unwrap().ok());
        fs::write(seed_dir.join("README.md"), "remote readme\n").unwrap();
        fs::write(seed_dir.join(".gitignore"), "node_modules\n").unwrap();
        let seed = vault_str(&seed_dir);
        assert!(commit(&seed, &bare, "main", "初始化仓库", true).unwrap().pushed);
        fs::write(vault_dir.join("笔记.md"), "# 本地笔记\n").unwrap();
        fs::create_dir_all(vault_dir.join(".kn")).unwrap();
        fs::write(vault_dir.join(".kn").join("vault.json"), "{}").unwrap();

        let vault = vault_str(&vault_dir);
        let result = commit(&vault, &bare, "main", "KN 手动提交", true).unwrap();
        assert!(result.committed);
        assert!(result.pushed, "{:?}", result.push_error);
        // 远程文件被带入本地，本地笔记也提交了，历史接在远程后面。
        assert!(vault_dir.join("README.md").exists());
        assert!(vault_dir.join("笔记.md").exists());
        assert_eq!(run(&vault_dir, &["rev-list", "--count", "HEAD"]).unwrap().out_trim(), "2");
        let files = run(&vault_dir, &["ls-files"]).unwrap().out_trim();
        assert!(files.contains("README.md") && files.contains("笔记.md") && !files.contains(".kn"));
        let log = run(&bare_dir, &["log", "--all", "--format=%s"]).unwrap();
        assert!(log.out_trim().contains("KN 手动提交"));

        let _ = fs::remove_dir_all(&seed_dir);
        let _ = fs::remove_dir_all(&bare_dir);
        let _ = fs::remove_dir_all(&vault_dir);
    }

    #[test]
    fn progress_never_commits_kn_directory() {
        let dir = temp_dir("kn-only");
        let vault = vault_str(&dir);
        fs::create_dir_all(dir.join(".kn").join("trash")).unwrap();
        fs::write(dir.join(".kn").join("data.json"), "{}").unwrap();
        let result = commit(&vault, "", "main", "空库", false).unwrap();
        // 没有任何用户文件：`.kn/` 被排除，不产生提交。
        assert!(!result.committed);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn commit_succeeds_when_gitignore_already_ignores_kn() {
        // 仓库自己的 `.gitignore` 里有 `.kn/`（blog_1）时，带 `:(exclude).kn` 的
        // pathspec 会被 git 以「paths are ignored」拒绝；提交仍要成功且不带 `.kn/`。
        let dir = temp_dir("ignored-kn");
        let vault = vault_str(&dir);
        fs::write(dir.join(".gitignore"), ".kn/\n").unwrap();
        fs::create_dir_all(dir.join(".kn")).unwrap();
        fs::write(dir.join(".kn").join("index.bin"), "secret").unwrap();
        fs::write(dir.join("note.md"), "# 笔记\n").unwrap();

        let first = commit(&vault, "", "main", "手动提交", false).unwrap();
        assert!(first.committed);
        let files = run(&dir, &["ls-files"]).unwrap().out_trim();
        assert!(files.contains("note.md") && files.contains(".gitignore"), "{files}");
        assert!(!files.contains(".kn"), "{files}");

        fs::write(dir.join("note.md"), "# 笔记\n\n第二版。\n").unwrap();
        let second = commit(&vault, "", "main", "第二版", false).unwrap();
        assert!(second.committed);
        let _ = fs::remove_dir_all(&dir);
    }
}

//! KN 命令行入口（PLAN §148）：`kn-cli` 独立可执行文件，不启动窗口。
//! 子命令与选项见 `kn_lib::cli::help_text()`；`mcp` 子命令走 stdio JSON-RPC。
fn main() {
    std::process::exit(kn_lib::cli::run_cli());
}

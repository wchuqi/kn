import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import {
  closeVault,
  createDailyNote,
  createNoteFromTemplate,
  exportCurrentNote,
  keyHint,
  openAgentPanel,
  openAgentSettings,
  openAiPanel,
  openAiSettings,
  openAppearance,
  openGraph,
  openGitDialog,
  openWebDavDialog,
  openMcpDialog,
  openSocialDialog,
  openReaderDialog,
  openBooksDialog,
  openBriefingDialog,
  openHnDialog,
  openVocabWindow,
  commitWorkspace,
  revealInExplorer,
  pickAndCreateVault,
  pickAndOpenVault,
  tryOpenVault,
  setEditorWidth,
  setPageZoom,
  setVaultMenuOpen,
  zoomBy,
  PAGE_ZOOM_MAX,
  PAGE_ZOOM_MIN,
  toggleFocusMode,
  toggleOutline,
  toggleRight,
  toggleSidebar,
  toggleTypewriter,
} from "../app/controller";
import { goBack, goForward, openHome } from "../app/controller";
import { basename, spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";
import { EDITOR_WIDTHS } from "../lib/theme";
import { formatKey } from "../lib/keymap";
import { Icon } from "./icons";
import { SpaceGlyph } from "./Sidebar";

/** ArcMD keymap.go:191-197 withKey：tooltip 末尾拼上当前键位（跟着改键走）。 */
function zoomTip(tip: string, key: string | null | undefined): string {
  return key ? `${tip} (${formatKey(key)})` : tip;
}

export function TitleBar() {
  const vault = useStore((s) => s.vault);
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const outlineOpen = useStore((s) => s.outlineOpen);
  const maximized = useStore((s) => s.maximized);
  const focusMode = useStore((s) => s.focusMode);
  const typewriter = useStore((s) => s.typewriter);
  const editorWidth = useStore((s) => s.editorWidth);
  const pageZoom = useStore((s) => s.pageZoom);
  const keymap = useStore((s) => s.keymap);
  const recent = useStore((s) => s.recent);
  const homeOpen = useStore((s) => s.homeOpen);
  const spaceNames = useStore((s) => s.spaceNames);
  const spaceIcons = useStore((s) => s.spaceIcons);
  const canBack = useStore((s) => s.canBack);
  const canForward = useStore((s) => s.canForward);
  const activeTab = tabs.find((tab) => tab.path === active) ?? null;
  const menuOpen = useStore((s) => s.vaultMenuOpen);
  const setMenuOpen = (open: boolean) => setVaultMenuOpen(open);
  const [moreOpen, setMoreOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const win = getCurrentWindow();

  // 两个下拉菜单共用一套「点外面或按 Esc 就关」的逻辑。
  useEffect(() => {
    if (!menuOpen && !moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target)) setMenuOpen(false);
      if (!moreRef.current?.contains(target)) setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      setMoreOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen, moreOpen]);

  const closeMenu = () => setMenuOpen(false);

  return (
    <header className="kn-titlebar" data-tauri-drag-region>
      <div className="kn-titlebar-left">
        <button
          type="button"
          className={`kn-icon-btn${sidebarOpen ? " is-on" : ""}`}
          onClick={toggleSidebar}
          title="显示或隐藏侧栏（Ctrl+B，在正文里按会给文字加粗）"
          aria-label="显示或隐藏侧栏"
          aria-pressed={sidebarOpen}
        >
          <Icon name="sidebar" />
        </button>
        <button
          type="button"
          className="kn-icon-btn"
          onClick={goBack}
          disabled={!canBack}
          title="后退"
          aria-label="后退"
        >
          <Icon name="arrow-left" />
        </button>
        <button
          type="button"
          className="kn-icon-btn"
          onClick={goForward}
          disabled={!canForward}
          title="前进"
          aria-label="前进"
        >
          <Icon name="arrow-right" />
        </button>
        <button
          type="button"
          className={`kn-icon-btn${homeOpen ? " is-on" : ""}`}
          onClick={openHome}
          title="首页"
          aria-label="首页"
          aria-pressed={homeOpen}
        >
          <Icon name="home" />
        </button>
        <div className="kn-menu-anchor" ref={menuRef}>
          <button
            type="button"
            className="kn-vault-btn"
            onClick={() => setVaultMenuOpen(!menuOpen)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={vault ?? "KN"}
          >
            {vault ? (
              <SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={15} />
            ) : (
              <Icon name="library" size={15} />
            )}
            <span className="kn-vault-name">{vault ? spaceDisplayName(vault, spaceNames) : "KN"}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {menuOpen && (
            <div className="kn-menu kn-vault-menu" role="menu">
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  void pickAndOpenVault();
                }}
              >
                <Icon name="library" size={15} />
                打开库…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  void pickAndCreateVault();
                }}
              >
                <Icon name="folder-plus" size={15} />
                新建库…
              </button>
              {recent.length > 0 && (
                <>
                  <div className="kn-menu-sep" role="separator" />
                  <p className="kn-menu-label">最近打开</p>
                  {recent.map((path) => {
                    const current = vault !== null && path.toLowerCase() === vault.toLowerCase();
                    return (
                      <button
                        key={path}
                        type="button"
                        className={`kn-menu-item kn-vault-entry${current ? " is-current" : ""}`}
                        role="menuitemradio"
                        aria-checked={current}
                        title={path}
                        onClick={() => {
                          closeMenu();
                          if (!current) void tryOpenVault(path);
                        }}
                      >
                        <span className="kn-menu-check" aria-hidden>
                          {current ? "✓" : ""}
                        </span>
                        <span className="kn-vault-entry-name">{basename(path)}</span>
                        <span className="kn-vault-entry-path">{path}</span>
                      </button>
                    );
                  })}
                </>
              )}
              <div className="kn-menu-sep" role="separator" />
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                disabled={!vault}
                onClick={() => {
                  closeMenu();
                  closeVault();
                }}
              >
                <Icon name="x" size={15} />
                关闭库
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="kn-crumbs">
        <span className="kn-crumb-sep" aria-hidden>
          /
        </span>
        <span className="kn-crumb-page">{homeOpen ? "首页" : (activeTab?.title ?? "—")}</span>
      </div>

      <div className="kn-titlebar-actions">
        <button
          type="button"
          className={`kn-icon-btn${outlineOpen ? " is-on" : ""}`}
          onClick={toggleOutline}
          title="显示或隐藏文章目录"
          aria-label="显示或隐藏文章目录"
          aria-pressed={outlineOpen}
        >
          <Icon name="list" />
        </button>
        <button
          type="button"
          className={`kn-icon-btn${rightOpen ? " is-on" : ""}`}
          onClick={toggleRight}
          title="显示或隐藏记忆、反向链接与标签（Ctrl+\）"
          aria-label="显示或隐藏右侧面板"
          aria-pressed={rightOpen}
        >
          <Icon name="panel-right" />
        </button>
        <div className="kn-menu-anchor" ref={moreRef}>
          <button
            type="button"
            className={`kn-icon-btn${moreOpen ? " is-on" : ""}`}
            onClick={() => setMoreOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            title="更多"
            aria-label="更多"
          >
            <Icon name="more" />
          </button>
          {moreOpen && (
            <div className="kn-menu is-right" role="menu">
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  openAppearance();
                }}
              >
                <Icon name="palette" size={15} />
                外观…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  openAiPanel();
                }}
              >
                <Icon name="sparkles" size={15} />
                AI 写作
                <span className="kn-menu-key">Ctrl+J</span>
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  openAiSettings();
                }}
              >
                <Icon name="wand" size={15} />
                AI 设置…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                disabled={!vault}
                onClick={() => {
                  setMoreOpen(false);
                  openReaderDialog();
                }}
              >
                <Icon name="inbox" size={15} />
                阅读收件箱（订阅 / 剪藏）…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                disabled={!vault}
                onClick={() => {
                  setMoreOpen(false);
                  openBooksDialog();
                }}
              >
                <Icon name="book" size={15} />
                书架（电子书 / PDF）…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                disabled={!vault}
                onClick={() => {
                  setMoreOpen(false);
                  openBriefingDialog();
                }}
              >
                <Icon name="sun" size={15} />
                今日阅读（简报 / 探索目录）…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                disabled={!vault}
                onClick={() => {
                  setMoreOpen(false);
                  openHnDialog();
                }}
              >
                <Icon name="flame" size={15} />
                Hacker News 精读…
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  openAgentPanel();
                }}
              >
                <Icon name="terminal" size={15} />
                Agent 对话
                {keyHint("agent") && <span className="kn-menu-key">{keyHint("agent")}</span>}
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  void openVocabWindow();
                }}
              >
                <Icon name="book" size={15} />
                摸鱼背单词（本地离线）
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  openAgentSettings();
                }}
              >
                <Icon name="terminal" size={15} />
                Agent 设置…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!vault} onClick={() => { setMoreOpen(false); void openGraph(); }}>
                <Icon name="graph" size={15} /> 关系图谱…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!vault} onClick={() => { setMoreOpen(false); openGitDialog(); }}>
                <Icon name="git" size={15} /> 版本管理…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!vault} onClick={() => { setMoreOpen(false); openWebDavDialog(); }}>
                <Icon name="cloud" size={15} /> WebDAV 同步…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" onClick={() => { setMoreOpen(false); openMcpDialog(); }}>
                <Icon name="terminal" size={15} /> MCP Server…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!vault} onClick={() => { setMoreOpen(false); openSocialDialog(); }}>
                <Icon name="earth" size={15} /> 社交连接器…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!vault} onClick={() => { setMoreOpen(false); void commitWorkspace(false); }}>
                <Icon name="git" size={15} /> 立即提交
              </button>
              <div className="kn-menu-sep" role="separator" />
              <button type="button" className="kn-menu-item" role="menuitem" onClick={() => { setMoreOpen(false); void createDailyNote(); }}>
                <Icon name="calendar" size={15} /> 今日笔记
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" onClick={() => { setMoreOpen(false); void createNoteFromTemplate(); }}>
                <Icon name="file-plus" size={15} /> 从模板新建…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!active} onClick={() => { setMoreOpen(false); void exportCurrentNote("html"); }}>
                <Icon name="file" size={15} /> 导出 HTML…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!active} onClick={() => { setMoreOpen(false); void exportCurrentNote("pdf"); }}>
                <Icon name="file" size={15} /> 打印 / 导出 PDF…
              </button>
              <button type="button" className="kn-menu-item" role="menuitem" disabled={!active} onClick={() => { setMoreOpen(false); if (active) revealInExplorer(active); }}>
                <Icon name="folder-open" size={15} /> 在资源管理器中显示文档
              </button>
              <div className="kn-menu-sep" role="separator" />
              <button
                type="button"
                className="kn-menu-item"
                role="menuitemcheckbox"
                aria-checked={focusMode}
                onClick={() => toggleFocusMode()}
              >
                <span className="kn-menu-check" aria-hidden>
                  {focusMode ? "✓" : ""}
                </span>
                专注模式
                <span className="kn-menu-key">F8</span>
              </button>
              <button
                type="button"
                className="kn-menu-item"
                role="menuitemcheckbox"
                aria-checked={typewriter}
                onClick={() => toggleTypewriter()}
              >
                <span className="kn-menu-check" aria-hidden>
                  {typewriter ? "✓" : ""}
                </span>
                打字机模式
                <span className="kn-menu-key">F9</span>
              </button>
              <div className="kn-menu-sep" role="separator" />
              {EDITOR_WIDTHS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-menu-item"
                  role="menuitemradio"
                  aria-checked={editorWidth === item.id}
                  onClick={() => setEditorWidth(item.id)}
                >
                  <span className="kn-menu-check" aria-hidden>
                    {editorWidth === item.id ? "✓" : ""}
                  </span>
                  {item.label}
                </button>
              ))}
              <div className="kn-menu-sep" role="separator" />
              <div className="kn-menu-zoom" role="group" aria-label="页面缩放">
                <Icon name="zoom-in" size={14} />
                <span className="kn-menu-zoom-label">页面缩放</span>
                <div className="kn-zoom-capsule">
                  <button
                    type="button"
                    className="kn-zoom-btn"
                    aria-label="缩小页面"
                    title={zoomTip("缩小页面", keymap["zoom-out"])}
                    disabled={pageZoom <= PAGE_ZOOM_MIN}
                    onClick={() => zoomBy(-1)}
                  >
                    <Icon name="minus" size={12.5} />
                  </button>
                  <button
                    type="button"
                    className={`kn-zoom-reset${pageZoom !== 1 ? " is-modified" : ""}`}
                    aria-label="重置为 100%"
                    title={zoomTip("重置为 100%", keymap["zoom-reset"])}
                    disabled={pageZoom === 1}
                    onClick={() => setPageZoom(1)}
                  >
                    {Math.round(pageZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="kn-zoom-btn"
                    aria-label="放大页面"
                    title={zoomTip("放大页面", keymap["zoom-in"])}
                    disabled={pageZoom >= PAGE_ZOOM_MAX}
                    onClick={() => zoomBy(1)}
                  >
                    <Icon name="plus" size={12.5} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="kn-window-controls">
        <button
          type="button"
          className="kn-win-btn"
          aria-label="最小化"
          onClick={() => void win.minimize()}
        >
          <Icon name="minus" size={14} />
        </button>
        <button
          type="button"
          className="kn-win-btn"
          aria-label={maximized ? "向下还原" : "最大化"}
          onClick={() => void win.toggleMaximize()}
        >
          <Icon name={maximized ? "restore" : "maximize"} size={14} />
        </button>
        <button
          type="button"
          className="kn-win-btn is-close"
          aria-label="关闭"
          onClick={() => void win.close()}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </header>
  );
}

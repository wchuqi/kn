import { lazy, Suspense, useEffect, type CSSProperties } from "react";
import {
  boot,
  openAiPanel,
  peekRight,
  syncDoc,
} from "./app/controller";
import { AiPanel } from "./components/AiPanel";
import { ArticleOutline } from "./components/ArticleOutline";
import { AiSettingsDialog } from "./components/AiSettingsDialog";
import { AgentPanel } from "./components/AgentPanel";
import { AgentSettingsDialog } from "./components/AgentSettingsDialog";
import { AppearanceDialog } from "./components/AppearanceDialog";
import { KeymapDialog } from "./components/KeymapDialog";
import { Dialog } from "./components/Dialog";
import { TrashDialog } from "./components/TrashDialog";
import { AttachmentCleanupDialog } from "./components/AttachmentCleanupDialog";
import { AssetsNameDialog } from "./components/AssetsNameDialog";
import { TagRenameDialog } from "./components/TagRenameDialog";
import { ReplaceAllDialog } from "./components/ReplaceAllDialog";
import { GitDialog } from "./components/GitDialog";
import { WebDavDialog } from "./components/WebDavDialog";
import { McpDialog } from "./components/McpDialog";
import { SocialDialog } from "./components/SocialDialog";
import { ReaderDialog } from "./components/ReaderDialog";
import { BooksDialog } from "./components/BooksDialog";
import { BriefingDialog } from "./components/BriefingDialog";
import { HnDialog } from "./components/HnDialog";
import { PageZoomPill } from "./components/PageZoomPill";
import { ExternalConflictDialog } from "./components/ExternalConflictDialog";
const GraphView = lazy(() => import("./components/GraphView").then((module) => ({ default: module.GraphView })));
import { MemoryOverviewView, MemoryReviewView } from "./components/memory/MemoryViews";
import { Palette } from "./components/Palette";
import { ResizeHandles } from "./components/ResizeHandles";
import { RightPanel } from "./components/RightPanel";
import { SelectionAiButton } from "./components/SelectionAiButton";
import { Sidebar, SpaceDock } from "./components/Sidebar";
import { SidebarSplitter } from "./components/SidebarSplitter";
import { Suggest } from "./components/Suggest";
import { TitleBar } from "./components/TitleBar";
import { Toast } from "./components/Toast";
import { Home } from "./components/Home";
import { QuickCapture } from "./components/QuickCapture";
import { Welcome } from "./components/Welcome";
import { Icon } from "./components/icons";
import { getState, useStore } from "./lib/store";
import "./App.css";
import "./styles/appearance.css";
import "./styles/keymap.css";
import "./styles/writing.css";
import "./styles/ai.css";
import "./styles/space.css";
import "./styles/git.css";
import "./styles/webdav.css";
import "./styles/mcp.css";
import "./styles/social.css";
import "./styles/reader.css";
import "./styles/books.css";
import "./styles/briefing.css";
import "./styles/hn.css";
import "./styles/companion.css";

/** 鼠标离窗口右边缘这么近就临时浮出右侧面板（像素）。 */
const EDGE_REVEAL = 6;

export default function App() {
  const phase = useStore((s) => s.phase);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const glass = useStore((s) => s.glass);
  const spaceOn = useStore((s) => s.space.colors.length > 0);
  const rightOpen = useStore((s) => s.rightOpen);
  const rightPeek = useStore((s) => s.rightPeek);
  const outlineOpen = useStore((s) => s.outlineOpen);
  const maximized = useStore((s) => s.maximized);
  const active = useStore((s) => s.active);
  const docPath = useStore((s) => s.docPath);
  const memoryMode = useStore((s) => s.memoryMode);
  const focusMode = useStore((s) => s.focusMode);
  const typewriter = useStore((s) => s.typewriter);
  const editorWidth = useStore((s) => s.editorWidth);
  const pageZoom = useStore((s) => s.pageZoom);
  const aiPanelOpen = useStore((s) => s.aiPanelOpen);
  const graphOpen = useStore((s) => s.graphOpen);
  const homeOpen = useStore((s) => s.homeOpen);

  const workspace = phase === "ready";
  const inMemory = workspace && memoryMode !== "none";
  const sidebarShown = workspace && memoryMode !== "review" && sidebarOpen;
  // AI 面板占着右侧一列时，把笔记的右栏让出来，别两块叠在一起。
  const agentPanelOpen = useStore((s) => s.agentPanelOpen);
  const rightShown = workspace && !inMemory && !aiPanelOpen && !agentPanelOpen && (rightOpen || rightPeek);
  // 侧栏常显时，标题栏的导航让到主区左缘起（ArcMD 的工具条在主区列里，view.go:952-1060）。
  const sidebarDocked = sidebarShown && sidebarOpen;
  // 主区左缘 − 应用左缘 = 侧栏宽 + 主题/玻璃在 body 上让出的间距：
  // 空间主题的 body 左内边距 10 + 两处 gap 10（中间 splitter 净宽 0）= 30；
  // 没开空间主题只开玻璃时，玻璃的 body 两处 gap 10 = 20；两者都关为 0。
  // 再减 4：标题栏自身 6 与左组 6 的内边距算完，第一个按钮要在主区左缘 + 8（ArcMD view.go 主区列 PaddingStart 8）。
  const titlebarInset = sidebarDocked ? sidebarWidth + (spaceOn ? 30 : glass ? 20 : 0) - 4 : 0;
  const rightPeeking = rightShown && !rightOpen;
  // 大纲是主区里的一列（不在右侧辅助栏）：只在真正写作、有工作区且不在首页时出现。
  const outlineShown = workspace && !homeOpen && !inMemory && outlineOpen;

  // 写作视图的 class 也放在这里：编辑器被记忆界面藏起来时，重新显示后样式依然对。
  const writingClass =
    `${focusMode ? " is-focus" : ""}${typewriter ? " is-typewriter" : ""}` +
    `${editorWidth === "wide" ? " is-wide" : ""}${editorWidth === "full" ? " is-full" : ""}`;

  // 编辑器挂载点 #kn-editor 必须一直存在：boot() 一启动就要找它。
  useEffect(() => {
    boot();
  }, []);

  // 文件树默认收起，只由标题栏按钮 / Ctrl+B 展开，不再响应左边缘悬停。
  // 右侧面板仍保留右边缘临时浮出：进了面板就停住，离开再收回，不落盘也不推正文。
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const state = getState();
      if (state.phase !== "ready" || !state.vault) return;
      if (
        !state.aiPanelOpen &&
        !state.agentPanelOpen &&
        !state.rightOpen &&
        !state.rightPeek &&
        state.memoryMode === "none" &&
        window.innerWidth - event.clientX <= EDGE_REVEAL
      ) {
        peekRight(true);
      }
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, []);

  // 主题（浅色 / 深色 / 强调色）由控制器管，这里只负责挂载。

  // 活动笔记变了，或者标签页切到了还没载入的文档：让控制器换文档。
  useEffect(() => {
    if (phase === "ready") void syncDoc();
  }, [phase, active, docPath]);

  return (
    <div
      className={`kn-app${maximized ? " is-maximized" : ""}${pageZoom !== 1 ? " is-page-zoomed" : ""}${
        workspace && memoryMode !== "review" && !sidebarOpen ? " is-dock-floating" : ""
      }`}
      style={{ "--kn-titlebar-inset": `${titlebarInset}px`, "--kn-page-zoom": pageZoom } as CSSProperties}
    >
      <TitleBar />
      <div className="kn-body">
        {sidebarShown && (
          <div className="kn-sidebar-slot">
            <Sidebar />
          </div>
        )}
        {workspace && sidebarOpen && <SidebarSplitter />}
        <main className={`kn-main${homeOpen ? " is-home" : ""}${workspace ? "" : " is-hidden"}`}>
        {homeOpen && <Home />}
          <div className={`kn-workbench${inMemory ? " is-hidden" : ""}`}>
            {outlineShown && <ArticleOutline />}
            <div className="kn-editor-area">
              <div
                id="kn-editor"
                className={`kn-editor${writingClass}`}
              />
            </div>
          </div>
          {workspace && active && !inMemory && !homeOpen && <PageZoomPill />}
          {workspace && !active && !inMemory && (
            <p className="kn-editor-hint">从左侧选一篇笔记，或者直接在这里开始写。</p>
          )}
          {workspace && !inMemory && !homeOpen && <QuickCapture />}
          {workspace && !inMemory && !aiPanelOpen && (
            <button
              type="button"
              className="kn-ai-fab"
              title="AI 写作（Ctrl+J）"
              aria-label="AI 写作"
              onClick={() => openAiPanel()}
            >
              <Icon name="sparkles" size={15} />
              AI
            </button>
          )}
          {inMemory && memoryMode === "overview" && (
            <div className="kn-memory-stage">
              <MemoryOverviewView />
            </div>
          )}
          {inMemory && memoryMode === "review" && (
            <div className="kn-memory-stage">
              <MemoryReviewView />
            </div>
          )}
        </main>
        {rightShown && (
          <div
            className={`kn-right-slot${rightPeeking ? " is-peek" : ""}`}
            onPointerLeave={rightPeeking ? () => peekRight(false) : undefined}
          >
            <RightPanel />
          </div>
        )}
        {workspace && memoryMode !== "review" && (
          <div
            className="kn-space-dock"
            style={{
              left: spaceOn ? 10 : 0,
              bottom: spaceOn ? 10 : 0,
              width: sidebarWidth,
            }}
          >
            <SpaceDock />
          </div>
        )}
        {workspace && !inMemory && <AiPanel />}
        {workspace && !inMemory && <AgentPanel />}
        {!workspace && <Welcome />}
      </div>
      <SelectionAiButton />
      <Palette />
      <Suggest />
      <Toast />
      <TrashDialog />
      <AttachmentCleanupDialog />
      <AssetsNameDialog />
      <TagRenameDialog />
      <ReplaceAllDialog />
      <GitDialog />
      <WebDavDialog />
      <McpDialog />
      <SocialDialog />
      <ReaderDialog />
      <BooksDialog />
      <BriefingDialog />
      <HnDialog />
      <Dialog />
      <ExternalConflictDialog />
      <AppearanceDialog />
      <KeymapDialog />
      <AiSettingsDialog />
      <AgentSettingsDialog />
      {graphOpen && <Suspense fallback={<div className="kn-graph-backdrop" role="status">正在打开关系图谱…</div>}><GraphView /></Suspense>}
      <ResizeHandles />
    </div>
  );
}

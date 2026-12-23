import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  beginCreate,
  beginRename,
  briefOf,
  cancelEdit,
  closeVault,
  createParent,
  createDailyNote,
  createFolder,
  copyEntryPath,
  createNote,
  deleteNode,
  moveNode,
  openAppearance,
  openFileAndFocus,
  openAttachmentCleanup,
  openAssetsNameDialog,
  openTrash,
  pickAndCreateVault,
  pickAndOpenVault,
  refreshTree,
  relocateSpaceFolder,
  renameNode,
  revealInExplorer,
  setAttachmentDir,
  setSpaceIcon,
  setSpaceName,
  setVaultMenuOpen,
  setTreeFocus,
  setTreeSort,
  toggleDir,
  toggleFavorite,
} from "../app/controller";
import {
  ATTACHMENT_DIR_MODES,
  assetsNameFor,
  attachmentDirLabel,
  attachmentModeFor,
} from "../lib/attachmentDir";
import { strengthLabel } from "../lib/memory";
import { dirname, isWithin, spaceDisplayName } from "../lib/paths";
import {
  SPACE_EMOJI_CATEGORIES,
  SPACE_SYMBOLS,
  SPACE_SYMBOL_PREFIX,
  searchSpaceEmoji,
  spaceIconEmoji,
  spaceIconSymbol,
  spaceMonogram,
} from "../lib/spaceIcons";
import { getState, useStore, type TreeNode } from "../lib/store";
import { TREE_SORT_LABELS, TREE_SORT_MODES, sortTreeNodes, treeSortOf } from "../lib/treeSort";
import { FolderGlyph } from "./FolderGlyph";
import { Icon, type IconName } from "./icons";

interface MenuState {
  x: number;
  y: number;
  target: TreeNode | null;
  /** 空间头（而不是树节点）的菜单。 */
  space?: boolean;
  /** 收藏瓷砖（而不是树节点/空间头）的菜单（ArcMD favorites.go:293-312）。 */
  favorite?: { path: string; title: string };
}

const ROW_PAD = 10;
const ROW_INDENT = 14;
/** 按住移动超过这么远才算拖拽，避免点一下就被当成拖动。 */
const DRAG_THRESHOLD = 4;
/** 拖到折叠的文件夹上停这么久就自动展开，方便往里拖。 */
const EXPAND_DELAY_MS = 550;

/** 拖拽状态：path 是正在拖的项，target 是松手后要移入的目录（null = 这里不能放）。 */
interface DropInfo {
  path: string | null;
  target: string | null;
}

const DropContext = createContext<DropInfo>({ path: null, target: null });

/** Windows 路径比较（不区分大小写）。 */
function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}


/** 顶部新建按钮的悬停提示：说清楚会建在哪个目录里。 */
function newHereHint(
  kind: string,
  parent: string | null,
  focus: string | null,
  vault: string | null,
): string {
  if (!parent || !vault) return `新建${kind}`;
  const atRoot = samePath(parent, vault);
  const folderName = parent.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? parent;
  // 选中的是笔记载，parent 是它所在的文件夹，提示里不用再强调「选中」。
  const picked = focus ? focus.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? focus : "";
  if (atRoot) {
    // 库里其实没有「根」这一层目录，只是说清楚会落在最外层。
    return focus
      ? `新建${kind}（库根，和「${picked}」同一层）`
      : `新建${kind}（库根）`;
  }
  return focus && !samePath(parent, focus)
    ? `新建${kind}（在「${folderName}」里）`
    : `新建${kind}（在选中的「${folderName}」里）`;
}

export function Sidebar() {
  const vault = useStore((s) => s.vault);
  const treeSource = useStore((s) => s.tree);
  const treeSorts = useStore((s) => s.treeSorts);
  // 树按每个目录的排序方式（ArcMD arrangeNodes）现算：只改渲染，store 里的树还是 Rust list_dir 的原序。
  const tree = useMemo(
    () => sortTreeNodes(treeSource, vault ?? "", (dir) => treeSortOf(treeSorts, vault, dir)),
    [treeSource, vault, treeSorts],
  );
  const width = useStore((s) => s.sidebarWidth);
  const creating = useStore((s) => s.creating);
  // 订阅版本号而不是路径：点文件夹再点它里面的笔记，最终路径可能和渲染时的
  // 那份 state 一模一样，只比路径会把这次通知吞掉，新建按钮就退回库根。
  useStore((s) => s.treeFocusSeq);
  const treeFocus = useStore((s) => s.treeFocus);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /** 空间头行内改名（ArcMD spaceEditMenu 的「重命名空间…」）：显示名，不动文件夹。 */
  const [spaceRenaming, setSpaceRenaming] = useState(false);
  const spaceRenameCancel = useRef(false);
  /** 收藏瓷砖的改名输入（ArcMD favorites.go:327-345 renameUnder）：存的是瓷砖的笔记路径。 */
  const [favoriteRenaming, setFavoriteRenaming] = useState<string | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      // 点空间头的「空间菜单」按钮是开关，不能先被这里关掉。
      if (target?.closest?.(".kn-space-head-more")) return;
      if (!menuRef.current?.contains(target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  // 贴着点击位置弹出，但不超出窗口。
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - rect.width - 4);
    const y = Math.min(menu.y, window.innerHeight - rect.height - 4);
    el.style.left = `${Math.max(4, x)}px`;
    el.style.top = `${Math.max(4, y)}px`;
  }, [menu]);

  const [drag, setDrag] = useState<{
    path: string;
    name: string;
    isDir: boolean;
    target: string | null;
  } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const pressRef = useRef<{ node: TreeNode; x: number; y: number } | null>(null);
  const pointRef = useRef({ x: 0, y: 0 });

  /**
   * 拖拽移动：按住一行拖到别的文件夹上松手；拖到树的空白处就是移到库根目录。
   *
   * 用指针事件而不是 HTML5 拖放——WebView2 的默认拖影没法定制，也难自动化测试。
   */
  useEffect(() => {
    let active: { node: TreeNode; target: string | null } | null = null;
    let expandTimer: number | undefined;
    let eatClick: ((event: MouseEvent) => void) | null = null;
    let scrollRaf = 0;
    let scrollStep = 0;

    const clearExpandTimer = () => {
      if (expandTimer !== undefined) {
        window.clearTimeout(expandTimer);
        expandTimer = undefined;
      }
    };

    /** 指针下面能放到哪个目录：文件夹行是它自己，笔记行是它所在的目录，空白处是库根。 */
    const targetAt = (
      x: number,
      y: number,
      node: TreeNode,
    ): { dir: string | null; row: HTMLElement | null } => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      const row = el?.closest<HTMLElement>(".kn-tree-row[data-path]") ?? null;
      let dir: string | null = null;
      if (row) {
        const path = row.dataset.path ?? "";
        dir = row.dataset.dir === "1" ? path : dirname(path);
      } else if (el?.closest(".kn-tree")) {
        dir = getState().vault;
      }
      if (!dir) return { dir: null, row };
      // 放回原处、以及把文件夹拖进它自己里面，都不算有效目标。
      const bad =
        samePath(dirname(node.path), dir) ||
        (node.isDir && isWithin(node.path, dir));
      return { dir: bad ? null : dir, row };
    };

    /** 拖到树的上/下边缘时持续滚动，长列表也能拖到看不见的地方。 */
    const step = () => {
      scrollRaf = window.requestAnimationFrame(step);
      if (!scrollStep) return;
      const tree = treeRef.current;
      if (tree) tree.scrollTop += scrollStep;
    };

    /** 摘掉「吃掉一次 click」的监听。 */
    const stopEating = () => {
      if (eatClick) document.removeEventListener("click", eatClick, true);
      eatClick = null;
    };

    const beginDrag = (node: TreeNode) => {
      active = { node, target: null };
      document.body.classList.add("is-tree-dragging");
      scrollRaf = window.requestAnimationFrame(step);
      setDrag({ path: node.path, name: node.name, isDir: node.isDir, target: null });
      // 松手那一下的 click 会落到目标行上（把文件夹折叠/展开），吃掉它。
      // 只等这一个事件：之后用户再点，不能被吞掉。
      const eat = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        stopEating();
      };
      eatClick = eat;
      document.addEventListener("click", eat, true);
    };

    const onMove = (event: PointerEvent) => {
      const press = pressRef.current;
      if (!active && press) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) {
          return;
        }
        pressRef.current = null;
        beginDrag(press.node);
      }
      if (!active) return;

      pointRef.current = { x: event.clientX, y: event.clientY };
      const ghost = ghostRef.current;
      if (ghost) {
        ghost.style.transform = `translate(${event.clientX + 14}px, ${event.clientY + 10}px)`;
      }

      const tree = treeRef.current;
      if (tree) {
        const box = tree.getBoundingClientRect();
        const EDGE = 30;
        if (event.clientY < box.top + EDGE) {
          scrollStep = -Math.ceil((box.top + EDGE - event.clientY) / 3);
        } else if (event.clientY > box.bottom - EDGE) {
          scrollStep = Math.ceil((event.clientY - (box.bottom - EDGE)) / 3);
        } else {
          scrollStep = 0;
        }
      }

      const { dir, row } = targetAt(event.clientX, event.clientY, active.node);
      if (dir === active.target) return;
      active.target = dir;
      setDrag((prev) => (prev ? { ...prev, target: dir } : prev));

      clearExpandTimer();
      // 停在折叠的文件夹上就自动展开，方便继续往里拖。
      if (dir && row?.dataset.dir === "1" && !getState().expanded.some((p) => samePath(p, dir))) {
        const folder = dir;
        expandTimer = window.setTimeout(() => {
          expandTimer = undefined;
          if (!getState().expanded.some((p) => samePath(p, folder))) void toggleDir(folder);
        }, EXPAND_DELAY_MS);
      }
    };

    const finish = (commit: boolean) => {
      const done = active;
      active = null;
      pressRef.current = null;
      clearExpandTimer();
      scrollStep = 0;
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
      document.body.classList.remove("is-tree-dragging");
      // click 在 pointerup 之后的同一个事件循环里派发，下一轮再摘就来得及。
      window.setTimeout(stopEating, 0);
      setDrag(null);
      if (commit && done?.target) void moveNode(done.node.path, done.target);
    };

    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && active) {
        event.preventDefault();
        finish(false);
      }
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKey);
      clearExpandTimer();
      stopEating();
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
      document.body.classList.remove("is-tree-dragging");
    };
  }, []);

  /** 行上按下时先只记位置：移动超过阈值才真的开始拖，否则保持普通点击。 */
  const onPress = (event: ReactMouseEvent, node: TreeNode) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("input")) return;
    const state = getState();
    if (state.creating || state.renaming) return;
    pressRef.current = { node, x: event.clientX, y: event.clientY };
    // 按下就算选中：松开那一下的 click 可能被拖拽吃掉（哪怕只挪了几像素），
    // 不能指望 activate 来记选中，否则顶部新建按钮会退回库根。
    setTreeFocus(node.path);
  };

  const favorites = useStore((s) => s.favorites);
  const spaceIcons = useStore((s) => s.spaceIcons);
  const spaceNames = useStore((s) => s.spaceNames);

  const showMenu = (event: ReactMouseEvent, target: TreeNode | null) => {
    event.preventDefault();
    event.stopPropagation();
    // 右键也先选中：右键之后再点顶部的新建按钮，期望的就是这个位置。
    setTreeFocus(target?.path ?? null);
    setMenu({ x: event.clientX, y: event.clientY, target });
  };

  const run = (action: () => void) => {
    setMenu(null);
    action();
  };

  /** 空间菜单（ArcMD sidebar.go:1674-1782 的 space-more / listMenu）：锚在空间头或点右键处。 */
  const openSpaceMenuAt = (x: number, y: number) => {
    setMenu({ x, y, target: null, space: true });
  };

  const target = menu?.target ?? null;
  const parent = target?.isDir ? target.path : vault;
  const headParent = createParent();

  return (
    <aside className="kn-sidebar" style={{ width }}>
      <Favorites
        renaming={favoriteRenaming}
        onRenameDone={() => setFavoriteRenaming(null)}
        onMenu={(event, path, title) =>
          setMenu({ x: event.clientX, y: event.clientY, target: null, favorite: { path, title } })
        }
      />
      {vault && (
        <div
          className="kn-space-head"
          title={vault}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openSpaceMenuAt(event.clientX, event.clientY);
          }}
        >
          <span className="kn-space-head-icon" aria-hidden>
            <SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={14.5} />
          </span>
          {spaceRenaming ? (
            <input
              className="kn-space-name-input"
              defaultValue={spaceDisplayName(vault, spaceNames)}
              aria-label="空间名称"
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  spaceRenameCancel.current = false;
                  setSpaceName(vault, event.currentTarget.value);
                  setSpaceRenaming(false);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  spaceRenameCancel.current = true;
                  setSpaceRenaming(false);
                }
              }}
              onBlur={(event) => {
                if (spaceRenameCancel.current) {
                  spaceRenameCancel.current = false;
                  return;
                }
                setSpaceName(vault, event.currentTarget.value);
                setSpaceRenaming(false);
              }}
            />
          ) : (
            <span className="kn-space-head-title">{spaceDisplayName(vault, spaceNames)}</span>
          )}
          <button
            type="button"
            className="kn-icon-btn kn-space-head-more"
            aria-label="空间菜单"
            aria-haspopup="menu"
            aria-expanded={menu?.space === true}
            title="空间菜单"
            onClick={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              openSpaceMenuAt(rect.right - 8, rect.bottom + 4);
            }}
          >
            <Icon name="more" size={14} />
          </button>
        </div>
      )}

      {vault && tree.length > 0 && <div className="kn-space-divider" aria-hidden />}

      <DropContext.Provider value={drag ?? { path: null, target: null }}>
        <div
          ref={treeRef}
          className={`kn-tree${
            drag?.target && vault && samePath(drag.target, vault) ? " is-drop-root" : ""
          }`}
          role="tree"
          aria-label="库文件"
          onContextMenu={(event) => showMenu(event, null)}
        >
          {tree.map((node) => (
            <TreeItem
              key={node.path}
              node={node}
              depth={0}
              onMenu={showMenu}
              onPress={onPress}
            />
          ))}
          {creating && vault && creating.parent === vault && (
            <NameInput
              depth={0}
              kind={creating.kind}
              onSubmit={(name) =>
                creating.kind === "note"
                  ? createNote(vault, name)
                  : createFolder(vault, name)
              }
            />
          )}
          {tree.length === 0 && !creating && (
            <p className="kn-tree-empty">
              这个库还是空的。
              <br />
              点下面的「＋ 新建」新建第一篇笔记。
            </p>
          )}
          <button
            type="button"
            className="kn-sidebar-new"
            disabled={!headParent}
            title={newHereHint("笔记", headParent, treeFocus, vault)}
            onClick={() => headParent && void beginCreate(headParent, "note")}
          >
            <Icon name="plus" size={14} />
            新建
          </button>
        </div>
      </DropContext.Provider>

      {drag && (
        <div
          ref={ghostRef}
          className={`kn-drag-ghost${drag.target ? "" : " is-invalid"}`}
          style={{
            transform: `translate(${pointRef.current.x + 14}px, ${
              pointRef.current.y + 10
            }px)`,
          }}
        >
          <Icon name={drag.isDir ? "folder" : "file"} size={14} />
          <span>{drag.name}</span>
        </div>
      )}

      {menu && (
        <div
          className="kn-menu kn-context-menu"
          role="menu"
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
        >
          {menu.space ? (
            <>
              <MenuItem icon="palette" label="外观…" onClick={() => run(openAppearance)} />
              <MenuItem icon="palette" label="编辑主题颜色…" onClick={() => run(openAppearance)} />
              <AttachmentDirMenu onPick={() => setMenu(null)} />
              <MenuItem
                icon="pencil"
                label="重命名空间…"
                onClick={() =>
                  run(() => {
                    spaceRenameCancel.current = false;
                    setSpaceRenaming(true);
                  })
                }
              />
              <div className="kn-menu-sep" />
              <MenuItem
                icon="file-plus"
                label="新建笔记"
                onClick={() => run(() => headParent && void beginCreate(headParent, "note"))}
              />
              <MenuItem
                icon="folder-plus"
                label="新建文件夹"
                onClick={() => run(() => headParent && void beginCreate(headParent, "folder"))}
              />
              <MenuItem
                icon="calendar"
                label="今日笔记"
                onClick={() => run(() => void createDailyNote())}
              />
              <div className="kn-menu-sep" />
              <MenuItem icon="refresh" label="刷新" onClick={() => run(() => void refreshTree())} />
              <MenuItem
                icon="folder-open"
                label="更换文件夹…"
                onClick={() => run(() => void relocateSpaceFolder())}
              />
              <MenuItem
                icon="folder-open"
                label="在资源管理器中显示"
                onClick={() => run(() => vault && revealInExplorer(vault))}
              />
              <MenuItem icon="trash" label="最近删除…" onClick={() => run(() => void openTrash())} />
              <MenuItem icon="trash" label="清理未引用附件…" onClick={() => run(() => void openAttachmentCleanup())} />
              <div className="kn-menu-sep" />
              <MenuItem
                icon="library"
                label="打开库…"
                onClick={() => run(() => void pickAndOpenVault())}
              />
              <MenuItem
                icon="folder-plus"
                label="新建库…"
                onClick={() => run(() => void pickAndCreateVault())}
              />
              <MenuItem icon="x" label="关闭库" onClick={() => run(closeVault)} />
            </>
          ) : menu.favorite ? (
            <>
              <MenuItem
                icon="pencil"
                label="重命名…"
                onClick={() =>
                  run(() => {
                    setFavoriteRenaming(menu.favorite!.path);
                  })
                }
              />
              <MenuItem
                icon="star"
                label="从收藏中移除"
                onClick={() => run(() => toggleFavorite(menu.favorite!.path))}
              />
              <div className="kn-menu-sep" />
              <MenuItem
                icon="link"
                label="复制相对路径"
                onClick={() => run(() => copyEntryPath(menu.favorite!.path, false))}
              />
              <MenuItem
                icon="copy"
                label="复制绝对路径"
                onClick={() => run(() => copyEntryPath(menu.favorite!.path, true))}
              />
              <MenuItem
                icon="folder-open"
                label="在资源管理器中显示"
                onClick={() => run(() => revealInExplorer(menu.favorite!.path))}
              />
            </>
          ) : (
            <>
          {(!target || target.isDir) && parent && (
            <>
              <MenuItem
                icon="file-plus"
                label="新建笔记"
                onClick={() => run(() => void beginCreate(parent, "note"))}
              />
              <MenuItem
                icon="folder-plus"
                label="新建文件夹"
                onClick={() => run(() => void beginCreate(parent, "folder"))}
              />
            </>
          )}
          {target && !target.isDir && (
            <MenuItem
              icon="file"
              label="打开"
              onClick={() => run(() => void openFileAndFocus(target.path))}
            />
          )}
          {target && !target.isDir && (
            <MenuItem
              icon="star"
              label={
                favorites.some((p) => samePath(p, target.path))
                  ? "取消收藏"
                  : "收藏到侧栏"
              }
              onClick={() => run(() => toggleFavorite(target.path))}
            />
          )}
          {target && (
            <>
              {(target.isDir || parent) && <div className="kn-menu-sep" />}
              <MenuItem
                icon="pencil"
                label="重命名"
                onClick={() => run(() => beginRename(target.path))}
              />
              {target.isDir && <SortMenu dir={target.path} onPick={() => setMenu(null)} />}
              <MenuItem
                icon="link"
                label="复制相对路径"
                onClick={() => run(() => copyEntryPath(target.path, false))}
              />
              <MenuItem
                icon="copy"
                label="复制绝对路径"
                onClick={() => run(() => copyEntryPath(target.path, true))}
              />
              <MenuItem
                icon="folder-open"
                label="在资源管理器中显示"
                onClick={() => run(() => revealInExplorer(target.path))}
              />
              <MenuItem
                icon="trash"
                label="删除"
                danger
                onClick={() => run(() => void deleteNode(target.path))}
              />
            </>
          )}
          {!target && (
            <>
              <div className="kn-menu-sep" />
              {vault && <SortMenu dir={vault} onPick={() => setMenu(null)} />}
              <MenuItem
                icon="refresh"
                label="刷新"
                onClick={() => run(() => void refreshTree())}
              />
              <MenuItem
                icon="folder-open"
                label="在资源管理器中显示"
                onClick={() => run(() => vault && revealInExplorer(vault))}
              />
            </>
          )}
            </>
          )}
        </div>
      )}

    </aside>
  );
}

/**
 * 左下角空间坞（ArcMD internal/app/sidebar.go:2818-3083 spaceBar）。
 * 它不属于文件树：文件树收起时仍由 App 固定在左下角，点标题栏的侧栏按钮才展开树。
 */
export function SpaceDock() {
  const vault = useStore((s) => s.vault);
  const vaultMenuOpen = useStore((s) => s.vaultMenuOpen);
  const spaceIcons = useStore((s) => s.spaceIcons);
  const spaceNames = useStore((s) => s.spaceNames);
  /** 空间图标选择器（ArcMD spaceicons.go）：点选中的空间坞图标时打开，固定定位在它上方 10。 */
  const [iconPicker, setIconPicker] = useState<{ path: string; left: number; top: number } | null>(null);

  return (
    <>
      <div className="kn-sidebar-dock" role="toolbar" aria-label="库">
        {/* 左 library 按钮、中当前空间的 glyph、右加号。 */}
        <button
          type="button"
          className="kn-dock-dot kn-dock-library"
          title="资料库"
          aria-label="资料库"
          aria-haspopup="menu"
          aria-expanded={vaultMenuOpen}
          onClick={() => setVaultMenuOpen(!getState().vaultMenuOpen)}
        >
          <LibraryGlyph />
        </button>
        <div className="kn-dock-list">
          <div className="kn-dock-row">
            {vault !== null && (
              <button
                type="button"
                className="kn-dock-dot is-current"
                title="更改空间图标"
                aria-label="更改空间图标"
                aria-pressed={true}
                onClick={(event) => {
                  // ArcMD sidebar.go:2986-2988：点已选中的空间图标弹出图标选择器（上方 10、居中、272×310）。
                  const rect = event.currentTarget.getBoundingClientRect();
                  const left = Math.max(4, Math.min(window.innerWidth - 276, rect.left + rect.width / 2 - 136));
                  const top = Math.max(4, rect.top - 10 - 310);
                  setIconPicker((open) => (open?.path === vault ? null : { path: vault, left, top }));
                }}
              >
                <SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={17} />
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          className="kn-dock-dot kn-dock-add"
          title="打开另一个库…"
          aria-label="打开库"
          onClick={() => void pickAndOpenVault()}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      {iconPicker && vault && samePath(iconPicker.path, vault) && (
        <SpaceIconPicker
          key={`${iconPicker.path}:${iconPicker.left}:${iconPicker.top}`}
          left={iconPicker.left}
          top={iconPicker.top}
          current={spaceIcons[vault]}
          onChoose={(icon) => {
            setSpaceIcon(vault, icon);
            setIconPicker(null);
          }}
          onClose={() => setIconPicker(null)}
        />
      )}
    </>
  );
}

/** 空间的三档图标（ArcMD spaceicons.go:94-103 spaceGlyph）：自选 symbol → 自选 emoji → 显示名首字母 monogram（sidebar.go:1652-1665）。 */
export function SpaceGlyph({ icon, name, size }: { icon: string | undefined; name: string; size: number }) {
  const symbol = spaceIconSymbol(icon);
  if (symbol) return <Icon name={symbol} size={size} />;
  const emoji = spaceIconEmoji(icon);
  if (emoji) {
    return (
      <span className="kn-space-emoji" style={{ fontSize: size }}>
        {emoji}
      </span>
    );
  }
  return (
    <span className="kn-space-mono" style={{ fontSize: size * 0.85 }}>
      {spaceMonogram(name)}
    </span>
  );
}

/** 空间图标选择器（ArcMD internal/app/spaceicons.go:133-381）：272×310、r18 的浮层，表情符号 / 图标集两页。 */
function SpaceIconPicker({
  left,
  top,
  current,
  onChoose,
  onClose,
}: {
  left: number;
  top: number;
  current: string | undefined;
  onChoose: (icon: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"emoji" | "symbols">(spaceIconSymbol(current) ? "symbols" : "emoji");
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const matches = searchSpaceEmoji(query);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (rootRef.current?.contains(target as Node)) return;
      // 点当前空间坞那颗是开关：交给它的 onClick 翻回关闭。
      if (target?.closest?.(".kn-dock-dot.is-current")) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div
      className="kn-icon-picker"
      ref={rootRef}
      role="dialog"
      aria-label="选择空间图标"
      style={{ left, top }}
    >
      <div className="kn-icon-picker-head">
        <div className="kn-icon-picker-tabs" role="tablist" aria-label="图标类型">
          {(
            [
              ["emoji", "表情符号"],
              ["symbols", "图标集"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`kn-icon-picker-tab${tab === id ? " is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="kn-icon-picker-remove"
          title="移除图标"
          aria-label="移除图标"
          disabled={!current}
          onClick={() => onChoose("")}
        >
          <Icon name="trash" size={13} />
        </button>
      </div>

      {tab === "emoji" ? (
        <>
          <input
            className="kn-icon-picker-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索表情符号"
            aria-label="搜索表情"
            title="按英文名称搜索表情"
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
          <div className="kn-icon-picker-grid" ref={gridRef}>
            {matches.map((entry) => {
              const on = current === entry.emoji;
              return (
                <button
                  key={entry.emoji}
                  type="button"
                  className={`kn-icon-cell${on ? " is-on" : ""}`}
                  title={entry.name}
                  aria-label={`${entry.emoji} ${entry.name}`}
                  aria-pressed={on}
                  onClick={() => onChoose(entry.emoji)}
                >
                  {entry.emoji}
                </button>
              );
            })}
            {matches.length === 0 && (
              <span className="kn-icon-picker-empty">未能找到相关表情</span>
            )}
          </div>
          <div className="kn-icon-picker-cats" role="group" aria-label="表情分类">
            {SPACE_EMOJI_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className="kn-icon-cat"
                title={cat.label}
                aria-label={cat.label}
                onClick={() => {
                  setQuery("");
                  gridRef.current?.scrollTo({ top: Math.floor(cat.first / 6) * 32 });
                }}
              >
                <Icon name={cat.icon} size={14} strokeWidth={2} />
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="kn-icon-picker-grid is-symbols" role="group" aria-label="图标列表">
          {SPACE_SYMBOLS.map((name) => {
            const on = current === `${SPACE_SYMBOL_PREFIX}${name}`;
            return (
              <button
                key={name}
                type="button"
                className={`kn-icon-cell is-symbol${on ? " is-on" : ""}`}
                title={name}
                aria-label={`图标 ${name}`}
                aria-pressed={on}
                onClick={() => onChoose(`${SPACE_SYMBOL_PREFIX}${name}`)}
              >
                <Icon name={name} size={15} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const FAVORITE_GAP = 8;
const FAVORITE_TILE_H = 47;
const FAVORITE_PAD = 10;

/**
 * ArcMD favorites.go 的 favoriteLayout：最多 4 列，每块至少 47 宽（宽高比）；
 * 不够就降列；n 个瓷砖再按行数收列（1 个铺满一行、5 个 3+2）。
 */
function favoriteColumns(n: number, width: number): number {
  if (n <= 0) return 1;
  const inner = Math.max(0, width - FAVORITE_PAD * 2);
  let widest = 1;
  for (let k = 4; k >= 1; k -= 1) {
    if ((inner - (k - 1) * FAVORITE_GAP) / k >= FAVORITE_TILE_H) {
      widest = k;
      break;
    }
  }
  const rows = Math.ceil(n / widest);
  return Math.max(1, Math.ceil(n / rows));
}

/**
 * 侧栏最上方的收藏瓷砖（ArcMD internal/app/favorites.go）：47 高、r13、16 图标 + 10px 名称。
 * 右键菜单见 favorites.go:293-312；改名输入是 renameUnder 的 200 宽浮卡。
 */
function Favorites({
  renaming,
  onRenameDone,
  onMenu,
}: {
  renaming: string | null;
  onRenameDone: () => void;
  onMenu: (event: ReactMouseEvent, path: string, title: string) => void;
}) {
  const favorites = useStore((s) => s.favorites);
  const notes = useStore((s) => s.notes);
  const [width, setWidth] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const items = favorites
    .map((path) => notes.find((note) => samePath(note.path, path)))
    .filter((note): note is NonNullable<typeof note> => Boolean(note));
  if (items.length === 0) return null;
  const cols = favoriteColumns(items.length, width);
  return (
    <div
      className="kn-favorites"
      ref={ref}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      aria-label="收藏"
    >
      {items.map((item) => (
        <FavoriteTile
          key={item.path}
          path={item.path}
          title={item.title}
          renaming={renaming !== null && samePath(renaming, item.path)}
          onRenameDone={onRenameDone}
          onMenu={onMenu}
        />
      ))}
    </div>
  );
}

function FavoriteTile({
  path,
  title,
  renaming,
  onRenameDone,
  onMenu,
}: {
  path: string;
  title: string;
  renaming: boolean;
  onRenameDone: () => void;
  onMenu: (event: ReactMouseEvent, path: string, title: string) => void;
}) {
  const active = useStore((s) => s.active === path);
  return (
    <div className="kn-favorite-cell">
      <button
        type="button"
        className={`kn-favorite-tile${active ? " is-active" : ""}`}
        title={title}
        aria-current={active ? "page" : undefined}
        data-path={path}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu(event, path, title);
        }}
        onClick={() => void openFileAndFocus(path)}
      >
        <Icon name="file" size={16} />
        <span className="kn-favorite-name">{title}</span>
      </button>
      {renaming && <FavoriteRename path={path} initial={title} onDone={onRenameDone} />}
    </div>
  );
}

/**
 * 瓷砖下 6 px 的 200 宽改名输入（ArcMD favorites.go:327-345 renameUnder / renameField）：
 * 名称取自笔记 title（去扩展名），Enter 或失焦提交、Esc 放弃；renameNode 改的是文件本身，
 * 收藏路径由 applyPathChange 跟着搬。
 */
function FavoriteRename({ path, initial, onDone }: { path: string; initial: string; onDone: () => void }) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const commit = () => {
    if (busy.current) return;
    busy.current = true;
    void renameNode(path, value).then((ok) => {
      if (ok) onDone();
      else busy.current = false;
    });
  };
  return (
    <input
      ref={inputRef}
      className="kn-favorite-rename"
      value={value}
      aria-label="收藏名称"
      spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          busy.current = true;
          onDone();
        }
      }}
    />
  );
}

function MenuItem({
  icon,
  label,
  danger,
  onClick,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`kn-menu-item${danger ? " is-danger" : ""}`}
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
      {label}
    </button>
  );
}

/** 文件夹 / 根目录的「排序方式」子菜单（ArcMD sidebar.go:3062-3085 sortMenu）：三项单选，写 settings.treeSorts。 */
function SortMenu({ dir, onPick }: { dir: string; onPick: () => void }) {
  const vault = useStore((s) => s.vault);
  const treeSorts = useStore((s) => s.treeSorts);
  const current = treeSortOf(treeSorts, vault, dir);
  const [open, setOpen] = useState(false);
  return (
    <div className="kn-menu-sub">
      <button
        type="button"
        role="menuitem"
        className={"kn-menu-item kn-menu-sub-toggle" + (open ? " is-open" : "")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="arrow-up-down" size={15} />
        排序方式
        <Icon name="chevron-right" size={13} className="kn-menu-sub-arrow" />
      </button>
      {open && (
        <div className="kn-menu-subitems" role="menu" aria-label="排序方式">
          {TREE_SORT_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={current === mode}
              className={"kn-menu-item kn-submenu-item" + (current === mode ? " is-checked" : "")}
              onClick={() => {
                onPick();
                setTreeSort(dir, mode);
              }}
            >
              <Icon name="check" size={14} className="kn-menu-sub-check" />
              {TREE_SORT_LABELS[mode]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 空间菜单的「附件目录」子菜单（ArcMD internal/app/attachmentdir.go:93-136 resolveDocAssetDest /
 * sidebar.go:2764-2798）：三个「文档旁」模式单选，写 settings.attachmentDirs；
 * 子菜单末尾的「自定义默认目录名…」打开对话框（ArcMD attachmentdir.go:458-522）。
 * 自定义文件夹、按文档名建子目录没搬。
 */
function AttachmentDirMenu({ onPick }: { onPick: () => void }) {
  const vault = useStore((s) => s.vault);
  const dirs = useStore((s) => s.attachmentDirs);
  const names = useStore((s) => s.attachmentNames);
  const current = attachmentModeFor(dirs, vault);
  const assetsName = assetsNameFor(names, vault);
  const [open, setOpen] = useState(false);
  return (
    <div className="kn-menu-sub">
      <button
        type="button"
        role="menuitem"
        className={"kn-menu-item kn-menu-sub-toggle" + (open ? " is-open" : "")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="folder" size={15} />
        附件目录
        <Icon name="chevron-right" size={13} className="kn-menu-sub-arrow" />
      </button>
      {open && (
        <div className="kn-menu-subitems" role="menu" aria-label="附件目录">
          {ATTACHMENT_DIR_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={current === mode}
              className={"kn-menu-item kn-submenu-item" + (current === mode ? " is-checked" : "")}
              onClick={() => {
                if (vault) setAttachmentDir(vault, mode);
                onPick();
              }}
            >
              <Icon name="check" size={14} className="kn-menu-sub-check" />
              {attachmentDirLabel(mode, assetsName)}
            </button>
          ))}
          <div className="kn-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item kn-submenu-item"
            onClick={() => {
              if (vault) openAssetsNameDialog();
              onPick();
            }}
          >
            <Icon name="pencil" size={14} className="kn-menu-sub-check" />
            自定义默认目录名…
          </button>
        </div>
      )}
    </div>
  );
}

function TreeItem({
  node,
  depth,
  onMenu,
  onPress,
}: {
  node: TreeNode;
  depth: number;
  onMenu: (event: ReactMouseEvent, node: TreeNode) => void;
  onPress: (event: ReactMouseEvent, node: TreeNode) => void;
}) {
  const drop = useContext(DropContext);
  const expanded = useStore((s) => s.expanded.includes(node.path));
  const active = useStore((s) => s.active === node.path);
  const dirty = useStore((s) => s.tabs.some((tab) => tab.path === node.path && tab.dirty));
  const focused = useStore((s) => s.treeFocus === node.path);
  const renaming = useStore((s) => s.renaming === node.path);
  const creating = useStore((s) =>
    s.creating?.parent === node.path ? s.creating.kind : null,
  );
  const brief = useStore(() => (node.isDir ? undefined : briefOf(node.path)));
  const open = node.isDir && expanded;
  const spaceOn = useStore((s) => s.space.colors.length > 0);

  const activate = () => {
    // 点文件夹是展开/收起，但也要算「选中了它」——新建的笔记就建在这儿。
    setTreeFocus(node.path);
    if (node.isDir) void toggleDir(node.path);
    else void openFileAndFocus(node.path);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activate();
    }
  };

  return (
    <>
      <div
        className={`kn-tree-row${node.isDir ? " is-dir" : ""}${
          active ? " is-active" : ""
        }${focused && !active ? " is-focus" : ""}${
          drop.path === node.path ? " is-drag-source" : ""
        }${
          node.isDir && drop.target === node.path ? " is-drop-target" : ""
        }`}
        style={{ paddingLeft: ROW_PAD + depth * ROW_INDENT }}
        role="treeitem"
        aria-expanded={node.isDir ? expanded : undefined}
        aria-selected={active || focused}
        tabIndex={0}
        title={node.name}
        data-path={node.path}
        data-dir={node.isDir ? "1" : undefined}
        onClick={activate}
        onPointerDown={(event) => onPress(event, node)}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => onMenu(event, node)}
      >
        <span className="kn-tree-twisty">
          {node.isDir && (
            <Icon name={expanded ? "chevron-down" : "chevron-right"} size={13} />
          )}
        </span>
        {node.isDir && spaceOn ? (
          <span className="kn-tree-icon kn-tree-folder">
            <FolderGlyph open={expanded} />
          </span>
        ) : (
          <Icon
            name={
              node.isDir ? (expanded ? "folder-open" : "folder") : "file"
            }
            size={15}
            className="kn-tree-icon"
          />
        )}
        {renaming ? (
          <NameInput
            depth={0}
            kind={node.isDir ? "folder" : "note"}
            initial={node.name}
            onSubmit={(name) => renameNode(node.path, name)}
          />
        ) : (
          <span className="kn-tree-name">{node.name}</span>
        )}
        {brief && (
          <i
            className={`kn-tree-mem is-${brief.strength}`}
            title={`${strengthLabel(brief.strength)} · 保持率 ${Math.round(
              brief.retention * 100,
            )}%`}
            aria-label={strengthLabel(brief.strength)}
          />
        )}
        {dirty && <span className="kn-dot" title="已修改" aria-label="已修改" />}
      </div>
      {open &&
        node.children?.map((child) => (
          <TreeItem
            key={child.path}
            node={child}
            depth={depth + 1}
            onMenu={onMenu}
            onPress={onPress}
          />
        ))}
      {open && creating && (
        <NameInput
          depth={depth + 1}
          kind={creating}
          onSubmit={(name) =>
            creating === "note"
              ? createNote(node.path, name)
              : createFolder(node.path, name)
          }
        />
      )}
    </>
  );
}

/** 文件树里的行内输入框：新建和改名共用。 */
function NameInput({
  depth,
  kind,
  initial,
  onSubmit,
}: {
  depth: number;
  kind: "note" | "folder";
  initial?: string;
  onSubmit: (name: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(initial ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = initial ? initial.lastIndexOf(".") : -1;
    el.setSelectionRange(0, dot > 0 ? dot : (initial?.length ?? 0));
    el.scrollIntoView({ block: "nearest" });
  }, [initial]);

  const commit = () => {
    if (busy.current) return;
    if (!value.trim()) {
      cancelEdit();
      return;
    }
    busy.current = true;
    void onSubmit(value).then((ok) => {
      if (!ok) busy.current = false; // 没建成：留在输入框里让用户改
    });
  };

  return (
    <div
      className="kn-tree-row is-editing"
      style={{ paddingLeft: ROW_PAD + depth * ROW_INDENT }}
    >
      <span className="kn-tree-twisty" />
      <Icon
        name={kind === "folder" ? "folder" : "file"}
        size={15}
        className="kn-tree-icon"
      />
      <input
        ref={inputRef}
        className="kn-tree-input"
        value={value}
        placeholder={kind === "folder" ? "文件夹名称" : "笔记名称"}
        aria-label={kind === "folder" ? "文件夹名称" : "笔记名称"}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelEdit();
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}

/**
 * ArcMD internal/app/library.go:1213-1256 libraryGlyph：资料库按钮的图案。
 * 28 DIP 方框里：带槽的盒子（rect 7,13 14×11 r2.5 + slot 11.5,15.4 5×1.6 r0.8）、
 * 云（M8.6 10 …）、点（18.3,5 r1）、三角（22.5,5 24.7,9 20.3,9）。
 * 颜色：ink 浅色 rgba(0,0,0,.26) / 深色 rgba(255,255,255,.55)；slot 浅色 rgba(255,255,255,.7) / 深色 rgba(0,0,0,.5)。
 */
function LibraryGlyph() {
  return (
    <svg width={28} height={28} viewBox="0 0 28 28" aria-hidden="true">
      <rect className="kn-lib-ink" x="7" y="13" width="14" height="11" rx="2.5" />
      <rect className="kn-lib-slot" x="11.5" y="15.4" width="5" height="1.6" rx="0.8" />
      <path
        className="kn-lib-ink"
        d="M8.6 10 L14.9 10 C16.7 10 16.7 7.1 14.9 7.1 C14.8 3.4 10.1 3.4 10.1 6.4 C7.2 6.0 6.7 10 8.6 10 Z"
      />
      <circle className="kn-lib-ink" cx="18.3" cy="5" r="1" />
      <path className="kn-lib-ink" d="M22.5 5 L24.7 9 L20.3 9 Z" />
    </svg>
  );
}

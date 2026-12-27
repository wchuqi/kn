import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  openBacklink,
  openOverview,
  openPalette,
  openTagRename,
  reviewNoteNow,
} from "../app/controller";
import { useStore } from "../lib/store";
import { Icon, type IconName } from "./icons";
import { MemoryPanel } from "./memory/MemoryPanel";

/** 右侧面板：当前笔记的记忆曲线、反向链接，以及整个库的标签。大纲移到写作区左边的独立目录列。 */
export function RightPanel() {
  const backlinks = useStore((s) => s.backlinks);
  const tags = useStore((s) => s.tags);
  const docPath = useStore((s) => s.docPath);
  const memoryCurve = useStore((s) => s.memoryCurve);
  const memoryCurveLoading = useStore((s) => s.memoryCurveLoading);
  const dueToday = useStore((s) => s.memoryDue?.items.length ?? 0);
  const memoryEnabled = useStore((s) => Boolean(s.memoryStatus));
  const [backlinkQuery, setBacklinkQuery] = useState("");
  const [showAllBacklinks, setShowAllBacklinks] = useState(false);
  const filteredBacklinks = useMemo(() => {
    const query = backlinkQuery.trim().toLocaleLowerCase();
    if (!query) return backlinks;
    return backlinks.filter((link) =>
      `${link.title} ${link.rel} ${link.contexts.map((context) => context.text).join(" ")}`
        .toLocaleLowerCase()
        .includes(query),
    );
  }, [backlinks, backlinkQuery]);
  const visibleBacklinks = showAllBacklinks
    ? filteredBacklinks
    : filteredBacklinks.slice(0, 20);

  return (
    <aside className="kn-right" aria-label="记忆、反向链接与标签">
      <Section title="记忆" icon="brain" count={dueToday}>
        {memoryEnabled ? (
          <MemoryPanel
            curve={memoryCurve}
            loading={memoryCurveLoading}
            nowMs={Date.now()}
            onReviewNow={() => void reviewNoteNow()}
            onOpenOverview={() => void openOverview()}
          />
        ) : (
          <p className="kn-panel-empty">打开一个库以启用记忆复习</p>
        )}
      </Section>
      <Section title="反向链接" icon="link" count={docPath ? backlinks.length : 0}>
        {!docPath ? (
          <p className="kn-panel-empty">打开一篇笔记后显示</p>
        ) : backlinks.length === 0 ? (
          <p className="kn-panel-empty">没有其他笔记链接到这里</p>
        ) : (
          <>
            {backlinks.length > 5 && (
              <input
                className="kn-panel-filter"
                aria-label="筛选反向链接"
                placeholder={`筛选 ${backlinks.length} 条反向链接…`}
                value={backlinkQuery}
                onChange={(event) => {
                  setBacklinkQuery(event.target.value);
                  setShowAllBacklinks(false);
                }}
              />
            )}
            {visibleBacklinks.map((link) => (
              <button
                type="button"
                key={link.path}
                className="kn-backlink"
                title={`打开 ${link.rel}`}
                onClick={() => void openBacklink(link, docPath)}
              >
                <span className="kn-backlink-head">
                  <Icon name="file" size={13} />
                  <span className="kn-backlink-title">{link.title}</span>
                  {link.rel.includes("/") && (
                    <span className="kn-backlink-rel">{link.rel}</span>
                  )}
                </span>
                {link.contexts.map((context, i) => (
                  <span className="kn-palette-line" key={i}>
                    <span className="kn-palette-text">
                      {context.text.slice(0, context.start)}
                      <mark>{context.text.slice(context.start, context.end)}</mark>
                      {context.text.slice(context.end)}
                    </span>
                  </span>
                ))}
              </button>
            ))}
            {filteredBacklinks.length === 0 && (
              <p className="kn-panel-empty">没有匹配的反向链接</p>
            )}
            {filteredBacklinks.length > 20 && (
              <button
                type="button"
                className="kn-panel-more"
                onClick={() => setShowAllBacklinks((value) => !value)}
              >
                {showAllBacklinks
                  ? "收起列表"
                  : `显示全部 ${filteredBacklinks.length} 条`}
              </button>
            )}
          </>
        )}
      </Section>

      <Section title="标签" icon="bookmark" count={tags.length}>
        {tags.length === 0 ? (
          <p className="kn-panel-empty">
            还没有标签：正文里写 #标签，或 frontmatter 里写 tags
          </p>
        ) : (
          <div className="kn-tag-list">
            {tags.map((item) => (
              <TagChip key={item.tag} tag={item.tag} count={item.count} />
            ))}
          </div>
        )}
      </Section>
    </aside>
  );
}

const SECTION_STORAGE_KEY = "kn-right-panel-sections";

function readSectionState(): Record<string, boolean> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SECTION_STORAGE_KEY) ?? "{}");
    return typeof value === "object" && value !== null ? value as Record<string, boolean> : {};
  } catch {
    return {};
  }
}

function Section({
  title,
  icon,
  count,
  children,
}: {
  title: string;
  icon: IconName;
  count: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => readSectionState()[title] ?? true);
  const toggle = () => {
    setOpen((value) => {
      const next = !value;
      const sections = readSectionState();
      sections[title] = next;
      try {
        localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(sections));
      } catch {
        return value;
      }
      return next;
    });
  };
  return (
    <section className="kn-panel-section">
      <button
        type="button"
        className="kn-panel-head"
        aria-expanded={open}
        onClick={toggle}
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
        <Icon name={icon} size={14} />
        <span className="kn-panel-title">{title}</span>
        <span className="kn-panel-count">{count}</span>
      </button>
      {open && <div className="kn-panel-body">{children}</div>}
    </section>
  );
}

/**
 * 标签 chip：左键在命令面板里搜这个标签；右键弹小菜单（ArcMD links.go:401）——
 * 「查看使用此标签的文档」「重命名或合并标签…」（后者开 TagRenameDialog）。
 */
function TagChip({ tag, count }: { tag: string; count: number }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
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

  // 贴着点击位置弹出，但不超出窗口（与 Sidebar 的空间菜单同法）。
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - rect.width - 4);
    const y = Math.min(menu.y, window.innerHeight - rect.height - 4);
    el.style.left = `${Math.max(4, x)}px`;
    el.style.top = `${Math.max(4, y)}px`;
  }, [menu]);

  return (
    <>
      <button
        type="button"
        className="kn-tag-chip"
        title={`查看标签「${tag}」的 ${count} 篇笔记`}
        onClick={() => openPalette("search", `tag:${tag}`)}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <span className="kn-tag-name">{tag}</span>
        <span className="kn-tag-count">{count}</span>
      </button>
      {menu && (
        <div
          className="kn-menu kn-context-menu kn-tag-menu"
          role="menu"
          aria-label={`标签「${tag}」`}
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
        >
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item"
            onClick={() => {
              setMenu(null);
              openPalette("search", `tag:${tag}`);
            }}
          >
            <Icon name="search" size={15} />
            查看使用此标签的文档
          </button>
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item"
            onClick={() => {
              setMenu(null);
              openTagRename(tag);
            }}
          >
            <Icon name="pencil" size={15} />
            重命名或合并标签…
          </button>
        </div>
      )}
    </>
  );
}

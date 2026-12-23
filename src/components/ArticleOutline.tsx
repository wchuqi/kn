
import { revealOutline } from "../app/controller";
import { useStore } from "../lib/store";

/**
 * 写作时贴在正文左边的大纲（ArcMD internal/editor/outline.go：宽 248，行高 28，
 * 14px 字，圆角 6，缩进 12，左侧 2.5px 指示条）。它是主区里的一列，不压住正文；
 * 点标题由 revealOutline 把光标移过去并滚动。文件树不在时这就是唯一的导航列。
 *
 * 窄窗规则（ArcMD outline.go:30-34 的最小页宽 600）：窗口很窄时大纲改成浮层，
 * 不把正文挤成一条缝；默认的 1200×800 用常驻列（账算得过来）。
 */
export function ArticleOutline() {
  const outline = useStore((s) => s.outline);
  const activeHeading = useStore((s) => s.activeHeading);
  const docPath = useStore((s) => s.docPath);
  const hasNote = Boolean(docPath);

  return (
    <aside className="kn-outline-rail" aria-label="文章目录">
      <div className="kn-outline-head">
        <span>大纲</span>
        <span className="kn-outline-count">{outline.length}</span>
      </div>
      {!hasNote ? (
        <p className="kn-outline-empty">打开一篇笔记后显示目录</p>
      ) : outline.length === 0 ? (
        <p className="kn-outline-empty">这篇笔记还没有标题</p>
      ) : (
        <nav className="kn-outline-overflow" aria-label="文章标题">
          {outline.map((item, i) => (
            <button
              type="button"
              key={item.pos}
              className={`kn-outline-item${i === activeHeading ? " is-active" : ""}`}
              data-level={Math.min(item.level, 6)}
              style={{ paddingLeft: `${8 + Math.min(item.level - 1, 4) * 12}px` }}
              title={item.text}
              onClick={() => revealOutline(i)}
            >
              {item.text || "…"}
            </button>
          ))}
        </nav>
      )}
    </aside>
  );
}

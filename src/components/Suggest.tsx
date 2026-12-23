import { acceptSuggest } from "../app/controller";
import { useStore } from "../lib/store";
import { Icon, type IconName } from "./icons";
import type { SuggestKind } from "../lib/triggers";

const MAX_HEIGHT = 280;
const WIDTH = 320;

const KIND_ICON: Record<SuggestKind, IconName> = {
  note: "file",
  emoji: "sparkles",
  date: "calendar",
};

/** `[[`（笔记）、`:`（表情）、`@`（日期）三种触发的补全浮层；位置由 suggest.ts 算好放在 store 里。 */
export function Suggest() {
  const suggest = useStore((s) => s.suggest);
  if (!suggest) return null;

  const { kind, items, active, emptyHint, x, y } = suggest;
  const rows = Math.max(items.length, 1);
  const height = Math.min(MAX_HEIGHT, rows * 34 + 8);
  const top = y + height > window.innerHeight - 8 ? Math.max(8, y - height - 30) : y;
  const left = Math.max(8, Math.min(x, window.innerWidth - WIDTH - 8));

  return (
    <div
      className="kn-suggest"
      role="listbox"
      aria-label="输入补全"
      style={{ left, top, width: WIDTH, maxHeight: MAX_HEIGHT }}
    >
      {items.length === 0 ? (
        <div className="kn-suggest-empty">{emptyHint}</div>
      ) : (
        items.map((item, i) => (
          <button
            type="button"
            key={item.id}
            role="option"
            aria-selected={i === active}
            className={`kn-suggest-item${i === active ? " is-active" : ""}`}
            // 用 mousedown 并阻止默认行为：编辑器不失去焦点。
            onMouseDown={(event) => {
              event.preventDefault();
              acceptSuggest(i);
            }}
          >
            <Icon name={KIND_ICON[kind]} size={14} />
            <span className={`kn-suggest-title${kind === "emoji" ? " is-emoji" : ""}`}>
              {item.title}
            </span>
            <span className="kn-suggest-rel">{item.hint}</span>
          </button>
        ))
      )}
    </div>
  );
}

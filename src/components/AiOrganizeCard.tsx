import { useEffect, useState } from "react";
import type { OrganizeExisting, OrganizePick, OrganizeResult } from "../lib/organize";
import type { AiOrganizeState } from "../lib/store";
import { Icon } from "./icons";

interface Props {
  state: AiOrganizeState;
  /** 把勾选的内容写回 frontmatter；返回是否真的写了。 */
  onApply: (pick: OrganizePick) => Promise<boolean>;
  /** 重新整理一遍（模型给的不好，或者正文又改了）。 */
  onRetry: () => void;
  onDismiss: () => void;
}

interface TodoItem {
  text: string;
  on: boolean;
  /** 笔记里本来就有这条待办：只展示，不用再写。 */
  had: boolean;
}

interface TagItem {
  text: string;
  on: boolean;
  /** 笔记里本来就有这个标签：只展示，不用再写。 */
  had: boolean;
}

function reset(result: OrganizeResult, existing: OrganizeExisting) {
  const lower = (items: readonly string[]) => new Set(items.map((item) => item.toLowerCase()));
  const hadTags = lower(existing.tags);
  const hadTodos = lower(existing.todos);
  return {
    summary: result.summary,
    useSummary: Boolean(result.summary),
    todos: result.todos.map((text) => ({ text, on: true, had: hadTodos.has(text.toLowerCase()) })),
    tags: result.tags.map((text) => ({ text, on: true, had: hadTags.has(text.toLowerCase()) })),
  };
}

/**
 * 「AI 整理笔记」的结果卡片：摘要、待办、标签逐项可改可勾，确认后写回 frontmatter。
 *
 * 卡片只是这次整理的预览：模型给什么都没落盘，用户点「写回 frontmatter」才写。
 */
export function AiOrganizeCard({ state, onApply, onRetry, onDismiss }: Props) {
  const { result, existing, phase } = state;
  const [summary, setSummary] = useState("");
  const [useSummary, setUseSummary] = useState(false);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [writing, setWriting] = useState(false);

  // 每次新的整理结果都重新摆一遍；写回之后结果没变，用户勾选的状态原样留着。
  useEffect(() => {
    if (!result) return;
    const next = reset(result, existing);
    setSummary(next.summary);
    setUseSummary(next.useSummary);
    setTodos(next.todos);
    setTags(next.tags);
    // existing 和 result 是同一次整理里一起生成的，跟着 result 走就行。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const done = phase === "written";
  const picked =
    (useSummary && summary.trim() ? 1 : 0) +
    todos.filter((item) => item.on && !item.had).length +
    tags.filter((item) => item.on && !item.had).length;

  const apply = async () => {
    setWriting(true);
    try {
      await onApply({
        summary: useSummary && summary.trim() ? summary.trim() : null,
        todos: todos.filter((item) => item.on).map((item) => item.text),
        tags: tags.filter((item) => item.on && !item.had).map((item) => item.text),
      });
    } finally {
      setWriting(false);
    }
  };

  return (
    <section className="kn-organize" aria-label="AI 整理笔记" data-phase={phase}>
      <header className="kn-organize-head">
        <span className="kn-organize-title">
          <Icon name="sparkles" size={13} />
          整理笔记
        </span>
        <button type="button" className="kn-organize-close" aria-label="关闭整理结果" onClick={onDismiss}>
          <Icon name="x" size={13} />
        </button>
      </header>

      {phase === "loading" && (
        <p className="kn-organize-status" aria-live="polite">
          正在读整篇笔记，整理摘要、待办和标签…
        </p>
      )}

      {phase === "error" && (
        <>
          <p className="kn-ai-status is-bad">{state.error}</p>
          <div className="kn-organize-actions">
            <button type="button" className="kn-btn" onClick={onRetry}>
              重试
            </button>
          </div>
        </>
      )}

      {result && (
        <>
          {result.summary && (
            <div className="kn-organize-block">
              <label className="kn-organize-row">
                <input
                  type="checkbox"
                  checked={useSummary}
                  disabled={done}
                  onChange={(event) => setUseSummary(event.target.checked)}
                />
                <span className="kn-organize-label">摘要</span>
                {existing.summary && <span className="kn-organize-note">笔记里已有摘要，写回会覆盖它</span>}
              </label>
              <textarea
                className="kn-organize-summary"
                rows={3}
                value={summary}
                disabled={done || !useSummary}
                spellCheck={false}
                onChange={(event) => setSummary(event.target.value)}
              />
            </div>
          )}

          {todos.length > 0 && (
            <div className="kn-organize-block">
              <span className="kn-organize-label">待办</span>
              <ul className="kn-organize-list">
                {todos.map((item, index) => (
                  <li key={`${index}-${item.text}`}>
                    <label className="kn-organize-row">
                      <input
                        type="checkbox"
                        checked={item.on}
                        disabled={done || item.had}
                        onChange={(event) =>
                          setTodos((current) =>
                            current.map((todo, i) => (i === index ? { ...todo, on: event.target.checked } : todo)),
                          )
                        }
                      />
                      <span className="kn-organize-text">{item.text}</span>
                      {item.had && <span className="kn-organize-had">已有</span>}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tags.length > 0 && (
            <div className="kn-organize-block">
              <span className="kn-organize-label">标签</span>
              <div className="kn-organize-tags">
                {tags.map((item, index) => (
                  <button
                    key={`${index}-${item.text}`}
                    type="button"
                    className={`kn-organize-tag${item.on ? " is-on" : ""}${item.had ? " is-had" : ""}`}
                    aria-pressed={item.on}
                    disabled={done || item.had}
                    title={item.had ? "笔记里已经有这个标签" : item.on ? "点一下取消" : "点一下选中"}
                    onClick={() =>
                      setTags((current) =>
                        current.map((tag, i) => (i === index ? { ...tag, on: !tag.on } : tag)),
                      )
                    }
                  >
                    #{item.text}
                    {item.had && <span className="kn-organize-had">已有</span>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {done ? (
            <p className="kn-organize-done">
              <Icon name="check" size={13} />
              已写回 frontmatter
            </p>
          ) : (
            <div className="kn-organize-actions">
              <button
                type="button"
                className="kn-btn is-primary"
                disabled={writing || picked === 0}
                onClick={() => void apply()}
              >
                写回 frontmatter
              </button>
              <button type="button" className="kn-btn" disabled={writing} onClick={onRetry}>
                重新整理
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

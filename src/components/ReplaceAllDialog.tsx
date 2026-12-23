import { useEffect, useRef, useState } from "react";
import { closeReplaceAll, openSearchHit, replaceAllAcross } from "../app/controller";
import * as bridge from "../lib/bridge";
import { countFold } from "../lib/replace";
import { useStore } from "../lib/store";

/** 与 ArcMD replace.go:46 的 replaceLimit 同值：一次最多扫这么多篇命中文档。 */
const REPLACE_LIMIT = 500;

interface ReplaceHit {
  hit: bridge.SearchHit;
  count: number;
}

/** 查找是否值得去搜（ArcMD search.Worth：至少两个字符，或一个汉字）。 */
function worthFinding(query: string): boolean {
  const chars = Array.from(query);
  return chars.length >= 2 || (chars.length === 1 && /[\u3400-\u9fff]/.test(chars[0]));
}

/**
 * 在所有文档中查找和替换（ArcMD internal/app/replace.go:242-350 的 replaceView）。
 *
 * 620 宽的模态框：上面两行「查找」「替换」，中间是命中的文档（标题、位置、命中片段、处数），
 * 点一行就打开那篇并选中查找词；底下一行写「N 篇文档，共 M 处」，右边「取消」「全部替换」。
 */
export function ReplaceAllDialog() {
  const open = useStore((s) => s.replaceOpen);
  const seed = useStore((s) => s.replaceSeed);
  if (!open) return null;
  return <ReplaceAllPanel key={seed} seed={seed} />;
}

function ReplaceAllPanel({ seed }: { seed: string }) {
  const [find, setFind] = useState(seed);
  const [withText, setWithText] = useState("");
  const [rows, setRows] = useState<ReplaceHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const findRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeReplaceAll();
    };
    document.addEventListener("keydown", onKeyDown, true);
    findRef.current?.focus();
    findRef.current?.select();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const query = find.trim();
  const worth = worthFinding(query);

  // 停手 120 ms 再查；查询变了就作废这一次。每篇命中读一遍正文数处数：
  // 索引里的 matches 最多只给 3 条（index.rs MAX_SNIPPETS），不能当总数用。
  useEffect(() => {
    if (!worth) {
      setRows(null);
      return;
    }
    let cancelled = false;
    setRows(null);
    const timer = window.setTimeout(() => {
      void (async () => {
        const response = await bridge.searchNotes(query, REPLACE_LIMIT).catch(() => null);
        if (cancelled || !response) return;
        const found: ReplaceHit[] = [];
        for (const hit of response.hits) {
          const file = await bridge.readTextFile(hit.path).catch(() => null);
          if (cancelled) return;
          if (!file) continue;
          const count = countFold(file.content, query);
          if (count > 0) found.push({ hit, count });
        }
        if (cancelled) return;
        setRows(found);
      })();
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, worth]);

  const total = rows?.reduce((sum, row) => sum + row.count, 0) ?? 0;

  const submit = () => {
    if (busy || !rows || rows.length === 0) return;
    setBusy(true);
    void replaceAllAcross(query, withText).then((summary) => {
      setBusy(false);
      if (summary.docs > 0) closeReplaceAll();
    });
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeReplaceAll();
      }}
    >
      <div
        className="kn-dialog kn-replaceall"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-replaceall-title"
        tabIndex={-1}
      >
        <h2 id="kn-replaceall-title" className="kn-dialog-title kn-replaceall-title">在所有文档中查找和替换</h2>
        <div className="kn-replaceall-fields">
          <label className="kn-replaceall-row">
            <span className="kn-replaceall-label">查找</span>
            <input
              ref={findRef}
              className="kn-dialog-input kn-replaceall-find"
              type="text"
              aria-label="查找"
              placeholder="要查找的文字（不区分大小写）"
              spellCheck={false}
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          </label>
          <label className="kn-replaceall-row">
            <span className="kn-replaceall-label">替换</span>
            <input
              className="kn-dialog-input kn-replaceall-with"
              type="text"
              aria-label="替换为"
              placeholder="替换为（留空即删除）"
              spellCheck={false}
              value={withText}
              onChange={(event) => setWithText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </label>
        </div>
        <div className="kn-replaceall-list" role="list" aria-label="命中的文档">
          {!worth ? (
            <p className="kn-replaceall-hint">输入至少两个字符（或一个汉字）开始查找。</p>
          ) : rows === null ? (
            <p className="kn-replaceall-hint">正在查找…</p>
          ) : rows.length === 0 ? (
            <p className="kn-replaceall-hint">没有找到「{query}」。</p>
          ) : (
            rows.map((row) => (
              <button
                key={row.hit.path}
                type="button"
                className="kn-replace-hit"
                role="listitem"
                onClick={() => {
                  closeReplaceAll();
                  void openSearchHit(row.hit, query);
                }}
              >
                <span className="kn-replace-hit-main">
                  <span className="kn-replace-hit-head">
                    <span className="kn-replace-hit-title">{row.hit.title}</span>
                    <span className="kn-replace-hit-place">{row.hit.rel}</span>
                  </span>
                  {row.hit.matches[0] && (
                    <span className="kn-replace-hit-snippet">
                      {row.hit.matches[0].text.slice(0, row.hit.matches[0].start)}
                      <mark>
                        {row.hit.matches[0].text.slice(row.hit.matches[0].start, row.hit.matches[0].end)}
                      </mark>
                      {row.hit.matches[0].text.slice(row.hit.matches[0].end)}
                    </span>
                  )}
                </span>
                <span className="kn-replace-hit-count">{row.count} 处</span>
              </button>
            ))
          )}
        </div>
        <div className="kn-dialog-actions kn-replaceall-actions">
          <span className="kn-replaceall-summary">
            {rows && rows.length > 0 ? `${rows.length} 篇文档，共 ${total} 处` : ""}
          </span>
          <button type="button" className="kn-btn kn-replaceall-cancel" onClick={closeReplaceAll}>
            取消
          </button>
          <button
            type="button"
            className="kn-btn is-primary kn-replaceall-go"
            disabled={busy || !rows || rows.length === 0}
            onClick={submit}
          >
            全部替换
          </button>
        </div>
      </div>
    </div>
  );
}

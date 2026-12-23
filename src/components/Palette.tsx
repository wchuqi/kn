import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  closePalette,
  focusEditor,
  getCommands,
  openFileAndFocus,
  openSearchHit,
  openTagRename,
  recentDocPlaces,
  rememberCommand,
  runSearch,
  tryOpenVault,
  type CommandItem,
} from "../app/controller";
import { FUZZY_RECENT_BONUS, fuzzyScore, fuzzyScoreWithHint } from "../lib/fuzzy";
import type { NoteSummary, SearchHit, SearchResponse, TagCount } from "../lib/bridge";
import { spaceIconEmoji } from "../lib/spaceIcons";
import { spaceDisplayName } from "../lib/paths";
import { useStore } from "../lib/store";

const PLACEHOLDER = "搜索文档、内容或执行命令";
const IDLE_RECENT = 4;
const MAX_ROWS = 60;

/**
 * 统一命令面板（ArcMD palette.go:878-1140）。
 *
 * 一个输入框同时搜文档标题、正文内容、命令与其它库：行首是「最近 / 文档 / 内容 / 标签 / 空间 / 命令」
 * 的 kind 字列（宽 64、11px），没有行首图标、没有模式标签、没有页脚键帽。
 * 空查询时按 ArcMD 的 idleResults 顺序：最近展示过的文档（导航历史倒序、不含当前这篇，最多 4 篇，palette.go:962-971 / search.go:857-875）→ 最近用过的命令（带「最近使用」）→ 其余命令 → 其余文档 → 其它库（「切换到 库名」）；
 * 有查询时：文档（标题 → 相对路径模糊打分，fuzzy.go:46-75）→ 命令（标题 / keywords 模糊打分，最近用过的 +12，palette.go:896-913）→ 其它库（标题模糊打分）→ 正文命中（已按标题列出的不再重复）。
 */
export function Palette() {
  const palette = useStore((s) => s.palette);
  if (!palette) return null;
  return <PaletteBody key={palette.seq} initialQuery={palette.query} />;
}

type PaletteRow =
  | { kind: "recent"; note: NoteSummary }
  | { kind: "doc"; note: NoteSummary }
  | { kind: "hit"; hit: SearchHit }
  | { kind: "tagHit"; hit: SearchHit }
  | { kind: "tag"; tag: TagCount }
  | { kind: "tagRename"; tag: string }
  | { kind: "space"; path: string; title: string; hint: string }
  | { kind: "command"; command: CommandItem };

const NO_HITS: SearchHit[] = [];

function PaletteBody({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const notes = useStore((s) => s.notes);
  const tags = useStore((s) => s.tags);
  const recentCommands = useStore((s) => s.recentCommands);
  const recentVaults = useStore((s) => s.recent);
  const vault = useStore((s) => s.vault);
  const spaceNames = useStore((s) => s.spaceNames);
  const spaceIcons = useStore((s) => s.spaceIcons);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // ArcMD 的选中块是一个共享元素：在行之间滑过去（palette.go:1091，
  // 90ms EaseOut、圆角 7、强调色 16%）。这里量出活动行的位置，用 transform 平移。
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      setPill(null);
      return;
    }
    const row = list.querySelector<HTMLElement>(".kn-palette-item.is-active");
    if (!row) {
      setPill(null);
      return;
    }
    setPill({ top: row.offsetTop, height: row.offsetHeight });
  }, [active, query, result, notes]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const q = query.trim();

  // # 开头按标签过滤（ArcMD links.go:226-256）：先出该标签下的文档，再出匹配的标签候选。
  const tagMode = q.startsWith("#");
  const tagName = tagMode ? q.replace(/^#+/, "").trim() : "";

  // 搜索：停手 120 ms 再发请求；期间查询变了就作废这次结果。
  useEffect(() => {
    if (!q || (tagMode && !tagName)) {
      setResult(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const searchQuery = tagMode ? `tag:${tagName}` : q;
    const timer = window.setTimeout(() => {
      void runSearch(searchQuery).then((response) => {
        if (cancelled || response === null) return;
        setResult(response);
        setSearching(false);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [q, tagMode, tagName]);

  // 有查询：ArcMD palette.go:896-913 + fuzzy.go:46-75 —— 文档按「标题 → 相对路径」模糊打分，
  // 分数高的在前（同分保持索引顺序），最多 20 篇。
  const titleMatches = useMemo(() => {
    if (!q || tagMode) return [];
    const scored: { note: NoteSummary; score: number; order: number }[] = [];
    notes.forEach((note, order) => {
      const hit = fuzzyScoreWithHint(q, note.title, note.rel);
      if (hit.ok) scored.push({ note, score: hit.score, order });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.slice(0, 20).map((entry) => entry.note);
  }, [q, tagMode, notes]);

  const commands = useMemo(() => {
    const all = getCommands();
    if (tagMode) return [];
    const rank = new Map(recentCommands.map((id, i) => [id, i]));
    if (!q) {
      // 空查询：最近用过的命令置顶（ArcMD palette.go:972-980 的 idleResults）。
      return [
        ...all.filter((command) => rank.has(command.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)),
        ...all.filter((command) => !rank.has(command.id)),
      ];
    }
    // 有查询：ArcMD palette.go:896-913 —— 标题模糊打分（fuzzy.Score），不中再看 keywords
    // （ScoreWithHint）；最近用过的命令 +12（recentBonus），按分数从高到低、同分保持原顺序。
    const scored: { command: CommandItem; score: number; order: number }[] = [];
    all.forEach((command, order) => {
      let hit = fuzzyScore(q, command.title);
      if (!hit.ok && command.keywords) hit = fuzzyScoreWithHint(q, command.title, command.keywords);
      if (!hit.ok) return;
      scored.push({ command, score: hit.score + (rank.has(command.id) ? FUZZY_RECENT_BONUS : 0), order });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.map((entry) => entry.command);
  }, [q, tagMode, recentCommands]);

  const hits = q ? (result?.hits ?? NO_HITS) : NO_HITS;

  // 其它库：ArcMD palette.go:190-196 给每个非当前空间一条「切换到 名字」，hint 是图标。
  // 最近打开的库（空间坞同一份 recent）里去掉当前库；空查询全列，有查询按标题包含过滤。
  const spaces = useMemo(() => {
    if (tagMode) return [];
    const all = recentVaults
      .filter((path) => !(vault && path.toLowerCase() === vault.toLowerCase()))
      .map((path) => ({
        path,
        title: `切换到 ${spaceDisplayName(path, spaceNames)}`,
        hint: spaceIconEmoji(spaceIcons[path]) ?? "",
      }));
    if (!q) return all;
    // ArcMD palette.go:900-901：非文档动作也按 fuzzy.Score(q, title) 打分排序（同分保持原顺序）。
    const scored: { space: (typeof all)[number]; score: number; order: number }[] = [];
    all.forEach((space, order) => {
      const hit = fuzzyScore(q, space.title);
      if (hit.ok) scored.push({ space, score: hit.score, order });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.map((entry) => entry.space);
  }, [recentVaults, vault, spaceNames, spaceIcons, q, tagMode]);

  const rows = useMemo<PaletteRow[]>(() => {
    const out: PaletteRow[] = [];
    if (tagMode) {
      const needle = tagName.toLowerCase();
      // ArcMD links.go:228-236：输的是一个已存在的标签时，最上面一条是「重命名或合并标签 #…」命令。
      if (tagName && tags.some((tag) => tag.tag.toLowerCase() === needle)) out.push({ kind: "tagRename", tag: tagName });
      if (tagName) for (const hit of hits) out.push({ kind: "tagHit", hit });
      for (const tag of tags) {
        if (tagName) {
          const name = tag.tag.toLowerCase();
          if (name === needle || !name.includes(needle)) continue;
        }
        out.push({ kind: "tag", tag });
      }
      return out.slice(0, MAX_ROWS);
    }
    if (!q) {
      // ArcMD palette.go:962-971 / search.go:857-875：空查询的「最近」是最近展示过的文档
      // （导航历史里倒着取，不含当前这篇），不是按修改时间排的笔记。
      const byPath = new Map(notes.map((note) => [note.path, note]));
      const recent: NoteSummary[] = [];
      for (const path of recentDocPlaces(IDLE_RECENT)) {
        const note = byPath.get(path);
        if (note) recent.push(note);
      }
      const shown = new Set(recent.map((note) => note.path));
      for (const note of recent) out.push({ kind: "recent", note });
      const recentIds = new Set(recentCommands);
      for (const command of commands) {
        // ArcMD idleResults（962-995）：最近用过的命令 hint 末尾带「 · 最近使用」。
        const hint = recentIds.has(command.id)
          ? command.hint
            ? `${command.hint} · 最近使用`
            : "最近使用"
          : command.hint;
        out.push({ kind: "command", command: hint === command.hint ? command : { ...command, hint } });
      }
      for (const note of notes) {
        if (!shown.has(note.path)) out.push({ kind: "doc", note });
      }
      for (const space of spaces) out.push({ kind: "space", ...space });
      return out.slice(0, MAX_ROWS);
    }
    const named = new Set<string>();
    for (const note of titleMatches) {
      out.push({ kind: "doc", note });
      named.add(note.path);
    }
    for (const command of commands) out.push({ kind: "command", command });
    for (const space of spaces) out.push({ kind: "space", ...space });
    for (const hit of hits) {
      if (!named.has(hit.path)) out.push({ kind: "hit", hit });
    }
    return out.slice(0, MAX_ROWS);
  }, [q, tagMode, tagName, notes, titleMatches, commands, hits, tags, recentCommands, spaces]);

  const count = rows.length;
  const activeIndex = Math.min(active, Math.max(0, count - 1));

  useEffect(() => {
    listRef.current
      ?.querySelector(".kn-palette-item.is-active")
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, count]);

  const activate = (index: number): void => {
    const row = rows[index];
    if (!row) return;
    if (row.kind === "hit" || row.kind === "tagHit") {
      const match = row.hit.matches[0];
      const term = match ? match.text.slice(match.start, match.end) : "";
      void openSearchHit(row.hit, term || undefined);
    } else if (row.kind === "tag") {
      // 补全到完整标签，面板留着；下一次查询列出该标签下的文档（ArcMD links.go:246-249）。
      setQuery(`#${row.tag.tag}`);
      setActive(0);
      inputRef.current?.focus();
    } else if (row.kind === "tagRename") {
      // ArcMD links.go:231-234：关面板、开「重命名或合并标签」对话框（不进「最近使用」）。
      closePalette();
      openTagRename(row.tag);
    } else if (row.kind === "space") {
      // ArcMD palette.go:195 switchSpace：关面板切到那个库。
      closePalette();
      void tryOpenVault(row.path);
    } else if (row.kind === "command") {
      closePalette();
      // ArcMD split.go:564-566：从命令面板执行（非危险）命令时记入最近使用。
      rememberCommand(row.command.id);
      row.command.run();
    } else {
      closePalette();
      void openFileAndFocus(row.note.path);
    }
  };

  const dismiss = (): void => {
    closePalette();
    focusEditor();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (count > 0) setActive((activeIndex + 1) % count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (count > 0) setActive((activeIndex - 1 + count) % count);
    } else if (event.key === "Enter") {
      event.preventDefault();
      activate(activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
    }
  };

  return (
    <div
      className="kn-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        className="kn-palette"
        role="dialog"
        aria-label="命令面板"
        onKeyDown={onKeyDown}
      >
        <div className="kn-palette-input">
          <input
            ref={inputRef}
            value={query}
            placeholder={PLACEHOLDER}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
        </div>

        <div className="kn-palette-list" ref={listRef}>
          {pill && (
            <span
              className="kn-palette-pill"
              style={{ transform: `translateY(${pill.top}px)`, height: pill.height }}
            />
          )}
          {rows.map((row, i) => {
            if (row.kind === "tagRename") {
              return (
                <CommandRow key="tagRename" command={{ id: "tag-rename", title: `重命名或合并标签 #${row.tag}…`, keywords: "", group: "命令", run: () => openTagRename(row.tag) }} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
              );
            }
            if (row.kind === "tag") {
              return (
                <TagRow key={`tag:${row.tag.tag}`} tag={row.tag} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
              );
            }
            if (row.kind === "hit" || row.kind === "tagHit") {
              return (
                <HitRow key={`${row.kind}:${row.hit.path}:${i}`} hit={row.hit} kindLabel={row.kind === "tagHit" ? "标签" : "内容"} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
              );
            }
            if (row.kind === "space") {
              return (
                <SpaceRow key={`space:${row.path}`} space={row} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
              );
            }
            if (row.kind === "command") {
              return (
                <CommandRow key={`cmd:${row.command.id}`} command={row.command} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
              );
            }
            return (
              <NoteRow key={`${row.kind}:${row.note.path}`} note={row.note} kindLabel={row.kind === "recent" ? "最近" : "文档"} index={i} activeIndex={activeIndex} onHover={setActive} onActivate={activate} />
            );
          })}
          {count === 0 && <p className="kn-palette-empty">{emptyText(q, searching)}</p>}
        </div>
      </div>
    </div>
  );
}

function emptyText(query: string, searching: boolean): string {
  if (!query) return "库里还没有笔记或命令";
  return searching ? "搜索中…" : "没有找到匹配的文档或命令";
}

interface ItemProps {
  index: number;
  activeIndex: number;
  onHover: (index: number) => void;
  onActivate: (index: number) => void;
}

function NoteRow({
  note,
  kindLabel,
  index,
  activeIndex,
  onHover,
  onActivate,
}: ItemProps & { note: NoteSummary; kindLabel: string }) {
  return (
    <button
      type="button"
      className={`kn-palette-item${index === activeIndex ? " is-active" : ""}`}
      onMouseEnter={() => onHover(index)}
      onClick={() => onActivate(index)}
    >
      <span className="kn-palette-head">
        <span className="kn-palette-kind">{kindLabel}</span>
        <span className="kn-palette-title">{note.title}</span>
        {note.rel.includes("/") && <span className="kn-palette-hint">{note.rel}</span>}
      </span>
    </button>
  );
}

function HitRow({
  hit,
  kindLabel,
  index,
  activeIndex,
  onHover,
  onActivate,
}: ItemProps & { hit: SearchHit; kindLabel: string }) {
  return (
    <button
      type="button"
      className={`kn-palette-item${index === activeIndex ? " is-active" : ""}`}
      onMouseEnter={() => onHover(index)}
      onClick={() => onActivate(index)}
    >
      <span className="kn-palette-head">
        <span className="kn-palette-kind">{kindLabel}</span>
        <span className="kn-palette-title">{hit.title}</span>
        <span className="kn-palette-hint">{hit.rel}</span>
      </span>
      {hit.matches.map((match, i) => (
        <span className="kn-palette-line" key={i}>
          <span className="kn-palette-lineno">{match.line}</span>
          <span className="kn-palette-text">
            {match.text.slice(0, match.start)}
            <mark>{match.text.slice(match.start, match.end)}</mark>
            {match.text.slice(match.end)}
          </span>
        </span>
      ))}
    </button>
  );
}

function TagRow({
  tag,
  index,
  activeIndex,
  onHover,
  onActivate,
}: ItemProps & { tag: TagCount }) {
  return (
    <button
      type="button"
      className={`kn-palette-item${index === activeIndex ? " is-active" : ""}`}
      onMouseEnter={() => onHover(index)}
      onClick={() => onActivate(index)}
    >
      <span className="kn-palette-head">
        <span className="kn-palette-kind">标签</span>
        <span className="kn-palette-title">#{tag.tag}</span>
        <span className="kn-palette-hint">{tag.count} 篇文档</span>
      </span>
    </button>
  );
}

function SpaceRow({
  space,
  index,
  activeIndex,
  onHover,
  onActivate,
}: ItemProps & { space: { path: string; title: string; hint: string } }) {
  return (
    <button
      type="button"
      className={`kn-palette-item${index === activeIndex ? " is-active" : ""}`}
      onMouseEnter={() => onHover(index)}
      onClick={() => onActivate(index)}
    >
      <span className="kn-palette-head">
        <span className="kn-palette-kind">空间</span>
        <span className="kn-palette-title">{space.title}</span>
        {space.hint && <span className="kn-palette-hint">{space.hint}</span>}
      </span>
    </button>
  );
}

function CommandRow({
  command,
  index,
  activeIndex,
  onHover,
  onActivate,
}: ItemProps & { command: CommandItem }) {
  return (
    <button
      type="button"
      className={`kn-palette-item${index === activeIndex ? " is-active" : ""}`}
      onMouseEnter={() => onHover(index)}
      onClick={() => onActivate(index)}
    >
      <span className="kn-palette-head">
        <span className="kn-palette-kind">命令</span>
        <span className="kn-palette-title">{command.title}</span>
        {command.hint && <span className="kn-palette-hint">{command.hint}</span>}
      </span>
    </button>
  );
}

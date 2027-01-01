import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  aiGenerateStream,
  aiGenerateImage,
  aiOrganizeNote,
  applyAiOrganize,
  appendAiChunk,
  appendAiAnswerToDoc,
  cancelAi,
  clearAiChat,
  closeAiPanel,
  createAiPromptTemplate,
  dismissAiOrganize,
  insertAiOutput,
  listAiPromptTemplates,
  openFile,
  openAiSettings,
  patchAiMessage,
  refreshAiContext,
  saveAiAnswerAsNote,
  setAiContextScope,
  setAiMultiTurn,
  setAiRetrieval,
  startAiRound,
  type AiPromptTemplate,
} from "../app/controller";
import { AI_HISTORY_TURNS, type AiContextScope } from "../lib/ai";
import type { AiChatMessage, AiSource } from "../lib/aiChat";
import { ARTIFACT_PROMPTS, splitArtifactSegments } from "../lib/artifacts";
import { CARD_PROMPTS, isCardDeckPending, parseCardDeck } from "../lib/knowledgeCards";
import { KnowledgeCardsCard } from "./KnowledgeCardsCard";
import { useStore } from "../lib/store";
import { AiOrganizeCard } from "./AiOrganizeCard";
import { ArtifactCard } from "./ArtifactCard";
import { Icon } from "./icons";

interface Quick {
  id: string;
  label: string;
  /** 只作用于选中的那段：没选中就禁用，免得模型把整篇都重写一遍。 */
  selectionOnly?: boolean;
  /** 指令后面要不要自动补上「作用于哪里」。 */
  target?: boolean;
  instruction: string;
}

const QUICK: Quick[] = [
  { id: "continue", label: "续写", instruction: "接着往下写，保持同样的语气和风格。" },
  {
    id: "rewrite",
    label: "改写",
    target: true,
    instruction: "把选中的内容改写得更通顺、更简洁，保持原意。",
  },
  { id: "summary", label: "要点", target: true, instruction: "用几条要点总结内容。" },
  {
    id: "polish",
    label: "润色",
    selectionOnly: true,
    instruction: "把选中的内容润色得更自然、更有节奏，不要改变意思。",
  },
  {
    id: "expand",
    label: "扩写",
    selectionOnly: true,
    instruction: "把选中的内容展开写细一点，补充细节和例子。",
  },
];

/** 选了「整篇」之后，快捷指令要明确指向整篇还是选中那段。 */
function withTarget(instruction: string, hasSelection: boolean): string {
  if (hasSelection) return `${instruction}\n（只改标记 [[[ ]]] 里面的这一段，其余内容不要动。）`;
  return `${instruction}\n（作用于整篇笔记。）`;
}

/** 用户消息里的 @ 引用标成一个小标签，和普通文字区分开。 */
function renderAsk(text: string): ReactNode {
  const parts = text.split(/(@\[\[[^\]\n]+\]\])/g);
  if (parts.length <= 1) return text;
  return parts.map((part, index) =>
    part.startsWith("@[[") && part.endsWith("]]") ? (
      <span key={index} className="kn-ai-ref" title="引用的笔记会一起交给模型">
        {part.slice(3, -2)}
      </span>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

/** 回答里的出处标记：`[《标题》]`。 */
const CITE_RE = /\[《([^》\n]{1,80})》\]/g;

function normalizeTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * 回答正文渲染：把 `[《标题》]` 变成能点开的来源。
 *
 * 标题对得上这次真给出去的笔记才可点；对不上（模型自己编的）标成「未核实」，
 * 不假装有出处。
 */
function renderReply(text: string, sources: AiSource[] | undefined): ReactNode {
  const list = sources ?? [];
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(CITE_RE)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    const title = match[1].trim();
    const source = list.find((item) => normalizeTitle(item.title) === normalizeTitle(title));
    nodes.push(
      source ? (
        <button
          key={`cite-${key}`}
          type="button"
          className="kn-ai-cite"
          title={`打开《${source.title}》`}
          onClick={() => openFile(source.path)}
        >
          《{title}》
        </button>
      ) : (
        <span
          key={`cite-${key}`}
          className="kn-ai-cite is-unverified"
          title="这次没有把这篇笔记交给模型，出处无法核对"
        >
          《{title}》
        </span>
      ),
    );
    last = index + match[0].length;
    key += 1;
  }
  if (!nodes.length) return text;
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** 回答正文：普通文字照旧渲染出处，```mindmap / ```svg 围栏换成可预览、可导出的图形卡片；
 * 整套卡片 JSON（`{title, slides:[…]}`）换成可切比例 / 主题 / 导出 PNG 的知识卡片组。 */
function renderReplyBody(text: string, sources: AiSource[] | undefined, streaming: boolean): ReactNode {
  const deck = parseCardDeck(text);
  if (deck) return <KnowledgeCardsCard deck={deck} />;
  if (streaming && isCardDeckPending(text)) {
    return (
      <span className="kn-ai-text kn-cards-pending" aria-live="polite">
        正在整理知识卡片…
      </span>
    );
  }
  const segments = splitArtifactSegments(text, streaming);
  if (!segments.some((segment) => segment.kind === "artifact")) return renderReply(text, sources);
  return segments.map((segment, index) =>
    segment.kind === "artifact" ? (
      <ArtifactCard key={`artifact-${segment.artifact.index}-${index}`} artifact={segment.artifact} />
    ) : (
      <span key={`text-${index}`} className="kn-ai-text">
        {renderReply(segment.content, sources)}
      </span>
    ),
  );
}

interface MentionState {
  /** 「@」在输入框里的下标。 */
  start: number;
  /** 已经敲在 @ 后面的搜索词。 */
  query: string;
  index: number;
}

/**
 * AI 写作面板：右侧一列，按对话排。
 *
 * 三种上下文各走各的路：
 * - 选中了文字：改写、润色这类指令只动那一段，生成后「替换选中」。
 * - 整篇：把当前打开的这一篇给模型（不是整个库），选中了就在整篇里标出来。
 * - 什么都没选：纯提示词，模型按指令现写一段，生成后插到光标处。
 *
 * 对话存在本地：关掉面板、切到别的笔记、重启应用之后，再打开还能接着看、接着问。
 * 输入框里敲 `@` 可以把别的笔记引用进来，跟着这一问一起发给模型。
 */
export function AiPanel() {
  const open = useStore((s) => s.aiPanelOpen);
  const context = useStore((s) => s.aiContext);
  const turns = useStore((s) => s.aiTurns);
  const messages = useStore((s) => s.aiMessages);
  const multiTurn = useStore((s) => s.aiMultiTurn);
  const retrieval = useStore((s) => s.aiRetrieval);
  const ai = useStore((s) => s.ai);
  const notes = useStore((s) => s.notes);
  const hasDoc = useStore((s) => s.docPath !== null);
  const organize = useStore((s) => s.aiOrganize);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"text" | "image" | null>(null);
  const [templates, setTemplates] = useState<AiPromptTemplate[]>([]);
  const [scope, setScope] = useState<AiContextScope>("selection");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [mention, setMention] = useState<MentionState | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  /** 滚到底了才跟着新内容走；用户往上翻看旧回复时不要硬拽回来。 */
  const stick = useRef(true);

  // Esc 关面板：焦点可能在正文里（点过编辑器之后再按 Esc），所以挂在 document 上。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeAiPanel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setInstruction("");
    setMention(null);
    setCopiedId(null);
    stick.current = true;
    setScope(context.scope);
    void listAiPromptTemplates().then(setTemplates);
    // 打开就把焦点放进输入框，接着敲要求即可；恢复的对话直接停到最新一条。
    window.setTimeout(() => {
      inputRef.current?.focus();
      const el = threadRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 30);
    // 只在打开那一刻同步一次范围，之后以面板里的选择为准。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 收起来时只清输入框：消息留在 store 里（也存到了本地），再打开接着聊。
  useEffect(() => {
    if (open) return;
    setInstruction("");
    setMention(null);
    setCopiedId(null);
  }, [open]);

  // 输入框跟着内容长高：写长一点的指令不用在小框里挤。
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [instruction]);

  // 新内容进来时贴底；用户自己往上翻了就停在原处。
  useEffect(() => {
    const el = threadRef.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, organize]);

  if (!open) return null;

  const selection = context.selection.trim();
  const selectionCount = selection.length;
  const articleChars = context.article.trim().length;
  const articleScope = scope === "article" && articleChars > 0;
  /** 正在整理笔记：整理和对话共用「停止」，所以这段时间不接新请求。 */
  const organizing = organize?.phase === "loading";
  /** 生成结果会替换选中的那段（只给选中、且有选中时）。 */
  const insertLabel = scope === "selection" && selectionCount > 0 ? "替换选中" : "插入到光标处";

  const chooseScope = (next: AiContextScope) => {
    setScope(next);
    setAiContextScope(next);
  };

  const onThreadScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  /** 追加一轮「问 + 空的答」，返回答复的 id，流式内容都往这条上补。 */
  const pushRound = (ask: string): number => {
    stick.current = true;
    return startAiRound(ask).replyId;
  };

  const runText = async (raw?: string) => {
    const ask = (raw ?? instruction).trim();
    if (!ask || busy || organizing) return;
    const replyId = pushRound(ask);
    setInstruction("");
    setMention(null);
    setBusy("text");
    try {
      const result = await aiGenerateStream(ask, (chunk) => appendAiChunk(replyId, chunk));
      patchAiMessage(
        replyId,
        result.stopped
          ? { streaming: false, sources: result.sources, stopped: "已停止（保留已生成的部分）" }
          : { streaming: false, sources: result.sources },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      patchAiMessage(
        replyId,
        message.includes("已停止")
          ? { streaming: false, stopped: "已停止（保留已生成的部分）" }
          : { streaming: false, error: message },
      );
    } finally {
      setBusy(null);
      inputRef.current?.focus();
    }
  };

  /** 快捷指令直接开跑：生成结果只是预览，不满意可以重来。 */
  const runQuick = (item: Quick) => {
    if (item.selectionOnly && !selectionCount) return;
    const text =
      articleScope && item.target
        ? withTarget(item.instruction, Boolean(selectionCount))
        : item.instruction;
    void runText(text);
  };

  const runImage = async () => {
    const ask = instruction.trim();
    if (busy || organizing || !hasDoc || !ask) return;
    const replyId = pushRound(ask);
    setInstruction("");
    setMention(null);
    setBusy("image");
    try {
      const rel = await aiGenerateImage(ask, true);
      patchAiMessage(replyId, { streaming: false, content: "", image: rel });
      refreshAiContext();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      patchAiMessage(
        replyId,
        message.includes("已停止")
          ? { streaming: false, stopped: "已停止生成图片" }
          : { streaming: false, error: message },
      );
    } finally {
      setBusy(null);
      inputRef.current?.focus();
    }
  };

  const insert = (text: string) => {
    if (!insertAiOutput(text, true)) return;
    // 插完正文变了：下一轮的上下文重新抓一次，别接着用打开面板时的旧选区。
    refreshAiContext();
  };

  const copy = async (message: AiChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1500);
    } catch {
      // 剪贴板被拒时给个能看懂的提示，不打断对话。
      patchAiMessage(message.id, { error: "复制失败，可以手动选中回复内容" });
    }
  };

  const rerun = () => {
    const lastAsk = [...messages].reverse().find((item) => item.role === "user");
    if (lastAsk) void runText(lastAsk.content);
  };

  /** 输入框里的 @：光标前最后一个 @xxx 当搜索词，弹出可引用的笔记。 */
  const mentionItems = mention
    ? notes
        .filter((note) => note.path !== context.path)
        .filter((note) => {
          const query = mention.query.trim().toLowerCase();
          if (!query) return true;
          return note.title.toLowerCase().includes(query) || note.rel.toLowerCase().includes(query);
        })
        .slice(0, 8)
    : [];

  const changeInstruction = (value: string, caret: number) => {
    setInstruction(value);
    const before = value.slice(0, caret);
    const match = /(?:^|[^\]\w])@([^\s@\[\]]{0,24})$/.exec(before);
    if (!match) {
      setMention(null);
      return;
    }
    setMention({ start: caret - match[1].length - 1, query: match[1], index: 0 });
  };

  const chooseMention = (note: (typeof notes)[number]) => {
    if (!mention) return;
    const token = `@[[${note.title}]] `;
    const end = mention.start + 1 + mention.query.length;
    const next = instruction.slice(0, mention.start) + token + instruction.slice(end);
    const caret = mention.start + token.length;
    setInstruction(next);
    setMention(null);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // 引用选择器开着时，方向键和回车先归它用。
    if (mention && mentionItems.length) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMention({ ...mention, index: (mention.index + 1) % mentionItems.length });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMention({
          ...mention,
          index: (mention.index - 1 + mentionItems.length) % mentionItems.length,
        });
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        chooseMention(mentionItems[mention.index] ?? mentionItems[0]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAiPanel();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    void runText();
  };

  const title = context.title.trim();
  const shortTitle = title.length > 14 ? `${title.slice(0, 14)}…` : title || "当前笔记";
  const contextHint = articleScope
    ? `整篇《${shortTitle}》 ${articleChars} 字${selectionCount ? "，标记了选中那段" : ""}`
    : scope === "article"
      ? "这篇笔记还是空的，先写点东西"
      : selectionCount
        ? `已选 ${selectionCount} 字，将替换`
        : "没有选中，生成内容会插到光标处";

  const empty = messages.length === 0;
  const lastReplyId = [...messages].reverse().find((item) => item.role === "assistant")?.id;

  return (
    <aside
      className="kn-ai-panel"
      aria-labelledby="kn-ai-panel-title"
      data-busy={busy ?? ""}
      onKeyDown={onKeyDown}
    >
      <div className="kn-ai-head">
        <span className="kn-ai-title" id="kn-ai-panel-title">
          <Icon name="sparkles" size={15} />
          AI 写作
        </span>
        <button
          type="button"
          className="kn-ai-model"
          title="AI 设置"
          onClick={() => {
            closeAiPanel();
            openAiSettings();
          }}
        >
          {ai.text.model || "未配置模型"}
        </button>
        <button type="button" className="kn-ai-icon-btn" aria-label="关闭" onClick={closeAiPanel}>
          <Icon name="x" size={14} />
        </button>
      </div>

      <div className="kn-ai-scopes" role="group" aria-label="上下文范围">
        <button
          type="button"
          className={`kn-ai-scope${scope === "selection" ? " is-active" : ""}`}
          onClick={() => chooseScope("selection")}
          title="只把选中的那段交给模型；没选中就是纯提示词"
        >
          只给选中
        </button>
        <button
          type="button"
          className={`kn-ai-scope${scope === "article" ? " is-active" : ""}`}
          disabled={!articleChars}
          onClick={() => chooseScope("article")}
          title="整篇 = 当前打开的这篇笔记。要引用别的笔记，在输入框里输入 @"
        >
          整篇
        </button>
        <span className="kn-ai-context">{contextHint}</span>
      </div>

      <div ref={threadRef} className="kn-ai-thread" onScroll={onThreadScroll} aria-label="对话记录">
        {empty ? (
          <div className="kn-ai-empty">
            <p className="kn-ai-empty-title">想写点什么？</p>
            <p className="kn-ai-empty-text">
              {selectionCount
                ? "选中的这段会被一起交给模型，生成后可以直接替换。输入 @ 可以引用别的笔记。"
                : articleScope
                  ? "整篇 = 当前这篇笔记，可以问它内容、让它统一语气。输入 @ 可以引用别的笔记。"
                  : "直接说要什么，生成的内容可以插到光标处。输入 @ 可以引用别的笔记。"}
            </p>
            <div className="kn-ai-chips">
              {QUICK.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-ai-chip"
                  disabled={Boolean(busy) || organizing || (item.selectionOnly && !selectionCount)}
                  title={item.selectionOnly && !selectionCount ? "先选中要处理的内容" : undefined}
                  onClick={() => runQuick(item)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="kn-ai-chips kn-ai-artifact-chips" aria-label="图形 Artifact">
              {ARTIFACT_PROMPTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-ai-chip kn-ai-artifact-chip"
                  disabled={Boolean(busy) || organizing}
                  title={item.ask}
                  onClick={() => void runText(item.ask)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="kn-ai-chips kn-ai-card-chips" aria-label="知识卡片">
              {CARD_PROMPTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-ai-chip kn-ai-card-chip"
                  disabled={Boolean(busy) || organizing}
                  title={item.ask}
                  onClick={() => void runText(item.ask)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {templates.length > 0 && (
              <div className="kn-ai-templates" aria-label="AI 提示词模板">
                {templates.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    className="kn-ai-chip"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setInstruction(item.prompt);
                      inputRef.current?.focus();
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="kn-ai-msg is-ask">
                {renderAsk(message.content)}
              </div>
            ) : (
              <div
                key={message.id}
                className={`kn-ai-msg is-reply${message.error ? " is-error" : ""}`}
                data-streaming={message.streaming ? "true" : undefined}
              >
                {message.image ? (
                  <p className="kn-ai-output is-image">
                    已配图并插入正文：<span className="kn-ai-asset">{message.image}</span>
                  </p>
                ) : (
                  <div className="kn-ai-output">
                    {renderReplyBody(message.content, message.sources, Boolean(message.streaming))}
                    {message.streaming && <span className="kn-ai-cursor">▍</span>}
                  </div>
                )}
                {message.streaming && !message.content && (
                  <p className="kn-ai-thinking" aria-live="polite">
                    正在{message.image === undefined && busy === "image" ? "画图" : "生成"}…
                  </p>
                )}
                {message.error && <p className="kn-ai-status is-bad">{message.error}</p>}
                {message.stopped && <p className="kn-ai-status">{message.stopped}</p>}
                {!message.streaming && message.sources && message.sources.length > 0 && (
                  <div className="kn-ai-sources" aria-label="参考来源">
                    <span className="kn-ai-sources-label">参考</span>
                    {message.sources.map((source) => (
                      <button
                        key={source.path}
                        type="button"
                        className="kn-ai-source"
                        title={`打开《${source.title}》`}
                        onClick={() => openFile(source.path)}
                      >
                        {source.title}
                      </button>
                    ))}
                  </div>
                )}
                {!message.streaming && !message.image && message.content && (
                  <div className="kn-ai-actions">
                    <button type="button" className="kn-btn is-primary" onClick={() => insert(message.content)}>
                      {insertLabel}
                    </button>
                    <button type="button" className="kn-btn" onClick={() => void copy(message)}>
                      {copiedId === message.id ? "已复制" : "复制"}
                    </button>
                    <button
                      type="button"
                      className="kn-btn"
                      title="把这条回答存成新笔记，放在当前笔记旁边"
                      onClick={() => void saveAiAnswerAsNote(message.content)}
                    >
                      存为笔记
                    </button>
                    {hasDoc && (
                      <button
                        type="button"
                        className="kn-btn"
                        title="追加到当前笔记末尾，出处变成可点的链接"
                        onClick={() => void appendAiAnswerToDoc(message.content)}
                      >
                        追加到本篇
                      </button>
                    )}
                    {message.id === lastReplyId && (
                      <button
                        type="button"
                        className="kn-btn"
                        disabled={Boolean(busy)}
                        title="用上一问重新生成一次"
                        onClick={rerun}
                      >
                        重新生成
                      </button>
                    )}
                  </div>
                )}
              </div>
            ),
          )
        )}
        {organize && (
          <AiOrganizeCard
            state={organize}
            onApply={applyAiOrganize}
            onRetry={() => void aiOrganizeNote()}
            onDismiss={dismissAiOrganize}
          />
        )}
      </div>

      <div className="kn-ai-composer">
        {mention && mentionItems.length > 0 && (
          <div className="kn-ai-mention-list" role="listbox" aria-label="引用笔记">
            {mentionItems.map((note, index) => (
              <button
                key={note.path}
                type="button"
                role="option"
                aria-selected={index === mention.index}
                className={`kn-ai-mention-item${index === mention.index ? " is-active" : ""}`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseMention(note);
                }}
                onMouseEnter={() => setMention((current) => (current ? { ...current, index } : current))}
              >
                <span className="kn-ai-mention-title">{note.title}</span>
                <span className="kn-ai-mention-rel">{note.rel}</span>
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="kn-ai-input"
          rows={2}
          value={instruction}
          placeholder={
            articleScope
              ? "对整篇做什么？例：找出前后矛盾的地方，把语气统一"
              : selectionCount
                ? "怎么改这段？例：更简洁、更正式、扩写这句"
                : "想让 AI 做什么？例：接着往下写一段"
          }
          onChange={(event) =>
            changeInstruction(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onClick={() => setMention(null)}
          spellCheck={false}
        />
        <div className="kn-ai-compose-bar">
          <label className="kn-ai-toggle" title="开着时后面的提问会带上前面几轮，可以接着刚才的话说">
            <input
              type="checkbox"
              checked={multiTurn}
              onChange={(event) => setAiMultiTurn(event.target.checked)}
            />
            <span>多轮对话</span>
          </label>
          <label
            className="kn-ai-toggle"
            title="发送前先在库里找相关笔记，命中片段会一起交给模型（最多 4 篇）"
          >
            <input
              type="checkbox"
              checked={retrieval}
              onChange={(event) => setAiRetrieval(event.target.checked)}
            />
            <span>全库检索</span>
          </label>
          <span className="kn-ai-rounds">
            {multiTurn
              ? turns.length
                ? `已聊 ${Math.ceil(turns.length / 2)} 轮，最多记 ${AI_HISTORY_TURNS} 轮`
                : "这次提问还不带前面的话"
              : "单轮：每次提问都不带前面的内容"}
          </span>
          <button
            type="button"
            className="kn-ai-clear"
            disabled={Boolean(busy) || (turns.length === 0 && messages.length === 0)}
            title="把这个会话清掉（存下来的那份也一起删），下一问当新会话"
            onClick={() => {
              clearAiChat();
              inputRef.current?.focus();
            }}
          >
            清空对话
          </button>
        </div>
        <div className="kn-ai-sendbar">
          <button
            type="button"
            className="kn-btn"
            disabled={Boolean(busy) || organizing || !hasDoc}
            title={
              hasDoc
                ? "让 AI 读整篇笔记，给出摘要、待办和标签，勾选后写回 frontmatter"
                : "先打开一篇笔记"
            }
            onClick={() => void aiOrganizeNote()}
          >
            整理笔记
          </button>
          <button
            type="button"
            className="kn-btn"
            disabled={Boolean(busy) || organizing || !hasDoc || !instruction.trim()}
            title={hasDoc ? "根据描述或选中内容画一张图，存进笔记的 assets/" : "先打开一篇笔记"}
            onClick={() => void runImage()}
          >
            配图
          </button>
          {busy ? (
            <button
              type="button"
              className="kn-btn is-stop"
              title="停下来，已生成的部分保留在页面上"
              onClick={cancelAi}
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              className="kn-btn is-primary"
              disabled={organizing || !instruction.trim()}
              onClick={() => void runText()}
            >
              发送
            </button>
          )}
          <span className="kn-ai-hint">Enter 发送 · Shift+Enter 换行 · @ 引用笔记</span>
        </div>
        <div className="kn-ai-template-row">
          <button
            type="button"
            className="kn-ai-template-add"
            disabled={Boolean(busy)}
            onClick={() => {
              void createAiPromptTemplate().then((item) => {
                if (!item) return;
                setTemplates((current) => [
                  ...current.filter((existing) => existing.name !== item.name),
                  item,
                ]);
                setInstruction(item.prompt);
              });
            }}
          >
            ＋ 模板
          </button>
        </div>
      </div>
    </aside>
  );
}

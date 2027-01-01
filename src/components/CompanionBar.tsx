import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import {
  COMPANION_QUESTION_CHARS,
  COMPANION_QUICK,
  companionCites,
  companionSources,
  splitCompanionCites,
  type CompanionMessage,
  type CompanionSource,
} from "../lib/companion";
import {
  cancelAi,
  companionAskStream,
  openAiSettings,
  saveCompanionNote,
  toast,
} from "../app/controller";
import { useStore } from "../lib/store";

/**
 * 原文引用的 AI 伴读（PLAN §143）。
 *
 * 挂在阅读收件箱的预览列里：顶部是一条可折叠的伴读栏（`.kn-companion`），
 * 快捷提问与自定义提问都流式写进 `ai-stream`；回答里的 `[S#]` 按钮按本地切出的
 * 原文段落验证：能查到的在预览正文里定位并滚动高亮，查不到的标「未核实」。
 * 不碰写作面板的对话历史与状态，也不改预览正文的 DOM 结构（`.milkdown .ProseMirror` 保持原样）。
 */
interface CompanionBarProps {
  title: string;
  url: string;
  siteName: string | null;
  markdown: string;
  sourceKey: string;
  /** 正文预览里的滚动容器（`.kn-reader-preview-body`）。 */
  previewBodyRef: RefObject<HTMLDivElement | null>;
  /** 打开已存笔记（由 ReaderDialog 传 `openFile`）。 */
  onOpenNote: (path: string) => void;
}

let companionSeq = 0;

/** 每条对话的 id 是自增数字（`CompanionMessage.id: number`），用于流式增量定位同一条回复。 */
function nextId(): number {
  companionSeq += 1;
  return companionSeq;
}

export function CompanionBar({
  title,
  url,
  siteName,
  markdown,
  sourceKey,
  previewBodyRef,
  onOpenNote,
}: CompanionBarProps) {
  const ai = useStore((s) => s.ai);
  const [open, setOpen] = useState(true);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<CompanionMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [savedRound, setSavedRound] = useState<number | null>(null);
  const [savingRound, setSavingRound] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [focusedCite, setFocusedCite] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const seqRef = useRef(0);
  const messagesRef = useRef<CompanionMessage[]>([]);
  messagesRef.current = messages;
  const threadRef = useRef<HTMLDivElement>(null);

  const sources = useMemo(() => companionSources(markdown), [markdown]);
  const hasSources = sources.length > 0;
  const configured = Boolean(ai.text.baseUrl.trim() && ai.text.model.trim());

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 换了一篇原文：清空这篇的伴读对话与已存状态；仍在生成的旧回答按序号丢掉增量。
  useEffect(() => {
    setMessages([]);
    setQuestion("");
    setAsking(false);
    setAskError(null);
    setSavedPath(null);
    setSavedRound(null);
    setSavingRound(null);
    setSaveError(null);
    setFocusedCite(null);
    seqRef.current += 1;
  }, [sourceKey]);

  /** 在预览正文里找这段原文：按文本节点定位、滚到可见处并高亮该段。 */
  const focusSource = useCallback(
    (source: CompanionSource) => {
      const body = previewBodyRef.current;
      if (!body) return;
      const needle = source.quote.replace(/\s+/g, " ").trim().slice(0, 48);
      const normalized = (text: string) => text.replace(/\s+/g, " ");
      body.querySelectorAll(".kn-companion-hit").forEach((node) => {
        node.classList.remove("kn-companion-hit");
      });
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      let found: Text | null = null;
      let node = walker.nextNode();
      while (node) {
        if (normalized(node.textContent ?? "").includes(needle)) {
          found = node as Text;
          break;
        }
        node = walker.nextNode();
      }
      if (!found || !found.parentElement) return;
      found.parentElement.classList.add("kn-companion-hit");
      found.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
      setFocusedCite(source.key);
    },
    [previewBodyRef],
  );

  /** 流式提问：先落用户气泡与一条空回复，再把增量写进同一条回复。 */
  const ask = useCallback(
    async (raw: string) => {
      const text = raw.trim().slice(0, COMPANION_QUESTION_CHARS);
      if (!text || asking) return;
      if (!configured) {
        setAskError("还没配置写作模型：到「AI 设置」里填接口地址与模型后再问。");
        return;
      }
      if (!hasSources) {
        setAskError("这条原文没有可引用的正文段落，换个条目或等正文加载完再试。");
        return;
      }
      const history = messagesRef.current;
      const seq = ++seqRef.current;
      const askId = nextId();
      const replyId = nextId();
      setAsking(true);
      setAskError(null);
      setSaveError(null);
      setQuestion("");
      setMessages((prev) => [
        ...prev,
        { id: askId, role: "ask", content: text },
        { id: replyId, role: "reply", content: "", sources: [...sources], streaming: true },
      ]);
      let answer = "";
      const patchReply = (patch: Partial<CompanionMessage>) => {
        setMessages((prev) =>
          prev.map((message) => (message.id === replyId ? { ...message, ...patch } : message)),
        );
      };
      try {
        const result = await companionAskStream(
          { title, url },
          text,
          markdown,
          history,
          (chunk) => {
            if (!aliveRef.current || seqRef.current !== seq) return;
            answer += chunk;
            patchReply({ content: answer });
            const box = threadRef.current;
            if (box) box.scrollTop = box.scrollHeight;
          },
        );
        if (!aliveRef.current || seqRef.current !== seq) return;
        patchReply({
          content: answer,
          streaming: false,
          stopped: result.stopped,
          ...(result.stopped ? { error: "已停止生成。" } : {}),
        });
      } catch (err) {
        if (!aliveRef.current || seqRef.current !== seq) return;
        const reason = err instanceof Error ? err.message : String(err);
        patchReply({
          content: answer,
          streaming: false,
          error: `伴读失败：${reason}`,
        });
        if (!answer) setAskError(`伴读失败：${reason}`);
      } finally {
        if (aliveRef.current && seqRef.current === seq) setAsking(false);
      }
    },
    [asking, configured, hasSources, markdown, title, url],
  );

  const stop = useCallback(() => {
    cancelAi();
  }, []);

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void ask(question);
    },
    [ask, question],
  );

  const saveRound = useCallback(
    async (reply: CompanionMessage) => {
      if (savingRound) return;
      const list = messagesRef.current;
      const index = list.findIndex((m) => m.id === reply.id);
      if (index < 0) return;
      let askMessage: CompanionMessage | undefined;
      for (let i = index - 1; i >= 0; i -= 1) {
        if (list[i].role === "ask") {
          askMessage = list[i];
          break;
        }
      }
      if (!askMessage) return;
      if (!reply.content.trim()) {
        toast("这条回答还没有内容");
        return;
      }
      setSavingRound(reply.id);
      setSaveError(null);
      try {
        const path = await saveCompanionNote({
          title,
          url,
          siteName,
          question: askMessage.content,
          answer: reply.content,
          sources,
        });
        if (!aliveRef.current) return;
        if (!path) {
          setSaveError("保存伴读笔记失败。");
          return;
        }
        setSavedPath(path);
        setSavedRound(reply.id);
      } catch (err) {
        if (!aliveRef.current) return;
        const reason = err instanceof Error ? err.message : String(err);
        setSaveError(`保存伴读笔记失败：${reason}`);
      } finally {
        if (aliveRef.current) setSavingRound(null);
      }
    },
    [savingRound, siteName, sources, title, url],
  );

  const openSavedNote = useCallback(() => {
    if (savedPath) onOpenNote(savedPath);
  }, [onOpenNote, savedPath]);

  const openSettings = useCallback(() => {
    openAiSettings();
  }, []);

  return (
    <section
      className={`kn-companion${open ? "" : " is-collapsed"}`}
      aria-label="AI 伴读"
      data-source-key={sourceKey}
    >
      <div className="kn-companion-head">
        <button
          type="button"
          className="kn-companion-toggle"
          aria-expanded={open}
          aria-label={open ? "收起 AI 伴读" : "展开 AI 伴读"}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="kn-companion-title">AI 伴读</span>
          <span className="kn-companion-badge">原文引用 · {sources.length} 段</span>
          <span className="kn-companion-chevron" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
        </button>
        <div className="kn-companion-head-actions">
          {!configured && (
            <button
              type="button"
              className="kn-companion-settings"
              aria-label="去 AI 设置"
              onClick={openSettings}
            >
              去 AI 设置
            </button>
          )}
          {savedPath && (
            <span className="kn-companion-saved" role="status">
              <span className="kn-companion-saved-label">已存为伴读笔记</span>
              <button
                type="button"
                className="kn-companion-open-saved"
                aria-label="打开已存伴读笔记"
                onClick={openSavedNote}
              >
                打开笔记
              </button>
            </span>
          )}
        </div>
      </div>

      {open && (
        <div className="kn-companion-body">
          <p className="kn-companion-hint" role="status" aria-label="伴读状态">
            {configured
              ? "回答里会用 [S#] 标出原文段落，点编号跳到上方正文里的对应位置。"
              : "还没配置写作模型：伴读复用「AI 设置」里的写作模型接口与密钥。"}
          </p>

          {askError && (
            <p className="kn-dialog-error kn-companion-error" role="alert">
              {askError}
            </p>
          )}

          <div className="kn-companion-quick" role="group" aria-label="快捷提问">
            {COMPANION_QUICK.map((quick) => (
              <button
                key={quick.id}
                type="button"
                className="kn-companion-quick-btn"
                aria-label={`快捷提问：${quick.label}`}
                disabled={asking}
                onClick={() => void ask(quick.ask)}
              >
                {quick.label}
              </button>
            ))}
          </div>

          <form className="kn-companion-form" onSubmit={onSubmit}>
            <textarea
              className="kn-dialog-input kn-companion-input"
              aria-label="向伴读提问"
              placeholder="就这篇原文问点什么…（Enter 发送，Shift+Enter 换行）"
              rows={2}
              value={question}
              maxLength={COMPANION_QUESTION_CHARS}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void ask(question);
                }
              }}
            />
            {asking ? (
              <button
                type="button"
                className="kn-btn kn-companion-stop"
                aria-label="停止伴读回答"
                onClick={stop}
              >
                停止
              </button>
            ) : (
              <button
                type="submit"
                className="kn-btn is-primary kn-companion-ask"
                aria-label="发送伴读提问"
                disabled={!question.trim()}
              >
                提问
              </button>
            )}
          </form>

          {messages.length > 0 && (
            <div
              className="kn-companion-thread"
              ref={threadRef}
              aria-label="伴读对话"
              role="log"
              aria-live="polite"
            >
              {messages.map((message, index) => {
                const isLast = index === messages.length - 1 && message.role === "reply";
                const roundSaved = isLast && savedRound === message.id;
                return (
                  <div
                    key={message.id}
                    className={`kn-companion-msg kn-companion-${message.role}${
                      message.streaming ? " is-streaming" : ""
                    }${message.error ? " is-error" : ""}`}
                    data-message-id={message.id}
                    data-role={message.role}
                  >
                    <div className="kn-companion-who">{message.role === "ask" ? "我" : "伴读"}</div>
                    {message.role === "reply" ? (
                      <AnswerBody
                        content={message.content}
                        sources={message.sources ?? sources}
                        focusedCite={focusedCite}
                        onFocusSource={focusSource}
                        streaming={Boolean(message.streaming)}
                      />
                    ) : (
                      <div className="kn-companion-text">{message.content}</div>
                    )}
                    {message.error && (
                      <div className="kn-companion-msg-error" role="status">
                        {message.error}
                      </div>
                    )}
                    {roundSaved && (
                      <div className="kn-companion-round-saved" role="status">
                        已存为伴读笔记
                      </div>
                    )}
                    {isLast && !message.streaming && message.content.trim() && (
                      <div className="kn-companion-round-actions">
                        <button
                          type="button"
                          className="kn-companion-save"
                          aria-label="存为伴读笔记"
                          disabled={savingRound === message.id}
                          onClick={() => void saveRound(message)}
                        >
                          {savingRound === message.id ? "保存中…" : "存为笔记"}
                        </button>
                        {savedRound === message.id && savedPath && (
                          <button
                            type="button"
                            className="kn-companion-open-saved"
                            aria-label="打开已存伴读笔记"
                            onClick={openSavedNote}
                          >
                            打开笔记
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {saveError && (
            <p className="kn-dialog-error kn-companion-error" role="alert">
              {saveError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** 一段回答：把正文与 `[S#]` 引用按钮交错排开，点已验证的编号定位原文段落。 */
function AnswerBody({
  content,
  sources,
  focusedCite,
  onFocusSource,
  streaming,
}: {
  content: string;
  sources: readonly CompanionSource[];
  focusedCite: string | null;
  onFocusSource: (source: CompanionSource) => void;
  streaming: boolean;
}) {
  const segments = useMemo(() => splitCompanionCites(content, sources), [content, sources]);
  const cites = useMemo(() => companionCites(content, sources), [content, sources]);
  if (!content) {
    return (
      <div className="kn-companion-text kn-companion-waiting">
        {streaming ? "正在读原文并组织回答…" : "（没有返回内容）"}
      </div>
    );
  }
  return (
    <div className="kn-companion-text kn-companion-answer">
      {segments.map((segment, index) => {
        if (segment.kind === "text") {
          return <span key={`t-${index}`}>{segment.text}</span>;
        }
        const source = sources.find((candidate) => candidate.key === segment.key);
        const verified = Boolean(source) && segment.verified;
        const focused = focusedCite === segment.key;
        return (
          <button
            key={`c-${index}`}
            type="button"
            className={`kn-companion-cite${verified ? "" : " is-unverified"}${
              focused ? " is-focused" : ""
            }`}
            aria-label={
              verified
                ? `原文引用 ${segment.key}，跳到正文对应段落`
                : `未核实引用 ${segment.key}，原文段落里找不到这个编号`
            }
            title={
              verified
                ? `原文段落 ${segment.key}`
                : "未核实：原文段落里找不到这个编号"
            }
            disabled={!verified}
            onClick={() => {
              if (source && verified) onFocusSource(source);
            }}
          >
            {segment.key}
          </button>
        );
      })}
      {cites.length === 0 && (
        <span className="kn-companion-nocite">（这条回答没有引用原文段落）</span>
      )}
    </div>
  );
}

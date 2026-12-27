import { useEffect, useRef, useState } from "react";
import {
  closeAiSettings,
  fetchAiModels,
  setAiSettings,
  testAiConnection,
} from "../app/controller";
import {
  AI_PRESETS,
  FREE_TRANSLATE_ENGINES,
  applyAiPreset,
  type AiEndpoint,
  type AiSecrets,
  type AiSettings,
  type TranslateEngineId,
} from "../lib/ai";
import type { AiModel } from "../lib/bridge";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/** 两类模型：写作（对话/续写）和生图，各配各的地址、密钥、模型。 */
type AiKind = "text" | "image";

const KIND_LABEL: Record<AiKind, string> = {
  text: "写作模型",
  image: "生图模型",
};

/** 下拉列表里一行写什么：服务给的显示名和上下文容量都有才写，跟 id 一样就没必要重复。 */
function modelLabel(model: AiModel): string {
  const parts: string[] = [];
  if (model.displayName && model.displayName !== model.id) parts.push(model.displayName);
  if (model.contextWindow) parts.push(`上下文 ${Math.round(model.contextWindow / 1000)}k`);
  return parts.join(" · ");
}

/**
 * AI 设置：写作模型和生图模型分两类配置。
 *
 * 表单是本地状态，点「保存」才写进设置文件——每敲一个字就写盘没必要，
 * 也容易把半截地址存进去。「测试连接」用的是表单里当前的值，不用先保存。
 */
export function AiSettingsDialog() {
  const open = useStore((s) => s.aiSettingsOpen);
  const saved = useStore((s) => s.ai);
  const savedSecrets = useStore((s) => s.aiSecrets);
  const panelRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<AiSettings>(saved);
  const [keys, setKeys] = useState<AiSecrets>(savedSecrets);
  const [shownKey, setShownKey] = useState<AiKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<Record<AiKind, AiModel[]>>({ text: [], image: [] });
  const [pulling, setPulling] = useState<AiKind | null>(null);
  const working = busy || pulling !== null;

  useEffect(() => {
    if (!open) return;
    setForm(saved);
    setKeys(savedSecrets);
    setTested(null);
    setShownKey(null);
    setModels({ text: [], image: [] });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeAiSettings();
    };
    document.addEventListener("keydown", onKeyDown, true);
    panelRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
    // 只在打开的那一下同步表单，之后跟着用户输入走。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const patchEndpoint = (kind: AiKind, part: Partial<AiEndpoint>) =>
    setForm((prev) => ({ ...prev, [kind]: { ...prev[kind], ...part } }));

  const patchKey = (kind: AiKind, value: string) => {
    setKeys((prev) => ({ ...prev, [kind]: value }));
    setTested(null);
  };

  const usePreset = (id: string) => {
    const preset = AI_PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setForm((prev) => applyAiPreset(prev, preset));
    setTested(null);
  };

  /** 测试连接只测写作模型：生图接口没有便宜的「回一句话」可试。 */
  const test = async () => {
    setBusy(true);
    setTested(null);
    try {
      const reply = await testAiConnection(form.text, keys.text);
      setTested({ ok: true, text: `通了，模型回了「${reply.slice(0, 24)}」` });
    } catch (err) {
      setTested({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  /** 问服务自己有哪些模型；拉不到不算错，提示手动填就行。 */
  const pull = async (kind: AiKind) => {
    setPulling(kind);
    setTested(null);
    try {
      const list = await fetchAiModels(form[kind], keys[kind]);
      setModels((prev) => ({ ...prev, [kind]: list }));
      setTested(
        list.length > 0
          ? { ok: true, text: `拉到了 ${list.length} 个模型` }
          : { ok: false, text: "服务没有列出模型（有的网关只开生成接口），模型名手动填就行" },
      );
    } catch (err) {
      setModels((prev) => ({ ...prev, [kind]: [] }));
      setTested({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setPulling(null);
    }
  };

  const save = async () => {
    // 保存前把空白和 `https://aixoras.com` 这种没有 /v1 的地址拦一下：
    // 地址不对时生成只会在面板里报一句「接口地址或模型名不对」，用户很难对上原因。
    const cleaned: AiSettings = {
      text: { baseUrl: form.text.baseUrl.trim(), model: form.text.model.trim() },
      image: { baseUrl: form.image.baseUrl.trim(), model: form.image.model.trim() },
      translateEngine: form.translateEngine,
    };
    for (const kind of ["text", "image"] as const) {
      const { baseUrl, model } = cleaned[kind];
      if (model && !baseUrl) {
        setTested({ ok: false, text: `${KIND_LABEL[kind]}填了模型名，还没填接口地址` });
        return;
      }
      if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
        setTested({ ok: false, text: `${KIND_LABEL[kind]}的接口地址要以 http:// 或 https:// 开头` });
        return;
      }
    }
    setBusy(true);
    setTested(null);
    try {
      await setAiSettings(cleaned, { text: keys.text.trim(), image: keys.image.trim() });
      closeAiSettings();
    } catch (err) {
      setTested({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const endpointSection = (kind: AiKind) => {
    const endpoint = form[kind];
    const listId = `kn-ai-models-${kind}`;
    return (
      <div className="kn-ai-section" data-kind={kind} key={kind}>
        <p className="kn-ai-label kn-ai-group">{KIND_LABEL[kind]}</p>
        <label className="kn-ai-field">
          <span className="kn-ai-label">接口地址</span>
          <input
            className="kn-dialog-input"
            value={endpoint.baseUrl}
            onChange={(event) => {
              patchEndpoint(kind, { baseUrl: event.target.value });
              setTested(null);
            }}
            placeholder="https://api.openai.com/v1"
            spellCheck={false}
            autoComplete="off"
          />
        </label>

        <label className="kn-ai-field">
          <span className="kn-ai-label">密钥</span>
          <span className="kn-ai-key">
            <input
              className="kn-dialog-input"
              type={shownKey === kind ? "text" : "password"}
              value={keys[kind]}
              onChange={(event) => patchKey(kind, event.target.value)}
              placeholder="sk-…（本地服务可以留空）"
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="button"
              className="kn-icon-btn"
              aria-label={shownKey === kind ? "隐藏密钥" : "显示密钥"}
              title={shownKey === kind ? "隐藏密钥" : "显示密钥"}
              onClick={() => setShownKey((value) => (value === kind ? null : kind))}
            >
              <Icon name="eye" />
            </button>
          </span>
        </label>

        <label className="kn-ai-field">
          <span className="kn-ai-label">模型</span>
          <input
            className="kn-dialog-input"
            value={endpoint.model}
            onChange={(event) => {
              patchEndpoint(kind, { model: event.target.value });
              setTested(null);
            }}
            placeholder={kind === "text" ? "gpt-4o-mini" : "gpt-image-1（留空表示不配图）"}
            spellCheck={false}
            autoComplete="off"
            list={listId}
          />
        </label>

        <div className="kn-ai-models-bar">
          <button
            type="button"
            className="kn-btn"
            onClick={() => void pull(kind)}
            disabled={working}
          >
            {pulling === kind ? "正在拉取…" : "拉取模型"}
          </button>
          <span className="kn-ai-models-hint">
            {models[kind].length > 0
              ? `已拉取 ${models[kind].length} 个，点模型输入框从列表里选`
              : "从服务拉一遍可用模型；拉不到就直接填 id。地址一般以 /v1 结尾，模型名要和 /models 返回的一致"}
          </span>
        </div>
        <datalist id={listId}>
          {models[kind].map((model) => (
            <option key={model.id} value={model.id} label={modelLabel(model)} />
          ))}
        </datalist>
      </div>
    );
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeAiSettings();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-ai-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-ai-title"
      >
        <h2 id="kn-ai-title" className="kn-dialog-title">
          AI 设置
        </h2>
        <button
          type="button"
          className="kn-icon-btn kn-appearance-close"
          aria-label="关闭"
          onClick={closeAiSettings}
        >
          <Icon name="x" />
        </button>

        {/* 两类配置加起来比较高：中间这截自己滚，测试和保存按钮始终留在窗口里。 */}
        <div className="kn-ai-body">
          <div className="kn-ai-section">
            <p className="kn-ai-label" id="kn-ai-preset">
              服务
            </p>
            <div className="kn-ai-presets" role="group" aria-labelledby="kn-ai-preset">
              {AI_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`kn-ai-preset${
                    form.text.baseUrl === preset.baseUrl && preset.baseUrl ? " is-active" : ""
                  }`}
                  onClick={() => usePreset(preset.id)}
                  title={preset.note ?? preset.baseUrl}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {endpointSection("text")}
          {endpointSection("image")}

          <div className="kn-ai-section" data-kind="translate">
            <p className="kn-ai-label kn-ai-group">翻译引擎</p>
            <label className="kn-ai-field">
              <span className="kn-ai-label">双语对照与划词翻译使用</span>
              <select
                id="kn-ai-translate-engine"
                className="kn-dialog-input"
                aria-label="翻译引擎"
                value={form.translateEngine}
                onChange={(event) => {
                  setForm((prev) => ({
                    ...prev,
                    translateEngine: event.target.value as TranslateEngineId,
                  }));
                  setTested(null);
                }}
              >
                {FREE_TRANSLATE_ENGINES.map((engine) => (
                  <option key={engine.id} value={engine.id}>
                    {engine.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="kn-ai-note">
              默认沿用「写作模型」。选「免费翻译」后，段落双语对照与划词翻译改走内置免费端点：先试首选引擎，
              失败时自动换下一个；某个端点连续失败会冷却 300 秒。免费端点会把要翻译的文字发到对应服务商，不需要密钥。
            </p>
          </div>

          <p className="kn-ai-note">
            两类模型各用各的地址、密钥和模型：写作模型负责生成文字，生图模型只管「配图」。密钥保存在
            Windows 凭据库中，不写入库文件或应用设置。任何 OpenAI 兼容的接口都能用（DeepSeek、通义、
            Moonshot、本地 Ollama 等）；接口地址写完整的 /chat/completions 也行，「拉取模型」会自己找到
            /models。生图模型留空就是不配图。
          </p>
        </div>

        <div className="kn-ai-test" aria-live="polite">
          {busy && <span className="kn-ai-test-text">正在连接…</span>}
          {!busy && pulling && <span className="kn-ai-test-text">正在问服务要模型列表…</span>}
          {!busy && !pulling && tested && (
            <span className={`kn-ai-test-text${tested.ok ? " is-ok" : " is-bad"}`}>
              {tested.text}
            </span>
          )}
        </div>

        <div className="kn-dialog-actions">
          <button
            type="button"
            className="kn-btn"
            onClick={() => void test()}
            disabled={working}
          >
            测试写作连接
          </button>
          <span className="kn-ai-actions-gap" />
          <button type="button" className="kn-btn" onClick={closeAiSettings}>
            取消
          </button>
          <button type="button" className="kn-btn is-primary" onClick={() => void save()} disabled={working}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

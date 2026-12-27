import { useEffect, useRef, useState } from "react";
import {
  closeAgentSettings,
  refreshAgentStatus,
  setAgentSettings,
} from "../app/controller";
import { DEFAULT_AGENT } from "../lib/agent";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * Agent 设置：只配置「怎么起 Agent」（ACP 子进程命令）；模型、密钥全在用户自己的
 * DeepSeek Harness profile 里，KN 不碰、也不存。
 */
export function AgentSettingsDialog() {
  const open = useStore((s) => s.agentSettingsOpen);
  const saved = useStore((s) => s.agent);
  const status = useStore((s) => s.agentStatus);
  const [command, setCommand] = useState(saved.command);
  const [saving, setSaving] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setCommand(saved.command);
    void refreshAgentStatus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAgentSettings();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // 只在打开那一刻同步表单；之后以面板里的编辑为准。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const save = async () => {
    setSaving(true);
    try {
      await setAgentSettings({ command });
    } finally {
      setSaving(false);
      closeAgentSettings();
    }
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeAgentSettings();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-ai-dialog kn-agent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-agent-title"
      >
        <h2 id="kn-agent-title" className="kn-dialog-title">
          Agent 设置
        </h2>
        <button
          type="button"
          className="kn-icon-btn kn-appearance-close"
          aria-label="关闭"
          onClick={closeAgentSettings}
        >
          <Icon name="x" />
        </button>

        <div className="kn-ai-body">
          <div className="kn-ai-section">
            <label className="kn-ai-field">
              <span className="kn-ai-label">启动命令（Agent Client Protocol over stdio）</span>
              <input
                className="kn-dialog-input kn-agent-command-input"
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                placeholder={DEFAULT_AGENT.command}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <p className="kn-ai-note">
              默认使用本机已经装好的 DeepSeek Harness：
              <code>{DEFAULT_AGENT.command}</code>。它在仓库根目录下按 ACP 协议对话；
              模型与密钥由你自己的 Harness 配置 / profile 管理，不写进 KN 的设置。
              第一次发消息、或换了库/改了命令之后，会自动重启进程。
            </p>
            {status?.command && (
              <p className="kn-ai-test-text">
                当前进程：{status.command}
                {status.alive ? "（已连接）" : "（未运行）"}
                {status.cwd ? `，工作目录 ${status.cwd}` : ""}
              </p>
            )}
          </div>
        </div>

        <div className="kn-dialog-actions">
          <button type="button" className="kn-btn" onClick={() => setCommand(DEFAULT_AGENT.command)}>
            恢复默认
          </button>
          <span className="kn-ai-actions-gap" />
          <button type="button" className="kn-btn" onClick={closeAgentSettings}>
            取消
          </button>
          <button
            type="button"
            className="kn-btn is-primary"
            onClick={() => void save()}
            disabled={saving}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

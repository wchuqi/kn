import { openAiPanel } from "../app/controller";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

/**
 * 选中文字后浮出的小按钮：点一下就以这段文字为上下文打开 AI 面板。
 *
 * 用 `onMouseDown` 的 preventDefault 保住编辑器里的选区——不然按下按钮的瞬间
 * 焦点就走了，选区没了，面板拿到的上下文是空的。
 */
export function SelectionAiButton() {
  const selection = useStore((s) => s.aiSelection);
  const panelOpen = useStore((s) => s.aiPanelOpen);
  const settingsOpen = useStore((s) => s.aiSettingsOpen);
  const inMemory = useStore((s) => s.memoryMode !== "none");
  if (!selection || panelOpen || settingsOpen || inMemory) return null;

  const width = 64;
  const gap = 8;
  const maxLeft = window.innerWidth - width - gap;
  // 默认贴在选区右端，避开 Crepe 浮在选区正上方的格式化工具条。
  let left = selection.right + gap;
  let top = selection.top - 6;
  if (left > maxLeft) {
    left = selection.left - width - gap;
    if (left < gap) {
      // 两边都放不下：放到选区下面。
      left = Math.min(Math.max(gap, selection.left), maxLeft);
      top = selection.bottom + gap;
    }
  }

  return (
    <button
      type="button"
      className="kn-ai-selection"
      style={{ left, top }}
      title="用选中的文字调用 AI（Ctrl+J）"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openAiPanel()}
    >
      <Icon name="sparkles" size={13} />
      AI
    </button>
  );
}

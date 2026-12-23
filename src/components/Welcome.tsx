import { pickAndCreateVault, pickAndOpenVault, tryOpenVault } from "../app/controller";
import { basename } from "../lib/paths";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

export function Welcome() {
  const phase = useStore((s) => s.phase);
  const error = useStore((s) => s.error);
  const recent = useStore((s) => s.recent);

  return (
    <div className="kn-welcome">
      <div className="kn-welcome-card">
        <div className="kn-welcome-mark">
          <Icon name="library" size={28} />
        </div>
        <h1 className="kn-welcome-title">KN</h1>
        <p className="kn-welcome-sub">本地 Markdown 知识库</p>

        {phase === "boot" ? (
          <p className="kn-welcome-note">正在启动…</p>
        ) : (
          <>
            {error && (
              <p className="kn-welcome-error" role="alert">
                {error}
              </p>
            )}
            <div className="kn-welcome-actions">
              <button
                type="button"
                className="kn-btn is-primary"
                onClick={() => void pickAndOpenVault()}
              >
                打开库…
              </button>
              <button
                type="button"
                className="kn-btn"
                onClick={() => void pickAndCreateVault()}
              >
                新建库…
              </button>
            </div>
            <section className="kn-welcome-guide" aria-labelledby="kn-welcome-guide-title">
              <h2 id="kn-welcome-guide-title">开始使用</h2>
              <ul>
                <li><b>开始写作</b><span>打开库后按 Ctrl+N 新建笔记，也可以直接在空白编辑区输入。</span></li>
                <li><b>找笔记</b><span>Ctrl+O 快速切换，Ctrl+Shift+F 搜索正文和标签。</span></li>
                <li><b>连接知识</b><span>输入 [[笔记名]] 创建双链，输入 #标签 归类内容。</span></li>
                <li><b>整理与复习</b><span>写作区左侧的大纲可跳转标题，右侧面板查看反向链接；记忆面板安排复习。</span></li>
                <li><b>AI 写作</b><span>Ctrl+J 打开助手；模型可在「更多 → AI 设置」中配置。</span></li>
              </ul>
            </section>
            {recent.length > 0 && (
              <div className="kn-welcome-recent">
                <p className="kn-welcome-recent-title">最近打开</p>
                <ul>
                  {recent.map((path) => (
                    <li key={path}>
                      <button
                        type="button"
                        onClick={() => void tryOpenVault(path)}
                        title={path}
                      >
                        <Icon name="library" size={15} />
                        <span className="kn-welcome-recent-name">
                          {basename(path)}
                        </span>
                        <span className="kn-welcome-recent-path">{path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

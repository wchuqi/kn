import { useMemo, useState } from "react";
import { exportArtifact } from "../app/controller";
import { artifactKindLabel, artifactSvg, type Artifact } from "../lib/artifacts";

/**
 * AI 回复里的图形 Artifact 卡片：思维导图 / SVG 图解。
 *
 * 预览用清洗后的静态 SVG（思维导图现算，SVG 先去掉脚本与事件属性）；
 * 生成中先显示半成品，闭合后才能导出到库里的「图形/」目录。
 */
export function ArtifactCard({ artifact }: { artifact: Artifact }) {
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const svg = useMemo(() => artifactSvg(artifact), [artifact.code, artifact.kind]);
  const label = artifactKindLabel(artifact.kind);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板被拒时不打断对话，用户还能手动选中代码。
    }
  };

  const doExport = async () => {
    if (exporting || !artifact.closed) return;
    setExporting(true);
    try {
      await exportArtifact(artifact);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className={`kn-artifact${artifact.closed ? "" : " is-streaming"}`}
      data-kind={artifact.kind}
      data-artifact-index={artifact.index}
    >
      <div className="kn-artifact-head">
        <span className="kn-artifact-kind">{label}</span>
        <span className="kn-artifact-title">{artifact.title}</span>
        {!artifact.closed && <span className="kn-artifact-status">生成中…</span>}
        <span className="kn-artifact-actions">
          <button type="button" className="kn-btn kn-artifact-copy" onClick={() => void copy()}>
            {copied ? "已复制" : "复制代码"}
          </button>
          <button
            type="button"
            className="kn-btn kn-artifact-export"
            disabled={!artifact.closed || exporting}
            title="导出到库里的「图形/」目录"
            onClick={() => void doExport()}
          >
            {exporting ? "导出中…" : "导出 SVG"}
          </button>
        </span>
      </div>
      {svg ? (
        <div
          className="kn-artifact-preview"
          aria-label={`${label}预览`}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <p className="kn-artifact-empty">{artifact.closed ? "这张图暂时无法渲染。" : "正在生成图形…"}</p>
      )}
    </div>
  );
}

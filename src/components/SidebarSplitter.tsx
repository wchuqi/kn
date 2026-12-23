import { useRef } from "react";
import { resetSidebarWidth, setSidebarWidth } from "../app/controller";
import { useStore } from "../lib/store";

const STEP = 10;
const MIN = 180;
const MAX = 520;

/** 侧栏和编辑区之间的分隔条：拖动改宽度，双击恢复默认，方向键微调。 */
export function SidebarSplitter() {
  const width = useStore((s) => s.sidebarWidth);
  const drag = useRef<{ x: number; width: number } | null>(null);

  return (
    <div
      className="kn-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧栏宽度"
      aria-valuenow={width}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start) setSidebarWidth(start.width + event.clientX - start.x);
      }}
      onPointerUp={(event) => {
        drag.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onDoubleClick={resetSidebarWidth}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          setSidebarWidth(width - STEP);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          setSidebarWidth(width + STEP);
        }
      }}
    />
  );
}

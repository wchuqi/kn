import { getCurrentWindow } from "@tauri-apps/api/window";
import { useStore } from "../lib/store";

/**
 * 无边框窗口没有系统自带的缩放边框，这里在窗口四周铺一圈看不见的拖拽条，
 * 拖动时交给 Tauri 走系统级的缩放。最大化时不需要。
 */
const DIRECTIONS = [
  "North",
  "East",
  "South",
  "West",
  "NorthEast",
  "SouthEast",
  "SouthWest",
  "NorthWest",
] as const;

export function ResizeHandles() {
  const maximized = useStore((s) => s.maximized);
  if (maximized) return null;

  return (
    <div className="kn-resize" aria-hidden="true">
      {DIRECTIONS.map((direction) => (
        <div
          key={direction}
          className={`kn-resize-${direction}`}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            void getCurrentWindow().startResizeDragging(direction);
          }}
        />
      ))}
    </div>
  );
}

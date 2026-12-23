import { useEffect, useRef, useState } from "react";
import {
  PAGE_ZOOM_MAX,
  PAGE_ZOOM_MIN,
  setPageZoom,
  zoomBy,
} from "../app/controller";
import { useStore } from "../lib/store";

/** ArcMD pagezoom.go:14 的五个预设档：75% / 100% / 125% / 150% / 200%。 */
export const PAGE_ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2];

/**
 * 编辑区右上角的页面缩放百分比胶囊（ArcMD pagezoom.go:153-177 pageZoomButton）。
 * 只在缩放不等于 100% 时出现；点开的是 pageZoomMenu（pagezoom.go:123-151）：
 * 放大页面 / 缩小页面 / 重置为 100% / 分隔线 / 五个预设（当前档打勾）。
 */
export function PageZoomPill() {
  const pageZoom = useStore((s) => s.pageZoom);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pct = Math.round(pageZoom * 100);

  // 点菜单外面或按 Esc 收起（和标题栏菜单同法）。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // 回到 100% 时胶囊整个消失（ArcMD showPageZoomButton：100% 隐藏），菜单也一起收起。
  useEffect(() => {
    if (pageZoom === 1) setOpen(false);
  }, [pageZoom]);

  if (pageZoom === 1) return null;

  return (
    <div className="kn-zoom-pill-anchor" ref={rootRef}>
      <button
        type="button"
        className="kn-zoom-pill"
        aria-label="页面缩放"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`页面缩放：${pct}%`}
        onClick={() => setOpen((value) => !value)}
      >
        {pct}%
      </button>
      {open && (
        <div className="kn-menu kn-zoom-pop" role="menu" aria-label="页面缩放">
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item"
            disabled={pageZoom >= PAGE_ZOOM_MAX}
            onClick={() => {
              zoomBy(1);
              setOpen(false);
            }}
          >
            <span className="kn-menu-check" aria-hidden />
            放大页面
          </button>
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item"
            disabled={pageZoom <= PAGE_ZOOM_MIN}
            onClick={() => {
              zoomBy(-1);
              setOpen(false);
            }}
          >
            <span className="kn-menu-check" aria-hidden />
            缩小页面
          </button>
          <button
            type="button"
            role="menuitem"
            className="kn-menu-item"
            disabled={pageZoom === 1}
            onClick={() => {
              setPageZoom(1);
              setOpen(false);
            }}
          >
            <span className="kn-menu-check" aria-hidden />
            重置为 100%
          </button>
          <div className="kn-menu-sep" role="separator" />
          {PAGE_ZOOM_PRESETS.map((preset) => {
            const presetPct = Math.round(preset * 100);
            const checked = pct === presetPct;
            return (
              <button
                key={preset}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                data-zoom-pct={presetPct}
                className="kn-menu-item"
                onClick={() => {
                  setPageZoom(preset);
                  setOpen(false);
                }}
              >
                <span className="kn-menu-check" aria-hidden>
                  {checked ? "✓" : ""}
                </span>
                {presetPct}%
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

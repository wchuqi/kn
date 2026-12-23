import { useEffect, useRef } from "react";
import { closeAppearance, setAccent, setDocStyle, setGlass, setSpace, setThemeMode } from "../app/controller";
import { SPACE_PRESETS, addSpaceColor, removeSpaceColor } from "../lib/spaceTheme";
import {
  DEFAULT_DOC_STYLE,
  DOC_PAPERS,
  DOC_STYLE_LIMITS,
  DOC_STYLE_PRESETS,
  TABLE_ALIGNS,
} from "../lib/docStyle";
import { useStore } from "../lib/store";
import { ACCENTS, THEME_MODES, type Accent, type ThemeMode } from "../lib/theme";
import { Icon, type IconName } from "./icons";

const MODE_ICON: Record<ThemeMode, IconName> = {
  system: "monitor",
  light: "sun",
  dark: "moon",
};

/** 空间色板的预览：没有颜色时给一块斜纹（表示「不洗染」），有颜色就照渐变排。 */
function swatchBackground(colors: string[]): string {
  if (colors.length === 0) {
    return "repeating-linear-gradient(45deg, #cfcfcf 0 5px, #f5f5f5 5px 10px)";
  }
  if (colors.length === 1) return colors[0];
  return `linear-gradient(180deg, ${colors.join(", ")})`;
}

function sameColors(a: string[], b: string[]): boolean {
  // 预设表里的颜色按可读性写成大写，设置里存的是小写，比对时统一小写。
  return (
    a.length === b.length &&
    a.every((color, index) => color.toLowerCase() === (b[index] ?? "").toLowerCase())
  );
}

/** 在一组单选项里按方向键移动焦点并选中。 */
function moveInGroup(
  event: React.KeyboardEvent<HTMLElement>,
  ids: readonly string[],
  current: string,
  select: (id: never) => void,
): void {
  const step =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (step === 0) return;
  event.preventDefault();
  const index = ids.indexOf(current);
  const next = ids[(index + step + ids.length) % ids.length];
  select(next as never);
  const group = event.currentTarget.parentElement;
  group?.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus();
}

/** 外观设置：主题模式三选一、强调色五选一。改动即时生效并写入设置。 */
export function AppearanceDialog() {
  const open = useStore((s) => s.appearanceOpen);
  const mode = useStore((s) => s.themeMode);
  const accent = useStore((s) => s.accent);
  const space = useStore((s) => s.space);
  const docStyle = useStore((s) => s.docStyle);
  const glass = useStore((s) => s.glass);
  const dark = useStore((s) => s.dark);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeAppearance();
    };
    // 捕获阶段：不让 Esc 再落到下层的全局快捷键上。
    document.addEventListener("keydown", onKeyDown, true);
    panelRef.current
      ?.querySelector<HTMLElement>("[aria-checked='true']")
      ?.focus();
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) return null;

  const accentName = ACCENTS.find((item) => item.id === accent)?.label ?? "";
  const preset = SPACE_PRESETS.find((item) => sameColors(item.colors, space.colors));
  const presetId = preset?.id ?? "";
  const painted = space.colors.length > 0;

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeAppearance();
      }}
    >
      <div
        ref={panelRef}
        className="kn-dialog kn-appearance"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kn-appearance-title"
      >
        <h2 id="kn-appearance-title" className="kn-dialog-title">
          外观
        </h2>
        <button
          type="button"
          className="kn-icon-btn kn-appearance-close"
          aria-label="关闭"
          onClick={closeAppearance}
        >
          <Icon name="x" />
        </button>

        <div className="kn-appearance-section">
          <p className="kn-appearance-label" id="kn-appearance-mode">
            主题
          </p>
          <div
            className="kn-mode-grid"
            role="radiogroup"
            aria-labelledby="kn-appearance-mode"
            onKeyDown={(event) =>
              moveInGroup(
                event,
                THEME_MODES.map((item) => item.id),
                mode,
                (id) => setThemeMode(id as ThemeMode),
              )
            }
          >
            {THEME_MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kn-mode-card"
                role="radio"
                data-value={item.id}
                aria-checked={item.id === mode}
                onClick={() => setThemeMode(item.id)}
              >
                <span className={`kn-mode-preview is-${item.id}`} />
                <span>
                  <Icon name={MODE_ICON[item.id]} size={14} /> {item.label}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="kn-appearance-section">
          <p className="kn-appearance-label" id="kn-appearance-accent">
            强调色
          </p>
          <div
            className="kn-accent-row"
            role="radiogroup"
            aria-labelledby="kn-appearance-accent"
            onKeyDown={(event) =>
              moveInGroup(
                event,
                ACCENTS.map((item) => item.id),
                accent,
                (id) => setAccent(id as Accent),
              )
            }
          >
            {ACCENTS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kn-accent-swatch"
                role="radio"
                data-accent={item.id}
                data-value={item.id}
                aria-label={item.label}
                aria-checked={item.id === accent}
                onClick={() => setAccent(item.id)}
              />
            ))}
            <span className="kn-accent-name">{accentName}</span>
          </div>
        </div>

        <div className="kn-appearance-section">
          <p className="kn-appearance-label" id="kn-appearance-space">
            空间主题
          </p>
          <div
            className="kn-space-row"
            role="radiogroup"
            aria-labelledby="kn-appearance-space"
            onKeyDown={(event) =>
              moveInGroup(
                event,
                SPACE_PRESETS.map((item) => item.id),
                presetId,
                (id) => {
                  const next = SPACE_PRESETS.find((item) => item.id === id);
                  if (next) setSpace({ colors: [...next.colors], timeGradient: next.id === "sky" });
                },
              )
            }
          >
            {SPACE_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kn-space-swatch"
                role="radio"
                data-value={item.id}
                aria-label={item.label}
                title={item.label}
                aria-checked={item.id === presetId}
                style={{ background: swatchBackground(item.colors) }}
                onClick={() =>
                  setSpace({ colors: [...item.colors], timeGradient: item.id === "sky" })
                }
              />
            ))}
            <span className="kn-space-name">{preset?.label ?? "自定义"}</span>
          </div>

          {painted ? (
            <>
              {/* 自定义颜色（ArcMD spaceeditor.go:99-390 的主题画板→ KN 放在外观对话框里）：
                  1–3 个颜色各自的取色器；增/减颜色的启用条件照 ArcMD ± 两钮
                  （时间梯度开着时「+」只是把它关掉，「−」与改色也会关掉它）。 */}
              <div className="kn-space-custom">
                <span className="kn-space-custom-label">自定义</span>
                {space.colors.map((color, index) => (
                  <input
                    key={index}
                    type="color"
                    className="kn-space-color"
                    aria-label={`空间颜色 ${index + 1}`}
                    title={`空间颜色 ${index + 1}`}
                    value={color}
                    onChange={(event) =>
                      setSpace({
                        colors: space.colors.map((item, i) =>
                          i === index ? event.target.value : item,
                        ),
                        timeGradient: false,
                      })
                    }
                  />
                ))}
                <button
                  type="button"
                  className="kn-space-color-step"
                  aria-label="增加颜色"
                  title="增加颜色"
                  disabled={!space.timeGradient && space.colors.length >= 3}
                  onClick={() =>
                    space.timeGradient
                      ? setSpace({ timeGradient: false })
                      : setSpace({ colors: addSpaceColor(space.colors), timeGradient: false })
                  }
                >
                  +
                </button>
                <button
                  type="button"
                  className="kn-space-color-step"
                  aria-label="减少颜色"
                  title="减少颜色"
                  disabled={space.timeGradient || space.colors.length <= 1}
                  onClick={() =>
                    setSpace({ colors: removeSpaceColor(space.colors), timeGradient: false })
                  }
                >
                  −
                </button>
              </div>
              <div className="kn-space-sliders">
                <label className="kn-space-slider-row">
                  <span>浓度</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(space.intensity * 100)}
                    aria-label="洗染浓度"
                    onChange={(event) =>
                      setSpace({ intensity: Number(event.target.value) / 100 })
                    }
                  />
                  <span className="kn-space-slider-value">
                    {Math.round(space.intensity * 100)}%
                  </span>
                </label>
                <label className="kn-space-slider-row">
                  <span>颗粒</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(space.noise * 100)}
                    aria-label="颗粒"
                    onChange={(event) => setSpace({ noise: Number(event.target.value) / 100 })}
                  />
                  <span className="kn-space-slider-value">
                    {Math.round(space.noise * 100)}%
                  </span>
                </label>
              </div>
              <label className="kn-space-check">
                <input
                  type="checkbox"
                  checked={space.timeGradient}
                  onChange={(event) => setSpace({ timeGradient: event.target.checked })}
                />
                太阳周期（随时间流转）：窗口底色按一天里十个太阳阶段走
              </label>
            </>
          ) : (
            <p className="kn-space-empty">
              选一个空间色，窗口底色会按浓度染上渐变、标题栏与侧栏透出洗色、正文变成浮在
              上面的圆角纸卡片；选「无」就保持现在的云母外观。
            </p>
          )}
        </div>

        <div className="kn-appearance-section">
          <p className="kn-appearance-label" id="kn-appearance-window">
            窗口
          </p>
          <label className="kn-space-check">
            <input
              type="checkbox"
              checked={glass}
              onChange={(event) => setGlass(event.target.checked)}
            />
            玻璃窗口：面板浮在半透明的窗口上（ArcMD 的观感；关掉就回到整块面板）
          </label>
        </div>

        <div className="kn-appearance-section">
          <p className="kn-appearance-label" id="kn-appearance-doc">
            正文排版
          </p>
          <div className="kn-doc-row" role="radiogroup" aria-labelledby="kn-appearance-doc">
            {DOC_STYLE_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="kn-doc-preset"
                role="radio"
                aria-checked={docStyle.size === item.size && docStyle.leading === item.leading}
                aria-label={`${item.label}：正文 ${item.size}px、行距 ${item.leading}`}
                onClick={() => setDocStyle({ size: item.size, leading: item.leading })}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="kn-doc-sliders">
            <label className="kn-doc-slider-row">
              <span>字号</span>
              <input
                type="range"
                min={DOC_STYLE_LIMITS.size[0]}
                max={DOC_STYLE_LIMITS.size[1]}
                step={1}
                value={docStyle.size}
                aria-label="正文字号"
                onChange={(event) => setDocStyle({ size: Number(event.target.value) })}
              />
              <span className="kn-doc-slider-value">{docStyle.size}px</span>
            </label>
            <label className="kn-doc-slider-row">
              <span>行距</span>
              <input
                type="range"
                min={DOC_STYLE_LIMITS.leading[0]}
                max={DOC_STYLE_LIMITS.leading[1]}
                step={0.05}
                value={docStyle.leading}
                aria-label="行距"
                onChange={(event) => setDocStyle({ leading: Number(event.target.value) })}
              />
              <span className="kn-doc-slider-value">{docStyle.leading.toFixed(2)}</span>
            </label>
            <label className="kn-doc-slider-row">
              <span>正文</span>
              <input
                type="range"
                min={DOC_STYLE_LIMITS.weight[0]}
                max={DOC_STYLE_LIMITS.weight[1]}
                step={100}
                value={docStyle.weight}
                aria-label="正文字重"
                onChange={(event) => setDocStyle({ weight: Number(event.target.value) })}
              />
              <span className="kn-doc-slider-value">{docStyle.weight}</span>
            </label>
            <label className="kn-doc-slider-row">
              <span>标题</span>
              <input
                type="range"
                min={DOC_STYLE_LIMITS.headingWeight[0]}
                max={DOC_STYLE_LIMITS.headingWeight[1]}
                step={100}
                value={docStyle.headingWeight}
                aria-label="标题字重"
                onChange={(event) => setDocStyle({ headingWeight: Number(event.target.value) })}
              />
              <span className="kn-doc-slider-value">{docStyle.headingWeight}</span>
            </label>
            <label className="kn-doc-slider-row">
              <span>表头</span>
              <input
                type="range"
                min={DOC_STYLE_LIMITS.tableHeaderWeight[0]}
                max={DOC_STYLE_LIMITS.tableHeaderWeight[1]}
                step={100}
                value={docStyle.tableHeaderWeight}
                aria-label="表头字重"
                onChange={(event) => setDocStyle({ tableHeaderWeight: Number(event.target.value) })}
              />
              <span className="kn-doc-slider-value">{docStyle.tableHeaderWeight}</span>
            </label>
          </div>

          <div className="kn-doc-paper-row">
            <span className="kn-doc-align-label">纸色</span>
            <div className="kn-doc-paper" role="radiogroup" aria-label="纸色">
              {DOC_PAPERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-doc-paper-btn"
                  role="radio"
                  aria-checked={docStyle.paper === item.id}
                  onClick={() => setDocStyle({ paper: item.id })}
                >
                  <span
                    className="kn-doc-paper-swatch"
                    style={{ background: dark ? item.dark.paper : item.light.paper }}
                  />
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="kn-doc-align-row">
            <span className="kn-doc-align-label">表格对齐</span>
            <div className="kn-doc-align" role="radiogroup" aria-label="表格对齐">
              {TABLE_ALIGNS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="kn-doc-align-btn"
                  role="radio"
                  aria-checked={docStyle.tableAlign === item.id}
                  onClick={() => setDocStyle({ tableAlign: item.id })}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="kn-doc-reset"
              onClick={() => setDocStyle({ ...DEFAULT_DOC_STYLE })}
            >
              恢复默认
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

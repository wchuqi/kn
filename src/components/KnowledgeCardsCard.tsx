/**
 * 知识卡片卡片组（PLAN §145）：AI 写作面板回复里的 `{title, slides:[…]}` 渲染成
 * 可切比例 / 切主题 / 翻页 / 全屏灯箱 / 导出 PNG 的小红书风多页知识卡片。
 *
 * 画面全部来自纯函数 buildCardSvg（lib/knowledgeCards.ts）；PNG 经 lib/cardRaster.ts 的
 * 离屏 canvas 光栅化后走 controller.exportCardDeck / exportCardSlide 写进库内 `卡片/`。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportCardDeck, exportCardSlide } from "../app/controller";
import {
  CARD_RATIOS,
  CARD_THEMES,
  buildCardSvg,
  cardDeckDirName,
  cardRatioInfo,
  normalizedCardRatio,
  type CardDeck,
  type CardRatio,
  type CardSlideKind,
  type CardThemeId,
} from "../lib/knowledgeCards";

const KIND_LABELS: Record<CardSlideKind, string> = {
  cover: "封面",
  point: "要点",
  summary: "总结",
};

export function KnowledgeCardsCard({ deck }: { deck: CardDeck }) {
  const [ratio, setRatio] = useState<CardRatio>(normalizedCardRatio(undefined));
  const [theme, setTheme] = useState<CardThemeId>("washi");
  const [page, setPage] = useState(0);
  const [lightbox, setLightbox] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);
  const [exportingOne, setExportingOne] = useState(false);
  const [status, setStatus] = useState("");
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const total = deck.slides.length;
  const safePage = Math.max(0, Math.min(total - 1, page));
  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(0, total - 1)));
  }, [total]);

  const shot = useMemo(
    () => buildCardSvg(deck, safePage, { ratio, theme: theme }),
    [deck, safePage, ratio, theme],
  );
  const slide = deck.slides[safePage]!;

  const go = useCallback(
    (next: number) => {
      if (total <= 0) return;
      setPage(((next % total) + total) % total);
    },
    [total],
  );

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
        setLightbox(false);
      } else if (event.key === "ArrowLeft") {
        go(safePage - 1);
      } else if (event.key === "ArrowRight") {
        go(safePage + 1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightbox, safePage, go]);

  const exportAll = async () => {
    if (exportingAll) return;
    setExportingAll(true);
    setStatus("正在导出全部卡片…");
    try {
      const notePath = await exportCardDeck(deck, { ratio, theme });
      if (!aliveRef.current) return;
      if (notePath) {
        setStatus(`已导出 ${total} 张到 卡片/${cardDeckDirName(deck.title)}/`);
      } else {
        setStatus("导出失败");
      }
    } catch (err) {
      if (aliveRef.current) setStatus(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (aliveRef.current) setExportingAll(false);
    }
  };

  const exportOne = async () => {
    if (exportingOne) return;
    setExportingOne(true);
    setStatus("正在导出本页…");
    try {
      const result = await exportCardSlide(deck, safePage, { ratio, theme });
      if (!aliveRef.current) return;
      if (result) setStatus(`已导出本页：${result.rel}`);
      else setStatus("导出失败");
    } catch (err) {
      if (aliveRef.current) setStatus(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (aliveRef.current) setExportingOne(false);
    }
  };

  const ratioInfo = cardRatioInfo(ratio);

  return (
    <div className="kn-cards" data-deck-title={deck.title} data-ratio={ratio} data-theme={theme}>
      <div className="kn-cards-head">
        <span className="kn-cards-kind">知识卡片</span>
        <span className="kn-cards-title">{deck.title}</span>
        <span className="kn-cards-count">{total} 张</span>
      </div>
      <div className="kn-cards-bar">
        <div className="kn-cards-group" role="group" aria-label="卡片比例">
          {CARD_RATIOS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`kn-btn kn-cards-ratio${item.id === ratio ? " is-on" : ""}`}
              data-ratio={item.id}
              aria-label={`比例 ${item.id}`}
              aria-pressed={item.id === ratio}
              title={`${item.width} × ${item.height}`}
              onClick={() => setRatio(item.id)}
            >
              {item.id}
            </button>
          ))}
        </div>
        <div className="kn-cards-group" role="group" aria-label="卡片主题">
          {CARD_THEMES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`kn-btn kn-cards-theme${item.id === theme ? " is-on" : ""}`}
              data-theme={item.id}
              aria-label={`主题 ${item.label}`}
              aria-pressed={item.id === theme}
              onClick={() => setTheme(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="kn-cards-actions">
          <button
            type="button"
            className="kn-btn kn-cards-export-one"
            aria-label="导出本页 PNG"
            disabled={exportingOne || exportingAll}
            onClick={() => void exportOne()}
          >
            {exportingOne ? "导出中…" : "导出本页 PNG"}
          </button>
          <button
            type="button"
            className="kn-btn is-primary kn-cards-export-all"
            aria-label="导出全部 PNG"
            disabled={exportingAll || exportingOne}
            onClick={() => void exportAll()}
          >
            {exportingAll ? "导出中…" : "导出全部 PNG"}
          </button>
        </div>
      </div>
      <div className="kn-cards-stage">
        <button
          type="button"
          className="kn-btn kn-cards-prev"
          aria-label="上一张"
          disabled={total < 2}
          onClick={() => go(safePage - 1)}
        >
          ‹
        </button>
        <div
          className="kn-cards-preview"
          role="img"
          aria-label={`第 ${safePage + 1} 张预览：${slide.title}`}
          title="点击放大预览"
          onClick={() => setLightbox(true)}
          // 画面来自 buildCardSvg 自产静态 SVG，文本均已 escapeXml，无外部内容注入。
          dangerouslySetInnerHTML={{ __html: shot.svg }}
        />
        <button
          type="button"
          className="kn-btn kn-cards-next"
          aria-label="下一张"
          disabled={total < 2}
          onClick={() => go(safePage + 1)}
        >
          ›
        </button>
      </div>
      <div className="kn-cards-foot">
        <div className="kn-cards-dots" aria-label="卡片页码">
          {deck.slides.map((item, index) => (
            <button
              key={`${index}-${item.title}`}
              type="button"
              className={`kn-cards-dot${index === safePage ? " is-on" : ""}`}
              aria-label={`第 ${index + 1} 张：${item.title}`}
              aria-current={index === safePage ? "true" : undefined}
              onClick={() => go(index)}
            >
              {String(index + 1).padStart(2, "0")}
            </button>
          ))}
        </div>
        <div className="kn-cards-meta">
          <span className="kn-cards-page">{safePage + 1} / {total}</span>
          <span className="kn-cards-kind-label">{KIND_LABELS[slide.kind]}</span>
          <span className="kn-cards-dims">{ratioInfo.width} × {ratioInfo.height}</span>
        </div>
      </div>
      {status && (
        <p className="kn-cards-status" role="status">{status}</p>
      )}
      {lightbox && (
        <div
          className="kn-cards-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`卡片大图：${slide.title}`}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLightbox(false);
          }}
        >
          <div className="kn-cards-lightbox-inner">
            <div className="kn-cards-lightbox-svg" dangerouslySetInnerHTML={{ __html: shot.svg }} />
            <button
              type="button"
              className="kn-btn kn-cards-lightbox-close"
              aria-label="关闭大图"
              onClick={() => setLightbox(false)}
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

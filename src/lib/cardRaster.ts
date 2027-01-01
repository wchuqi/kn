/**
 * 知识卡片 SVG → PNG 光栅化（只在浏览器 / WebView 里用；纯函数层在 lib/knowledgeCards.ts）。
 *
 * Sip 用 Rust tiny_skia 与内置字体在原生侧画 PNG（cards.rs）；KN 不引新依赖，改为浏览器离屏
 * canvas 画同一份静态 SVG，再 `toBlob('image/png')` 拿字节交给 Rust `write_binary_file`。
 * 中文字形跟随系统字体栈（CARD_THEMES 的 titleFont/bodyFont），离线可用，不拉外链字体。
 */

import { buildCardSvg, type CardDeck, type CardRenderOptions } from "./knowledgeCards";

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("卡片画面加载失败，无法转成 PNG"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export async function rasterizeCardSvg(svg: string, width: number, height: number): Promise<Uint8Array> {
  const image = await loadSvgImage(svg);
  const scale = 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持 Canvas 2D，无法导出 PNG");
  const width2 = canvas.width;
  const height2 = canvas.height;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width2, height2);
  ctx.drawImage(image, 0, 0, width2, height2);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG 编码失败");
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

/** 把一页卡片渲染成 PNG 字节（1× 逻辑尺寸：1080×1440 等，与 Sip 的五比例尺寸一致）。 */
export async function renderCardPng(
  deck: CardDeck,
  index: number,
  options: CardRenderOptions = {},
): Promise<{ bytes: Uint8Array; width: number; height: number; fileName: string; page: number }> {
  const shot = buildCardSvg(deck, index, options);
  const bytes = await rasterizeCardSvg(shot.svg, shot.width, shot.height);
  const slide = deck.slides[shot.page];
  const { cardSlideFileName } = await import("./knowledgeCards");
  return {
    bytes,
    width: shot.width,
    height: shot.height,
    fileName: cardSlideFileName(shot.page, slide?.title ?? ""),
    page: shot.page,
  };
}

import { convertFileSrc } from "@tauri-apps/api/core";
import { decodeImagePath, resolveRelative } from "../lib/paths";

export interface AssetResolver {
  /** 文档切换后重新解析所有图片（同一个 DOM 节点可能被复用到另一篇文档）。 */
  rescan: () => void;
  dispose: () => void;
}

/**
 * 把文档里写的相对图片路径换成 Tauri 的 asset 协议地址。
 *
 * 只改 DOM，不动 ProseMirror 文档：Markdown 里保存的仍然是相对路径，
 * 库换到别的机器或别的位置时图片照样能找到。
 */
export function attachAssetResolver(
  root: HTMLElement,
  getDocPath: () => string | null,
): AssetResolver {
  const rewrite = (img: HTMLImageElement): void => {
    const docPath = getDocPath();
    const current = img.getAttribute("src") ?? "";
    // knSrc 是上次解析时的原始路径；src 没被我改过就说明节点视图重新写了原始值。
    const raw =
      img.dataset.knSrc !== undefined && current === img.dataset.knUrl
        ? img.dataset.knSrc
        : current;
    if (!raw) return;

    const absolute = docPath ? resolveRelative(docPath, decodeImagePath(raw)) : null;
    if (!absolute) {
      delete img.dataset.knSrc;
      delete img.dataset.knUrl;
      return;
    }

    const url = convertFileSrc(absolute);
    if (current === url) return;
    img.dataset.knSrc = raw;
    img.dataset.knUrl = url;
    img.setAttribute("src", url);
  };

  const rewriteAll = (): void => {
    root.querySelectorAll("img").forEach((img) => rewrite(img));
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target instanceof HTMLImageElement) rewrite(record.target);
        continue;
      }
      record.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node instanceof HTMLImageElement) rewrite(node);
        node.querySelectorAll("img").forEach((img) => rewrite(img));
      });
    }
  });

  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["src"],
  });

  return {
    rescan: rewriteAll,
    dispose: () => observer.disconnect(),
  };
}

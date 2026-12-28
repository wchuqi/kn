import { useCallback, useEffect, useRef, useState } from "react";
import type { JSX, MouseEvent } from "react";
import { Crepe, CrepeFeature } from "@milkdown/crepe";
import { remarkPluginsCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { RemarkPlugin } from "@milkdown/kit/transformer";
import remarkFrontmatter from "remark-frontmatter";
import { attachAssetResolver, type AssetResolver } from "../../editor/assets";
import { frontmatterNode } from "../../editor/plugins/frontmatter";
import { highlightMark, remarkHighlight, stringifyHighlight } from "../../editor/plugins/highlight";
import { tagPlugin } from "../../editor/plugins/tag";
import { remarkWikilink, stringifyWikilink, wikilinkNode } from "../../editor/plugins/wikilink";
import { Icon } from "../icons";

import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";

export interface ReadonlyDocProps {
  markdown: string;
  docPath: string;
  masked: boolean;
  revealAll: boolean;
}

/**
 * 仅开发环境：root 元素 → Crepe 实例，用来在预览页里核对文档确实没有被改写。
 * 生产构建里这个表永远是空的。
 */
export const readonlyDocDebug = new WeakMap<HTMLElement, Crepe>();

const MASK = "kn-mem-mask";
const REVEALED = "kn-mem-revealed";

/**
 * 第三方 unified 插件的签名和 Milkdown 的 `RemarkPlugin` 对不上，这里统一收口成一次断言。
 * `options` 必须如实传给插件，否则 `remark-frontmatter` 会因为缺少 `type` 报错。
 */
function asRemarkPlugin(plugin: unknown, options?: unknown): RemarkPlugin {
  return { plugin, options } as RemarkPlugin;
}

/** Crepe 渲染出的顶层块：`.milkdown > .ProseMirror` 的直接子元素。 */
function topLevelBlocks(host: HTMLElement): HTMLElement[] {
  const pm = host.querySelector(".ProseMirror");
  if (!pm) return [];
  return Array.from(pm.children).filter((el): el is HTMLElement => el instanceof HTMLElement);
}

function countHidden(host: HTMLElement): number {
  return host.querySelectorAll(`.${MASK}:not(.${REVEALED})`).length;
}

export function ReadonlyDoc({ markdown, docPath, masked, revealAll }: ReadonlyDocProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const docPathRef = useRef(docPath);
  docPathRef.current = docPath;
  const releasedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 每次创建都用一个新的子节点当 root：卸载时只拆自己这一份，不会碰到别的实例。
    const root = document.createElement("div");
    root.className = "kn-mem-doc-body";
    host.append(root);

    let cancelled = false;
    let assets: AssetResolver | null = null;
    setReady(false);
    setFailed(false);

    const crepe = new Crepe({
      root,
      defaultValue: markdown,
      preserveSource: true,
      features: {
        [CrepeFeature.BlockEdit]: false,
        [CrepeFeature.Placeholder]: false,
        [CrepeFeature.Toolbar]: false,
        [CrepeFeature.LinkTooltip]: false,
        [CrepeFeature.Cursor]: false,
        [CrepeFeature.TopBar]: false,
        [CrepeFeature.AI]: false,
      },
      featureConfigs: {},
    });

    // 插件和主编辑器保持一致，复习时看到的排版才和编辑器里一样。
    crepe.editor
      .config((ctx) => {
        ctx.update(remarkPluginsCtx, (plugins) => [
          ...plugins,
          asRemarkPlugin(remarkFrontmatter, "yaml"),
          asRemarkPlugin(remarkWikilink),
          asRemarkPlugin(remarkHighlight),
        ]);
        ctx.update(remarkStringifyOptionsCtx, (options) => ({
          ...options,
          handlers: {
            ...options.handlers,
            wikilink: stringifyWikilink,
            knHighlight: stringifyHighlight,
          },
        }));
      })
      .use(frontmatterNode)
      .use(wikilinkNode)
      .use(highlightMark)
      .use(tagPlugin);

    // 必须在 create() 之前设成只读：视图创建时读的就是这个值。
    crepe.setReadonly(true);

    const created = crepe
      .create()
      .then(() => {
        if (cancelled) return;
        // 再确认一次：创建完成后把视图的 editable 明确钉成 false。
        crepe.setReadonly(true);
        assets = attachAssetResolver(root, () => docPathRef.current);
        // 图片节点在 create() 时已经渲染进 DOM，观察器只盯后续变更；这里补一次全量解析。
        assets.rescan();
        if (import.meta.env.DEV) readonlyDocDebug.set(root, crepe);
        setReady(true);
      })
      .catch((error: unknown) => {
        console.error("[kn] 只读文档创建失败", error);
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      readonlyDocDebug.delete(root);
      void created.finally(() => {
        assets?.dispose();
        try {
          void crepe.destroy().catch(() => undefined);
        } finally {
          root.remove();
        }
      });
    };
  }, [markdown]);

  // 遮盖：除第一个标题外，每个顶层块都盖住；revealAll 之后不再盖回去。
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !ready) return;
    if (revealAll) releasedRef.current = true;
    const blocks = topLevelBlocks(host);
    let headingSeen = false;
    for (const el of blocks) {
      const isHeading = /^H[1-6]$/.test(el.tagName);
      const keep = isHeading && !headingSeen;
      if (isHeading) headingSeen = true;
      if (revealAll || releasedRef.current) {
        el.classList.remove(MASK, REVEALED);
      } else if (masked && !keep) {
        el.classList.add(MASK);
      } else {
        el.classList.remove(MASK, REVEALED);
      }
    }
    setHidden(countHidden(host));
  }, [ready, masked, revealAll]);

  const onClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const host = hostRef.current;
    const target = event.target;
    if (!host || !(target instanceof HTMLElement)) return;
    const block = target.closest(`.${MASK}`);
    if (!(block instanceof HTMLElement) || !host.contains(block)) return;
    block.classList.toggle(REVEALED);
    setHidden(countHidden(host));
  }, []);

  const showHint = masked && !revealAll && hidden > 0;

  return (
    <div className="kn-mem-doc">
      {showHint ? (
        <div className="kn-mem-doc-hint">
          <Icon name="eye" size={14} />
          <span>先回忆，再揭开 · 点击段落或按 Enter 显示 · 1–4 评分</span>
        </div>
      ) : null}
      <div className="kn-mem-doc-host" ref={hostRef} onClick={onClick} />
      {failed ? <div className="kn-mem-doc-failed">文档渲染失败，请到编辑器中打开查看。</div> : null}
    </div>
  );
}

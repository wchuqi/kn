import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type { GraphNode } from "../lib/bridge";
import { closeGraph, openGraphNote, setGraphQuery } from "../app/controller";
import { strengthLabel, type MemoryBrief } from "../lib/memory";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

const WIDTH = 1200;
const HEIGHT = 760;
const MAX_LAYOUT_NODES = 600;
const MAX_LAYOUT_EDGES = 3_000;
const MIN_SCALE = 0.3;
const MAX_SCALE = 3.2;

/** 文件夹配色：同一目录的笔记同色，一眼看出知识簇。 */
const FOLDER_COLORS = [
  "#60a5fa",
  "#34d399",
  "#f472b6",
  "#fbbf24",
  "#a78bfa",
  "#22d3ee",
  "#fb7185",
  "#a3e635",
];

interface PositionedNode extends SimulationNodeDatum {
  path: string;
  rel: string;
  title: string;
  degree: number;
  tags: string[];
  words: number;
  mtimeMs: number;
  matched: boolean;
  radius: number;
  folder: string;
  color: string;
  memoryStrength: MemoryBrief["strength"] | null;
  memoryLabel: string;
}

interface ViewEdge {
  source: string;
  target: string;
  count: number;
}

interface GraphLink extends SimulationLinkDatum<PositionedNode> {
  source: string | PositionedNode;
  target: string | PositionedNode;
  count: number;
}

interface GraphTransform {
  x: number;
  y: number;
  scale: number;
}

interface NodePosition {
  x: number;
  y: number;
}

/** 顶层目录名；根目录下的笔记归到「根目录」。 */
function folderOf(rel: string): string {
  const cut = rel.lastIndexOf("/");
  if (cut < 0) return "根目录";
  const seg = rel.slice(0, cut).split("/")[0];
  return seg.length > 0 ? seg : "根目录";
}

function colorOfFolder(folder: string): string {
  let hash = 0;
  for (let i = 0; i < folder.length; i += 1) hash = (hash * 31 + folder.charCodeAt(i)) >>> 0;
  return FOLDER_COLORS[hash % FOLDER_COLORS.length];
}

function edgeEnd(value: string | PositionedNode): string {
  return typeof value === "string" ? value : value.path;
}

function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

function matchesQuery(node: GraphNode | PositionedNode, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  if (node.matched) return true;
  return `${node.title} ${node.rel} ${node.tags.join(" ")}`.toLocaleLowerCase().includes(needle);
}

function layout(
  nodes: GraphNode[],
  edges: ViewEdge[],
  memoryBriefs: Record<string, MemoryBrief>,
  query: string,
): { nodes: PositionedNode[]; edges: ViewEdge[]; truncated: boolean; matchingCount: number } {
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: GraphNode): boolean =>
    !needle ||
    Boolean(node.matched) ||
    `${node.title} ${node.rel} ${node.tags.join(" ")}`.toLocaleLowerCase().includes(needle);
  const sorted = [...nodes].sort(
    (a, b) =>
      Number(matches(b)) - Number(matches(a)) ||
      b.degree - a.degree ||
      a.rel.localeCompare(b.rel),
  );
  const matched = sorted.filter(matches);
  const keptNodes = sorted.slice(0, needle ? Math.ceil(MAX_LAYOUT_NODES * 0.65) : MAX_LAYOUT_NODES);
  const keptPaths = new Set(keptNodes.map((node) => node.path));
  if (needle) {
    const neighborPaths = new Set<string>();
    for (const edge of edges) {
      if (keptPaths.has(edge.source)) neighborPaths.add(edge.target);
      if (keptPaths.has(edge.target)) neighborPaths.add(edge.source);
    }
    for (const node of sorted) {
      if (keptNodes.length >= MAX_LAYOUT_NODES) break;
      if (!neighborPaths.has(node.path) || keptPaths.has(node.path)) continue;
      keptPaths.add(node.path);
      keptNodes.push(node);
    }
    for (const node of sorted) {
      if (keptNodes.length >= MAX_LAYOUT_NODES) break;
      if (keptPaths.has(node.path)) continue;
      keptPaths.add(node.path);
      keptNodes.push(node);
    }
  }
  const maxDegree = Math.max(1, ...keptNodes.map((node) => node.degree));
  const positions = new Map<string, PositionedNode>(
    keptNodes.map((node) => {
      const brief = memoryBriefs[node.rel.toLowerCase()];
      const folder = folderOf(node.rel);
      const single = keptNodes.length === 1;
      return [
        node.path,
        {
          ...node,
          tags: node.tags ?? [],
          matched: Boolean(node.matched),
          radius: single
            ? 17
            : 6 + Math.min(13, Math.sqrt(Math.max(0, node.degree)) * 3) + (node.words >= 800 ? 1 : 0),
          folder,
          color: colorOfFolder(folder),
          memoryStrength: brief?.strength ?? null,
          memoryLabel: brief
            ? `${strengthLabel(brief.strength)} · 保持率 ${Math.round(brief.retention * 100)}%`
            : "未参与复习",
        },
      ];
    }),
  );
  const placedNodes = [...positions.values()];
  const layoutEdges = edges.filter(
    (edge) => positions.has(edge.source) && positions.has(edge.target),
  );
  const links: GraphLink[] = [...layoutEdges]
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
    .slice(0, MAX_LAYOUT_EDGES)
    .map((edge) => ({ ...edge }));

  if (placedNodes.length === 1) {
    placedNodes[0].x = WIDTH / 2;
    placedNodes[0].y = HEIGHT / 2 + 8;
    return {
      nodes: placedNodes,
      edges: [],
      truncated: matched.length > MAX_LAYOUT_NODES,
      matchingCount: matched.length,
    };
  }

  // 小图谱给更大的弹簧距离，否则节点挤在画布中间显得空。
  const spread = placedNodes.length <= 8 ? 1.4 : placedNodes.length <= 20 ? 1.18 : 1;
  const simulation = forceSimulation(placedNodes)
    .force(
      "link",
      forceLink<PositionedNode, GraphLink>(links)
        .id((node) => node.path)
        .distance((link) => {
          const source = typeof link.source === "string" ? positions.get(link.source) : link.source;
          const base = source?.degree === 0 ? 96 : 74;
          return (base + Math.max(0, maxDegree - (source?.degree ?? 0)) * 2) * spread;
        })
        .strength(0.36),
    )
    .force("charge", forceManyBody<PositionedNode>().strength(-180 * spread * spread).distanceMax(420 * spread))
    .force("collide", forceCollide<PositionedNode>((node) => node.radius + 22 * spread).iterations(2))
    .force("center", forceCenter(WIDTH / 2, HEIGHT / 2))
    .force("x", forceX<PositionedNode>(WIDTH / 2).strength(0.02))
    .force("y", forceY<PositionedNode>(HEIGHT / 2).strength(0.02))
    .alphaDecay(0.022)
    .stop();

  simulation.tick(140);
  const minX = Math.min(...placedNodes.map((node) => node.x ?? 0));
  const maxX = Math.max(...placedNodes.map((node) => node.x ?? 0));
  const minY = Math.min(...placedNodes.map((node) => node.y ?? 0));
  const maxY = Math.max(...placedNodes.map((node) => node.y ?? 0));
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min(1.35, (WIDTH - 170) / spanX, (HEIGHT - 140) / spanY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  for (const node of placedNodes) {
    node.x = (node.x! - centerX) * scale + WIDTH / 2;
    node.y = (node.y! - centerY) * scale + HEIGHT / 2;
    node.radius = Math.max(5, node.radius * Math.sqrt(Math.max(0.78, scale)));
  }

  return {
    nodes: placedNodes,
    edges: links.map((link) => ({
      source: edgeEnd(link.source),
      target: edgeEnd(link.target),
      count: link.count,
    })),
    truncated: matched.length > MAX_LAYOUT_NODES || links.length < layoutEdges.length,
    matchingCount: matched.length,
  };
}

export function GraphView() {
  const data = useStore((state) => state.graphData);
  const memoryBriefs = useStore((state) => state.memoryBriefs);
  const loading = useStore((state) => state.graphLoading);
  const query = useStore((state) => state.graphQuery);
  const appliedQuery = useStore((state) => state.graphDataQuery);
  const indexStatus = useStore((state) => state.indexStatus);
  const active = useStore((state) => state.active);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ pointerId: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const nodeDragRef = useRef<{
    pointerId: number;
    path: string;
    startX: number;
    startY: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [hideIsolated, setHideIsolated] = useState(false);
  const [transform, setTransform] = useState<GraphTransform>({ x: 0, y: 0, scale: 1 });
  const [dragged, setDragged] = useState<Record<string, NodePosition>>({});

  const graph = useMemo(
    () => layout(data?.nodes ?? [], data?.edges ?? [], memoryBriefs, appliedQuery),
    [data, memoryBriefs, appliedQuery],
  );

  const filtered = useMemo(
    () => (hideIsolated ? graph.nodes.filter((node) => node.degree > 0) : graph.nodes),
    [graph.nodes, hideIsolated],
  );
  const shownPaths = useMemo(() => new Set(filtered.map((node) => node.path)), [filtered]);
  const visibleEdges = useMemo(
    () => graph.edges.filter((edge) => shownPaths.has(edge.source) && shownPaths.has(edge.target)),
    [graph.edges, shownPaths],
  );
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.path, node])), [graph.nodes]);
  const neighborsOf = useCallback(
    (path: string): { node: PositionedNode; count: number; direction: "out" | "in" | "both" }[] => {
      const map = new Map<string, { node: PositionedNode; count: number; direction: "out" | "in" | "both" }>();
      for (const edge of visibleEdges) {
        if (edge.source !== path && edge.target !== path) continue;
        const otherPath = edge.source === path ? edge.target : edge.source;
        const other = nodeMap.get(otherPath);
        if (!other) continue;
        const direction = edge.source === path ? "out" : "in";
        const existing = map.get(otherPath);
        if (existing) {
          existing.count += edge.count;
          existing.direction = existing.direction === direction ? direction : "both";
        } else {
          map.set(otherPath, { node: other, count: edge.count, direction });
        }
      }
      return [...map.values()].sort((a, b) => b.count - a.count || a.node.title.localeCompare(b.node.title));
    },
    [nodeMap, visibleEdges],
  );

  const selectedNode = filtered.find((node) => node.path === selected) ?? null;
  const displaySelected = selectedNode ?? (filtered.length === 1 ? filtered[0] : null);
  const focusPath = hovered && shownPaths.has(hovered) ? hovered : selectedNode?.path ?? null;
  const focusSet = useMemo(() => {
    if (!focusPath) return null;
    const set = new Set<string>([focusPath]);
    for (const edge of visibleEdges) {
      if (edge.source === focusPath) set.add(edge.target);
      if (edge.target === focusPath) set.add(edge.source);
    }
    return set;
  }, [focusPath, visibleEdges]);
  const queryNeedle = appliedQuery.trim();
  const matchSet = useMemo(() => {
    if (!queryNeedle) return null;
    return new Set(filtered.filter((node) => matchesQuery(node, queryNeedle)).map((node) => node.path));
  }, [filtered, queryNeedle]);
  const queryScope = useMemo(() => {
    if (!matchSet) return null;
    const set = new Set(matchSet);
    for (const edge of visibleEdges) {
      if (matchSet.has(edge.source)) set.add(edge.target);
      if (matchSet.has(edge.target)) set.add(edge.source);
    }
    return set;
  }, [matchSet, visibleEdges]);
  const highlightScope = focusSet ?? queryScope;
  const matchingVisibleCount = matchSet?.size ?? filtered.length;
  const graphBusy = loading || appliedQuery !== query;
  const folders = useMemo(() => {
    const map = new Map<string, { folder: string; color: string; count: number }>();
    for (const node of filtered) {
      const found = map.get(node.folder);
      if (found) found.count += 1;
      else map.set(node.folder, { folder: node.folder, color: node.color, count: 1 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder));
  }, [filtered]);
  const isolatedCount = graph.nodes.filter((node) => node.degree === 0).length;

  const positionOf = useCallback(
    (node: PositionedNode): NodePosition =>
      dragged[node.path] ?? { x: node.x ?? WIDTH / 2, y: node.y ?? HEIGHT / 2 },
    [dragged],
  );

  useEffect(() => {
    setDragged({});
    setHovered(null);
  }, [graph]);

  useEffect(() => {
    if (selected && !shownPaths.has(selected)) setSelected(null);
  }, [selected, shownPaths]);

  const clearView = useCallback(() => {
    setSelected(null);
    setHovered(null);
    setGraphQuery("");
    setDragged({});
    setTransform({ x: 0, y: 0, scale: 1 });
  }, []);

  const fitView = useCallback(() => {
    if (!filtered.length) {
      setTransform({ x: 0, y: 0, scale: 1 });
      return;
    }
    if (filtered.length === 1) {
      const pos = positionOf(filtered[0]);
      const scale = 1.25;
      setTransform({ x: WIDTH / 2 - pos.x * scale, y: HEIGHT / 2 - pos.y * scale, scale });
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of filtered) {
      const pos = positionOf(node);
      minX = Math.min(minX, pos.x - node.radius);
      maxX = Math.max(maxX, pos.x + node.radius);
      minY = Math.min(minY, pos.y - node.radius);
      maxY = Math.max(maxY, pos.y + node.radius);
    }
    const scale = clampScale(
      Math.min(2, (WIDTH - 220) / Math.max(1, maxX - minX), (HEIGHT - 180) / Math.max(1, maxY - minY)),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setTransform({ x: WIDTH / 2 - cx * scale, y: HEIGHT / 2 - cy * scale, scale });
  }, [filtered, positionOf]);

  const zoomBy = useCallback((factor: number) => {
    setTransform((current) => {
      const scale = clampScale(current.scale * factor);
      const ratio = scale / current.scale;
      return {
        scale,
        x: WIDTH / 2 - (WIDTH / 2 - current.x) * ratio,
        y: HEIGHT / 2 - (HEIGHT / 2 - current.y) * ratio,
      };
    });
  }, []);

  const focusNode = useCallback(
    (node: PositionedNode) => {
      const pos = positionOf(node);
      const scale = Math.max(1.35, transform.scale);
      setSelected(node.path);
      setTransform({
        x: WIDTH / 2 - pos.x * scale,
        y: HEIGHT / 2 - pos.y * scale,
        scale,
      });
    },
    [positionOf, transform.scale],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (selected || query) {
          clearView();
          event.preventDefault();
          event.stopPropagation();
        } else {
          closeGraph();
          event.preventDefault();
          event.stopPropagation();
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && displaySelected) {
        event.preventDefault();
        event.stopPropagation();
        void openGraphNote(displaySelected.path);
      } else if (event.key === "+" || event.key === "=") {
        if (!graphBusy && filtered.length) zoomBy(1.2);
      } else if (event.key === "-" && !graphBusy && filtered.length) {
        zoomBy(1 / 1.2);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [clearView, displaySelected, filtered.length, graphBusy, query, selected, zoomBy]);

  function onWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const localX = (event.clientX - bounds.left) * WIDTH / bounds.width;
    const localY = (event.clientY - bounds.top) * HEIGHT / bounds.height;
    setTransform((current) => {
      const scale = clampScale(current.scale * Math.exp(-event.deltaY * 0.001));
      const ratio = scale / current.scale;
      return {
        x: localX - (localX - current.x) * ratio,
        y: localY - (localY - current.y) * ratio,
        scale,
      };
    });
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest(".kn-graph-node"))) return;
    setSelected(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
  }

  function onNodePointerDown(event: ReactPointerEvent<SVGGElement>, node: PositionedNode): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    const pos = positionOf(node);
    wrapperRef.current?.setPointerCapture(event.pointerId);
    nodeDragRef.current = {
      pointerId: event.pointerId,
      path: node.path,
      startX: pos.x,
      startY: pos.y,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
    };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const bounds = wrapperRef.current?.getBoundingClientRect();
    if (!bounds || !bounds.width || !bounds.height) return;
    const factor = WIDTH / bounds.width / transform.scale;
    const dragging = nodeDragRef.current;
    if (dragging && dragging.pointerId === event.pointerId) {
      const dx = (event.clientX - dragging.startClientX) * factor;
      const dy = (event.clientY - dragging.startClientY) * factor;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
      if (dragging.moved) {
        setDragged((current) => ({
          ...current,
          [dragging.path]: { x: dragging.startX + dx, y: dragging.startY + dy },
        }));
      }
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.lastX;
    const dy = event.clientY - pan.lastY;
    if (Math.abs(dx) + Math.abs(dy) > 0 && !pan.moved) {
      pan.moved = true;
      setPanning(true);
    }
    pan.lastX = event.clientX;
    pan.lastY = event.clientY;
    if (pan.moved) {
      setTransform((current) => ({
        ...current,
        x: current.x + dx * factor,
        y: current.y + dy * factor,
      }));
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    const dragging = nodeDragRef.current;
    if (dragging && dragging.pointerId === event.pointerId) {
      nodeDragRef.current = null;
      if (wrapperRef.current?.hasPointerCapture(event.pointerId)) {
        wrapperRef.current.releasePointerCapture(event.pointerId);
      }
      setSelected(dragging.path);
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (pan.moved && event.target === event.currentTarget) setSelected(null);
    panRef.current = null;
    setPanning(false);
  }

  const stageClass = `kn-graph-stage${panning ? " is-panning" : ""}${filtered.length === 1 ? " is-single" : ""}`;

  return (
    <div
      className="kn-graph-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeGraph();
      }}
    >
      <section className="kn-graph" role="dialog" aria-modal="true" aria-labelledby="kn-graph-title">
        <header className="kn-graph-head">
          <div className="kn-graph-heading">
            <span className="kn-graph-mark" aria-hidden="true">
              <Icon name="graph" size={17} />
            </span>
            <div>
              <h2 id="kn-graph-title">关系图谱</h2>
              <p>
                {data
                  ? `${data.totalNodes.toLocaleString()} 篇笔记 · ${data.totalEdges.toLocaleString()} 条双链${
                      indexStatus?.ready ? "" : " · 索引中，结果可能不全"
                    }`
                  : "正在读取索引"}
              </p>
            </div>
          </div>
          <label className="kn-graph-search">
            <Icon name="search" size={14} />
            <input
              autoFocus
              aria-label="搜索图谱笔记"
              placeholder="搜索标题、标签、文件夹或正文…"
              value={query}
              onChange={(event) => {
                setGraphQuery(event.target.value);
                setSelected(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const needle = query.trim();
                if (!needle) return;
                const hit = graph.nodes.find((node) => matchesQuery(node, needle));
                if (hit) {
                  setSelected(hit.path);
                  focusNode(hit);
                }
              }}
            />
            <kbd>Esc 清除</kbd>
          </label>
          <button
            type="button"
            className="kn-icon-btn kn-graph-close"
            aria-label="关闭关系图谱"
            onClick={closeGraph}
          >
            <Icon name="x" />
          </button>
        </header>

        {graphBusy ? (
          <div className="kn-graph-empty">{query ? "正在查找笔记…" : "正在构建图谱…"}</div>
        ) : !data && !loading ? (
          <div className="kn-graph-empty">暂时无法读取图谱，请检查索引状态后重试。</div>
        ) : !data?.nodes.length && !indexStatus?.ready ? (
          <div className="kn-graph-empty">索引建好后即可查看笔记关系图…</div>
        ) : !data?.nodes.length ? (
          <div className="kn-graph-empty">
            当前库没有可显示的笔记。先创建笔记，再用 <code>[[双链]]</code> 把它们连接起来。
          </div>
        ) : query.trim() && graph.matchingCount === 0 ? (
          <div className="kn-graph-empty">
            没有找到匹配的笔记。试试笔记标题、标签、路径或文件夹名称。
          </div>
        ) : filtered.length === 0 ? (
          <div className="kn-graph-empty">
            <span>当前笔记都还没有双链，暂时没有可显示的连接。</span>
            <button type="button" className="kn-btn kn-graph-empty-action" onClick={() => setHideIsolated(false)}>
              显示孤立笔记
            </button>
          </div>
        ) : (
          <div className="kn-graph-stage-wrap">
            <div
              ref={wrapperRef}
              className={stageClass}
              onWheel={onWheel}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onLostPointerCapture={onPointerUp}
            >
              <svg
                className="kn-graph-canvas"
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                role="img"
                aria-label="笔记双链关系图；滚轮缩放，拖动空白平移，拖动节点调整位置"
              >
                <defs>
                  <radialGradient id="kn-graph-vignette" cx="50%" cy="46%" r="70%">
                    <stop offset="0%" stopColor="#1b2a5c" stopOpacity="0.32" />
                    <stop offset="60%" stopColor="#0a1024" stopOpacity="0.12" />
                    <stop offset="100%" stopColor="#050816" stopOpacity="0.5" />
                  </radialGradient>
                  <pattern id="kn-graph-dots" width="26" height="26" patternUnits="userSpaceOnUse">
                    <circle cx="1.2" cy="1.2" r="0.9" fill="rgba(190,210,255,0.16)" />
                  </pattern>
                </defs>
                <rect width={WIDTH} height={HEIGHT} fill="url(#kn-graph-vignette)" />
                <rect width={WIDTH} height={HEIGHT} fill="url(#kn-graph-dots)" />
                <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.scale})`}>
                  {visibleEdges.map((edge) => {
                    const source = nodeMap.get(edge.source);
                    const target = nodeMap.get(edge.target);
                    if (!source || !target || !shownPaths.has(source.path) || !shownPaths.has(target.path)) return null;
                    const sourcePos = positionOf(source);
                    const targetPos = positionOf(target);
                    const relevant =
                      !highlightScope ||
                      (highlightScope.has(edge.source) && highlightScope.has(edge.target));
                    const lit = focusPath
                      ? edge.source === focusPath || edge.target === focusPath
                      : Boolean(matchSet) &&
                        (matchSet!.has(edge.source) || matchSet!.has(edge.target));
                    return (
                      <g key={`${edge.source}:${edge.target}`} className={`kn-graph-edge-group${relevant ? "" : " is-dim"}`}>
                        <line
                          className={`kn-graph-edge${lit ? " is-lit" : ""}`}
                          x1={sourcePos.x}
                          y1={sourcePos.y}
                          x2={targetPos.x}
                          y2={targetPos.y}
                          strokeWidth={Math.min(4.5, 1 + Math.log2(edge.count + 1))}
                        />
                      </g>
                    );
                  })}
                  {filtered.map((node) => {
                    const pos = positionOf(node);
                    const emphasized = !highlightScope || highlightScope.has(node.path);
                    const isSelected = selected === node.path;
                    const isHovered = hovered === node.path;
                    const isMatch = Boolean(matchSet?.has(node.path));
                    const isActive = node.path === active;
                    return (
                      <g
                        key={node.path}
                        data-graph-path={node.path}
                        className={`kn-graph-node${isActive ? " is-active" : ""}${
                          emphasized ? "" : " is-dim"
                        }${isSelected ? " is-selected" : ""}${isHovered ? " is-hovered" : ""}${
                          isMatch ? " is-match" : ""
                        }${node.degree === 0 ? " is-isolated" : ""}${
                          node.memoryStrength ? ` is-memory-${node.memoryStrength}` : ""
                        }`}
                        style={{ "--kn-node-color": node.color } as CSSProperties}
                        role="button"
                        tabIndex={
                          isSelected || (!selected && node.path === (active ?? filtered[0]?.path)) ? 0 : -1
                        }
                        aria-label={`${node.title}，${node.degree} 条连接，${node.folder}，${node.memoryLabel}`}
                        onPointerDown={(event) => onNodePointerDown(event, node)}
                        onPointerEnter={() => setHovered(node.path)}
                        onPointerLeave={() => setHovered((current) => (current === node.path ? null : current))}
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          void openGraphNote(node.path);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            if (selected === node.path) void openGraphNote(node.path);
                            else setSelected(node.path);
                          }
                          if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) {
                            event.preventDefault();
                            const buttons = Array.from(
                              event.currentTarget.closest("svg")?.querySelectorAll<SVGGElement>(".kn-graph-node") ?? [],
                            );
                            const index = buttons.indexOf(event.currentTarget);
                            const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
                            buttons[(index + step + buttons.length) % buttons.length]?.focus();
                          }
                          if (event.key === " ") {
                            event.preventDefault();
                            void openGraphNote(node.path);
                          }
                        }}
                      >
                        <circle className="kn-graph-node-halo" cx={pos.x} cy={pos.y} r={node.radius * 3.2} />
                        {node.memoryStrength && (
                          <circle
                            className="kn-graph-node-memory"
                            cx={pos.x}
                            cy={pos.y}
                            r={node.radius + 4.5}
                          />
                        )}
                        <circle
                          className="kn-graph-node-ring"
                          cx={pos.x}
                          cy={pos.y}
                          r={node.radius + (isSelected || isHovered ? 5 : 0)}
                        />
                        <circle className="kn-graph-node-core" cx={pos.x} cy={pos.y} r={node.radius} />
                        <text x={pos.x + node.radius + 8} y={pos.y + 4.5}>
                          {node.title.length > 22 ? `${node.title.slice(0, 21)}…` : node.title}
                        </text>
                        <title>
                          {node.rel} · {node.degree} 条连接 · {node.memoryLabel}（拖动移动，双击打开）
                        </title>
                      </g>
                    );
                  })}
                </g>
              </svg>

              {filtered.length === 1 && filtered[0].degree === 0 && (
                <div className="kn-graph-single-hint" role="note">
                  <span className="kn-graph-single-dot" aria-hidden="true" />
                  只有这一篇笔记。在正文里用 <code>[[双链]]</code> 连到别的笔记，关系网络就会长出来。
                </div>
              )}

              {graph.truncated && (
                <p className="kn-graph-truncated">
                  笔记较多，正在展示关联最强的 600 篇；可搜索其余笔记及相邻关系。
                </p>
              )}
            </div>

            <div className="kn-graph-controls" role="group" aria-label="图谱视图控制">
              <button type="button" aria-label="放大图谱" title="放大（+）" onClick={() => zoomBy(1.2)}>
                <Icon name="plus" size={14} />
              </button>
              <button type="button" aria-label="缩小图谱" title="缩小（-）" onClick={() => zoomBy(1 / 1.2)}>
                <Icon name="minus" size={14} />
              </button>
              <button type="button" className="kn-graph-fit" aria-label="适应窗口" title="适应窗口" onClick={fitView}>
                适应
              </button>
              <span className="kn-graph-controls-sep" aria-hidden="true" />
              <button
                type="button"
                className={`kn-graph-toggle${hideIsolated ? " is-on" : ""}`}
                aria-pressed={hideIsolated}
                disabled={isolatedCount === 0}
                title={isolatedCount === 0 ? "没有孤立笔记" : `隐藏 ${isolatedCount} 篇没有双链的笔记`}
                onClick={() => setHideIsolated((value) => !value)}
              >
                只看有连接
              </button>
            </div>

            {displaySelected && (
              <aside className="kn-graph-detail" aria-label="所选笔记详情">
                <div className="kn-graph-detail-head">
                  <span className="kn-graph-detail-dot" style={{ background: displaySelected.color }} aria-hidden="true" />
                  <div className="kn-graph-detail-title-wrap">
                    <h3>{displaySelected.title}</h3>
                    <p title={displaySelected.rel}>{displaySelected.rel}</p>
                  </div>
                  {selected && (
                    <button
                      type="button"
                      className="kn-graph-detail-close"
                      aria-label="关闭详情"
                      onClick={() => setSelected(null)}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  )}
                </div>
                <div className="kn-graph-detail-stats">
                  <span>{displaySelected.words.toLocaleString("en-US")} 字</span>
                  <span>{displaySelected.degree} 条连接</span>
                  <span>{displaySelected.folder}</span>
                </div>
                <div className="kn-graph-detail-tags">
                  {displaySelected.tags.length > 0 ? (
                    displaySelected.tags.slice(0, 12).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="kn-graph-tag"
                        title={`搜索标签「${tag}」`}
                        onClick={() => {
                          setGraphQuery(tag);
                          setSelected(null);
                        }}
                      >
                        {tag}
                      </button>
                    ))
                  ) : (
                    <span className="kn-graph-detail-muted">还没有标签</span>
                  )}
                </div>
                <div className="kn-graph-detail-related">
                  <div className="kn-graph-detail-label">关联笔记</div>
                  {neighborsOf(displaySelected.path).length > 0 ? (
                    neighborsOf(displaySelected.path).slice(0, 8).map(({ node, count, direction }) => (
                      <button
                        key={node.path}
                        type="button"
                        className="kn-graph-linked"
                        title={`${node.title} · ${count} 条双链`}
                        onClick={() => {
                          setSelected(node.path);
                          focusNode(node);
                        }}
                      >
                        <span className="kn-graph-linked-dot" style={{ background: node.color }} aria-hidden="true" />
                        <span className="kn-graph-linked-name">{node.title}</span>
                        <span className="kn-graph-linked-meta">
                          {direction === "out" ? "→" : direction === "in" ? "←" : "↔"} {count}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="kn-graph-detail-muted">
                      {filtered.length === 1
                        ? "这是当前唯一的笔记。"
                        : "还没有双链。在正文里写 [[另一篇笔记]] 就能建立连接。"}
                    </p>
                  )}
                </div>
                <div className="kn-graph-detail-actions">
                  <button
                    type="button"
                    className="kn-graph-detail-open"
                    onClick={() => void openGraphNote(displaySelected.path)}
                  >
                    打开笔记
                    <Icon name="arrow-up" size={12} />
                  </button>
                  <button
                    type="button"
                    className="kn-graph-detail-focus"
                    onClick={() => focusNode(displaySelected)}
                  >
                    居中查看
                  </button>
                </div>
              </aside>
            )}
          </div>
        )}

        <footer className="kn-graph-foot">
          <div className="kn-graph-foot-info">
            <span className="kn-graph-foot-count">
              {appliedQuery ? `${matchingVisibleCount.toLocaleString()} 个匹配 · ` : ""}
              {data?.totalNodes.toLocaleString() ?? 0} 篇笔记 · {data?.totalEdges.toLocaleString() ?? 0} 条连接
            </span>
            <span className="kn-graph-foot-hint">滚轮缩放 · 拖动空白平移 · 拖动节点调整 · 双击打开</span>
          </div>
          <div className="kn-graph-foot-right">
            <div className="kn-graph-folder-legend" aria-label="文件夹配色">
              {folders.slice(0, 6).map((entry) => (
                <span key={entry.folder} className="kn-graph-folder">
                  <i style={{ background: entry.color }} aria-hidden="true" />
                  {entry.folder.length > 8 ? `${entry.folder.slice(0, 7)}…` : entry.folder}
                </span>
              ))}
              {folders.length > 6 && <span className="kn-graph-folder-more">+{folders.length - 6}</span>}
            </div>
            <div className="kn-graph-actions">
              <span className="kn-graph-legend is-green">记得牢 ≥ 90%</span>
              <span className="kn-graph-legend is-yellow">开始模糊 70–89%</span>
              <span className="kn-graph-legend is-red">快忘了 &lt; 70%</span>
              <button type="button" className="kn-btn kn-graph-reset" onClick={clearView}>
                重置
              </button>
            </div>
          </div>
        </footer>
      </section>
    </div>
  );
}

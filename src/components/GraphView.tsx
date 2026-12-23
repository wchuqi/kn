import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import type { GraphData, GraphEdge, GraphNode } from "../lib/bridge";
import { closeGraph, openGraphNote, setGraphQuery } from "../app/controller";
import { strengthLabel, type MemoryBrief } from "../lib/memory";
import { useStore } from "../lib/store";
import { Icon } from "./icons";

const WIDTH = 1200;
const HEIGHT = 760;
const MAX_LAYOUT_NODES = 600;
const MAX_LAYOUT_EDGES = 3_000;
const MIN_SCALE = 0.35;
const MAX_SCALE = 2.8;

interface PositionedNode extends SimulationNodeDatum {
  path: string;
  rel: string;
  title: string;
  degree: number;
  radius: number;
  memoryStrength: MemoryBrief["strength"] | null;
  memoryLabel: string;
}

interface GraphTransform {
  x: number;
  y: number;
  scale: number;
}

interface GraphLink extends SimulationLinkDatum<PositionedNode> {
  source: string | PositionedNode;
  target: string | PositionedNode;
  count: number;
}

function layout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  memoryBriefs: Record<string, MemoryBrief>,
  query: string,
): { nodes: PositionedNode[]; edges: GraphLink[]; truncated: boolean; matchingCount: number } {
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: GraphNode): boolean => !needle || `${node.title} ${node.rel}`.toLocaleLowerCase().includes(needle);
  const sorted = [...nodes].sort(
    (a, b) => Number(matches(b)) - Number(matches(a)) || b.degree - a.degree || a.rel.localeCompare(b.rel),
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
      return [
        node.path,
        {
          ...node,
          radius: 5 + Math.min(14, Math.sqrt(node.degree) * 2),
          memoryStrength: brief?.strength ?? null,
          memoryLabel: brief ? `${strengthLabel(brief.strength)} · 保持率 ${Math.round(brief.retention * 100)}%` : "未参与复习",
        },
      ];
    }),
  );
  const layoutEdges = edges.filter(
    (edge) => positions.has(edge.source) && positions.has(edge.target),
  );
  const links: GraphLink[] = [...layoutEdges]
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
    .slice(0, MAX_LAYOUT_EDGES)
    .map((edge) => ({ ...edge }));

  const simulation = forceSimulation([...positions.values()])
    .force(
      "link",
      forceLink<PositionedNode, GraphLink>(links)
        .id((node) => node.path)
        .distance((link) => {
          const source = typeof link.source === "string" ? positions.get(link.source) : link.source;
          return 64 + Math.max(0, maxDegree - (source?.degree ?? 0)) * 2;
        })
        .strength(0.34),
    )
    .force("charge", forceManyBody<PositionedNode>().strength(-125).distanceMax(300))
    .force("collide", forceCollide<PositionedNode>((node) => node.radius + 19).iterations(2))
    .force("center", forceCenter(WIDTH / 2, HEIGHT / 2))
    .force("x", forceX<PositionedNode>(WIDTH / 2).strength(0.018))
    .force("y", forceY<PositionedNode>(HEIGHT / 2).strength(0.018))
    .alphaDecay(0.035)
    .stop();

  simulation.tick(36);
  const placedNodes = [...positions.values()];
  if (placedNodes.length > 1) {
    const minX = Math.min(...placedNodes.map((node) => node.x ?? 0));
    const maxX = Math.max(...placedNodes.map((node) => node.x ?? 0));
    const minY = Math.min(...placedNodes.map((node) => node.y ?? 0));
    const maxY = Math.max(...placedNodes.map((node) => node.y ?? 0));
    const scale = Math.min(1, (WIDTH - 128) / Math.max(1, maxX - minX), (HEIGHT - 112) / Math.max(1, maxY - minY));
    const offsetX = (WIDTH - (maxX - minX) * scale) / 2 - minX * scale;
    const offsetY = (HEIGHT - (maxY - minY) * scale) / 2 - minY * scale;
    for (const node of placedNodes) {
      node.x = (node.x ?? 0) * scale + offsetX;
      node.y = (node.y ?? 0) * scale + offsetY;
      node.radius = Math.max(4, node.radius * scale);
    }
  }
  return {
    nodes: placedNodes,
    edges: links,
    truncated: matched.length > MAX_LAYOUT_NODES || links.length < layoutEdges.length,
    matchingCount: matched.length,
  };
}

function useGraphData(): GraphData | null {
  return useStore((state) => state.graphData);
}

function useMemoryBriefs(): Record<string, MemoryBrief> {
  return useStore((state) => state.memoryBriefs);
}

export function GraphView() {
  const data = useGraphData();
  const memoryBriefs = useMemoryBriefs();
  const loading = useStore((state) => state.graphLoading);
  const query = useStore((state) => state.graphQuery);
  const appliedQuery = useStore((state) => state.graphDataQuery);
  const indexStatus = useStore((state) => state.indexStatus);
  const active = useStore((state) => state.active);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [transform, setTransform] = useState<GraphTransform>({ x: 0, y: 0, scale: 1 });
  const graph = useMemo(
    () => layout(data?.nodes ?? [], data?.edges ?? [], memoryBriefs, appliedQuery),
    [data, memoryBriefs, appliedQuery],
  );
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.path, node])), [graph.nodes]);
  const filtered = graph.nodes;
  const visible = useMemo(() => new Set(graph.nodes.map((node) => node.path)), [graph.nodes]);
  const selectedNode = graph.nodes.find((node) => node.path === selected) ?? null;
  const matchingVisibleCount = graph.nodes.filter((node) => !appliedQuery || `${node.title} ${node.rel}`.toLocaleLowerCase().includes(appliedQuery.trim().toLocaleLowerCase())).length;
  const graphBusy = loading || appliedQuery !== query;
  const connected = useMemo(() => {
    if (!selected) return new Set<string>();
    const result = new Set<string>([selected]);
    for (const edge of graph.edges) {
      const source = typeof edge.source === "string" ? edge.source : edge.source.path;
      const target = typeof edge.target === "string" ? edge.target : edge.target.path;
      if (source === selected) result.add(target);
      if (target === selected) result.add(source);
    }
    return result;
  }, [graph.edges, selected]);

  const clearSelection = useCallback(() => {
    setSelected(null);
    setGraphQuery("");
    setTransform({ x: 0, y: 0, scale: 1 });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
        if (selected || query) {
          clearSelection();
          event.preventDefault();
          event.stopPropagation();
        } else {
          closeGraph();
          event.preventDefault();
          event.stopPropagation();
          }
        } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && selectedNode) {
          event.preventDefault();
          event.stopPropagation();
          void openGraphNote(selectedNode.path);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [clearSelection, query, selected, selectedNode]);

  function focusNode(node: PositionedNode): void {
    setSelected(node.path);
    const bounds = wrapperRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const scale = Math.min(1.7, transform.scale * 1.12);
    setTransform({
      x: WIDTH / 2 - (node.x ?? WIDTH / 2) * scale,
      y: HEIGHT / 2 - (node.y ?? HEIGHT / 2) * scale,
      scale,
    });
  }

  function onWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const localX = (event.clientX - bounds.left) * WIDTH / bounds.width;
    const localY = (event.clientY - bounds.top) * HEIGHT / bounds.height;
    setTransform((current) => {
      const ratio = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * Math.exp(-event.deltaY * 0.001)));
      const factor = ratio / current.scale;
      return {
        x: localX - (localX - current.x) * factor,
        y: localY - (localY - current.y) * factor,
        scale: ratio,
      };
    });
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest(".kn-graph-node, .kn-graph-edge"))) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.x;
    const deltaY = event.clientY - drag.y;
    if (Math.abs(deltaX) + Math.abs(deltaY) > 3 && !drag.moved) {
      drag.moved = true;
      setPanning(true);
    }
    if (drag.moved) {
      const bounds = wrapperRef.current?.getBoundingClientRect();
      if (!bounds) return;
      setTransform((current) => ({
        ...current,
        x: current.x + event.movementX * WIDTH / bounds.width / current.scale,
        y: current.y + event.movementY * HEIGHT / bounds.height / current.scale,
      }));
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (dragRef.current.moved && event.target === event.currentTarget) setSelected(null);
    dragRef.current = null;
    setPanning(false);
  }

  return (
    <div className="kn-graph-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) closeGraph();
    }}>
      <section className="kn-graph" role="dialog" aria-modal="true" aria-labelledby="kn-graph-title">
        <header className="kn-graph-head">
          <div className="kn-graph-heading">
            <Icon name="graph" size={18} />
            <div><h2 id="kn-graph-title">关系图谱</h2><p>{data ? `${data.totalNodes.toLocaleString()} 篇笔记 · ${data.totalEdges.toLocaleString()} 条双链${indexStatus?.ready ? "" : " · 索引中，结果可能不全"}` : "正在读取索引"}</p></div>
          </div>
          <label className="kn-graph-search"><Icon name="search" size={14} /><input autoFocus aria-label="搜索图谱笔记" placeholder="搜索标题、文件夹或正文…" value={query} onChange={(event) => { setGraphQuery(event.target.value); setSelected(null); }} /><kbd>Esc 清除</kbd></label>
          <button type="button" className="kn-icon-btn" aria-label="关闭关系图谱" onClick={closeGraph}><Icon name="x" /></button>
        </header>
        {graphBusy ? <div className="kn-graph-empty">{query ? "正在查找笔记…" : "正在构建图谱…"}</div> : !data && !loading ? <div className="kn-graph-empty">暂时无法读取图谱，请检查索引状态后重试。</div> : !data?.nodes.length && !indexStatus?.ready ? <div className="kn-graph-empty">索引建好后即可查看笔记关系图…</div> : !data?.nodes.length ? <div className="kn-graph-empty">当前库没有可显示的笔记。先创建笔记，再用 <code>[[双链]]</code> 把它们连接起来。</div> : query.trim() && graph.matchingCount === 0 ? <div className="kn-graph-empty">没有找到匹配的笔记。试试笔记标题、路径或文件夹名称。</div> : filtered.length === 0 ? <div className="kn-graph-empty">没有找到匹配的笔记。试试笔记标题、路径或文件夹名称。</div> : (
          <div ref={wrapperRef} className={`kn-graph-canvas-wrap${panning ? " is-panning" : ""}`} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onLostPointerCapture={onPointerUp} onClick={(event) => { if (!(event.target instanceof Element) || !event.target.closest(".kn-graph-node, .kn-graph-edge")) setSelected(null); }}>
            <svg className="kn-graph-canvas" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="笔记双链关系图；滚轮缩放，拖动空白移动">
              <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.scale})`}>
                {graph.edges.map((edge) => {
                  const sourcePath = typeof edge.source === "string" ? edge.source : edge.source.path;
                  const targetPath = typeof edge.target === "string" ? edge.target : edge.target.path;
                  const source = nodeMap.get(sourcePath);
                  const target = nodeMap.get(targetPath);
                  if (!source || !target || !visible.has(source.path) || !visible.has(target.path)) return null;
                  const relevant = !selected || connected.has(source.path) && connected.has(target.path);
                  return <line key={`${sourcePath}:${targetPath}`} x1={source.x} y1={source.y} x2={target.x} y2={target.y} className={`kn-graph-edge${relevant ? "" : " is-dim"}`} strokeWidth={Math.min(4, 1 + Math.log2(edge.count))}><title>{source.title} → {target.title} · {edge.count} 条双链</title></line>;
                })}
                {filtered.map((node) => {
                  const emphasized = !selected || connected.has(node.path);
                  return <g key={node.path} data-graph-path={node.path} className={`kn-graph-node${node.path === active ? " is-active" : ""}${emphasized ? "" : " is-dim"}${node.memoryStrength ? ` is-memory-${node.memoryStrength}` : ""}`} role="button" tabIndex={selected === node.path || (!selected && node.path === (active ?? graph.nodes[0]?.path)) ? 0 : -1} aria-label={`${node.title}，${node.degree} 条连接，${node.memoryLabel}`} onFocus={() => focusNode(node)} onClick={(event) => { event.stopPropagation(); if (dragRef.current?.moved) return; event.currentTarget.focus(); focusNode(node); }} onDoubleClick={(event) => { event.stopPropagation(); void openGraphNote(node.path); }} onKeyDown={(event) => {
                    if (event.key === "Enter") { event.preventDefault(); if (selected === node.path) void openGraphNote(node.path); else focusNode(node); }
                    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) { event.preventDefault(); const buttons = Array.from(event.currentTarget.closest("svg")?.querySelectorAll<SVGGElement>(".kn-graph-node") ?? []); const index = buttons.indexOf(event.currentTarget); const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1; buttons[(index + step + buttons.length) % buttons.length]?.focus(); }
                    if (event.key === " ") { event.preventDefault(); void openGraphNote(node.path); }
                  }}>
                    <circle cx={node.x} cy={node.y} r={node.radius} />
                    <text x={(node.x ?? 0) + node.radius + 5} y={(node.y ?? 0) + 4}>{node.title.length > 20 ? `${node.title.slice(0, 19)}…` : node.title}</text>
                    <title>{node.rel} · {node.degree} 条连接 · {node.memoryLabel}（双击打开）</title>
                  </g>;
                })}
              </g>
            </svg>
            {graph.truncated && <p className="kn-graph-truncated">笔记较多，正在展示关联最强的 600 篇；可搜索其余笔记及相邻关系。</p>}
          </div>
        )}
        <footer className="kn-graph-foot">
          <span>{appliedQuery ? `${matchingVisibleCount.toLocaleString()} 个匹配 · ` : ""}{data?.totalNodes.toLocaleString() ?? 0} 篇笔记 · {data?.totalEdges.toLocaleString() ?? 0} 条连接 · 滚轮缩放 · 拖动平移 · 点击聚焦 · 双击打开</span>
          <div className="kn-graph-actions">
            <span className="kn-graph-legend is-green">记得牢 ≥ 90%</span>
            <span className="kn-graph-legend is-yellow">开始模糊 70–89%</span>
            <span className="kn-graph-legend is-red">快忘了 &lt; 70%</span>
            <button type="button" className="kn-btn kn-graph-reset" onClick={clearSelection}>重置</button>
            {selectedNode && <button type="button" className="kn-btn is-primary" onClick={() => void openGraphNote(selectedNode.path)}>打开「{selectedNode.title}」</button>}
          </div>
        </footer>
      </section>
    </div>
  );
}

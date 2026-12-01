import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "./api";
import { fitPositions, layoutGraph } from "./utils/graphLayout";

// The page graph: every page as a dot, linked to its sub-pages and to the pages it mentions.
// Drag to move, wheel (or pinch) to zoom, hover to see a page's links, click to open it.

interface Node {
  id: number;
  title: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  icon: string | null;
  parentId: number | null;
}

interface Edge {
  source: number;
  target: number;
  kind: "sub" | "mention";
}

const COLORS: Record<Node["type"], string> = {
  TEXT: "var(--color-indigo)",
  EXCEL: "var(--color-neon-dot)",
  TODO: "var(--color-coral)",
  DATABASE: "var(--color-indigo-light)",
};

export const GraphPage = () => {
  const navigate = useNavigate();
  const [graph, setGraph] = useState<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const [error, setError] = useState("");
  const [showSub, setShowSub] = useState(true);
  const [showMentions, setShowMentions] = useState(true);
  const [hideIsolated, setHideIsolated] = useState(false);
  const [query, setQuery] = useState("");
  const [hovered, setHovered] = useState<number | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    apiFetch("/api/documents/graph")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then(setGraph)
      .catch(() => setError("Le graphe n’a pas pu être chargé."));
  }, []);

  const edges = useMemo(() => (graph?.edges ?? []).filter((edge) => (edge.kind === "sub" ? showSub : showMentions)), [graph, showSub, showMentions]);
  const nodes = useMemo(() => {
    const linked = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
    return (graph?.nodes ?? []).filter((node) => !hideIsolated || linked.has(node.id));
  }, [graph, edges, hideIsolated]);
  // Laid out, then fitted into the view (labels need room below the dots).
  const positions = useMemo(() => fitPositions(layoutGraph(nodes.map((node) => node.id), edges, { size: 900 }), 860, 640), [nodes, edges]);
  const degree = useMemo(() => {
    const counts = new Map<number, number>();
    for (const edge of edges) [edge.source, edge.target].forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
    return counts;
  }, [edges]);
  const neighbours = useMemo(() => {
    if (hovered === null) return null;
    return new Set([hovered, ...edges.filter((edge) => edge.source === hovered || edge.target === hovered).flatMap((edge) => [edge.source, edge.target])]);
  }, [hovered, edges]);
  const needle = query.trim().toLowerCase();
  /** SVG units per screen pixel (the 1000 × 800 view box is fitted inside the element). */
  const unitsPerPixel = () => {
    const rect = svg.current?.getBoundingClientRect();
    return rect && rect.width && rect.height ? Math.max(1000 / rect.width, 800 / rect.height) : 1;
  };
  const matching = (node: Node) => needle && (node.title || "").toLowerCase().includes(needle);

  // Wheel zoom around the pointer (non-passive: the page must not scroll).
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const units = unitsPerPixel();
      const [px, py] = [(event.clientX - rect.left - rect.width / 2) * units, (event.clientY - rect.top - rect.height / 2) * units];
      setView((current) => {
        const scale = Math.min(4, Math.max(0.2, current.scale * Math.exp(-event.deltaY * 0.0015)));
        const ratio = scale / current.scale;
        return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [graph]);

  const toggle = (label: string, value: boolean, set: (value: boolean) => void) => (
    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
      <input type="checkbox" checked={value} onChange={(event) => set(event.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-indigo)]" />
      {label}
    </label>
  );

  return (
    <div className="flex h-[calc(100vh-20px)] min-h-[480px] flex-col max-[839px]:h-[calc(100dvh-55px-56px-env(safe-area-inset-bottom))] max-[839px]:min-h-0">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line-soft px-5 py-3">
        <h1 className="font-display text-xl font-bold text-ink">Graphe des pages</h1>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Trouver une page…" aria-label="Trouver une page dans le graphe" className="input min-h-8 w-52 text-xs" />
        {toggle("Sous-pages", showSub, setShowSub)}
        {toggle("Mentions", showMentions, setShowMentions)}
        {toggle("Masquer les pages isolées", hideIsolated, setHideIsolated)}
        <span className="ml-auto font-mono text-xs text-muted">
          {nodes.length} pages · {edges.length} liens
        </span>
        <button type="button" onClick={() => setView({ x: 0, y: 0, scale: 1 })} className="btn-secondary min-h-8 px-2.5 text-xs">Recentrer</button>
      </header>
      {error ? (
        <p className="m-auto text-sm text-danger-ink">{error}</p>
      ) : !graph ? (
        <p className="m-auto text-sm text-muted">Chargement…</p>
      ) : (
        <svg
          ref={svg}
          role="img"
          aria-label={`Graphe de ${nodes.length} pages et ${edges.length} liens`}
          className="min-h-0 flex-1 cursor-grab touch-none select-none active:cursor-grabbing"
          viewBox="-500 -400 1000 800"
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={(event) => {
            drag.current = { x: event.clientX, y: event.clientY, moved: false };
            // Only a drag from the background captures the pointer (a click on a page stays a click).
            if (event.target === event.currentTarget) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            const units = unitsPerPixel();
            const [dx, dy] = [(event.clientX - drag.current.x) * units, (event.clientY - drag.current.y) * units];
            if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
            drag.current.x = event.clientX;
            drag.current.y = event.clientY;
            setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
          }}
          onPointerUp={() => {
            setTimeout(() => (drag.current = null));
          }}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
            {edges.map((edge, index) => {
              const [a, b] = [positions.get(edge.source), positions.get(edge.target)];
              if (!a || !b) return null;
              const active = neighbours?.has(edge.source) && neighbours.has(edge.target) && (edge.source === hovered || edge.target === hovered);
              return (
                <line
                  key={index}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={active ? "var(--color-ink)" : "var(--color-line-strong)"}
                  strokeWidth={(active ? 1.6 : 1) / Math.sqrt(view.scale)}
                  strokeDasharray={edge.kind === "mention" ? "4 3" : undefined}
                  opacity={neighbours && !active ? 0.25 : 1}
                />
              );
            })}
            {nodes.map((node) => {
              const point = positions.get(node.id);
              if (!point) return null;
              const radius = 5 + Math.min(10, Math.sqrt(degree.get(node.id) ?? 0) * 2.5);
              const dim = (neighbours && !neighbours.has(node.id)) || (needle && !matching(node));
              // All titles on small graphs; on big ones, the hubs, the hovered page's neighbours and matches.
              const label = nodes.length <= 60 || neighbours?.has(node.id) || matching(node) || (degree.get(node.id) ?? 0) >= 3 || view.scale > 1.6;
              return (
                <g
                  key={node.id}
                  transform={`translate(${point.x} ${point.y})`}
                  opacity={dim ? 0.2 : 1}
                  className="cursor-pointer"
                  onPointerEnter={() => setHovered(node.id)}
                  onPointerLeave={() => setHovered(null)}
                  onClick={() => !drag.current?.moved && navigate(`/document/${node.id}`)}
                >
                  <title>{node.title || "Sans titre"}</title>
                  <circle r={radius / Math.sqrt(view.scale)} fill={COLORS[node.type] ?? COLORS.TEXT} stroke="var(--color-paper)" strokeWidth={2 / Math.sqrt(view.scale)} />
                  {matching(node) && <circle r={(radius + 5) / Math.sqrt(view.scale)} fill="none" stroke="var(--color-coral)" strokeWidth={2 / Math.sqrt(view.scale)} />}
                  {label && (
                    <text y={(radius + 13) / Math.sqrt(view.scale)} textAnchor="middle" fontSize={12 / Math.sqrt(view.scale)} fill="var(--color-ink-2)" className="pointer-events-none">
                      {node.icon ? `${node.icon} ` : ""}
                      {(node.title || "Sans titre").slice(0, 32)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      <footer className="flex flex-wrap items-center gap-4 border-t border-line-soft px-5 py-2 text-xs text-muted">
        {(["TEXT", "TODO", "EXCEL", "DATABASE"] as const).map((type) => (
          <span key={type} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS[type] }} />
            {{ TEXT: "Page", TODO: "To-do", EXCEL: "Tableur", DATABASE: "Base" }[type]}
          </span>
        ))}
        <span>— trait plein : sous-page · pointillé : mention</span>
      </footer>
    </div>
  );
};

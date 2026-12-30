import { roundPath } from "./diagrams";
import dagre from "@dagrejs/dagre";
import { useMemo, useState, useId, useEffect, useRef } from "react";
import { Minus, Plus, Scan } from "lucide-react";
export type Tile = {
  id: number;
  title: string;
  sub: string;
  next: number[];
  color?: string;
  hot?: boolean;
  badge?: string;
  visited?: number[];
};
export function Diagram({
  tiles,
  choose,
  compact = false,
}: {
  tiles: Tile[];
  choose: (i: number) => void;
  compact?: boolean;
}) {
  const [zoom, scale] = useState(1),
    [page, setPage] = useState(-1),
    root = useRef<HTMLDivElement>(null),
    marker = useId().replaceAll(":", "") + "p5";
  const focus = tiles.findIndex((b) => b.hot);
  const chunk = 100;
  const offset =
    Math.max(
      0,
      Math.min(
        Math.ceil(tiles.length / chunk) - 1,
        page < 0 ? Math.floor(focus / chunk) : page,
      ),
    ) * chunk;
  const show = tiles.slice(offset, offset + chunk);
  const visible = new Map(show.map((t) => [t.id, t]));
  const w = compact ? 100 : 144,
    h = compact ? 48 : 56;
  const key = show.map((n) => n.id + "-" + n.next.join(".")).join(",");
  const graph = useMemo(() => {
    const g = new dagre.graphlib.Graph()
      .setGraph({
        marginx: 18,
        marginy: 18,
        nodesep: compact ? 12 : 24,
        ranksep: compact ? 28 : 43,
      })
      .setDefaultEdgeLabel(() => ({}));
    show.forEach((n) => g.setNode(String(n.id), { width: w, height: h }));
    show.forEach((n) =>
      n.next.forEach((id) => {
        if (g.hasNode(String(id))) g.setEdge(String(n.id), String(id));
      }),
    );
    if (show.length) dagre.layout(g);
    return g;
  }, [key, w]);
  const { width = 1, height = 1 } = graph.graph();
  useEffect(() => {
    setPage(-1);
  }, [focus]);
  useEffect(() => {
    if (
      zoom > 1 ||
      (root.current && root.current.scrollWidth > root.current.clientWidth)
    )
      root.current
        ?.querySelector(".isHot")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [focus, zoom]);
  const trim = (s: string) =>
    s.length > (compact ? 13 : 19) ? s.slice(0, compact ? 11 : 17) + "…" : s;
  return (
    <div className="diagram5">
      <div className="sheet5" ref={root}>
        {show.length ? (
          <svg
            className="canvas5"
            width={zoom * 100 + "%"}
            height={zoom * 100 + "%"}
            viewBox={"0 0 " + width + " " + height}
            style={{
              maxWidth: width * 1.35 * zoom,
              maxHeight: height * 1.35 * zoom,
            }}
          >
            <defs>
              {["#8ba3bb", "#087b70", "#3971ba"].map((color, i) => (
                <marker
                  key={i}
                  id={marker + i}
                  orient="auto"
                  refX="8"
                  refY="4"
                  markerWidth="6"
                  markerHeight="6"
                  viewBox="0 0 8 8"
                >
                  <path d="M0 0 L8 4 L0 8" fill={color} />
                </marker>
              ))}
            </defs>
            {graph.edges().map((e) => {
              const points = graph.edge(e).points;
              const n = visible.get(+e.v)!;
              const visited = n.visited?.includes(+e.w);
              const connected = !!n.hot || !!visible.get(+e.w)?.hot;
              return (
                <path
                  key={e.v + "-" + e.w}
                  className={
                    visited ? "flow5" : connected ? "link5 adjacent5" : "link5"
                  }
                  data-secondary={focus >= 0 && !visited && !connected}
                  markerEnd={
                    "url(#" + marker + (visited ? 1 : connected ? 2 : 0) + ")"
                  }
                  d={roundPath(points)}
                />
              );
            })}
            {show.map((b) => {
              const { x, y } = graph.node(String(b.id));
              return (
                <g
                  key={b.id}
                  onClick={() => choose(b.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      choose(b.id);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-pressed={!!b.hot}
                  aria-label={b.title + " " + b.sub}
                  className={
                    "tile5 " + (b.color || "ready") + (b.hot ? " isHot" : "")
                  }
                  transform={
                    "translate(" + (x - w / 2) + "," + (y - h / 2) + ")"
                  }
                >
                  <title>
                    {b.title} · {b.sub}
                  </title>
                  {b.hot && (
                    <rect
                      className="ring5"
                      x="-3.5"
                      y="-3.5"
                      width={w + 7}
                      height={h + 7}
                      rx={11}
                    />
                  )}
                  <rect className="card5" width={w} height={h} rx={8} />
                  <text x={w / 2} y={h / 2 - 3}>
                    {trim(b.title)}
                  </text>
                  <text className="tileSub" x={w / 2} y={h / 2 + 14}>
                    {trim(b.sub)}
                  </text>
                  {b.badge && (
                    <g transform={"translate(" + (w - 19) + ",-8)"}>
                      <rect
                        x="-1"
                        y="0"
                        width="30"
                        height="16"
                        fill="#7957bd"
                        rx="7"
                      />
                      <text x="14" y="12" className="badge5">
                        {b.badge}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        ) : (
          <small>等待第一个节点</small>
        )}
      </div>
      <div className="diagramZoom">
        {tiles.length > chunk && (
          <>
            <button
              disabled={!offset}
              onClick={() => setPage(offset / chunk - 1)}
            >
              上页
            </button>
            <small>
              {offset + 1}–{offset + show.length} / {tiles.length}
            </small>
            <button
              disabled={offset + chunk >= tiles.length}
              onClick={() => setPage(offset / chunk + 1)}
            >
              下页
            </button>
          </>
        )}
        <button
          title="缩小图形"
          disabled={zoom <= 1}
          onClick={() => scale(Math.max(1, zoom / 1.4))}
        >
          <Minus />
        </button>
        <button
          title="适应图形"
          onClick={() => {
            scale(1);
            setPage(-1);
          }}
        >
          <Scan />
        </button>
        <button
          title="放大图形"
          disabled={zoom >= 22}
          onClick={() => scale(zoom * 1.4)}
        >
          <Plus />
        </button>
      </div>
    </div>
  );
}

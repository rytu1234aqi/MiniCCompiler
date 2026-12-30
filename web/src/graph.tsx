import type { Focus } from "./focus";
import { useHeat } from "./heat";
import { usePlayback } from "./playback";
import { useId, useRef, memo, useLayoutEffect } from "react";
import { colors, boxes, loopShape, layout } from "./graphLayout";
import { useEffect, useMemo, useState } from "react";
import { roundPath, useCanvas } from "./diagrams";
import {
  Minus,
  Plus,
  Scan,
  Waypoints,
  Flame,
  Workflow,
  ListTree,
  LogIn,
  LogOut,
  GitBranch,
  Repeat2,
  Box as BoxIcon,
} from "lucide-react";
import type { Pos, Result, Jump } from "./types";
const names: Record<string, string> = {
  ENTRY: "入口",
  BLOCK: "基本块",
  BRANCH: "条件分支",
  EXIT: "出口",
  LOOP: "循环体",
};
function codeLine(text: string) {
  return text
    .split(
      /(\b(?:Label|Cjmp|Jmp|Call|Ret|true|false|Param)\b|%t\d+|\bL\d+\b|\b\d+\b)/g,
    )
    .map((part, i) =>
      i % 2 === 0 ? (
        part
      ) : (
        <span
          key={i}
          className={
            /^\d+$/.test(part)
              ? "num"
              : part.startsWith("%")
                ? "tmp"
                : /^L\d/.test(part)
                  ? "dest"
                  : "keyword"
          }
        >
          {part}
        </span>
      ),
    );
}
const CodeLine = memo(function CodeLine({ text }: { text: string }) {
  return <span className="codeLine">{codeLine(text)}</span>;
});
const settings = new WeakMap<
  object,
  { opt: boolean; live: boolean; choice: number }
>();

export function Graph({
  r,
  tree,
  go,
  f,
}: {
  r: Result;
  tree: boolean;
  go: Jump;
  f: Focus;
}) {
  const { multi, linked, presenting } = usePlayback();
  const key = presenting || linked ? undefined : tree ? r.ast : r.after;
  const restored = key ? settings.get(key) : undefined;
  const [opt, setOpt] = useState(restored?.opt ?? r.optimize),
    [live, setLive] = useState(restored?.live ?? false);
  const heat = useHeat(r, opt, go, tree);
  const tip = useId().replaceAll(":", "") + "tip";
  const { zoom, pan, size, fit, adjust, ref } = useCanvas(key);
  const [choice, setRoot] = useState(
    restored?.choice ?? (tree && multi ? -1 : 0),
  );
  useLayoutEffect(() => {
    if (key) settings.set(key, { opt, live, choice });
  }, [key, opt, live, choice]);
  useEffect(() => {
    if (linked) setOpt(r.optimize);
  }, [linked, r.optimize]);
  // Preorder makes each top-level statement a contiguous range in the AST.
  let root = choice;
  if (root > 0 && r.ast[root]?.parent !== 0) root = 0;
  if (choice < 0) {
    root = Math.max(1, f.leaf);
    while (r.ast[root]?.parent > 0) root = r.ast[root].parent;
    if (!r.ast[root]) root = 0;
  }
  const shown = useMemo(() => {
    if (!tree || !root || r.ast[root]?.parent !== 0) return r;
    const stop = r.ast.findIndex((n, i) => i > root && n.parent === 0);
    const ast = r.ast
      .slice(root, stop < 0 ? undefined : stop)
      .map((n) => ({ ...n, parent: n.parent - root }));
    return { ...r, ast };
  }, [r, tree, root]);
  const count = tree ? shown.ast.length : (opt ? r.after : r.before).length;
  const nodes = useMemo(
    () => (count > 320 ? [] : boxes(shown, tree, opt, live)),
    [shown, tree, opt, live, count],
  );
  const wide = tree && nodes.length <= 12 && size[0] > size[1] * 1.35;
  const roomForLoop = size[0] > size[1] * 0.96 && size[0] >= 282;
  const loop = useMemo(
    () => (!tree && roomForLoop ? loopShape(nodes) : undefined),
    [tree, nodes, roomForLoop],
  );
  const slim = !!loop && size[0] < 620;
  const compact = !!loop && (slim || size[1] < 436);
  const g = useMemo(
    () =>
      nodes.length ? layout(nodes, tree, wide, loop, compact, slim) : null,
    [nodes, tree, wide, loop, compact, slim],
  );
  const w = g?.graph().width || 1,
    h = g?.graph().height || 1;
  const scale =
    Math.min(presenting ? 1.28 : 1.15, size[0] / w, size[1] / h) * zoom;
  // Only animate an explicit change of graph variant. Dragging, scrolling
  // and timeline playback must follow input on the next frame.
  const drawing = useRef<HTMLDivElement>(null);
  const previous = useRef<string>();
  const variant = [tree, opt, live, choice].join("/");
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = variant;
    if (
      !before ||
      before === variant ||
      !drawing.current ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const animation = drawing.current.animate(
      [
        { opacity: 0.65, translate: "0 3px" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 145, easing: "ease-out" },
    );
    return () => animation.cancel();
  }, [variant]);
  const controls = (
    <div className="zoom">
      <button disabled={zoom <= 0.4} title="缩小" onClick={() => adjust(0.8)}>
        <Minus />
      </button>
      <span>{Math.round(scale * 100)}%</span>
      <button disabled={zoom >= 12} title="放大" onClick={() => adjust(1.25)}>
        <Plus />
      </button>
      <button title="适应画布" onClick={fit}>
        <Scan />
      </button>
    </div>
  );
  const related = new Set<number>();
  const highlighted = new Set<number>();
  const blocks = opt ? r.after : r.before;
  nodes.forEach((b, i) => {
    const selected = tree
      ? f.matches(b.pos)
      : b.positions.some((_, k) =>
          (opt ? f.optimized : f.raw).has(blocks[i].begin + k),
        );
    if (heat.active ? heat.op?.block === i : selected) highlighted.add(i);
  });
  for (const [i, b] of nodes.entries()) {
    if (highlighted.has(i)) b.next.forEach((n) => related.add(n));
    if (b.next.some((n) => highlighted.has(n))) related.add(i);
  }

  return (
    <>
      <div className="tools graphBar">
        {tree ? <ListTree /> : <Workflow />}
        <b>{tree ? "抽象语法树" : "控制流图"}</b>
        <small>
          {count} 个{tree ? "节点" : "基本块"}
        </small>
        {tree && (
          <>
            <div className="spacer" />
            <label className="select">
              {choice < 0
                ? "跟随源码 · L" + (r.ast[root]?.pos.line ?? 1)
                : root && r.ast[root]
                  ? "第 " + r.ast[root].pos.line + " 行 · " + r.ast[root].kind
                  : "全部语句"}{" "}
              ▾
              <select
                value={choice}
                aria-label="选择语法子树"
                onChange={(e) => {
                  const i = +e.target.value;
                  setRoot(i);
                  fit();
                  if (i > 0) go(r.ast[i].pos);
                }}
              >
                <option value={0}>全部语句</option>
                {r.ast.map((n, i) =>
                  n.parent === 0 ? (
                    <option key={i} value={i}>
                      第 {n.pos.line} 行 · {n.kind} {n.text}
                    </option>
                  ) : null,
                )}
                <option value={-1}>跟随源码</option>
              </select>
            </label>
          </>
        )}
        {!tree && (
          <>
            <div className="spacer" />
            <button
              className={heat.active ? "active" : ""}
              disabled={!heat.vm}
              title={heat.vm ? "显示全程计数并回放路径" : "请先点击运行"}
              aria-pressed={heat.active}
              onClick={heat.toggle}
            >
              <Flame />
              执行热图
            </button>
            <button
              className={live ? "active" : ""}
              aria-pressed={live}
              onClick={() => {
                setLive(!live);
                fit();
              }}
            >
              <Waypoints />
              活跃变量
            </button>
            {linked ? (
              <small>{opt ? "优化后" : "原始"} · 同步回放</small>
            ) : (
              <div className="switch">
                {["原始", "优化后"].map((s, i) => (
                  <button
                    key={s}
                    className={+opt === i ? "chosen" : ""}
                    aria-pressed={+opt === i}
                    onClick={() => {
                      fit();
                      heat.pause();
                      setOpt(!!i);
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div
        ref={ref}
        className={
          "canvas " +
          (tree ? "astSheet" : "cfgSheet") +
          (loop ? " loopSheet" : "") +
          (compact ? " compactLoop" : "") +
          (slim ? " slimLoop" : "")
        }
        role="group"
        aria-label={tree ? "抽象语法树画布" : "控制流图画布"}
      >
        {!g ? (
          <div className="empty">
            {count > 320
              ? "图形超过 320 个节点，请缩短示例或查看 JSON"
              : "暂无可展示的节点"}
          </div>
        ) : (
          <>
            <div
              ref={drawing}
              className="drawing"
              style={{
                width: w,
                height: h,
                transform:
                  "translate(" +
                  ((size[0] - w * scale) / 2 + pan[0]) +
                  "px," +
                  ((size[1] - h * scale) / 2 + pan[1]) +
                  "px) scale(" +
                  scale +
                  ")",
              }}
            >
              <svg width={w} height={h}>
                <defs>
                  {colors.map((c, i) => (
                    <marker
                      id={tip + i}
                      key={i}
                      markerWidth="7"
                      markerHeight="7"
                      refX="6.4"
                      refY="3.5"
                      orient="auto"
                    >
                      <path d="M0 0L7 3.5L0 7Z" fill={c} />
                    </marker>
                  ))}
                </defs>
                {g.edges().map((e) => {
                  const path = g.edge(e).points,
                    b = nodes[+e.v],
                    idx = tree
                      ? 0
                      : b.next.length === 2
                        ? 1 + b.next.indexOf(+e.w)
                        : +e.w <= +e.v
                          ? 3
                          : 0;
                  const edge = g.edge(e) as unknown as {
                    x?: number;
                    y?: number;
                  };
                  const mid = path[Math.floor(path.length / 2)];
                  const label = loop
                    ? (g.edge(e) as unknown as { label?: number[] }).label
                    : undefined;
                  const hits = heat.active
                    ? heat.vm?.edgeHits[+e.v][b.next.indexOf(+e.w)]
                    : undefined;
                  const crossing = heat.edges.has(e.v + "-" + e.w);
                  const edgeText =
                    ["", "真", "假", "回边"][idx] +
                    (heat.active ? (idx === 0 ? "×" : " ×") + (hits ?? 0) : "");
                  const lw =
                    (idx === 3 ? 48 : idx === 0 ? 12 : 32) +
                    (heat.active ? 18 + String(hits ?? 0).length * 9 : 0);
                  return (
                    <g
                      key={e.v + "-" + e.w}
                      className={
                        crossing
                          ? "travelling"
                          : !heat.active &&
                              highlighted.size &&
                              !highlighted.has(+e.v) &&
                              !highlighted.has(+e.w)
                            ? "secondaryEdge"
                            : ""
                      }
                      data-count={hits}
                    >
                      <path
                        d={roundPath(path)}
                        stroke={colors[idx]}
                        strokeWidth={crossing ? 4 : hits ? 2.8 : 2}
                        opacity={hits === 0 ? 0.25 : 1}
                        strokeLinejoin="round"
                        fill="none"
                        markerEnd={"url(#" + tip + idx + ")"}
                        strokeDasharray={idx === 2 ? "6 4" : ""}
                      />
                      {label && (idx > 0 || heat.active) ? (
                        <g
                          transform={
                            "translate(" + label[0] + "," + label[1] + ")"
                          }
                        >
                          <rect
                            x={-lw / 2}
                            y="-11.5"
                            rx="7"
                            width={lw}
                            height="23"
                            fill="#fff"
                            stroke={colors[idx]}
                            strokeOpacity=".42"
                          />
                          <text
                            y="4.5"
                            textAnchor="middle"
                            fontSize="12.5"
                            fontWeight="600"
                            fill={colors[idx]}
                          >
                            {edgeText}
                          </text>
                        </g>
                      ) : (
                        (idx > 0 || heat.active) && (
                          <text
                            x={edge.x ?? mid.x + (mid.x > w / 2 ? -9 : 8)}
                            textAnchor={
                              edge.x !== undefined
                                ? "middle"
                                : mid.x > w / 2
                                  ? "end"
                                  : "start"
                            }
                            y={(edge.y ?? mid.y) + 4}
                            fontSize={13}
                            fontWeight="bold"
                            fill={colors[idx]}
                          >
                            {["", "T", "F", "↺"][idx]}
                            {heat.active ? " ×" + hits : ""}
                          </text>
                        )
                      )}
                    </g>
                  );
                })}
              </svg>
              {nodes.map((b, i) => {
                const n = g.node(String(i));
                const visits = heat.active ? heat.vm?.blockHits[i] : undefined;
                const current = heat.op?.block === i;
                const Kind =
                  b.meta === "ENTRY"
                    ? LogIn
                    : b.meta === "EXIT"
                      ? LogOut
                      : b.meta === "BRANCH"
                        ? GitBranch
                        : b.meta === "LOOP"
                          ? Repeat2
                          : BoxIcon;
                return (
                  <section
                    key={i}
                    data-kind={tree ? b.title : b.meta}
                    data-visits={visits}
                    data-distance={
                      highlighted.size
                        ? highlighted.has(i)
                          ? "current"
                          : related.has(i)
                            ? "near"
                            : "far"
                        : undefined
                    }
                    className={"node" + (current ? " currentBlock" : "")}
                    style={
                      {
                        left: n.x - n.width / 2,
                        top: n.y - n.height / 2,
                        width: n.width,
                        height: n.height,
                        "--accent": b.color,
                        background:
                          visits === undefined
                            ? undefined
                            : visits
                              ? "color-mix(in srgb, #76dfc8 " +
                                Math.round(
                                  5 +
                                    (24 * Math.log1p(visits)) /
                                      Math.log1p(heat.max),
                                ) +
                                "%, white)"
                              : "#f1f4fa",
                      } as React.CSSProperties
                    }
                  >
                    <button
                      className={
                        "nodeHead " + (tree && f.matches(b.pos) ? "lit" : "")
                      }
                      title={[b.title, b.meta].filter(Boolean).join(" · ")}
                      onClick={() => go(b.pos)}
                    >
                      {tree ? <i /> : <Kind />}
                      {b.title}
                      {visits !== undefined && <strong>{visits} 次</strong>}
                      <em>{tree ? b.meta : names[b.meta] || b.meta}</em>
                    </button>
                    {b.lines.map((text, k) => {
                      const index =
                        tree || k >= b.positions.length
                          ? -1
                          : (opt ? r.after : r.before)[i].begin + k;
                      const access = heat.mark(index);
                      return (
                        <button
                          key={k}
                          title={text}
                          data-access={access || undefined}
                          className={
                            "instruction " +
                            (index >= 0 && heat.op?.ir === index
                              ? "executing "
                              : "") +
                            ((
                              tree
                                ? f.matches(b.pos)
                                : k < b.positions.length &&
                                  (opt ? f.optimized : f.raw).has(
                                    (opt ? r.after : r.before)[i].begin + k,
                                  )
                            )
                              ? "lit"
                              : "")
                          }
                          onClick={() => go(b.positions[k] || b.pos)}
                        >
                          {tree ? text : <CodeLine text={text} />}
                          {access && <strong>{access}</strong>}
                        </button>
                      );
                    })}
                  </section>
                );
              })}
            </div>
            {tree && controls}
          </>
        )}
      </div>
      {!tree && (
        <div className={"cfgTray" + (heat.active ? " replaying" : "")}>
          {g && controls}
          {heat.active ? (
            heat.tools
          ) : (
            <div className="legend">
              <span>真分支</span>
              <span>假分支</span>
              <span>回边</span>
            </div>
          )}
        </div>
      )}
    </>
  );
}

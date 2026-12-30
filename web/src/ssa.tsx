import { roundPath } from "./diagrams";
import { useId, useMemo, useState, useRef, useEffect } from "react";
import dagre from "@dagrejs/dagre";
import {
  ChevronDown,
  GitMerge,
  Network,
  ArrowUpRight,
  CheckCircle2,
} from "lucide-react";
import type { Definition, Jump, Result, Phi } from "./types";
import { usePlayback } from "./playback";
import "./ssa.css";
type Props = { r: Result; go: Jump; graph: boolean };
const bb = (id: number) => (id < 0 ? "入口" : "BB" + id);
const list = (ids: number[]) => ids.map(bb).join(" · ") || "∅";
function firstBlock(r: Result, fn?: number) {
  const blocks = r.ssa.blocks;
  const ids = blocks
    .map((_, i) => i)
    .filter((i) => fn === undefined || blocks[i].fn === fn);
  return (
    ids.find((i) =>
      blocks[i].phis.some((x) => x.inputs.every((a) => a.pred < i)),
    ) ??
    ids.find((i) => blocks[i].phis.length) ??
    ids[0] ??
    0
  );
}
function Diagram({
  r,
  active,
  phi,
  tree,
  pick,
}: {
  r: Result;
  active: number;
  phi?: Phi;
  tree: boolean;
  pick: (i: number) => void;
}) {
  const uid = useId().replaceAll(":", "") + "arrow";
  const blocks = r.ssa.blocks,
    fn = blocks[active].fn;
  const data = useMemo(() => {
    const ids = blocks
      .map((_, i) => i)
      .filter((i) => blocks[i].fn === fn && (!tree || blocks[i].reachable));
    if (ids.length > 160) return null;
    const g = new dagre.graphlib.Graph()
      .setGraph({
        rankdir: "TB",
        nodesep: 19,
        ranksep: 34,
        marginx: 14,
        marginy: 12,
      })
      .setDefaultEdgeLabel(() => ({}));
    for (const id of ids) g.setNode(String(id), { width: 66, height: 32 });
    for (const i of ids)
      for (const j of tree ? blocks[i].children : r.before[i].next)
        g.setEdge(String(i), String(j));
    dagre.layout(g);
    return g;
  }, [r, tree, fn]);
  const sources = phi?.inputs.map((x) => x.pred) ?? [];
  const width = data?.graph().width || 1,
    height = data?.graph().height || 1;
  return (
    <div className="ssaDiagram">
      <h4>
        {tree ? <Network /> : <GitMerge />}
        {tree ? "支配树" : "控制流图"}
        <small>{tree ? "IDOM" : "CFG"}</small>
      </h4>
      <div>
        {!data ? (
          <p>超过 160 个节点，使用上方基本块列表检查关系。</p>
        ) : (
          <svg
            role="group"
            aria-label={tree ? "支配树图形" : "控制流图形"}
            viewBox={"0 0 " + width + " " + height}
            style={{
              minWidth: Math.max(width * 0.8, 140),
              height: Math.max(208, Math.min(height * 1.2, 460)),
            }}
          >
            <defs>
              {["#91a1b9", "#197c72", "#b9c4d2"].map((fill, i) => (
                <marker
                  key={i}
                  id={uid + i}
                  viewBox="0 0 9 8"
                  refX="8.5"
                  refY="4"
                  markerWidth="7"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M0 0 L9 4 L0 8Z" fill={fill} />
                </marker>
              ))}
            </defs>
            {data.edges().map((e) => {
              const from = +e.v,
                to = +e.w;
              const live = tree || blocks[from].edges.includes(to);
              const focus = tree
                ? to === active
                : to === active && sources.includes(from);
              const kind = !live ? 2 : focus ? 1 : 0;
              return (
                <path
                  data-focus={focus}
                  data-secondary={
                    !focus && live && from !== active && to !== active
                  }
                  key={e.v + "-" + e.w}
                  fill="none"
                  d={roundPath(data.edge(e).points)}
                  stroke={["#91a1b9", "#197c72", "#b9c4d2"][kind]}
                  strokeDasharray={live ? undefined : "4 4"}
                  strokeWidth={focus ? 2 : 1.4}
                  markerEnd={"url(#" + uid + kind + ")"}
                />
              );
            })}
            {data.nodes().map((key) => {
              const i = +key,
                n = data.node(key);
              const kind =
                i === active
                  ? "picked"
                  : sources.includes(i)
                    ? "source"
                    : blocks[active].dom.includes(i)
                      ? "dominates"
                      : !blocks[i].executable
                        ? "inactive"
                        : "";
              return (
                <g
                  key={key}
                  className={kind}
                  data-related={!!kind && kind !== "inactive"}
                  aria-pressed={i === active}
                  transform={"translate(" + n.x + " " + n.y + ")"}
                  role="button"
                  tabIndex={0}
                  aria-label={(tree ? "支配树 " : "控制流 ") + bb(i)}
                  onClick={() => pick(i)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pick(i);
                    }
                  }}
                >
                  <title>
                    {bb(i) +
                      " · " +
                      (blocks[i].executable ? "可执行" : "未激活") +
                      " · " +
                      blocks[i].phis.length +
                      " 个 φ"}
                  </title>
                  {i === active && (
                    <rect
                      className="pickedRing"
                      x="-35"
                      y="-18"
                      width="70"
                      height="36"
                      rx="10"
                    />
                  )}
                  <rect x="-32" y="-15" width="64" height="30" rx="7" />
                  <text y="4" textAnchor="middle">
                    {bb(i)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
function Version({ v }: { v: Definition }) {
  return (
    <>
      {v.name}
      {v.constant !== undefined && <small> = {v.constant}</small>}
    </>
  );
}
export function SSAView({ r, go, graph }: Props) {
  const { point, selectPoint } = usePlayback();
  const { blocks, rows, effects } = r.ssa;
  const [lower, setLower] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const selected =
    point && blocks[point.block] ? point : { block: firstBlock(r), phi: 0 };
  const id = selected.block,
    block = blocks[id],
    fn = block?.fn;
  const phi = block?.phis[selected.phi];
  const ids = blocks.map((_, i) => i).filter((i) => blocks[i].fn === fn);
  const group = fn < 0 ? "main" : r.functions[fn]?.name;
  const count = ids.reduce((n, b) => n + blocks[b].phis.length, 0);
  function reveal(query: string) {
    const root = box.current,
      node = root?.querySelector<HTMLElement>(query);
    if (!root || !node) return;
    const delta =
      node.getBoundingClientRect().top - root.getBoundingClientRect().top;
    if (delta < 22 || delta > root.clientHeight - 55)
      root.scrollTop += delta - root.clientHeight * 0.48;
  }
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [r, fn]);
  useEffect(() => {
    if (point) reveal('[data-block="' + id + '"]');
  }, [point]);
  if (!block) return <div className="empty">当前程序没有基本块</div>;
  const pick = (i: number, idx = 0) => {
    selectPoint({ block: i, phi: idx });
    const range = r.before[i];
    const row =
      r.raw
        .slice(range.begin, range.end)
        .find((x) => !x.text.startsWith("Label ")) ?? r.raw[range.begin];
    go(row.pos);
  };
  const jump = (v: Definition) => {
    if (v.row >= 0) {
      reveal('[data-line="' + v.row + '"]');
      go(r.raw[v.row].pos);
    } else if (v.block >= 0)
      pick(
        v.block,
        blocks[v.block].phis.findIndex((x) => x.dst.id === v.id),
      );
    else {
      const s = r.symbols.find((x) => x.slot === v.slot);
      if (s) go(s.pos);
    }
  };
  const summary = effects[fn];
  const choices = [-1, ...r.functions.map((_, i) => i)].filter((v) =>
    blocks.some((b) => b.fn === v),
  );
  const paramNames = (args: number[]) =>
    args.map((k) => r.symbols[r.functions[fn].params[k]].name + "[]");
  return (
    <div className="ssaPane">
      <div className="ssaBar">
        <label className="select">
          {group}()
          <ChevronDown />
          <select
            aria-label={graph ? "图形函数" : "SSA 函数"}
            value={fn}
            onChange={(e) => pick(firstBlock(r, +e.target.value))}
          >
            {choices.map((v) => (
              <option key={v} value={v}>
                {v < 0 ? "main" : r.functions[v].name}
              </option>
            ))}
          </select>
        </label>
        <label className="select">
          {bb(id)}
          <ChevronDown />
          <select
            aria-label={graph ? "图形基本块" : "SSA 基本块"}
            value={id}
            onChange={(e) => pick(+e.target.value)}
          >
            {ids.map((i) => (
              <option key={i} value={i}>
                {bb(i)}
                {blocks[i].phis.length ? " · φ × " + blocks[i].phis.length : ""}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        {graph ? (
          <small>{ids.length} 个基本块</small>
        ) : (
          <>
            <small>{count} 个 φ</small>
            <button
              className={lower ? "active" : ""}
              aria-pressed={lower}
              onClick={() => setLower(!lower)}
            >
              {lower ? "显示 SSA" : "消除 φ"}
            </button>
          </>
        )}
      </div>
      {graph ? (
        <div className="ssaScroll">
          <div className="ssaKey">
            <span>当前块</span>
            <span>φ 来源</span>
            <span>支配节点</span>
            <small>虚线为未激活边</small>
          </div>
          <div className="ssaGraphs">
            {[false, true].map((t) => (
              <Diagram
                key={+t}
                r={r}
                tree={t}
                active={id}
                phi={phi}
                pick={(i) => pick(i)}
              />
            ))}
          </div>
          <section className="ssaDetail">
            <h4>
              {bb(id)} · 支配关系{" "}
              <small className={block.executable ? "ok" : ""}>
                {block.executable
                  ? "SCCP 可执行"
                  : block.reachable
                    ? "SCCP 未激活"
                    : "不可达"}
              </small>
            </h4>
            <div className="relation">
              {[
                ["直接支配节点", block.idom < 0 ? "—" : bb(block.idom)],
                ["支配边界", list(block.frontier)],
                ["支配集合", list(block.dom)],
                ["前驱节点", list(block.pred)],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            {phi && (
              <p>
                进入 {bb(id)} 时，{phi.dst.name} 从实际到达的前驱中取值。
              </p>
            )}
          </section>
          {summary && (
            <section className="ssaDetail">
              <h4>{group} · 跨函数副作用</h4>
              <div className="effectLine">
                <span>
                  读取　
                  {[
                    ...summary.reads.map((i) => r.names[i]),
                    ...paramNames(summary.readsArgs),
                  ].join(", ") || "无"}
                </span>
                <span>
                  写入　
                  {[
                    ...summary.writes.map((i) => r.names[i]),
                    ...paramNames(summary.writesArgs),
                  ].join(", ") || "无"}
                </span>
                {summary.io && <span>产生输出</span>}
                {summary.trap && <span>可能触发检查</span>}
                {summary.recursive && <span>递归</span>}
              </div>
            </section>
          )}
        </div>
      ) : (
        <>
          <div className="ssaExplain">
            {phi ? (
              <>
                <div>
                  <b>{lower ? "φ 消除" : phi.dst.name + " = φ"}</b>
                  {phi.inputs.map((x) => (
                    <button
                      key={x.pred}
                      className={x.live ? "" : "notLive"}
                      onClick={() => jump(x)}
                      title="跳至来源定义"
                    >
                      {bb(x.pred)} · <Version v={x} />
                      <ArrowUpRight />
                    </button>
                  ))}
                </div>
                <small>
                  {lower
                    ? "各前驱版本都写入槽 " +
                      phi.dst.slot +
                      "（" +
                      r.names[phi.dst.slot] +
                      "），同槽复制已消除。"
                    : "点击 φ 行追踪来源，点击上方版本跳至定义。"}
                </small>
              </>
            ) : (
              <small>
                {count
                  ? "选中含 φ 的块，查看每条前驱边传入的版本。"
                  : "该函数没有需要合并的活跃标量版本。"}{" "}
                数组保留在内存中。
              </small>
            )}
          </div>
          <div className="ssaHeads">
            <b>原始 TAC</b>
            <b>{lower ? "还原槽位 · TAC" : "静态单赋值 · SSA"}</b>
          </div>
          <div className="ssaScroll ssaCode" ref={box}>
            {ids.map((i) => {
              const b = blocks[i],
                range = r.before[i];
              return (
                <section
                  key={i}
                  data-block={i}
                  className={
                    (i === id ? "current " : "") +
                    (b.executable ? "" : "unreached")
                  }
                >
                  <button className="ssaBlock" onClick={() => pick(i)}>
                    <b>{bb(i)}</b>
                    <small>
                      {b.pred.length ? "前驱 " + list(b.pred) : "入口"}
                    </small>
                    <span className="spacer" />
                    {!b.executable && <small>未激活</small>}
                    {b.phis.length > 0 && <span>φ × {b.phis.length}</span>}
                  </button>
                  {b.phis.map((entry, j) => (
                    <button
                      className={
                        "phiRow " +
                        (phi === entry ? "chosen" : "") +
                        (phi?.inputs.some((v) => v.id === entry.dst.id)
                          ? " fromPhi"
                          : "")
                      }
                      key={j}
                      onClick={() => pick(i, j)}
                      aria-pressed={phi === entry}
                    >
                      <GitMerge />
                      {lower ? (
                        <>
                          <CheckCircle2 />
                          合并至 {r.names[entry.dst.slot]} · 槽 {entry.dst.slot}
                        </>
                      ) : (
                        <code>
                          {entry.dst.name} = φ(
                          {entry.inputs.map((v) => v.name).join(", ")})
                        </code>
                      )}
                    </button>
                  ))}
                  {rows.slice(range.begin, range.end).map((x, k) => {
                    const j = k + range.begin,
                      raw = r.raw[j];
                    const from = phi?.inputs.some((v) => v.row === j);
                    const use =
                      phi && (x.a === phi.dst.id || x.b === phi.dst.id);
                    return (
                      <button
                        key={j}
                        data-line={j}
                        className={
                          "ssaLine" + (from ? " fromPhi" : use ? " phiUse" : "")
                        }
                        onClick={() => {
                          selectPoint({ block: i, phi: 0 });
                          go(raw.pos);
                        }}
                      >
                        <code>
                          <em>{j}</em>
                          {raw.text}
                        </code>
                        <code>{lower ? x.restored : x.text}</code>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

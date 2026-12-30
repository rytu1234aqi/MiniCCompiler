import { Timeline } from "./Timeline";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Cpu,
  Network,
  GitCompareArrows,
  X,
  Download,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  RotateCcw,
} from "lucide-react";
import type { Image, Controller, Frame, RVLine } from "./rv";
import type { Result, Jump } from "./types";
import "./backend.css";
import { ringOrder } from "./graphLayout";

type Metrics = {
  maxFrame: number;
  spills: number;
  loads: number;
  stores: number;
  steps: number;
  allocUs: number;
  samples: number;
  instructions: number;
  status: string;
  detail: string;
};
export type Review = {
  linear: Metrics;
  graph: Metrics;
  baseline: Metrics;
  before: RVLine[];
  assembly: string;
  hits: number[];
  alternative: Frame[];
  passes: string[];
};
type Props = {
  im: Image;
  r: Result;
  c: Controller;
  go: Jump;
  save: (name: string, text: string) => void;
};
type Data = Props & { lab: Review; close: () => void };
const palette = [
  "#00776e",
  "#315cc2",
  "#8248ad",
  "#c04469",
  "#52762d",
  "#9d4e28",
  "#0e7898",
  "#53529a",
];
const tint = (id: number) =>
  id < 0 ? "#b4690d" : palette[id === 9 ? 0 : id - 17];
const loc = (im: Image, v: Frame["intervals"][number]) =>
  v.reg === -1 ? v.offset + "(sp)" : im.abi[v.reg];
const amount = (n: number) => n.toLocaleString("en-US");
function Outcome({ m }: { m: Metrics }) {
  const ok = m.status === "equal" || m.status === "trap";
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <span className={"beStatus " + (ok ? "ok" : "")} title={m.detail}>
      <Icon />
      {m.status === "trap"
        ? "异常一致"
        : ok
          ? "结果一致"
          : m.status === "idle"
            ? "未执行"
            : m.status === "limit"
              ? "执行受限"
              : "结果不同"}
    </span>
  );
}
function Algorithms({ lab, im, c }: Data) {
  return (
    <div className="beCard beAlgorithms">
      <div className="beAlgo caption">
        <span>分配算法</span>
        <span>最大栈帧</span>
        <span>溢出数</span>
        <span>访存次数</span>
        <span>动态指令</span>
        <span>分配耗时</span>
        <span>对照 VM</span>
      </div>
      {(["linear", "graph"] as const).map((key) => {
        const m = lab[key],
          active = key === im.allocator;
        return (
          <button
            className={"beAlgo " + (active ? "chosen" : "")}
            key={key}
            disabled={c.pending}
            aria-pressed={active}
            onClick={() =>
              c.configure({ mask: im.machineMask, graph: key === "graph" })
            }
          >
            <b>
              <i />
              {key === "graph" ? "图着色" : "线性扫描"}
            </b>
            <span>{m.maxFrame} B</span>
            <span>{m.spills}</span>
            <span title={"读 " + m.loads + " 次 · 写 " + m.stores + " 次"}>
              {im.run ? amount(m.loads + m.stores) : "—"}
            </span>
            <span>{im.run ? amount(m.steps) : "—"}</span>
            <span title={m.samples + " 次分配的均值"}>
              {m.allocUs ? m.allocUs.toFixed(1) : "≈ 0"} μs
            </span>
            <Outcome m={m} />
          </button>
        );
      })}
    </div>
  );
}
// Swapping adjacent vertices only changes crossings between edges incident
// to those two vertices. Count those pairs in cyclic order and accept only
// strict improvements. The allocator order and display rows stay untouched.
function Allocation(props: Data) {
  const { im, r, lab } = props;
  const [fn, select] = useState<number>(),
    [picked, pick] = useState<number>();
  const linear = im.allocator === "linear" ? im.layouts : lab.alternative;
  const graph = im.allocator === "graph" ? im.layouts : lab.alternative;
  const max = graph.reduce((x, y) =>
    x.intervals.length >= y.intervals.length ? x : y,
  );
  const g = graph.find((x) => x.fn === fn) ?? max;
  const l = linear.find((x) => x.fn === g.fn)!;
  const f = im.allocator === "graph" ? g : l;
  const nodes = f.intervals;
  const neighbors = useMemo(() => {
    const m = new Map<number, Set<number>>(
      g.intervals.map((x) => [x.slot, new Set<number>()]),
    );
    for (const [u, v] of g.edges) {
      m.get(u)!.add(v);
      m.get(v)!.add(u);
    }
    return m;
  }, [g]);
  const slotIndex = useMemo(
    () => new Map(nodes.map((v, i) => [v.slot, i])),
    [nodes],
  );
  const candidates = useMemo(() => new Set(g.candidates), [g]);
  const order = useMemo(() => new Map(g.order.map((s, i) => [s, i + 1])), [g]);
  const focus = nodes.find((x) => x.slot === picked) ?? nodes[0];
  const [cursor, seek] = useState<number>();
  const table = useRef<HTMLDivElement>(null);
  const n = nodes.length,
    last = 2 * n,
    step = im.allocator === "graph" ? Math.min(last, cursor ?? last) : last;
  const cut = step <= n ? step : last - step;
  const present = (s: number) => order.get(s)! > cut;
  const stage =
    step === last
      ? "分配完成"
      : step === 0
        ? "初始图"
        : step <= n
          ? "简化 " + step + " / " + n
          : "着色 " + (step - n) + " / " + n;
  function advance(value: number) {
    const to = Math.min(last, Math.max(0, value));
    seek(to);
    if (to > 0) pick(g.order[to <= n ? to - 1 : last - to]);
  }
  useEffect(() => seek(undefined), [g]);
  const adjacent = focus ? neighbors.get(focus.slot)! : new Set<number>();
  const large = nodes.length > 26;
  const show = large
    ? [focus, ...nodes.filter((x) => adjacent.has(x.slot)).slice(0, 23)]
    : nodes;
  const ring = useMemo(() => ringOrder(nodes, neighbors), [nodes, neighbors]);
  const points = new Map(
    (large ? show : ring).map((v, i) => {
      const n = show.length;
      const phase = (2 * Math.PI * i) / n - Math.PI / 2;
      // Compensate for the smaller arc lengths on the sides of the ellipse.
      const t = phase + 0.092 * Math.sin(2 * phase);
      const factor = n <= 1 ? 0 : n <= 3 ? 0.72 : 1;
      return [
        v.slot,
        [266 + Math.cos(t) * 225 * factor, 185 + Math.sin(t) * 155 * factor],
      ];
    }),
  );
  const edges = g.edges
    .filter(
      ([a, b]) => points.has(a) && points.has(b) && present(a) && present(b),
    )
    .sort(
      (x, y) => Number(x.includes(focus.slot)) - Number(y.includes(focus.slot)),
    );
  const [sorted, sort] = useState(false);
  useEffect(() => {
    const scroll = table.current,
      row = scroll?.querySelector<HTMLElement>(".chosen");
    if (scroll && row) {
      const top =
        row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      if (top < 0 || top + row.offsetHeight > scroll.clientHeight)
        scroll.scrollTop += top - (scroll.clientHeight - row.offsetHeight) / 2;
    }
  }, [focus, sorted]);
  const rows = sorted
    ? [...nodes].sort((a, b) => order.get(a.slot)! - order.get(b.slot)!)
    : nodes;
  return (
    <>
      <Algorithms {...props} />
      <div className="beBoard">
        <div className="beCard beMap">
          <div className="beHeading">
            <strong>寄存器冲突图</strong>
            <small>
              {nodes.length} 顶点 · {g.edges.length} 条边
            </small>
            <div className="spacer" />
            <select
              aria-label="冲突图函数"
              value={g.fn}
              onChange={(e) => {
                select(+e.target.value);
                pick(undefined);
              }}
            >
              {graph.map((x) => (
                <option key={x.fn} value={x.fn}>
                  {x.fn < 0 ? "程序入口" : r.functions[x.fn].name}
                </option>
              ))}
            </select>
          </div>
          {focus ? (
            <>
              <svg
                className="beNetwork"
                role="group"
                aria-label="寄存器冲突图"
                viewBox="0 0 532 370"
              >
                {edges.map(([u, v]) => {
                  const [x1, y1] = points.get(u)!,
                    [x2, y2] = points.get(v)!;
                  return (
                    <line
                      key={u + "-" + v}
                      data-endpoints={u + "," + v}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      className={
                        u === focus.slot || v === focus.slot ? "beEdge" : ""
                      }
                    />
                  );
                })}
                {show.map((v) => {
                  const [x, y] = points.get(v.slot)!,
                    selected = v === focus,
                    assigned = step > n && present(v.slot),
                    ink = assigned ? tint(v.reg) : "#64778c";
                  const name = r.names[v.slot],
                    short = name.replace(/@\d+$/, ""),
                    label = short.length <= 5 ? short : "v" + v.slot;
                  const radius =
                    show.length > 19 ? 18 : show.length > 14 ? 19 : 23;
                  return (
                    <g
                      transform={"translate(" + x + "," + y + ")"}
                      key={v.slot}
                      role="button"
                      aria-label={name + " · " + loc(im, v)}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          pick(v.slot);
                        }
                      }}
                      onClick={() => pick(v.slot)}
                      data-slot={v.slot}
                      aria-pressed={selected}
                      data-neighbor={adjacent.has(v.slot)}
                      data-reg={v.reg}
                      data-removed={!present(v.slot)}
                      opacity={present(v.slot) || selected ? 1 : 0.2}
                    >
                      <title>
                        {name +
                          " · " +
                          loc(im, v) +
                          " · 相邻 " +
                          neighbors.get(v.slot)!.size +
                          " 个变量"}
                      </title>
                      {selected && (
                        <circle
                          className="beRing"
                          r={radius + 5}
                          fill="none"
                          stroke={ink}
                          opacity=".35"
                          strokeWidth="3"
                        />
                      )}
                      <circle
                        r={radius}
                        className="beDot"
                        fill={
                          selected
                            ? ink
                            : adjacent.has(v.slot) && present(v.slot)
                              ? "color-mix(in srgb," + ink + " 7%,white)"
                              : "#fff"
                        }
                        stroke={ink}
                        strokeWidth="2"
                        strokeDasharray={
                          assigned && v.reg < 0 ? "4 2" : undefined
                        }
                      />
                      <text
                        y={-2}
                        fill={selected ? "white" : ink}
                        fontSize={label.length > 3 ? 10 : 13}
                        fontWeight="700"
                      >
                        {label}
                      </text>
                      <text
                        y={10}
                        fontSize={10}
                        fill={selected ? "white" : "#52667d"}
                      >
                        {!present(v.slot)
                          ? "移除"
                          : !assigned
                            ? "待定"
                            : v.reg < 0
                              ? "栈"
                              : im.abi[v.reg]}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {im.allocator === "graph" && (
                <div className="beWalk">
                  <button title="从冲突图开始" onClick={() => advance(0)}>
                    <RotateCcw />
                  </button>
                  <button
                    title="上一步分配"
                    disabled={!step}
                    onClick={() => advance(step - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <Timeline
                    min={0}
                    max={last}
                    value={step}
                    aria-label="图着色过程"
                    aria-valuetext={stage}
                    onChange={(e) => advance(+e.target.value)}
                  />
                  <button
                    title="下一步分配"
                    disabled={step === last}
                    onClick={() => advance(step + 1)}
                  >
                    <ChevronRight />
                  </button>
                  <button title="查看最终分配" onClick={() => advance(last)}>
                    {stage}
                  </button>
                </div>
              )}
              <div className="beLegend">
                {Array.from(new Set(nodes.map((v) => v.reg)))
                  .sort((a, b) => (a < 0 ? 99 : a) - (b < 0 ? 99 : b))
                  .map((reg) => (
                    <span key={reg}>
                      <i style={{ background: tint(reg) }} />
                      {reg < 0 ? "溢出到栈" : im.abi[reg]}
                    </span>
                  ))}
              </div>
              <p className="beHint">
                {large
                  ? "显示当前顶点及至多 23 个邻居，完整分配见右表。"
                  : "点击顶点，查看不能共用寄存器的变量。"}{" "}
                虚线表示栈槽，实线颜色对应寄存器。
              </p>
            </>
          ) : (
            <p className="beHint">此过程没有需要分配的标量。</p>
          )}
        </div>
        <div className="beCard bePositions">
          <div className="beHeading">
            <strong>分配明细</strong>
            <small>
              当前帧 {f.bytes} B · 溢出 {f.spills}
            </small>
            <div className="spacer" />
            <button
              className={sorted ? "on" : ""}
              aria-pressed={sorted}
              onClick={() => sort(!sorted)}
            >
              按简化顺序
            </button>
          </div>
          <div className="beVertex caption">
            <span>变量</span>
            <span>度数</span>
            <span>简化序</span>
            <span>线性扫描</span>
            <span>图着色</span>
          </div>
          <div className="beList" ref={table}>
            {rows.map((v) => {
              const s = v.slot,
                at = order.get(s)!;
              const i = slotIndex.get(s)!;
              const graphV = g.intervals[i],
                linearV = l.intervals[i];
              return (
                <button
                  key={s}
                  className={
                    "beVertex " +
                    (focus === v ? "chosen" : adjacent.has(s) ? "neighbor" : "")
                  }
                  onClick={() => pick(s)}
                  title={r.names[s] + " · TAC " + v.begin + "–" + v.end}
                >
                  <span>{r.names[s]}</span>
                  <span>{neighbors.get(s)?.size}</span>
                  <span>
                    {at}
                    {candidates.has(s) ? " *" : ""}
                  </span>
                  <span style={{ color: tint(linearV.reg) }}>
                    {loc(im, linearV)}
                  </span>
                  <span style={{ color: tint(graphV.reg) }}>
                    {step <= n || !present(s) ? "—" : loc(im, graphV)}
                  </span>
                </button>
              );
            })}
          </div>
          {focus && (
            <div className="beFocus">
              <b>{r.names[focus.slot]}</b>　{adjacent.size} 个冲突 · 移除时剩余{" "}
              {
                Array.from(adjacent).filter(
                  (s) => order.get(s)! > order.get(focus.slot)!,
                ).length
              }{" "}
              个 · 第 {order.get(focus.slot)} 个移除 · 第{" "}
              {nodes.length + 1 - order.get(focus.slot)!} 个着色
              <p>
                {candidates.has(focus.slot)
                  ? "被选为候选溢出点。"
                  : "简化时度数低于寄存器预算。"}
                {g.intervals[nodes.indexOf(focus)].reg < 0
                  ? "回填时没有可用颜色，分配栈槽。"
                  : "回填时分到 " +
                    loc(im, g.intervals[nodes.indexOf(focus)]) +
                    "。"}{" "}
                星号标出候选点。
              </p>
            </div>
          )}
        </div>
      </div>
      <p className="beHint">
        两种算法共享
        TAC、寄存器预算与机器优化开关。上表统计全程序，访存为加载与存储次数之和。分配耗时含活跃分析和布局检查，分别采样{" "}
        {lab.linear.samples} / {lab.graph.samples} 次。
      </p>
    </>
  );
}
const kinds = { merge: "合并", delete: "删除", move: "移动", replace: "替换" };
function align(im: Image, lab: Review) {
  const bySource = new Map<number, Image["edits"]>();
  for (const edit of im.edits) {
    if (!bySource.has(edit.source)) bySource.set(edit.source, []);
    bySource.get(edit.source)!.push(edit);
  }
  const result: {
    left: number;
    right: number;
    source: number;
    edits: Image["edits"];
  }[] = [];
  const push = (left: number, right: number, source: number) =>
    result.push({ left, right, source, edits: bySource.get(source) ?? [] });
  let left = 0;
  im.code.forEach((line, j) => {
    const i = line.origin;
    if (
      i < left ||
      (i > left && bySource.get(i)?.some((x) => x.kind === "move"))
    ) {
      push(-1, j, i);
      return;
    }
    while (left < i) {
      push(left, -1, left);
      left++;
    }
    push(i, j, i);
    left = i + 1;
  });
  while (left < lab.before.length) {
    push(left, -1, left);
    left++;
  }
  return result;
}
const countText = (n: number | undefined) => (n == null ? "—" : amount(n));
function Cell({
  i,
  code,
  hits,
}: {
  i: number;
  code: RVLine[];
  hits?: number[];
}) {
  const x = code[i];
  if (!x) return <span className="beBlank" />;
  return (
    <span className="beInst">
      <small>{i}</small>
      <code>
        {x.labels.length > 0 && <em>{x.labels.join(": ")}:</em>}
        {x.text}
      </code>
      <b title="实际执行次数">{countText(hits?.[i])}</b>
    </span>
  );
}
function Diff({ im, lab, c, r, go, close, save }: Data) {
  const [only, filter] = useState(true),
    [page, change] = useState(0);
  const before = lab.baseline,
    after = lab[im.allocator];
  const rows = useMemo(
    () => align(im, lab).filter((x) => !only || x.edits.length),
    [im, only],
  );
  const n = 80,
    max = Math.max(0, Math.ceil(rows.length / n) - 1),
    at = Math.min(page, max);
  const total = (x: Metrics) => x.loads + x.stores;
  const metrics: [string, number, number][] = [
    ["静态指令", before.instructions, after.instructions],
    ["动态指令", before.steps, after.steps],
    ["加载", before.loads, after.loads],
    ["存储", before.stores, after.stores],
    ["最大帧 · B", before.maxFrame, after.maxFrame],
  ];
  const setMask = (mask: number) => {
    change(0);
    c.configure({ mask, graph: im.allocator === "graph" });
  };
  return (
    <>
      <div className="beCard beCounts">
        {metrics.map(([label, start, end], i) => {
          const known = !!im.run || i === 0 || i === 4;
          return (
            <div key={label}>
              <small>{label}</small>
              <strong>
                {known ? amount(start) : "—"}
                <ArrowRight />
                {known ? amount(end) : "—"}
              </strong>
            </div>
          );
        })}
      </div>
      <div className="beCard beOptions">
        <div className="beHeading">
          <strong>机器优化开关</strong>
          <small>
            固定 {r.optimize ? "优化后" : "原始"} TAC 与
            {im.allocator === "graph" ? "图着色" : "线性扫描"}分配
          </small>
          <div className="spacer" />
          <button disabled={c.pending} onClick={() => setMask(511)}>
            全开
          </button>
          <button disabled={c.pending} onClick={() => setMask(0)}>
            全关
          </button>
        </div>
        <div className="bePasses">
          {lab.passes.map((name, i) => {
            const bit = 1 << i,
              count = im.edits.filter((x) => x.pass === bit).length;
            return (
              <label
                key={name}
                className={im.machineMask & bit ? "selected" : ""}
              >
                <input
                  type="checkbox"
                  checked={!!(im.machineMask & bit)}
                  aria-label={name}
                  disabled={c.pending}
                  onChange={() => setMask(im.machineMask ^ bit)}
                />
                {name}
                <b title="改写记录数">{count}</b>
              </label>
            );
          })}
        </div>
      </div>
      <div className="beCard">
        <div className="beHeading beDiffTop">
          <strong>汇编对照</strong>
          <label>
            <input
              type="checkbox"
              checked={only}
              onChange={(e) => {
                filter(e.target.checked);
                change(0);
              }}
            />
            仅看改写
          </label>
          <div className="spacer" />
          {max > 0 && (
            <>
              <button
                title="上一页指令"
                disabled={!at}
                onClick={() => change(at - 1)}
              >
                <ChevronLeft />
              </button>
              {at + 1} / {max + 1}
              <button
                title="下一页指令"
                disabled={at === max}
                onClick={() => change(at + 1)}
              >
                <ChevronRight />
              </button>
            </>
          )}
          <button onClick={() => save("rv-before.s", lab.assembly)}>
            <Download />
            优化前
          </button>
          <button onClick={() => save("rv-after.s", im.assembly)}>
            <Download />
            优化后
          </button>
        </div>
        <div className="beDiffScroll" key={String(only) + at + im.machineMask}>
          <div className="beDiffGrid caption">
            <span>
              优化前 <Outcome m={before} />
              <i>次数</i>
            </span>
            <span>改写原因</span>
            <span>
              优化后 <Outcome m={after} />
              <i>次数</i>
            </span>
          </div>
          {rows
            .slice(at * n, (at + 1) * n)
            .map(({ left, right, source, edits }, j) => {
              const latest = edits.at(-1),
                x = lab.before[source];
              const target = edits.find((e) => e.into >= 0)?.into;
              const link =
                target == null
                  ? -1
                  : im.code.findIndex((x) => x.origin === target);
              const ir = (r.optimize ? r.optimized : r.raw)[x.ir];
              return (
                <button
                  className={"beDiffGrid " + (latest?.kind ?? "")}
                  key={j}
                  data-origin={source}
                  title={
                    (ir
                      ? "第 " + ir.pos.line + " 行 · " + ir.text
                      : "运行环境") + " · 点击定位"
                  }
                  onClick={() => {
                    close();
                    if (right >= 0 || link >= 0)
                      c.inspect(right >= 0 ? right : link);
                    else if (ir) go(ir.pos);
                  }}
                >
                  <Cell
                    i={left}
                    code={lab.before}
                    hits={im.run ? lab.hits : undefined}
                  />
                  <span className="beWhy">
                    {edits.map((e, k) => (
                      <span key={k}>
                        <b>{kinds[e.kind]}</b> {lab.passes[Math.log2(e.pass)]}
                        {e.kind === "merge"
                          ? " → 原 #" + e.into
                          : e.kind === "move" && left < 0
                            ? " ← 原 #" + e.source
                            : ""}
                      </span>
                    ))}
                  </span>
                  <Cell i={right} code={im.code} hits={im.run?.hits} />
                </button>
              );
            })}
        </div>
        {!rows.length && (
          <p className="beHint">
            所选规则没有改写指令。取消「仅看改写」可查看完整汇编。
          </p>
        )}
      </div>
      <p className="beHint">
        每侧为指令序号、汇编和实测执行次数。点击行可回到工作台定位。
        {im.run &&
          "总访存 " + total(before) + " → " + total(after) + " 次。"}{" "}
        保留原指令编号追踪合并及移动。
      </p>
    </>
  );
}
export function BackendLab(props: Props) {
  const { im, c, r, save } = props;
  const dlg = useRef<HTMLDialogElement>(null);
  const [machine, setMachine] = useState(false);
  const close = () => dlg.current?.close();
  const lab = im.lab;
  const graph = !!c.settings?.graph;
  const select = (value: boolean) =>
    c.configure({ graph: value, mask: c.settings?.mask ?? 511 });
  const view = lab ? { ...props, close, lab } : undefined;
  return (
    <>
      <button
        title="寄存器分配与机器优化"
        aria-haspopup="dialog"
        className={"beOpen " + (lab ? "active" : "")}
        onClick={() => {
          if (c.play) c.toggle();
          if (!c.settings) select(true);
          dlg.current?.showModal();
        }}
      >
        <Cpu />
        后端实验
      </button>
      {createPortal(
        <dialog
          ref={dlg}
          className="beDialog"
          aria-label="RV32IM 后端实验"
          aria-busy={c.pending}
          data-allocator={im.allocator}
          data-mask={im.machineMask}
          data-budget={im.budget}
        >
          <div className="beHeader">
            <Cpu />
            <strong>RV32IM 后端实验</strong>
            <small>{r.optimize ? "优化后 TAC" : "原始 TAC"}</small>
            <div className="spacer" />
            <button
              title="导出后端实验 JSON"
              disabled={!lab || c.pending}
              onClick={() =>
                save(
                  "MiniC-RV32IM.json",
                  JSON.stringify(
                    {
                      names: r.names,
                      functions: r.functions,
                      optimization: r.optimize,
                      passes: r.passes,
                      riscv: im,
                    },
                    null,
                    2,
                  ),
                )
              }
            >
              <Download />
              <span>导出记录</span>
            </button>
            <button
              title="恢复线性扫描与原始指令"
              onClick={() => {
                close();
                c.setBudget(8);
                c.configure(undefined);
              }}
            >
              <RotateCcw />
              <span>恢复默认</span>
            </button>
            <button title="关闭后端实验" onClick={close}>
              <X />
            </button>
          </div>
          <div className="beToolbar">
            <div className="beTabs">
              <button
                className={!machine ? "on" : ""}
                aria-pressed={!machine}
                onClick={() => setMachine(false)}
              >
                <Network />
                寄存器分配
              </button>
              <button
                className={machine ? "on" : ""}
                aria-pressed={machine}
                onClick={() => setMachine(true)}
              >
                <GitCompareArrows />
                机器优化
              </button>
            </div>
            <div className="spacer" />
            <div className="beChoice">
              <button
                disabled={c.pending}
                aria-pressed={!graph}
                onClick={() => select(false)}
              >
                线性扫描
              </button>
              <button
                disabled={c.pending}
                aria-pressed={graph}
                onClick={() => select(true)}
              >
                图着色
              </button>
            </div>
            <select
              disabled={c.pending}
              aria-label="实验寄存器预算"
              value={c.budget}
              onChange={(e) => c.setBudget(+e.target.value)}
            >
              {[8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} 个寄存器
                </option>
              ))}
            </select>
          </div>
          <div className="beBody" key={String(machine)}>
            {!im.run && (
              <p className="beHint">
                当前仅编译，回到编辑器运行程序后可查看动态指标。
              </p>
            )}
            {c.pending && (
              <div role="status" className="beWaiting">
                重新生成并核对机器码…
              </div>
            )}
            {view && (machine ? <Diff {...view} /> : <Allocation {...view} />)}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}

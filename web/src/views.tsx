import { Verification } from "./Verification";
import { RVPanel } from "./rv";
import { LiveView } from "./lab";
import { Journey } from "./journey";
import { CallTree } from "./tree";
import { Debugger } from "./debugger";
import { CallStack } from "./calls";
import { SSAView } from "./ssa";
import { arrayLabel, typeLabel } from "./types";
import { memo, useMemo, useState, useLayoutEffect, useRef } from "react";
import { PassReplay } from "./passes";
import { Trace, DataFlow } from "./trace";
import { focus, type Focus } from "./focus";
import { Graph } from "./graph";
import { Statistics } from "./statistics";
import { display, type Result, type Jump, type Item } from "./types";
type Props = { r: Result; go: Jump; f: Focus };
export const tabs = [
  "Token",
  "AST",
  "符号表",
  "三地址码",
  "CFG",
  "目标代码",
  "虚拟机",
  "追踪",
  "数据流",
  "性能统计",
  "调用栈",
  "SSA",
  "支配树",
  "编译动画",
  "现场调试",
  "调用树",
  "RISC-V",
  "寄存器",
];
// Entries live only as long as the compiler result that owns the rows.
const offsets = new WeakMap<object, [number, number]>();
function useTablePosition(rows: object, shown = true) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !shown) return;
    const [x, y] = offsets.get(rows) ?? [0, 0];
    el.scrollLeft = x;
    el.scrollTop = y;
    return () => {
      offsets.set(rows, [el.scrollLeft, el.scrollTop]);
    };
  }, [rows, shown]);
  return ref;
}
function Table({
  heads,
  items,
  cells,
  go,
  active,
}: {
  heads: string[];
  items: { pos: Item["pos"] }[];
  cells: (i: number) => React.ReactNode[];
  go: Jump;
  active: (i: number) => boolean;
}) {
  return (
    <div className="scroll" ref={useTablePosition(items)}>
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map(({ pos }, i) => (
            <tr
              key={i}
              className={active(i) ? "lit" : ""}
              onClick={() => go(pos)}
            >
              {cells(i).map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Diff({ r, go, f }: Props) {
  const [replay, setReplay] = useState(false);
  const position = useTablePosition(r.raw, !replay);
  const mapped = useMemo(() => {
    const mapped = new Map<number, { i: number; text: string }>();
    r.optimized.forEach((x, i) => {
      const prior = mapped.get(x.origin);
      if (prior) prior.text += "\n" + x.text;
      else mapped.set(x.origin, { i, text: x.text });
    });
    return mapped;
  }, [r]);
  return (
    <>
      <div className="tools">
        <b>优化对比</b>
        <button
          className={replay ? "active" : ""}
          onClick={() => setReplay(!replay)}
        >
          {replay ? "返回总览" : "逐阶段回放"}
        </button>
        <div className="spacer" />
        <small>
          {!r.optimize ? "O0 对照预览 · " : ""}折叠 {r.folded} · 传播{" "}
          {r.propagated} · 删除 {r.removed} · 窥孔{" "}
          {(r.optimize ? r : r.alt!)?.eliminated.length} 对
        </small>
      </div>
      {r.comparison && (
        <div className="compare">
          <span
            className={
              r.comparison.equal === false
                ? "bad"
                : r.comparison.equal
                  ? "ok"
                  : ""
            }
          >
            {r.comparison.status !== "equal"
              ? r.comparison.detail +
                (r.comparison.first ? " · 首次差异 " + r.comparison.first : "")
              : r.comparison.equal
                ? r.vm?.output.length
                  ? "顶层变量与程序输出一致"
                  : "两次执行的顶层变量一致"
                : "两次执行结果不同"}
          </span>
          <span>
            执行步数　{r.comparison.raw} → {r.comparison.optimized}
          </span>
        </div>
      )}
      {replay ? (
        <PassReplay r={r} go={go} f={f} />
      ) : (
        <div className="scroll" ref={position}>
          {!!r.comparison?.stages.length && (
            <Verification result={r.comparison} compact />
          )}
          <div className="split title">
            <b>原始 TAC · {r.raw.length}</b>
            <b>优化后 · {r.optimized.length}</b>
          </div>
          {r.raw.map((x, i) => {
            const y = mapped.get(i);
            return (
              <div
                className={
                  "split " +
                  (f.raw.has(i) || (y && f.optimized.has(y.i)) ? "lit" : "")
                }
                key={i}
              >
                <button
                  className={!y ? "removed" : ""}
                  onClick={() => go(x.pos)}
                >
                  <em>{i}</em>
                  {x.text}
                </button>
                <button
                  className={!y ? "void" : x.text !== y.text ? "changed" : ""}
                  onClick={() => go(x.pos)}
                >
                  <em>{y?.i}</em>
                  {y?.text || "—"}
                  <small>{r.changes[i].reasons.join(" · ")}</small>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
export function View({
  tab,
  r,
  go,
  selection,
}: {
  tab: number;
  r: Result;
  go: Jump;
  selection?: Item["pos"];
}) {
  if (tab === 16 || tab === 17)
    return <RVPanel r={r} go={go} selection={selection} machine={tab === 17} />;
  if (tab === 13) return <Journey r={r} go={go} />;
  if (tab === 14) return <LiveView r={r} go={go} />;
  if (tab === 15) return <CallTree r={r} go={go} />;
  const f = focus(r, selection);
  if (tab === 11 || tab === 12)
    return <SSAView r={r} go={go} graph={tab === 12} />;
  if (tab === 10) return <CallStack r={r} go={go} />;
  if (tab === 9) return <Statistics r={r} />;
  if (tab === 7) return <Trace r={r} f={f} go={go} />;
  if (tab === 8) return <DataFlow r={r} f={f} go={go} />;
  if (tab === 0)
    return (
      <Table
        heads={["#", "类型", "词素", "行 : 列"]}
        items={r.tokens}
        go={go}
        active={(i) => f.token(r.tokens[i].pos)}
        cells={(i) => {
          let t = r.tokens[i];
          return [i, t.kind, t.text, t.pos.line + " : " + t.pos.col];
        }}
      />
    );
  if (tab === 1 || tab === 4)
    return <Graph tree={tab === 1} r={r} go={go} f={f} />;
  if (tab === 2)
    return (
      <>
        {r.functions.length > 0 && (
          <div className="signatures">
            {r.functions.map((f, i) => (
              <button key={i} onClick={() => go(f.pos)}>
                {f.type} {f.name}({f.types.join(", ")})
                {f.entry >= 0 && <small>PC {f.entry}</small>}
              </button>
            ))}
          </div>
        )}
        <Table
          heads={["槽位", "名称", "类型", "作用域", "声明行"]}
          items={r.symbols}
          go={go}
          active={(i) => f.symbol(r.symbols[i].slot)}
          cells={(i) => {
            let s = r.symbols[i];
            return [
              s.slot,
              s.name,
              typeLabel(s),
              s.fn >= 0
                ? r.functions[s.fn].name + " · " + s.scope
                : s.scope
                  ? "局部 " + s.scope
                  : "顶层",
              s.pos.line,
            ];
          }}
        />
      </>
    );
  if (tab === 3) return <Diff r={r} go={go} f={f} />;
  if (tab === 5)
    return (
      <Table
        heads={[
          "PC",
          "栈式指令",
          "执行次数",
          r.optimize ? "优化后 TAC" : "原始 TAC",
          "源码行",
        ]}
        items={r.code}
        go={go}
        active={(i) => f.indices.has(r.code[i].ir)}
        cells={(i) => {
          let x = r.code[i];
          return [
            i,
            x.text,
            r.vm?.hits[i] ?? "—",
            (r.optimize ? r.optimized : r.raw)[x.ir]?.text,
            x.pos.line,
          ];
        }}
      />
    );
  return <Debugger r={r} go={go} />;
}
export const Values = memo(function Values({ r }: { r: Result }) {
  return (
    <div className="values">
      {r.symbols
        .filter((s) => !s.scope)
        .map((s) => (
          <div key={s.slot}>
            <em>{typeLabel(s)}</em>
            <span title={r.names[s.slot]}>{r.names[s.slot]}</span>
            <strong>
              {s.length
                ? arrayLabel(s, r.vm!.arrays[s.slot])
                : display(s, r.vm!.memory[s.slot])}
            </strong>
          </div>
        ))}
    </div>
  );
});

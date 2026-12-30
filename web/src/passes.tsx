import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  SlidersHorizontal,
  ListChecks,
} from "lucide-react";
import type { Jump, Result, Pos } from "./types";
import type { Focus } from "./focus";

const names = [
  "常量折叠",
  "局部常量传播",
  "代数化简",
  "全局常量传播",
  "分支化简",
  "不可达代码",
  "死代码消除",
  "窥孔优化",
  "公共子表达式消除",
  "复制传播",
  "强度削弱",
  "循环不变量外提",
  "全局值编号",
  "稀疏条件常量传播",
  "函数内联",
  "跨函数副作用分析",
];
const tips = [
  "计算操作数已知的表达式，保留除零检查。",
  "在基本块内代入已知常量。开启折叠后会继续计算。",
  "消去加零、乘一等冗余运算，保留可能触发异常的除法。",
  "沿控制流传播常量。汇合时仅保留可达前驱一致的值，循环迭代至稳定。",
  "将条件已知的跳转改为无条件跳转。",
  "从入口遍历控制流图，删除无法到达的基本块。",
  "根据活跃变量删除无用写入，重复分析直到稳定。",
  "让只写一次、只读一次的临时值留在栈上，删除相邻的 STORE 与 LOAD，并重新计算跳转地址。",
  "CSE · 同一块内复用操作数版本相同的表达式。",
  "用仍然有效的来源替代复制出来的值，跨越重定义时保留副本。",
  "将乘以 2 的正整数次幂改写为 32 位左移。",
  "LICM · 沿支配回边寻找自然循环，外提无副作用且不会抛错的循环不变量。",
  "GVN · 沿支配树复用等价计算，确保原值所在槽仍可读取。",
  "SCCP · 沿可执行边合并 φ 值，传播常量并简化已知条件。",
  "将小型、无副作用的直线函数展开到调用点。实参各自求值一次。",
  "计算函数传递读写集合。调用后保留未被改写的标量常量。",
];
const levels = [0, 115, 255, 65535];
function label(mask: number) {
  const i = levels.indexOf(mask);
  return i < 0 ? "自定义" : "O" + i;
}
export function PassMenu({
  mask,
  change,
}: {
  mask: number;
  change: (n: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="passMenu" ref={root}>
      <button
        title="优化设置"
        aria-expanded={open}
        className="passButton"
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal />
        {label(mask)}
      </button>
      {open && (
        <section aria-label="优化设置">
          <div className="detail">
            <b>优化设置</b>
            <div className="spacer" />
            <div className="switch">
              {levels.map((n, i) => (
                <button
                  key={n}
                  aria-pressed={n === mask}
                  className={n === mask ? "chosen" : ""}
                  onClick={() => change(n)}
                >
                  O{i}
                </button>
              ))}
            </div>
          </div>
          <small>O0 关闭 · O1 基础 · O2 默认 · O3 进阶</small>
          {names.map((title, i) => (
            <label key={title} title={tips[i]}>
              <input
                type="checkbox"
                checked={!!(mask & (1 << i))}
                onChange={() => change(mask ^ (1 << i))}
              />
              {title}
              <small>{i === 7 ? "字节码" : i > 7 ? "进阶" : "TAC"}</small>
            </label>
          ))}
          <div className="detail">
            <small>更改后自动运行</small>
            <div className="spacer" />
            <button className="active" onClick={() => setOpen(false)}>
              完成
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
type Row = {
  id: number;
  text: string;
  next?: string;
  reason?: string;
  pos: Pos;
  pc?: number;
};
function snapshot(r: Result, index: number): Row[] {
  const rows = new Map(r.raw.map((x) => [x.origin, x.text]));
  const stage = r.stages[index - 1];
  let order: number[] = [];
  for (const prev of r.stages.slice(0, Math.max(0, index - 1))) {
    if (prev.order.length) order = prev.order;
    for (const c of prev.changes)
      if (c.after) rows.set(c.origin, c.after);
      else rows.delete(c.origin);
  }
  const changes = new Map(stage?.changes.map((c) => [c.origin, c]));
  return (order.length ? order : Array.from(rows.keys()))
    .filter((id) => rows.has(id))
    .map((id) => {
      const text = rows.get(id)!;
      const c = changes.get(id);
      return {
        id,
        text,
        next: c?.after ?? text,
        reason: c?.reason,
        pos: r.raw[id].pos,
      };
    });
}
function target(r: Result): Row[] {
  const v = r.optimize ? r : r.alt!;
  const pcs = new Map(v.code.map((x, i) => [x.originalPc, i]));
  return v.preCode.map(({ text, pos }, id) => {
    const pc = pcs.get(id);
    const next = pc === undefined ? "" : v.code[pc].text;
    return {
      id,
      text,
      pos,
      pc,
      next,
      reason: !next
        ? "临时值留在栈上"
        : next !== text
          ? "重算跳转地址"
          : undefined,
    };
  });
}
function Movement({ r, rows }: { r: Result; rows: Row[] }) {
  const raw = r.optimize ? r.alt : r,
    opt = r.optimize ? r : r.alt;
  if (!raw?.vm || !opt?.vm || !rows.length) return null;
  const origins = new Set(rows.map((x) => x.id));
  const hits = (v: typeof r | NonNullable<Result["alt"]>, tac: Result["raw"]) =>
    v.code.reduce((sum, inst, pc) => {
      if (
        !origins.has(tac[inst.ir]?.origin) ||
        ![
          "ADD",
          "SUB",
          "MUL",
          "SHL",
          "NEG",
          "NOT",
          "EQ",
          "NE",
          "LT",
          "LE",
          "GT",
          "GE",
        ].includes(inst.text)
      )
        return sum;
      return sum + v.vm!.hits[pc];
    }, 0);
  return (
    <div className="moveProof">
      <h4>外提表达式的实际执行次数</h4>
      <p>
        循环回边跳到入口标签，跳过移到标签前的计算。按原始 TAC
        编号汇总两次运行中对应的运算指令，数据包含其他已启用优化的影响。
      </p>
      <div>
        <b>O0　{hits(raw, r.raw)} 次</b>→
        <b>当前优化　{hits(opt, r.optimized)} 次</b>
      </div>
    </div>
  );
}
export function PassReplay({ r, go, f }: { r: Result; go: Jump; f: Focus }) {
  const [index, setIndex] = useState(0),
    [playing, setPlaying] = useState(false),
    [only, setOnly] = useState(false);
  const stages = [
    "原始 TAC",
    ...r.stages.map((s) => s.title),
    "窥孔优化",
    "验证结果",
  ];
  const last = stages.length - 1,
    bytecode = index === last - 1;
  const v = r.optimize ? r : r.alt!;
  const stage = r.stages[index - 1];
  const enabled = bytecode ? !!(r.passes & 128) : (stage?.enabled ?? true);
  const rows = index === last ? [] : bytecode ? target(r) : snapshot(r, index);
  const changes = rows.filter((x) => !!x.reason);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!playing) return;
    if (index === last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setIndex(index + 1), 1900);
    return () => clearTimeout(timer);
  }, [playing, index, last]);
  useEffect(() => {
    const root = list.current,
      first = root?.querySelector("[data-changed=true]");
    if (root && first) {
      const row = first.getBoundingClientRect(),
        box = root.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom)
        root.scrollTop +=
          row.top - box.top - (root.clientHeight - row.height) / 2;
    } else if (root) root.scrollTop = 0;
    if (changes[0]) go(changes[0].pos);
  }, [index, r]);
  function jump(i: number) {
    setPlaying(false);
    setIndex(i);
  }
  return (
    <>
      <div className="tools passBar">
        <button
          title="上一阶段"
          disabled={!index}
          onClick={() => jump(index - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          title="播放优化过程"
          data-playback=""
          aria-pressed={playing}
          className="active"
          onClick={() => {
            if (index === last) setIndex(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          title="下一阶段"
          disabled={index === last}
          onClick={() => jump(index + 1)}
        >
          <ChevronRight />
        </button>
        <label className="select">
          {index + 1} / {stages.length}　{stages[index]} ▾
          <select
            aria-label="优化阶段"
            value={index}
            onChange={(e) => jump(+e.target.value)}
          >
            {stages.map((s, i) => (
              <option key={s} value={i}>
                {i + 1} · {s}
              </option>
            ))}
          </select>
        </label>
        <div className="spacer" />
        {!!index && index !== last && (
          <button
            className={only ? "active" : ""}
            aria-pressed={only}
            onClick={() => setOnly(!only)}
          >
            仅看改动
          </button>
        )}
      </div>
      {index === last ? (
        <div className="scroll validation">
          <h3>
            <ListChecks /> 目标代码验证
          </h3>
          <p>通过跳转地址、变量槽位、栈下溢、汇合栈高和退出空栈检查。</p>
          <div className="metrics">
            <span>
              三地址码
              <strong>
                {r.raw.length} → {r.optimized.length}
              </strong>
            </span>
            <span>
              窥孔前后指令
              <strong>
                {v.preCode.length} → {v.code.length}
              </strong>
            </span>
            <span>
              消除读写对<strong>{v.eliminated.length}</strong>
            </span>
            <span>
              最大栈深<strong>{v.maxStack}</strong>
            </span>
          </div>
          <p>{r.comparison?.detail ?? "点击运行，核对执行结果。"}</p>
          <p>
            上方执行步数包含循环重复执行的指令。这里的指令数按目标代码行数统计。
          </p>
        </div>
      ) : (
        <>
          <div className="passInfo">
            <strong>
              {!index
                ? "起点"
                : !enabled
                  ? "未启用"
                  : bytecode
                    ? "消除 " + v.eliminated.length + " 对"
                    : changes.length + " 处改写"}
            </strong>
            {index
              ? tips[bytecode ? 7 : Math.log2(stage.pass)]
              : "每条三地址码保留原始编号。点击任意一行定位源码。"}
          </div>
          <div className="scroll passRows" ref={list}>
            {stage?.pass === 2048 && <Movement r={r} rows={changes} />}
            <div className="split title">
              <b>
                {bytecode ? "原始 PC" : "原始编号"} ·{" "}
                {stage?.before ?? rows.length} 条
              </b>
              <b>
                {!index
                  ? "源码位置"
                  : bytecode
                    ? "新 PC · " + v.code.length + " 条"
                    : "本轮结果 · " + stage.after + " 条"}
              </b>
            </div>
            {(only && index ? changes : rows).map((x) => (
              <div
                key={x.id}
                data-changed={!!x.reason}
                className={"split " + (f.matches(x.pos) ? "lit" : "")}
              >
                <button
                  className={!x.next ? "removed" : ""}
                  onClick={() => go(x.pos)}
                >
                  <em>{x.id}</em>
                  {x.text}
                </button>
                <button
                  className={x.reason ? "changed" : ""}
                  onClick={() => go(x.pos)}
                >
                  {bytecode && <em>{x.pc}</em>}
                  {index
                    ? x.next || "已删除"
                    : "L" + x.pos.line + " · 列 " + x.pos.col}
                  {x.reason && <small>{x.reason}</small>}
                </button>
              </div>
            ))}
            {only && !!index && !changes.length && (
              <p>{enabled ? "本轮没有匹配的改写。" : "此项优化已关闭。"}</p>
            )}
          </div>
        </>
      )}
    </>
  );
}

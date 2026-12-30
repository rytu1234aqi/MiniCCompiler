import { useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  ChevronLeft,
  ArrowDown,
  Pause,
  Play,
} from "lucide-react";
import type { Jump, Result, Pos, Block } from "./types";
import type { Focus } from "./focus";
type Props = { r: Result; go: Jump; f: Focus };
export function Trace({ r, go, f }: Props) {
  const owner = f.owner;
  const choices = r.ast
    .map((n, i) => ({ n, i }))
    .filter(({ n }) =>
      [
        "Binary",
        "Unary",
        "Assign",
        "Decl",
        "Return",
        "For",
        "Print",
        "Break",
        "Continue",
        "Compound",
        "Prefix",
        "Postfix",
        "Function",
        "Call",
        "Index",
        "IndexAssign",
      ].includes(n.kind),
    );
  function rows(
    items: { id: string; text: string; pos: Pos; note?: string }[],
  ) {
    return items.length ? (
      items.map(({ id, text, pos, note }) => (
        <button key={id} onClick={() => go(pos)}>
          <em>{id}</em>
          <code>{text}</code>
          {note && <small>{note}</small>}
        </button>
      ))
    ) : (
      <p>此处没有独立指令</p>
    );
  }
  const code = r.code.flatMap((x, i) =>
    f.indices.has(x.ir)
      ? [{ ...x, id: "PC " + i, note: r.vm ? r.vm.hits[i] + " 次" : "" }]
      : [],
  );
  const ir = Array.from(f.raw).map((i) => ({
    ...r.raw[i],
    id: "#" + i,
    note: r.changes[i].reasons.join(" · "),
  }));
  const opt = Array.from(f.optimized).map((i) => ({
    ...r.optimized[i],
    id: "#" + i,
    note:
      "原始 #" +
      r.optimized[i].origin +
      (r.changes[r.optimized[i].origin].sources.length
        ? " · 代入 " +
          [...new Set(r.changes[r.optimized[i].origin].sources)]
            .map((id) => "#" + id)
            .join("、")
        : ""),
  }));
  return (
    <>
      <div className="tools">
        <b>表达式追踪</b>
        <div className="spacer" />
        <label className="select">
          选择表达式 ▾
          <select
            aria-label="选择表达式"
            value={f.node}
            onChange={(e) => go(r.ast[+e.target.value].pos)}
          >
            <option value={-1} disabled>
              选择表达式
            </option>
            {choices.map(({ n, i }) => (
              <option key={i} value={i}>
                L{n.pos.line} · {n.kind} {n.text} · 列 {n.pos.col}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!owner ? (
        <div className="empty">
          点击左侧源码中的变量或运算符，追踪它的编译过程
        </div>
      ) : (
        <div className="scroll flowTrace">
          <article>
            <h3>
              <b>01</b> <span>语法节点</span>
              <small>
                第 {owner.pos.line} 行 · 第 {owner.pos.col} 列
              </small>
            </h3>
            <button onClick={() => go(owner.pos)}>
              <em>AST {f.node}</em>
              <code>
                {owner.kind}　{owner.text}
              </code>
              <small>{owner.type}</small>
            </button>
            <div className="lexemes">
              {r.tokens
                .filter(
                  (t) =>
                    t.pos.line >= owner.pos.line &&
                    t.pos.endLine <= owner.pos.endLine &&
                    (t.pos.line !== owner.pos.line ||
                      t.pos.col >= owner.pos.col) &&
                    (t.pos.endLine !== owner.pos.endLine ||
                      t.pos.endCol <= owner.pos.endCol),
                )
                .map((t, i) => (
                  <button key={i} title={t.kind} onClick={() => go(t.pos)}>
                    {t.text}
                  </button>
                ))}
            </div>
          </article>
          <ArrowDown />
          <article>
            <h3>
              <b>02</b> <span>原始三地址码</span>
            </h3>
            {rows(ir)}
          </article>
          <ArrowDown />
          <article>
            <h3>
              <b>03</b> <span>优化后代码</span>
              <small>含常量传播去向</small>
            </h3>
            {rows(opt)}
          </article>
          <ArrowDown />
          <article>
            <h3>
              <b>04</b> <span>目标指令</span>
              <small>
                {r.optimize ? "优化后" : "原始"} ·{" "}
                {r.vm ? "全程执行次数" : "未运行"}
              </small>
            </h3>
            {rows(code)}
          </article>
        </div>
      )}
    </>
  );
}
function values(b: Block, key: "in" | "out", round: number) {
  return b.history
    .filter((d) => d.round <= round)
    .flatMap((d) => d[key])
    .sort((a, b) => a - b);
}
export function DataFlow({ r, go, f }: Props) {
  const [opt, setOpt] = useState(r.optimize),
    [round, setRound] = useState(0),
    [play, setPlay] = useState(false),
    [selected, setSelected] = useState(0);
  const blocks = opt ? r.after : r.before,
    ir = opt ? r.optimized : r.raw;
  const last = blocks[0]?.rounds || 0;
  const current = blocks[selected] || blocks[0];
  const add = useMemo(
    () => blocks.map((b) => b.history.find((d) => d.round === round)),
    [blocks, round],
  );
  const changes = add.reduce(
    (sum, x) => sum + (x ? x.in.length + x.out.length : 0),
    0,
  );
  useEffect(() => {
    if (!play) return;
    if (round >= last) {
      setPlay(false);
      return;
    }
    const id = setTimeout(() => setRound(round + 1), 1200);
    return () => clearTimeout(id);
  }, [round, play, last]);
  useEffect(() => {
    setRound(0);
    setPlay(false);
    setSelected(0);
  }, [blocks]);
  function jump(n: number) {
    setPlay(false);
    setRound(n);
  }
  function tags(items: number[], added: number[] = []) {
    return items.length ? (
      items.map((v) => (
        <code key={v} className={added.includes(v) ? "fresh" : ""}>
          {r.names[v]}
        </code>
      ))
    ) : (
      <em>∅</em>
    );
  }
  if (!current) return <div className="empty">暂无基本块</div>;
  return (
    <>
      <div className="tools">
        <b>活跃变量分析</b>
        <small>逆序扫描 · BB{blocks.length - 1} → BB0</small>
        <div className="spacer" />
        <div className="switch">
          {["原始", "优化后"].map((s, i) => (
            <button
              key={s}
              className={i === +opt ? "chosen" : ""}
              onClick={() => setOpt(!!i)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="roundBar">
        <button
          title="上一轮"
          disabled={!round}
          onClick={() => jump(round - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          title="播放迭代"
          data-playback=""
          aria-pressed={play}
          className="active"
          onClick={() => {
            if (round >= last) setRound(0);
            setPlay(!play);
          }}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <button
          title="下一轮"
          disabled={round === last}
          onClick={() => jump(round + 1)}
        >
          <ChevronRight />
        </button>
        <div className="rounds">
          {Array.from({ length: last + 1 }, (_, i) => (
            <button
              key={i}
              className={round === i ? "on" : ""}
              onClick={() => jump(i)}
            >
              {i === 0 ? "初始" : i === last ? "收敛" : "第 " + i + " 轮"}
            </button>
          ))}
        </div>
        <small>
          {round === 0
            ? "出口边界"
            : round === last
              ? "集合不再变化"
              : "新增 " + changes + " 项"}
        </small>
      </div>
      <div className="scroll analysis">
        <div className="matrix">
          <div>
            <b>基本块</b>
            <b>IN · 入口</b>
            <b>OUT · 出口</b>
          </div>
          {blocks.map((b, k) => (
            <button
              key={k}
              className={b === current ? "focusBlock" : ""}
              onClick={() => {
                setSelected(k);
                go(ir[b.begin].pos);
              }}
            >
              <span>
                BB{k}
                <small>
                  {b.next.length
                    ? "→ " + b.next.map((v) => "BB" + v).join(" / ")
                    : "EXIT"}
                </small>
              </span>
              <span>{tags(values(b, "in", round), add[k]?.in)}</span>
              <span>{tags(values(b, "out", round), add[k]?.out)}</span>
            </button>
          ))}
        </div>
        <div className="equations">
          <div className="detail">
            <b>BB{blocks.indexOf(current)} 的传递方程</b>
            <small>绿色为本轮新增</small>
          </div>
          <p>
            OUT ={" "}
            {current.next.length
              ? current.next.map((v) => "IN[BB" + v + "]").join(" ∪ ")
              : "最终可见的变量"}
          </p>
          <p>IN = USE ∪ (OUT − DEF)</p>
          <div className="sets">
            <small>USE</small>
            {tags(current.use)}
            <small>DEF</small>
            {tags(current.def)}
          </div>
        </div>
        <div className="blockLines">
          {ir.slice(current.begin, current.end).map((x, k) => (
            <button
              key={k}
              className={
                (opt ? f.optimized : f.raw).has(current.begin + k) ? "lit" : ""
              }
              onClick={() => go(x.pos)}
            >
              <em>#{current.begin + k}</em>
              {x.text}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

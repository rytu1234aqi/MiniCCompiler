import { Timeline } from "./Timeline";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpFromLine,
  ChevronsDown,
  SkipForward,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Layers,
} from "lucide-react";
import { usePlayback } from "./playback";
import { lastAt, useMemory } from "./memory";
import { display, type Result, type Jump, type VM, type Sym } from "./types";
import "./calls.css";
function Cells({
  s,
  values,
  index,
}: {
  s: Sym;
  values: number[];
  index: number;
}) {
  const [page, setPage] = useState(0);
  const count = 16;
  useEffect(() => {
    if (index >= 0) setPage(Math.floor(index / count));
  }, [index]);
  const first = page * count;
  return (
    <>
      {values.length > count && (
        <div className="callLinks">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            上一组
          </button>
          <small>
            {first} – {Math.min(values.length, first + count) - 1}
          </small>
          <button
            disabled={first + count >= values.length}
            onClick={() => setPage(page + 1)}
          >
            下一组
          </button>
        </div>
      )}
      <div className="cells">
        {values.slice(first, first + count).map((v, i) => (
          <div key={i} className={index === first + i ? "touched" : ""}>
            <small>[{first + i}]</small>
            <b>{display(s, v)}</b>
          </div>
        ))}
      </div>
    </>
  );
}

export function CallStack({ r, go }: { r: Result; go: Jump }) {
  if (!r.vm?.trace.length)
    return <div className="empty">运行后可查看调用栈与数组</div>;
  return <StackReplay r={r} go={go} vm={r.vm} />;
}
function StackReplay({ r, go, vm }: { r: Result; go: Jump; vm: VM }) {
  const {
    main: { step, setStep, play, setPlay },
  } = usePlayback();
  // The call tree has a full event log. This panel seeks only traceable PCs.
  const { trace } = vm,
    frames = useMemo(
      () =>
        vm.frames
          .filter((f, i) => !i || f.start < trace.length)
          .map((f) => (f.end >= trace.length ? { ...f, end: -1 } : f)),
      [vm],
    ),
    last = trace.length - 1;
  const t = trace[step],
    op = r.code[t.pc];
  const { data } = useMemory(r, vm, step),
    memory = data!;
  const [inspect, pick] = useState(-1);
  const { levels, peak, events, edits } = useMemo(() => {
    const levels: number[] = [],
      events: number[] = [],
      edits: number[] = [];
    let peak = 0;
    frames.forEach((f, id) => {
      levels[id] = id ? levels[f.parent] + 1 : 0;
      if (levels[id] > levels[peak]) peak = id;
    });
    trace.forEach((v, k) => {
      if (v.frame !== (trace[k - 1]?.frame ?? 0)) events.push(k);
      if (v.index >= 0 && r.code[v.pc].text.startsWith("SET ")) edits.push(k);
    });
    return { levels, peak, events, edits };
  }, [r, vm]);
  useEffect(() => {
    go(op.pos);
    pick(-1);
  }, [t]);
  const chain: number[] = [];
  for (let id = t.frame; id >= 0; id = frames[id].parent) chain.push(id);
  const selected = chain.includes(inspect) ? inspect : t.frame;
  const active = frames[selected];
  const locals = r.symbols.filter((s) => s.fn === active.fn);
  const previous = events.filter((k) => k < step).at(-1),
    next = events.find((k) => k > step);
  const end = frames[t.frame].end;
  const write = edits.find((k) => k > step);
  function seek(k: number) {
    setPlay(false);
    setStep(k);
    pick(-1);
  }
  function signature(id: number) {
    if (!id) return "main()";
    const f = frames[id],
      fn = r.functions[f.fn];
    return (
      fn.name +
      "(" +
      fn.params
        .map((slot, i) => {
          const s = r.symbols[slot];
          return s.length
            ? "&" + r.symbols[f.args[i] % vm.memory.length].name
            : display(s, f.args[i]);
        })
        .join(", ") +
      ")"
    );
  }
  function result(id: number) {
    const frame = frames[id],
      type = r.functions[frame.fn].type;
    return type === "void"
      ? "void"
      : type === "bool"
        ? String(!!frame.result)
        : String(frame.result);
  }
  const returning = op.text.startsWith("RET")
    ? trace[step - 1]?.frame
    : undefined;
  const changes =
    t.array >= 0 ? r.symbols[t.array % vm.memory.length] : undefined;
  const notice = returning
    ? signature(returning) + " → " + result(returning)
    : op.text.startsWith("CALL ")
      ? "进入 " + signature(t.frame)
      : changes && t.index >= 0
        ? (op.text.startsWith("GET ") ? "读取 " : "写入 ") +
          changes.name +
          "[" +
          t.index +
          "] = " +
          display(changes, t.value)
        : op.text;
  const arrays = new Map<number, string[]>();
  for (const id of chain) {
    for (const s of r.symbols) {
      if (!s.length || s.fn !== frames[id].fn) continue;
      const address = memory.address(s.slot, id);
      if (lastAt(memory.history(s.slot, id), step) < 0) continue;
      if (!arrays.has(address)) arrays.set(address, []);
      if (s.length < 0)
        arrays.get(address)!.push(r.functions[s.fn].name + "." + s.name);
    }
  }
  return (
    <div className="calls">
      <div className="callBar">
        <button
          title="上个调用或返回"
          disabled={previous === undefined}
          onClick={() => seek(previous!)}
        >
          <ChevronLeft />
        </button>
        <button
          className="active"
          title="播放调用栈"
          data-playback=""
          aria-pressed={play}
          onClick={() => {
            if (step === last) setStep(0);
            setPlay(!play);
          }}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <button
          title="下个调用或返回"
          disabled={next === undefined}
          onClick={() => seek(next!)}
        >
          <ChevronRight />
        </button>
        <Timeline
          offset={1}
          aria-label="调用栈步数"
          min={0}
          max={last}
          value={step}
          onChange={(e) => seek(+e.target.value)}
        />
        <small>
          {step + 1} / {trace.length}
        </small>
      </div>
      <div className="callActions">
        <button
          disabled={!peak}
          title="跳到记录内最深层"
          onClick={() => seek(frames[peak].start)}
        >
          <ChevronsDown />
          最深层
        </button>
        <button disabled={end < 0} onClick={() => seek(end)}>
          <ArrowUpFromLine />
          返回上层
        </button>
        {edits.length > 0 && (
          <button disabled={write === undefined} onClick={() => seek(write!)}>
            <SkipForward />
            下次写入
          </button>
        )}
        <span className="spacer" />
        <small>共 {vm.calls} 次调用</small>
      </div>
      <div className="callScroll">
        <button className="callNotice" onClick={() => go(op.pos)}>
          <span>PC {t.pc}</span>
          <b>{notice}</b>
          <small>第 {op.pos.line} 行</small>
        </button>
        <div className="callGrid">
          <section>
            <h4>
              <Layers /> 活动栈帧{" "}
              <small>
                深度 {levels[t.frame]} / {vm.depth}
              </small>
            </h4>
            <div className="frameList">
              {chain.map((id) => {
                const f = frames[id];
                return (
                  <button
                    className={"frameRow" + (selected === id ? " chosen" : "")}
                    key={id}
                    title={signature(id)}
                    aria-pressed={selected === id}
                    onClick={() => {
                      setPlay(false);
                      pick(id);
                      go(
                        id === t.frame
                          ? op.pos
                          : r.code[frames[chain[chain.indexOf(id) - 1]].pc].pos,
                      );
                    }}
                  >
                    <em>#{id}</em>
                    <b>{signature(id)}</b>
                    {id === t.frame ? (
                      <span>栈顶</span>
                    ) : (
                      <small>等待返回</small>
                    )}
                    {!!id && <small>↩ PC {f.pc + 1}</small>}
                  </button>
                );
              })}
            </div>
            {!vm.calls && (
              <p>当前记录只有入口。选择「阶乘与调用栈」可观察递归。</p>
            )}
          </section>
          <section>
            <h4>
              参数与局部变量{" "}
              <small>
                #{selected} · {r.functions[active.fn]?.name ?? "main"}
              </small>
            </h4>
            <div className="frameVars">
              {locals.map((s) => {
                const h = memory.history(s.slot, selected);
                const entry = h[lastAt(h, step)];
                const key = memory.address(s.slot, selected);
                const val = s.length
                  ? s.length < 0
                    ? "&" + r.symbols[key % vm.memory.length].name
                    : "长度 " + s.length
                  : entry
                    ? display(s, entry.value)
                    : "—";
                return (
                  <button
                    key={s.slot}
                    title={"第 " + s.pos.line + " 行声明"}
                    onClick={() => go(s.pos)}
                  >
                    <small>
                      {r.functions[s.fn]?.params.includes(s.slot)
                        ? "参数"
                        : s.type}
                    </small>
                    {locals.some((x) => x.slot !== s.slot && x.name === s.name)
                      ? r.names[s.slot]
                      : s.name}
                    <b>{val}</b>
                  </button>
                );
              })}
              {!locals.length && <small>本帧没有变量</small>}
            </div>
            {!!selected && (
              <div className="callLinks">
                <button onClick={() => seek(active.start)}>
                  调用处 · L{r.code[active.pc].pos.line}
                </button>
                <button
                  disabled={active.end < 0}
                  onClick={() => seek(active.end)}
                >
                  跳到返回
                </button>
              </div>
            )}
            {[...arrays].map(([addr, aliases]) => {
              const s = r.symbols[addr % vm.memory.length],
                values = memory.cells(addr, step);
              return (
                <div className="arrayPanel" key={addr}>
                  <h4>
                    {s.name}[{values.length}]{" "}
                    <small>
                      #{Math.floor(addr / vm.memory.length)}{" "}
                      {aliases.length ? "← " + aliases.join(" · ") : ""}
                    </small>
                  </h4>
                  <Cells
                    s={s}
                    values={values}
                    index={addr === t.array ? t.index : -1}
                  />
                </div>
              );
            })}
          </section>
        </div>
        {frames.length > 1 && (
          <section className="callHistory">
            <h4>
              调用记录 <small>点击函数或返回值定位</small>
            </h4>
            {frames.slice(1).map((f, k) => {
              const id = k + 1;
              const done = f.end >= 0 && step >= f.end;
              return (
                <div
                  className={id === t.frame ? "now" : done ? "done" : ""}
                  key={id}
                >
                  <button
                    style={{ paddingLeft: Math.min(levels[id], 9) * 11 }}
                    onClick={() => seek(f.start)}
                  >
                    <CornerDownRight />
                    <b>{signature(id)}</b>
                    <small>
                      #{id} · L{r.code[f.pc].pos.line}
                    </small>
                  </button>
                  <button disabled={f.end < 0} onClick={() => seek(f.end)}>
                    {done
                      ? "→ " + result(id)
                      : step < f.start
                        ? "待调用"
                        : f.end < 0
                          ? "未返回"
                          : "执行中"}
                  </button>
                </div>
              );
            })}
          </section>
        )}
        {trace.length < vm.steps && (
          <p>
            总计 {vm.steps} 步，显示前 {trace.length} 条成功执行的指令。
          </p>
        )}
      </div>
    </div>
  );
}

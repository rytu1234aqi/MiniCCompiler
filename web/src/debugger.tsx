import { Timeline } from "./Timeline";
import { useMemo, useRef, useState, useEffect } from "react";
import {
  ChevronLeft,
  ChevronRight,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  ArrowLeftToLine,
  ArrowRightToLine,
} from "lucide-react";
import type { Result, Jump, VM } from "./types";
import { usePlayback } from "./playback";
import { useMemory, lastAt } from "./memory";
// Keep automatic playback scrolling inside this panel on narrow screens.
function reveal(box: HTMLElement | null, item: Element | undefined | null) {
  if (!box || !item) return;
  const a = box.getBoundingClientRect(),
    b = item.getBoundingClientRect();
  if (b.top < a.top) box.scrollTop += b.top - a.top;
  else if (b.bottom > a.bottom) box.scrollTop += b.bottom - a.bottom;
  if (b.left < a.left) box.scrollLeft += b.left - a.left;
  else if (b.right > a.right) box.scrollLeft += b.right - a.right;
}
function PrintPreview({ vm, step }: { vm: VM; step: number }) {
  const counts = useMemo(() => {
    let n = 0;
    return vm.trace.map((s) => (s.outputIndex < 0 ? n : ++n));
  }, [vm]);
  const n = counts[step] ?? 0;
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [n]);
  return (
    <>
      <h4>已输出 {n} 行</h4>
      <pre className="printPreview" ref={output}>
        {vm.output.slice(0, n).join("\n") || "—"}
      </pre>
    </>
  );
}
export function Debugger({ r, go }: { r: Result; go: Jump }) {
  if (!r.vm?.trace.length)
    return <div className="empty">点击「运行」生成执行轨迹</div>;
  return <Replay r={r} go={go} vm={r.vm} />;
}
function Replay({ r, go, vm }: { r: Result; go: Jump; vm: VM }) {
  const trace = vm.trace;
  const {
    main: { step, setStep, play, setPlay, speed, setSpeed, breaks, setBreaks },
  } = usePlayback();
  const { writes, visible, fn, frame, label, data } = useMemory(r, vm, step);
  const initial = useMemo(
    () =>
      r.symbols
        .filter((s) => visible(s.slot))
        .reduce(
          (best, s) =>
            writes[s.slot].length > writes[best].length ? s.slot : best,
          r.symbols.find((s) => visible(s.slot))?.slot ??
            r.names.findIndex((_, i) => visible(i)),
        ),
    [writes, r.symbols],
  );
  const [watch, setWatch] = useState(initial);
  const box = useRef<HTMLDivElement>(null);
  const last = trace.length - 1,
    current = trace[Math.min(step, last)];
  const slot = watch < writes.length && visible(watch) ? watch : initial,
    history = writes[slot] || [],
    index = lastAt(history, step);
  useEffect(() => {
    setWatch(initial);
  }, [vm]);
  function change(n: number) {
    setPlay(false);
    setStep(Math.max(0, Math.min(last, n)));
  }

  useEffect(() => {
    const listing = box.current!;
    const observer = new ResizeObserver(() =>
      reveal(listing, listing.querySelector("section.lit")),
    );
    observer.observe(listing);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    reveal(box.current, box.current?.children[current.pc]);
    go(r.code[current.pc].pos);
  }, [current]);
  function seek(dir: number) {
    for (let i = step + dir; i >= 0 && i <= last; i += dir)
      if (breaks.includes(trace[i].pc)) {
        change(i);
        return;
      }
    change(dir < 0 ? 0 : last);
  }
  const prev = history[index]?.step === step ? index - 1 : index;
  const timeline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    reveal(timeline.current, timeline.current?.querySelector(".lit"));
  }, [index, slot]);
  const changed = current.slot >= 0;
  const lastValue = changed
    ? (writes[current.slot][lastAt(writes[current.slot], step - 1)]?.value ?? 0)
    : 0;
  return (
    <>
      <div className="tools debug">
        <button title="回到开头" disabled={!step} onClick={() => change(0)}>
          <SkipBack />
        </button>
        <button
          title="上一步"
          disabled={!step}
          onClick={() => change(step - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          title="播放或暂停"
          data-playback=""
          aria-pressed={play}
          className="active"
          onClick={() => {
            if (step === last) setStep(0);
            setPlay(!play);
          }}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <button
          title="下一步"
          disabled={step === last}
          onClick={() => change(step + 1)}
        >
          <ChevronRight />
        </button>
        <button
          title="最后一步"
          disabled={step === last}
          onClick={() => change(last)}
        >
          <SkipForward />
        </button>
        <Timeline
          offset={1}
          aria-label="执行步数"
          min={0}
          max={last}
          value={Math.min(step, last)}
          onChange={(e) => change(+e.target.value)}
        />
        <small>
          {step + 1} / {trace.length}
        </small>
        <label className="select">
          {speed}×
          <select
            aria-label="播放速度"
            value={speed}
            onChange={(e) => setSpeed(+e.target.value)}
          >
            {[0.5, 1, 2, 4, 8].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="breakline">
        <small>
          {breaks.length
            ? breaks.length + " 个指令断点"
            : "点指令前的圆点设置断点"}
        </small>
        {breaks.length > 0 && (
          <>
            <button title="上个断点" onClick={() => seek(-1)}>
              <ArrowLeftToLine />
            </button>
            <button title="下个断点" onClick={() => seek(1)}>
              <ArrowRightToLine />
            </button>
            <button onClick={() => setBreaks([])}>清空</button>
          </>
        )}
        <div className="spacer" />
        <code>
          {changed
            ? r.names[current.slot] + "  " + lastValue + " → " + current.value
            : current.outputIndex >= 0
              ? "输出  " + vm.output[current.outputIndex]
              : "PC " + current.pc + " · " + r.code[current.pc].text}
        </code>
      </div>
      <div className="vm">
        <div className="scroll listing" ref={box}>
          {r.code.map((x, i) => (
            <section key={i} className={i === current.pc ? "lit" : ""}>
              <button
                aria-label={"断点 PC " + i}
                aria-pressed={breaks.includes(i)}
                onClick={() =>
                  setBreaks(
                    breaks.includes(i)
                      ? breaks.filter((b) => b !== i)
                      : [...breaks, i],
                  )
                }
              >
                <i />
              </button>
              <button onClick={() => go(x.pos)}>
                <em>{i}</em>
                {x.text}
                <small>L{x.pos.line}</small>
              </button>
            </section>
          ))}
        </div>
        <div className="scroll">
          <h4>
            执行后栈 · PC {current.pc}
            {r.functions.length > 0 &&
              " · " + (r.functions[fn]?.name ?? "main") + " #" + frame}
          </h4>
          <div className="stack">
            {current.stack.length ? (
              current.stack.map((x, i) => <code key={i}>{x}</code>)
            ) : (
              <em>空栈</em>
            )}
          </div>
          {vm.output.length > 0 && <PrintPreview vm={vm} step={step} />}
          <h4>内存 · 点击变量追踪写入</h4>
          {r.names.map(
            (n, i) =>
              visible(i) && (
                <button
                  key={i}
                  aria-label={"监视 " + n}
                  className={
                    (current.slot === i ||
                    (current.array >= 0 &&
                      data?.address(i, frame) === current.array)
                      ? "lit "
                      : "") + (slot === i ? "watched" : "")
                  }
                  onClick={() => setWatch(i)}
                >
                  <em>{i}</em>
                  {n}
                  <strong>{label(i)}</strong>
                </button>
              ),
          )}
        </div>
      </div>
      {slot >= 0 && (
        <section className="watch">
          <div className="detail">
            <b>{r.names[slot]} · 写入历史</b>
            <small>
              {index + 1} / {history.length} 次
            </small>
            <div className="spacer" />
            <button
              disabled={prev < 0}
              title="上次写入"
              onClick={() => change(history[prev].step)}
            >
              <ChevronLeft />
              上次
            </button>
            <button
              disabled={index + 1 >= history.length}
              title="下次写入"
              onClick={() => change(history[index + 1].step)}
            >
              下次
              <ChevronRight />
            </button>
          </div>
          <div className="timeline" ref={timeline}>
            {history.length ? (
              history
                .slice(Math.max(0, index - 20), Math.max(40, index + 21))
                .map(({ step: k, value, index: cell }) => (
                  <button
                    key={k}
                    title={"第 " + (k + 1) + " 步"}
                    className={k === history[index]?.step ? "lit" : ""}
                    onClick={() => change(k)}
                  >
                    {cell === undefined
                      ? value
                      : cell < 0
                        ? "清零"
                        : "[" + cell + "] = " + value}
                    <small>#{k + 1}</small>
                  </button>
                ))
            ) : (
              <small>记录内没有写入</small>
            )}
          </div>
        </section>
      )}
      {trace.length < vm.steps && (
        <small className="truncated">
          共执行 {vm.steps} 步，回放记录前 {trace.length} 步成功执行的指令
        </small>
      )}
    </>
  );
}

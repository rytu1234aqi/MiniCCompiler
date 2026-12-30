import { Timeline } from "./Timeline";
import { useState, useEffect, useMemo } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useMemory, lastAt } from "./memory";
import { display, type Result, type Jump } from "./types";

import { usePlayback } from "./playback";
export function useHeat(r: Result, opt: boolean, go: Jump, tree: boolean) {
  const { main, alt, linked, setHeat } = usePlayback();
  const [enabled, setEnabled] = useState(linked),
    [slot, setSlot] = useState(-1);
  const {
    step,
    setStep,
    play: playing,
    setPlay: setPlaying,
    speed,
    setSpeed,
  } = opt === r.optimize ? main : alt;
  const variant = opt === r.optimize ? r : r.alt;
  const vm = variant?.vm;
  const trace = vm?.trace;
  const ir = opt ? r.optimized : r.raw;
  const blocks = opt ? r.after : r.before;
  const last = (trace?.length ?? 0) - 1;
  const index = Math.min(last, step);
  const active = !tree && enabled && !!vm;
  useEffect(() => {
    if (active) {
      setHeat(vm);
      return () => setHeat(undefined);
    }
  }, [active, vm]);
  const current = active ? trace?.[index] : undefined;
  const op = current && variant?.code[current.pc];
  const { writes, label, visible } = useMemory(
    r,
    active ? vm : undefined,
    index,
  );
  const accesses = useMemo(() => {
    if (slot < 0 || !trace || !variant) return [];
    return trace.flatMap((t, i) =>
      t.slot === slot ||
      (t.array >= 0 && t.array % variant.slotCount === slot) ||
      ["LOAD ", "GET ", "SET ", "REF "].some(
        (op) => variant.code[t.pc].text === op + slot,
      )
        ? [i]
        : [],
    );
  }, [variant, trace, slot]);
  useEffect(() => {
    setSlot(-1);
  }, [r]);
  useEffect(() => {
    if (linked) setEnabled(true);
  }, [linked]);
  useEffect(() => {
    if (op && op.ir >= 0 && !(linked && opt === r.optimize)) go(op.pos);
  }, [op, current]);
  function seek(i: number) {
    setPlaying(false);
    setStep(i);
  }
  const edges = new Set<string>();
  if (current && op && current.edge >= 0) {
    // Labels have no PC of their own but still participate in the CFG.
    let from = op.block,
      to = blocks[from].next[current.edge];
    while (to !== undefined) {
      edges.add(from + "-" + to);
      const b = blocks[to];
      if (b.end - b.begin !== 1 || !ir[b.begin].text.startsWith("Label "))
        break;
      from = to;
      to = b.next[0];
    }
  }
  // Accesses are ordered. Looking up two neighbors is logarithmic even in long loops.
  let lo = 0,
    hi = accesses.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (accesses[mid] < index) lo = mid + 1;
    else hi = mid;
  }
  const prev = accesses[lo - 1],
    next = accesses[lo + (accesses[lo] === index ? 1 : 0)];
  function mark(i: number) {
    const x = ir[i];
    if (!active || slot < 0 || !x) return "";
    const read = x.reads.includes(slot),
      write = x.write === slot;
    return read && write ? "读写" : read ? "读" : write ? "写" : "";
  }
  const selected = r.symbols.find((s) => s.slot === slot);
  const shown = selected ? [selected] : r.symbols.filter((s) => s.scope === 0);
  const max = Math.max(1, ...(vm?.blockHits ?? []));
  const tools = active && vm && trace && (
    <div className="heat" data-speed={speed}>
      <div className="detail">
        <button
          title="上条指令"
          disabled={index <= 0}
          onClick={() => seek(index - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          title="播放执行路径"
          data-playback=""
          aria-pressed={playing}
          disabled={last < 0}
          className="active"
          onClick={() => {
            if (index === last) setStep(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          title="下条指令"
          disabled={index === last}
          onClick={() => seek(index + 1)}
        >
          <ChevronRight />
        </button>
        <Timeline
          offset={1}
          aria-label="路径步数"
          min={0}
          max={Math.max(0, last)}
          value={Math.max(0, index)}
          onChange={(e) => seek(+e.target.value)}
        />
        <small>
          {index + 1} / {trace.length}
        </small>
        <label className="select">
          {speed}×
          <select
            aria-label="路径速度"
            value={speed}
            onChange={(e) => setSpeed(+e.target.value)}
          >
            {[0.5, 1, 2, 4, 8].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </label>
        <label className="select" title={selected ? r.names[slot] : "变量读写"}>
          {selected ? r.names[slot] : "变量读写"} ▾
          <select
            aria-label="追踪变量"
            value={slot}
            onChange={(e) => setSlot(+e.target.value)}
          >
            <option value={-1}>全部顶层变量</option>
            {r.symbols.map((s) => (
              <option key={s.slot} value={s.slot}>
                {r.names[s.slot]}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <>
            <button
              title="上次读写"
              disabled={prev === undefined}
              onClick={() => seek(prev!)}
            >
              <SkipBack />
            </button>
            <button
              title="下次读写"
              disabled={next === undefined}
              onClick={() => seek(next!)}
            >
              <SkipForward />
            </button>
          </>
        )}
      </div>
      <div className="machineLine">
        {current && op && (
          <button onClick={() => go(op.pos)}>
            PC {current.pc} · {op.text}{" "}
            {op.ir >= 0 && (
              <strong>
                #{op.ir} {ir[op.ir].text}
              </strong>
            )}
          </button>
        )}
        {trace.length < vm.steps && (
          <small className="traceLimit">
            共 {vm.steps} 步 · 回放前 {trace.length} 条成功执行的指令
          </small>
        )}
        {shown.map((s) => {
          const history = writes[s.slot],
            entry = history[lastAt(history, index)];
          return (
            <button
              key={s.slot}
              className={current?.slot === s.slot ? "lit" : ""}
              disabled={!entry}
              title={
                entry
                  ? "跳至最近写入 · 第 " + (entry.step + 1) + " 步"
                  : "尚无写入"
              }
              onClick={() => entry && seek(entry.step)}
            >
              {r.names[s.slot]} ={" "}
              {s.length || !visible(s.slot)
                ? label(s.slot)
                : display(s, entry?.value ?? 0)}
            </button>
          );
        })}
      </div>
    </div>
  );
  return {
    active,
    vm,
    op,
    edges,
    mark,
    max,
    tools,
    pause: () => setPlaying(false),
    toggle: () => {
      setPlaying(false);
      setEnabled(!enabled);
    },
  };
}

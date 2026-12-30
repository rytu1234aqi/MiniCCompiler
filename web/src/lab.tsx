import { Timeline } from "./Timeline";
import { createContext, useContext, useState, useEffect, useRef } from "react";
import {
  Play,
  Pause,
  ArrowDownToLine,
  CornerRightDown,
  ArrowUpFromLine,
  RotateCcw,
  Camera,
  Undo2,
  Plus,
  X,
  StepForward,
  Eye,
  Flag,
  Layers,
  Terminal,
} from "lucide-react";
import { display, arrayLabel, type Result, type Jump, type VM } from "./types";
import { DiagnosticLesson } from "./remedy";
export type EventData = [
  string,
  number,
  number,
  number,
  number,
  string,
  number,
];
type Conn = {
  worker: import("./compilation").CompilerClient;
  src: string;
  opt: boolean;
  mask: number;
  docId: string;
  live: boolean;
  r?: Result;
  go: Jump;
  binary?: string;
  url: string;
};
type LiveState = {
  steps: number;
  reason: string;
  done: boolean;
  pc: number;
  high: number;
  stack: number[];
  output: string[];
  error: string;
  errorCode: string;
  hits: number[];
  edges: number[][];
  frames: VM["frames"];
  active: {
    id: number;
    pc: number;
    vars: { slot: number; data?: number[]; value?: number }[];
  }[];
  snapshots: number[];
  values: { expr: string; value?: string; error?: string }[];
};
type Break = { line: number; condition: string };
let serial = 0;
function send<T>(
  conn: Conn,
  mode: string,
  request: unknown,
  signal: AbortSignal,
  receive: (x: T) => void,
  fail: (e: string) => void,
) {
  const id = "p5-" + ++serial;
  const { worker, src, opt, mask, url, binary } = conn;
  worker.request(
    mode === "debug"
      ? { id, mode, request }
      : { id, mode, src, opt, mask, url, binary, request },
    signal,
    (data) => {
      const reply = data.reply as T & { failure?: string };
      if (data.error || reply?.failure) fail(data.error || reply.failure!);
      else receive(reply);
    },
  );
}
export function useLabState(conn: Conn) {
  const { r, live, src, docId } = conn;
  const [state, setState] = useState<LiveState>(),
    [busy, setBusy] = useState(false),
    [fault, setFault] = useState(""),
    [lines, setLines] = useState<Break[]>([]),
    [writes, setWrites] = useState<number[]>([]),
    [watches, setWatches] = useState<string[]>([]),
    [progress, setProgress] = useState(0);
  const session = useRef<AbortController>(),
    pause = useRef(false);
  function fail(e: string) {
    setBusy(false);
    setFault(e);
  }
  function finish(s: LiveState) {
    setState(s);
    setBusy(false);
    if (r?.code[s.pc]) conn.go(r.code[s.pc].pos);
  }
  useEffect(() => {
    setLines([]);
    setWrites([]);
    setWatches([]);
  }, [docId, src]);
  useEffect(() => {
    setState(undefined);
    setFault("");
    setBusy(false);
    if (!live || !r?.code.length || r.errors.length) return;
    const c = new AbortController();
    session.current = c;
    setBusy(true);
    setProgress(0);
    send<LiveState>(
      conn,
      "openDebug",
      null,
      c.signal,
      (s) => {
        if (!watches.length) finish(s);
        else
          send<LiveState>(
            conn,
            "debug",
            { action: "inspect", watches },
            c.signal,
            finish,
            fail,
          );
      },
      fail,
    );
    return () => c.abort();
  }, [live, r]);
  function act(action: string, target = 0, watch = watches) {
    if (!session.current || busy || !state) return;
    const { signal } = session.current;
    pause.current = false;
    setBusy(true);
    setProgress(state.steps);
    setFault("");
    const next = (action: string) => {
      if (signal.aborted) return;
      send<LiveState>(
        conn,
        "debug",
        { action, target, lines, writes, watches: watch },
        signal,
        (s) => {
          if (s.reason !== "running") finish(s);
          else {
            setProgress(s.steps);
            window.setTimeout(
              () => next(pause.current ? "pause" : "resume"),
              0,
            );
          }
        },
        fail,
      );
    };
    next(action);
  }
  function toggleLine(line: number) {
    setLines((x) =>
      x.some((b) => b.line === line)
        ? x.filter((b) => b.line !== line)
        : [...x, { line, condition: "" }],
    );
  }
  function addLine(line: number, condition: string) {
    setLines((x) =>
      [...x.filter((b) => b.line !== line), { line, condition }].sort(
        (a, b) => a.line - b.line,
      ),
    );
  }
  function toggleWrite(slot: number) {
    setWrites((x) =>
      x.includes(slot) ? x.filter((i) => i !== slot) : [...x, slot],
    );
  }
  function watch(v: string[]) {
    setWatches(v);
    act("inspect", 0, v);
  }
  function riscv<T>(
    budget: number,
    settings: { graph: boolean; mask: number } | undefined,
    signal: AbortSignal,
    ok: (x: T) => void,
    fail: (e: string) => void,
  ) {
    send(conn, "rv32", { budget, settings, run: !!r?.vm }, signal, ok, fail);
  }
  function lesson(
    signal: AbortSignal,
    ok: (events: EventData[]) => void,
    error: (e: string) => void,
  ) {
    send(conn, "lesson", null, signal, ok, error);
  }
  return {
    live,
    state,
    busy,
    lines,
    writes,
    watches,
    src,
    act,
    progress,
    toggleWrite,
    toggleLine,
    addLine,
    watch,
    lesson,
    riscv,
    fault,
    pause: () => {
      pause.current = true;
    },
    pcLine: state && r?.code[state.pc]?.pos.line,
  };
}
export const Lab = createContext<ReturnType<typeof useLabState> | null>(null);
export const useLab = () => useContext(Lab)!;
export function LiveView({ r, go }: { r: Result; go: Jump }) {
  const {
    state: s,
    busy,
    progress,
    act,
    fault,
    lines,
    writes,
    watches,
    toggleLine,
    toggleWrite,
    watch,
    addLine,
    pause,
  } = useLab();
  const [line, setLine] = useState(""),
    [condition, setCond] = useState(""),
    [expr, setExpr] = useState(""),
    [picked, pick] = useState(-1);
  const executable = new Set(
    r.code.filter((i) => i.text !== "HALT").map((i) => i.pos.line),
  );
  useEffect(() => pick(-1), [s?.steps]);
  if (!s || !r.code[s.pc])
    return <div className="empty">{fault || "正在创建独立的虚拟机…"}</div>;
  const code = r.code[s.pc],
    frame = s.active.find((a) => a.id === picked) ?? s.active.at(-1)!;
  const steps = [
    ["into", "进入", ArrowDownToLine, "单步进入"],
    ["over", "跳过", CornerRightDown, "单步跳过"],
    ["out", "跳出", ArrowUpFromLine, "单步跳出"],
    ["instruction", "指令", StepForward, "执行一条指令"],
    ["back", "回退", Undo2, "回退一条指令"],
    ["save", "快照", Camera, "保存当前快照"],
    ["restart", "重启", RotateCcw, "重新开始"],
  ] as const;
  return (
    <div className="p5 liveView">
      <div className="actionStrip">
        <button
          className="primary5"
          data-playback=""
          aria-pressed={busy}
          disabled={!busy && s.done}
          onClick={() => (busy ? pause() : act("continue"))}
        >
          {busy ? <Pause /> : <Play />}
          {busy ? "暂停" : "继续"}
        </button>
        {steps.map(([id, name, Icon, label]) => (
          <button
            key={id}
            disabled={
              busy ||
              (id === "back"
                ? !s.steps
                : id === "out"
                  ? s.active.length === 1
                  : !["save", "restart"].includes(id) && s.done)
            }
            title={label}
            onClick={() => act(id)}
          >
            <Icon />
            {name}
          </button>
        ))}
      </div>
      <div className="p5Scroll">
        <div className={"liveStatus" + (s.error || fault ? " danger" : "")}>
          <b>{fault || (busy ? "运行中" : s.reason)}</b>
          <span>第 {busy ? progress : s.steps} 步</span>
          <button onClick={() => go(code.pos)}>
            Ln {code.pos.line} · PC {s.pc}　{code.text}
          </button>
        </div>
        <div className="history5">
          <span>历史</span>
          <Timeline
            aria-label="恢复历史指令"
            min={0}
            max={s.high || 1}
            value={s.steps}
            disabled={busy || !s.high}
            onChange={(e) => act("seek", +e.target.value)}
          />
          <small>
            {s.steps} / {s.high}
          </small>
          {s.snapshots.map((t) => (
            <button
              key={t}
              disabled={busy}
              title={"恢复快照 " + t}
              onClick={() => act("seek", t)}
            >
              <Camera />
              {t}
            </button>
          ))}
        </div>
        <div className="labPart">
          <h4>
            <Flag />
            断点<small>可点击编辑器行号左侧</small>
          </h4>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (executable.has(+line)) {
                addLine(+line, condition.trim());
                setLine("");
                setCond("");
              }
            }}
          >
            <input
              aria-label="断点行号"
              type="number"
              min="1"
              value={line}
              onChange={(e) => setLine(e.target.value)}
              placeholder="行号"
            />
            <input
              aria-label="断点条件"
              value={condition}
              onChange={(e) => setCond(e.target.value)}
              placeholder="可选条件，如 i == 50"
            />
            <button
              disabled={!executable.has(+line) || busy}
              title="设置行断点"
            >
              <Plus />
              添加
            </button>
          </form>
          {line && !executable.has(+line) && (
            <small>此行没有目标指令，可换一行或关闭优化。</small>
          )}
          <div className="tags5">
            {lines.map((b) => (
              <div
                key={b.line}
                className={executable.has(b.line) ? "tag5" : "tag5 inactive5"}
              >
                <button
                  title="编辑断点"
                  onClick={() => {
                    setLine(String(b.line));
                    setCond(b.condition);
                    const i = r.code.find((c) => c.pos.line === b.line);
                    if (i) go(i.pos);
                  }}
                >
                  第 {b.line} 行　
                  {executable.has(b.line) ? b.condition || "行断点" : "无指令"}
                </button>
                <button title="删除断点" onClick={() => toggleLine(b.line)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
          <div className="write5">
            <select
              aria-label="设置变量写入断点"
              disabled={busy}
              value=""
              onChange={(e) => {
                if (e.target.value !== "") toggleWrite(+e.target.value);
              }}
            >
              <option value="">变量写入断点…</option>
              {r.symbols.map((x) => (
                <option key={x.slot} value={x.slot}>
                  {writes.includes(x.slot) ? "✓ " : ""}
                  {r.names[x.slot]}
                </option>
              ))}
            </select>
            {writes.map((slot) => (
              <button
                key={slot}
                onClick={() => toggleWrite(slot)}
                className="active"
              >
                {r.names[slot]}
                <X />
              </button>
            ))}
          </div>
        </div>
        <div className="labPart">
          <h4>
            <Eye />
            监视表达式<small>当前帧 · 只读</small>
          </h4>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (expr.trim() && !watches.includes(expr.trim())) {
                watch([...watches, expr.trim()]);
                setExpr("");
              }
            }}
          >
            <input
              aria-label="监视表达式"
              value={expr}
              placeholder="例如 sum + i 或 a[i]"
              onChange={(e) => setExpr(e.target.value)}
            />
            <button disabled={busy || !expr.trim()} title="添加监视">
              <Plus />
              监视
            </button>
          </form>
          {s.values.map((v) => (
            <div key={v.expr} className="watchRow">
              <code>{v.expr}</code>
              <b>{v.value ?? v.error}</b>
              <button
                title="移除监视"
                disabled={busy}
                onClick={() => watch(watches.filter((x) => x !== v.expr))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
        <div className="labPart">
          <h4>
            <Layers />
            调用栈与内存<small>{s.active.length} 帧</small>
          </h4>
          <div className="tags5">
            {[...s.active].reverse().map((f) => (
              <button
                key={f.id}
                className={frame.id === f.id ? "active" : ""}
                onClick={() => {
                  pick(f.id);
                  go(r.code[f.pc].pos);
                }}
              >
                {f.id ? r.functions[s.frames[f.id].fn].name : "入口"} #{f.id} ·
                PC {f.pc}
              </button>
            ))}
          </div>
          <div className="vars5">
            {frame.vars.map((v) => {
              const symbol = r.symbols.find((x) => x.slot === v.slot)!;
              return (
                <button
                  key={v.slot}
                  title="切换写入断点"
                  className={writes.includes(v.slot) ? "active" : ""}
                  onClick={() => toggleWrite(v.slot)}
                >
                  {r.names[v.slot]}{" "}
                  <b>
                    {v.data
                      ? arrayLabel(symbol, v.data)
                      : display(symbol, v.value!)}
                  </b>
                </button>
              );
            })}
            {!frame.vars.length && <small>当前帧还没有已初始化的变量</small>}
          </div>
        </div>
      </div>
    </div>
  );
}
export function LiveDock({ r, go }: { r: Result; go: Jump }) {
  const { state: s, src, busy } = useLab();
  const [help, setHelp] = useState(false);
  useEffect(() => setHelp(false), [s?.error]);
  const pos = s && r.code[s.pc]?.pos;
  return (
    <section className="p5 liveDock">
      <div>
        <Terminal />
        <b>现场调试</b>
        <small>{busy ? "运行中" : s?.done ? "已停止" : "已暂停"}</small>
        {s?.error && pos && (
          <button
            className="danger"
            onClick={() => {
              go(pos);
              setHelp(true);
            }}
          >
            {s.errorCode} · {s.error}　查看讲解
          </button>
        )}
      </div>
      <div>
        <b>操作数栈</b>
        <code>{s?.stack.length ? s.stack.join("  →  ") : "空栈"}</code>
      </div>
      <div>
        <b>程序输出</b>
        <code>{s?.output.length ? s.output.join("  ") : "暂无输出"}</code>
      </div>
      {help && s?.error && pos && (
        <DiagnosticLesson
          src={src}
          item={{ pos, message: s.error, stage: "runtime", code: s.errorCode }}
          close={() => setHelp(false)}
          go={go}
        />
      )}
    </section>
  );
}

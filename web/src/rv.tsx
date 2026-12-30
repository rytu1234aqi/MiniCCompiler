import { lastAt } from "./memory";
import { Timeline } from "./Timeline";
import {
  createContext,
  memo,
  useLayoutEffect,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  HardDrive,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  TriangleAlert,
} from "lucide-react";
import type { Result, Jump, Pos } from "./types";
import { arrayLabel, display } from "./types";
import { focus } from "./focus";
import "./rv.css";
import { BackendLab, type Review } from "./BackendLab";

type Delta = [
  pc: number,
  rd: number,
  value: number,
  access: number,
  address: number,
  data: number,
];
export type RVLine = {
  origin: number;
  word: number;
  ir: number;
  text: string;
  labels: string[];
};
export type Frame = {
  edges: [number, number][];
  order: number[];
  candidates: number[];
  leaf: boolean;
  fn: number;
  begin: number;
  end: number;
  bytes: number;
  outgoing: number;
  spills: number;
  saved: number[];
  arrays: { slot: number; offset: number }[];
  intervals: {
    slot: number;
    begin: number;
    end: number;
    reg: number;
    offset: number;
  }[];
};
export type Image = {
  lab?: Review;
  allocator: "linear" | "graph";
  machineMask: number;
  edits: {
    pass: number;
    source: number;
    into: number;
    kind: "merge" | "move" | "delete" | "replace";
  }[];
  textBase: number;
  dataBase: number;
  stackTop: number;
  assembly: string;
  code: RVLine[];
  layouts: Frame[];
  budget: number;
  abi: string[];
  globals: {
    slot: number;
    address: number;
    length: number;
    value?: number;
    values?: number[];
  }[];
  comparison: {
    status: "equal" | "trap" | "limit" | "different" | "idle";
    detail: string;
    checked: number;
  };
  run?: {
    steps: number;
    registers: number[];
    output: string[];
    exitCode: number;
    pc: number;
    calls: number;
    depth: number;
    loads: number;
    stores: number;
    error: string;
    errorCode: string;
    hits: number[];
    trace: Delta[];
  };
};
const hex = (v: number) =>
  (v >>> 0).toString(16).padStart(8, "0").toUpperCase();
const addr = (v: number) => "0x" + hex(v);
function save(file: string, content: string | Uint8Array) {
  const link = document.createElement("a");
  const blob =
    typeof content === "string"
      ? new Blob([content], { type: "text/plain;charset=utf-8" })
      : new Blob([new Uint8Array(content)], {
          type: "application/octet-stream",
        });
  link.href = URL.createObjectURL(blob);
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}
function binary(im: Image) {
  const bytes = new Uint8Array(im.code.length * 4),
    view = new DataView(bytes.buffer);
  im.code.forEach((i, k) => view.setUint32(k * 4, i.word, true));
  return bytes;
}
function spill(im: Image) {
  return im.layouts.reduce((s, f) => s + f.spills, 0);
}
function positions(r: Result) {
  return r.optimize ? r.optimized : r.raw;
}
function eventKind(i: RVLine) {
  if (i.text.startsWith("jal ra,")) return "call";
  if (i.text.startsWith("jalr zero,")) return "return";
  if (i.text.startsWith("sw ")) return "store";
  if (i.text.startsWith("lw ")) return "load";
  if (i.text.startsWith("b") || i.text.startsWith("jal ")) return "branch";
  if (i.text === "ecall") return "io";
  return "alu";
}
// Index once per trace. Random seeking reads only the latest writes and
// the 64 visible memory events, without mutating past snapshots.
type Write = { step: number; value: number };
function indexMachine(events: Delta[]) {
  const registers = Array.from({ length: 32 }, () => [] as Write[]);
  const addresses = new Map<number, Write[]>();
  const changes: {
    step: number;
    address: number;
    value: number;
    old: number;
    access: number;
  }[] = [];
  events.forEach(([, rd, value, access, address, data], i) => {
    const step = i + 1;
    if (rd > 0) registers[rd].push({ step, value });
    if (!access) return;
    const writes = addresses.get(address) ?? [];
    const old = writes.at(-1)?.value ?? 0;
    if (access === 2) {
      writes.push({ step, value: data });
      addresses.set(address, writes);
    }
    changes.push({ step, address, value: data, old, access });
  });
  return (step: number) => {
    const read = (history?: Write[]) => history?.[lastAt(history, step)]?.value;
    const end = lastAt(changes, step) + 1;
    return {
      regs: registers.map((w) => read(w) ?? 0),
      changes: changes.slice(Math.max(0, end - 64), end).reverse(),
      memory: {
        get: (address: number) => read(addresses.get(address)),
        has: (address: number) => read(addresses.get(address)) !== undefined,
      },
    };
  };
}
const empty: Delta[] = [];
export function useRVState(
  r: Result | undefined,
  active: boolean,
  request: (
    budget: number,
    settings: { graph: boolean; mask: number } | undefined,
    signal: AbortSignal,
    ok: (x: Image) => void,
    fail: (s: string) => void,
  ) => void,
  go: Jump,
) {
  const [budget, setBudget] = useState(8),
    [settings, configure] = useState<{ graph: boolean; mask: number }>(),
    [value, setValue] = useState<{ r: Result; im: Image }>(),
    [fault, fail] = useState(""),
    [step, move] = useState(0),
    [selected, pick] = useState(-1),
    [play, start] = useState(false),
    [speed, rate] = useState(1);
  const image = active && value?.r === r ? value?.im : undefined;
  const trace = image?.run?.trace ?? empty,
    last = trace.length,
    n = Math.min(step, last),
    at = n ? trace[n - 1] : undefined;
  const pc = selected >= 0 ? selected : (at?.[0] ?? 0);
  const snapshot = useMemo(() => indexMachine(trace), [trace]);
  const state = useMemo(() => snapshot(n), [snapshot, n]);
  useEffect(() => {
    start(false);
    pick(-1);
    move(0);
    fail("");
    if (!active || !r || r.errors.length) {
      setValue(undefined);
      return;
    }
    const c = new AbortController();
    request(
      budget,
      settings,
      c.signal,
      (im) => {
        setValue({ im, r });
        // Land on a source-backed instruction instead of the bootstrap code.
        const events = im.run?.trace ?? [];
        let index = events.findIndex(
          (e) =>
            /^(mul|div|rem|slli|add |sub |slt )/.test(im.code[e[0]].text) &&
            im.code[e[0]].ir >= 0,
        );
        if (index < 0) index = events.findIndex((e) => im.code[e[0]].ir >= 0);
        if (im.run?.errorCode) index = events.length - 1;
        if (index >= 0) {
          move(index + 1);
          const src = positions(r)[im.code[events[index][0]].ir];
          if (src) go(src.pos);
        }
      },
      (e) => {
        setValue(undefined);
        fail(e);
      },
    );
    return () => c.abort();
  }, [r, active, budget, settings]);
  function seek(i: number, auto = false) {
    if (!auto) start(false);
    const k = Math.max(0, Math.min(last, i));
    move(k);
    pick(-1);
    const src =
      r && image && positions(r)[image.code[trace[k - 1]?.[0] ?? 0].ir];
    if (src) go(src.pos);
  }
  useEffect(() => {
    if (!play) return;
    if (!last || n >= last) {
      start(false);
      return;
    }
    const id = setTimeout(() => seek(n + 1, true), 330 / speed);
    return () => clearTimeout(id);
  }, [play, n, last, speed, image]);
  function inspect(i: number) {
    if (!image || !r) return;
    start(false);
    const next = trace.findIndex((e, j) => j >= n && e[0] === i);
    const hit = next >= 0 ? next : trace.findIndex((e) => e[0] === i);
    if (hit >= 0) seek(hit + 1);
    else {
      pick(i);
      const pos = positions(r)[image.code[i].ir]?.pos;
      if (pos) go(pos);
    }
  }
  return {
    image,
    settings,
    configure,
    pending:
      image?.budget !== budget ||
      image?.machineMask !== (settings?.mask ?? 0) ||
      (image?.allocator === "graph") !== !!settings?.graph ||
      !!image?.lab !== !!settings,
    fault,
    step: n,
    at,
    pc,
    trace,
    last,
    seek,
    inspect,
    selected,
    state,
    budget,
    setBudget,
    play,
    speed,
    rate,
    toggle: () => {
      if (n === last) seek(0);
      start(!play);
    },
  };
}
export type Controller = ReturnType<typeof useRVState>;
export const RVContext = createContext<Controller | null>(null);
type Props = { r: Result; im: Image; c: Controller; go: Jump; selection?: Pos };
function Controls({ im, c }: Pick<Props, "im" | "c">) {
  const { step, trace, last, seek } = c;
  const jump = (kind: string) =>
    trace.findIndex((e, k) => k >= step && eventKind(im.code[e[0]]) === kind);
  const jumps = [
    ["call", "跳到下一次调用", ArrowDownToLine],
    ["return", "跳到下一次返回", ArrowUpFromLine],
    ["store", "跳到下一次写内存", HardDrive],
  ] as const;
  if (!im.run)
    return <div className="rvHint">点击「运行」加载寄存器和访存轨迹</div>;
  return (
    <div className="rvControls">
      <div className="rvFlex">
        <button title="回到初始状态" disabled={!step} onClick={() => seek(0)}>
          <SkipBack />
        </button>
        <button
          title="上一条 RISC-V 指令"
          disabled={!step}
          onClick={() => seek(step - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="rvPlay"
          data-playback=""
          aria-pressed={c.play}
          title={c.play ? "暂停 RISC-V" : "播放 RISC-V"}
          onClick={c.toggle}
        >
          {c.play ? <Pause /> : <Play />}
        </button>
        <button
          title="下一条 RISC-V 指令"
          disabled={step === last}
          onClick={() => seek(step + 1)}
        >
          <ChevronRight />
        </button>
        <button
          title="轨迹末尾"
          disabled={step === last}
          onClick={() => seek(last)}
        >
          <SkipForward />
        </button>
        <div className="spacer" />
        {jumps.map(([id, title, Icon]) => {
          const j = jump(id);
          return (
            <button
              key={id}
              title={title}
              disabled={j < 0}
              onClick={() => seek(j + 1)}
            >
              <Icon />
            </button>
          );
        })}
        <select
          aria-label="RISC-V 倍速"
          value={c.speed}
          onChange={(e) => c.rate(+e.target.value)}
        >
          {[0.5, 1, 2, 4, 8, 16].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
      <div className="rvFlex">
        <Timeline
          aria-label="RISC-V 指令进度"
          min={0}
          max={last}
          value={step}
          onChange={(e) => seek(+e.target.value)}
        />
        <small>
          {step} / {last}
          {im.run.steps > last ? " · 已截断" : ""}
        </small>
      </div>
    </div>
  );
}
const MachineLine = memo(function MachineLine({
  im,
  k,
  current,
  related,
  inspect,
}: {
  im: Image;
  k: number;
  current: boolean;
  related: boolean;
  inspect: React.MutableRefObject<(pc: number) => void>;
}) {
  const i = im.code[k],
    cut = i.text.indexOf(" "),
    tag = i.labels.join(" ");
  return (
    <button
      title={
        (tag ? tag + " · " : "") +
        (i.ir >= 0 ? "TAC #" + i.ir : "启动或退出") +
        " · " +
        i.text
      }
      className={
        "rvCols rvLine " + (current ? "rvCurrent" : related ? "rvLinked" : "")
      }
      data-pc={k}
      onClick={() => inspect.current(k)}
    >
      <span>{hex(im.textBase + 4 * k)}</span>
      <span>{hex(i.word)}</span>
      <code>
        <b className={eventKind(i)}>
          {cut < 0 ? i.text : i.text.slice(0, cut)}
        </b>
        {cut < 0 ? "" : i.text.slice(cut)}
        {tag && <em>{tag}</em>}
      </code>
      <span>{im.run?.hits[k] ?? "–"}</span>
    </button>
  );
});
function CodeList({ r, im, c, selection }: Props) {
  const inspect = useRef(c.inspect);
  useLayoutEffect(() => {
    inspect.current = c.inspect;
  }, [c.inspect]);
  const { pc } = c;
  const linked = useMemo(() => focus(r, selection).indices, [r, selection]);
  const ref = useRef<HTMLDivElement>(null);
  const [top, scroll] = useState(0);
  const height = 32;
  const first = Math.max(
    0,
    Math.min(im.code.length - 85, Math.floor(top / height) - 20),
  );
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function reveal() {
      if (!el || !el.clientHeight) return;
      const y = pc * height;
      if (y < el.scrollTop || y + height > el.scrollTop + el.clientHeight)
        el.scrollTop = Math.max(0, y - el.clientHeight * 0.38);
      scroll(el.scrollTop);
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pc, im]);
  return (
    <>
      <div className="rvCols rvTableTitle">
        <span>地址</span>
        <span>机器码</span>
        <span>RV32IM 汇编</span>
        <span>次数</span>
      </div>
      <div
        className="rvScroll rvListing"
        ref={ref}
        onScroll={(e) => scroll(e.currentTarget.scrollTop)}
      >
        <div
          style={{
            height: im.code.length * height,
            minWidth: 374,
            position: "relative",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: first * height,
              left: 0,
              right: 0,
            }}
          >
            {im.code.slice(first, first + 85).map((i, j) => (
              <MachineLine
                key={first + j}
                k={first + j}
                im={im}
                inspect={inspect}
                current={first + j === pc}
                related={linked.has(i.ir)}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
function AllocationView({ r, im, c, go }: Props) {
  const row = im.code[c.pc]?.ir ?? -1;
  const initial =
    im.layouts.find((f) => row >= f.begin && row < f.end) ?? im.layouts[0];
  const [chosen, set] = useState<number>();
  const f = im.layouts.find((f) => f.fn === chosen) ?? initial;
  const width = Math.max(1, f.end - f.begin);
  const name = (v: Frame) => (v.fn < 0 ? "程序入口" : r.functions[v.fn].name);
  return (
    <>
      <div className="rvFlex rvLayout">
        <select
          aria-label="查看函数栈帧"
          value={f.fn}
          onChange={(e) => set(+e.target.value)}
        >
          {im.layouts.map((g) => (
            <option key={g.fn} value={g.fn}>
              {name(g)}
            </option>
          ))}
        </select>
        <span>
          栈帧 <b>{f.bytes} B</b>
        </span>
        <span>
          栈上传参 <b>{f.outgoing} B</b>
        </span>
        <span>
          溢出 <b>{f.spills}</b>
        </span>
      </div>
      <div className="rvInterval rvTableTitle">
        <span>虚拟寄存器</span>
        <span>活跃区间 · TAC</span>
        <span>分配位置</span>
      </div>
      <div className="rvScroll">
        {f.intervals.map((v) => {
          const active = v.begin <= row && v.end >= row;
          const spilled = v.reg < 0;
          return (
            <button
              key={v.slot}
              className={
                "rvInterval " +
                (spilled ? "rvSpilled " : "") +
                (active ? "rvActive" : "")
              }
              title={"定位 " + r.names[v.slot] + " 的第一处活跃位置"}
              onClick={() => {
                const hit = im.code.findIndex((i) => i.ir === v.begin);
                if (hit >= 0) c.inspect(hit);
                else go(positions(r)[v.begin].pos);
              }}
            >
              <span>
                <small>v{v.slot}</small>
                {r.names[v.slot]}
              </span>
              <span className="rvTrack">
                <i
                  style={{
                    left: (100 * (v.begin - f.begin)) / width + "%",
                    width: (100 * (v.end - v.begin + 1)) / width + "%",
                  }}
                />
                <small>
                  {v.begin}–{v.end}
                </small>
              </span>
              <span>{spilled ? v.offset + "(sp)" : im.abi[v.reg]}</span>
            </button>
          );
        })}
        <div className="rvExplain">
          <strong>保存寄存器</strong>　
          {f.saved.map((i) => im.abi[i]).join(" · ")}
          <br />
          {f.arrays.map((a) => (
            <div key={a.slot}>
              局部数组 {r.names[a.slot]}　{a.offset}(sp)
            </div>
          ))}
          {im.allocator === "graph"
            ? "条带表示首末位置。中间没有使用的区段允许复用寄存器。"
            : ""}
          蓝绿色区间使用寄存器，橙色区间溢出到栈。减少可分配数量，观察访存次数如何变化。跨函数共享的全局变量直接读写数据段。
        </div>
      </div>
    </>
  );
}
function ProgramView(props: Props) {
  const { im, c, r, go } = props;
  const [layout, choose] = useState(false);
  const code = im.code[c.pc],
    item = positions(r)[code?.ir];
  return (
    <>
      <div className="rvFlex rvBar">
        <button
          className={!layout ? "active" : ""}
          onClick={() => choose(false)}
        >
          汇编
        </button>
        <button className={layout ? "active" : ""} onClick={() => choose(true)}>
          {im.allocator === "graph" ? "图着色" : "线性扫描"}
        </button>
        <BackendLab im={im} r={r} c={c} go={go} save={save} />
        <div className="spacer" />
        <select
          aria-label="可分配寄存器数量"
          title="可分配的 s 寄存器"
          value={c.budget}
          onChange={(e) => c.setBudget(+e.target.value)}
        >
          {[8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n} 个寄存器
            </option>
          ))}
        </select>
        <button
          title="下载 RISC-V 汇编"
          onClick={() => save("minic-rv32im.s", im.assembly)}
        >
          <Download />
          .s
        </button>
        <button
          title="下载小端机器码"
          onClick={() => save("minic-rv32im.bin", binary(im))}
        >
          .bin
        </button>
      </div>
      <div className="rvFlex rvTAC">
        <button disabled={!item} onClick={() => item && go(item.pos)}>
          {item ? "TAC #" + code.ir : "运行环境"}
        </button>
        <code>{item?.text ?? "入口初始化与退出"}</code>
        <small>
          {c.selected >= 0
            ? "静态定位"
            : item
              ? "Ln " + item.pos.line
              : im.code.length + " 条"}
        </small>
      </div>
      {layout ? <AllocationView {...props} /> : <CodeList {...props} />}
      <div className="rvFlex rvMetrics">
        <span>
          指令 <b>{im.code.length}</b>
        </span>
        <span>
          溢出 <b>{spill(im)}</b>
        </span>
        <span>
          读内存 <b>{im.run?.loads ?? "–"}</b>
        </span>
        <span>
          写内存 <b>{im.run?.stores ?? "–"}</b>
        </span>
      </div>
    </>
  );
}
const Register = memo(function Register({
  i,
  v,
  name,
  hex,
  changed,
}: {
  i: number;
  v: number;
  name: string;
  hex: boolean;
  changed: boolean;
}) {
  return (
    <div data-register={name} className={changed ? "rvChanged" : ""}>
      <small>x{i}</small>
      <b>{name}</b>
      <code>{hex || [1, 2, 8, 27].includes(i) ? addr(v) : v}</code>
    </div>
  );
});
function Registers({ im, c }: Props) {
  const [asHex, format] = useState(false);
  const { regs } = c.state;
  return (
    <div className="rvScroll">
      <div className="rvFlex rvLegend">
        <small>全部 32 个整数寄存器</small>
        <button onClick={() => format(!asHex)}>
          {asHex ? "十进制" : "十六进制"}
        </button>
      </div>
      <div className="rvRegGrid">
        {regs.map((v, i) => (
          <Register
            key={i}
            i={i}
            v={v}
            name={im.abi[i]}
            changed={c.at?.[1] === i}
            hex={asHex}
          />
        ))}
      </div>
    </div>
  );
}
function Memory({ r, im, c }: Props) {
  const { memory, changes } = c.state;
  const sp = c.state.regs[2];
  return (
    <div className="rvScroll rvMemory">
      <h4>
        数据段<small>数组首字保存长度</small>
      </h4>
      {im.globals.map((g) => {
        const s = r.symbols.find((x) => x.slot === g.slot)!;
        const value = memory.get(g.address) ?? 0;
        const data = Array.from(
          { length: Math.min(13, g.length) },
          (_, k) => memory.get(g.address + 4 * (k + 1)) ?? 0,
        );
        return (
          <div key={g.slot} className="rvMemLine">
            <code>{addr(g.address)}</code>
            <span>{r.names[g.slot]}</span>
            <b>{g.length ? arrayLabel(s, data) : display(s, value)}</b>
          </div>
        );
      })}
      {!im.globals.length && <small>没有顶层变量</small>}
      <h4>
        访存历史<small>点击跳转 · 最近 64 次</small>
      </h4>
      {changes.slice(0, 64).map((e) => (
        <button
          className="rvMemLine"
          key={e.step}
          onClick={() => c.seek(e.step)}
        >
          <code>{addr(e.address)}</code>
          <span>
            {e.access === 2 ? "写" : "读"} ·{" "}
            {e.address >= 0x60000000 ? "栈" : "数据"}
          </span>
          <b>
            {e.access === 2 ? e.old + " → " : ""}
            {e.value}
          </b>
        </button>
      ))}
      {!changes.length && <small>当前还未访存</small>}
      <h4>
        栈顶<small>从 sp 向高地址展开</small>
      </h4>
      {Array.from(
        { length: sp ? Math.min(32, Math.max(0, (im.stackTop - sp) / 4)) : 0 },
        (_, j) => (
          <div className="rvMemLine" key={j}>
            <code>{addr(sp + 4 * j)}</code>
            <span>{j * 4}(sp)</span>
            <b>{memory.has(sp + 4 * j) ? memory.get(sp + 4 * j) : "—"}</b>
          </div>
        ),
      )}
    </div>
  );
}
function Comparison({ im, r }: Props) {
  const vm = r.vm,
    run = im.run;
  if (!run || !vm) return null;
  const rows = [
    ["执行步数", vm.steps, run.steps],
    ["调用次数", vm.calls, run.calls],
    ["最深调用", vm.depth, run.depth],
    ["输出", vm.output.join("  ") || "—", run.output.join("  ") || "—"],
    ["运行错误", vm.errorCode || "无", run.errorCode || "无"],
  ];
  if (!run.error && !vm.error) {
    rows.push([
      "返回值",
      vm.memory[r.names.indexOf("$return")] ?? 0,
      run.exitCode,
    ]);
    for (const g of im.globals) {
      const s = r.symbols.find((s) => s.slot === g.slot)!;
      if (s.scope || s.name === "$return") continue;
      rows.push([
        r.names[s.slot],
        s.length
          ? arrayLabel(s, vm.arrays[g.slot])
          : display(s, vm.memory[g.slot]),
        s.length ? arrayLabel(s, g.values!) : display(s, g.value!),
      ]);
    }
  }
  return (
    <div className="rvScroll rvCompare">
      <div className="rvCompareRow rvTableTitle">
        <span>对照项</span>
        <span>栈式 VM</span>
        <span>RV32IM</span>
      </div>
      {rows.map(([name, left, right], i) => (
        <div key={i} className="rvCompareRow">
          <span>{name}</span>
          <code>{left}</code>
          <code>{right}</code>
        </div>
      ))}
      <div className="rvExplain">
        <b>{im.comparison.detail}</b>
        <p>
          检查了 {im.comparison.checked}{" "}
          个标量或数组元素。步数来自不同指令集，不直接代表耗时。这里展示完整运行结果，寄存器面板显示回放位置的状态。
        </p>
      </div>
    </div>
  );
}
function MachineView(props: Props) {
  const { im, c, r } = props;
  const [tab, select] = useState(0);
  const { run, comparison: check } = im;
  const line = im.code[c.at?.[0] ?? 0];
  const status = {
    equal: "双端一致",
    different: "结果不同",
    limit: "未完成",
    trap: "异常一致",
    idle: "等待运行",
  };
  const rd = c.at?.[1] ?? -1;
  return (
    <>
      <div className={"rvVerdict rvFlex " + check.status} title={check.detail}>
        {check.status === "equal" ? <CheckCircle2 /> : <TriangleAlert />}
        <strong>{status[check.status]}</strong>
        <div className="spacer" />
        <span>
          栈式 VM <b>{r.vm?.steps ?? "–"}</b> 步
        </span>
        <span>
          RV32IM <b>{run?.steps ?? "–"}</b> 步
        </span>
      </div>
      <div className="rvFlex rvBar">
        {["寄存器", "内存", "结果对照"].map((s, i) => (
          <button
            key={s}
            onClick={() => select(i)}
            className={tab === i ? "active" : ""}
          >
            {s}
          </button>
        ))}
        <div className="spacer" />
        <small>{run?.errorCode || "RV32IM"}</small>
      </div>
      {!run ? (
        <div className="empty">点击「运行」对照两个后端</div>
      ) : tab === 2 ? (
        <Comparison {...props} />
      ) : (
        <>
          <div className="rvTop">
            {[
              ["PC", im.textBase + (c.at?.[0] ?? 0) * 4],
              ["sp", c.state.regs[2]],
              ["ra", c.state.regs[1]],
            ].map(([name, v]) => (
              <div key={name}>
                <small>{name}</small>
                <code>{addr(+v)}</code>
              </div>
            ))}
          </div>
          <div className="rvFlex rvNow">
            <code>{c.step ? line.text : "初始状态"}</code>
            <b>
              {c.selected >= 0
                ? "静态行未在轨迹中"
                : rd > 0
                  ? im.abi[rd] +
                    " ← " +
                    ([1, 2, 8, 27].includes(rd) ? addr(c.at![2]) : c.at![2])
                  : c.at?.[3] === 2
                    ? "写入 " + addr(c.at[4])
                    : c.step
                      ? "已执行"
                      : "尚未执行"}
            </b>
          </div>
          {tab === 0 ? <Registers {...props} /> : <Memory {...props} />}
        </>
      )}
      {tab !== 2 && <Controls im={im} c={c} />}
    </>
  );
}
export function RVPanel({
  machine,
  ...props
}: {
  machine: boolean;
  r: Result;
  go: Jump;
  selection?: Pos;
}) {
  const c = useContext(RVContext)!,
    im = c.image;
  if (!im)
    return <div className="empty">{c.fault || "生成 RV32IM 机器码…"}</div>;
  return (
    <div
      aria-busy={c.pending}
      data-allocator={im.allocator}
      data-mask={im.machineMask}
      data-budget={im.budget}
      className={"rvPanel " + (machine ? "rvMachine" : "rvProgram")}
    >
      {machine ? (
        <MachineView c={c} im={im} {...props} />
      ) : (
        <ProgramView c={c} im={im} {...props} />
      )}
    </div>
  );
}

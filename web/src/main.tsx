import { useState, useEffect, useRef, useMemo } from "react";
import { createRoot } from "react-dom/client";
import {
  Presentation,
  X,
  ChevronLeft,
  ChevronRight,
  Scan,
  Play,
  ChevronDown,
  Upload,
  Download,
  Undo2,
  Redo2,
  Minus,
  Plus,
  RotateCcw,
  Cpu,
  FileCode2,
  BookOpen,
} from "lucide-react";
import { Lab, useLabState, LiveDock } from "./lab";
import "./p5.css";
import { Editor } from "./editor";
import { QualityCenter } from "./QualityCenter";
import { PassMenu } from "./passes";
import { View } from "./views";
import { OutputDock } from "./console";
import { useLibrary, Library } from "./library";
import { useDesk, Panels, LayoutMenu, Divider } from "./desk";
import { RVContext, useRVState } from "./rv";
import { PlaybackProvider } from "./playback";
import type { Pos, Diagnostic } from "./types";
import "./style.css";
import "./show.css";
import "./lab.css";
import "./desk.css";
import "./studio.css";
import "./interaction.css";
import "./finish.css";
import { useCompilation } from "./compilation";
const offline = (
  window as Window & { embedded?: { js: string; binary: string } }
).embedded;
const chapters = [
  {
    tab: 7,
    title: "追踪表达式",
    hint: "选中源码里的运算符，看看同一个表达式在编译各阶段怎样变化。",
  },
  {
    tab: 4,
    title: "观察控制流",
    hint: "打开「执行热图」，沿着箭头查看每个分支走了几次。",
  },
  {
    tab: 8,
    title: "推演数据流",
    hint: "播放迭代，观察变量如何从后继块传回入口，直到集合稳定。",
  },
  {
    tab: 3,
    title: "验证优化",
    hint: "打开逐阶段回放，观察每轮改写与栈指令消除，再核对执行结果。",
  },
  {
    tab: 6,
    title: "回放执行",
    hint: "点选内存中的变量，再从写入历史中前后跳转。",
  },
];
const files = import.meta.glob("../../examples/*.mc", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const samples = Object.entries(files)
  .sort()
  .map(([file, src], i) => ({
    name: file.split("/").pop()!,
    src: src.replace(/\r\n?/g, "\n"),
    label: [
      "表达式与优先级",
      "条件分支",
      "循环与分支",
      "嵌套作用域",
      "短路求值",
      "优化对比",
      "循环求和",
      "八项优化实验",
      "奇数求和",
      "循环控制与输出",
      "阶乘与调用栈",
      "斐波那契递归",
      "数组冒泡排序",
      "奇偶互递归",
      "SSA 与分支汇合",
      "O3 高级优化",
      "静态诊断实验",
      "短路与编译动画",
      "条件断点与监视",
      "递归调用树",
      "RV32IM 指令选择",
      "寄存器压力实验",
      "递归栈帧与数组",
    ][i],
  }));

function download(name: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([content], { type: "text/plain;charset=utf-8" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function App() {
  const [stage, setStage] = useState(-1),
    [selection, setSelection] = useState<Pos>();
  const show = stage >= 0;
  const lib = useLibrary(samples);
  const {
    index,
    src,
    setSrc,
    current: { file, id: docId },
  } = lib;
  const desk = useDesk();
  const [opt, setOpt] = useState(true),
    [mask, setMask] = useState(255);
  const [cursor, setCursor] = useState([1, 1]),
    [target, setTarget] = useState<Pos>();
  const editAction = useRef<(action: "undo" | "redo") => void>(),
    fixAction = useRef<(e: Diagnostic) => void>(),
    input = useRef<HTMLInputElement>(null);
  const live = !show && desk.layout.panels.includes(14);
  const source = {
    src,
    opt,
    mask,
    docId,
    live,
    binary: offline?.binary,
    url:
      offline?.js ||
      new URL(import.meta.env.BASE_URL + "wasm/studio.js", document.baseURI)
        .href,
  };
  const { worker, data, time, busy, fault, automatic, heldDiagram, send } =
    useCompilation(source, () => setSelection(undefined));
  const lab = useLabState({ ...source, worker, r: data, go });
  function runClick() {
    if (!live) return send("run");
    if (fault || lab.fault) return send("compile");
    if (lab.state && !lab.busy)
      lab.act(lab.state.done ? "restart" : "continue");
  }
  const importSerial = useRef(0);
  function load(action: () => void) {
    ++importSerial.current;
    setTarget(undefined);
    setCursor([1, 1]);
    automatic.current = true;
    action();
  }
  function reset() {
    if (samples[index].src === src) send("run");
    else load(() => lib.restore(samples[index].src));
  }
  function go(pos: Pos) {
    setTarget({ ...pos });
    setSelection(pos);
  }
  const standardTour =
    data?.functions.length || data?.symbols.some((s) => s.length)
      ? [
          ...chapters,
          {
            tab: 10,
            title: "调用栈",
            hint: "跳到最深层，逐次返回。点选栈帧可检查参数、局部变量和数组。",
          },
        ]
      : chapters;
  const regularTour =
    (index === 14 || index === 15 || mask > 255) && data?.ssa.blocks.length
      ? [
          ...standardTour,
          {
            tab: 11,
            title: "SSA 与支配树",
            hint: "点 φ 行，追踪两条前驱边的变量版本。点「消除 φ」查看槽位合并。",
          },
        ]
      : standardTour;
  const tour =
    index === 17
      ? [
          ...regularTour,
          {
            tab: 13,
            title: "编译动画",
            hint: "从扫描字符到生成指令，切到中间代码查看短路求值与标签。",
          },
        ]
      : index === 19
        ? [
            ...regularTour,
            {
              tab: 15,
              title: "递归调用树",
              hint: "点选一次调用，观察它的参数、返回值和重复子问题。",
            },
          ]
        : index >= 20
          ? [
              ...regularTour,
              {
                tab: 16,
                title: "双后端对照",
                hint: "调节寄存器数量，查看溢出与访存，再用机器码执行结果核对栈式虚拟机。",
              },
            ]
          : regularTour;
  const presentButton = useRef<HTMLButtonElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const previousPane = useRef(-1);
  function present(next: number) {
    if (next < 0 || next >= tour.length) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setStage(-1);
      desk.focus(previousPane.current);
      requestAnimationFrame(() =>
        presentButton.current?.focus({ preventScroll: true }),
      );
      return;
    }
    if (next === 0 && data) {
      const first =
        data.ast.find((n) => n.kind === "Binary") ||
        data.ast.find((n) => n.kind === "Decl");
      if (first) go(first.pos);
    }
    if (!show) {
      previousPane.current = desk.full;
      if (!data?.vm) send("run");
      requestAnimationFrame(() =>
        exitButton.current?.focus({ preventScroll: true }),
      );
    }
    desk.focus(-1);
    setStage(next);
  }
  useEffect(() => {
    if (!show) return;
    document
      .querySelector(".chapters [aria-current=step]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        document.querySelector("dialog[open]")
      )
        return;
      if (
        e.key !== "Escape" &&
        (e.target instanceof HTMLSelectElement ||
          e.target instanceof HTMLInputElement)
      )
        return;
      if (e.key === "Escape") present(-1);
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        present(Math.min(stage + 1, tour.length - 1));
      }
      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        present(Math.max(0, stage - 1));
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [stage, data]);
  const panels = show ? [tour[stage]?.tab ?? 6] : desk.layout.panels;
  const rvActive = panels.some((tab) => tab === 16 || tab === 17);
  const rv = useRVState(data, rvActive, lab.riscv, go);
  const full = desk.full >= 0;
  function render(tab: number) {
    if ((tab === 1 || tab === 4) && !show && !live) {
      const graphData = data ?? (busy ? heldDiagram.current : undefined);
      if (graphData && (!errors.length || tab === 1)) {
        return (
          <div
            className="diagramStage"
            aria-busy={!data}
            ref={(el) => {
              if (el) el.inert = !data;
            }}
          >
            <View
              key={tab}
              tab={tab}
              r={graphData}
              go={data ? go : () => {}}
              selection={selection}
            />
          </div>
        );
      }
    }
    return data && (!errors.length || tab < 3) ? (
      <View key={tab} tab={tab} r={data} go={go} selection={selection} />
    ) : (
      <div className="empty">
        {bad && issues[0] ? (
          <div className="issueContext" role="alert">
            <div className="issuePlace">
              <strong>{issues[0].code}</strong>
              <span>
                第 {issues[0].pos.line} 行，第 {issues[0].pos.col} 列
              </span>
            </div>
            <p>{issues[0].message}</p>
            <small>点击下方诊断，定位到出错的源码。</small>
          </div>
        ) : bad ? (
          "请查看下方诊断"
        ) : busy ? (
          "正在编译…"
        ) : (
          "等待编译"
        )}
      </div>
    );
  }
  const vm = data?.vm,
    errors = data?.errors || [],
    runtime = vm?.error
      ? [
          {
            message: vm.error,
            pos: vm.pos,
            stage: "runtime",
            code: vm.errorCode,
          },
        ]
      : [],
    issues = errors.concat(runtime);
  const bad = !!(issues.length || fault);
  // Cursor, drag and replay updates must not re-install Monaco markers.
  const markers = useMemo(() => issues.concat(data?.warnings ?? []), [data]);
  return (
    <Lab.Provider value={lab}>
      <RVContext.Provider value={rv}>
        <main
          data-fast={rv.play && rv.speed >= 4 ? "" : undefined}
          className={show ? "showcase" : full ? "full" : ""}
        >
          <header>
            <div className="brand">
              <svg
                className="studioMark"
                width="35"
                height="35"
                viewBox="0 0 36 36"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="0.5"
                  y="0.5"
                  width="35"
                  height="35"
                  rx="10"
                  fill="#087B70"
                />
                <path
                  d="m7.8 22.3 10.2 5 10.2-5"
                  stroke="#88E6D4"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <path
                  d="m7.8 17.4 10.2 5 10.2-5"
                  stroke="#D3F8EE"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <path d="m7 12.3 11-5.2 11 5.2-11 5.4Z" fill="white" />
              </svg>{" "}
              MiniC <span>Studio</span>
            </div>
            {show ? (
              <>
                <div className="chapters" role="group" aria-label="演示章节">
                  {tour.map((s, i) => (
                    <button
                      key={i}
                      aria-current={stage === i ? "step" : undefined}
                      title={s.title}
                      aria-label={"0" + (i + 1) + " " + s.title}
                      data-past={i < stage}
                      onClick={() => present(i)}
                    >
                      <span>0{i + 1}</span>
                      <span className="label">{s.title}</span>
                    </button>
                  ))}
                </div>
                <div className="spacer" />
                <button
                  title="切换全屏"
                  onClick={() => {
                    if (document.fullscreenElement) document.exitFullscreen();
                    else
                      document.documentElement
                        .requestFullscreen?.()
                        .catch(() => {});
                  }}
                >
                  <Scan />
                </button>
                <button
                  title="退出演示"
                  ref={exitButton}
                  aria-keyshortcuts="Escape"
                  onClick={() => present(-1)}
                >
                  <X />
                  退出
                </button>
              </>
            ) : (
              <>
                <label className="select">
                  <BookOpen />
                  <span className="sampleLabel">
                    {samples[index]?.label || "本地文件"}
                  </span>
                  <ChevronDown />
                  <select
                    aria-label="切换示例"
                    value={index}
                    onChange={(e) => load(() => lib.choose(+e.target.value))}
                  >
                    {index === -1 && <option value={-1}>本地文件</option>}
                    {[
                      ["语言基础", 0, 5],
                      ["循环与优化", 5, 10],
                      ["函数与数组", 10, 14],
                      ["分析与优化", 14, 17],
                      ["编译与调试", 17, 20],
                      ["RISC-V 后端", 20, samples.length],
                    ].map(([group, from, to]) => (
                      <optgroup key={group} label={String(group)}>
                        {samples.slice(Number(from), Number(to)).map((s, j) => (
                          <option key={s.name} value={Number(from) + j}>
                            {s.name.slice(0, 2)}　{s.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <button
                  title="打开 .mc 文件"
                  aria-label="打开 .mc 文件"
                  onClick={() => input.current?.click()}
                >
                  <Upload />
                  <span>打开</span>
                </button>
                <input
                  hidden
                  type="file"
                  accept=".mc,.c,.txt"
                  ref={input}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const ticket = ++importSerial.current;
                      e.target.value = "";
                      try {
                        const source = (await f.text()).replace(/\r\n?/g, "\n");
                        if (ticket === importSerial.current)
                          load(() => lib.importFile(f.name, source));
                      } catch {
                        if (ticket === importSerial.current)
                          window.alert("读取源码失败，请确认文件仍可访问。");
                      }
                    }
                  }}
                />
                <button
                  disabled={
                    !data ||
                    (rvActive && !errors.length && !rv.fault && rv.pending)
                  }
                  title="导出源码与全部编译产物 JSON"
                  onClick={() =>
                    download(
                      file + ".json",
                      JSON.stringify(
                        { source: src, ...data, riscv: rv.image },
                        null,
                        2,
                      ),
                    )
                  }
                >
                  <Download />
                  <span>导出</span>
                </button>
                <LayoutMenu desk={desk} />
                <QualityCenter
                  samples={samples}
                  src={src}
                  file={file}
                  mask={mask}
                  url={
                    offline?.js ||
                    new URL(
                      import.meta.env.BASE_URL + "wasm/studio.js",
                      document.baseURI,
                    ).href
                  }
                  binary={offline?.binary}
                />
                <div className="spacer" />
                <button
                  className="present"
                  ref={presentButton}
                  disabled={busy || !data || !!errors.length}
                  title="进入演示模式"
                  onClick={() => present(0)}
                >
                  <Presentation />
                  演示
                </button>
                <button
                  role="switch"
                  aria-label="优化目标代码"
                  aria-checked={opt}
                  onClick={() => {
                    automatic.current = true;
                    if (!opt && !mask) setMask(255);
                    setOpt(!opt);
                  }}
                  className="toggle"
                >
                  优化
                  <i />
                </button>
                <PassMenu
                  mask={opt ? mask : 0}
                  change={(n) => {
                    if (n === (opt ? mask : 0)) return;
                    automatic.current = true;
                    setOpt(!!n);
                    if (n) setMask(n);
                  }}
                />
                <button
                  className="run"
                  aria-busy={busy || !!(live && lab.busy)}
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  disabled={
                    live && !fault && !lab.fault && (!lab.state || lab.busy)
                  }
                  onClick={runClick}
                >
                  <Play fill="currentColor" />
                  {live
                    ? fault || lab.fault
                      ? "重试"
                      : lab.state?.done
                        ? "重启"
                        : "继续"
                    : "运行"}
                  <kbd aria-hidden="true">Ctrl ↵</kbd>
                </button>
              </>
            )}
          </header>
          {show && (
            <div className="guide" aria-live="polite" aria-atomic="true">
              <strong>
                0{stage + 1} / 0{tour.length}
              </strong>
              <b>{tour[stage]?.title}</b>
              <span key={stage}>{tour[stage]?.hint}</span>
              <div className="spacer" />
              <button
                title="上一节"
                aria-keyshortcuts="ArrowLeft PageUp"
                disabled={!stage}
                onClick={() => present(stage - 1)}
              >
                <ChevronLeft />
                上一节
              </button>
              <button
                title="下一节"
                aria-keyshortcuts="ArrowRight PageDown"
                className="active"
                onClick={() => present(stage + 1)}
              >
                {stage === tour.length - 1 ? "结束" : "下一节"}
                <ChevronRight />
              </button>
            </div>
          )}
          <PlaybackProvider
            r={data}
            scene={show ? "show" + stage : "desk" + panels.join(",")}
            panels={panels}
          >
            <div
              className="workspace"
              style={
                {
                  "--split":
                    (show
                      ? panels[0] === 16
                        ? 32
                        : panels[0] === 11
                          ? 26
                          : 39
                      : desk.layout.split) + "%",
                } as React.CSSProperties
              }
            >
              <div className="source">
                <div className="file">
                  <FileCode2 />
                  <span className="fileName" title={file}>
                    {file}
                  </span>
                  <div className="spacer" />
                  {!show && (
                    <>
                      <button
                        title="撤销"
                        onClick={() => editAction.current?.("undo")}
                      >
                        <Undo2 />
                      </button>
                      <button
                        title="重做"
                        onClick={() => editAction.current?.("redo")}
                      >
                        <Redo2 />
                      </button>
                      <Library lib={lib} load={load} />
                      <div className="fontControls">
                        <button
                          title="减小字号"
                          onClick={() => desk.scale(desk.font - 1)}
                        >
                          <Minus />
                        </button>
                        <button
                          title="还原字号"
                          onClick={() =>
                            desk.scale(window.innerWidth <= 720 ? 15 : 17)
                          }
                        >
                          {desk.font}
                        </button>
                        <button
                          title="增大字号"
                          onClick={() => desk.scale(desk.font + 1)}
                        >
                          <Plus />
                        </button>
                      </div>
                    </>
                  )}
                  {!show && index >= 0 && (
                    <button title="重置示例" onClick={reset}>
                      <RotateCcw />
                    </button>
                  )}
                  <button title="保存源码" onClick={() => download(file, src)}>
                    <Download />
                  </button>
                </div>
                <Editor
                  key={docId}
                  editAction={editAction}
                  fontSize={desk.font}
                  save={lib.flush}
                  src={src}
                  change={setSrc}
                  show={show}
                  locate={(l, c, p) => {
                    setCursor([l, c]);
                    setSelection(p);
                  }}
                  target={target}
                  errors={markers}
                  fixAction={fixAction}
                  run={runClick}
                />
              </div>
              <Divider axis="split" desk={desk} />
              {show ? (
                panels[0] === 11 || panels[0] === 16 ? (
                  <div className="ssaShow">
                    <div className="right">{render(panels[0])}</div>
                    <div className="right">{render(panels[0] + 1)}</div>
                  </div>
                ) : (
                  <div className="right" key={stage}>
                    {render(panels[0])}
                  </div>
                )
              ) : (
                <Panels desk={desk} render={render} />
              )}
            </div>
            {live && data && !errors.length && !fault ? (
              <LiveDock r={data} go={go} />
            ) : (
              <OutputDock
                src={src}
                r={data}
                time={time}
                busy={busy}
                issues={issues}
                fault={fault}
                go={go}
                fix={(e) => fixAction.current?.(e)}
                show={show}
                download={(text) => download(file + ".stdout.txt", text)}
              />
            )}
          </PlaybackProvider>
          <footer>
            <Cpu /> WebAssembly{" "}
            <i
              className={
                bad
                  ? "statusDot badDot"
                  : busy
                    ? "statusDot pendingDot"
                    : "statusDot"
              }
            />
            {busy ? "编译中" : bad ? "诊断就绪" : "就绪"}{" "}
            <span
              className="saveStatus"
              data-attention={/会话|页|未存/.test(lib.status)}
              role="status"
              title={
                lib.status.includes("页")
                  ? "当前编辑区保留了本页内容。可在版本历史中查看另一页的版本。"
                  : lib.status === "仅本次会话"
                    ? "浏览器存储不可用或空间不足，请先下载源码。"
                    : lib.status
              }
            >
              {lib.status}
            </span>
            <div className="spacer" />
            Ln {cursor[0]}, Col {cursor[1]}
            <span>UTF-8</span>MiniC
          </footer>
        </main>
      </RVContext.Provider>
    </Lab.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

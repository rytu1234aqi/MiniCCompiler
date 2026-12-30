import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Braces,
  Binary,
  Table2,
  ListTree,
  Workflow,
  FileTerminal,
  ChevronsLeftRight,
  Check,
  Cpu,
  Clapperboard,
  CodeXml,
  GitFork,
  PanelsTopLeft,
  Columns2,
  PanelsRightBottom,
  ChartNoAxesCombined,
  Bug,
  Layers,
  Network,
  GripVertical,
  ChevronDown,
  Plus,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { tabs } from "./views";
import { readSetting, writeSetting, usePopup } from "./library";

const descriptions = [
  "Token · 词法单元，查看每个单词的类型和位置",
  "AST · 抽象语法树，查看运算顺序和嵌套结构",
  "符号表 · 查看变量类型和作用域",
  "TAC · 三地址码，查看优化前后的中间指令",
  "CFG · 控制流图，查看基本块和可能的执行路径",
  "目标代码 · 栈式虚拟机指令",
  "VM · 虚拟机，逐步查看栈和内存",
  "追踪同一表达式在各阶段的变化",
  "跟踪基本块的活跃变量集合",
  "比较优化前后的执行开销",
  "查看函数调用和局部变量",
  "SSA · 静态单赋值形式，查看变量版本及汇合点",
  "查看基本块的支配关系",
  "回放编译器生成的事件",
  "设置断点并控制程序执行",
  "查看调用顺序和递归深度",
  "RV32IM · 查看生成的机器码和模拟执行过程",
  "查看寄存器分配和溢出到栈的变量",
];
const presets = [
  {
    name: "标准模式",
    description: "源码与一个编译阶段",
    panels: [4],
    icon: Columns2,
    split: 39,
    col: 50,
  },
  {
    name: "教学模式",
    description: "AST、三地址码与 CFG",
    panels: [1, 4, 3],
    icon: PanelsRightBottom,
    split: 29,
    col: 54,
  },
  {
    name: "优化模式",
    description: "优化前后对比与性能统计",
    panels: [3, 9],
    icon: ChartNoAxesCombined,
    split: 29,
    col: 63,
  },
  {
    name: "调试模式",
    description: "指令、栈、内存与动态 CFG",
    panels: [6, 4],
    icon: Bug,
    split: 27,
    col: 53,
  },
  {
    name: "递归模式",
    description: "调用栈、数组与虚拟机同步回放",
    panels: [10, 6],
    icon: Layers,
    split: 27,
    col: 50,
  },
  {
    name: "SSA 模式",
    description: "TAC、版本追踪、控制流与支配树",
    panels: [11, 12],
    icon: Network,
    split: 26,
    col: 55,
  },
  {
    name: "双后端模式",
    description: "RISC-V 汇编、寄存器与结果对照",
    panels: [16, 17],
    icon: Cpu,
    split: 30,
    col: 52,
  },
  {
    name: "编译动画",
    description: "逐步构建七个阶段的编译产物",
    panels: [13],
    icon: Clapperboard,
    split: 31,
    col: 50,
  },
  {
    name: "现场调试",
    description: "条件断点、单步、监视与快照",
    panels: [14, 15],
    icon: CodeXml,
    split: 28,
    col: 52,
  },
  {
    name: "调用树模式",
    description: "递归展开、重复子问题与调用栈",
    panels: [15, 10],
    icon: GitFork,
    split: 25,
    col: 65,
  },
];
type Layout = { panels: number[]; split: number; col: number; row: number };
function preset(index: number): Layout {
  const { panels, split, col } = presets[index];
  return { panels, split, col, row: 50 };
}
const key = "minic.desk.v2";
function valid(l: Layout) {
  return (
    Array.isArray(l?.panels) &&
    l.panels.length > 0 &&
    l.panels.length <= 4 &&
    new Set(l.panels).size === l.panels.length &&
    l.panels.every((t) => Number.isInteger(t) && t >= 0 && t < tabs.length) &&
    [l.split, l.col, l.row].every(
      (x) => typeof x === "number" && x >= 20 && x <= 80,
    )
  );
}
type Axis = "row" | "col" | "split";
function bound(axis: Axis, n: number) {
  return axis === "split"
    ? Math.max(22, Math.min(65, n))
    : Math.max(25, Math.min(75, n));
}
export function useDesk() {
  const [layout, set] = useState(() => readSetting(key, preset(0), valid));
  const [full, focus] = useState(-1);
  const [font, resize] = useState(() =>
    readSetting(
      "minic.font",
      window.innerWidth <= 720 ? 15 : 17,
      (n) => Number.isInteger(n) && n >= 11 && n <= 28,
    ),
  );
  useEffect(() => {
    writeSetting(key, layout);
  }, [layout]);
  useEffect(() => {
    writeSetting("minic.font", font);
  }, [font]);
  const { panels } = layout;
  function change(panels: number[]) {
    focus(-1);
    set({
      ...layout,
      panels,
      split:
        layout.panels.length === 1 && panels.length > 1 ? 29 : layout.split,
    });
  }
  function select(i: number, t: number) {
    const next = panels.slice(),
      other = next.indexOf(t);
    if (other >= 0) next[other] = next[i];
    next[i] = t;
    if (panels[i] === t) return;
    set({ ...layout, panels: next });
  }
  function add() {
    const t = [4, 1, 3, 5, 6, 9].find((t) => !panels.includes(t));
    if (panels.length < 4 && t !== undefined) change([...panels, t]);
  }
  function choose(i: number) {
    focus(-1);
    set(preset(i));
  }
  function scale(n: number) {
    resize(Math.max(11, Math.min(28, n)));
  }
  function adjust(field: Axis, n: number) {
    const value = bound(field, n);
    set((l) => (l[field] === value ? l : { ...l, [field]: value }));
  }
  return {
    layout,
    full,
    focus,
    font,
    scale,
    select,
    add,
    choose,
    adjust,
    close: (i: number) => change(panels.filter((_, j) => j !== i)),
  };
}
type Desk = ReturnType<typeof useDesk>;
export function LayoutMenu({ desk }: { desk: Desk }) {
  const { root, open, set } = usePopup();
  const panels = desk.layout.panels;
  const current =
    panels.length === 1 && panels[0] !== 13
      ? 0
      : presets.findIndex((p) => p.panels.join() === panels.join());
  return (
    <div ref={root} className="menuRoot layouts">
      <button
        title="切换布局"
        className="layoutButton"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        <PanelsTopLeft />
        <span>{presets[current]?.name ?? "自定义"}</span>
        <ChevronDown />
      </button>
      {open && (
        <section className="fly">
          <b>工作台布局</b>
          {presets.map(({ name, description, icon: Icon }, i) => (
            <button
              key={name}
              aria-pressed={i === current}
              className={i === current ? "active" : ""}
              onClick={() => {
                desk.choose(i);
                set(false);
              }}
            >
              <Icon />
              <span>
                {name}
                <small>{description}</small>
              </span>
            </button>
          ))}
          <button
            className="morePanel"
            disabled={panels.length === 4}
            onClick={() => {
              desk.add();
              set(false);
            }}
          >
            <Plus />
            添加面板　{panels.length} / 4
          </button>
        </section>
      )}
    </div>
  );
}

export function Divider({
  axis,
  desk,
}: {
  axis: "col" | "row" | "split";
  desk: Desk;
}) {
  const vertical = axis !== "row";
  // Keep the transient preview out of React and localStorage. Only commit a
  // finished gesture. Pointer capture may also end on cancellation or blur.
  const preview = useRef<{
    id: number;
    owner: HTMLElement;
    start: number;
    value: number;
    origin: number;
    size: number;
    frame: number;
  }>();
  function finish(commit: boolean) {
    const p = preview.current;
    if (!p) return;
    preview.current = undefined;
    cancelAnimationFrame(p.frame);
    p.owner.removeAttribute("data-resizing");
    p.owner.style.setProperty("--" + axis, p.start + "%");
    if (commit && p.value !== p.start) desk.adjust(axis, p.value);
  }
  useEffect(() => {
    const cancel = () => finish(false);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [axis]);
  return (
    <div
      role="separator"
      tabIndex={0}
      className={"grip " + (axis === "split" ? "sourceGrip" : axis)}
      aria-label={
        axis === "split"
          ? "调整源码宽度"
          : vertical
            ? "调整面板宽度"
            : "调整面板高度"
      }
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(desk.layout[axis])}
      aria-valuemin={bound(axis, 0)}
      aria-valuemax={bound(axis, 100)}
      aria-valuetext={Math.round(desk.layout[axis]) + "%"}
      title="拖动调整 · 双击还原"
      onDoubleClick={() =>
        desk.adjust(
          axis,
          axis === "split" ? (desk.layout.panels.length === 1 ? 39 : 29) : 50,
        )
      }
      onKeyDown={(e) => {
        const d = vertical
          ? e.key === "ArrowLeft"
            ? -1
            : e.key === "ArrowRight"
              ? 1
              : 0
          : e.key === "ArrowUp"
            ? -1
            : e.key === "ArrowDown"
              ? 1
              : 0;
        if (d) {
          e.preventDefault();
          desk.adjust(axis, desk.layout[axis] + d * 3);
        }
      }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || preview.current) return;
        const owner = e.currentTarget.parentElement!;
        const rect = owner.getBoundingClientRect(),
          start = desk.layout[axis];
        e.currentTarget.setPointerCapture(e.pointerId);
        owner.dataset.resizing = axis;
        preview.current = {
          id: e.pointerId,
          owner,
          start,
          value: start,
          origin: vertical ? e.clientX : e.clientY,
          size: Math.max(1, vertical ? rect.width : rect.height),
          frame: 0,
        };
      }}
      onPointerMove={(e) => {
        const p = preview.current;
        if (!p || p.id !== e.pointerId) return;
        p.value = bound(
          axis,
          p.start +
            (100 * ((vertical ? e.clientX : e.clientY) - p.origin)) / p.size,
        );
        if (!p.frame)
          p.frame = requestAnimationFrame(() => {
            p.frame = 0;
            p.owner.style.setProperty("--" + axis, p.value + "%");
          });
      }}
      onPointerUp={(e) => {
        if (e.pointerId === preview.current?.id) finish(true);
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId === preview.current?.id) finish(false);
      }}
      onPointerCancel={(e) => {
        if (e.pointerId === preview.current?.id) finish(false);
      }}
    />
  );
}
const symbols = [
  Braces,
  ListTree,
  Table2,
  ChevronsLeftRight,
  Workflow,
  Binary,
  FileTerminal,
];
const extraViews = [
  { title: "编译阶段", ids: [0, 2, 5] },
  { title: "分析与优化", ids: [7, 8, 11, 12, 9] },
  { title: "执行与调试", ids: [13, 14, 10, 15] },
  { title: "RISC-V 后端", ids: [16, 17] },
];
function ViewTabs({ desk, tab }: { desk: Desk; tab: number }) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = nav.current!;
    function align() {
      const item = el.querySelector<HTMLElement>(".selected");
      if (!item?.offsetWidth) {
        el.style.setProperty("--tab-width", "0px");
        return;
      }
      el.style.setProperty("--tab-x", item.offsetLeft + "px");
      el.style.setProperty("--tab-width", item.offsetWidth + "px");
      if (
        item.offsetLeft < el.scrollLeft ||
        item.offsetLeft + item.offsetWidth > el.scrollLeft + el.clientWidth
      )
        el.scrollLeft =
          item.offsetLeft - (el.clientWidth - item.offsetWidth) / 2;
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(el);
    el.querySelectorAll("button").forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [tab]);
  const { root, open, set } = usePopup();
  return (
    <div
      className="viewTabs"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        )
          set(false);
      }}
    >
      <nav aria-label="编译阶段" ref={nav}>
        {symbols.map((Icon, id) => (
          <button
            key={id}
            title={descriptions[id]}
            aria-pressed={id === tab}
            className={id === tab ? "selected" : ""}
            onClick={() => {
              set(false);
              desk.select(0, id);
            }}
          >
            <Icon />
            {tabs[id]}
          </button>
        ))}
      </nav>
      <button
        data-active={tab}
        className={tab >= 7 ? "moreViews selected" : "moreViews"}
        aria-expanded={open}
        aria-label="更多视图"
        aria-description={tabs[tab]}
        title="更多视图"
        onClick={() => set(!open)}
      >
        {tab >= 7 ? (
          tabs[tab]
        ) : [0, 2, 5].includes(tab) ? (
          <>
            <span className="narrowName">{tabs[tab]}</span>
            <span className="normalName">更多</span>
          </>
        ) : (
          "更多"
        )}
        <ChevronDown />
      </button>
      {open && (
        <section
          aria-label="更多视图"
          className="viewSheet"
          onKeyDown={(e) => {
            if (e.key === "Escape")
              root.current
                ?.querySelector<HTMLButtonElement>(".moreViews")
                ?.focus();
          }}
        >
          {extraViews.map(({ title, ids }) => (
            <div
              className={title === "编译阶段" ? "narrowOnly" : ""}
              key={title}
            >
              <strong>{title}</strong>
              {ids.map((id) => (
                <button
                  key={id}
                  title={descriptions[id]}
                  aria-pressed={id === tab}
                  className={tab === id ? "active" : ""}
                  onClick={() => {
                    set(false);
                    desk.select(0, id);
                    root.current
                      ?.querySelector<HTMLButtonElement>(".moreViews")
                      ?.focus();
                  }}
                >
                  {tabs[id]}
                  {tab === id && <Check />}
                </button>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function Panels({
  desk,
  render,
}: {
  desk: Desk;
  render: (tab: number) => ReactNode;
}) {
  const { panels, col, row } = desk.layout;
  const multi = panels.length > 1;
  const [drag, setDrag] = useState(-1);
  const full = desk.full;
  return (
    <div
      className={"panels grid" + panels.length + (full >= 0 ? " focused" : "")}
      style={{ "--col": col + "%", "--row": row + "%" } as CSSProperties}
    >
      {panels.map((tab, i) => (
        <div
          className={"right pane pane" + i + (full === i ? " zoomed" : "")}
          key={multi ? tab : "primary"}
          data-panel={tabs[tab]}
          onDragOver={(e) => {
            if (drag >= 0) e.preventDefault();
          }}
          onDrop={(e) => {
            if (drag >= 0) {
              e.preventDefault();
              desk.select(i, panels[drag]);
              setDrag(-1);
            }
          }}
        >
          <div className="tabbar">
            {multi ? (
              <>
                <button
                  className="handle"
                  title="拖动交换面板"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", tabs[tab]);
                    setDrag(i);
                  }}
                  onDragEnd={() => setDrag(-1)}
                >
                  <GripVertical />
                </button>
                <label className="select">
                  {tabs[tab]}
                  <ChevronDown />
                  <select
                    aria-label={"面板 " + (i + 1)}
                    value={tab}
                    onChange={(e) => desk.select(i, +e.target.value)}
                  >
                    {tabs.map((s, j) => (
                      <option key={s} value={j}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="spacer" />
                {full < 0 && (
                  <button
                    className="nextPane"
                    title="下个面板"
                    onClick={(e) => {
                      const next = (i + 1) % panels.length;
                      e.currentTarget
                        .closest(".panels")
                        ?.querySelector(".pane" + next)
                        ?.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    {i + 1} / {panels.length} <ChevronDown />
                  </button>
                )}
              </>
            ) : (
              <ViewTabs desk={desk} tab={tab} />
            )}
            {panels.length < 4 && full < 0 && i === 0 && (
              <button title="添加面板" onClick={desk.add}>
                <Plus />
              </button>
            )}
            <button
              title="切换面板大小"
              onClick={() => desk.focus(full === i ? -1 : i)}
            >
              {full === i ? <Minimize2 /> : <Maximize2 />}
            </button>
            {multi && (
              <button title="关闭面板" onClick={() => desk.close(i)}>
                <X />
              </button>
            )}
          </div>
          {render(tab)}
        </div>
      ))}
      {multi && <Divider axis="col" desk={desk} />}
      {panels.length > 2 && <Divider axis="row" desk={desk} />}
    </div>
  );
}

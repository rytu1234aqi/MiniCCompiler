import { Timeline } from "./Timeline";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useLab, type EventData } from "./lab";
import { Diagram, type Tile } from "./network5";
import type { Result, Pos, Jump } from "./types";
const names = [
  "词法分析",
  "语法分析",
  "语义分析",
  "中间代码",
  "控制流图",
  "优化与 SSA",
  "目标代码",
];
type Moment = {
  kind: string;
  title: string;
  note: string;
  pos: Pos;
  id: number;
  text: string;
  to?: number;
  key?: string;
};
const spot = { line: 1, col: 1, endLine: 1, endCol: 1 };
function timeline(r: Result, events: EventData[], src: string) {
  const stage = names.map(() => [] as Moment[]),
    source = src.split("\n");
  let last = "",
    latest = -1;
  for (const [kind, line, col, endLine, endCol, text, id] of events) {
    const pos = { line, col, endLine, endCol };
    const char =
      line !== endLine
        ? "↵"
        : source[line - 1]
            ?.slice(col - 1, endCol - 1)
            ?.replaceAll(" ", "␣")
            .replaceAll("\t", "⇥") || "";
    function add(i: number, title: string, note: string, key?: string) {
      stage[i].push({ kind, id, pos, text, title, note, key });
    }
    switch (kind) {
      case "scan":
        add(0, "读入 " + char, (last || "起始") + " → " + text);
        last = text;
        break;
      case "token":
        add(
          0,
          "生成 " + text,
          r.tokens[id]?.text + "　·　词素匹配完成，返回起始状态",
          id === 0 ? "首个 Token" : undefined,
        );
        last = "";
        break;
      case "enter":
        add(
          1,
          "进入 " + text + "()",
          "递归下降第 " + id + " 层，向前查看 " + (char || "EOF"),
        );
        break;
      case "leave":
        add(1, "返回 " + text + "()", "将解析结果交给上一层调用");
        break;
      case "node":
        if (id >= 0)
          add(
            1,
            "构建 " + text,
            "AST #" + id + "　" + (r.ast[id]?.text || "子节点已就绪"),
            text === "Binary"
              ? "二元运算"
              : text === "If"
                ? "条件节点"
                : undefined,
          );
        break;
      case "scope":
        add(2, "进入 " + text, "压入作用域 " + id);
        break;
      case "pop":
        add(2, "退出 " + text, "移除本层绑定，恢复外层可见的同名变量");
        break;
      case "signature":
        add(2, "登记函数 " + text, "预先登记签名，使函数可以相互调用");
        break;
      case "declare":
        add(
          2,
          "声明 " + text,
          "写入槽位 " + id + "　·　" + r.names[id],
          "声明 " + text,
        );
        break;
      case "resolve":
        add(
          2,
          "解析 " + text,
          "从内向外查找，绑定到 " + r.names[id] + " 的槽位 " + id,
        );
        break;
      case "short":
        add(
          3,
          "短路求值 " + text,
          (text === "&&" ? "左侧为真" : "左侧为假") +
            " 时才跳转到 L" +
            id +
            " 计算右侧，否则直接进入结果分支。",
          "短路求值",
        );
        break;
      case "temp":
        add(3, "分配 " + text, "临时结果使用槽位 " + id);
        break;
      case "label":
        add(3, "预留标签 L" + id, "先命名跳转目标，在生成对应代码时确定位置");
        break;
      case "emit":
        add(
          3,
          "TAC #" + id,
          r.raw[id]?.text || text,
          text === "Cjmp" ? "条件跳转" : undefined,
        );
        break;
    }
  }
  const at = (i: number) => r.raw[i]?.pos ?? spot;
  r.before.forEach((b, id) =>
    stage[4].push({
      kind: "block",
      title: "划分 BB" + id,
      note: "包含 TAC #" + b.begin + " 至 #" + (b.end - 1),
      id,
      text: "",
      pos: at(b.begin),
    }),
  );
  r.before.forEach((b, id) =>
    b.next.forEach((to, k) =>
      stage[4].push({
        kind: "edge",
        title: "BB" + id + " → BB" + to,
        note:
          b.next.length > 1
            ? k
              ? "条件为假"
              : "条件为真"
            : to <= id
              ? "回边"
              : "无条件转移或顺序落入",
        pos: at(b.end - 1),
        id,
        to,
        text: "",
        key: "连接控制流边",
      }),
    ),
  );
  const slotList = (v: number[]) => v.map((x) => r.names[x]).join(", ") || "∅";
  const deltas = r.before
    .flatMap((b, id) => b.history.map((d) => ({ id, d })))
    .sort((a, b) => a.d.round - b.d.round || b.id - a.id);
  deltas.forEach(({ id, d }) =>
    stage[5].push({
      kind: "flow",
      id,
      title: "第 " + d.round + " 轮 · BB" + id,
      note: "活跃变量从后继向前传播",
      text: "IN 新增　" + slotList(d.in) + "\nOUT 新增　" + slotList(d.out),
      pos: at(r.before[id].begin),
      key: "数据流传播",
    }),
  );
  const visit = (id: number) => {
    const b = r.ssa.blocks[id],
      block = r.before[id];
    stage[5].push({
      kind: "dom",
      title: "支配树 · BB" + id,
      id,
      pos: at(block.begin),
      note: b.idom < 0 ? "函数入口" : "直接支配节点为 BB" + b.idom,
      text: "支配边界　" + (b.frontier.map((i) => "BB" + i).join(", ") || "∅"),
    });
    for (const phi of b.phis) {
      const text =
        phi.dst.name +
        " = φ(" +
        phi.inputs
          .map((x) => (x.pred < 0 ? "入口" : "BB" + x.pred) + " → " + x.name)
          .join(", ") +
        ")";
      stage[5].push({
        kind: "phi",
        title: "插入 φ · BB" + id,
        note: "汇合来自不同前驱的活跃变量版本",
        text,
        id,
        pos: at(block.begin),
        key: "插入 φ",
      });
    }
    for (let j = block.begin; j < block.end; j++) {
      const row = r.ssa.rows[j];
      if (row)
        stage[5].push({
          kind: "ssa",
          title: "重命名 · BB" + id,
          note: r.raw[j].text,
          text: row.text,
          id,
          pos: at(j),
          key: "SSA 重命名",
        });
    }
    b.children.forEach(visit);
  };
  r.ssa.blocks.forEach((b, i) => {
    if (b.reachable && b.idom < 0) visit(i);
  });
  if (r.optimize)
    for (const pass of r.stages)
      if (pass.enabled) {
        stage[5].push({
          kind: "rule",
          id: pass.pass,
          title: pass.title,
          note: pass.changes.length + " 处改写",
          text: pass.before + " → " + pass.after + " 条 TAC",
          pos: at(pass.changes[0]?.origin || 0),
          key: pass.title,
        });
        for (const c of pass.changes)
          stage[5].push({
            kind: "change",
            title: pass.title,
            note: c.reason,
            text: c.before + "\n→ " + (c.after || "删除"),
            id: c.origin,
            pos: at(c.origin),
          });
      }
  const patches = events.filter((e) => e[0] === "patch");
  const pending = new Map(patches.map((e) => [e[6], e[5]]));
  const ir = r.optimize ? r.optimized : r.raw;
  r.preCode.forEach((ins, id) => {
    const label = pending.get(id),
      title = label ? ins.text.split(" ")[0] + " " + label : ins.text;
    stage[6].push({
      kind: "ins",
      title: "PC " + id + " · " + title,
      text: title,
      note:
        ins.ir < 0
          ? "追加程序结束指令"
          : "TAC #" + ins.ir + "　" + ir[ins.ir]?.text,
      id,
      pos: ins.pos,
      key: ins.ir !== latest ? "翻译 TAC" : undefined,
    });
    latest = ins.ir;
  });
  for (const e of patches) {
    const id = e[6],
      ins = r.preCode[id];
    stage[6].push({
      kind: "patch",
      title: "回填 PC " + id,
      note: e[5] + " → PC " + ins.text.split(" ")[1] + "　·　窥孔优化前的地址",
      text: ins.text,
      id,
      pos: ins.pos,
      key: "跳转回填",
    });
  }
  if (r.eliminated.length)
    stage[6].push({
      kind: "final",
      title: "重排目标地址",
      note: "窥孔优化消去 " + r.eliminated.length + " 对存取，重新映射跳转地址",
      text: "",
      id: -1,
      pos: r.code[0].pos,
      key: "最终字节码",
    });
  for (let i = 0; i < stage.length; i++)
    if (!stage[i].length)
      stage[i].push({
        kind: "none",
        id: -1,
        title: names[i],
        text: "",
        note: "当前程序在此阶段没有可展示的事件。",
        pos: spot,
      });
  return stage;
}
function Artifact({
  stage,
  items,
  k,
  r,
  go,
}: {
  stage: number;
  items: Moment[];
  k: number;
  r: Result;
  go: Jump;
}) {
  const m = items[k],
    recent = items.slice(0, k + 1);
  if (m.kind === "none") return <div className="empty">{m.note}</div>;
  if (stage === 0) {
    const tokens = recent.filter((x) => x.kind === "token"),
      i = tokens.at(-1)?.id ?? -1;
    const word = r.tokens[i + 1],
      p = m.pos;
    const current =
      word && p.line === word.pos.line && p.col >= word.pos.col
        ? word.text.slice(0, p.endCol - word.pos.col)
        : "";
    return (
      <div className="p5Scroll artifact5">
        <div className="scanner5">
          <small>读取字符</small>
          <b key={k}>{m.kind === "token" ? "✓" : m.title.slice(3)}</b>
          <span>→</span>
          <div>
            <strong>{m.text}</strong>
            <code>{current || r.tokens[m.id]?.text || "跳过"}</code>
          </div>
        </div>
        <h4>已生成 {tokens.length} 个 Token</h4>
        <div className="tags5">
          {tokens.slice(-80).map((x) => (
            <button key={x.id} onClick={() => go(x.pos)} className="token5">
              <small>{x.text}</small>
              {r.tokens[x.id].text}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (stage === 1) {
    const stack: string[] = [],
      nodes = new Set<number>();
    for (const e of recent) {
      if (e.kind === "enter") stack.push(e.text);
      if (e.kind === "leave") stack.pop();
      if (e.kind === "node") nodes.add(e.id);
    }
    const hot = [...nodes].at(-1);
    const ast: Tile[] = [],
      byId = new Map<number, Tile>();
    r.ast.forEach((n, id) => {
      if (!nodes.has(id)) return;
      const t: Tile = {
        id,
        title: n.kind === "Declarations" ? "Decls" : n.kind,
        sub: n.text || "#" + id,
        hot: hot === id,
        next: [],
        color: hot === id ? "executing" : "returned",
      };
      ast.push(t);
      byId.set(id, t);
      byId.get(n.parent)?.next.push(id);
    });
    return (
      <>
        <div className="crumbs5">
          调用栈　{stack.slice(-6).join(" › ") || "已返回"}
          <b>
            {nodes.size} / {r.ast.length}
          </b>
        </div>
        <Diagram tiles={ast} compact choose={(i) => go(r.ast[i].pos)} />
      </>
    );
  }
  if (stage === 2) {
    const scopes: { name: string; vars: number[] }[] = [],
      funcs: string[] = [];
    for (const e of recent) {
      if (e.kind === "scope")
        scopes.push({ name: e.text + " · " + e.id, vars: [] });
      if (e.kind === "pop") scopes.pop();
      if (e.kind === "declare") scopes.at(-1)?.vars.push(e.id);
      if (e.kind === "signature") funcs.push(e.text);
    }
    return (
      <div className="p5Scroll artifact5">
        {!!funcs.length && <div>函数签名　{funcs.join(" · ")}</div>}
        {[...scopes].reverse().map((s, i) => (
          <div key={s.name + i} className="scope5">
            <h4>
              {s.name}
              <small>{i ? "外层" : "当前作用域"}</small>
            </h4>
            {!s.vars.length && <small>暂无声明</small>}
            {s.vars.map((j) => (
              <button
                key={j}
                className={
                  m.id === j && ["resolve", "declare"].includes(m.kind)
                    ? "current5"
                    : ""
                }
                onClick={() => go(r.symbols[j].pos)}
              >
                <small>槽位 {j}</small>
                <code>
                  {r.symbols[j].type}　{r.names[j]}
                </code>
                第 {r.symbols[j].pos.line} 行
              </button>
            ))}
          </div>
        ))}
        {!scopes.length && <small>作用域栈已清空</small>}
      </div>
    );
  }
  if (stage === 4) {
    const graph: Tile[] = [];
    for (const e of recent) {
      if (e.kind === "block")
        graph.push({
          id: e.id,
          title: "BB" + e.id,
          sub: r.raw[r.before[e.id].begin].text,
          next: [],
          hot: e.id === m.id,
          color: e.id === m.id ? "executing" : "ready",
        });
      if (e.kind === "edge") {
        graph[e.id].next.push(e.to!);
        if (e === m) graph[e.id].visited = [e.to!];
      }
    }
    return (
      <Diagram tiles={graph} choose={(i) => go(r.raw[r.before[i].begin].pos)} />
    );
  }
  if (stage === 5) {
    const history = recent
      .filter((x) => ["flow", "ssa", "change", "phi", "dom"].includes(x.kind))
      .slice(-9)
      .reverse();
    return (
      <div className="p5Scroll artifact5">
        <div className="ruleCard5" key={k}>
          <b>{m.title}</b>
          <pre>{m.text}</pre>
          <span>{m.note}</span>
        </div>
        {history
          .filter((x) => x !== m)
          .map((x, i) => (
            <button className="change5" key={i} onClick={() => go(x.pos)}>
              <small>{x.title}</small>
              <code>{x.text}</code>
            </button>
          ))}
      </div>
    );
  }
  const tac = stage === 3;
  const active = recent.filter((x) => x.kind === (tac ? "emit" : "ins"));
  const ir = r.optimize ? r.optimized : r.raw;
  const patches = new Set(
    recent.filter((e) => e.kind === "patch").map((e) => e.id),
  );
  const rows =
    m.kind === "final"
      ? r.code.map((i, id) => ({ id, text: i.text, pos: i.pos, kind: "final" }))
      : active;
  const from = Math.max(0, (m.kind === "patch" ? m.id + 4 : rows.length) - 50);
  return (
    <div
      className="artifact5 p5Scroll code5"
      ref={(el) => {
        if (el) {
          const a = el.querySelector<HTMLElement>(".current5");
          el.scrollTop = a
            ? a.offsetTop - el.offsetTop - el.clientHeight / 2
            : el.scrollHeight;
        }
      }}
    >
      {tac && (
        <div className="registers5">
          临时变量　
          {recent
            .filter((e) => e.kind === "temp")
            .map((e) => e.text)
            .join("　") || "—"}
          <br />
          标签　
          {recent
            .filter((e) => e.kind === "label")
            .map((e) => "L" + e.id)
            .join("　") || "—"}
        </div>
      )}
      {rows.slice(from, from + 50).map((x) => {
        const ins = m.kind === "final" ? r.code[x.id] : r.preCode[x.id];
        return (
          <button
            key={x.id}
            className={
              m.id === x.id && ["patch", "emit", "ins"].includes(m.kind)
                ? "current5"
                : ""
            }
            onClick={() => go(x.pos)}
          >
            <small>
              {tac ? "#" : "PC "}
              {x.id}
            </small>
            <code>
              {tac
                ? r.raw[x.id].text
                : patches.has(x.id) && m.kind !== "final"
                  ? ins.text
                  : x.text}
            </code>
            <small>
              {tac ? "Ln " + x.pos.line : ir[ins.ir]?.text || "结束"}
            </small>
          </button>
        );
      })}
    </div>
  );
}
export function Journey({ r, go }: { r: Result; go: Jump }) {
  const { lesson, src } = useLab();
  const [stages, load] = useState<Moment[][]>(),
    [error, fail] = useState(""),
    [stage, choose] = useState(0),
    [k, set] = useState(0),
    [play, start] = useState(false),
    [speed, rate] = useState(1);
  useEffect(() => {
    const abort = new AbortController();
    load(undefined);
    choose(0);
    set(0);
    start(false);
    lesson(abort.signal, (x) => load(timeline(r, x, src)), fail);
    return () => abort.abort();
  }, [r]);
  const items = stages?.[stage],
    m = items?.[k];
  const jumps = useMemo(() => {
    const list = new Map<string, number>();
    items?.forEach((e, i) => {
      if (e.key && !list.has(e.key)) list.set(e.key, i);
    });
    return [...list];
  }, [items]);
  function move(s: number, i: number, auto = false) {
    if (!auto) start(false);
    choose(s);
    set(i);
  }
  function advance(auto = false) {
    if (!items) return;
    if (k + 1 < items.length) move(stage, k + 1, auto);
    else if (stage < 6) move(stage + 1, 0, auto);
    else start(false);
  }
  useEffect(() => {
    if (m) go(m.pos);
    if (play) {
      const timer = setTimeout(() => advance(true), 360 / speed);
      return () => clearTimeout(timer);
    }
  }, [m, play, speed]);
  if (!items || !m || !stages)
    return <div className="empty">{error || "读取编译事件…"}</div>;
  const begin = Math.max(0, Math.min(items.length - 14, k - 5));
  return (
    <div className="p5 journey5">
      <div
        className="stageBar"
        ref={(el) => {
          if (!el || el.dataset.stage === String(stage)) return;
          el.dataset.stage = String(stage);
          const b = el.querySelector<HTMLElement>(".active");
          if (b)
            el.scrollLeft = b.offsetLeft - (el.clientWidth - b.offsetWidth) / 2;
        }}
      >
        {names.map((n, i) => (
          <button
            key={n}
            className={stage === i ? "active" : ""}
            aria-current={stage === i ? "step" : undefined}
            data-done={i < stage}
            onClick={() => move(i, 0)}
          >
            <i>{i + 1}</i>
            {n}
          </button>
        ))}
      </div>
      <div className="eventTitle">
        <div>
          <b>{m.title}</b>
          <span>{m.note}</span>
        </div>
        <button onClick={() => go(m.pos)}>
          Ln {m.pos.line} · Col {m.pos.col}
        </button>
      </div>
      <div className="journeyBody">
        <div className="artifactPane">
          <Artifact r={r} stage={stage} items={items} k={k} go={go} />
        </div>
        <div className="eventList">
          <select
            aria-label="跳到关键事件"
            value=""
            onChange={(e) => move(stage, +e.target.value)}
          >
            <option value="" disabled>
              跳到关键事件…
            </option>
            {jumps.map(([name, id]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <div
            className="p5Scroll"
            ref={(el) => {
              if (el) {
                const b = el.querySelector<HTMLElement>(".active");
                if (b && el.scrollWidth > el.clientWidth)
                  el.scrollLeft =
                    b.offsetLeft - el.offsetLeft - el.clientWidth * 0.3;
                if (b)
                  el.scrollTop =
                    b.offsetTop - el.offsetTop - el.clientHeight * 0.42;
              }
            }}
          >
            {items.slice(begin, begin + 14).map((e, j) => (
              <button
                key={begin + j}
                className={begin + j === k ? "active" : ""}
                onClick={() => move(stage, begin + j)}
              >
                <small>{begin + j + 1}</small>
                {e.title}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="actionStrip transport5">
        <button title="本阶段开头" onClick={() => move(stage, 0)}>
          <SkipBack />
        </button>
        <button
          title="上一个编译事件"
          disabled={!stage && !k}
          onClick={() =>
            k
              ? move(stage, k - 1)
              : move(stage - 1, stages[stage - 1].length - 1)
          }
        >
          <ChevronLeft />
        </button>
        <button
          className="primary5"
          data-playback=""
          aria-pressed={play}
          title={play ? "暂停动画" : "播放编译动画"}
          onClick={() => {
            if (!play && stage === 6 && k + 1 === items.length) move(0, 0);
            start(!play);
          }}
        >
          {play ? <Pause /> : <Play />}
          {play ? "暂停" : "播放"}
        </button>
        <button
          title="下一个编译事件"
          disabled={stage === 6 && k === items.length - 1}
          onClick={() => advance()}
        >
          <ChevronRight />
        </button>
        <button
          title="本阶段结束"
          onClick={() => move(stage, items.length - 1)}
        >
          <SkipForward />
        </button>
        <Timeline
          offset={1}
          aria-label="编译事件进度"
          min={0}
          max={items.length - 1}
          value={k}
          onChange={(e) => move(stage, +e.target.value)}
        />
        <small>
          {k + 1} / {items.length}
        </small>
        <select
          aria-label="编译动画倍速"
          value={speed}
          onChange={(e) => rate(+e.target.value)}
        >
          {[0.5, 1, 2, 4, 8].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

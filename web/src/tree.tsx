import { Timeline } from "./Timeline";
import { useState, useEffect, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Pause,
  Play,
} from "lucide-react";
import { useLab } from "./lab";
import { usePlayback } from "./playback";
import { Diagram, type Tile } from "./network5";
import type { Result, VM, Jump } from "./types";
function FollowCode({ r, pc, go }: { r: Result; pc: number; go: Jump }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current
      ?.querySelector(".current5")
      ?.scrollIntoView({ block: "nearest" });
  }, [pc]);
  return (
    <div className="p5Scroll code5" ref={ref}>
      {r.code.map((i, j) => (
        <button
          key={j}
          className={pc === j ? "current5" : ""}
          onClick={() => go(i.pos)}
        >
          <small>PC {j}</small>
          <code>{i.text}</code>
          <small>第 {i.pos.line} 行</small>
        </button>
      ))}
    </div>
  );
}
export function CallTree({ r, go }: { r: Result; go: Jump }) {
  const { live, state: s, act, busy } = useLab(),
    { main } = usePlayback();
  const [panel, setPanel] = useState(
      (live ? r.ssa.effects.some((f) => f.recursive) : r.functions.length)
        ? 0
        : 1,
    ),
    [picked, pick] = useState(-1),
    [beyond, setBeyond] = useState<number>();
  const remembered = useRef<VM["frames"]>([]);
  const frames = live ? s?.frames : r.vm?.frames;
  useEffect(() => {
    if (!live || !s?.high) remembered.current = [];
    else if (s.steps === s.high || s.frames.length > remembered.current.length)
      remembered.current = s.frames;
  }, [s, live]);
  useEffect(() => {
    pick(-1);
    setBeyond((n) =>
      n !== undefined &&
      main.step === Math.max(0, Math.min(n - 1, (r.vm?.trace.length ?? 1) - 1))
        ? n
        : undefined,
    );
  }, [main.step, s?.steps, r]);
  if (live ? !s : !r.vm)
    return (
      <div className="empty">
        {live ? "正在连接调试器…" : "点运行生成调用记录"}
      </div>
    );
  const vm = r.vm;
  const t = live ? s!.steps : (beyond ?? main.step + 1);
  const path =
    live && remembered.current.length > (frames?.length || 0) && s?.high
      ? remembered.current
      : frames!;
  const pc = live ? s!.pc : (vm?.trace[main.step]?.pc ?? 0);
  const block = r.code[pc]?.block;
  const cfg = r.optimize ? r.after : r.before;
  const ir = r.optimize ? r.optimized : r.raw;
  const end = live ? s!.done : t >= vm!.steps;
  const failed = end && !!(live ? s!.error : vm!.error);
  const counts = new Map<string, number>();
  const signature = (i: number) =>
    path[i].fn + "(" + path[i].args.join(",") + ")";
  const pure = (i: number) => {
    const f = r.ssa.effects[path[i].fn];
    return (
      f &&
      !f.io &&
      !f.reads.length &&
      !f.writes.length &&
      !f.readsArgs.length &&
      !f.writesArgs.length &&
      !r.functions[path[i].fn].types.some((t) => t.endsWith("[]"))
    );
  };
  let current = 0,
    duplicates = 0;
  const instants = new Set<number>([0, live ? s!.high : vm!.steps]);
  for (let i = 1; i < path.length; i++) {
    const f = path[i];
    instants.add(f.start + 1);
    if (f.end >= 0) instants.add(f.end + 1);
    if (f.start < t && (f.end < 0 || f.end >= t)) current = i;
    if (pure(i)) {
      const key = signature(i);
      const n = counts.get(key) || 0;
      if (n > 0) duplicates++;
      counts.set(key, n + 1);
    }
  }
  const seek = (n: number) => {
    if (live) {
      if (!busy) act("seek", n);
      return;
    }
    main.setPlay(false);
    const step = Math.max(0, n - 1);
    main.setStep(Math.max(0, Math.min(step, vm!.trace.length - 1)));
    setBeyond(n > vm!.trace.length || !n ? n : undefined);
  };
  const name = (i: number) => {
    const f = path[i];
    if (!i) return "入口";
    const fn = r.functions[f.fn];
    return (
      fn.name +
      "(" +
      f.args
        .map((v, j) =>
          fn.types[j] === "bool"
            ? String(!!v)
            : fn.types[j]?.endsWith("[]")
              ? "&" + r.names[v % r.slotCount]
              : v,
        )
        .join(", ") +
      ")"
    );
  };
  const tiles: Tile[] = path.map((f, i) => {
    const n = pure(i) ? counts.get(signature(i)) : 0;
    const done = i ? f.end >= 0 && f.end < t : end && !failed;
    const state =
      i && f.start >= t
        ? "pending"
        : done
          ? "returned"
          : failed
            ? "exception"
            : i === current
              ? "executing"
              : "waiting";
    const result =
      !i || r.functions[f.fn].type === "void"
        ? "已返回"
        : "= " +
          (r.functions[f.fn].type === "bool" ? String(!!f.result) : f.result);
    return {
      id: i,
      title: name(i),
      next: [],
      color: state,
      sub: done
        ? result
        : state === "pending"
          ? "尚未进入"
          : state === "executing"
            ? "正在执行"
            : failed
              ? "执行异常"
              : "等待返回",
      hot: i === (picked < 0 ? current : picked),
      badge: n && n > 1 ? "×" + n : undefined,
    };
  });
  for (let i = 1; i < tiles.length; i++) tiles[path[i].parent].next.push(i);
  const id = picked < 0 || picked >= path.length ? current : picked;
  const f = path[id];
  const moments = [...instants].sort((a, b) => a - b);
  const prior = moments.filter((n) => n < t).at(-1),
    next = moments.find((n) => n > t);
  const graph: Tile[] = cfg.map((b, i) => ({
    id: i,
    title: "BB" + i + " · " + (live ? s!.hits[i] : r.vm!.blockHits[i]) + " 次",
    sub:
      ir.slice(b.begin, b.end).find((x) => !x.text.startsWith("Label "))
        ?.text ??
      ir[b.begin]?.text ??
      "",
    next: b.next,
    hot: block === i,
    color: block === i ? "executing" : "ready",
    visited: b.next.filter((_, j) =>
      live ? s!.edges[i][j] : r.vm!.edgeHits[i][j],
    ),
  }));
  return (
    <div className="p5 calls5">
      <div className="actionStrip">
        {["调用树", "CFG", "指令"].map((label, i) => (
          <button
            key={label}
            className={panel === i ? "active" : ""}
            onClick={() => setPanel(i)}
          >
            {label}
          </button>
        ))}
        <div className="spacer" />
        <small>
          {live ? "实时" : "回放"} · 第 {t} 步
        </small>
      </div>
      {!live && t > vm!.trace.length && (
        <div className="summary5">
          调用树显示第 {t} 步，指令回放已到记录末尾。
        </div>
      )}
      {panel === 0 ? (
        <>
          {tiles.length > 1 ? (
            <>
              <div className="summary5">
                <span>
                  调用 <b>{tiles.length - 1}</b> 次
                </span>
                <span>
                  重复计算 <b>{duplicates}</b> 次
                </span>
                <small>× 为同参总次数</small>
              </div>
              <Diagram
                tiles={tiles[0].next.length === 1 ? tiles.slice(1) : tiles}
                compact
                choose={(i) => {
                  pick(i);
                  if (i) go(r.code[path[i].pc].pos);
                }}
              />
              <div className="callInfo">
                <b>
                  #{id}　{name(id)}　{tiles[id].sub}
                </b>
                {!!id && (
                  <button disabled={busy} onClick={() => seek(f.start + 1)}>
                    进入 · {f.start + 1}
                  </button>
                )}
                {f.end >= 0 && (
                  <button disabled={busy} onClick={() => seek(f.end + 1)}>
                    返回 · {f.end + 1}
                  </button>
                )}
              </div>
              <div className="states5">
                {["已返回", "执行中", "等待", "未进入", "异常"].map(
                  (label, i) => (
                    <span
                      key={label}
                      className={
                        [
                          "returned",
                          "executing",
                          "waiting",
                          "pending",
                          "exception",
                        ][i]
                      }
                    >
                      {label}
                    </span>
                  ),
                )}
              </div>
            </>
          ) : (
            <div className="empty">
              {live
                ? "执行到 CALL 后，调用树会从这里展开。"
                : "当前执行没有函数调用。可选第 20 个示例，或关闭内联。"}
            </div>
          )}
        </>
      ) : panel === 1 ? (
        <>
          <div className="summary5">
            PC {pc}　{r.code[pc]?.text}{" "}
            <small>
              {live ? "绿色连线表示已走过的边" : "显示全程计数及经过的边"}
            </small>
          </div>
          <Diagram tiles={graph} choose={(i) => go(ir[cfg[i].begin].pos)} />
        </>
      ) : (
        <FollowCode r={r} pc={pc} go={go} />
      )}
      {!live && (
        <div className="actionStrip">
          <button
            title="上一次调用或返回"
            disabled={prior === undefined}
            onClick={() => seek(prior!)}
          >
            <ChevronLeft />
          </button>
          <button
            title="播放调用过程"
            data-playback=""
            aria-pressed={main.play}
            onClick={() => {
              setBeyond(undefined);
              if (main.step >= vm!.trace.length - 1) main.setStep(0);
              main.setSpeed(4);
              main.setPlay(!main.play);
            }}
          >
            {main.play ? <Pause /> : <Play />}
          </button>
          <Timeline
            min="0"
            max={vm!.steps}
            value={t}
            aria-label="调用树进度"
            onChange={(e) => seek(+e.target.value)}
          />
          <button
            title="下一次调用或返回"
            disabled={next === undefined}
            onClick={() => seek(next!)}
          >
            <ChevronRight />
          </button>
          <button title="展开全部返回值" onClick={() => seek(vm!.steps)}>
            <ChevronsRight />
          </button>
        </div>
      )}
    </div>
  );
}

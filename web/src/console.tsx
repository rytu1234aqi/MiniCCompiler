import { memo, useMemo, useState, useEffect, useRef } from "react";
import {
  Terminal,
  CheckCircle2,
  AlertCircle,
  Download,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { DiagnosticLesson } from "./remedy";
import { stageName } from "./terminology";
import { Values } from "./views";
import type { Diagnostic, Result, Jump } from "./types";
import { usePlayback } from "./playback";
import { useMemory } from "./memory";
import { arrayLabel } from "./types";
import { fixLabel } from "./editor";

const Cell = memo(function Cell({
  label,
  value,
  changed,
}: {
  label: string;
  value: string | number;
  changed: boolean;
}) {
  return (
    <code className={changed ? "lit" : undefined}>
      {label} <b>{value}</b>
    </code>
  );
});
function Inspector({ r, stack }: { r: Result; stack: boolean }) {
  const { main: primary, alt, debug, heat } = usePlayback();
  const comparison = heat !== undefined && heat === r.alt?.vm && !debug;
  const main = comparison ? alt : primary;
  const vm = comparison ? heat : r.vm!;
  const { label, visible } = useMemory(r, vm, main.step);
  const t = vm.trace[main.step];
  const replay = !!t && (debug || vm === heat);
  const values = stack
    ? replay
      ? t.stack
      : (vm.trace.at(-1)?.stack ?? [])
    : replay
      ? r.names.map((_, i) => label(i))
      : vm.memory.map((v, i) =>
          r.symbols[i]?.length && r.owners[i] < 0
            ? arrayLabel(r.symbols[i], vm.arrays[i])
            : v,
        );
  return (
    <div className="inspectRow">
      <small>
        {replay
          ? (comparison ? "对照版 · " : "") + "第 " + (main.step + 1) + " 步"
          : stack && vm.trace.length < vm.steps
            ? "回放末步"
            : "最终状态"}
      </small>
      {values.map(
        (v, i) =>
          (stack || (replay ? visible(i) : r.owners[i] < 0)) && (
            <Cell
              key={i}
              label={stack ? "[" + i + "]" : r.names[i]}
              value={v}
              changed={!stack && replay && t.slot === i}
            />
          ),
      )}
      {!values.length && <small>{stack ? "空栈" : "无变量"}</small>}
    </div>
  );
}
export function OutputDock({
  src,
  r,
  time,
  busy,
  issues,
  fault,
  go,
  fix,
  show,
  download,
}: {
  src: string;
  r?: Result;
  time: string;
  busy: boolean;
  issues: Diagnostic[];
  fault: string;
  go: Jump;
  fix: (e: Diagnostic) => void;
  show: boolean;
  download: (text: string) => void;
}) {
  const [help, explain] = useState<Diagnostic>();
  useEffect(() => explain(undefined), [r, show]);
  const vm = r?.vm,
    bad = !!(issues.length || fault),
    lines = vm?.output ?? [];
  const [tab, setTab] = useState(0),
    [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setTab(bad ? 5 : 0);
  }, [r, bad, show]);
  const current = show ? (bad ? 5 : 0) : tab;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLButtonElement>(".selected");
    if (
      tab &&
      strip.current &&
      strip.current.scrollWidth > strip.current.clientWidth
    )
      tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, show]);
  const notes = r?.warnings ?? [],
    warnings = notes.filter((e) => e.severity === "warning").length;
  const all = issues.concat(notes);
  const text = useMemo(() => vm?.output.join("\n") ?? "", [vm]);
  const labels = [
    "运行结果",
    "程序输出",
    "变量内存",
    "操作数栈",
    "编译统计",
    "诊断",
  ];
  return (
    <section className={"console" + (expanded && !show ? " expanded" : "")}>
      <div className="consoleHead">
        <Terminal />
        {show ? (
          "最终结果"
        ) : (
          <div
            className="dockTabs"
            role="group"
            aria-label="控制台视图"
            ref={strip}
          >
            {labels.map((s, i) => (
              <button
                key={s}
                className={current === i ? "selected" : ""}
                aria-pressed={current === i}
                onClick={() => setTab(i)}
              >
                {s}
                {i === 1 && !!lines.length ? " " + lines.length : ""}
                {i === 5 && notes.length > 0 && (
                  <small
                    className={"noteCount" + (warnings ? "" : " infoNotes")}
                    title={
                      warnings ? "建议检查这些警告" : "仅供参考，不影响执行"
                    }
                  >
                    {warnings > 0 && warnings + " 警告 "}
                    {notes.length > warnings &&
                      notes.length - warnings + " 提示"}
                  </small>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="spacer" />
        {r && !bad && (
          <span className="ok" role="status">
            <CheckCircle2 />
            {vm ? "执行成功" : "编译通过"}
          </span>
        )}
        {bad && (
          <span className="bad" role="status">
            <AlertCircle />
            诊断 {issues.length || 1}
          </span>
        )}
        {vm && (
          <small title="本次运行中虚拟机实际执行的指令数">
            {vm.steps} 条指令
          </small>
        )}
        {!busy && time && (
          <small title="工作线程处理耗时，含编译、结果解析及本次请求的执行与对照，不含加载、通信和界面绘制。">
            处理 {time} ms
          </small>
        )}
        {!show && (
          <button
            title={expanded ? "收起控制台" : "展开控制台"}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDown /> : <ChevronUp />}
          </button>
        )}
      </div>
      {current === 5 ? (
        fault ? (
          <p className="bad">{fault}</p>
        ) : all.length ? (
          <div className="issues">
            {all.map((e, i) => (
              <div
                key={i}
                data-stage={e.stage}
                className={e.severity ?? "error"}
              >
                <button
                  title="定位源码并查看讲解"
                  onClick={() => {
                    go(e.pos);
                    explain(e);
                  }}
                >
                  <strong>{e.code}</strong>
                  {e.severity === "warning"
                    ? "警告"
                    : e.severity === "info"
                      ? "提示"
                      : stageName(e.stage)}{" "}
                  · {e.pos.line}:{e.pos.col}　{e.message}
                </button>
                {e.related && (
                  <button className="remedy" onClick={() => go(e.related!)}>
                    首次声明
                  </button>
                )}
                {!show && e.fix && (
                  <button className="remedy" onClick={() => fix(e)}>
                    {fixLabel(e)}
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p>暂无诊断</p>
        )
      ) : current === 4 && r ? (
        <div className="inspectRow">
          {Object.entries({
            Token: r.tokens.length,
            "AST 节点": r.ast.length,
            符号: r.symbols.length,
            基本块: (r.optimize ? r.after : r.before).length,
            TAC: (r.optimize ? r.optimized : r.raw).length,
            指令: r.code.length,
            操作数栈上限: r.maxStack,
            函数: r.functions.length,
            调用次数: vm?.calls ?? "—",
            最深调用: vm?.depth ?? "—",
          }).map(([s, n]) => (
            <code key={s} title={s === "TAC" ? "三地址码指令数" : undefined}>
              {s} <b>{n}</b>
            </code>
          ))}
        </div>
      ) : vm && r ? (
        current === 0 ? (
          <div className="outSummary">
            {lines.length > 0 && (
              <button
                disabled={show}
                className="sampleOut"
                onClick={() => setTab(1)}
                title="查看完整输出"
              >
                <Terminal />
                {lines.slice(0, 6).join("  ")}
                {lines.length > 6 ? " …" : ""}
              </button>
            )}
            <Values r={r} />
          </div>
        ) : current === 1 ? (
          <div className="stdout">
            {lines.length ? (
              <>
                <pre>{text}</pre>
                <button
                  title="下载程序输出"
                  onClick={() => download(text + "\n")}
                >
                  <Download />
                </button>
              </>
            ) : (
              <p>程序未执行 print()</p>
            )}
          </div>
        ) : (
          <Inspector r={r} stack={current === 3} />
        )
      ) : (
        <p role={busy ? "status" : undefined}>
          {busy
            ? "正在加载编译结果…"
            : bad
              ? "请先查看诊断"
              : "按 Ctrl + Enter 执行当前程序"}
        </p>
      )}
      {help && current === 5 && (
        <DiagnosticLesson
          item={help}
          src={src}
          close={() => explain(undefined)}
          fix={show ? undefined : fix}
          go={go}
        />
      )}
    </section>
  );
}

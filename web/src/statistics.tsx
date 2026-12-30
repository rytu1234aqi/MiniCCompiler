import { Activity } from "lucide-react";
import type { Result } from "./types";

export function Statistics({ r }: { r: Result }) {
  const c = r.comparison;
  const optimized = r.optimize ? r : r.alt;
  const raw = r.optimize ? r.alt : r;
  const savings =
    c?.status === "equal" && c.raw
      ? ((1 - c.optimized / c.raw) * 100).toFixed(1) + "%"
      : "—";
  const peak = Math.max(1, c?.raw ?? 1, c?.optimized ?? 1);
  const rows = [
    ["三地址码", r.raw.length, r.optimized.length],
    ["基本块", r.before.length, r.after.length],
    ["目标指令", raw?.code.length, optimized?.code.length],
    ["操作数栈峰值", raw?.maxStack, optimized?.maxStack],
    ["函数调用", raw?.vm?.calls, optimized?.vm?.calls],
    ["调用深度", raw?.vm?.depth, optimized?.vm?.depth],
    ...["MUL", "SHL"].map((op) => [
      op + " 执行次数",
      ...[raw, optimized].map((v) =>
        v?.vm
          ? v.code.reduce(
              (n, x, i) => n + (x.text === op ? v.vm!.hits[i] : 0),
              0,
            )
          : undefined,
      ),
    ]),
    ["输出行数", raw?.vm?.output.length, optimized?.vm?.output.length],
  ];
  return (
    <div className="stats scroll">
      <div className="statsTitle">
        <Activity />
        动态执行步数{" "}
        <strong>
          {c?.status === "trap"
            ? "异常一致"
            : c?.equal
              ? "结果一致"
              : c?.equal === false
                ? "结果不同"
                : c
                  ? "达到执行上限"
                  : "尚未运行"}
        </strong>
      </div>
      <div className="delta">
        <b>{savings}</b> 指令减少比例
      </div>
      {["原始", "优化后"].map((name, i) => {
        const steps = i ? c?.optimized : c?.raw;
        return (
          <div className="meter" key={name}>
            {name}
            <span>
              <i style={{ width: (100 * (steps ?? 0)) / peak + "%" }} />
            </span>
            <strong>{steps ?? "—"}</strong>
          </div>
        );
      })}
      <div className="measure">
        <b>编译产物</b>
        <b>原始</b>
        <b>优化后</b>
      </div>
      {rows.map(([name, raw, opt]) => (
        <div className="measure" key={name}>
          {name}
          <span>{raw ?? "—"}</span>
          <span>{opt ?? "—"}</span>
        </div>
      ))}
      <h4>各阶段改动</h4>
      {[
        ...r.stages.map((s) => ({
          title: s.title,
          count: s.changes.length + " 条",
          enabled: s.enabled,
        })),
        {
          title: "窥孔优化",
          count: (optimized?.eliminated.length ?? 0) + " 对",
          enabled: !!(r.passes & 128),
        },
      ].map((x) => (
        <div className="passMeasure" key={x.title}>
          {x.title}
          <span>{x.enabled ? x.count : "已关闭"}</span>
        </div>
      ))}
      <p>
        {c?.detail ?? "运行后对照输出、顶层变量与异常位置。"}
        　每条动态指令按实际执行次数计入。
      </p>
    </div>
  );
}

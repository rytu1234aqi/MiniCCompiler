import type { Comparison } from "./types";
import { CircleCheck, CircleAlert, Minus, TriangleAlert } from "lucide-react";
export function Verification({
  result,
  compact = false,
}: {
  result: Comparison;
  compact?: boolean;
}) {
  const steps = result.stages;
  const limit = steps.some((s) => s.status === "limit");
  const bad = result.first || result.status === "different";
  const conclusion = result.first
    ? "首次异常阶段 · " + result.first
    : limit
      ? "达到执行上限，尚不能判定"
      : bad
        ? "结果有差异，逐阶段未复现"
        : compact
          ? "各阶段一致，请核对预期结果"
          : "各阶段结果一致";
  return (
    <section className={"qaVerify qaBox" + (compact ? " compact" : "")}>
      <div className="qaCap">
        <strong className={bad ? "qaFail" : limit ? "" : "qaPass"}>
          {conclusion}
        </strong>
        <span>
          {steps.filter((s) => s.status !== "skipped").length} / {steps.length}{" "}
          项已检查
        </span>
      </div>
      <div className="qaTrack qaLegend">
        <span>优化阶段</span>
        <span>对照结论</span>
        <span>执行结果</span>
        <span>VM 步数</span>
        <span>RV32 步数</span>
      </div>
      {steps.map((s) => {
        const skip = s.status === "skipped",
          diff = s.status === "different",
          limited = s.status === "limit";
        const Icon = skip
          ? Minus
          : diff
            ? CircleAlert
            : limited
              ? TriangleAlert
              : CircleCheck;
        return (
          <div className={"qaTrack " + s.status} key={s.pass} title={s.detail}>
            <span>{s.title}</span>
            <b>
              <Icon />
              {skip
                ? "未检查"
                : limited
                  ? "执行受限"
                  : diff
                    ? "首次异常"
                    : s.pass === 0
                      ? s.status === "trap"
                        ? "异常基准"
                        : "正常"
                      : s.status === "trap"
                        ? "异常一致"
                        : "一致"}
            </b>
            <code>
              {s.observed || "—"}
              {diff && <small>{s.detail}</small>}
            </code>
            <code>{skip ? "—" : s.steps}</code>
            <code>{skip ? "—" : s.rvSteps}</code>
          </div>
        );
      })}
    </section>
  );
}

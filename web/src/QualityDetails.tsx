import { Download } from "lucide-react";
import { astDepth, type Audit, type Check } from "./quality";
import { Verification } from "./Verification";
export function save(name: string, s: Blob | string) {
  const el = document.createElement("a");
  el.href = URL.createObjectURL(
    typeof s === "string"
      ? new Blob([s], { type: "text/plain;charset=utf-8" })
      : s,
  );
  el.download = name;
  el.click();
  setTimeout(() => URL.revokeObjectURL(el.href), 3000);
}
export function Ribbon({
  values,
}: {
  values: [string, string | number, string][];
}) {
  return (
    <div className="qaRibbon">
      {values.map(([title, n, desc]) => (
        <div key={title}>
          <small>{title}</small>
          <strong>{n}</strong>
          <span>{desc}</span>
        </div>
      ))}
    </div>
  );
}
const fixed = (n: number) => (n > 0 ? n.toFixed(1) : "≈ 0");
export function Profile({ a }: { a: Audit & { count?: number } }) {
  const p = a.profile;
  if (!p)
    return (
      <div className="qaInfo">
        请先处理源码诊断。{a.errors[0]?.code}　{a.errors[0]?.message}
      </div>
    );
  const l = p.raw,
    o = p.optimized;
  const rows: [string, number, string][] = [
    ["词法分析", p.lex, a.tokens.length + " 个 Token"],
    ["语法分析", p.parse, a.ast.length + " 个节点 · 树深 " + astDepth(a)],
    ["语义分析", p.semantic, p.scopes + " 个作用域"],
    ["中间代码", p.ir, a.raw.length + " 条 TAC"],
    ["CFG 与 SSA", p.analysis, a.before.length + " 个基本块"],
    ["优化", p.optimize, a.optimized.length + " 条 TAC"],
    ["VM 代码生成", o.codeUs, o.instructions + " 条指令"],
    ["RV32IM 生成", o.rvCodeUs, o.rvSize + " 条指令"],
    ["VM 执行", o.vmUs, o.steps + " 步"],
    ["RV32IM 执行", o.rvRunUs, o.rvSteps + " 步"],
  ];
  const total = rows.slice(0, 8).reduce((n, row) => n + row[1], 0),
    max = Math.max(...rows.map((x) => x[1]), 1);
  const metrics = [
    ["VM 静态指令", l.instructions, o.instructions],
    ["VM 执行步数", l.steps, o.steps],
    ["VM 数据峰值 · B", l.peakBytes, o.peakBytes],
    ["最深调用", l.depth, o.depth],
    ["RV32IM 静态指令", l.rvSize, o.rvSize],
    ["RV32IM 执行步数", l.rvSteps, o.rvSteps],
    ["分配寄存器", l.registers, o.registers],
    ["溢出区间", l.spills, o.spills],
    ["RV32IM 读写", l.rvLoads + l.rvStores, o.rvLoads + o.rvStores],
  ];
  const steps = a.stages.map((s, i) => ({
    name: s.title,
    on: s.enabled,
    t: p.passes[i],
    before: s.before,
    after: s.after,
    n: s.changes.length,
  }));
  steps.push({
    name: "字节码窥孔",
    on: !!(a.passes & 128),
    t: o.peepholeUs,
    before: a.preCode.length,
    after: a.code.length,
    n: a.eliminated.length,
  });
  const saved = l.steps - o.steps;
  return (
    <div className="qaProfile">
      <Ribbon
        values={[
          ["双目标编译", fixed(total) + " μs", a.count + " 次均值 · 共用前端"],
          [
            "VM 执行步数",
            o.steps,
            saved >= 0 ? "减少 " + saved + " 步" : "增加 " + -saved + " 步",
          ],
          ["VM 数据峰值", o.peakBytes + " B", "最深调用 " + o.depth + " 层"],
          [
            "RV32IM 分配",
            o.registers + " / " + o.budget,
            o.spills + " 个溢出区间",
          ],
        ]}
      />
      <div className="qaPair">
        <div className="qaBox">
          <div className="qaCap">
            <strong>编译与执行耗时</strong>
            <span>μs · 优化后</span>
          </div>
          <div className="qaBars">
            {rows.map(([label, t, s], i) => (
              <div key={label}>
                <span>{label}</span>
                <i>
                  <b
                    style={{
                      width: (100 * t) / max + "%",
                      background:
                        i > 7 ? "#bd7b32" : i > 4 ? "#5785c9" : "#0a9584",
                    }}
                  />
                </i>
                <code>{fixed(t)}</code>
                <small>{s}</small>
              </div>
            ))}
          </div>
          <div className="qaNote">
            编译时间包含共用前端及优化后两种目标的生成，不含执行、序列化和界面绘制。≈
            0 表示低于浏览器计时分辨率。
          </div>
          <div className="qaCap">
            <strong>目标与执行指标</strong>
            <small>O0 → 优化后</small>
          </div>
          {metrics.map(([label, raw, next]) => (
            <div className="qaMetric" key={label}>
              {label}
              <code>{raw}</code>
              <span>→</span>
              <code>{next}</code>
            </div>
          ))}
          <div className="qaNote">
            VM 数据按每个值 4 B
            统计，包含变量槽、数组和活动操作数栈。回放记录和宿主容器另计。
          </div>
        </div>
        <div className="qaBox">
          <div className="qaCap">
            <strong>逐项优化收益</strong>
            <span>改写 {steps.reduce((sum, s) => sum + s.n, 0)} 处</span>
          </div>
          <div className="qaStep qaLegend">
            <span>阶段</span>
            <span>耗时 μs</span>
            <span>条数变化</span>
            <span>改写</span>
          </div>
          {steps.map((s) => (
            <div className={"qaStep" + (s.on ? "" : " muted")} key={s.name}>
              <span>{s.name}</span>
              <code>{s.on ? fixed(s.t) : "关闭"}</code>
              <code>
                {s.before} → {s.after}
              </code>
              <code>{s.n}</code>
            </div>
          ))}
          <div className="qaNote">
            每项耗时包含改写记录和结构检查。最后一行统计字节码和消除的指令对，已计入
            VM 代码生成。其余行统计 TAC。内联可增加静态条数。
          </div>
          <div className="qaCap">
            <strong>执行结果</strong>
          </div>
          <div className="qaNote">
            优化前后 · {a.comparison?.detail}
            <br />
            O0 双后端 · {l.detail}
            <br />
            优化后双后端 · {o.detail}
          </div>
          <button
            className="qaFile"
            onClick={() =>
              save("MiniC-性能分析.json", JSON.stringify(a, null, 2))
            }
          >
            <Download />
            下载性能数据
          </button>
        </div>
      </div>
    </div>
  );
}
export function Preview({ c }: { c: Check }) {
  return (
    <>
      <div className="qaCap">
        <strong>{c.name}</strong>
        <span>{c.group}</span>
      </div>
      <div className="qaSummary">
        <b className={c.id ? "qaFail" : ""}>{c.detail || "等待运行"}</b>
        <div>
          预期
          {c.expected.error
            ? "诊断 " + c.expected.error
            : c.expected.out
              ? "输出 " + c.expected.out
              : "无打印输出"}{" "}
          {c.expected.vars &&
            Object.entries(c.expected.vars).map(([k, v]) => (
              <span key={k}>
                {" · "}
                {k} = {JSON.stringify(v)}
              </span>
            ))}
        </div>
        {c.detail && (
          <div>
            配置{" "}
            {c.mask === 255
              ? "O2"
              : c.mask === 65535
                ? "O3"
                : c.mask === 115
                  ? "O1"
                  : "掩码 " + c.mask}
            {" · "}可分配寄存器 {c.budget}　{c.ms.toFixed(2)} ms
          </div>
        )}
        {c.optimized != null && (
          <div>
            VM {c.raw} → {c.optimized} 步　RV32IM {c.rv} 步
          </div>
        )}
      </div>
      {c.comparison && <Verification result={c.comparison} compact />}
      {c.smaller != null && (
        <>
          <div className="qaCap">
            <strong>自动缩减</strong>
            <span>
              {c.tries} 次尝试 · {c.src.length} → {c.smaller.length} 字符
            </span>
          </div>
          <pre>{c.smaller}</pre>
          <button
            className="qaFile"
            onClick={() => save("reduced.mc", c.smaller!)}
          >
            <Download />
            下载缩减用例
          </button>
        </>
      )}
      <div className="qaCap">
        <strong>测试源码</strong>
        <button title="下载本例源码" onClick={() => save("case.mc", c.src)}>
          <Download />
        </button>
      </div>
      <pre>{c.src}</pre>
    </>
  );
}

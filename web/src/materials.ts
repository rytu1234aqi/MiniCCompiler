import dagre from "@dagrejs/dagre";
import type { Audit, Check, Summary } from "./quality";
import { archive } from "./archive";
import { display, typeLabel } from "./types";
import version from "../../VERSION?raw";
const esc = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const page = (title: string, date: string, body: string) => `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · MiniC Studio</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:36px 4%;max-width:1220px;color:#18344b;font:15px/1.7 "Segoe UI","Microsoft YaHei",sans-serif}
header{display:flex;justify-content:space-between;flex-wrap:wrap;color:#087368;font-weight:bold;border-bottom:2px solid #0e8075;padding-bottom:13px}
h1{font-size:29px;margin:24px 0 8px}h2{font-size:19px;margin-top:28px}p{color:#4c6177}a{color:#126194}section{overflow:auto}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:9px;border-bottom:1px solid #dfe7ee;overflow-wrap:anywhere}
th{background:#edf3fa;font-weight:600}tbody tr:nth-child(even){background:#f7fafc}strong{color:#036d5d}b{color:#b44022}
details{padding:10px 0;border-bottom:1px solid #dde6ec}summary{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:18px;background:#f1f6fa}footer{margin-top:36px;padding-top:10px;border-top:1px solid #d9e3ee;color:#526e84}
@media print{body{padding:0;font-size:10pt}table{font-size:9pt}td,th{padding:4pt}section{overflow:visible}tr,h2{break-inside:avoid}h2{break-after:avoid}thead{display:table-header-group}}
</style><header><span>MiniC Studio · v${esc(version.trim())}</span><span>${esc(date)}</span></header>
<h1>${title}</h1>${body}<footer>MiniC Studio　编译原理课程设计　·　根据本次本地运行生成</footer></html>`;
const table = (head: string[], rows: string[][]) =>
  `<section><table><thead><tr>${head.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.map((r) => "<tr>" + r.map((x) => "<td>" + x + "</td>").join("") + "</tr>").join("")}</tbody></table></section>`;
const verdict = (c: Check) => (c.id ? "<b>失败</b>" : "<strong>通过</strong>");
const level = (mask: number) =>
  mask === 65535
    ? "O3"
    : mask === 255
      ? "O2"
      : mask === 115
        ? "O1"
        : "掩码 " + mask;
export function testReport(s: Summary) {
  const bad = s.checks.filter((c) => c.id),
    good = s.checks.length - bad.length;
  const counts = Object.entries(
    s.checks.reduce<Record<string, number>>((acc, c) => {
      acc[c.group] = (acc[c.group] || 0) + 1;
      return acc;
    }, {}),
  );
  return page(
    "自动化测试报告",
    s.when,
    `<p><strong>${good} / ${s.checks.length} 通过</strong>　${bad.length} 失败　·　种子 ${s.settings.seed}　·　总用时 ${s.elapsed.toFixed(1)} ms</p>
 <p>${counts.map(([g, n]) => g + " " + n + " 项").join("　")}。每份可编译输入先比较原始与优化后的输出、错误码、错误位置和正常退出时的顶层内存，再分别检查栈式 VM 和 RV32IM。编译错误用例检查首个诊断编号。达到执行上限按未通过处理。</p>
 ${bad
   .map(
     (c) =>
       `<h2>${esc(c.name)} · ${esc(c.id)}</h2><p>${esc(c.detail)}　缩减尝试 ${c.tries || 0} 次</p><pre>${esc(c.smaller || c.src)}</pre>${
         c.comparison
           ? `<p>首次异常阶段　${esc(c.comparison.first || (c.comparison.stages.some((x) => x.status === "limit") ? "执行受限" : "未发现"))}</p>${table(
               ["阶段", "结论", "实际结果", "说明"],
               c.comparison.stages.map((x) => [
                 esc(x.title),
                 esc(x.status),
                 esc(x.observed),
                 esc(x.detail),
               ]),
             )}`
           : ""
       } `,
   )
   .join("")}
 ${table(
   [
     "用例",
     "配置 / 寄存器",
     "结果",
     "判定依据",
     "VM 步数",
     "RV 步数",
     "耗时 ms",
   ],
   s.checks.map((c) => [
     esc(c.name),
     level(c.mask) + " / " + c.budget,
     verdict(c),
     esc(c.detail),
     c.raw == null ? "—" : c.raw + " → " + c.optimized,
     String(c.rv ?? "—"),
     c.ms.toFixed(2),
   ]),
 )}
 <h2>复现输入</h2>${s.checks.map((c) => `<details><summary>${esc(c.name)} · ${esc(c.group)}</summary><p>预期 ${esc(JSON.stringify(c.expected))}　实际输出 ${esc(c.actual || "空")}　顶层值 ${esc(JSON.stringify(c.values || {}))}　诊断 ${esc(c.diagnostic || "无")}</p><pre>${esc(c.src)}</pre></details>`).join("")}`,
  );
}
function graph(r: Audit, tree: boolean, optimized = false) {
  const ir = optimized ? r.optimized : r.raw;
  const nodes = tree
    ? r.ast.map((n, i) => ({
        title: n.kind + (n.type ? " · " + n.type : ""),
        lines: n.text ? [n.text] : [],
        next: r.ast.flatMap((v, k) => (v.parent === i ? [k] : [])),
      }))
    : (optimized ? r.after : r.before).map((b, i) => ({
        title: "BB" + i,
        lines: ir
          .slice(b.begin, b.end)
          .map((x, j) => b.begin + j + "   " + x.text),
        next: b.next,
      }));
  const g = new dagre.graphlib.Graph()
    .setGraph({
      rankdir: "TB",
      ranksep: 50,
      nodesep: 20,
      marginx: 24,
      marginy: 26,
    })
    .setDefaultEdgeLabel(() => ({}));
  nodes.forEach((n, i) =>
    g.setNode(String(i), {
      width: Math.max(
        tree ? 92 : 180,
        Math.max(n.title.length, ...n.lines.map((s) => s.length)) * 9.6 + 32,
      ),
      height: 38 + n.lines.length * 21,
    }),
  );
  nodes.forEach((n, i) =>
    n.next.forEach((j) => g.setEdge(String(i), String(j))),
  );
  dagre.layout(g);
  const edges = g
    .edges()
    .map((e) => {
      const pts = g.edge(e).points,
        node = nodes[+e.v],
        branch = !tree && node.next.length === 2,
        truth = node.next[0] === +e.w;
      const color = branch ? (truth ? "#00806c" : "#c35d35") : "#758ba4",
        p = pts[Math.floor(pts.length / 2)];
      return `<polyline fill="none" stroke="${color}" stroke-width="1.6" points="${pts.map((p) => p.x + "," + p.y).join(" ")}" marker-end="url(#end)"/>${branch ? `<text x="${p.x + 6}" y="${p.y - 4}" fill="${color}">${truth ? "真" : "假"}</text>` : ""}`;
    })
    .join("");
  const cards = nodes
    .map((n, i) => {
      const { x, y, width: w, height: h } = g.node(String(i));
      return `<g transform="translate(${x - w / 2},${y - h / 2})"><rect width="${w}" height="${h}" rx="7" fill="#f0f8fa" stroke="#9bc6c8"/><text x="13" y="23" font-weight="bold" fill="#006859">${esc(n.title)}</text>${n.lines.map((s, j) => `<text x="13" y="${44 + j * 21}">${esc(s)}</text>`).join("")}</g>`;
    })
    .join("");
  const { width: w, height: h } = g.graph();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Consolas,monospace" font-size="14" fill="#183555"><title>${tree ? "抽象语法树" : optimized ? "优化后控制流图" : "原始控制流图"}</title><defs><marker id="end" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8Z" fill="#536980"/></marker></defs><rect width="100%" height="100%" fill="white"/>${edges + cards}</svg>`;
}
const textList = (rows: { text: string }[]) =>
  rows.map((x, i) => i + "\t" + x.text).join("\n") + "\n";
const path = (i: number, c: Check) =>
  (["01_算术表达式", "02_条件分支", "03_循环控制"][i] ||
    "扩展功能示例/" + c.name.replace(" · ", "_")) + "/";
function example(files: Map<string, string>, i: number, r: Audit, c: Check) {
  const dir = path(i, c),
    p = r.profile!,
    vm = r.vm!;
  const write = (name: string, s: string) => files.set(dir + name, s);
  write("源程序.mc", c.src);
  write(
    "Token序列.txt",
    "序号\t类别\t词素\t行\t列\n" +
      r.tokens
        .map((t, i) => [i, t.kind, t.text, t.pos.line, t.pos.col].join("\t"))
        .join("\n"),
  );
  write("AST.svg", graph(r, true));
  write(
    "符号表.csv",
    "\ufeff槽位,名称,类型,作用域,函数,行,列\r\n" +
      r.symbols
        .map((s) =>
          [
            s.slot,
            s.name,
            typeLabel(s),
            s.scope,
            r.functions[s.fn]?.name || "入口",
            s.pos.line,
            s.pos.col,
          ].join(","),
        )
        .join("\r\n"),
  );
  write("三地址码.txt", textList(r.raw));
  write("优化后三地址码.txt", textList(r.optimized));
  write("控制流图.svg", graph(r, false));
  write("优化后控制流图.svg", graph(r, false, true));
  write("目标代码.txt", textList(r.code));
  write("原始目标代码.txt", textList(r.alt!.code));
  write("RV32IM.s", p.optimized.assembly!);
  write(
    "执行结果.txt",
    [
      "MiniC Studio · " + c.name + " · " + level(c.mask),
      "程序输出",
      vm.output.join("\n") || "（无）",
      "顶层内存",
      ...r.symbols
        .filter((s) => !s.scope)
        .map(
          (s) =>
            r.names[s.slot] +
            " = " +
            (s.length
              ? "[" +
                vm.arrays[s.slot].map((v) => display(s, v)).join(", ") +
                "]"
              : display(s, vm.memory[s.slot])),
        ),
      "栈式 VM 步数 " + c.raw + " → " + c.optimized,
      "RV32IM 步数 " + p.raw.rvSteps + " → " + c.rv,
      "执行诊断 " + (vm.errorCode || "无"),
      "双后端对照 · " + p.optimized.detail,
      "测试 · " + (c.id ? "失败" : "通过") + " · " + c.detail,
      ...r.warnings.map((w) => w.code + "  " + w.message),
    ].join("\n"),
  );
}

export function materials(
  s: Summary,
  examples: Audit[],
  progress: (n: number) => void,
) {
  const files = new Map<string, string>();
  const rows: string[][] = [],
    steps: string[] = [];
  examples.forEach((r, i) => {
    const c = s.checks[i],
      p = r.profile;
    if (!p || !r.vm) throw Error(c.name + " 无有效编译产物，请先查看测试报告");
    example(files, i, r, c);
    const base = esc(path(i, c));
    rows.push([
      `<a href="${base}源程序.mc">${esc(c.name)}</a>`,
      level(c.mask),
      r.raw.length + " → " + r.optimized.length,
      p.raw.instructions + " → " + p.optimized.instructions,
      p.raw.steps + " → " + p.optimized.steps,
      p.raw.rvSteps + " → " + p.optimized.rvSteps,
      p.raw.peakBytes + " → " + p.optimized.peakBytes,
      verdict(c),
    ]);
    const stages = r.stages.map((t, k) => [
      esc(t.title),
      t.enabled ? p.passes[k].toFixed(1) : "关闭",
      t.before + " → " + t.after,
      String(t.changes.length),
    ]);
    stages.push([
      "字节码窥孔",
      r.passes & 128 ? p.optimized.peepholeUs.toFixed(1) : "关闭",
      r.preCode.length + " → " + r.code.length,
      String(r.eliminated.length),
    ]);
    steps.push(
      `<details><summary>${esc(c.name)} · ${level(c.mask)}</summary><p><a href="${base}AST.svg">AST</a>　<a href="${base}控制流图.svg">原始 CFG</a>　<a href="${base}优化后控制流图.svg">优化后 CFG</a>　<a href="${base}执行结果.txt">执行结果</a></p>${table(["阶段", "用时 μs", "条数", "改写 / 消除对数"], stages)}</details>`,
    );
    progress(i + 1);
  });
  files.set(
    "优化对比报告.html",
    page(
      "优化对比报告",
      s.when,
      `<p>共 ${examples.length} 份内置示例。箭头左侧为 O0，右侧为表中优化级别。每项均从同一份前端结果生成两版目标。动态步数只在同一指令集内比较。</p>
 ${table(["程序", "优化", "TAC", "VM 指令", "VM 步数", "RV 步数", "VM 峰值 B", "测试"], rows)}
 <p>峰值只计 VM 数据槽、数组和活动操作数栈。耗时为本次工作线程实测，含改写记录开销。零读数表示低于计时分辨率。窥孔阶段统计字节码，其余优化统计 TAC。</p>
 <h2>逐阶段改写与图形</h2>${steps.join("")}`,
    ),
  );
  files.set("自动化测试报告.html", testReport(s));
  files.set("测试记录.json", JSON.stringify(s, null, 2));
  files.set(
    "使用说明.txt",
    "MiniC Studio v" +
      version.trim() +
      "\n解压整个目录后打开两个 HTML 报告。\n前三个文件夹为基础验收，扩展功能示例按编号排列。\n三地址码、控制流图为优化前结果，目标代码对应报告中的优化级别。另存优化后图和原始目标代码供对照。\n所有报告均为本地实测。个人分工与报告请按实际贡献填写。",
  );
  return archive(files);
}

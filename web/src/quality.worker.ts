import {
  cases,
  evaluate,
  type Audit,
  type Sample,
  type Settings,
  type Summary,
  type Compile,
} from "./quality";
import { materials, testReport } from "./materials";
import type { Regression } from "./regression";
type Job = {
  library: Regression[];
  action: "test" | "pack" | "profile" | "verify" | "replay";
  settings: Settings;
  samples: Sample[];
  src: string;
  mask: number;
  binary?: string;
  url: string;
};
function measure(compile: Compile, source: string, mask: number) {
  const start = performance.now();
  const first = compile(source, mask, 8);
  if (!first.profile) return first;
  const p = first.profile;
  const front = [
    "lex",
    "parse",
    "semantic",
    "ir",
    "analysis",
    "optimize",
  ] as const;
  const back = ["codeUs", "peepholeUs", "vmUs", "rvCodeUs", "rvRunUs"] as const;
  // Keep short measurements readable with coarse browser timers. Limit the cost for long executions.
  let count = 1;
  while (count < 12 && performance.now() - start < 240) {
    const next = compile(source, mask, 8).profile!;
    for (const k of front) p[k] += next[k];
    for (const k of back)
      for (const v of ["raw", "optimized"] as const) p[v][k] += next[v][k];
    p.passes.forEach((_, i) => (p.passes[i] += next.passes[i]));
    count++;
  }
  for (const k of front) p[k] /= count;
  for (const k of back)
    for (const v of ["raw", "optimized"] as const) p[v][k] /= count;
  p.passes = p.passes.map((x) => x / count);
  return { ...first, count };
}
self.onmessage = async ({ data: d }: MessageEvent<Job>) => {
  try {
    const mod = await import(/* @vite-ignore */ d.url);
    const m = await mod.default(
      d.binary
        ? {
            wasmBinary: Uint8Array.from(atob(d.binary), (c) => c.charCodeAt(0)),
            locateFile: () => "",
          }
        : {},
    );
    const compile: Compile = (
      src,
      mask,
      budget,
      artifacts = false,
      inspect = false,
    ) =>
      JSON.parse(
        m.paired(
          src,
          true,
          inspect ? "verify" : artifacts ? "materials" : "audit",
          mask,
          budget,
        ),
      );
    if (d.action === "verify") {
      const x = compile(d.src, d.mask, 8, false, true);
      self.postMessage(
        x.comparison
          ? { verified: x.comparison }
          : {
              failure:
                x.errors.map((e) => e.code + " · " + e.message).join(" / ") ||
                "无法生成对照结果",
            },
      );
      return;
    }
    if (d.action === "profile") {
      self.postMessage({ measured: measure(compile, d.src, d.mask) });
      return;
    }
    const list =
        d.action === "replay" ? d.library : cases(d.samples, d.settings),
      start = performance.now();
    const report: Summary = {
      when: new Date().toLocaleString("zh-CN", { hour12: false }),
      settings: d.settings,
      elapsed: 0,
      checks: [],
    };
    const examples: Audit[] = [];
    const pack = d.action === "pack",
      total = list.length + (pack ? d.samples.length : 0);
    for (const [i, c] of list.entries()) {
      const sample = c.group === "内置示例";
      const saved = d.action === "replay" ? d.library[i] : undefined;
      const mask = saved
        ? saved.mask
        : sample
          ? i === 15
            ? 65535
            : 255
          : c.group === "自定义"
            ? d.mask
            : [115, 255, 65535][i % 3];
      const { data, check } = evaluate(
        c,
        mask,
        saved ? saved.budget : sample ? 8 : 1 + (i % 8),
        compile,
        pack && sample,
      );
      if (c.group === "随机程序")
        check.seed = saved ? saved.seed : d.settings.seed;
      if (pack && sample && data) examples.push(data);
      report.checks.push(check);
      self.postMessage({ n: i + 1, total, label: c.name, bad: !!check.id });
    }
    report.elapsed = performance.now() - start;
    if (d.action === "replay") {
      self.postMessage({ replayed: report.checks });
      return;
    }
    const html = testReport(report);
    if (pack && examples.length !== d.samples.length)
      throw Error("示例未完整生成，已停止打包");
    const zip = pack
      ? materials(report, examples, (n) =>
          self.postMessage({
            n: list.length + n,
            total,
            label: "绘制矢量图 · " + n + " / " + examples.length,
          }),
        )
      : undefined;
    self.postMessage({ report, html, zip });
  } catch (e) {
    self.postMessage({ failure: String(e) });
  }
};

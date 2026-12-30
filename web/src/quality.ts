import type { Result, Comparison } from "./types";
import { randomCases } from "./generator";
export type Target = {
  codeUs: number;
  peepholeUs: number;
  vmUs: number;
  peakBytes: number;
  instructions: number;
  steps: number;
  depth: number;
  calls: number;
  rvCodeUs: number;
  rvRunUs: number;
  rvSize: number;
  rvSteps: number;
  rvDepth: number;
  rvError: string;
  rvLoads: number;
  rvStores: number;
  registers: number;
  budget: number;
  spills: number;
  maxFrame: number;
  status: string;
  detail: string;
  assembly?: string;
};
export type Audit = Result & {
  profile?: {
    lex: number;
    parse: number;
    semantic: number;
    ir: number;
    analysis: number;
    optimize: number;
    scopes: number;
    passes: number[];
    raw: Target;
    optimized: Target;
  };
};
export type Sample = { name: string; label: string; src: string };
type Expected = {
  error?: string;
  out: string;
  vars?: Record<string, number | number[]>;
};
export type Case = {
  group: "内置示例" | "错误诊断" | "随机程序" | "自定义";
  name: string;
  src: string;
  expected: Expected;
};
export type Check = Case & {
  id: string;
  detail: string;
  ms: number;
  mask: number;
  budget: number;
  raw?: number;
  optimized?: number;
  rv?: number;
  comparison?: Comparison;
  seed?: number;
  smaller?: string;
  tries?: number;
  diagnostic?: string;
  actual?: string;
  values?: Record<string, number | number[]>;
};
export type Settings = {
  seed: number;
  count: number;
  custom?: { src: string; out: string };
};
export type Summary = {
  when: string;
  settings: Settings;
  checks: Check[];
  elapsed: number;
};
export type Compile = (
  src: string,
  mask: number,
  budget: number,
  artifacts?: boolean,
  inspect?: boolean,
) => Audit;
export const groups = ["内置示例", "错误诊断", "随机程序", "自定义"] as const;
const gold: [string, Expected["vars"]][] = [
  ["", { total: 18, valid: 1 }],
  ["", { grade: 1, passed: 1 }],
  ["", { i: 11, sum: 110 }],
  ["", { x: 4, result: 14 }],
  ["", { ok: 0, safe: 1 }],
  ["", { result: 21 }],
  ["", { sum: 55, correct: 1 }],
  ["", { result: 4, correct: 1 }],
  ["2500", { $return: 0 }],
  ["6 5 3 2 true", { count: 4 }],
  ["120", { $return: 120 }],
  ["8", { answer: 8 }],
  ["1 2 5 7 9", { data: [1, 2, 5, 7, 9] }],
  ["true false true false", { flags: [1, 0, 1, 0] }],
  ["22", { $return: 22 }],
  ["12 9 41124", { result: 41124 }],
  ["2 7", { value: 7 }],
  ["3", { score: 3 }],
  ["10100", { sum: 5050 }],
  ["5", { $return: 5 }],
  ["20 true", { $return: 20 }],
  ["78", { $return: 78 }],
  ["10 17", { values: [2, 5, 10, 17], $return: 17 }],
];
const negative = [
  ["非法字符", "int x = @;", "L101"],
  ["数字开头", "int 2a = 1;", "L102"],
  ["注释未闭合", "int a; /*", "L103"],
  ["缺少分号", "int value=2", "P201"],
  ["缺少右括号", "print(1;", "P202"],
  ["表达式缺项", "int x=;", "P204"],
  ["未声明变量", "print(missing);", "S301"],
  ["重复声明", "int x; int x;", "S302"],
  ["类型不匹配", "bool x=1;", "S303"],
  ["整数超界", "int x=2147483648;", "S304"],
  ["循环外跳转", "break;", "S305"],
  ["未定义函数", "print(absent(1));", "S313"],
  ["整数除零", "print(7); print(3/0);", "R501", "7"],
  ["取余除零", "print(2%0);", "R504"],
  ["数组越界", "int a[2]; print(a[-1]);", "R505"],
  ["递归超限", "int f(){return f();} print(f());", "R506"],
];
export function cases(samples: Sample[], s: Settings): Case[] {
  const list: Case[] = samples.map(({ label, name, src }, i) => ({
    group: "内置示例",
    name: name.slice(0, 2) + " · " + label,
    src,
    expected: { out: gold[i][0], vars: gold[i][1] },
  }));
  for (const [name, src, error, out = ""] of negative)
    list.push({ group: "错误诊断", name, src, expected: { out, error } });
  list.push(...randomCases(s.seed, s.count));
  if (s.custom)
    list.push({
      group: "自定义",
      name: "当前源码",
      src: s.custom.src,
      expected: { out: s.custom.out.trim().split(/\s+/).join(" ") },
    });
  return list;
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
function verify(x: Audit, e: Expected): [string, string] {
  const code = x.errors[0]?.code;
  if (code)
    return code === e.error
      ? ["", "命中 " + code]
      : ["compile-" + code, "编译诊断 " + code + " · " + x.errors[0].message];
  const p = x.profile,
    a = x.alt?.vm,
    b = x.vm;
  if (!p || !a || !b) return ["incomplete", "缺少运行结果"];
  for (const [key, t] of [
    ["O0", p.raw],
    ["优化后", p.optimized],
  ] as const) {
    if (t.status === "limit") return ["limit", key + " · " + t.detail];
    if (!["equal", "trap"].includes(t.status))
      return ["backend-" + key + "-" + t.detail, key + " · " + t.detail];
  }
  const verdict = x.comparison;
  if (!verdict) return ["incomplete", "缺少优化对照"];
  if (verdict.status === "limit") return ["limit", verdict.detail];
  if (verdict.status === "different")
    return [
      "differential-" +
        verdict.detail.split(" · ")[0] +
        "-" +
        a.errorCode +
        "-" +
        b.errorCode,
      verdict.detail,
    ];
  if ((e.error || "") !== b.errorCode)
    return [
      "diagnostic-" + b.errorCode,
      "预期 " +
        (e.error || "正常结束") +
        "，实际 " +
        (b.errorCode || "正常结束"),
    ];
  const out = b.output.join(" ");
  if (out !== e.out)
    return [
      "output-" + out.slice(0, 80),
      "预期输出 " + (e.out || "空") + "，实际 " + (out || "空"),
    ];
  for (const [name, want] of Object.entries(e.vars || {})) {
    const v = x.symbols.find((s) => s.scope === 0 && s.name === name);
    if (!v) return ["missing-" + name, "找不到 " + name];
    const got = v.length ? b.arrays[v.slot] : b.memory[v.slot];
    if (!same(got, want))
      return [
        "value-" + name,
        name +
          " 预期 " +
          JSON.stringify(want) +
          "，实际 " +
          JSON.stringify(got),
      ];
  }
  return [
    "",
    e.error
      ? "命中 " + e.error + "，位置和此前输出一致"
      : "预期、优化前后和双后端均一致",
  ];
}
// Delta debugging: keep the same failure signature, first by lines then tokens.
export function shrink(src: string, reproduces: (s: string) => boolean) {
  let tries = 0,
    best = src;
  for (const pieces of [
    () => best.match(/[^\n]+\n?|\n/g),
    () =>
      best.match(
        /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\w+|==|!=|<=|>=|\+\+|--|&&|\|\||\s+|./g,
      ),
  ]) {
    let parts: string[] = pieces() || [],
      n = 2;
    while (parts.length > 1 && tries < 80) {
      const width = Math.ceil(parts.length / n);
      let reduced = false;
      for (let i = 0; i < parts.length && tries < 80; i += width) {
        const next = parts.slice(0, i).concat(parts.slice(i + width)),
          s = next.join("");
        if (!s.trim()) continue;
        tries++;
        if (reproduces(s)) {
          best = s;
          parts = next;
          n = Math.max(2, n - 1);
          reduced = true;
          break;
        }
      }
      if (!reduced) {
        if (n >= parts.length) break;
        n = Math.min(parts.length, n * 2);
      }
    }
  }
  return { smaller: best, tries };
}
export function evaluate(
  c: Case,
  mask: number,
  budget: number,
  compile: Compile,
  materials = false,
) {
  const begin = performance.now();
  let data: Audit | undefined;
  const check: Check = { ...c, mask, budget, ms: 0, id: "", detail: "" };
  try {
    data = compile(c.src, mask, budget, materials);
    [check.id, check.detail] = verify(data, c.expected);
    check.raw = data.alt?.vm?.steps;
    check.optimized = data.vm?.steps;
    check.rv = data.profile?.optimized.rvSteps;
    check.actual = data.vm?.output.join(" ");
    if (data.vm && !data.vm.error) {
      check.values = Object.fromEntries(
        data.symbols
          .filter((s) => s.scope === 0)
          .map((s) => [
            data!.names[s.slot],
            s.length ? data!.vm!.arrays[s.slot] : data!.vm!.memory[s.slot],
          ]),
      );
    }
    check.diagnostic = data.errors[0]?.code || data.vm?.errorCode;
    if (check.id && data.comparison) {
      check.comparison = data.comparison.stages.length
        ? data.comparison
        : compile(c.src, mask, budget, false, true).comparison;
    }
    if (check.id && check.id !== "limit" && check.id !== "incomplete") {
      const match = (s: string) => {
        try {
          const trial = compile(s, mask, budget);
          return (
            verify(trial, c.expected)[0] === check.id &&
            (!check.comparison?.first ||
              trial.comparison?.first === check.comparison.first)
          );
        } catch {
          return false;
        }
      };
      Object.assign(check, shrink(c.src, match));
    }
  } catch (err) {
    check.id = "engine";
    check.detail = String(err);
  }
  check.ms = performance.now() - begin;
  return { data, check };
}
export function astDepth(a: Audit) {
  const depth: number[] = [];
  let max = 0;
  for (const node of a.ast) {
    const d = 1 + (depth[node.parent] || 0);
    max = Math.max(d, max);
    depth.push(d);
  }
  return max;
}

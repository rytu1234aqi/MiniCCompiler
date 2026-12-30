// One worker per request. Cancelling stale workers also discards partial VM state.
import { parentPort, workerData } from "node:worker_threads";
import { readFileSync } from "node:fs";
import init from "./runtime/studio.mjs";

const masks = { O0: 0, O1: 115, O2: 255, O3: 65535 };

function apiSource() {
  return readFileSync(new URL("./runtime/api.def", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("MC("))
    .map((line) => {
      const [, type, name, args] = line.match(
        /^MC\((int|void), (\w+), (.*)\)$/,
      );
      return (
        "\n" +
        type +
        " " +
        name +
        "(" +
        args +
        ")" +
        (type === "int" ? "{ return 0; }" : "{}")
      );
    })
    .join("");
}

async function compile({ source, mode, level }) {
  const graphics = /^\s*\/\/\s*@minic-graphics\b/.test(source);
  const lineCount = source.split(/\r?\n/).length;
  if (graphics) {
    source += apiSource();
    level = "O0";
  }
  const mod = await init();
  const op = graphics && mode === "run" ? "compile" : mode;
  const result = JSON.parse(
    mod.studioWithPasses(source, level !== "O0", op, masks[level]),
  );
  const issues = [
    ...result.errors,
    ...result.warnings.filter((w) => w.pos.line <= lineCount),
  ];
  if (result.vm?.error) {
    const { error, errorCode, pos } = result.vm;
    issues.push({ code: errorCode, message: error, pos, stage: "runtime" });
  }
  const ok = result.success && !result.vm?.error;
  const lines = [];
  if (mode !== "analyze") {
    if (result.success) {
      lines.push(
        level +
          "   |   " +
          result.code.length +
          " 条目标指令" +
          (graphics ? "   |   raylib 图形程序" : ""),
      );
      if (mode === "compile") {
        const visible = (x) => x.pos.line <= lineCount;
        lines.push(
          "",
          "三地址码",
          ...(level === "O0" ? result.raw : result.optimized)
            .filter(visible)
            .map((t) => t.text),
          "",
          "栈机指令",
          ...result.code.flatMap((t, i) =>
            visible(t) ? [String(i).padStart(4) + "    " + t.text] : [],
          ),
        );
      }
      if (result.vm) {
        const { output, memory, arrays, steps } = result.vm;
        if (output.length) lines.push("", "程序输出", ...output);
        const vars = result.symbols.filter(
          (s) => s.fn < 0 && s.scope === 0 && !s.name.startsWith("%"),
        );
        if (vars.length) lines.push("", "全局变量");
        for (const s of vars) {
          const v =
            s.length > 0
              ? JSON.stringify(arrays[s.slot])
              : s.type === "bool"
                ? !!memory[s.slot]
                : memory[s.slot];
          lines.push(s.name + " = " + v);
        }
        lines.push("", "虚拟机执行 " + steps + " 步");
      }
    }
    for (const i of issues)
      lines.push(
        i.code + "   " + i.pos.line + ":" + i.pos.col + "   " + i.message,
      );
  }
  return { graphics, ok, issues, lines };
}

compile(workerData)
  .then((value) => parentPort.postMessage(value))
  .catch((e) => parentPort.postMessage({ failure: String(e?.message || e) }));

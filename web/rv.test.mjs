import create from "./generated/wasm/studio.js";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const m = await create({
  wasmBinary: readFileSync("generated/wasm/studio.wasm"),
});
let count = 0;
for (const file of readdirSync("../examples").filter((x) =>
  x.endsWith(".mc"),
)) {
  const path = "../examples/" + file;
  const src = readFileSync(path, "utf8");
  for (const [level, mask, budget] of [
    [0, 255, 1],
    [2, 255, 2],
    [3, 65535, 8],
  ]) {
    const native = JSON.parse(
      execFileSync(
        "../build/minic",
        [path, "-O" + level, "--rv-regs=" + budget, "--compare", "--json"],
        { encoding: "utf8", maxBuffer: 32000000 },
      ),
    );
    const fromWasm = JSON.parse(m.riscv(src, level !== 0, mask, budget, true));
    assert.equal(fromWasm.comparison.status, "equal");
    assert.deepEqual(fromWasm, native.riscv, file + " O" + level);
    const regs = new Uint32Array(32);
    for (const [, rd, v] of fromWasm.run.trace) if (rd > 0) regs[rd] = v;
    if (fromWasm.run.steps === fromWasm.run.trace.length)
      assert.deepEqual([...regs], fromWasm.run.registers);
    count++;
  }
}
assert.ok(JSON.parse(m.riscv("int x=;", true, 255, 8, true)).failure);
for (const [src, error] of [
  ["print(1/0);", "R501"],
  ["print(1%0);", "R504"],
  ["int x[2];print(x[-1]);", "R505"],
  ["int rec(){return rec();}rec();", "R506"],
]) {
  const actual = JSON.parse(m.riscv(src, true, 65535, 1, true));
  assert.equal(actual.comparison.status, "trap");
  assert.equal(actual.run.errorCode, error);
}
console.log(
  count,
  "native and WASM RV32IM comparisons passed, including register replay. Four trap fixtures passed.",
);

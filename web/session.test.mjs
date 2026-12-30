import create from "./generated/wasm/studio.js";
import { readFileSync } from "node:fs";
const m = await create({
  wasmBinary: readFileSync("generated/wasm/studio.wasm"),
});
import { readdirSync } from "node:fs";
import assert from "node:assert/strict";
let count = 0;
for (const file of readdirSync("../examples").filter((f) =>
  f.endsWith(".mc"),
)) {
  for (const mask of [0, 255, 65535]) {
    const src = readFileSync("../examples/" + file, "utf8"),
      r = JSON.parse(m.studioWithPasses(src, !!mask, "run", mask || 255)),
      l = JSON.parse(m.studioWithPasses(src, !!mask, "lesson", mask || 255));
    assert.deepEqual(l.code, r.code);
    assert.equal(
      l.events.filter((e) => e[0] === "token").length,
      r.tokens.length,
    );
    assert.equal(
      l.events.filter((e) => e[0] === "node" && e[6] >= 0).length,
      r.ast.length,
    );
    assert.equal(l.events.filter((e) => e[0] === "emit").length, r.raw.length);
    assert.equal(
      l.events.filter((e) => e[0] === "patch").length,
      r.preCode.filter((i) => i.text.startsWith("J")).length,
    );
    const move = (action, target = 0) =>
      JSON.parse(m.debugMove(JSON.stringify({ action, target })));
    const initial = JSON.parse(m.debugOpen(src, !!mask, mask || 255));
    assert.equal(initial.steps, 0);
    const middle = move("instruction");
    move("save");
    let done = move("continue");
    while (done.reason === "running") done = move("resume");
    for (const [a, b] of Object.entries({
      steps: "steps",
      frames: "frames",
      output: "output",
      hits: "blockHits",
      edges: "edgeHits",
      errorCode: "errorCode",
    }))
      assert.deepEqual(done[a], r.vm[b], file + ":" + a);
    for (const v of done.active[0].vars) {
      assert.deepEqual(
        v.data ?? v.value,
        v.data ? r.vm.arrays[v.slot] : r.vm.memory[v.slot],
      );
    }
    assert.equal(move("seek", 1).pc, middle.pc);
    let again = move("seek", done.steps);
    assert.deepEqual(again.frames, done.frames);
    assert.deepEqual(again.output, done.output);
    count++;
  }
}
// Call history must outlive the capped instruction trace.
const longRun = JSON.parse(
  m.studioWithPasses(
    "void ping(){} for(int i=0;i<2000;i++)ping();",
    false,
    "run",
    255,
  ),
).vm;
assert.equal(longRun.trace.length, 5000);
assert.equal(longRun.calls, 2000);
assert.equal(longRun.frames.length, 2001);
assert.ok(longRun.frames.at(-1).end > 5000);
console.log(count, "WASM compilation event and live debug comparisons passed");

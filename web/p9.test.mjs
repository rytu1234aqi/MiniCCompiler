import { chromium } from "playwright-core";
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import create from "./generated/wasm/studio.js";
const m = await create({
  wasmBinary: readFileSync("generated/wasm/studio.wasm"),
});
const read = (file) => readFileSync("../examples/" + file, "utf8");
function clean(data) {
  const copy = structuredClone(data);
  for (const key of ["graph", "linear"]) {
    const v = copy.lab[key];
    assert.ok(v.samples >= 1 && v.allocUs >= 0);
    delete v.samples;
    delete v.allocUs;
  }
  return copy;
}
if (!process.argv.includes("--ui")) {
  const fixture = readFileSync("../tests/backend-memory.mc", "utf8");
  const memory = JSON.parse(m.rvLab(fixture, false, 0, 8, true, true, 511));
  assert.deepEqual(memory.run.output, ["8"]);
  assert.equal(memory.lab.baseline.steps, 51);
  assert.equal(memory.run.steps, 40);
  for (const pass of [32, 64, 256])
    assert.ok(memory.edits.some((e) => e.pass === pass));
  const compileOnly = JSON.parse(
    m.rvLab(fixture, false, 0, 8, false, true, 511),
  );
  assert.equal(compileOnly.lab.graph.status, "idle");
  assert.equal(compileOnly.run, undefined);
  assert.ok(!compileOnly.lab.hits.length);
  const loop = JSON.parse(
    m.rvLab("while(true){}", true, 65535, 2, true, true, 511),
  );
  assert.equal(loop.lab.linear.status, "limit");
  assert.equal(loop.lab.graph.status, "limit");
  const first = JSON.parse(
    execFileSync(
      "../build/minic",
      ["../examples/07_sum.mc", "--rv-lab", "--json"],
      { encoding: "utf8" },
    ),
  ).riscv;
  assert.equal(first.allocator, "graph");
  assert.equal(first.machineMask, 511);
  let count = 0;
  for (const file of readdirSync("../examples").filter((x) =>
    x.endsWith(".mc"),
  )) {
    for (const [mask, k, alg, passes] of [
      [0, 1, "linear", 511],
      [255, 2, "graph", 511],
      [65535, 8, "graph", 237],
    ]) {
      const fromWasm = JSON.parse(
        m.rvLab(read(file), !!mask, mask, k, true, alg === "graph", passes),
      );
      const native = JSON.parse(
        execFileSync(
          "../build/minic",
          [
            "../examples/" + file,
            "--passes=" + mask,
            "--rv-lab",
            "--rv-alloc=" + alg,
            "--rv-passes=" + passes,
            "--rv-regs=" + k,
            "--json",
          ],
          { encoding: "utf8", maxBuffer: 32000000 },
        ),
      ).riscv;
      assert.deepEqual(clean(fromWasm), clean(native), file + " " + mask);
      const x = fromWasm;
      for (const v of [x.lab.graph, x.lab.linear, x.lab.baseline])
        assert.equal(v.status, "equal");
      assert.equal(
        x.run.steps,
        x.run.hits.reduce((a, b) => a + b, 0),
      );
      assert.equal(
        x.lab.baseline.steps,
        x.lab.hits.reduce((a, b) => a + b, 0),
      );
      assert.equal(x.lab[alg].steps, x.run.steps);
      const g = x.allocator === "graph" ? x.layouts : x.lab.alternative;
      for (const f of g) {
        const colors = new Map(f.intervals.map((t) => [t.slot, t.reg]));
        assert.deepEqual(new Set(f.order), new Set(colors.keys()));
        for (const [a, b] of f.edges)
          assert.ok(colors.get(a) < 0 || colors.get(a) !== colors.get(b));
      }
      for (const e of x.edits) {
        assert.ok(e.pass & passes);
        assert.ok(x.lab.before[e.source]);
        if (e.kind === "merge") assert.ok(x.lab.before[e.into]);
      }
      count++;
    }
  }
  for (const bad of [
    "--rv-passes=-1",
    "--rv-passes=512",
    "--rv-passes=",
    "--rv-alloc=invalid",
  ]) {
    assert.equal(
      spawnSync("../build/minic", ["../examples/07_sum.mc", bad]).status,
      1,
    );
  }
  for (const c of JSON.parse(
    readFileSync("../tests/p8-regressions.json", "utf8"),
  )) {
    const a = JSON.parse(
      m.rvLab(c.src, true, c.mask, c.budget, true, true, 511),
    );
    for (const key of ["graph", "linear", "baseline"])
      assert.equal(a.lab[key].status, c.expected.error ? "trap" : "equal");
    assert.equal(a.run.errorCode, c.expected.error || "");
  }
  console.log(
    count,
    "P9 RV32IM native and WASM results, eight regression fixtures and invalid configuration checks passed",
  );
}
const browser = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
const page = await browser.newPage({
  offline: true,
  viewport: { width: 1440, height: 900 },
});
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.message);
});
page.setDefaultTimeout(12000);
const title = (t) => page.getByTitle(t, { exact: true });
const d = page.getByRole("dialog", { name: "RV32IM 后端实验" });
const btn = (t) => d.getByRole("button", { name: t, exact: true });
const shot = async (t) => {
  await page.waitForTimeout(160);
  await page.screenshot({ path: "../outputs/p9-" + t + ".png" });
};
const ready = (alg = "graph", mask = 511, k = 8) =>
  page
    .locator(
      '.beDialog[open][aria-busy="false"][data-allocator="' +
        alg +
        '"][data-mask="' +
        mask +
        '"][data-budget="' +
        k +
        '"]',
    )
    .waitFor();
const open = () => title("寄存器分配与机器优化").click();
async function download(button) {
  const getter = page.waitForEvent("download");
  await button.click();
  return readFileSync(await (await getter).path(), "utf8");
}
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await page.locator(".consoleHead .ok").waitFor();
  await title("切换布局").click();
  await page
    .locator(".layouts .fly button")
    .filter({ hasText: "双后端模式" })
    .click();
  await page.locator(".rvVerdict.equal").waitFor();
  await open();
  await ready();
  await btn("机器优化").click();
  assert.equal(await d.locator(".bePasses label").count(), 9);
  await d.locator(".beDiffGrid.move").first().waitFor();
  await shot("assembly");
  const result = JSON.parse(await download(title("导出后端实验 JSON"))).riscv;
  assert.equal(result.lab.graph.steps, 91);
  assert.equal(result.lab.linear.steps, 95);
  assert.equal(result.lab.baseline.steps, 115);
  assert.equal(await download(btn("优化前")), result.lab.assembly);
  assert.equal(await download(btn("优化后")), result.assembly);
  await btn("全关").click();
  await ready("graph", 0);
  assert.match(await d.innerText(), /没有改写/);
  await d.getByLabel("仅看改写").uncheck();
  assert.equal(
    await d.locator("button.beDiffGrid").count(),
    result.lab.before.length,
  );
  await d.getByLabel("机器级循环外提").check();
  await ready("graph", 128);
  await btn("全开").click();
  await ready();
  await d.locator(".beDiffGrid.move").first().click();
  await d.waitFor({ state: "hidden" });
  await page.locator(".rvTAC").filter({ hasText: "TAC #" }).waitFor();
  await page.getByLabel("切换示例").selectOption("21");
  await page.locator(".values").filter({ hasText: "78" }).waitFor();
  await page.locator(".rvVerdict.equal").waitFor();
  await open();
  await ready();
  await btn("寄存器分配").click();
  await d.getByLabel("冲突图函数").selectOption("0");
  const vertices = d.locator(".beNetwork g");
  assert.ok((await vertices.count()) >= 12);
  assert.ok((await d.locator(".beEdge").count()) > 0);
  await vertices.nth(2).click();
  await shot("graph");
  await title("从冲突图开始").click();
  await title("下一步分配").click();
  assert.equal(await d.locator('[data-removed="true"]').count(), 1);
  await title("上一步分配").click();
  assert.equal(await d.locator('[data-removed="true"]').count(), 0);
  const range = d.getByLabel("图着色过程");
  await range.press("End");
  await title("上一步分配").click();
  assert.equal(await d.locator('[data-removed="true"]').count(), 1);
  await title("查看最终分配").click();
  assert.equal(await d.locator('[data-removed="true"]').count(), 0);
  await d.getByLabel("实验寄存器预算").selectOption("2");
  await ready("graph", 511, 2);
  await btn("按简化顺序").click();
  const check = JSON.parse(await download(title("导出后端实验 JSON"))).riscv;
  assert.equal(check.lab.graph.maxFrame, 64);
  assert.equal(check.lab.linear.maxFrame, 80);
  assert.equal(check.lab.graph.spills, 11);
  assert.equal(check.lab.linear.spills, 15);
  // In a convex ring, independent chords cross iff their endpoints alternate.
  // DOM order is the compiler's original interval order, coordinates give the drawing order.
  const graphLayout = await d.locator(".beNetwork").evaluate((svg) => {
    const nodes = Array.from(svg.querySelectorAll("g[data-slot]"), (g) => {
      const { e: x, f: y } = g.transform.baseVal.getItem(0).matrix;
      return { slot: +g.dataset.slot, angle: Math.atan2(y - 185, x - 266) };
    });
    const edges = Array.from(
      svg.querySelectorAll("line[data-endpoints]"),
      (l) => l.dataset.endpoints.split(",").map(Number),
    );
    return {
      edges,
      original: nodes.map((n) => n.slot),
      display: nodes.sort((a, b) => a.angle - b.angle).map((n) => n.slot),
    };
  });
  const countCrossings = (order) => {
    const rank = new Map(order.map((id, i) => [id, i]));
    let total = 0;
    const lines = graphLayout.edges.map((pair) =>
      pair.map((v) => rank.get(v)).sort((a, b) => a - b),
    );
    lines.forEach(([a, b], i) => {
      for (const [x, y] of lines.slice(i + 1)) {
        if ((a < x && x < b && b < y) || (x < a && a < y && y < b)) ++total;
      }
    });
    return total;
  };
  const before = countCrossings(graphLayout.original),
    after = countCrossings(graphLayout.display);
  assert.equal(graphLayout.edges.length, 136);
  assert.equal(graphLayout.original.length, 26);
  assert.ok(after <= before, "Reordering increased edge crossings");
  console.log(
    "Conflict graph, 26 vertices/136 edges, crossing pairs",
    before,
    "to",
    after,
  );
  await shot("pressure");
  await btn("线性扫描").click();
  await ready("linear", 511, 2);
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async () =>
    assert.equal(
      await d.evaluate(
        (el) =>
          el.querySelector(".beBody").scrollWidth -
          el.querySelector(".beBody").clientWidth,
      ),
      0,
    );
  await fits();
  await shot("mobile");
  await btn("机器优化").click();
  await fits();
  await shot("mobile-diff");
  await page.setViewportSize({ width: 1440, height: 900 });
  await title("关闭后端实验").click();
  await page
    .locator(
      '.rvProgram[data-allocator="linear"][data-mask="511"][data-budget="2"]',
    )
    .waitFor();
  assert.equal(
    await download(title("下载 RISC-V 汇编")),
    JSON.parse(m.rvLab(read("22_pressure.mc"), true, 255, 2, true, false, 511))
      .assembly,
  );
  await open();
  await title("恢复线性扫描与原始指令").click();
  await page
    .locator(
      '.rvProgram[data-allocator="linear"][data-mask="0"][data-budget="8"]',
    )
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "P9 offline graph, allocation, budget, machine passes, downloads, linked instruction and mobile layout passed",
  );
} catch (e) {
  await page.screenshot({ path: "../build/p9-failure.png" });
  console.error((await page.locator("body").innerText()).slice(-800));
  throw e;
} finally {
  await browser.close();
}

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";

import assert from "node:assert/strict";
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER || "chrome",
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  offline: true,
});
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.message);
});
page.setDefaultTimeout(12000);
const title = (t) => page.getByTitle(t, { exact: true });
const ready = () => page.locator(".consoleHead .ok").waitFor();
const shot = async (name) => {
  await page.waitForTimeout(330);
  await page.screenshot({ path: "../outputs/p6-" + name + ".png" });
};
const select = page.getByLabel("切换示例");
const layout = async (label) => {
  await title("切换布局").click();
  await page.locator(".layouts .fly button").filter({ hasText: label }).click();
};
const run = async () => {
  await page.locator(".run").click();
  await page.getByText("执行成功", { exact: true }).waitFor();
};
const editor = page.locator(".monaco-editor textarea").first();
async function edit(src) {
  await editor.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(src);
}

const tab = (name) =>
  page
    .locator(".rvPanel .rvBar")
    .getByRole("button", { name, exact: true })
    .click();
const ok = () => page.locator(".rvVerdict.equal").waitFor();
const checkBudget = (n) =>
  page.locator('.rvProgram[data-budget="' + n + '"]').waitFor();
const setRegs = async (n) => {
  await page.getByLabel("可分配寄存器数量").selectOption(String(n));
  await checkBudget(n);
  await ok();
};
const getResult = async (action) => {
  const pending = page.waitForEvent("download");
  await action();
  const file = await pending;
  return readFileSync(await file.path());
};
const downloadJSON = async () =>
  JSON.parse(
    await getResult(() => page.getByText("导出", { exact: true }).click()),
  );
const native = (file, n) =>
  JSON.parse(
    execFileSync(
      "../build/minic",
      ["../examples/" + file + ".mc", "--compare", "--rv-regs=" + n, "--json"],
      { encoding: "utf8", maxBuffer: 16000000 },
    ),
  ).riscv;
const progress = page.getByLabel("RISC-V 指令进度");
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await ready();
  await select.selectOption("20");
  await page.locator(".values").filter({ hasText: "20" }).waitFor();
  await layout("双后端模式");
  await ok();
  assert.equal(await page.locator("[data-register]").count(), 32);
  const actual = await downloadJSON();
  const reference = native("21_rv32im", 8);
  assert.deepEqual(actual.riscv, reference);
  assert.deepEqual(reference.run.output, ["20", "true"]);
  const asm = await getResult(() => title("下载 RISC-V 汇编").click());
  assert.equal(asm.toString(), reference.assembly);
  const bytes = await getResult(() => title("下载小端机器码").click());
  assert.equal(bytes.length, 4 * reference.code.length);
  for (const [i, c] of reference.code.entries())
    assert.equal(bytes.readUInt32LE(4 * i), c.word);
  // Independent forward replay of the native trace. Visit the same timeline
  // out of order to catch stale register values and memory history on seeks.
  const start = +(await progress.inputValue()),
    events = reference.run.trace;
  for (const n of [
    events.length,
    Math.floor(events.length * 0.35),
    0,
    events.length - 1,
    start,
  ]) {
    const registers = Array(32).fill(0),
      memory = new Map(),
      history = [];
    for (const [, rd, value, access, address, data] of events.slice(0, n)) {
      if (rd > 0) registers[rd] = value;
      if (!access) continue;
      const prior = memory.get(address) ?? 0;
      if (access === 2) memory.set(address, data);
      history.push([
        address,
        access === 2 ? prior + " → " + data : String(data),
      ]);
    }
    await progress.fill(String(n));
    const values = await page.locator(".rvRegGrid code").allTextContents();
    assert.deepEqual(
      values.map((v) => Number(v) >>> 0),
      registers.map((v) => v >>> 0),
      "registers at " + n,
    );
    await tab("内存");
    const visible = await page
      .locator("button.rvMemLine")
      .evaluateAll((rows) =>
        rows.map((row) => [
          Number(row.querySelector("code").innerText),
          row.querySelector("b").innerText.trim(),
        ]),
      );
    assert.deepEqual(visible, history.slice(-64).reverse(), "memory at " + n);
    await tab("寄存器");
  }
  const initial = +(await progress.inputValue());
  await title("下一条 RISC-V 指令").click();
  assert.equal(+(await progress.inputValue()), initial + 1);
  await title("上一条 RISC-V 指令").click();
  assert.equal(+(await progress.inputValue()), initial);
  await title("回到初始状态").click();
  await title("跳到下一次调用").click();
  await page.locator('[data-register="ra"].rvChanged').waitFor();
  await title("跳到下一次返回").click();
  await page.locator(".rvNow").filter({ hasText: "jalr" }).waitFor();
  await title("回到初始状态").click();
  await title("播放 RISC-V").click();
  await page.waitForTimeout(490);
  await title("暂停 RISC-V").click();
  assert.ok(+(await progress.inputValue()) > 0);
  // The listing only renders nearby instructions. Enter compute before selecting mul.
  await title("跳到下一次调用").click();
  await title("下一条 RISC-V 指令").click();
  await page.locator(".rvLine").filter({ hasText: "mul " }).first().click();
  await page.locator(".rvNow").filter({ hasText: "mul " }).waitFor();
  assert.match(await page.locator(".rvTAC").innerText(), /\*/);
  await shot("registers");
  await title("进入演示模式").click();
  await page.locator(".chapters button").last().click();
  await page.locator(".ssaShow .rvVerdict.equal").waitFor();
  await shot("show");
  await title("退出演示").click();
  await select.selectOption("21");
  await ok();
  await tab("线性扫描");
  await page.getByLabel("查看函数栈帧").selectOption("0");
  const spills = () => page.locator(".rvSpilled").count();
  assert.equal(await spills(), 5);
  await setRegs(2);
  assert.equal(await spills(), 14);
  const reduced = await downloadJSON();
  assert.deepEqual(reduced.riscv, native("22_pressure", 2));
  await tab("结果对照");
  await page
    .locator(".rvCompareRow")
    .filter({ hasText: "78" })
    .first()
    .waitFor();
  await shot("allocation");
  await setRegs(8);
  await select.selectOption("22");
  await ok();
  await title("回到初始状态").click();
  for (let i = 0; i < 3; i++) await title("跳到下一次调用").click();
  await title("跳到下一次写内存").click();
  await tab("内存");
  await page.locator("button.rvMemLine").first().waitFor();
  await shot("memory");
  await title("轨迹末尾").click();
  await tab("结果对照");
  await page
    .locator(".rvCompare")
    .filter({ hasText: "[2, 5, 10, 17]" })
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".pane0 .nextPane").click();
  await shot("mobile");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await edit("int n=0;print(false && 1/n>0);print(1/n);");
  await page.locator(".rvVerdict.idle").waitFor();
  await page.locator(".run").click();
  await page.locator(".rvVerdict.trap").waitFor();
  await tab("结果对照");
  await page.locator(".rvCompare").filter({ hasText: "R501" }).waitFor();
  await edit("int x=;");
  // Wait for this syntax error, not the previous program’s runtime diagnostic.
  await page
    .locator(".issues strong")
    .filter({ hasText: /^P[0-9]+/ })
    .first()
    .waitFor();
  assert.equal(await page.locator(".rvVerdict").count(), 0);
  await edit("int a=2;int b=3;print(a+b);");
  await ready();
  await run();
  await ok();
  await page.getByRole("switch", { name: "优化目标代码" }).click();
  await ok();
  assert.ok((await downloadJSON()).riscv.assembly.includes("add "));
  assert.deepEqual(errors, []);
  console.log(
    "RV32IM offline UI, native parity, downloads, registers, allocation, memory, traps and presentation passed",
  );
} catch (e) {
  console.error((await page.locator("main").innerText()).slice(-780));
  await page.screenshot({ path: "../build/p6-test-failure.png" });
  throw e;
} finally {
  await browser.close();
}

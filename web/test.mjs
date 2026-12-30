import { chromium } from "playwright-core";
import { serve } from "./serve.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const server = await serve();
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER || "chrome",
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(String(e));
    console.error(e);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  page.setDefaultTimeout(9000);
  const wait = async () => {
    await page.locator(".ok").waitFor();
    await page.waitForTimeout(200);
  };
  await page.waitForTimeout(1200);
  console.log((await page.locator("main").innerText()).slice(-350));
  await wait();
  mkdirSync("../outputs", { recursive: true });
  await page.screenshot({ path: "../outputs/studio.png" });
  assert.match(await page.locator(".values").innerText(), /55/);
  await page
    .locator(".monaco-editor .view-lines")
    .first()
    .click({ position: { x: 80, y: 35 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("int answer = 6 * 7;");
  await page.getByText("编译通过").waitFor();
  await page.keyboard.press("Control+Enter");
  await page.locator(".values").filter({ hasText: "42" }).waitFor();
  await page.getByTitle("重置示例").click();
  await wait();
  const select = page.getByLabel("切换示例");
  const examples = readdirSync("../examples")
    .filter((s) => s.endsWith(".mc"))
    .sort();
  for (const [i, file] of examples.entries()) {
    const source = readFileSync("../examples/" + file, "utf8");
    await select.selectOption(String(i));
    await wait();
    for (let opt = 1; opt >= 0; opt--) {
      const expected = JSON.parse(
        execFileSync(
          "../build/minic",
          [
            "../examples/" + file,
            "--run",
            "--json",
            ...(opt ? [] : ["--no-opt"]),
          ],
          { encoding: "utf8" },
        ),
      );
      const download = page.waitForEvent("download");
      await page.getByText("导出", { exact: true }).click();
      const result = JSON.parse(
        readFileSync(await (await download).path(), "utf8"),
      );
      assert.equal(
        result.source.replaceAll("\r", ""),
        source.replaceAll("\r", ""),
      );
      assert.equal(result.optimize, !!opt);
      for (const k of [
        "tokens",
        "ast",
        "symbols",
        "functions",
        "owners",
        "ssa",
        "warnings",
        "raw",
        "optimized",
        "code",
        "before",
        "after",
        "preCode",
        "maxStack",
        "changes",
        "stages",
        "eliminated",
      ])
        assert.deepEqual(result[k], expected[k]);
      for (const k of [
        "hits",
        "blockHits",
        "edgeHits",
        "frames",
        "arrays",
        "trace",
        "depth",
        "calls",
      ])
        assert.deepEqual(result.vm[k], expected.vm[k]);
      assert.deepEqual(result.vm.memory, expected.vm.memory);
      assert.equal(result.vm.steps, expected.vm.steps);
      assert.deepEqual(result.vm.output, expected.vm.output);
      assert.equal(result.comparison.equal, true);
      if (file === "09_odd_sum.mc")
        assert.deepEqual(result.vm.output, ["2500"]);
      if (file === "10_loop_control.mc")
        assert.deepEqual(result.vm.output, ["6", "5", "3", "2", "true"]);
      if (file === "11_factorial.mc")
        assert.deepEqual(result.vm.output, ["120"]);
      if (file === "12_fibonacci.mc") assert.deepEqual(result.vm.output, ["8"]);
      if (file === "13_arrays.mc")
        assert.deepEqual(result.vm.output, ["1", "2", "5", "7", "9"]);
      if (file === "14_mutual.mc")
        assert.deepEqual(result.vm.output, ["true", "false", "true", "false"]);
      if (file === "08_passes.mc" && opt) {
        assert.ok(
          result.stages.every((s) => s.changes.length > 0) &&
            result.eliminated.length > 0,
        );
        assert.equal(result.comparison.equal, true);
      }
      await page.getByRole("switch").click();
      await wait();
    }
    console.log(file, "OK");
  }
  await select.selectOption("6");
  await wait();
  for (const tab of [
    "Token",
    "符号表",
    "目标代码",
    "AST",
    "三地址码",
    "CFG",
    "虚拟机",
  ]) {
    await page.locator("nav").getByText(tab, { exact: true }).click();
    await page
      .locator(".right table,.right .node,.right .split,.right .vm")
      .first()
      .waitFor();
    if (tab === "AST") {
      await page.getByLabel("选择语法子树").selectOption({ index: 1 });
      assert.equal(await page.locator(".drawing svg text").count(), 0);
      assert.equal(await page.locator(".node").count(), 5);
    }
    if (["AST", "三地址码", "虚拟机"].includes(tab)) {
      await page.waitForTimeout(150);
      await page.screenshot({ path: "../outputs/" + tab + ".png" });
    }
    if (tab === "CFG") {
      await page.getByText("活跃变量").click();
      await page
        .locator(".instruction")
        .filter({ hasText: "OUT" })
        .first()
        .click();
    }
  }
  await page.getByTitle("下一步").click();
  await page.getByTitle("最后一步").click();
  await page.getByTitle("上一步").click();
  for (const [source, stage] of [
    ["int a = @;", "lexer"],
    ["int a = ;", "parser"],
    ["int x = true;", "semantic"],
    ["int x = 1 / 0;", "runtime"],
    ["while(true){}", "runtime"],
  ]) {
    await page.locator("input[type=file]").setInputFiles({
      name: "bad.mc",
      mimeType: "text/plain",
      buffer: Buffer.from(source),
    });
    await page.waitForTimeout(400);
    if (stage === "runtime") await page.locator(".run").click();
    const label = {
      lexer: "词法分析",
      parser: "语法分析",
      semantic: "语义分析",
      runtime: "运行时",
    }[stage];
    await page
      .locator('.issues [data-stage="' + stage + '"]')
      .filter({ hasText: label })
      .waitFor();
  }
  await select.selectOption("6");
  await wait();
  const steps = async (n) =>
    page
      .locator(".consoleHead")
      .filter({ hasText: n + " 条指令" })
      .waitFor();
  await page.getByTitle("优化设置").click();
  const menu = page.locator(".passMenu");
  await menu.getByRole("button", { name: "O1", exact: true }).click();
  await steps(219);
  await menu.getByLabel("窥孔优化").check();
  await steps(155);
  assert.match(await page.locator(".passButton").innerText(), /自定义/);
  await menu.getByRole("button", { name: "O0", exact: true }).click();
  await steps(223);
  await menu.getByRole("button", { name: "O2", exact: true }).click();
  await steps(155);
  await menu.getByText("完成").click();
  const load = async (src) =>
    page.locator("input[type=file]").setInputFiles({
      name: "example.mc",
      mimeType: "text/plain",
      buffer: Buffer.from(src),
    });
  await load("int count=1  // test\ncoutn=count+1;");
  await page.getByText("补上分号").click();
  await page.getByText("改为 count").click();
  await page.getByText("编译通过").waitFor();
  await page.locator(".run").click();
  await page.locator(".values").filter({ hasText: "2" }).waitFor();
  await page.locator(".monaco-editor textarea").first().focus();
  await page.keyboard.press("Control+z");
  await page.getByText("改为 count").waitFor();
  await page.locator(".issues button").first().click();
  await page.locator(".monaco-editor textarea").first().focus();
  await page.keyboard.press("Control+.");
  await page.locator(".action-widget").waitFor();
  // Monaco removes its menu pointer guard on the first movement.
  await page.mouse.move(220, 205);
  await page
    .locator(".action-widget")
    .getByText("改为 count", { exact: true })
    .click();
  await page.getByText("编译通过").waitFor();
  await load("int a=@;int 9x=#;");
  await page.getByText("诊断 3").waitFor();
  assert.equal(await page.locator(".issues strong").count(), 3);
  await load("int first=1;\nint first=2;");
  await page.getByText("首次声明", { exact: true }).click();
  await page.locator("footer").filter({ hasText: "Ln 1, Col 10" }).waitFor();
  await load("int i=0;while(i<1000){i=i+1;} bool done=i==1000;");
  await page.getByText("执行成功").waitFor();
  await page.locator(".values").filter({ hasText: "true" }).waitFor();
  await page.getByTitle("更多视图").click();
  await page.locator(".viewSheet").getByText("追踪", { exact: true }).click();
  const expression = page.getByLabel("选择表达式");
  await expression.selectOption({
    label: await expression
      .locator("option")
      .filter({ hasText: "Decl done" })
      .innerText(),
  });
  const final = page.locator(".flowTrace article").last();
  assert.match(await final.innerText(), /STORE 1/);
  assert.doesNotMatch(await final.innerText(), /0 次/);
  await page.getByRole("switch").click();
  await steps(14015);
  await select.selectOption("4");
  await wait();
  await expression.selectOption({
    label: await expression
      .locator("option")
      .filter({ hasText: "Binary &&" })
      .innerText(),
  });
  const branch = page.locator(".flowTrace article").nth(1);
  assert.equal(
    await branch.locator("code").filter({ hasText: "Cjmp" }).count(),
    2,
  );
  assert.match(await final.innerText(), /DIV/);
  await page.getByRole("switch").click();
  await select.selectOption("6");
  await wait();
  await page.locator("nav").getByText("CFG").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: "../outputs/mobile.png" });
  assert.deepEqual(errors, []);
  console.log("Browser checks passed");
} finally {
  await browser?.close();
  server.close();
}

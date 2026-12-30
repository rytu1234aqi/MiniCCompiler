import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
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
const dock = (t) =>
  page.locator(".dockTabs button").filter({ hasText: t }).click();
const ready = () => page.locator(".consoleHead .ok").waitFor();
const shot = async (name) => {
  await page.waitForTimeout(330);
  await page.screenshot({ path: "../outputs/p4-" + name + ".png" });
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
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await ready();
  await select.selectOption("14");
  await page.locator(".values").filter({ hasText: "22" }).waitFor();
  await layout("SSA 模式");
  await page.locator(".phiRow.chosen").click();
  assert.equal(await page.locator(".ssaLine.fromPhi").count(), 2);
  assert.equal(await page.locator(".ssaDiagram .source").count(), 4);
  assert.match(await page.locator(".relation").innerText(), /BB6/);
  await page.locator(".ssaExplain button").first().click();
  await shot("ssa");
  await title("进入演示模式").click();
  await page.locator(".chapters button").last().click();
  await page.locator(".ssaShow .phiRow.chosen").waitFor();
  await shot("show");
  await page.keyboard.press("Escape");
  await page.getByText("消除 φ", { exact: true }).click();
  await page.getByText(/同槽复制已消除/).waitFor();
  await page.getByText("显示 SSA", { exact: true }).click();
  await page.getByLabel("控制流 BB7", { exact: true }).click();
  assert.match(await page.locator(".relation").innerText(), /BB9/);
  await page.getByLabel("SSA 函数").selectOption("-1");
  assert.equal(await page.locator(".phiRow").count(), 2);
  await page.locator(".phiRow").last().click();
  assert.equal(await page.getByLabel("图形函数").inputValue(), "-1");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("mobile");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await layout("优化模式");
  await select.selectOption("15");
  await page.locator(".values").filter({ hasText: "41124" }).waitFor();
  await title("优化设置").click();
  assert.equal(await page.locator(".passMenu input").count(), 16);
  await page.locator(".passMenu").getByText("O3", { exact: true }).click();
  await page
    .locator(".consoleHead")
    .filter({ hasText: "2250 条指令" })
    .waitFor();
  await page.locator(".passMenu").getByText("完成").click();
  await page.getByText("逐阶段回放", { exact: true }).click();
  await page.getByLabel("优化阶段").selectOption("7");
  await page.getByText("仅看改动", { exact: true }).click();
  await page.locator(".passRows").filter({ hasText: "LICM" }).waitFor();
  await shot("licm");
  assert.match(
    await page.locator(".moveProof").innerText(),
    /100 次[\s\S]*1 次/,
  );
  await page.getByLabel("优化阶段").selectOption("2");
  await page.locator(".passRows").filter({ hasText: "内联" }).waitFor();
  await select.selectOption("16");
  await page.locator(".values").filter({ hasText: "7" }).waitFor();
  await dock("诊断");
  await title("展开控制台").click();
  assert.deepEqual(
    (await page.locator(".issues strong").allTextContents()).sort(),
    Array.from({ length: 8 }, (_, i) => "W60" + (i + 1)),
  );
  assert.equal(await page.locator(".issues .warning").count(), 5);
  assert.equal(await page.locator(".issues .info").count(), 3);
  await page.locator(".issues button").filter({ hasText: "W605" }).click();
  await shot("warnings");
  await title("收起控制台").click();
  await layout("标准模式");
  const samples = readdirSync("../examples")
    .filter((n) => n.endsWith(".mc"))
    .sort();
  for (const [i, file] of samples.entries()) {
    await select.selectOption(String(i));
    await ready();
    const expected = JSON.parse(
      execFileSync(
        "../build/minic",
        ["../examples/" + file, "-O3", "--run", "--json"],
        { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
      ),
    );
    const done = page.waitForEvent("download");
    await page.getByText("导出", { exact: true }).click();
    const actual = JSON.parse(readFileSync(await (await done).path(), "utf8"));
    for (const key of ["ssa", "warnings", "stages", "optimized", "code", "vm"])
      assert.deepEqual(actual[key], expected[key], file + " " + key);
    assert.equal(actual.comparison.equal, true, file);
    if (i === 15)
      assert.ok(actual.stages.slice(0, 8).every((x) => x.changes.length > 0));
  }
  await edit("int f(){while(true){return 7;}}print(f());");
  await run();
  await page.locator(".sampleOut").filter({ hasText: "7" }).waitFor();
  await edit("int f(bool ok){if(ok)return 7;}");
  await page.locator(".issues").filter({ hasText: "S312" }).waitFor();
  await edit("int a[3];print(a[3]);");
  await page.locator(".noteCount").filter({ hasText: "警告" }).waitFor();
  await page.locator(".run").click();
  await page.locator(".issues").filter({ hasText: "R505" }).waitFor();
  await page.locator(".issues").filter({ hasText: "W605" }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "P4 offline SSA, phi tracing, diagnostics, O3 native/WASM parity for " +
      samples.length +
      " examples passed",
  );
} catch (e) {
  console.error((await page.locator("main").innerText()).slice(-500));
  await page.screenshot({ path: "../build/p4-test-failure.png" });
  throw e;
} finally {
  await browser.close();
}

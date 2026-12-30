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
page.setDefaultTimeout(6500);
const title = (t) => page.getByTitle(t, { exact: true });
const dock = (t) =>
  page.locator(".dockTabs button").filter({ hasText: t }).click();
const ready = () => page.locator(".consoleHead .ok").waitFor();
const shot = async (name) => {
  await page.waitForTimeout(330);
  await page.screenshot({ path: "../outputs/p2-" + name + ".png" });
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
  await layout("教学模式");
  assert.deepEqual(
    await page
      .locator(".pane")
      .evaluateAll((a) => a.map((n) => n.dataset.panel)),
    ["AST", "CFG", "三地址码"],
  );
  await page.getByLabel("选择语法子树").selectOption({ index: 1 });
  await page
    .locator(".pane0 .instruction")
    .filter({ hasText: "*" })
    .first()
    .click();
  await page.locator(".pane2 .lit").first().waitFor();
  await shot("teaching");
  await title("添加面板").click();
  assert.equal(await page.locator(".pane").count(), 4);
  await page.getByLabel("面板 4").selectOption("2");
  await title("拖动交换面板").first().dragTo(page.locator(".pane3 .tabbar"));
  assert.equal(await page.getByLabel("面板 4").inputValue(), "1");
  const divider = page.locator(".grip.col");
  const before = Number(await divider.getAttribute("aria-valuenow"));
  await divider.press("ArrowRight");
  assert.equal(Number(await divider.getAttribute("aria-valuenow")), before + 3);
  await page.locator(".pane0").getByTitle("切换面板大小").click();
  assert.equal(await page.locator(".pane:visible").count(), 1);
  await page.locator(".pane0").getByTitle("切换面板大小").click();
  await title("关闭面板").last().click();
  assert.equal(await page.locator(".pane").count(), 3);
  await layout("优化模式");
  await page.getByText("30.5%", { exact: true }).waitFor();
  await shot("optimization");
  await layout("调试模式");
  await page.locator(".currentBlock").waitFor();
  await page.getByLabel("执行步数").fill("14");
  await page.locator(".machineLine").filter({ hasText: "PC 14" }).waitFor();
  await page.getByLabel("监视 sum", { exact: true }).click();
  await dock("变量内存");
  await page.locator(".inspectRow").filter({ hasText: "第 15 步" }).waitFor();
  await shot("debug");
  await title("下条指令").click();
  assert.equal(await page.getByLabel("执行步数").inputValue(), "15");
  await dock("操作数栈");
  assert.match(await page.locator(".inspectRow").innerText(), /16 步/);
  await layout("标准模式");
  await select.selectOption("8");
  await page.locator(".sampleOut").filter({ hasText: "2500" }).waitFor();
  await select.selectOption("9");
  await page.locator(".sampleOut").filter({ hasText: "true" }).click();
  assert.equal(
    await page.locator(".stdout pre").innerText(),
    "6\n5\n3\n2\ntrue",
  );
  const download = page.waitForEvent("download");
  await title("下载程序输出").click();
  assert.equal(
    readFileSync(await (await download).path(), "utf8"),
    "6\n5\n3\n2\ntrue\n",
  );
  await page.locator("nav").getByText("虚拟机").click();
  await title("最后一步").click();
  await page.locator(".printPreview").filter({ hasText: "true" }).waitFor();
  await title("展开控制台").click();
  await shot("output");
  await title("收起控制台").click();
  await page.locator("nav").getByText("CFG").click();
  await title("增大字号").click();
  await edit("int total=7;print(total);");
  await page.getByText("编译通过").waitFor();
  await page.keyboard.press("Home");
  for (let n = 0; n < 10; n++) await page.keyboard.press("ArrowRight");
  await page.keyboard.type("1");
  await run();
  await page.locator(".sampleOut").filter({ hasText: "17" }).waitFor();
  await title("撤销").click();
  await run();
  assert.equal(await page.locator(".sampleOut").innerText(), "7");
  await title("重做").click();
  await page.getByText("编译通过").waitFor();
  await run();
  await page.locator(".sampleOut").filter({ hasText: "17" }).waitFor();
  await page.locator(".saveStatus").filter({ hasText: "已存本机" }).waitFor();
  await layout("教学模式");
  await page.reload();
  await page.locator(".sampleOut").filter({ hasText: "17" }).waitFor();
  assert.equal(await page.locator(".pane").count(), 3);
  assert.equal(await title("还原字号").innerText(), "18");
  await title("最近文件与版本历史").click();
  await page.getByText("版本历史", { exact: true }).click();
  await page
    .locator(".recents button")
    .filter({ hasText: "倒数" })
    .first()
    .click();
  await page.locator(".sampleOut").filter({ hasText: "true" }).waitFor();
  await page.locator("input[type=file]").setInputFiles({
    name: "local.mc",
    mimeType: "text/plain",
    buffer: Buffer.from("print(38);"),
  });
  await page.locator(".sampleOut").filter({ hasText: "38" }).waitFor();
  await select.selectOption("6");
  await ready();
  await title("最近文件与版本历史").click();
  await page.getByText("最近文件", { exact: true }).click();
  await page.locator(".recents button").filter({ hasText: "local.mc" }).click();
  await page.locator(".sampleOut").filter({ hasText: "38" }).waitFor();
  await edit("print(7); int x=2%0;");
  await page.getByText("编译通过").waitFor();
  await page.locator(".run").click();
  await page.locator(".issues").filter({ hasText: "R504" }).waitFor();
  await dock("程序输出");
  assert.equal(await page.locator(".stdout pre").innerText(), "7");
  await select.selectOption("6");
  await ready();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("mobile");
  await page.locator(".pane0 .nextPane").click();
  await page.waitForFunction(
    () => document.querySelector(".panels").scrollTop > 100,
  );
  assert.ok(
    await page
      .locator(".run")
      .evaluate((e) => e.getBoundingClientRect().right <= innerWidth),
  );
  await layout("标准模式");
  assert.deepEqual(errors, []);
  console.log(
    "P2 offline layouts, VM synchronization, output, history and reload passed",
  );
} catch (e) {
  console.log((await page.locator("main").innerText()).slice(-550));
  await page.screenshot({ path: "../build/desk-test-failure.png" });
  throw e;
} finally {
  await browser.close();
}

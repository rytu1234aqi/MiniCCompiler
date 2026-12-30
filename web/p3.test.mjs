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
  await page.screenshot({ path: "../outputs/p3-" + name + ".png" });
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
  await select.selectOption("10");
  await page.locator(".values").filter({ hasText: "120" }).waitFor();
  await layout("递归模式");
  const peak = title("跳到记录内最深层");
  const top = page.locator(".frameRow.chosen");
  const vars = page.locator(".frameVars");
  const back = page.getByRole("button", { name: "返回上层", exact: true });
  const sync = async () =>
    assert.equal(
      await page.getByLabel("调用栈步数").inputValue(),
      await page.getByLabel("执行步数").inputValue(),
    );
  await peak.click();
  assert.equal(await page.locator(".frameRow").count(), 6);
  assert.match(await top.innerText(), /fact\(1\)/);
  await sync();
  await shot("factorial");
  await page.locator(".frameRow").filter({ hasText: "fact(4)" }).click();
  assert.match(await vars.innerText(), /\b4\b/);
  for (const value of [1, 2, 6, 24, 120]) {
    await back.click();
    await page
      .locator(".callNotice")
      .filter({ hasText: "→ " + value })
      .waitFor();
    await sync();
  }
  assert.match(await top.innerText(), /main\(\)/);
  await select.selectOption("11");
  await page.locator(".values").filter({ hasText: "answer" }).waitFor();
  await peak.click();
  assert.equal(await page.locator(".frameRow").count(), 7);
  assert.equal(await page.locator(".callHistory>div").count(), 25);
  await select.selectOption("12");
  await page
    .locator(".values")
    .filter({ hasText: "[1, 2, 5, 7, 9]" })
    .waitFor();
  await peak.click();
  assert.match(await top.innerText(), /swap\(&data, 0, 1\)/);
  const cells = page.locator(".cells b");
  assert.deepEqual(await cells.allTextContents(), ["7", "2", "9", "1", "5"]);
  const write = page
    .locator(".callActions button")
    .filter({ hasText: "下次写入" });
  await write.click();
  assert.deepEqual(await cells.allTextContents(), ["2", "2", "9", "1", "5"]);
  await write.click();
  assert.deepEqual(await cells.allTextContents(), ["2", "7", "9", "1", "5"]);
  await sync();
  await shot("arrays");
  await title("最后一步").click();
  assert.deepEqual(await cells.allTextContents(), ["1", "2", "5", "7", "9"]);
  await title("进入演示模式").click();
  await page.locator(".chapters button").last().click();
  assert.match(await page.locator(".guide").innerText(), /06\s*\/\s*06/);
  await peak.click();
  await write.click();
  await shot("showcase");
  await page.keyboard.press("Escape");
  await select.selectOption("13");
  await page
    .locator(".values")
    .filter({ hasText: "[true, false, true, false]" })
    .waitFor();
  await peak.click();
  assert.equal(await page.locator(".frameRow").count(), 5);
  await page.setViewportSize({ width: 390, height: 844 });
  await title("跳到记录内最深层").click();
  assert.ok(
    await page
      .locator(".calls")
      .evaluate((e) => e.getBoundingClientRect().top < innerHeight - 100),
  );
  await shot("mobile");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await edit("int a[]={2,7}; int x=a[2];");
  await page.locator(".run").click();
  await page.locator(".issues").filter({ hasText: "R505" }).waitFor();
  await edit("int f(){return f();}f();");
  await page.locator(".run").click();
  await page.locator(".issues").filter({ hasText: "R506" }).waitFor();
  await edit("void f(int x){} f(false);");
  await page.locator(".issues").filter({ hasText: "S303" }).waitFor();
  await edit(
    "int sum(int n){int a[]={n}; if(n==0)return 0;return sum(n-1)+a[0];}print(sum(3));",
  );
  await run();
  await peak.click();
  await write.click();
  assert.deepEqual(await cells.allTextContents(), ["0", "1", "2", "3"]);
  assert.deepEqual(errors, []);
  console.log(
    "Offline stack navigation, frame isolation, aliasing, diagnostics and mobile passed",
  );
} catch (e) {
  await page.screenshot({ path: "../outputs/p3-failed.png" });
  throw e;
} finally {
  await browser.close();
}

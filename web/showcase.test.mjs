import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER || "chrome",
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    offline: true,
  });
  const errors = [],
    network = [];
  page.on("pageerror", (e) => {
    errors.push(String(e));
    console.log("Error", String(e).slice(0, 450));
  });
  page.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) ||
      (r.url().startsWith("file:") && r.resourceType() !== "document")
    )
      network.push(r.url());
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text().slice(0, 300));
  });
  page.setDefaultTimeout(5000);
  const shot = async (name) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: "../outputs/" + name + ".png" });
  };
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await page.waitForTimeout(900);
  console.log((await page.locator("body").innerText()).slice(-240));
  await page.locator(".ok").waitFor();
  const title = (t) => page.getByTitle(t, { exact: true });
  const next = () => title("下一节").click();
  await title("进入演示模式").click();
  await page.locator(".flowTrace").waitFor();
  await shot("showcase");
  assert.match(await page.locator(".flowTrace").innerText(), /PUSH 10/);
  await next();
  await page.locator(".node").first().waitFor();
  await shot("show-cfg");
  await page.getByText("执行热图", { exact: true }).click();
  assert.deepEqual(
    await page
      .locator(".node")
      .evaluateAll((nodes) => nodes.map((x) => Number(x.dataset.visits))),
    [1, 11, 10, 1],
  );
  assert.equal(await page.locator('g[data-count="10"]').count(), 2);
  await page.getByLabel("追踪变量").selectOption("2");
  await title("下次读写").click();
  await title("下次读写").click();
  await title("下次读写").click();
  await page.locator(".machineLine").filter({ hasText: "sum = 1" }).waitFor();
  assert.equal(await page.locator('.instruction[data-access="写"]').count(), 2);
  await shot("show-heat");
  await page.getByLabel("路径步数").fill("19");
  await page.locator("g.travelling").waitFor();
  await page.getByLabel("路径速度").selectOption("8");
  await title("播放执行路径").click();
  await page.locator(".machineLine").filter({ hasText: "sum = 3" }).waitFor();
  await title("播放执行路径").click();
  await page.getByText("原始", { exact: true }).click();
  await page.locator(".heat").filter({ hasText: "223" }).waitFor();
  await page.keyboard.press("ArrowRight");
  await title("下一轮").click();
  await shot("show-flow");
  await title("下一轮").click();
  assert.equal(await page.locator(".matrix .fresh").count(), 4);
  await page.getByText("收敛", { exact: true }).click();
  assert.equal(await page.locator(".matrix .fresh").count(), 0);
  await next();
  await page.getByText("两次执行的顶层变量一致").waitFor();
  await shot("show-diff");
  await page.getByText("逐阶段回放", { exact: true }).click();
  await title("下一阶段").click();
  assert.match(await page.locator(".passRows").innerText(), /2 \* 5/);
  await page.getByLabel("优化阶段").selectOption("4");
  assert.match(await page.locator(".passRows").innerText(), /i <= 10/);
  await page.getByLabel("优化阶段").selectOption("8");
  await page.getByText("仅看改动").click();
  assert.equal(await page.locator(".passRows .removed").count(), 8);
  await shot("show-passes");
  await title("下一阶段").click();
  await page.getByText("目标代码验证").waitFor();
  await next();
  await page.getByLabel("监视 sum", { exact: true }).click();
  const bp = page.getByLabel("断点 PC 14", { exact: true });
  await bp.click();
  await title("下个断点").click();
  assert.match(await page.locator(".breakline code").innerText(), /0 → 1/);
  await page.getByLabel("播放速度").selectOption("8");
  await title("播放或暂停").click();
  await page.locator(".breakline code").filter({ hasText: "1 → 3" }).waitFor();
  await page.waitForTimeout(140);
  assert.match(await page.locator(".breakline code").innerText(), /1 → 3/);
  await title("上个断点").click();
  await title("下次写入").click();
  assert.match(await page.locator(".breakline code").innerText(), /1 → 3/);
  await title("上次写入").click();
  assert.match(await page.locator(".breakline code").innerText(), /0 → 1/);
  await title("下个断点").click();
  await title("下个断点").click();
  await shot("show-vm");
  await title("上个断点").click();
  assert.match(await page.locator(".breakline code").innerText(), /1 → 3/);
  await page.keyboard.press("Escape");
  await page.getByLabel("切换示例").selectOption("0");
  await page.locator(".values").filter({ hasText: "18" }).waitFor();
  await title("进入演示模式").click();
  const sel = page.getByLabel("选择表达式");
  const label = await sel
    .locator("option")
    .filter({ hasText: "Binary *" })
    .first()
    .innerText();
  await sel.selectOption({ label });
  const mul = await page.locator(".flowTrace article").nth(1).innerText();
  assert.match(mul, /3 \* 4/);
  assert.doesNotMatch(mul, /2 \+/);
  assert.match(await page.locator(".flowTrace").innerText(), /PUSH 14/);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("show-mobile");
  await title("退出演示").click();
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  console.log("Offline showcase passed");
} finally {
  await browser.close();
}

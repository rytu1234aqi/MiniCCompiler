import { readFileSync, writeFileSync } from "node:fs";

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
page.setDefaultTimeout(45000);
const title = (t) => page.getByTitle(t, { exact: true });
const ready = () => page.locator(".consoleHead .ok").waitFor();
const shot = async (name) => {
  await page.waitForTimeout(330);
  await page.screenshot({ path: "../outputs/p7-" + name + ".png" });
};
const select = page.getByLabel("切换示例");

const dlg = page.getByRole("dialog", { name: "测试与验收" });
const btn = (name) => dlg.getByRole("button", { name, exact: true });
const file = async (label) => {
  const got = page.waitForEvent("download");
  await btn(label).click();
  return readFileSync(await (await got).path());
};
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await ready();
  await select.selectOption("15");
  await page.locator(".values").filter({ hasText: "41124" }).waitFor();
  await title("测试与验收").click();
  await dlg.getByLabel("随机种子").fill("-1");
  assert.ok(await btn("运行全部测试").isDisabled());
  await dlg.getByLabel("随机种子").fill("20261217");
  await btn("运行全部测试").click();
  await btn("下载报告").waitFor();
  assert.match(await dlg.innerText(), /103 \/ 103/);
  await btn("错误诊断").click();
  assert.equal(await dlg.locator("button.qaCase").count(), 16);
  await btn("随机程序").click();
  assert.equal(await dlg.locator("button.qaCase").count(), 64);
  await btn("全部").click();
  await shot("tests");
  await btn("编译性能").click();
  await btn("下载性能数据").waitFor();
  await shot("profile");
  const p = JSON.parse(await file("下载性能数据"));
  assert.equal(p.profile.optimized.steps, p.vm.steps);
  assert.equal(p.profile.raw.steps, p.alt.vm.steps);
  assert.equal(p.profile.passes.length, p.stages.length);
  assert.ok(p.profile.scopes > 1 && p.profile.raw.peakBytes > 0 && p.count > 0);
  await btn("验收材料").click();
  await shot("materials");
  const zip = await file("导出验收包");
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  writeFileSync("../outputs/MiniC-验收材料.zip", zip);
  const report = await file("下载报告");
  assert.match(report.toString(), /103 \/ 103/);
  writeFileSync("../outputs/自动化测试报告.html", report);
  await dlg.getByLabel("随机数量").fill("0");
  await dlg.getByLabel("加入当前源码").check();
  await dlg.getByLabel("预期程序输出").fill("999");
  await btn("运行全部测试").click();
  await btn("下载报告").waitFor();
  await dlg.getByText("自动缩减", { exact: true }).waitFor();
  await shot("shrink");
  const reduced = (await file("下载缩减用例")).toString();
  assert.ok(reduced.length < p.raw.length * 30 && reduced.includes("print"));
  assert.match(await dlg.innerText(), /39 \/ 40/);
  await dlg.getByLabel("加入当前源码").uncheck();
  await dlg.getByLabel("随机数量").fill("500");
  await btn("运行全部测试").click();
  await btn("停止").click();
  await dlg.getByText("已停止运行。").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await dlg.getByLabel("随机数量").fill("1");
  await btn("运行全部测试").click();
  await btn("下载报告").waitFor();
  await shot("mobile");
  assert.equal(
    await dlg
      .locator(".qaScroll")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
    0,
  );
  await title("关闭测试与验收").click();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  assert.deepEqual(errors, []);
  console.log(
    "P7 offline center, 103 cases, profile, acceptance ZIP, reports, failure reduction, cancellation and narrow view passed",
  );
} catch (e) {
  console.error((await page.locator(".qa").innerText()).slice(0, 850));
  await page.screenshot({ path: "../build/p7-failure.png" });
  throw e;
} finally {
  await browser.close();
}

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
const dock = (t) =>
  page.locator(".dockTabs button").filter({ hasText: t }).click();
const ready = () => page.locator(".consoleHead .ok").waitFor();
const shot = async (name) => {
  await page.waitForTimeout(330);
  await page.screenshot({ path: "../outputs/p5-" + name + ".png" });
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

const status = async (t) =>
  page.locator(".liveStatus").filter({ hasText: t }).waitFor();
const btn = (s, t) =>
  page.locator(s).getByRole("button", { name: t, exact: true });
const live = async (t) => btn(".liveView .actionStrip", t).click();
const field = (t) => page.getByLabel(t, { exact: true });
const stop = async (line, expr = "") => {
  await field("断点行号").fill(String(line));
  await field("断点条件").fill(expr);
  await title("设置行断点").click();
};
const watch = async (expr) => {
  await field("监视表达式").fill(expr);
  await title("添加监视").click();
  await page.locator(".watchRow").filter({ hasText: expr }).waitFor();
};
const stage = (t) =>
  page.locator(".stageBar button").filter({ hasText: t }).click();
const jump = async (label) => field("跳到关键事件").selectOption({ label });
const line = (s, t) => page.locator(s).filter({ hasText: t }).first().waitFor();
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await ready();
  await select.selectOption("17");
  await line(".values", "3");
  await layout("编译动画");
  await jump("首个 Token");
  await page.locator(".token5").first().waitFor();
  await field("编译动画倍速").selectOption("4");
  await title("播放编译动画").click();
  await page.waitForTimeout(280);
  await title("暂停动画").click();
  const k = +(await field("编译事件进度").inputValue());
  await title("上一个编译事件").click();
  assert.equal(+(await field("编译事件进度").inputValue()), k - 1);
  await title("下一个编译事件").click();
  await stage("语法分析");
  await jump("条件节点");
  await page.locator(".tile5").first().waitFor();
  await shot("ast");
  await stage("语义分析");
  await jump("声明 bonus");
  assert.ok((await page.locator(".scope5").count()) >= 2);
  await stage("中间代码");
  await jump("短路求值");
  await line(".eventTitle", "右侧");
  await jump("条件跳转");
  await line(".code5", "Cjmp");
  await stage("控制流图");
  await title("本阶段结束").click();
  await page.locator(".link5").first().waitFor();
  await stage("优化与 SSA");
  await jump("插入 φ");
  await line(".ruleCard5", "φ");
  await stage("目标代码");
  await jump("跳转回填");
  await line(".eventTitle", "回填");
  await shot("journey");
  await title("进入演示模式").click();
  await page.locator(".chapters button").last().click();
  await page.locator(".journey5").waitFor();
  await title("退出演示").click();
  await select.selectOption("18");
  await line(".values", "10100");
  await layout("现场调试");
  await status("就绪");
  await status("第 0 步");
  const margin = await page
    .locator(".monaco-editor .margin")
    .first()
    .boundingBox();
  const row = await page
    .locator(".monaco-editor .line-numbers")
    .filter({ hasText: /^12$/ })
    .first()
    .boundingBox();
  await page.mouse.click(margin.x + 10, row.y + row.height / 2);
  await title("编辑断点").click();
  await stop(12, "i == 50 && sum > 1000");
  await page.locator(".conditionalMark").first().waitFor();
  await watch("i");
  await watch("sum");
  await watch("sum + i");
  await live("继续");
  await status("条件断点");
  await line(".watchRow", "1225");
  await line(".watchRow", "1275");
  await btn(".calls5 .actionStrip", "CFG").click();
  await page.locator(".calls5 .isHot").waitFor();
  await shot("debug");
  await live("快照");
  await status("已保存快照");
  await field("设置变量写入断点").selectOption({ label: "sum" });
  await live("继续");
  await status("写入断点");
  await line(".watchRow", "1325");
  await live("回退");
  await line(".watchRow", "1225");
  await page.locator(".history5 button").click();
  await status("已回退");
  await page.locator(".write5 button").click();
  await title("删除断点").click();
  await stop(15);
  await live("继续");
  await status("行断点");
  await live("快照");
  await status("已保存快照");
  await live("进入");
  await line(".labPart .tags5", "twice");
  await live("跳出");
  await line(".liveDock", "10100");
  await page.locator(".history5 button").last().click();
  await status("已回退");
  await live("跳过");
  await status("Ln 16");
  await live("继续");
  await status("执行结束");
  await line(".liveDock", "10100");
  await select.selectOption("19");
  await status("就绪");
  await stop(4);
  await live("继续");
  await status("行断点");
  await page.locator(".calls5 .waiting").first().waitFor();
  await title("删除断点").click();
  await live("继续");
  await status("执行结束");
  assert.equal(await page.locator(".tile5.returned").count(), 15);
  await layout("调用树模式");
  await run();
  await title("展开全部返回值").click();
  await line(".summary5", "重复计算 9 次");
  assert.equal(await page.locator(".tile5.returned").count(), 15);
  for (let i = 0; i < 10; i++) await title("上一次调用或返回").click();
  await page.locator(".tile5.executing").waitFor();
  await shot("tree");
  await page.locator(".tile5").first().click();
  await line(".callInfo", "fib(5)");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("mobile");
  assert.ok(
    await page
      .locator(".sheet5")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await layout("标准模式");
  await edit("int total = 5\nprint(total);");
  await page.locator(".issues button").filter({ hasText: "P201" }).click();
  await line(".remedyCard", "语句边界");
  await shot("help");
  await page.locator(".remedyCard .primary5").click();
  await ready();
  await run();
  await line(".values", "5");
  await edit("int bad(int n){return 12/n;}\nprint(bad(0));");
  await ready();
  await layout("现场调试");
  await status("就绪");
  await live("继续");
  await status("R501");
  await btn(".calls5 .actionStrip", "调用树").click();
  await page.locator(".tile5.exception").first().waitFor();
  await page.locator(".liveDock .danger").click();
  await line(".remedyCard", "除零保护");
  await title("关闭讲解").click();
  await edit("int i=0;\nwhile(i<2500){\n i++;\n}\nprint(i);");
  await status("就绪");
  await stop(3, "i == 2499");
  await live("继续");
  await status("条件断点");
  await line(".vars5", "2499");
  await live("继续");
  await status("执行结束");
  await line(".liveDock", "2500");
  await edit("int i=0; while(true){i++;}");
  await status("就绪");
  await live("继续");
  await live("暂停");
  await status("已暂停");
  await live("重启");
  await status("第 0 步");
  assert.deepEqual(errors, []);
  console.log(
    "P5 offline journey, interactive VM including >5000 steps, snapshots, tree and diagnostic lessons passed",
  );
} catch (e) {
  console.error((await page.locator("main").innerText()).slice(-720));
  await page.screenshot({ path: "../build/p5-test-failure.png" });
  throw e;
} finally {
  await browser.close();
}

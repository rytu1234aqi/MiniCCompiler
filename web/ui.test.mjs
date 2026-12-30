import { chromium } from "playwright-core";
import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
const out = new URL("../outputs/", import.meta.url);
const b = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
try {
  const p = await b.newPage({
    viewport: { width: 1440, height: 900 },
    offline: true,
  });
  p.setDefaultTimeout(12000);
  let errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log("ERR", e.message, e.stack?.slice(0, 300));
  });
  const loc = (sel) => p.locator(sel);
  const shot = async (name) => {
    await p.waitForTimeout(350);
    await p.screenshot({
      path: fileURLToPath(new URL("ui-" + name + ".png", out)),
    });
  };
  const title = (t) => p.getByTitle(t, { exact: true });
  const btn = (t) => p.getByRole("button", { name: t, exact: true });
  const sample = (v) => p.getByLabel("切换示例").selectOption(String(v - 1));
  await p.goto(new URL("MiniC-Showcase.html", out).href);
  await loc(".values").getByText("55").waitFor();
  await shot("home");
  assert.equal(await title("还原字号").innerText(), "17");
  assert.equal(await loc(".viewTabs nav button:visible").count(), 7);
  await title("更多视图").click();
  assert.equal(await loc(".viewSheet button:visible").count(), 11);
  await p.keyboard.press("Escape");
  await loc(".viewSheet").waitFor({ state: "hidden" });
  await loc(".node").nth(2).locator(".instruction").nth(2).click();
  await loc(".node .lit").first().waitFor();
  await loc("footer").filter({ hasText: "Ln 7," }).waitFor();
  await shot("sync");
  // Anchor the wheel at a block, not at the center of the canvas.
  const block = loc(".node").first();
  const center = async () => {
    const { x, y, width, height } = await block.boundingBox();
    return [x + width / 2, y + height / 2];
  };
  const [x, y] = await center();
  const firstScale = await loc(".zoom span").innerText();
  await p.mouse.move(x, y);
  await p.mouse.wheel(0, -110);
  await p.waitForFunction(
    (v) => document.querySelector(".zoom span").innerText !== v,
    firstScale,
  );
  const [afterX, afterY] = await center();
  assert.ok(
    Math.hypot(x - afterX, y - afterY) < 2,
    "Zoom shifted the point under the pointer",
  );
  await title("适应画布").click();
  await title("放大").click();
  const scale = await loc(".zoom span").innerText();
  await loc(".view-lines").click();
  await p.keyboard.press("Control+Home");
  await p.keyboard.press("End");
  // Record the intermediate state in the page to avoid timing assumptions about WASM compilation.
  await p.evaluate(() => {
    const root = document.querySelector(".diagramStage");
    const observer = new MutationObserver(() => {
      if (root.getAttribute("aria-busy") === "true") {
        window.pendingUI = [
          root.inert,
          !!root.querySelector(".node"),
          !document.querySelector(".values"),
        ];
        observer.disconnect();
      }
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["aria-busy"],
    });
  });
  await p.keyboard.press("Space");
  await p.waitForFunction(() => window.pendingUI);
  assert.deepEqual(await p.evaluate(() => window.pendingUI), [
    true,
    true,
    true,
  ]);
  await loc(".diagramStage[aria-busy=false] .node").first().waitFor();
  assert.equal(await loc(".zoom span").innerText(), scale);
  await p.keyboard.press("Control+Enter");
  await loc(".values").getByText("55").waitFor();
  await title("适应画布").click();
  await btn("执行热图").click();
  await title("播放执行路径").click();
  await p.waitForFunction(
    () => +document.querySelector('[aria-label="路径步数"]').value > 0,
  );
  await title("播放执行路径").click();
  assert.equal(
    await title("播放执行路径").getAttribute("aria-pressed"),
    "false",
  );
  assert.match(
    await loc(".heat input").getAttribute("aria-valuetext"),
    /[0-9]+ \/ 155/,
  );
  await shot("heat");
  await btn("执行热图").click();
  console.log(
    "Refreshed real CFG without blank frames, retained zoom, re-ran, played heatmap.",
  );
  await loc(".view-lines").click();
  await p.keyboard.press("Control+Home");
  await p.keyboard.type("@");
  await loc(".issueContext").waitFor();
  await shot("error");
  await title("重置示例").click();
  await loc(".values").getByText("55").waitFor();
  console.log("Diagnostics and reset OK.");
  await p.setViewportSize({ width: 1366, height: 768 });
  for (const name of [
    "Token",
    "AST",
    "符号表",
    "三地址码",
    "CFG",
    "目标代码",
    "虚拟机",
    "追踪",
    "数据流",
    "SSA",
    "支配树",
    "性能统计",
    "编译动画",
    "现场调试",
    "调用栈",
    "调用树",
    "RISC-V",
    "寄存器",
  ]) {
    const head = loc(".viewTabs nav").getByRole("button", {
      name,
      exact: true,
    });
    if (await head.isVisible()) await head.click();
    else {
      await loc(".moreViews").click();
      await loc(".viewSheet")
        .getByRole("button", { name, exact: true })
        .click();
    }
    await loc('[data-panel="' + name + '"]').waitFor();
    await p.waitForTimeout(100);
  }
  console.log("All 18 views reached");
  await sample(22);
  await loc(".values").getByText("78").first().waitFor();
  await title("切换布局").click();
  await loc(".layouts .fly button").filter({ hasText: "双后端模式" }).click();
  await loc(".rvVerdict.equal").waitFor();
  await shot("rv");
  await title("寄存器分配与机器优化").click();
  const dialog = p.getByRole("dialog", { name: "RV32IM 后端实验" });
  await dialog.getByLabel("实验寄存器预算").selectOption("2");
  await dialog.getByText("97", { exact: true }).first().waitFor();
  await title("关闭后端实验").click();
  await title("切换布局").click();
  await loc(".layouts .fly button").filter({ hasText: "标准模式" }).click();
  await loc(".viewTabs nav").getByRole("button", { name: "CFG" }).click();

  await sample(7);
  await loc(".values").getByText("55").waitFor();
  await p.setViewportSize({ width: 1280, height: 720 });
  await title("切换面板大小").click();
  await title("进入演示模式").click();
  await loc(".flowTrace").getByText("PUSH 10").first().waitFor();
  await shot("present");
  assert.equal(await loc(".flowTrace article").count(), 4);
  assert.ok(
    await loc(".flowTrace").evaluate(
      (e) => e.scrollHeight <= e.clientHeight + 1,
    ),
    "Projection clips the last step of the default expression",
  );
  for (let i = 1; i <= 5; i++) {
    await loc(
      ".chapters button:nth-child(" + i + ")[aria-current=step]",
    ).waitFor();
    await p.keyboard.press("ArrowRight");
    await p.waitForTimeout(120);
  }
  await p.keyboard.press("Escape");
  assert.equal(await loc(".chapters").count(), 0);
  await loc(".pane.zoomed").waitFor();
  await title("切换面板大小").click();
  await p.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 720],
    [1024, 768],
    [820, 800],
    [720, 800],
    [430, 932],
    [375, 812],
    [360, 800],
    [320, 720],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(110);
    const clipped = await p.evaluate(() => {
      const sel = [
        "header",
        ".workspace",
        ".tabbar",
        ".viewTabs nav",
        ".file",
        ".graphBar",
        ".consoleHead",
        "footer",
      ];
      return sel.filter((s) => {
        const el = document.querySelector(s);
        return (
          !el ||
          el.scrollWidth > el.clientWidth + 2 ||
          el.getBoundingClientRect().right > innerWidth + 1
        );
      });
    });
    assert.deepEqual(
      clipped,
      [],
      "Width " + width + " overflowed " + clipped.join(","),
    );
    assert.ok(
      await loc(".run").evaluate(
        (el) => el.getBoundingClientRect().right <= innerWidth,
      ),
    );
  }
  await shot("mobile");
  await title("更多视图").click();
  assert.equal(await loc(".viewSheet button:visible").count(), 14);
  assert.equal(
    await loc(".viewSheet").evaluate((e) => getComputedStyle(e).animationName),
    "none",
  );
  await p.keyboard.press("Escape");
  await loc(".moreViews").click();
  await loc(".viewSheet")
    .getByRole("button", { name: "符号表", exact: true })
    .click();
  await loc(".pane[data-panel=符号表] table").waitFor();
  await loc(".moreViews").click();
  await loc(".viewSheet")
    .getByRole("button", { name: "RISC-V", exact: true })
    .click();
  await loc(".pane[data-panel=RISC-V] .rvTAC").waitFor();
  console.log(
    "Checked dual target, register experiment, tour navigation, phone view",
  );
  assert.equal(errors.length, 0);
  console.log(
    "12 workbench sizes, projection, reduced motion, split restoration and pointer-anchored zoom passed",
  );
} finally {
  await b.close();
}

// Run against the shipped single-file build, with no network or saved settings.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const out = new URL("../outputs/", import.meta.url);
const browser = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
const errors = [];
async function open(viewport, deviceScaleFactor = 1) {
  const page = await browser.newPage({
    offline: true,
    viewport,
    deviceScaleFactor,
  });
  page.setDefaultTimeout(14000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    window.layoutSaves = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === "minic.desk.v2") window.layoutSaves++;
      return write.call(this, key, value);
    };
  });
  await page.goto(new URL("MiniC-Showcase.html", out).href);
  await page.locator(".values").getByText("55").waitFor();
  return page;
}
async function fit(page, selectors) {
  const clipped = await page.evaluate(
    (list) =>
      list.filter((sel) => {
        const el = document.querySelector(sel);
        if (!el) return true;
        const rect = el.getBoundingClientRect();
        return (
          rect.left < -1 ||
          rect.right > innerWidth + 1 ||
          el.scrollWidth > el.clientWidth + 2
        );
      }),
    selectors,
  );
  assert.deepEqual(
    clipped,
    [],
    JSON.stringify(page.viewportSize()) + " overflow " + clipped.join(","),
  );
}
const shell = [
  "header",
  ".workspace",
  ".file",
  ".tabbar",
  ".graphBar",
  ".cfgTray",
  ".consoleHead",
  "footer",
];
try {
  const p = await open({ width: 1440, height: 900 });
  const loc = (s) => p.locator(s);
  const title = (t) => p.getByTitle(t, { exact: true });
  const tab = (t) =>
    loc(".viewTabs nav").getByRole("button", { name: t, exact: true }).click();
  const heat = () =>
    p.getByRole("button", { name: "执行热图", exact: true }).click();
  const pause = () => p.waitForTimeout(225);
  const camera = async () =>
    loc(".cfgSheet .node")
      .first()
      .evaluate((el) => {
        const box = el.getBoundingClientRect();
        return [
          document.querySelector(".zoom span").textContent,
          Math.round(box.x + box.width / 2),
          Math.round(box.y + box.height / 2),
        ];
      });
  const stable = async (label) => {
    await pause();
    const position = await camera();
    await heat();
    await loc(".machineLine").waitFor();
    await pause();
    assert.deepEqual(
      await camera(),
      position,
      label + " heat changed the viewport",
    );
    await fit(p, [".cfgTray", ".detail", ".machineLine"]);
    const px = await loc(".node .instruction")
      .first()
      .evaluate(
        (el) =>
          (parseFloat(getComputedStyle(el).fontSize) *
            el.getBoundingClientRect().height) /
          el.offsetHeight,
      );
    assert.ok(px >= 15, label + " projected text " + px);
    console.log(
      label,
      position,
      "heatmap stable, code " + px.toFixed(1) + " CSS px",
    );
    if (label === "720p tour") {
      await p.screenshot({
        path: fileURLToPath(new URL("ui-projection-heat.png", out)),
      });
    }
    await heat();
    await pause();
    assert.deepEqual(await camera(), position);
  };
  for (const [width, height] of [
    [2560, 1440],
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 720],
  ]) {
    await p.setViewportSize({ width, height });
    await stable(width + "x" + height);
  }
  await title("进入演示模式").click();
  await p.locator(".flowTrace article").last().waitFor();
  await p.keyboard.press("ArrowRight");
  await loc(".cfgSheet").waitFor();
  await stable("720p tour");
  await p.keyboard.press("Escape");
  await pause();
  await title("放大").click();
  const sheet = await loc(".cfgSheet").boundingBox();
  await p.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2);
  await p.mouse.down();
  await p.mouse.move(
    sheet.x + sheet.width / 2 + 31,
    sheet.y + sheet.height / 2 - 18,
    { steps: 7 },
  );
  await p.mouse.up();
  await pause();
  const previous = await camera();
  await tab("Token");
  const table = loc(".pane .scroll");
  const scroll = await table.evaluate((el) => {
    el.scrollTop = 245;
    return el.scrollTop;
  });
  assert.ok(scroll > 0);
  await tab("CFG");
  await pause();
  assert.deepEqual(await camera(), previous);
  await tab("Token");
  assert.equal(await table.evaluate((el) => el.scrollTop), scroll);
  await tab("AST");
  await title("放大").click();
  const astZoom = await loc(".zoom span").innerText();
  await tab("三地址码");
  await tab("AST");
  assert.equal(await loc(".zoom span").innerText(), astZoom);
  await tab("CFG");
  await title("适应画布").click();
  const grip = loc(".sourceGrip");
  const box = await grip.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.evaluate(() => {
    window.layoutSaves = 0;
    window.frameTimes = [];
    const track = (t) => {
      window.frameTimes.push(t);
      if (document.querySelector("[data-resizing]"))
        requestAnimationFrame(track);
    };
    requestAnimationFrame(track);
  });
  await p.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, {
    steps: 40,
  });
  assert.equal(await p.evaluate(() => window.layoutSaves), 0);
  await p.mouse.up();
  await pause();
  assert.equal(await p.evaluate(() => window.layoutSaves), 1);
  const frames = await p.evaluate(() => window.frameTimes);
  if (frames.length > 1)
    console.log(
      "Headless drag sampling",
      frames.length,
      "frames,",
      Math.round(((frames.length - 1) * 1000) / (frames.at(-1) - frames[0])),
      "fps",
    );
  const saved = await grip.getAttribute("aria-valuenow");
  assert.ok(+saved > 39);
  await grip.press("ArrowLeft");
  assert.equal(+(await grip.getAttribute("aria-valuenow")), +saved - 3);
  await grip.dblclick();
  assert.equal(await grip.getAttribute("aria-valuenow"), "39");
  console.log(
    "Scroll, AST, CFG pan/zoom retained; 40 moves saved 1 layout; keyboard and reset passed",
  );
  // Take local measurements as diagnostics, not flaky CI deadlines.
  const timing = await p.evaluate(async () => {
    const changes = [],
      toggles = [];
    const next = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const panel = (name) =>
      Array.from(document.querySelectorAll(".viewTabs nav button")).find(
        (x) => x.innerText === name,
      );
    for (const name of [
      "Token",
      "符号表",
      "三地址码",
      "目标代码",
      "CFG",
      "AST",
      "CFG",
    ]) {
      await next();
      const t = performance.now();
      panel(name).click();
      await next();
      if (!document.querySelector('[data-panel="' + name + '"]'))
        throw Error(name);
      changes.push(Math.round(performance.now() - t));
    }
    for (let i = 0; i < 8; i++) {
      await next();
      const t = performance.now();
      document.querySelector(".graphBar button").click();
      await next();
      toggles.push(Math.round(performance.now() - t));
    }
    return { changes, toggles };
  });
  console.log("Input to next frame (ms)", JSON.stringify(timing));
  await heat();
  await p.getByLabel("路径速度").selectOption("8");
  await title("播放执行路径").click();
  await loc("html[data-fast-playback]").waitFor();
  await title("播放执行路径").click();
  await loc("html[data-fast-playback]").waitFor({ state: "detached" });
  await heat();
  const longName = "accumulatedTotal".repeat(6),
    filename = "长文件名".repeat(18) + ".mc";
  await loc("input[type=file]").setInputFiles({
    name: filename,
    mimeType: "text/plain",
    buffer: Buffer.from("int " + longName + " = 7;\nprint(" + longName + ");"),
  });
  await loc(".values").getByText("7", { exact: true }).waitFor();
  assert.equal(await loc(".fileName").getAttribute("title"), filename);
  await fit(p, shell);
  await p.setViewportSize({ width: 375, height: 812 });
  await pause();
  await fit(p, shell);
  await p.close();
  // Equivalent CSS viewports and device pixel ratios for scaled displays.
  for (const factor of [0.9, 1.1, 1.25, 1.5]) {
    const width = Math.round(1440 / factor),
      height = Math.round(900 / factor);
    const scaled = await open({ width, height }, factor);
    await scaled.waitForTimeout(260);
    await fit(scaled, shell);
    await scaled.getByTitle("进入演示模式").click();
    await scaled.locator(".flowTrace article").last().waitFor();
    await fit(scaled, [
      "header",
      ".guide",
      ".workspace",
      ".file",
      ".consoleHead",
    ]);
    await scaled.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Passed 90/110/125/150 percent simulated display scaling, long names, fast playback and rapid switching",
  );
} finally {
  await browser.close();
}

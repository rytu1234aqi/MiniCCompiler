// Stand-alone acceptance test for the distribution, using fresh browser profiles.
import { chromium } from "playwright-core";
import { serve } from "./serve.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const html = new URL("../outputs/MiniC-Showcase.html", import.meta.url);
const browser = await chromium.launch({
  channel: process.env.BROWSER || "chrome",
  headless: true,
});
const errors = [];
const stats = {
  version: readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim(),
  dateUTC: new Date().toISOString(),
  browser: browser.version(),
  platform: process.platform,
  sha256: createHash("sha256").update(readFileSync(html)).digest("hex"),
  viewport: { width: 1440, height: 900 },
};
async function page(ctx, init) {
  const p = await ctx.newPage();
  p.setDefaultTimeout(17000);
  p.on("pageerror", (e) => errors.push(e.message));
  if (init) await p.addInitScript(init);
  return p;
}
const title = (p, s) => p.getByTitle(s, { exact: true });
const value = (p, n) =>
  p.locator(".values").getByText(String(n), { exact: true }).first().waitFor();
const status = (p, t) =>
  p.locator(".saveStatus").filter({ hasText: t }).waitFor();
const select = (p, i) => p.getByLabel("切换示例").selectOption(String(i));
const stored = (p) =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem("minic.library.v2") || "[]"),
  );
async function edit(p, line) {
  await p.locator(".monaco-editor textarea").first().focus();
  await p.keyboard.press("Control+Home");
  await p.keyboard.insertText("// " + line + "\n");
}
const upload = (p, text) =>
  p
    .locator("input[type=file]")
    .setInputFiles({
      name: "stress.mc",
      mimeType: "text/plain",
      buffer: Buffer.from(text),
    });
async function resilience() {
  const server = await serve();
  const ctx = await browser.newContext({ viewport: stats.viewport });
  try {
    const url = "http://127.0.0.1:" + server.address().port + "/";
    const a = await page(ctx),
      b = await page(ctx);
    for (const p of [a, b]) {
      await p.goto(url);
      await value(p, 55);
      await status(p, "内置示例");
    }
    await edit(a, "tab_A_revision");
    await status(a, "已存本机");
    await b.waitForFunction(() =>
      document.querySelector(".saveStatus").textContent.includes("页"),
    );
    await edit(b, "tab_B_revision");
    await status(b, "本页已存入历史");
    const draft = (await stored(a))[0];
    assert.match(draft.src, /tab_A_revision/);
    assert.ok(draft.history.some((h) => h.src.includes("tab_B_revision")));
    await title(a, "最近文件与版本历史").click();
    await a.getByText("版本历史", { exact: true }).click();
    await a
      .locator(".recents button")
      .filter({ hasText: "tab_B_revision" })
      .waitFor();
    await title(a, "关闭记录").click();
    await select(b, 0);
    await value(b, 18);
    await status(b, "已存本机");
    await a.reload();
    await value(a, 18);
    await select(a, 6);
    await value(a, 55);
    await a
      .locator(".view-lines")
      .filter({ hasText: "tab_A_revision" })
      .first()
      .waitFor();
    await edit(a, "before_pagehide");
    await a.reload();
    await value(a, 55);
    assert.match((await stored(a))[0].src, /before_pagehide/);
    await b.close();
    await a.close();
    console.log("Two tabs, history, unrelated navigation, pagehide OK");
    const p = await page(ctx, () => {
      const write = Storage.prototype.setItem;
      window.deny = true;
      Storage.prototype.setItem = function (k, v) {
        if (k === "minic.library.v2" && window.deny)
          throw new DOMException("full", "QuotaExceededError");
        return write.call(this, k, v);
      };
    });
    await p.goto(url);
    await value(p, 55);
    await edit(p, "quota_test");
    await status(p, "仅本次会话");
    assert.doesNotMatch((await stored(p))[0].src, /quota_test/);
    await p.evaluate(() => (window.deny = false));
    await edit(p, "retry_write");
    await status(p, "已存本机");
    assert.match((await stored(p))[0].src, /retry_write[\s\S]*quota_test/);
    await p.close();
    const worker = await page(ctx, () => {
      window.failures = 0;
      window.Worker = class extends Worker {
        postMessage(d, ...rest) {
          if (typeof d?.id === "number" && d?.mode === "run") {
            const n = window.failures++;
            if (n === 0) {
              this.terminate();
              setTimeout(
                () =>
                  this.dispatchEvent(
                    new ErrorEvent("error", { cancelable: true }),
                  ),
                5,
              );
              return;
            }
            if (n === 1)
              return super.postMessage(
                {
                  ...d,
                  url: "data:text/javascript,throw%20Error(%22qc-import%22)",
                },
                ...rest,
              );
          }
          return super.postMessage(d, ...rest);
        }
      };
    });
    await worker.goto(url);
    await worker.getByText("编译工作线程中断", { exact: false }).waitFor();
    await worker.locator(".run").click();
    await worker.getByText("qc-import", { exact: false }).waitFor();
    await worker.locator(".run").click();
    await value(worker, 55);
    assert.equal(await worker.evaluate(() => window.failures), 3);
    await worker.evaluate(() =>
      localStorage.setItem("minic.library.v2", "{broken"),
    );
    await worker.reload();
    await status(worker, "仅本次会话");
    await edit(worker, "invalid_cache");
    await status(worker, "仅本次会话");
    assert.equal(
      await worker.evaluate(() => localStorage.getItem("minic.library.v2")),
      "{broken",
    );
    stats.recovery = [
      "multiTab",
      "sameFileHistory",
      "otherFileSwitch",
      "pagehide",
      "quotaRetry",
      "workerCrashRetry",
      "moduleImportRetry",
      "invalidStorage",
    ];
    console.log("Storage fault, worker crash and module retry OK");
  } finally {
    await ctx.close();
    server.close();
  }
}
async function offline() {
  const ctx = await browser.newContext({
    offline: true,
    viewport: stats.viewport,
  });
  try {
    const p = await page(ctx, () => {
      window.runCount = 0;
      window.Worker = class extends Worker {
        postMessage(d, ...rest) {
          if (typeof d?.id === "number" && d?.mode === "run") window.runCount++;
          return super.postMessage(d, ...rest);
        }
      };
    });
    const external = [];
    p.on("request", (req) => {
      if (/^https?:/.test(req.url())) external.push(req.url());
    });
    await p.goto(html.href);
    await value(p, 55);
    const now = () => p.evaluate(() => performance.now());
    stats.coldMs = Math.round(await now());
    await p.locator(".noteCount.infoNotes").waitFor();
    await p.locator(".consoleHead").filter({ hasText: "155 条指令" }).waitFor();
    const session = await ctx.newCDPSession(p);
    async function memory() {
      await session.send("HeapProfiler.collectGarbage");
      const { usedSize } = await session.send("Runtime.getHeapUsage");
      const { nodes, jsEventListeners } = await session.send(
        "Memory.getDOMCounters",
      );
      return {
        jsHeapMiB: +(usedSize / 1048576).toFixed(2),
        nodes,
        jsEventListeners,
      };
    }
    stats.memory = { initial: await memory() };
    const series = await p.evaluate(async () => {
      const run = document.querySelector(".run");
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      async function execute(count) {
        const n = window.runCount;
        const start = performance.now();
        for (let j = 0; j < count; j++) run.click();
        do {
          await frame();
          if (performance.now() - start > 12000) throw Error("Run timed out");
        } while (
          window.runCount === n ||
          run.getAttribute("aria-busy") === "true"
        );
        if (
          window.runCount !== n + 1 ||
          !document
            .querySelector(".consoleHead")
            .innerText.includes("155 条指令") ||
          !document.querySelector(".values")?.innerText.includes("55")
        )
          throw Error("wrong or duplicate execution");
        return performance.now() - start;
      }
      await execute(25);
      const ms = [];
      for (let i = 0; i < 100; i++) ms.push(await execute(1));
      return ms.sort((a, b) => a - b);
    });
    stats.burst = 25;
    stats.runs = {
      count: series.length,
      p50Ms: Math.round(series[49]),
      p95Ms: Math.round(series[94]),
      maxMs: Math.round(series[99]),
    };
    stats.memory.afterRuns = await memory();
    console.log("Offline startup", stats.coldMs, "runs", stats.runs);
    for (let i = 0; i < 23; i++) {
      await select(p, i);
      await p
        .locator(".consoleHead .ok")
        .filter({ hasText: "执行成功" })
        .waitFor();
      assert.equal(await p.getByLabel("切换示例").inputValue(), String(i));
    }
    await select(p, 6);
    await value(p, 55);
    stats.samples = 23;
    stats.memory.afterSamples = await memory();
    for (let i = 0; i < 20; i++) {
      await title(p, "测试与验收").click();
      await title(p, "关闭测试与验收").click();
      await p.locator("dialog[open]").waitFor({ state: "hidden" });
      await title(p, "进入演示模式").click();
      await p.locator(".flowTrace").getByText("PUSH 10").first().waitFor();
      await p.keyboard.press("Escape");
      await title(p, "进入演示模式").waitFor();
      await value(p, 55);
    }
    stats.dialogs = 20;
    stats.presentations = 20;
    stats.memory.afterDialogs = await memory();
    console.log("Samples, dialogs, presentations OK");
    await upload(p, "int i=0; while(i<1700){i=i+1;} bool done=i==1700;");
    await value(p, 1700);
    await p.getByRole("button", { name: "执行热图", exact: true }).click();
    const slider = p.getByLabel("路径步数");
    await slider.waitFor();
    await p.locator(".traceLimit").filter({ hasText: "5000" }).waitFor();
    assert.equal(await slider.getAttribute("max"), "4999");
    await slider.press("Home");
    await p.getByLabel("路径速度").selectOption("8");
    const play = title(p, "播放执行路径");
    await play.click();
    await p.waitForFunction(
      () => +document.querySelector('[aria-label="路径步数"]').value >= 100,
    );
    await play.click();
    for (const step of [4999, 1500, 3678, 0, 4998, 4999]) {
      await slider.fill(String(step));
      await p.waitForFunction(
        (n) =>
          document
            .querySelector(".detail small")
            ?.textContent.includes(n + 1 + " / 5000"),
        step,
      );
    }
    stats.trace = await p.locator(".traceLimit").innerText();
    await p.getByRole("button", { name: "执行热图", exact: true }).click();
    const large =
      "//" + "x".repeat(102400) + "\nint x=0;\n" + "x=x+1;\n".repeat(180);
    const start = await now();
    await upload(p, large);
    await value(p, 180);
    stats.large = {
      bytes: Buffer.byteLength(large),
      assignments: 180,
      importRunMs: Math.round((await now()) - start),
    };
    await edit(p, "stress_recompile");
    const typed = await now();
    await p
      .locator(".consoleHead .ok")
      .filter({ hasText: "编译通过" })
      .waitFor();
    stats.large.editToCompileMs = Math.round((await now()) - typed);
    await status(p, "已存本机");
    await select(p, 6);
    await value(p, 55);
    stats.memory.returned = await memory();
    assert.deepEqual(external, []);
    stats.externalRequests = external.length;
    console.log(
      "Long trace, large source OK",
      stats.trace,
      stats.large,
      stats.memory,
    );
  } finally {
    await ctx.close();
  }
}
try {
  await resilience();
  await offline();
  assert.deepEqual(errors, []);
  stats.pageErrors = errors.length;
  writeFileSync(
    new URL("../outputs/MiniC-QC.json", import.meta.url),
    JSON.stringify(stats, null, 2) + "\n",
  );
  console.log("QC passed", stats.version);
} finally {
  await browser.close();
}

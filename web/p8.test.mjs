import create from "./generated/wasm/studio.js";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const m = await create({
  wasmBinary: readFileSync("generated/wasm/studio.wasm"),
});
const pair = (src, mask = 65535, budget = 8, mode = "verify") =>
  JSON.parse(m.paired(src, true, mode, mask, budget));
for (const file of readdirSync("../examples").filter((f) =>
  f.endsWith(".mc"),
)) {
  const path = "../examples/" + file,
    src = readFileSync(path, "utf8"),
    x = pair(src, 65535, 2);
  const native = JSON.parse(
    execFileSync(
      "../build/minic",
      [path, "-O3", "--rv-regs=2", "--verify", "--json"],
      { encoding: "utf8", maxBuffer: 32000000 },
    ),
  );
  assert.deepEqual(x.comparison, native.comparison, file);
  assert.equal(x.comparison.stages.length, 17);
  assert.ok(
    x.comparison.stages.every((s) => s.status === "equal"),
    file,
  );
  assert.equal(x.comparison.stages.at(-1).steps, x.vm.steps, file);
  if (file.startsWith("16_"))
    assert.equal(x.profile.raw.peakBytes, pair(src, 255).profile.raw.peakBytes);
  if (file.startsWith("07_")) {
    const y = pair(src, 255);
    assert.ok(y.profile.optimized.rvSteps < y.profile.raw.rvSteps);
  }
}
for (const [src, code] of [
  ["print(7);print(4/0);", "R501"],
  ["print(7);print(3%0);", "R504"],
  ["int a[2];print(7);print(a[-1]);", "R505"],
  ["int f(){return f();}print(7);print(f());", "R506"],
]) {
  const c = pair(src).comparison;
  assert.equal(c.status, "trap");
  assert.ok(
    c.equal &&
      c.stages.every(
        (s) =>
          s.status === "trap" && s.observed.startsWith("7 → " + code + " @ "),
      ),
  );
}
const limit = pair("while(true){}").comparison;
assert.equal(limit.status, "limit");
assert.equal(limit.equal, null);
assert.ok(limit.stages.slice(1).every((x) => x.status === "skipped"));
const deep =
  Array.from(
    { length: 129 },
    (_, i) =>
      "int f" +
      i +
      "(){return " +
      (i === 128 ? 7 : "f" + (i + 1) + "()") +
      ";}",
  ).join("\n") + "\nprint(f0());";
for (const mask of [16384, 65535]) {
  const x = pair(deep, mask, 1, "run");
  assert.equal(x.comparison.status, "trap");
  assert.equal(x.vm.errorCode, "R506");
}
const { build } = await import("vite");
const bundle = await build({
  configFile: false,
  logLevel: "error",
  build: {
    write: false,
    lib: { entry: "src/quality.ts", formats: ["es"], fileName: "quality" },
  },
});
const code = (Array.isArray(bundle) ? bundle[0] : bundle).output[0].code;
const { cases, evaluate } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const compile = (s, k, b, _, verify) =>
  pair(s, k, b, verify ? "verify" : "audit");
for (const seed of [20261217, 0, 4294967295, 1337]) {
  const random = (count) =>
    cases([], { seed, count }).filter((c) => c.group === "随机程序");
  const list = random(500);
  assert.deepEqual(list.slice(0, 64), random(64));
  assert.equal(list.length, 500);
  assert.deepEqual(
    [...new Set(list.map((c) => c.expected.error).filter(Boolean))].sort(),
    ["R501", "R504", "R505", "R506"],
  );
  for (const [i, c] of list.entries()) {
    const { check } = evaluate(
      c,
      [115, 255, 65535][i % 3],
      1 + ((i + 39) % 8),
      compile,
    );
    assert.equal(
      check.id,
      "",
      seed + " / " + c.name + " " + check.detail + " " + c.src,
    );
  }
}
console.log(
  "2000 typed grammar programs passed across four reproducible seeds",
);
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER || "chrome",
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  offline: true,
});
page.setDefaultTimeout(18000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const title = (t) => page.getByTitle(t, { exact: true });
const dlg = page.getByRole("dialog", { name: "测试与验收" });
const btn = (name) => dlg.getByRole("button", { name, exact: true });
const download = async (name) => {
  const got = page.waitForEvent("download");
  await btn(name).click();
  return readFileSync(await (await got).path());
};
const shot = async (name) => {
  await page.waitForTimeout(220);
  await page.screenshot({ path: "../outputs/p8-" + name + ".png" });
};
try {
  await page.goto(pathToFileURL("../outputs/MiniC-Showcase.html").href);
  await page.locator(".consoleHead .ok").waitFor();
  await page.getByLabel("切换示例").selectOption("15");
  await page.locator(".values").filter({ hasText: "41124" }).waitFor();
  await title("测试与验收").click();
  await btn("逐阶段验证").click();
  await dlg.getByText("各阶段结果一致", { exact: true }).waitFor();
  assert.equal(await dlg.locator(".qaTrack.equal").count(), 17);
  const result = JSON.parse(await download("下载验证记录"));
  assert.equal(result.comparison.stages.at(-1).steps, 2250);
  await shot("checks");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await dlg
      .locator(".qaScroll")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
    0,
  );
  await shot("mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await btn("测试中心").click();
  await dlg.getByLabel("随机数量").fill("0");
  await dlg.getByLabel("加入当前源码").check();
  await dlg.getByLabel("预期程序输出").fill("999");
  await btn("运行全部测试").click();
  await dlg.getByText("各阶段一致，请核对预期结果").waitFor();
  await btn("回归库").click();
  const backup = await download("导出回归库"),
    entries = JSON.parse(backup);
  assert.equal(entries.length, 1);
  assert.ok(entries[0].smaller.length < entries[0].src.length);
  await page.reload();
  await page.locator(".consoleHead .ok").waitFor();
  await title("测试与验收").click();
  await btn("回归库").click();
  await dlg.getByText("已保存 1 项").waitFor();
  const upload = async (data) =>
    dlg.locator('input[type="file"]').setInputFiles({
      name: "cases.json",
      mimeType: "application/json",
      buffer: data,
    });
  await upload(backup);
  const valid = {
    ...entries[0],
    budget: 1,
    mask: 16384,
    expected: { out: "12 9 41124" },
    smaller: undefined,
  };
  await upload(Buffer.from(JSON.stringify([valid])));
  await dlg.getByText("已保存 2 项").waitFor();
  await btn("重跑回归库").click();
  await dlg.getByText("仍有差异", { exact: true }).waitFor();
  await dlg.getByText("通过", { exact: true }).waitFor();
  await dlg.locator("summary").last().click();
  await upload(Buffer.from("[{}]"));
  await dlg.getByRole("alert").waitFor();
  assert.equal(await dlg.locator(".qaStored").count(), 2);
  await title("移除此例").first().click();
  assert.equal(await dlg.locator(".qaStored").count(), 1);
  await title("移除此例").first().click();
  await upload(readFileSync("../tests/p8-regressions.json"));
  await dlg.getByText("已保存 8 项").waitFor();
  await btn("重跑回归库").click();
  await dlg.getByText("已保存 8 项 · 8 项通过").waitFor();
  await shot("regression");
  assert.deepEqual(errors, []);
  console.log(
    "P8 passed: 23 native/WASM pass histories, four traps, limit, depth, mobile, failure reduction, persistence, replay and import.",
  );
} catch (e) {
  console.error(
    (await dlg.innerText({ timeout: 2000 }).catch(() => "")).slice(0, 1100),
  );
  await page.screenshot({ path: "../build/p8-failure.png" });
  throw e;
} finally {
  await browser.close();
}

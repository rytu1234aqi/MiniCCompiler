// Pass this script via --extensionTestsPath in an isolated VS Code instance.
const vscode = require("vscode");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
exports.run = async function () {
  const extension = vscode.extensions.getExtension("minic-course.minic-studio");
  assert(extension);
  await extension.activate();
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  async function file(name, cmd) {
    const doc = await vscode.workspace.openTextDocument(path.join(root, name));
    assert.equal(doc.languageId, "minic");
    await vscode.window.showTextDocument(doc);
    return vscode.commands.executeCommand("minic." + cmd);
  }
  const sum = await file("examples/07_sum.mc", "run");
  assert.equal(sum.ok, true);
  assert(
    sum.lines.includes("sum = 55") && sum.lines.includes("correct = true"),
  );
  assert(sum.lines.some((l) => l.includes("155 步")));
  const asm = await file("examples/01_expression.mc", "compile");
  assert(asm.lines.some((l) => l.includes("PUSH 14")));
  const gui = await file("apps/graphics/clock.mc", "compile");
  assert(gui.graphics && gui.ok);
  const doc = await vscode.workspace.openTextDocument({
    language: "minic",
    content: "bool absent = 0;",
  });
  await vscode.window.showTextDocument(doc);
  const bad = await vscode.commands.executeCommand("minic.run");
  assert(!bad.ok && bad.issues.some((i) => i.code === "S303"));
  assert(
    vscode.languages
      .getDiagnostics(doc.uri)
      .some((i) => i.code === "S303" && i.range.start.character === 14),
  );
  await vscode.commands.executeCommand(
    "workbench.action.revertAndCloseActiveEditor",
  );
  console.log("MiniC extension run, compile, graphics and diagnostics passed");
  if (process.env.MINIC_TEST_LOG)
    fs.writeFileSync(
      process.env.MINIC_TEST_LOG,
      JSON.stringify({ sum, ok: true }),
    );
};

const vscode = require("vscode");
const { Worker } = require("node:worker_threads");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const runtime = (name) => path.join(__dirname, "runtime", name);

function activate(context) {
  const {
    workspace,
    commands,
    window,
    languages,
    DiagnosticSeverity: Sev,
  } = vscode;
  const diagnostics = languages.createDiagnosticCollection("minic");
  const output = window.createOutputChannel("MiniC");
  const timers = new Map(),
    jobs = new Map(),
    windows = new Set();
  const graphics = (text) => /^\s*\/\/\s*@minic-graphics\b/.test(text);
  function cancel(doc) {
    clearTimeout(timers.get(doc));
    timers.delete(doc);
    jobs.get(doc)?.stop();
  }
  function problem(doc, item) {
    const { line, col, endLine, endCol } = item.pos;
    const span = new vscode.Range(
      line - 1,
      col - 1,
      (endLine || line) - 1,
      (endCol || col + 1) - 1,
    );
    const warning = item.severity === "warning" || item.code.startsWith("W");
    const d = new vscode.Diagnostic(
      doc.validateRange(span),
      item.message,
      item.severity === "info"
        ? Sev.Information
        : warning
          ? Sev.Warning
          : Sev.Error,
    );
    d.code = item.code;
    d.source = "MiniC";
    return d;
  }
  function launch(file) {
    if (
      !workspace.isTrusted ||
      process.platform !== "win32" ||
      process.arch !== "x64"
    ) {
      throw Error("图形宿主需要 Windows x64 和受信任的本地工作区。");
    }
    const child = spawn(runtime("minic-gui.exe"), [file], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    windows.add(child);
    child.stderr.setEncoding("utf8").on("data", (data) => output.append(data));
    child.on("error", (e) =>
      window.showErrorMessage("MiniC 图形宿主启动失败。" + e.message),
    );
    child.on("close", (code) => {
      windows.delete(child);
      if (code) output.appendLine("图形程序退出码 " + code);
    });
    output.appendLine("已启动图形程序。保存后，在时钟窗口按 R 重载。");
  }
  async function build(doc, mode) {
    if (!doc || doc.languageId !== "minic") {
      if (mode !== "analyze")
        window.showInformationMessage("请先打开 .mc 文件。");
      return;
    }
    if (mode === "run" && graphics(doc.getText())) {
      if ((doc.isDirty || doc.isUntitled) && !(await doc.save())) return;
      if (doc.isClosed) doc = window.activeTextEditor?.document;
      if (
        !doc ||
        doc.uri.scheme !== "file" ||
        doc.isDirty ||
        !graphics(doc.getText())
      )
        throw Error("请先将图形程序保存为本地 .mc 文件。");
    }
    cancel(doc);
    const version = doc.version;
    const source = doc.getText();
    const level = workspace
      .getConfiguration("minic", doc.uri)
      .get("optimization", "O2");
    if (mode !== "analyze") {
      output.clear();
      output.show(true);
      output.appendLine("MiniC   /   " + path.basename(doc.fileName));
    }
    const message = await new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, "compiler.mjs"), {
        workerData: { source, mode, level },
        execArgv: [],
      });
      let finished = false;
      function finish(value, error) {
        if (finished) return;
        finished = true;
        clearTimeout(deadline);
        jobs.delete(doc);
        void worker.terminate();
        error ? reject(error) : resolve(value);
      }
      const deadline = setTimeout(
        () => finish(null, Error("编译超时。")),
        15000,
      );
      jobs.set(doc, { stop: () => finish() });
      worker.once("message", (m) => finish(m));
      worker.once("error", (err) => finish(null, err));
      worker.once("exit", () => finish(null, Error("编译线程意外结束。")));
    });
    if (!message || doc.isClosed || doc.version !== version) return;
    if (message.failure) throw Error(message.failure);
    diagnostics.set(
      doc.uri,
      message.issues.map((item) => problem(doc, item)),
    );
    if (mode !== "analyze") {
      output.appendLine(message.lines.join("\n"));
      if (!message.ok) output.appendLine("运行或编译失败，请查看“问题”面板。");
      else if (message.graphics && mode === "run") launch(doc.fileName);
    }
    return message;
  }
  function schedule(doc) {
    if (doc.languageId !== "minic") return;
    cancel(doc);
    timers.set(
      doc,
      setTimeout(
        () => build(doc, "analyze").catch((e) => output.appendLine(e.message)),
        350,
      ),
    );
  }
  const action = (mode) => () =>
    build(window.activeTextEditor?.document, mode).catch((e) =>
      window.showErrorMessage("MiniC  " + e.message),
    );
  context.subscriptions.push(
    diagnostics,
    output,
    commands.registerCommand("minic.run", action("run")),
    commands.registerCommand("minic.compile", action("compile")),
    commands.registerCommand("minic.newClock", async () => {
      const uri = await window.showSaveDialog({
        filters: { MiniC: ["mc"] },
        saveLabel: "保存时钟示例",
      });
      if (!uri) return;
      await workspace.fs.writeFile(uri, fs.readFileSync(runtime("clock.mc")));
      await window.showTextDocument(uri);
    }),
    workspace.onDidOpenTextDocument(schedule),
    workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length) schedule(document);
    }),
    workspace.onDidCloseTextDocument((doc) => {
      if (doc.languageId === "minic") {
        cancel(doc);
        diagnostics.delete(doc.uri);
      }
    }),
    {
      dispose() {
        for (const timer of timers.values()) clearTimeout(timer);
        for (const job of jobs.values()) job.stop();
        for (const child of windows) child.kill();
      },
    },
  );
  workspace.textDocuments.forEach(schedule);
}
module.exports = { activate };

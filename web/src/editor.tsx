import { stageName } from "./terminology";
import { useLab } from "./lab";
import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/editor/contrib/codeAction/browser/codeActionContributions.js";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker&inline";
import type { Pos, Result, Diagnostic } from "./types";
const rangeOf = (p: Pos) =>
  new monaco.Range(p.line, p.col, p.endLine, p.endCol);
export const fixLabel = (e: Diagnostic) =>
  e.fix === ";" ? "补上分号" : "改为 " + e.fix;
(self as any).MonacoEnvironment = { getWorker: () => new EditorWorker() };
monaco.languages.register({ id: "minic" });
monaco.languages.setMonarchTokensProvider("minic", {
  tokenizer: {
    root: [
      [/\/\/.*/, "comment"],
      [/\/\*/, "comment", "@block"],
      [/\b(int|bool|void)\b/, "type"],
      [/\b(if|while|else|return|for|break|continue|print)\b/, "keyword"],
      [/\b(true|false)\b/, "number"],
      [/[a-zA-Z_]\w*/, "identifier"],
      [/\d+/, "number"],
      [/[!<>=&|+\-*/%]+/, "operator"],
    ],
    block: [
      [/\*\//, "comment", "@pop"],
      [/./, "comment"],
    ],
  },
});
monaco.languages.setLanguageConfiguration("minic", {
  comments: { lineComment: "//", blockComment: ["/*", "*/"] },
  brackets: [
    ["[", "]"],
    ["{", "}"],
    ["(", ")"],
  ],
  autoClosingPairs: [
    { open: "[", close: "]" },
    { open: "{", close: "}" },
    { open: "(", close: ")" },
  ],
});
monaco.editor.defineTheme("studio", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "type", foreground: "00766B", fontStyle: "bold" },
    { token: "keyword", foreground: "7345BA", fontStyle: "bold" },
    { token: "number", foreground: "B3581E" },
    { token: "identifier", foreground: "233453" },
    { token: "operator", foreground: "315DA6" },
    { token: "comment", foreground: "586F89" },
  ],
  colors: {
    "editor.background": "#FFFFFF",
    "editor.foreground": "#182A40",
    "editorLineNumber.foreground": "#74869C",
    "editorLineNumber.activeForeground": "#006B61",
    "editor.lineHighlightBackground": "#F0F8F7",
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": "#C3DFFF",
    "editor.inactiveSelectionBackground": "#D9EAFF",
    "editor.selectionHighlightBackground": "#DBEBFF80",
    "editorCursor.foreground": "#00766B",
    "editorIndentGuide.background1": "#E2EAF1",
    "editorIndentGuide.activeBackground1": "#AAC5D1",
    "editorError.foreground": "#BA2738",
  },
});
export function Editor({
  src,
  change,
  locate,
  target,
  errors,
  fixAction,
  editAction,
  fontSize,
  save,
  run,
  show,
}: {
  src: string;
  change: (s: string) => void;
  locate: (line: number, col: number, selection: Pos) => void;
  target?: Pos;
  errors: Result["errors"];
  fixAction: React.MutableRefObject<((e: Diagnostic) => void) | undefined>;
  editAction: React.MutableRefObject<
    ((action: "undo" | "redo") => void) | undefined
  >;
  fontSize: number;
  save: () => void;
  run: () => void;
  show: boolean;
}) {
  const el = useRef<HTMLDivElement>(null),
    instance = useRef<monaco.editor.IStandaloneCodeEditor>(),
    action = useRef(run);
  const lab = useLab();
  const toggleRef = useRef(lab.toggleLine);
  toggleRef.current = lab.toggleLine;
  const diagnostics = useRef(errors);
  const saveRef = useRef(save);
  saveRef.current = save;
  diagnostics.current = errors;
  action.current = run;
  useEffect(() => {
    const e = (instance.current = monaco.editor.create(el.current!, {
      language: "minic",
      value: src,
      theme: "studio",
      automaticLayout: true,
      fontFamily: "Consolas, 'Microsoft YaHei', monospace",
      fontSize: 15,
      lineHeight: 26,
      lineNumbersMinChars: 4,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      padding: { top: 19 },
      smoothScrolling: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      renderWhitespace: "none",
      wordWrap: "on",
      wrappingIndent: "same",
      wordWrapBreakAfterCharacters: " \t,;{([+-/*=",
      wordWrapBreakBeforeCharacters: ")]}",
      lineDecorationsWidth: 17,
      tabSize: 4,
      folding: false,
      overviewRulerLanes: 0,
      renderLineHighlight: "all",
      scrollbar: { verticalScrollbarSize: 7, horizontalScrollbarSize: 7 },
      stickyScroll: { enabled: false },
    }));
    // Keep multiline restores stable even when Monaco picked CRLF for a
    // previously single-line model. An EOL-only change must not cancel a run.
    e.onDidChangeModelContent(() =>
      change(e.getModel()!.getValue(monaco.editor.EndOfLinePreference.LF)),
    );
    e.onDidChangeCursorSelection(({ selection: s }) =>
      locate(s.positionLineNumber, s.positionColumn, {
        line: s.startLineNumber,
        col: s.startColumn,
        endLine: s.endLineNumber,
        endCol: s.endColumn,
      }),
    );
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () =>
      action.current(),
    );
    e.onMouseDown(({ target }) => {
      if (
        target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
        target.position
      )
        toggleRef.current(target.position.lineNumber);
    });
    const model = e.getModel()!;
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
      saveRef.current(),
    );
    editAction.current = (id) => {
      e.focus();
      e.trigger("toolbar", id, null);
    };
    fixAction.current = (d) => {
      if (!d.fix || !diagnostics.current.includes(d)) return;
      e.pushUndoStop();
      e.executeEdits("minic.fix", [{ range: rangeOf(d.pos), text: d.fix }]);
      e.pushUndoStop();
      e.revealLineInCenterIfOutsideViewport(d.pos.line);
      e.focus();
    };
    const fixes = monaco.languages.registerCodeActionProvider("minic", {
      provideCodeActions(m, range) {
        const actions = diagnostics.current.flatMap((d) => {
          if (
            m !== model ||
            !d.fix ||
            e.getOption(monaco.editor.EditorOption.readOnly) ||
            !monaco.Range.areIntersectingOrTouching(range, rangeOf(d.pos))
          )
            return [];
          return [
            {
              title: fixLabel(d),
              kind: "quickfix",
              isPreferred: true,
              edit: {
                edits: [
                  {
                    resource: m.uri,
                    versionId: m.getVersionId(),
                    textEdit: { range: rangeOf(d.pos), text: d.fix },
                  },
                ],
              },
            },
          ];
        });
        return { actions, dispose() {} };
      },
    });
    return () => {
      fixes.dispose();
      editAction.current = undefined;
      fixAction.current = undefined;
      const m = e.getModel();
      e.dispose();
      m?.dispose();
    };
  }, []);
  useEffect(() => {
    const e = instance.current!;
    if (src !== e.getModel()!.getValue(monaco.editor.EndOfLinePreference.LF)) {
      e.pushUndoStop();
      e.executeEdits("restore", [
        { range: e.getModel()!.getFullModelRange(), text: src },
      ]);
      e.pushUndoStop();
      e.setPosition({ lineNumber: 1, column: 1 });
      e.setScrollTop(0);
    }
  }, [src]);
  useEffect(() => {
    instance.current!.updateOptions({
      fontSize: show ? Math.max(18, fontSize) : fontSize,
      lineHeight: Math.round((show ? Math.max(18, fontSize) : fontSize) * 1.7),
      readOnly: show,
    });
  }, [show, fontSize]);
  useEffect(() => {
    if (!target) return;
    const e = instance.current!;
    const range = new monaco.Range(
      target.line,
      target.col,
      target.endLine,
      target.endCol,
    );
    if (!e.getSelection()?.equalsRange(range)) e.setSelection(range);
    e.revealLineInCenterIfOutsideViewport(target.line);
  }, [target]);
  useEffect(
    () =>
      monaco.editor.setModelMarkers(
        instance.current!.getModel()!,
        "minic",
        errors.map(({ pos: p, message, stage, code, related, severity }) => ({
          startLineNumber: p.line,
          startColumn: p.col,
          endLineNumber: p.endLine,
          endColumn: p.endCol,
          message: stageName(stage) + " · " + message,
          code,
          relatedInformation: related
            ? [
                {
                  resource: instance.current!.getModel()!.uri,
                  ...rangeOf(related),
                  message: "首次声明",
                },
              ]
            : undefined,
          severity:
            severity === "info"
              ? monaco.MarkerSeverity.Info
              : severity === "warning"
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Error,
        })),
      ),
    [errors],
  );
  useEffect(() => {
    const e = instance.current!;
    e.updateOptions({ glyphMargin: lab.live });
  }, [lab.live]);
  useEffect(() => {
    const e = instance.current!;
    if (!lab.live) return;
    const line = lab.pcLine;
    const marks = e.createDecorationsCollection([
      ...lab.lines.map((b) => ({
        range: new monaco.Range(b.line, 1, b.line, 1),
        options: {
          glyphMarginClassName: b.condition ? "conditionalMark" : "lineMark",
          glyphMarginHoverMessage: {
            value: b.condition ? "条件断点 · " + b.condition : "行断点",
          },
        },
      })),
      ...(line
        ? [
            {
              range: new monaco.Range(line, 1, line, 1),
              options: { isWholeLine: true, className: "currentSource" },
            },
          ]
        : []),
    ]);
    if (line) e.revealLineInCenterIfOutsideViewport(line);
    return () => marks.clear();
  }, [lab.live, lab.lines, lab.pcLine]);
  return <div ref={el} className="editor" />;
}

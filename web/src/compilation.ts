import CompilerWorker from "./compiler.worker?worker&inline";
import { useEffect, useRef, useState } from "react";
import type { Result } from "./types";
type Reply = {
  id: string | number;
  result?: Result;
  ms?: string;
  error?: string;
  reply?: unknown;
};
type Job = {
  id: Reply["id"];
  mode: string;
  binary?: string;
  [key: string]: unknown;
};
type Pending = { finish: (reply: Reply) => void; cancel: () => void };

// One WASM instance backs both the editor and its debugger. Only the owner
// of a request receives its result. A dead worker cannot strand other callers.
export class CompilerClient {
  private worker?: Worker;
  private ready = false;
  private jobs = new Map<Reply["id"], Pending>();
  private fail(message: string) {
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    const waiting = [...this.jobs];
    for (const [id, job] of waiting) job.finish({ id, error: message });
  }
  private connect() {
    const worker = new CompilerWorker();
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (this.worker !== worker) return;
      this.ready = !data.error;
      this.jobs.get(data.id)?.finish(data);
    };
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault();
      this.fail("编译工作线程中断，请重新运行。");
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.fail("结果读取失败，请重新运行。");
    };
    return worker;
  }
  request(job: Job, signal: AbortSignal, receive: (data: Reply) => void) {
    if (signal.aborted) return;
    const cancel = () => {
      clearTimeout(timer);
      this.jobs.delete(job.id);
      signal.removeEventListener("abort", cancel);
    };
    const timer = window.setTimeout(
      () => this.fail("编译工作线程超时，请重新运行。"),
      60000,
    );
    this.jobs.set(job.id, {
      cancel,
      finish: (data) => {
        cancel();
        if (!signal.aborted) receive(data);
      },
    });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const worker = this.worker ?? this.connect();
      // The offline binary is only needed while initializing the module.
      worker.postMessage(this.ready ? { ...job, binary: undefined } : job);
    } catch {
      this.fail("无法启动编译工作线程，请检查浏览器设置后重新运行。");
    }
  }
  dispose() {
    for (const job of this.jobs.values()) job.cancel();
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
  }
}

type Source = {
  src: string;
  docId: string;
  opt: boolean;
  mask: number;
  live: boolean;
  url: string;
  binary?: string;
};
export function useCompilation(input: Source, clearSelection: () => void) {
  const { src, docId, opt, mask, live } = input;
  const [worker] = useState(() => new CompilerClient());
  const [data, setData] = useState<Result>(),
    [time, setTime] = useState(""),
    [busy, setBusy] = useState(true),
    [fault, setFault] = useState("");
  const heldDiagram = useRef<Result>(),
    timer = useRef<number>(),
    serial = useRef(0),
    automatic = useRef(true),
    running = useRef<{ mode: string; controller: AbortController }>();
  function send(mode: "compile" | "run") {
    window.clearTimeout(timer.current);
    if (running.current?.mode === mode) return;
    running.current?.controller.abort();
    const controller = new AbortController();
    running.current = { controller, mode };
    setBusy(true);
    setFault("");
    worker.request(
      { ...input, id: ++serial.current, mode },
      controller.signal,
      (d) => {
        running.current = undefined;
        setBusy(false);
        setFault(d.error || "");
        heldDiagram.current = undefined;
        setData(d.result);
        setTime(d.ms ?? "");
      },
    );
  }
  useEffect(() => () => worker.dispose(), [worker]);
  // A layout change alone must not rerun a program. Only the source or
  // configuration change invalidates the current result.
  useEffect(() => {
    setBusy(true);
    setFault("");
    setTime("");
    if (automatic.current) heldDiagram.current = undefined;
    else if (data) heldDiagram.current = data.errors.length ? undefined : data;
    setData(undefined);
    clearSelection();
    if (automatic.current) {
      automatic.current = false;
      send(live ? "compile" : "run");
    } else timer.current = window.setTimeout(() => send("compile"), 260);
    return () => {
      window.clearTimeout(timer.current);
      running.current?.controller.abort();
      running.current = undefined;
    };
  }, [src, docId, opt, mask]);
  return { worker, data, time, busy, fault, automatic, heldDiagram, send };
}

// Keep WASM and JSON parsing off the editor thread.
let modulePromise:
  | Promise<{
      paired: (
        src: string,
        opt: boolean,
        mode: string,
        mask: number,
        budget: number,
      ) => string;
      rvLab: (
        src: string,
        opt: boolean,
        mask: number,
        budget: number,
        run: boolean,
        graph: boolean,
        machine: number,
      ) => string;
      riscv: (
        src: string,
        opt: boolean,
        mask: number,
        budget: number,
        run: boolean,
      ) => string;
      debugOpen: (src: string, opt: boolean, mask: number) => string;
      debugMove: (request: string) => string;
      studioWithPasses: (
        src: string,
        opt: boolean,
        mode: string,
        mask: number,
      ) => string;
    }>
  | undefined;
self.onmessage = async ({
  data: { id, url, src, opt, mode, binary, mask, request },
}) => {
  try {
    const mod = await (modulePromise ??= import(/* @vite-ignore */ url).then(
      (m) =>
        m.default(
          binary
            ? {
                wasmBinary: Uint8Array.from(atob(binary), (c) =>
                  c.charCodeAt(0),
                ),
                locateFile: () => "",
              }
            : {},
        ),
    ));
    const start = performance.now();
    const compile = (active: boolean) =>
      JSON.parse(mod!.studioWithPasses(src, active, mode, mask));
    if (mode === "debug" || mode === "openDebug" || mode === "lesson") {
      const reply =
        mode === "lesson"
          ? compile(opt).events
          : JSON.parse(
              mode === "debug"
                ? mod!.debugMove(JSON.stringify(request))
                : mod!.debugOpen(src, opt, mask),
            );
      self.postMessage({ id, reply });
      return;
    }
    if (mode === "rv32") {
      const reply = JSON.parse(
        request.settings
          ? mod!.rvLab(
              src,
              opt,
              mask,
              request.budget,
              request.run,
              request.settings.graph,
              request.settings.mask,
            )
          : mod!.riscv(src, opt, mask, request.budget, request.run),
      );
      self.postMessage({ id, reply });
      return;
    }
    const result =
      mode === "analyze"
        ? compile(opt)
        : JSON.parse(mod!.paired(src, opt, mode, mask, 8));
    self.postMessage({
      id,
      result,
      ms: (performance.now() - start).toFixed(1),
    });
  } catch (e) {
    modulePromise = undefined;
    self.postMessage({ id, error: String(e) });
  }
};

import { useMemo } from "react";
import { arrayLabel, type Result, type VM } from "./types";
type Write = { step: number; value: number; index?: number };
export function lastAt(history: readonly { step: number }[], step: number) {
  let lo = 0,
    hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (history[mid].step <= step) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

// Mirror the VM's invocation/slot addresses. Array parameters use the
// caller's address, so an alias and its original share one write history.
function buildIndex(r: Result, vm: VM) {
  const width = vm.memory.length;
  const writes = new Map<number, Write[]>(),
    refs = new Map<number, number>();
  const add = (key: number, w: Write) => {
    if (!writes.has(key)) writes.set(key, []);
    writes.get(key)!.push(w);
  };
  vm.frames.forEach((f, id) => {
    if (f.fn < 0) return;
    r.functions[f.fn].params.forEach((slot, i) => {
      const key = id * width + slot;
      if (r.symbols[slot].length) refs.set(key, f.args[i]);
      else add(key, { step: f.start, value: f.args[i] });
    });
  });
  const code = (vm === r.vm ? r : r.alt!).code;
  vm.trace.forEach(({ slot, frame, array, index, value, pc }, step) => {
    if (slot >= 0)
      add((r.owners[slot] < 0 ? 0 : frame) * width + slot, { step, value });
    if (array >= 0 && (index < 0 || code[pc].text.startsWith("SET ")))
      add(array, { step, value, index });
  });
  const empty: Write[] = [];
  const address = (slot: number, frame: number) => {
    const key = (r.owners[slot] < 0 ? 0 : frame) * width + slot;
    return refs.get(key) ?? key;
  };
  const history = (slot: number, frame: number) =>
    writes.get(address(slot, frame)) ?? empty;
  function cells(key: number, step: number) {
    const data = new Array<number>(r.symbols[key % width].length).fill(0);
    const h = writes.get(key) ?? empty;
    const last = lastAt(h, step);
    let reset = last;
    while (reset >= 0 && h[reset].index !== -1) reset--;
    for (let j = reset + 1; j <= last; ++j) data[h[j].index!] = h[j].value;
    return data;
  }
  return { address, history, cells };
}
const indexes = new WeakMap<VM, ReturnType<typeof buildIndex>>();
export function useMemory(r: Result, vm: VM | undefined, step: number) {
  const data = useMemo(() => {
    if (!vm) return;
    const cached = indexes.get(vm);
    if (cached) return cached;
    const index = buildIndex(r, vm);
    indexes.set(vm, index);
    return index;
  }, [r, vm]);
  const frame = vm?.trace[step]?.frame ?? 0;
  const fn = vm?.frames[frame]?.fn ?? -1;
  const visible = (slot: number) =>
    slot < (vm?.memory.length ?? r.slotCount) &&
    (r.owners[slot] < 0 || r.owners[slot] === fn);
  const writes = useMemo(
    () =>
      r.names.map((_, i) => (data && visible(i) ? data.history(i, frame) : [])),
    [data, frame, fn, r],
  );
  function label(slot: number) {
    if (!visible(slot)) return "—";
    const s = r.symbols[slot];
    if (s?.length && data)
      return arrayLabel(s, data.cells(data.address(slot, frame), step));
    const h = writes[slot];
    return String(h[lastAt(h, step)]?.value ?? 0);
  }
  return { data, frame, fn, writes, label, visible };
}

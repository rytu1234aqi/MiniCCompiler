import { useEffect, useRef, useState } from "react";
type Sample = { src: string; name: string };
type Revision = { src: string; at: number };
type Draft = Revision & { id: string; file: string; history: Revision[] };
const key = "minic.library.v2";
const limit = 12;
function example(sample: Sample): Draft {
  return {
    id: "sample/" + sample.name,
    file: sample.name,
    src: sample.src,
    at: Date.now(),
    history: [],
  };
}
export function readSetting<T>(
  key: string,
  fallback: T,
  valid: (v: T) => boolean,
): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    if (v !== null && valid(v)) return v;
  } catch {}
  return fallback;
}
export function writeSetting(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
function validRevision(d: Revision) {
  return typeof d?.src === "string" && Number.isFinite(d.at);
}

type Snapshot = { docs: Draft[]; ok: boolean };
function read(): Snapshot {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return { docs: [], ok: true };
    const docs = JSON.parse(raw);
    if (
      Array.isArray(docs) &&
      docs.every(
        (d) =>
          validRevision(d) &&
          typeof d.file === "string" &&
          typeof d.id === "string" &&
          Array.isArray(d.history) &&
          d.history.every(validRevision),
      )
    )
      return { docs, ok: true };
  } catch {
    /* Access may be denied even when reading localStorage. */
  }
  // Do not overwrite an unreadable or malformed library.
  return { docs: [], ok: false };
}
function revision({ at, src }: Revision) {
  return { at, src };
}
function history(doc: Revision, ...older: Revision[]) {
  const seen = new Set([doc.src]);
  return older
    .filter((v) => !seen.has(v.src) && seen.add(v.src))
    .slice(0, limit)
    .map(revision);
}
function edit(doc: Draft, src: string) {
  if (doc.src === src) return doc;
  const next = { ...doc, src, at: Date.now() };
  return { ...next, history: history(next, doc, ...doc.history) };
}

// A navigation only moves a recent file to the front. Never write back a
// tab's old snapshot of unrelated documents. A stale edit is kept as a
// revision of that document, without replacing the newer saved text.
type Change = { doc: Draft; base?: string };
function merge(docs: Draft[], { doc, base }: Change) {
  const remote = docs.find((d) => d.id === doc.id);
  let next = doc;
  if (remote) {
    if (base === undefined) next = remote;
    else if (remote.src === base || remote.src === doc.src)
      next = {
        ...doc,
        history: history(doc, remote, ...remote.history, ...doc.history),
      };
    else
      next = {
        ...remote,
        history: history(remote, doc, ...remote.history, ...doc.history),
      };
  }
  return [next, ...docs.filter((d) => d.id !== doc.id)].slice(0, limit);
}
function persist(queue: Change[]): Snapshot {
  const current = read();
  if (!current.ok) return current;
  const list = queue.reduce(merge, current.docs);
  const docs = list.map((d) => ({ ...d, history: [] as Revision[] }));
  let remaining = 1500000 - docs.reduce((n, d) => n + d.src.length, 0);
  if (remaining < 0) return { ...current, ok: false };
  // Keep the newest revision of each file before older history. If a conflict
  // cannot fit, leave the previous library intact and report session-only.
  for (let k = 0; k < limit; k++)
    for (const [i, d] of list.entries()) {
      const entry = d.history[k];
      if (!entry || entry.src.length > remaining) continue;
      remaining -= entry.src.length;
      docs[i].history.push(entry);
    }
  for (const { doc, base } of queue) {
    const saved = docs.find((d) => d.id === doc.id);
    if (
      base !== undefined &&
      saved &&
      saved.src !== doc.src &&
      !saved.history.some((h) => h.src === doc.src)
    )
      return { ...current, ok: false };
  }
  if (!writeSetting(key, docs)) return { ...current, ok: false };
  return { docs, ok: true };
}

export function useLibrary(samples: Sample[]) {
  const [initial] = useState(read);
  const [list, setList] = useState(() =>
    initial.docs.length ? initial.docs : [example(samples[6])],
  );
  const current = list[0];
  const [src, setSrc] = useState(current.src);
  const [status, mark] = useState(
    !initial.ok ? "仅本次会话" : initial.docs.length ? "已存本机" : "内置示例",
  );
  const index = samples.findIndex((s) => current.id === "sample/" + s.name);
  const queue = useRef<Change[]>([]);
  const saving = useRef(false);
  const active = useRef(current);
  active.current = current;
  function sync(snapshot: Snapshot) {
    if (!snapshot.ok) {
      mark("仅本次会话");
      return;
    }
    const local = active.current;
    const other = snapshot.docs.find((d) => d.id === local.id);
    const recent = snapshot.docs.filter((d) => d.id !== local.id);
    if (!other) {
      mark("未存本机");
      setList([local, ...recent].slice(0, limit));
      return;
    }
    const stale = other.src !== local.src;
    // Do not replace a buffer in an open editor. The current shared revision
    // remains available via history even while this tab has unsaved changes.
    const top = stale
      ? { ...local, history: history(local, other, ...other.history) }
      : other;
    setList([top, ...recent].slice(0, limit));
    mark(
      !stale
        ? "已存本机"
        : other.history.some((h) => h.src === local.src)
          ? "本页已存入历史"
          : "其他页已更新",
    );
  }
  function drain() {
    if (!queue.current.length) return;
    const result = persist(queue.current);
    if (result.ok) queue.current = [];
    sync(result);
  }
  function schedule(...items: Change[]) {
    // Merge retries for the same file without losing the base of a failed edit.
    for (const item of items) {
      const prior = queue.current.find((x) => x.doc.id === item.doc.id);
      queue.current = queue.current.filter((x) => x !== prior);
      queue.current.push(
        prior?.base !== undefined
          ? {
              doc: item.base === undefined ? prior.doc : item.doc,
              base: prior.base,
            }
          : item,
      );
    }
    if (saving.current) return;
    mark("保存中…");
    const write = () => {
      saving.current = false;
      drain();
    };
    try {
      if (!navigator.locks) {
        drain();
        return;
      }
      saving.current = true;
      void navigator.locks.request(key, write).catch(write);
    } catch {
      write();
    }
  }
  function open(doc: Draft) {
    const previous = edit(current, src);
    if (doc.id === current.id) return;
    active.current = doc;
    setList(
      [doc, previous, ...list.slice(1).filter((d) => d.id !== doc.id)].slice(
        0,
        limit,
      ),
    );
    setSrc(doc.src);
    schedule(
      ...(previous !== current ? [{ doc: previous, base: current.src }] : []),
      { doc },
    );
  }
  function choose(i: number) {
    const doc = example(samples[i]);
    open(list.find((d) => d.id === doc.id) ?? doc);
  }
  function importFile(file: string, src: string) {
    const same = list.find(
      (d) => d.id.startsWith("local/") && d.file === file && d.src === src,
    );
    open(
      same ?? {
        id: "local/" + Date.now() + "-" + Math.random(),
        file,
        src,
        at: Date.now(),
        history: [],
      },
    );
  }
  function commit(next: Draft) {
    active.current = next;
    setList([next, ...list.slice(1)]);
    schedule({ doc: next, base: current.src });
  }
  function restore(value: string) {
    if (value === src) return;
    commit(edit(edit(current, src), value));
    setSrc(value);
  }
  function flush() {
    if (src !== current.src) commit(edit(current, src));
    else if (queue.current.length) schedule();
  }
  useEffect(() => {
    if (src === current.src) return;
    const timer = setTimeout(flush, 700);
    return () => clearTimeout(timer);
  }, [src, current]);
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if ((e.key === key || e.key === null) && !queue.current.length)
        sync(read());
    }
    function leave() {
      // pagehide cannot await a lock. Re-read the latest storage synchronously
      // and merge only the outstanding writes, including the last keystroke.
      const changes = queue.current.slice();
      if (src !== current.src)
        changes.push({ doc: edit(current, src), base: current.src });
      if (changes.length && persist(changes).ok) queue.current = [];
    }
    window.addEventListener("storage", refresh);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pagehide", leave);
    };
  }, [src, current]);
  return {
    src,
    setSrc,
    current,
    index,
    choose,
    restore,
    importFile,
    open,
    list,
    flush,
    status: src !== current.src ? "保存中…" : status,
  };
}

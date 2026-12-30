import dagre from "@dagrejs/dagre";
import type { Pos, Result } from "./types";
type Box = {
  title: string;
  lines: string[];
  pos: Pos;
  next: number[];
  meta: string;
  color: string;
  positions: Pos[];
};
export const colors = [
  "var(--blue)",
  "var(--green)",
  "var(--coral)",
  "var(--purple)",
];
export function boxes(
  r: Result,
  tree: boolean,
  opt: boolean,
  live: boolean,
): Box[] {
  if (tree) {
    const children = r.ast.map(() => [] as number[]);
    r.ast.forEach((node, index) => {
      if (index && node.parent >= 0) children[node.parent]?.push(index);
    });
    return r.ast.map((n, i) => ({
      title: n.kind,
      lines: n.text ? [n.text] : [],
      meta:
        n.type + (n.length ? "[" + (n.length > 0 ? n.length : "") + "]" : ""),
      pos: n.pos,
      positions: [n.pos],
      next: children[i],
      color:
        colors[
          n.kind === "Name"
            ? 1
            : n.kind === "Int"
              ? 2
              : n.kind === "Binary"
                ? 3
                : 0
        ],
    }));
  }
  const ir = opt ? r.optimized : r.raw;
  return (opt ? r.after : r.before).map((b, i) => {
    const items = ir.slice(b.begin, b.end),
      lines = items.map((x) => x.text);
    if (live)
      for (const k of ["use", "def", "in", "out"] as const)
        lines.push(
          k.toUpperCase() +
            "  { " +
            b[k].map((v) => r.names[v]).join(", ") +
            " }",
        );
    return {
      title: "BB" + i,
      lines,
      pos: items[0].pos,
      positions: items.map((x) => x.pos),
      next: b.next,
      meta: items[0].text.startsWith("function ")
        ? "ENTRY"
        : b.next.length === 2
          ? "BRANCH"
          : !b.next.length
            ? "EXIT"
            : !i
              ? "ENTRY"
              : b.next[0] <= i
                ? "LOOP"
                : "BLOCK",
      color: colors[b.next.length === 2 ? 3 : !b.next.length ? 2 : !i ? 1 : 0],
    };
  });
}

// Recognize simple pre-test loops by their CFG topology, independent of names,
// instruction counts, optimization settings or source files.
export function loopShape(nodes: Box[]) {
  if (nodes.length !== 4 || nodes[0].next.length !== 1) return;
  const test = nodes[0].next[0];
  if (test === 0 || nodes[test]?.next.length !== 2) return;
  const body = nodes[test].next.find(
    (i) => nodes[i]?.next.length === 1 && nodes[i].next[0] === test,
  );
  const exit = nodes[test].next.find((i) => nodes[i]?.next.length === 0);
  if (
    body === undefined ||
    exit === undefined ||
    new Set([0, test, body, exit]).size !== 4
  )
    return;
  return { test, body, exit };
}
export function layout(
  nodes: Box[],
  tree: boolean,
  wide: boolean,
  loop?: ReturnType<typeof loopShape>,
  compact = false,
  slim = false,
) {
  const g = new dagre.graphlib.Graph()
    .setGraph({
      rankdir: wide ? "LR" : "TB",
      nodesep: tree ? 20 : 54,
      ranksep: wide ? 28 : tree ? 48 : 56,
      marginx: wide ? 14 : tree ? 32 : 60,
      marginy: wide ? 14 : 25,
    })
    .setDefaultEdgeLabel(() => ({}));
  nodes.forEach((b, i) => {
    g.setNode(String(i), {
      width: Math.max(
        tree
          ? Math.max(
              wide ? 101 : 116,
              b.title.length * 8 + b.meta.length * 7 + 42,
            )
          : slim
            ? 206
            : 250,
        ...b.lines.map((x) =>
          Math.min(
            580,
            x.length * (tree ? 8.7 : slim ? 9 : 10) + (slim ? 26 : 44),
          ),
        ),
      ),
      height: compact
        ? 42 + b.lines.length * 22
        : 36 +
          (b.lines.length
            ? b.lines.length * (tree ? 22 : 24) + (tree ? 17 : 20)
            : 0),
    });
    b.next.forEach((j) => {
      const labelled = !tree && !loop && (b.next.length > 1 || j <= i);
      g.setEdge(
        String(i),
        String(j),
        labelled ? { width: 62, height: 20, labelpos: "c" } : {},
      );
    });
  });
  if (loop) {
    const { test, body, exit } = loop;
    const [a, b, c, d] = [0, test, body, exit].map((i) => g.node(String(i)));
    const left = (slim ? 10 : 24) + Math.max(a.width, d.width) / 2;
    const right =
      left +
      Math.max(a.width, d.width) / 2 +
      (slim ? 74 : 102) +
      Math.max(b.width, c.width) / 2;
    const top = (compact ? 11 : 22) + Math.max(a.height, b.height) / 2;
    const bottom =
      top +
      Math.max(a.height, b.height) / 2 +
      (compact ? 48 : 74) +
      Math.max(c.height, d.height) / 2;
    const far = right + Math.max(b.width, c.width) / 2 + (slim ? 48 : 68);
    Object.assign(g.graph(), {
      width: far + 53,
      height: bottom + Math.max(c.height, d.height) / 2 + (compact ? 11 : 22),
    });
    [
      [a, left, top],
      [b, right, top],
      [c, right, bottom],
      [d, left, bottom],
    ].forEach(([n, x, y]) => Object.assign(n, { x, y }));
    const edge = (
      from: number,
      to: number,
      points: number[][],
      label?: number[],
    ) => {
      Object.assign(g.edge(String(from), String(to)), {
        points: points.map(([x, y]) => ({ x, y })),
        label,
      });
    };
    edge(
      0,
      test,
      [
        [left + a.width / 2, top],
        [right - b.width / 2, top],
      ],
      [(left + a.width / 2 + right - b.width / 2) / 2, top],
    );
    const cross = (top + b.height / 2 + bottom - c.height / 2) / 2;
    edge(
      test,
      body,
      [
        [right, top + b.height / 2],
        [right, bottom - c.height / 2],
      ],
      [right, cross],
    );
    edge(
      test,
      exit,
      [
        [right - b.width * 0.32, top + b.height / 2],
        [right - b.width * 0.32, cross],
        [left, cross],
        [left, bottom - d.height / 2],
      ],
      [(left + right - b.width * 0.32) / 2, cross],
    );
    edge(
      body,
      test,
      [
        [right + c.width / 2, bottom],
        [far, bottom],
        [far, top],
        [right + b.width / 2, top],
      ],
      [far, (top + bottom) / 2],
    );
    return g;
  }
  dagre.layout(g);
  return g;
}
export function ringOrder<T extends { slot: number }>(
  nodes: T[],
  neighbors: Map<number, Set<number>>,
) {
  const ring = nodes.slice();
  const n = ring.length;
  if (n < 4 || n > 26) return ring;
  const rank = new Map(ring.map((v, i) => [v.slot, i]));
  for (let pass = 0; pass < n; ++pass) {
    let moved = false;
    for (let i = 0; i < n - 1; i++) {
      const a = ring[i],
        b = ring[i + 1];
      const distance = (s: number) => (rank.get(s)! - i + n) % n;
      let gain = 0;
      for (const x of neighbors.get(a.slot)!) {
        if (x === b.slot) continue;
        for (const y of neighbors.get(b.slot)!) {
          if (y === a.slot || x === y) continue;
          gain += distance(x) < distance(y) ? 1 : -1;
        }
      }
      if (gain <= 0) continue;
      ring[i] = b;
      ring[i + 1] = a;
      rank.set(a.slot, i + 1);
      rank.set(b.slot, i);
      moved = true;
    }
    if (!moved) break;
  }
  return ring;
}

import type { Pos, Result } from "./types";
export function same(a: Pos, b?: Pos) {
  return (
    !!b &&
    a.line === b.line &&
    a.col === b.col &&
    a.endLine === b.endLine &&
    a.endCol === b.endCol
  );
}
function contains(a: Pos, b: Pos) {
  const point = b.line === b.endLine && b.col === b.endCol;
  return (
    (a.line < b.line || (a.line === b.line && a.col <= b.col)) &&
    (a.endLine > b.endLine ||
      (a.endLine === b.endLine &&
        (point ? a.endCol > b.endCol : a.endCol >= b.endCol)))
  );
}
export function focus(r: Result, selection?: Pos) {
  let node = -1;
  // The last matching node in preorder is the narrowest enclosing expression.
  if (selection)
    r.ast.forEach((n, i) => {
      if (contains(n.pos, selection)) node = i;
    });
  if (node === 0 && r.ast[0].kind === "Program") node = -1;
  const leaf = node;
  const owners = new Set(r.raw.map((x) => x.node));
  // A declaration group, short-circuit expression or statement may own
  // instructions through several descendants, including both branch tests.
  while (
    node >= 0 &&
    !owners.has(node) &&
    !["Declarations", "Block"].includes(r.ast[node].kind)
  )
    node = r.ast[node].parent;
  const raw = new Set<number>(),
    related = new Set<number>();
  if (node >= 0) {
    const owner = r.ast[node];
    const includeChildren =
      [
        "Declarations",
        "Block",
        "Decl",
        "Assign",
        "Return",
        "If",
        "While",
        "For",
        "Compound",
        "Print",
        "Prefix",
        "Postfix",
        "Function",
        "Call",
        "Index",
        "IndexAssign",
      ].includes(owner.kind) || ["&&", "||"].includes(owner.text);
    const subtree = new Set([node]);
    if (includeChildren)
      for (
        let i = node + 1;
        i < r.ast.length && subtree.has(r.ast[i].parent);
        ++i
      )
        subtree.add(i);
    r.raw.forEach((x, i) => {
      if (subtree.has(x.node)) {
        raw.add(i);
        related.add(i);
      }
    });
  }
  // Global propagation may cross a back edge. Follow the dependency graph
  // to a fixed point instead of assuming increasing definition indices.
  const uses: number[][] = r.changes.map(() => []);
  r.changes.forEach((x, i) => x.sources.forEach((k) => uses[k].push(i)));
  for (const k of related) for (const use of uses[k] || []) related.add(use);
  const optimized = new Set<number>();
  r.optimized.forEach((x, i) => {
    if (related.has(x.origin)) optimized.add(i);
  });
  const indices = r.optimize ? optimized : raw;
  const ast = r.ast[leaf],
    owner = r.ast[node];
  const pos = ast?.pos || selection;
  return {
    leaf,
    node,
    raw,
    optimized,
    ast,
    owner,
    pos,
    indices,
    token: (p: Pos) => !!pos && contains(pos, p),
    symbol: (slot: number) => ast?.slot === slot,
    matches: (p: Pos) => same(p, pos) || same(p, owner?.pos),
  };
}
export type Focus = ReturnType<typeof focus>;

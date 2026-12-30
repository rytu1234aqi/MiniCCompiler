export type Pos = {
  line: number;
  col: number;
  endLine: number;
  endCol: number;
};
export type Item = { text: string; pos: Pos };
export type Sym = {
  name: string;
  type: string;
  slot: number;
  scope: number;
  length: number;
  fn: number;
  pos: Pos;
};
export type Block = {
  rounds: number;
  history: { round: number; in: number[]; out: number[] }[];
  begin: number;
  end: number;
  next: number[];
  in: number[];
  out: number[];
  def: number[];
  use: number[];
};
export type VM = {
  frames: {
    fn: number;
    parent: number;
    pc: number;
    start: number;
    end: number;
    args: number[];
    result: number;
  }[];
  calls: number;
  depth: number;
  arrays: number[][];
  output: string[];
  memory: number[];
  hits: number[];
  blockHits: number[];
  edgeHits: number[][];
  steps: number;
  error: string;
  errorCode: string;
  pos: Pos;
  trace: {
    pc: number;
    frame: number;
    array: number;
    index: number;
    slot: number;
    value: number;
    stack: number[];
    edge: number;
    outputIndex: number;
  }[];
};
type IR = Item & {
  origin: number;
  node: number;
  reads: number[];
  write: number;
};
type Instruction = Item & { ir: number; originalPc: number; block: number };
export type Diagnostic = {
  severity?: "info" | "warning";
  message: string;
  stage: string;
  pos: Pos;
  code: string;
  fix?: string;
  related?: Pos;
};
export type Variant = {
  slotCount: number;
  code: Instruction[];
  preCode: Instruction[];
  maxStack: number;
  eliminated: number[];
  vm?: VM;
};
export type Definition = {
  id: number;
  name: string;
  slot: number;
  row: number;
  block: number;
  constant?: number;
};
export type Phi = {
  dst: Definition;
  inputs: (Definition & { pred: number; live: boolean })[];
};
export type DomBlock = {
  fn: number;
  idom: number;
  dom: number[];
  frontier: number[];
  pred: number[];
  children: number[];
  edges: number[];
  reachable: boolean;
  executable: boolean;
  phis: Phi[];
};
export type Comparison = {
  raw: number;
  optimized: number;
  equal: boolean | null;
  status: "equal" | "trap" | "limit" | "different";
  detail: string;
  checked: number;
  first: string;
  stages: {
    pass: number;
    title: string;
    observed: string;
    status: "equal" | "trap" | "limit" | "different" | "skipped";
    detail: string;
    steps: number;
    rvSteps: number;
  }[];
};
export type Result = Variant & {
  warnings: Diagnostic[];
  ssa: {
    blocks: DomBlock[];
    rows: {
      block: number;
      text: string;
      restored: string;
      defs: Definition[];
      a: number;
      b: number;
    }[];
    effects: {
      reads: number[];
      writes: number[];
      readsArgs: number[];
      writesArgs: number[];
      io: boolean;
      trap: boolean;
      recursive: boolean;
      calls: number[];
    }[];
  };
  alt?: Variant;
  errors: Diagnostic[];
  passes: number;
  stages: {
    order: number[];
    title: string;
    enabled: boolean;
    pass: number;
    before: number;
    after: number;
    changes: {
      origin: number;
      before: string;
      after: string;
      reason: string;
    }[];
  }[];
  optimize: boolean;
  tokens: (Item & { kind: string })[];
  ast: (Item & {
    kind: string;
    type: string;
    parent: number;
    slot: number;
    length: number;
    fn: number;
  })[];
  symbols: Sym[];
  names: string[];
  owners: number[];
  functions: {
    name: string;
    type: string;
    entry: number;
    params: number[];
    types: string[];
    pos: Pos;
  }[];
  raw: IR[];
  optimized: IR[];
  changes: { sources: number[]; reasons: string[] }[];
  comparison?: Comparison;
  before: Block[];
  after: Block[];
  propagated: number;
  folded: number;
  removed: number;
};
export type Jump = (pos: Pos) => void;
export function display(s: Sym, v: number) {
  return s.type === "bool" ? String(!!v) : String(v);
}
export function typeLabel(s: Sym) {
  return s.type + (s.length ? "[" + (s.length > 0 ? s.length : "") + "]" : "");
}
export function arrayLabel(s: Sym, values: number[]) {
  return (
    "[" +
    values
      .slice(0, 12)
      .map((x) => display(s, x))
      .join(", ") +
    (values.length > 12 ? ", …" : "") +
    "]"
  );
}

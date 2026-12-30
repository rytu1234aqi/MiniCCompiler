import { groups, type Check, type Case } from "./quality";
export type Regression = Case &
  Pick<Check, "mask" | "budget" | "seed" | "smaller">;
export const key = "minic.regression.v1";
export const signature = (c: Regression) =>
  JSON.stringify([c.src, c.expected, c.mask, c.budget]);
export function merge(saved: Regression[], incoming: Regression[]) {
  const index = new Map(saved.map((c) => [signature(c), c]));
  for (const {
    group,
    name,
    src,
    expected,
    mask,
    budget,
    seed,
    smaller,
  } of incoming) {
    const item = { group, name, src, expected, mask, budget, seed, smaller };
    index.set(signature(item), item);
  }
  return [...index.values()];
}
export function parseLibrary(text: string): Regression[] {
  const data = JSON.parse(text);
  const int = (x: number, min: number, max: number) =>
    Number.isInteger(x) && x >= min && x <= max;
  if (
    !Array.isArray(data) ||
    !data.every(
      (c) =>
        c &&
        groups.includes(c.group) &&
        typeof c.src === "string" &&
        typeof c.name === "string" &&
        int(c.mask, 0, 65535) &&
        int(c.budget, 1, 8) &&
        (c.seed === undefined || int(c.seed, 0, 4294967295)) &&
        (c.smaller === undefined || typeof c.smaller === "string") &&
        typeof c.expected?.out === "string" &&
        (c.expected.error === undefined ||
          typeof c.expected.error === "string") &&
        (c.expected.vars === undefined ||
          (c.expected.vars &&
            typeof c.expected.vars === "object" &&
            !Array.isArray(c.expected.vars) &&
            Object.values(c.expected.vars).every((v) =>
              (Array.isArray(v) ? v : [v]).every((x) =>
                int(x, -2147483648, 2147483647),
              ),
            ))),
    )
  )
    throw Error("无法识别回归库，请导入本工作台导出的 JSON 文件。");
  return merge([], data);
}
export function loadLibrary() {
  try {
    return parseLibrary(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}

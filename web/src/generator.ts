import grammar from "../../docs/MiniC.ebnf?raw";
import type { Case } from "./quality";
// The operator alternatives are read from the course grammar. Expand its
// bounded, typed subset, synthesizing a value with each subtree.
function terminals(rule: string) {
  const body = grammar.match(
    new RegExp("^" + rule + "\\s*=([^;]+);", "m"),
  )?.[1];
  if (!body) throw Error("缺少文法规则 " + rule);
  return Array.from(body.matchAll(/"([^"]+)"/g), (x) => x[1]);
}
const math = [...terminals("sum"), ...terminals("term")],
  relation = [...terminals("relation"), ...terminals("equality")],
  logic = [...terminals("expr"), ...terminals("conjunction")];
type Expr<T> = { text: string; value: T };
function generate(seed: number, k: number): Case {
  let state = (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  const roll = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
  const pick = <T>(list: T[]) => list[roll(list.length)];
  const a = roll(201) - 100,
    b = roll(9) + 1,
    n = roll(8) + 3;
  function int(depth: number): Expr<number> {
    if (!depth || !roll(5)) {
      const v = pick([0, b, roll(100), 2147483647, 65536]);
      return pick([
        { text: "a", value: a },
        { text: "b", value: b },
        { text: String(v), value: v },
      ]);
    }
    const x = int(depth - 1);
    if (!roll(6)) return { text: "(-(" + x.text + "))", value: -x.value | 0 };
    const op = pick(math);
    let y = int(depth - 1);
    if (!y.value && (op === "/" || op === "%")) y = { text: "b", value: b };
    const u = x.value,
      v = y.value;
    const value =
      op === "+"
        ? u + v
        : op === "-"
          ? u - v
          : op === "*"
            ? Math.imul(u, v)
            : op === "/"
              ? Math.trunc(u / v)
              : u % v;
    return {
      text: "(" + x.text + " " + op + " " + y.text + ")",
      value: value | 0,
    };
  }
  function bool(depth: number): Expr<boolean> {
    if (depth && roll(3)) {
      const x = bool(depth - 1);
      if (!roll(4)) return { text: "!(" + x.text + ")", value: !x.value };
      const y = bool(depth - 1),
        op = pick(logic);
      return {
        text: "(" + x.text + " " + op + " " + y.text + ")",
        value: op === "&&" ? x.value && y.value : x.value || y.value,
      };
    }
    const x = int(2),
      y = int(2),
      op = pick(relation),
      u = x.value,
      v = y.value;
    return {
      text: "(" + x.text + " " + op + " " + y.text + ")",
      value:
        op === "<"
          ? u < v
          : op === ">"
            ? u > v
            : op === ">="
              ? u >= v
              : op === "<="
                ? u <= v
                : op === "=="
                  ? u === v
                  : u !== v,
    };
  }
  const make = (
    title: string,
    src: string,
    out: string,
    vars?: Case["expected"]["vars"],
    error?: string,
  ): Case => ({
    name: "随机 #" + (k + 1) + " · " + title,
    group: "随机程序",
    src,
    expected: { out, vars, error },
  });
  const decl = "int a=" + a + ", b=" + b + ";\n";
  switch (k % 10) {
    case 0:
    case 1: {
      const x = int(3 + roll(3)),
        test = bool(1 + roll(3)),
        y = int(3);
      let v = x.value;
      const lines = [
        decl + "int v=" + x.text + ";",
        "bool ok=" + test.text + ";",
        "if(ok) v+=" + y.text + "; else v-=" + y.text + ";",
      ];
      v = (v + (test.value ? y.value : -y.value)) | 0;
      for (let i = roll(4); i > 0; i--) {
        const z = int(2),
          add = roll(2);
        lines.push("v " + (add ? "+=" : "*=") + " " + z.text + ";");
        v = add ? (v + z.value) | 0 : Math.imul(v, z.value);
      }
      lines.push("print(ok); print(v);");
      return make("类型化表达式", lines.join("\n"), test.value + " " + v, {
        ok: +test.value,
        v,
      });
    }
    case 2: {
      const stop = 2 + roll(5),
        skip = roll(3);
      let v = a;
      for (let i = 0; i < n; i++)
        for (let j = 1; j <= b + 2; j++) {
          if ((i + j) % 3 === skip) continue;
          if (j > stop) break;
          v += i % 2 ? j : -j;
        }
      return make(
        "嵌套循环",
        `int v=${a};
for(int i=0;i<${n};i++){
  int j=0;
  while(j<${b + 2}){
    j++;
    if((i+j)%3==${skip}) continue;
    if(j>${stop}) break;
    if(i%2!=0) v+=j; else v-=j;
  }
}
print(v);`,
        String(v),
        { v },
      );
    }
    case 3: {
      let v = a;
      for (let i = 1; i <= n; i++) v = (Math.imul(v, b) + i) | 0;
      return make(
        "递归",
        `int rec(int n){
  if(n==0) return ${a};
  return rec(n-1)*${b}+n;
}
int v=rec(${n}); print(v);`,
        String(v),
        { v },
      );
    }
    case 4: {
      const v = a + Math.ceil(n / 2) * b - Math.floor(n / 2);
      return make(
        "互递归",
        `int left(int n){if(n<=0)return ${a}; return right(n-1)+${b};}
int right(int n){if(n<=0)return ${a}; return left(n-1)-1;}
int v=left(${n}); print(v);`,
        String(v),
        { v },
      );
    }
    case 5: {
      const v = (a + b) * 2;
      return make(
        "数组别名",
        `int mutate(int x[],int y[]){
  x[0]+=y[1]; y[0]+=x[0]; return x[0];
}
int data[]={${a},${b}};
int v=mutate(data,data);
print(v); print(data[0]);`,
        v + " " + v,
        { v, data: [v, b] },
      );
    }
    case 6: {
      const run = a < 0,
        v = a + (run ? 1 : 0);
      return make(
        "短路副作用",
        decl +
          `bool ok=(a<0 && a++<0) || (b==0 && 1/b>1);
print(ok);print(a);`,
        run + " " + v,
        { ok: +run, a: v },
      );
    }
    case 7: {
      const x = (2147483647 + b) | 0,
        v = Math.imul(x, n);
      return make(
        "整数边界",
        `int x=2147483647+${b};
int v=x*${n};
print(v);print((0-2147483647-1)/(-1));`,
        v + " -2147483648",
        { v },
      );
    }
    case 8: {
      const op = roll(2) ? "/" : "%";
      return make(
        "零除异常",
        decl + `print(a); print(a${op}(b-${b}));`,
        String(a),
        undefined,
        op === "/" ? "R501" : "R504",
      );
    }
    default:
      if (Math.floor(k / 10) % 2)
        return make(
          "递归超限",
          `int down(int x){ if(x==0)return 1;return down(x-1); }
print(${a}); print(down(${128 + n}));`,
          String(a),
          undefined,
          "R506",
        );
      return make(
        "数组越界",
        `int data[]={${a},${b}}; print(data[0]); print(data[${roll(2) ? -b : n}]);`,
        String(a),
        undefined,
        "R505",
      );
  }
}
export function randomCases(seed: number, count: number) {
  return Array.from({ length: count }, (_, k) => generate(seed, k));
}

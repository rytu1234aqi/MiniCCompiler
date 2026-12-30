import { useEffect } from "react";
import { BookOpen, X, WandSparkles } from "lucide-react";
import type { Diagnostic, Jump } from "./types";
type Advice = [string, string, string];
const stages: Record<string, string> = {
  L: "词法分析",
  P: "语法分析",
  S: "语义分析",
  C: "目标代码校验",
  R: "虚拟机执行",
  W: "静态分析",
};
const guide: Record<string, Advice> = {
  L100: [
    "输入上限",
    "扫描前先检查源文件大小，精简注释或拆分示例。",
    "int x = 1;",
  ],
  L101: [
    "字符与词素",
    "词法器无法把这个字符归入合法的单词。检查全角标点和运算符。",
    "int price = 3;",
  ],
  L102: [
    "标识符规则",
    "变量名必须以字母或下划线开头，数字可以放在后面。",
    "int score2 = 0;",
  ],
  L103: [
    "块注释",
    "扫描器直到文件末尾仍在注释状态。补齐结束标记。",
    "/* 注释内容 */",
  ],
  L104: ["标识符长度", "缩短名称，避免超过 96 个字符。", "int subtotal = 0;"],
  P201: [
    "语句边界",
    "解析器读完一条语句后需要分号。补在表达式末尾、行注释之前。",
    "int count = 1;",
  ],
  P202: [
    "终结符匹配",
    "检查提示中要求的符号及其配对位置。条件要有圆括号，语句块要有花括号。",
    "if (true) { print(1); }",
  ],
  P203: [
    "声明与标识符",
    "此处需要一个合法的名称。关键字不能作为变量名。",
    "int value = 0;",
  ],
  P204: [
    "表达式文法",
    "此处需要一个操作数。检查等号或运算符后是否漏写表达式。",
    "int n = (2 + 3) * 4;",
  ],
  P205: [
    "函数形参",
    "每个形参都要声明类型，数组形参在名字后加方括号。",
    "int first(int a[]) { return a[0]; }",
  ],
  P206: [
    "数组声明",
    "用 1 到 1024 的整数指定长度，或让初始化列表决定长度。",
    "int a[] = {2, 3};",
  ],
  S301: [
    "词法作用域与名称绑定",
    "沿当前作用域向外查找，没有找到这个名字。先检查拼写、声明顺序和花括号。",
    "int count = 1; print(count);",
  ],
  S302: [
    "符号表与重定义",
    "同一作用域已有这个名称。若要修改值，去掉第二次声明的类型。",
    "int total = 1; total = 2;",
  ],
  S303: [
    "静态类型检查",
    "运算、赋值与调用需要匹配的类型。MiniC 区分 int 和 bool，条件需要布尔表达式。",
    "int x = 2; bool ok = x != 0;",
  ],
  S304: [
    "整数表示",
    "整数字面量应在 int32 正值范围内，最小值可以由减法构造。",
    "int low = -2147483647 - 1;",
  ],
  S305: [
    "循环控制",
    "break 和 continue 依赖循环提供的出口或下一轮入口。",
    "while (true) { break; }",
  ],
  S310: [
    "函数定义与程序入口",
    "检查函数重名、入口签名和顶层可执行语句的位置。",
    "int main() { return 0; }",
  ],
  S311: [
    "实参与形参",
    "按声明顺序传入对应数量和类型的参数。",
    "int add(int a,int b){return a+b;} print(add(2,3));",
  ],
  S312: [
    "返回路径",
    "非 void 函数不能沿可达路径走到末尾。检查每条分支的返回值，void 函数用空 return。",
    "int f(bool ok) { if (ok) return 1; return 0; }",
  ],
  S313: [
    "函数名解析",
    "调用需要可见的函数定义。检查是否使用了同名变量。",
    "int twice(int n){return n*2;} print(twice(3));",
  ],
  S314: [
    "数组初始化",
    "初始化元素总数超过容量。增加长度或省略显式长度。",
    "int a[] = {1, 2, 3};",
  ],
  S315: [
    "数组与标量",
    "数组通过下标读写，print 接收单个 int 或 bool。",
    "int a[2]; a[0] = 1; print(a[0]);",
  ],
  R500: ["执行入口", "先解决编译错误并生成可执行的字节码。", "print(1);"],
  R501: [
    "短路求值与除零保护",
    "先检查除数，避免在它为零时计算右侧的除法。",
    "int d=0; if (d != 0) print(12 / d);",
  ],
  R502: [
    "循环终止",
    "本次执行耗尽步数。检查循环变量是否沿每条路径向退出条件推进。",
    "int i=0; while(i<10) i++;",
  ],
  R503: [
    "操作数栈",
    "检查失败指令的输入个数和数组引用的存活期。",
    "PUSH 1 → PRINT → HALT",
  ],
  R504: [
    "取余运算",
    "取余也要求除数非零，先判断再求余。",
    "int d=2; if (d != 0) print(5 % d);",
  ],
  R505: [
    "下标与边界检查",
    "长度为 n 的数组合法下标从 0 到 n−1。检查循环上界及负下标。",
    "int a[3]; for(int i=0;i<3;i++) print(a[i]);",
  ],
  R506: [
    "递归与调用栈",
    "调用超过 128 层。检查基例是否能到达，必要时改成循环。",
    "int f(int n){if(n<=0)return 0;return f(n-1);}",
  ],
  R507: [
    "栈帧资源",
    "递归时每一层都持有局部数组。可改为向子调用传入已有数组。",
    "int first(int a[]){return a[0];}",
  ],
  W601: [
    "变量读取",
    "变量声明后没有被读取。检查是否遗漏使用，或移除无用声明。",
    "int n=3; print(n);",
  ],
  W602: [
    "控制流可达性",
    "没有可执行路径进入该位置。检查无条件跳转、常量分支和提前返回。",
    "int f(){print(1); return 1;}",
  ],
  W603: [
    "遮蔽与名称绑定",
    "内层同名声明会临时隐藏外层变量。可改用不同名称。",
    "int x=1; {int y=2; print(x+y);}",
  ],
  W604: [
    "常量传播",
    "在当前可达路径中条件只有一个可能结果。检查比较符和变量来源。",
    "bool positive(int n){return n>0;}",
  ],
  W607: [
    "递归调用环",
    "分析没有发现能避开该调用环的返回路径。检查是否有可达基例。",
    "int f(int n){if(n<=0)return 0;return f(n-1);}",
  ],
  W608: [
    "变量活跃性",
    "该值尚未被读取就被覆盖或离开作用域。移除写入前先确认右侧没有副作用。",
    "int x=2; print(x);",
  ],
};
guide.W605 = guide.R505;
guide.W606 = guide.R501;
export function DiagnosticLesson({
  item: e,
  src,
  go,
  close,
  fix,
}: {
  item: Diagnostic;
  src: string;
  go: Jump;
  close: () => void;
  fix?: (d: Diagnostic) => void;
}) {
  useEffect(() => {
    const key = (k: KeyboardEvent) => {
      if (k.key === "Escape") close();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  const p = e.pos,
    raw = src.split("\n")[p.line - 1] ?? "",
    a = p.col - 1,
    b = p.endLine === p.line ? p.endCol - 1 : raw.length;
  const [topic, why, sample] =
    guide[e.code === "W606" && e.message.includes("取余") ? "R504" : e.code] ??
    (e.code.startsWith("C")
      ? [
          "栈式字节码校验",
          "目标代码需要合法操作数和跳转地址，汇合点必须保持相同栈高。请核查编译器生成的指令序列。",
          "PUSH 1 → PUSH 2 → ADD → PRINT → HALT",
        ]
      : [
          "错误恢复与分析上限",
          "从第一条报错开始，缩短嵌套表达式并逐条检查。",
          "int x=1; print(x);",
        ]);
  return (
    <aside className="p5 remedyCard" aria-label="诊断讲解">
      <div className="remedyTitle">
        <BookOpen />
        <b>
          {stages[e.code[0]]} · {e.code}
        </b>
        <button onClick={() => go(p)}>
          第 {p.line} 行，第 {p.col} 列
        </button>
        <button title="关闭讲解" onClick={close}>
          <X />
        </button>
      </div>
      <h3>{topic}</h3>
      <pre>
        {raw.slice(0, a)}
        <mark>{raw.slice(a, b) || "▏"}</mark>
        {raw.slice(b)}
      </pre>
      <strong>{e.message}</strong>
      <p>{why}</p>
      <small>{e.fix ? "修复预览" : "参考写法"}</small>
      <pre className="correct5">
        {e.fix ? raw.slice(0, a) + e.fix + raw.slice(b) : sample}
      </pre>
      {e.fix && fix ? (
        <button
          className="primary5"
          onClick={() => {
            fix(e);
            close();
          }}
        >
          <WandSparkles />
          应用修复
        </button>
      ) : (
        <small>请根据程序意图手动检查此处。</small>
      )}
    </aside>
  );
}

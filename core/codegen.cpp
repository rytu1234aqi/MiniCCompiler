#include "minic.hpp"
#include "timing.hpp"
#include <algorithm>
#include <map>
namespace minic {
int verify(const vector<Instruction> &code, int slots,
           const vector<Function> &functions) {
  const int n = (int)code.size();
  if (!n || code.back().op != "HALT")
    throw Error{"verify", "缺少 HALT", {}, "C401"};
  static const std::set<string> binary = {"ADD", "SUB", "MUL", "SHL",
                                          "DIV", "MOD", "EQ",  "NE",
                                          "LT",  "LE",  "GT",  "GE"};
  vector<int> height(n, -1), work;
  vector<int> region(n, -1), entry(functions.size(), -1);
  int fn = -1;
  for (int k = 0; k < n; k++) {
    auto &i = code[k];
    if (i.op == "CALL" || i.op == "ENTER") {
      if (i.arg < 0 || i.arg >= (int)functions.size())
        throw Error{"verify", "无效函数编号", i.pos, "C408"};
      if (i.op == "ENTER") {
        if (entry[i.arg] >= 0)
          throw Error{"verify", "函数入口重复", i.pos, "C408"};
        entry[fn = i.arg] = k;
      }
    }
    if (i.op == "RET" || i.op == "RET_VOID")
      if (fn < 0 || (i.op == "RET_VOID") != (functions[fn].type == "void"))
        throw Error{"verify", "返回类型错误", i.pos, "C408"};
    region[k] = fn;
  }
  for (auto e : entry)
    if (e < 0)
      throw Error{"verify", "缺少函数入口", {}, "C408"};
  int peak = 0;
  for (int root = 0; root < n; ++root) {
    if (height[root] >= 0)
      continue;
    // A disconnected component starts after an unconditional branch.
    height[root] = 0;
    work.push_back(root);
    while (!work.empty()) {
      int k = work.back();
      work.pop_back();
      auto &i = code[k];
      auto &op = i.op;
      int need = 0, push = 0;
      if (op == "CALL") {
        need = (int)functions[i.arg].params.size();
        push = functions[i.arg].type != "void";
      } else if (op == "SET")
        need = 2;
      else if (op == "GET")
        need = push = 1;
      else if (op == "RET")
        need = 1;
      else if (op == "RET_VOID" || op == "ARRAY" || op == "ENTER")
        need = 0;
      else if (op == "LOAD" || op == "PUSH" || op == "REF")
        push = 1;
      else if (op == "STORE" || op == "JZ" || op == "PRINT" ||
               op == "PRINT_BOOL")
        need = 1;
      else if (op == "NEG" || op == "NOT")
        need = push = 1;
      else if (binary.contains(op)) {
        need = 2;
        push = 1;
      } else if (op != "JMP" && op != "HALT")
        throw Error{"verify", "未知指令", i.pos, "C402"};
      if ((op == "LOAD" || op == "STORE" || op == "GET" || op == "SET" ||
           op == "ARRAY" || op == "REF") &&
          (i.arg < 0 || i.arg >= slots))
        throw Error{"verify", "变量槽位越界", i.pos, "C403"};
      if (height[k] < need)
        throw Error{"verify", "操作数栈下溢", i.pos, "C404"};
      int h = height[k] - need + push;
      peak = std::max(peak, h);
      auto visit = [&](int pc) {
        if (pc < 0 || pc >= n)
          throw Error{"verify", "跳转目标越界", i.pos, "C405"};
        if (region[pc] != region[k] || code[pc].op == "ENTER")
          throw Error{"verify", "普通跳转不能跨函数", i.pos, "C408"};
        if (height[pc] < 0) {
          height[pc] = h;
          work.push_back(pc);
        } else if (height[pc] != h)
          throw Error{"verify", "控制流汇合处栈高不一致", i.pos, "C406"};
      };
      if (op == "HALT" || op == "RET" || op == "RET_VOID") {
        if (h)
          throw Error{"verify", "退出时操作数栈非空", i.pos, "C407"};
      } else {
        if (op == "JMP" || op == "JZ")
          visit(i.arg);
        if (op != "JMP")
          visit(k + 1);
      }
    }
  }
  return peak;
}
static void peephole(Program &p) {
  const auto &old = p.preCode;
  int n = (int)old.size();
  vector<int> writes(p.names.size()), reads(p.names.size()), address(n);
  vector<bool> target(n);
  for (auto &i : old) {
    if (i.op == "JMP" || i.op == "JZ")
      target[i.arg] = true;
    if (i.op == "LOAD")
      ++reads[i.arg];
    if (i.op == "STORE")
      ++writes[i.arg];
  }
  p.code.clear();
  for (int pc = 0; pc < n; ++pc) {
    auto &a = old[pc];
    address[pc] = (int)p.code.size();
    // Keep the temporary on the stack only within one basic block.
    if (a.op == "STORE" && pc + 1 < n && !target[pc] && !target[pc + 1] &&
        p.names[a.arg].starts_with("%t") && writes[a.arg] == 1 &&
        reads[a.arg] == 1) {
      auto &b = old[pc + 1];
      if (b.op == "LOAD" && a.arg == b.arg && a.block == b.block) {
        p.eliminated.push_back(pc);
        ++pc;
        continue;
      }
    }
    p.code.push_back(a);
  }
  for (auto &i : p.code)
    if (i.op == "JZ" || i.op == "JMP")
      i.arg = address[i.arg];
}
void lower(Program &p) {
  Timer total(p.profile.enabled, p.profile.code);
  p.profile.peephole = 0;
  p.code.clear();
  p.eliminated.clear();
  if (!p.optimize && p.before.empty())
    p.before = analyze(p.raw, p.symbols);
  auto &blocks = p.optimize ? p.after : p.before;
  int block = 0;
  auto &ir = p.optimize ? p.optimized : p.raw;
  static const std::map<string, string> ops = {
      {"<<", "SHL"}, {"+", "ADD"}, {"-", "SUB"},   {"*", "MUL"}, {"/", "DIV"},
      {"%", "MOD"},  {"!", "NOT"}, {"neg", "NEG"}, {"==", "EQ"}, {"!=", "NE"},
      {"<", "LT"},   {"<=", "LE"}, {">", "GT"},    {">=", "GE"}};
  std::map<int, int> address;
  for (int k = 0; k < (int)ir.size(); k++) {
    if (block + 1 < (int)blocks.size() && k == blocks[block + 1].begin)
      ++block;
    const auto &i = ir[k];
    auto emit = [&](string op, int arg = 0) {
      p.code.push_back(
          {op, arg, k, i.pos, (int)p.code.size(), block, i.callee});
    };
    auto load = [&](Operand x) {
      if (x.slot >= 0)
        emit("LOAD", x.slot);
      else
        emit("PUSH", x.value);
    };
    if (i.op == "Label")
      address[i.dst] = (int)p.code.size();
    else if (i.op == "Func")
      emit("ENTER", i.other);
    else if (i.op == "Stop")
      emit("HALT");
    else if (i.op == "Arg")
      load(i.a);
    else if (i.op == "ArgRef")
      emit("REF", i.a.slot);
    else if (i.op == "Call") {
      emit("CALL", i.other);
      if (i.dst >= 0)
        emit("STORE", i.dst);
    } else if (i.op == "RetVoid")
      emit("RET_VOID");
    else if (i.op == "Ret") {
      load(i.a);
      emit("RET");
    } else if (i.op == "Array")
      emit("ARRAY", i.dst);
    else if (i.op == "Get") {
      load(i.a);
      emit("GET", i.other);
      emit("STORE", i.dst);
    } else if (i.op == "Set") {
      load(i.a);
      load(i.b);
      emit("SET", i.other);
    } else if (i.op == "Jmp")
      emit("JMP", i.dst);
    else if (i.op == "Cjmp") {
      load(i.a);
      emit("JZ", i.other);
      emit("JMP", i.dst);
    } else if (i.op == "Print" || i.op == "PrintBool") {
      load(i.a);
      emit(i.op == "Print" ? "PRINT" : "PRINT_BOOL");
    } else {
      load(i.a);
      if (i.op != "=") {
        if (i.op != "!" && i.op != "neg")
          load(i.b);
        emit(ops.at(i.op));
      }
      emit("STORE", i.dst);
    }
  }
  p.code.push_back({"HALT", 0, -1, p.tokens.back().pos, (int)p.code.size()});
  for (auto &i : p.code)
    if (i.op == "JMP" || i.op == "JZ") {
      if (p.teaching)
        p.note("patch", i.pos, "L" + std::to_string(i.arg), i.originalPc);
      i.arg = address.at(i.arg);
    }
  p.maxStack = verify(p.code, p.slotCount(), p.functions);
  p.preCode = p.code;
  if (p.optimize && (p.passes & Peephole)) {
    Timer timer(p.profile.enabled, p.profile.peephole);
    peephole(p);
    p.maxStack = verify(p.code, p.slotCount(), p.functions);
  }
  for (int pc = 0; pc < (int)p.code.size(); ++pc)
    if (p.code[pc].op == "ENTER")
      p.functions[p.code[pc].arg].entry = pc;
}
string instructionText(const Instruction &i) {
  auto op = i.op;
  if (op == "ENTER" || op == "CALL")
    return op + " " + i.callee;
  if (op == "ARRAY" || op == "GET" || op == "SET" || op == "REF")
    return op + " " + std::to_string(i.arg);
  return op == "LOAD" || op == "STORE" || op == "PUSH" || op == "JMP" ||
                 op == "JZ"
             ? op + " " + std::to_string(i.arg)
             : op;
}
} // namespace minic

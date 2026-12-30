#include "debug.hpp"
#include <algorithm>
#include <functional>
namespace minic {
namespace {
bool inside(Range x, Range y) {
  return std::pair(x.line, x.col) >= std::pair(y.line, y.col) &&
         std::pair(x.line, x.col) < std::pair(y.endLine, y.endCol);
}
void checkExpr(const Node &n) {
  if (n.kind != "Binary" && n.kind != "Unary" && n.kind != "Int" &&
      n.kind != "Bool" && n.kind != "Name" && n.kind != "Index")
    throw std::runtime_error("仅支持只读表达式，不能调用函数或修改变量");
  for (auto &c : n.children)
    checkExpr(c);
}
Node parseWatch(const string &expr) {
  if (expr.empty() || expr.size() > 320)
    throw std::runtime_error("请输入 1 到 320 字节的表达式");
  Program a;
  try {
    lex("print(" + expr + ");", a);
    if (a.errors.empty())
      parse(a);
  } catch (const Error &e) {
    throw std::runtime_error(e.message);
  }
  if (!a.errors.empty())
    throw std::runtime_error(a.errors.front().message);
  if (a.ast.children.size() != 1 || a.ast.children.front().kind != "Print")
    throw std::runtime_error("需要单个表达式");
  auto n = std::move(a.ast.children.front().children.front());
  checkExpr(n);
  return n;
}
} // namespace
DebugSession::DebugSession(const Program &program)
    : p(program), vm(p, false, true), bounds(p.slotCount()),
      globals(p.slotCount()) {
  // Preserve lexical boundaries even for main's locals (backed by global
  // storage).
  std::function<void(const Node &, Range, bool)> visit =
      [&](const Node &n, Range scope, bool outer) {
        if (n.kind == "Block" || n.kind == "Function" || n.kind == "For" ||
            n.kind == "Main") {
          scope = n.pos;
          outer = false;
        }
        if (n.slot >= 0 && (n.kind == "Decl" || n.kind == "Param")) {
          bounds[n.slot] = scope;
          globals[n.slot] = outer;
        }
        for (int i = 0; i < (int)n.children.size(); ++i) {
          auto &c = n.children[i];
          bool branch = ((n.kind == "While" || n.kind == "If") && i > 0) ||
                        (n.kind == "For" && i == 3);
          visit(c, branch ? c.pos : scope, outer && !branch);
        }
      };
  visit(p.ast, p.ast.pos, true);
}
int DebugSession::current() const {
  if (vm.r.errorCode == "R502")
    return vm.last.pc;
  return vm.done ? std::max(0, vm.pc - 1) : vm.pc;
}
bool DebugSession::visible(int slot, int depth) const {
  auto &f = vm.frames.at(depth);
  // The synthetic return slot may follow temporaries without symbol entries.
  if (p.names.at(slot) == "$return")
    return depth == 0 && f.initialized.contains(slot);
  auto &s = p.symbols.at(slot);
  int fn = vm.r.frames.at(f.id).fn;
  if (s.fn != fn && !(s.fn < 0 && globals[slot]))
    return false;
  if (!vm.frames[s.fn < 0 ? 0 : depth].initialized.contains(slot))
    return false;
  if (globals[slot] || (!depth && !s.scope && vm.done))
    return true;
  auto pc = depth + 1 < (int)vm.frames.size() ? vm.frames[depth + 1].resume - 1
                                              : current();
  auto loc = p.code.at(pc).pos;
  // A synthesized HALT belongs to main even when its source is the program
  // span.
  if (!s.scope && s.fn < 0 && p.code[pc].op == "HALT")
    return true;
  if (!inside(loc, bounds[slot]))
    return false;
  return s.fn >= 0 && p.code[pc].op == "ENTER" ||
         std::pair(loc.line, loc.col) >= std::pair(s.pos.line, s.pos.col) ||
         (vm.r.steps > 0 && vm.last.slot == slot);
}
Int DebugSession::read(int slot, int depth) const {
  return p.owners.at(slot) < 0 ? vm.r.memory.at(slot)
                               : vm.frames.at(depth).locals.at(slot);
}
const vector<Int> &DebugSession::elements(int slot, int depth) const {
  auto &s = p.symbols.at(slot);
  int width = p.slotCount();
  int address = s.length < 0 ? read(slot, depth)
                : s.fn < 0   ? slot
                             : vm.frames[depth].id * width + slot;
  if (address < width)
    return vm.r.arrays.at(address);
  for (auto &f : vm.frames)
    if (f.id == address / width)
      return f.arrays.at(address % width);
  throw std::runtime_error("引用不可用");
}
Observed DebugSession::evaluate(const string &expr) {
  if (expressions.size() > 128)
    expressions.clear();
  if (!expressions.contains(expr))
    expressions.emplace(expr, parseWatch(expr));
  int depth = (int)vm.frames.size() - 1;
  std::function<Observed(const Node &)> eval = [&](const Node &n) -> Observed {
    auto &op = n.text;
    if (n.kind == "Int") {
      try {
        return {std::stoi(op), false};
      } catch (...) {
        throw std::runtime_error("整数超出 int32 范围");
      }
    }
    if (n.kind == "Bool")
      return {op == "true", true};
    if (n.kind == "Name" || n.kind == "Index") {
      for (int i = (int)p.symbols.size() - 1; i >= 0; --i) {
        auto &s = p.symbols[i];
        if (s.name != op || !visible(s.slot, depth))
          continue;
        if (s.length == 0 && n.kind == "Name")
          return {read(s.slot, depth), s.type == "bool"};
        if (!s.length || n.kind != "Index")
          throw std::runtime_error("请检查数组下标用法");
        auto idx = eval(n.children[0]);
        auto &a = elements(s.slot, depth);
        if (idx.boolean || idx.value < 0 || idx.value >= (int)a.size())
          throw std::runtime_error("下标类型错误或越界");
        return {a[idx.value], s.type == "bool"};
      }
      throw std::runtime_error(op + " 在当前作用域不可用");
    }
    auto a = eval(n.children[0]);
    if (n.kind == "Unary") {
      if ((op == "!") != a.boolean)
        throw std::runtime_error("一元运算类型不匹配");
      return {op == "+" ? a.value
                        : calculate(op == "-" ? "neg" : op, a.value, 0),
              a.boolean};
    }
    bool logical = op == "&&" || op == "||";
    if (logical) {
      if (!a.boolean)
        throw std::runtime_error("逻辑运算需要 bool");
      if ((op == "&&" && !a.value) || (op == "||" && a.value))
        return a;
    }
    auto b = eval(n.children[1]);
    if (a.boolean != b.boolean ||
        (a.boolean && !logical && op != "==" && op != "!="))
      throw std::runtime_error("表达式类型不匹配");
    if (logical)
      return b;
    return {calculate(op, a.value, b.value),
            op != "+" && op != "-" && op != "*" && op != "/" && op != "%"};
  };
  return eval(expressions.at(expr));
}
void DebugSession::move(const DebugRequest &q, int budget) {
  if (q.action == "inspect")
    return;
  if (q.action == "save") {
    if (checkpoints.size() >= 5 && !checkpoints.contains(vm.r.steps))
      checkpoints.erase(checkpoints.begin());
    checkpoints.insert_or_assign(vm.r.steps, vm);
    reason = "已保存快照";
    return;
  }
  if (q.action == "restart" || q.action == "seek" || q.action == "back") {
    int to = q.action == "restart"
                 ? 0
                 : std::clamp(q.action == "back" ? vm.r.steps - 1 : q.target, 0,
                              high);
    auto it = checkpoints.upper_bound(to);
    if (q.action == "restart") {
      checkpoints.clear();
      high = 0;
      vm = Machine(p, false, true);
    } else if (it != checkpoints.begin() &&
               ((--it)->first >= vm.r.steps || vm.r.steps > to))
      vm = it->second;
    else if (vm.r.steps > to)
      vm = Machine(p, false, true);
    while (vm.r.steps < to && !vm.done)
      vm.advance(100000);
    stopped = -1;
    reason = q.action == "restart" ? "就绪" : "已回退到指令边界";
    return;
  }
  if (q.action == "pause") {
    reason = "已暂停";
    return;
  }
  if (vm.done)
    return;
  if (q.action != "resume") {
    pending = q.action;
    startDepth = (int)vm.frames.size();
    startLine = p.code.at(vm.pc).pos.line;
  }
  auto breakpoint = [&]() {
    int line = p.code[vm.pc].pos.line;
    if (vm.r.steps == stopped || !q.lines.contains(line) ||
        p.code[vm.pc].op == "HALT")
      return false;
    auto &condition = q.lines.at(line);
    try {
      if (!condition.empty()) {
        auto result = evaluate(condition);
        if (!result.boolean)
          throw std::runtime_error("条件必须是 bool 表达式");
        if (!result.value)
          return false;
      }
      reason = condition.empty() ? "行断点" : "条件断点";
    } catch (const std::exception &e) {
      reason = string("条件错误 · ") + e.what();
    }
    stopped = vm.r.steps;
    return true;
  };
  if (!vm.r.steps && pending == "continue" && breakpoint())
    return;
  while (budget-- > 0) {
    int from = vm.pc;
    auto &prev = p.code[from];
    vm.advance(100000);
    high = std::max(high, vm.r.steps);
    if (vm.done) {
      reason =
          vm.r.error.empty() ? "执行结束" : vm.r.errorCode + " · " + vm.r.error;
      return;
    }
    auto &s = vm.last;
    if ((prev.op == "STORE" && q.writes.contains(s.slot)) ||
        ((prev.op == "SET" || prev.op == "ARRAY") &&
         (q.writes.contains(prev.arg) ||
          q.writes.contains(s.array % p.slotCount())))) {
      reason = "写入断点 · " + p.names[prev.arg] +
               (s.index < 0 ? "" : "[" + std::to_string(s.index) + "]");
      return;
    }
    auto &next = p.code[vm.pc];
    int depth = (int)vm.frames.size();
    bool ret = prev.op == "RET" || prev.op == "RET_VOID";
    // A RET may land on a STORE on the caller's original line. Do not
    // trigger that same source breakpoint a second time on return.
    bool line = ret ? next.pos.line != p.code[vm.pc - 1].pos.line
                    : next.pos.line != prev.pos.line || prev.op == "CALL" ||
                          vm.pc <= from;
    if (line && breakpoint())
      return;
    if (pending == "instruction" || (pending == "into" && (line || ret)) ||
        (pending == "over" &&
         (depth < startDepth ||
          (depth == startDepth &&
           (next.pos.line != startLine || (!ret && vm.pc <= from))))) ||
        (pending == "out" && depth < startDepth)) {
      reason = "单步暂停";
      return;
    }
  }
  reason = "running";
}
} // namespace minic

#include "minic.hpp"
#include <utility>
namespace minic {
namespace {
struct Generator {
  Program &p;
  int labels = 0, temps = 0, exit = -1, result = -1;
  int fn = -1;
  struct Loop {
    int advance, end;
  };
  vector<Loop> loops;
  int label(const Node &n) {
    p.note("label", n.pos, n.text, labels);
    return labels++;
  }
  int temp(const Node &n) {
    p.owners.push_back(fn);
    p.names.push_back("%t" + std::to_string(temps++));
    p.note("temp", n.pos, p.names.back(), (int)p.names.size() - 1);
    return (int)p.names.size() - 1;
  }
  int nextNode = 0;
  void number(Node &n) {
    n.id = nextNode++;
    for (auto &child : n.children)
      number(child);
  }
  void emit(const Node &owner, IR inst) {
    if (inst.op == "Call" || inst.op == "Func")
      inst.callee = p.functions.at(inst.other).name;
    inst.node = owner.id;
    inst.origin = (int)p.raw.size();
    p.raw.push_back(std::move(inst));
    const auto &emitted = p.raw.back();
    p.note("emit", emitted.pos, emitted.op, emitted.origin);
  }
  // Short circuit by passing continuations rather than evaluating both sides.
  void cond(const Node &n, int yes, int no) {
    auto &c = n.children;
    if (n.text == "&&" || n.text == "||") {
      int mid = label(n);
      bool both = n.text == "&&";
      p.note("short", n.pos, n.text, mid);
      cond(c[0], both ? mid : yes, both ? no : mid);
      emit(n, {"Label", c[1].pos, mid});
      cond(c[1], yes, no);
    } else
      emit(n, {"Cjmp", n.pos, yes, value(n), {}, no});
  }
  bool changes(const Node &n, int slot) {
    if (n.kind == "Call")
      return true;
    if ((n.kind == "Prefix" || n.kind == "Postfix") && n.slot == slot)
      return true;
    for (auto &child : n.children)
      if (changes(child, slot))
        return true;
    return false;
  }
  Operand save(const Node &owner, Operand a) {
    int copy = temp(owner);
    emit(owner, {"=", owner.pos, copy, a});
    return ref(copy);
  }
  // MiniC evaluates left to right. Materialize the earlier read in i + ++i.
  Operand left(const Node &n) {
    auto &c = n.children;
    auto a = value(c[0]);
    if (c.size() == 2 && a.slot >= 0 && changes(c[1], a.slot))
      return save(n, a);
    return a;
  }
  Operand update(const Node &n, bool needed) {
    if (n.children[0].kind == "Index") {
      auto index = value(n.children[0].children[0]);
      int old = temp(n), next = temp(n);
      emit(n, {"Get", n.pos, old, index, {}, n.slot});
      emit(n, {n.text == "++" ? "+" : "-", n.pos, next, ref(old), literal(1)});
      emit(n, {"Set", n.pos, -1, index, ref(next), n.slot});
      return ref(n.kind == "Postfix" ? old : next);
    }
    auto x = ref(n.slot);
    auto out = needed && n.kind == "Postfix" ? save(n, x) : x;
    emit(n, {n.text == "++" ? "+" : "-", n.pos, n.slot, x, literal(1)});
    return out;
  }
  Operand value(const Node &n) {
    auto &c = n.children;
    if (n.kind == "Index") {
      int out = temp(n);
      emit(n, {"Get", n.pos, out, value(c[0]), {}, n.slot});
      return ref(out);
    }
    if (n.kind == "Call") {
      // Freeze scalar arguments before evaluating later side effects. Keep
      // argument pushes together so branch joins always have an empty stack.
      vector<Operand> args;
      for (size_t i = 0; i < c.size(); ++i) {
        auto a = value(c[i]);
        if (!c[i].type.ends_with("[]") && a.slot >= 0 && i + 1 < c.size() &&
            !p.names[a.slot].starts_with("%"))
          a = save(c[i], a);
        args.push_back(a);
      }
      for (size_t i = 0; i < c.size(); ++i)
        emit(c[i], {c[i].type.ends_with("[]") ? "ArgRef" : "Arg", c[i].pos, -1,
                    args[i]});
      int out = n.type == "void" ? -1 : temp(n);
      emit(n, {"Call", n.pos, out, {}, literal((Int)c.size()), n.fn});
      return ref(out);
    }
    if (n.kind == "Name")
      return ref(n.slot);
    if (n.kind == "Prefix" || n.kind == "Postfix")
      return update(n, true);
    if (n.kind == "Int")
      return literal(std::stoi(n.text));
    if (n.kind == "Bool")
      return literal(n.text == "true");
    if (n.text == "&&" || n.text == "||") {
      int t = temp(n), y = label(n), f = label(n), end = label(n);
      cond(n, y, f);
      emit(n, {"Label", n.pos, y});
      emit(n, {"=", n.pos, t, literal(1)});
      p.raw.back().implicit = true;
      emit(n, {"Jmp", n.pos, end});
      emit(n, {"Label", n.pos, f});
      emit(n, {"=", n.pos, t, literal(0)});
      p.raw.back().implicit = true;
      emit(n, {"Label", n.pos, end});
      return ref(t);
    }
    Operand a = left(n);
    if (c.size() == 1 && n.text == "+")
      return a;
    Operand b = c.size() > 1 ? value(c[1]) : Operand{};
    int t = temp(n);
    emit(n, {c.size() == 1 && n.text == "-" ? "neg" : n.text, n.pos, t, a, b});
    return ref(t);
  }
  void visit(const Node &n) {
    auto &c = n.children;
    if (n.kind == "Function" || n.kind == "Main")
      return;
    if (n.kind == "Discard") {
      value(c[0]);
    } else if (n.kind == "Decl" && n.length) {
      emit(n, {"Array", n.pos, n.slot, literal(n.length)});
      for (size_t i = 0; i < c.size(); ++i)
        emit(n, {"Set", c[i].pos, -1, literal((Int)i), value(c[i]), n.slot});
    } else if (n.kind == "IndexAssign") {
      auto index = value(c[0].children[0]);
      if (index.slot >= 0 && changes(c[1], index.slot))
        index = save(c[0], index);
      int old = -1;
      if (n.text != "=") {
        old = temp(n);
        emit(c[0], {"Get", c[0].pos, old, index, {}, n.slot});
      }
      auto rhs = value(c[1]);
      if (old >= 0) {
        int next = temp(n);
        emit(n, {n.text.substr(0, 1), n.pos, next, ref(old), rhs});
        rhs = ref(next);
      }
      emit(n, {"Set", c[0].pos, -1, index, rhs, n.slot});
    } else if (n.kind == "Assign" || n.kind == "Decl") {
      emit(n, {"=", n.pos, n.slot, c.empty() ? literal(0) : value(c[0])});
    } else if (n.kind == "Prefix" || n.kind == "Postfix") {
      update(n, false);
    } else if (n.kind == "Compound") {
      auto a = left(n);
      emit(n, {n.text.substr(0, 1), n.pos, n.slot, a, value(c[1])});
    } else if (n.kind == "Print") {
      emit(n, {c[0].type == "bool" ? "PrintBool" : "Print", n.pos, -1,
               value(c[0])});
    } else if (n.kind == "Break" || n.kind == "Continue") {
      emit(n, {"Jmp", n.pos,
               n.kind == "Break" ? loops.back().end : loops.back().advance});
    } else if (n.kind == "For") {
      int test = label(n), body = label(n), advance = label(n), end = label(n);
      visit(c[0]);
      emit(n, {"Label", c[1].pos, test});
      cond(c[1], body, end);
      emit(n, {"Label", c[3].pos, body});
      loops.push_back({advance, end});
      visit(c[3]);
      loops.pop_back();
      emit(n, {"Label", c[2].pos, advance});
      visit(c[2]);
      emit(n, {"Jmp", c[1].pos, test});
      emit(n, {"Label", n.pos, end});
    } else if (n.kind == "If" || n.kind == "While") {
      bool loop = n.kind == "While";
      int start = label(n), yes = label(n), end = label(n),
          no = c.size() == 3 ? label(n) : end;
      if (loop)
        emit(n, {"Label", c[0].pos, start});
      cond(c[0], yes, no);
      emit(n, {"Label", c[1].pos, yes});
      if (loop)
        loops.push_back({start, end});
      visit(c[1]);
      if (loop)
        loops.pop_back();
      if (loop)
        emit(n, {"Jmp", n.pos, start});
      if (c.size() == 3) {
        emit(n, {"Jmp", n.pos, end});
        emit(n, {"Label", c[2].pos, no});
        visit(c[2]);
      }
      emit(n, {"Label", n.pos, end});
    } else if (n.kind == "Return") {
      if (fn >= 0) {
        if (c.empty())
          emit(n, {"RetVoid", n.pos});
        else
          emit(n, {"Ret", n.pos, -1, value(c[0])});
        return;
      }
      if (exit < 0) {
        exit = label(n);
        result = (int)p.names.size();
        p.names.push_back("$return");
        p.owners.push_back(-1);
        p.symbols.push_back({"$return", "int", 0, result, n.pos});
      }
      emit(n, {"=", n.pos, result, value(c[0])});
      emit(n, {"Jmp", n.pos, exit});
    } else
      for (const auto &child : c)
        visit(child);
  }
};
} // namespace
void generate(Program &p) {
  Generator g{p};
  g.number(p.ast);
  g.visit(p.ast);
  for (auto &n : p.ast.children)
    if (n.kind == "Main")
      g.visit(n.children.back());
  if (g.exit >= 0)
    g.emit(p.ast, {"Label", p.ast.pos, g.exit});
  if (!p.functions.empty())
    g.emit(p.ast, {"Stop", p.ast.pos});
  for (auto &n : p.ast.children) {
    if (n.kind != "Function")
      continue;
    g.fn = n.fn;
    g.emit(n, {"Func", n.namePos, -1, {}, {}, n.fn});
    g.visit(n.children.back());
    // A reachable synthetic non-void return is diagnosed before optimization.
    if (p.raw.back().op != "Ret" && p.raw.back().op != "RetVoid") {
      g.emit(n, {n.type == "void" ? "RetVoid" : "Ret", n.children.back().pos});
      p.raw.back().implicit = true;
    }
  }
  p.rawSlots = (int)p.names.size();
}
string tacText(const IR &i, const vector<string> &names) {
  auto text = [&](Operand x) {
    return x.slot < 0 ? std::to_string(x.value) : names[x.slot];
  };
  auto label = [](int x) { return "L" + std::to_string(x); };
  if (i.op == "Jmp" || i.op == "Label")
    return i.op + " " + label(i.dst);
  if (i.op == "Cjmp")
    return "Cjmp (" + text(i.a) + ", " + label(i.dst) + ", " + label(i.other) +
           ")";
  if (i.op == "Print" || i.op == "PrintBool")
    return "print(" + text(i.a) + ")";
  if (i.op == "Array")
    return names[i.dst] + " = array[" + text(i.a) + "]";
  if (i.op == "Set")
    return names[i.other] + "[" + text(i.a) + "] = " + text(i.b);
  if (i.op == "Func")
    return "function " + i.callee;
  if (i.op == "Arg" || i.op == "ArgRef")
    return (i.op == "Arg" ? "arg " : "arg &") + text(i.a);
  if (i.op == "Ret")
    return "return " + text(i.a);
  if (i.op == "RetVoid")
    return "return";
  if (i.op == "Stop")
    return "halt";
  string prefix = i.dst < 0 ? "" : names[i.dst] + " = ";
  if (i.op == "Call")
    return prefix + "call " + i.callee + ", " + text(i.b);
  if (i.op == "Get")
    return prefix + names[i.other] + "[" + text(i.a) + "]";
  if (i.op == "=")
    return prefix + text(i.a);
  if (i.op == "neg" || i.op == "!")
    return prefix + (i.op == "neg" ? "-" : "!") + text(i.a);
  return prefix + text(i.a) + " " + i.op + " " + text(i.b);
}
} // namespace minic

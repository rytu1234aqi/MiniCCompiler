#include "minic.hpp"
#include <algorithm>
#include <functional>
#include <tuple>
namespace minic {
namespace {
bool defines(const IR &i) {
  return i.dst >= 0 && i.op != "Jmp" && i.op != "Cjmp" && i.op != "Label";
}
using Set = std::set<int>;
bool merge(Set &a, const Set &b) {
  auto n = a.size();
  a.insert(b.begin(), b.end());
  return n != a.size();
}
} // namespace
// Compute a conservative, transitive may-read/may-write summary. Arrays
// passed through several calls are mapped back to the caller's parameter.
void summarize(Program &p) {
  p.summaries.assign(p.functions.size(), {});
  Set globals;
  for (auto &s : p.symbols)
    if (!s.scope)
      globals.insert(s.slot);
  vector<std::pair<int, int>> sites;
  auto touch = [&](int f, int v, bool write) {
    auto &s = p.summaries[f];
    if (globals.contains(v))
      return (write ? s.writes : s.reads).insert(v).second;
    if (v < 0 || v >= (int)p.symbols.size() || p.symbols[v].length >= 0)
      return false;
    auto &args = p.functions[f].params;
    auto it = std::find(args.begin(), args.end(), v);
    if (it == args.end())
      return false;
    return (write ? s.writesArgs : s.readsArgs)
        .insert(int(it - args.begin()))
        .second;
  };
  int f = -1;
  for (int j = 0; j < (int)p.raw.size(); j++) {
    auto &i = p.raw[j];
    if (i.op == "Func")
      f = i.other;
    if (f < 0)
      continue;
    auto &s = p.summaries[f];
    if (i.op == "Call") {
      s.calls.insert(i.other);
      sites.emplace_back(f, j);
    }
    if (i.op == "Get" || i.op == "Set")
      touch(f, i.other, i.op == "Set");
    if (i.op != "ArgRef")
      touch(f, i.a.slot, false);
    touch(f, i.b.slot, false);
    if (defines(i))
      touch(f, i.dst, true);
    s.io |= i.op == "Print" || i.op == "PrintBool";
    s.trap |= i.op == "/" || i.op == "%" || i.op == "Get" || i.op == "Set" ||
              i.op == "Array";
  }
  bool changed;
  do {
    changed = false;
    for (auto [caller, j] : sites) {
      auto &i = p.raw[j];
      auto &src = p.summaries[i.other], &dst = p.summaries[caller];
      if (caller != i.other) {
        changed |= merge(dst.reads, src.reads);
        changed |= merge(dst.writes, src.writes);
        changed |= merge(dst.calls, src.calls);
        if (!dst.io && src.io) {
          dst.io = true;
          changed = true;
        }
        if (!dst.trap && src.trap) {
          dst.trap = true;
          changed = true;
        }
      }
      for (bool write : {false, true}) {
        Set args = write ? src.writesArgs : src.readsArgs;
        for (int k : args)
          changed |= touch(caller, p.raw[j - i.b.value + k].a.slot, write);
      }
    }
  } while (changed);
  for (int k = 0; k < (int)p.summaries.size(); k++)
    p.summaries[k].recursive = p.summaries[k].calls.contains(k);
}
void diagnose(Program &p) {
  auto &g = p.ssa;
  auto &ir = p.raw;
  std::set<std::tuple<string, int, int>> seen;
  auto warn = [&](string code, Range pos, string msg) {
    if (seen.emplace(code, pos.line, pos.col).second && p.warnings.size() < 256)
      p.warnings.emplace_back("analysis", msg, pos, code);
  };
  Set read, vars, defaultInit;
  std::function<void(const Node &)> mark = [&](const Node &n) {
    if (n.kind == "Decl" && n.children.empty())
      defaultInit.insert(n.id);
    for (auto &c : n.children)
      mark(c);
  };
  mark(p.ast);
  for (auto &s : p.symbols)
    if (s.name != "$return")
      vars.insert(s.slot);
  auto uses = [&](const IR &i) {
    Set r;
    for (int v : {i.a.slot, i.b.slot})
      if (v >= 0)
        r.insert(v);
    if (i.op == "Get")
      r.insert(i.other);
    if (i.op == "Call")
      merge(r, p.summaries[i.other].reads);
    return r;
  };
  for (auto &i : ir)
    merge(read, uses(i));
  for (auto &s : p.symbols)
    if (vars.contains(s.slot) && !read.contains(s.slot))
      warn("W601", s.pos, "变量 '" + s.name + "' 声明后未读取");
  auto constant = [&](Operand o) {
    return o.slot < 0 || g.constants.contains(o.slot);
  };
  auto value = [&](Operand o) {
    return o.slot < 0 ? o.value : g.constants.at(o.slot);
  };
  vector<int> entries(p.functions.size(), -1);
  for (int b = 0; b < (int)p.before.size(); b++) {
    auto &bb = g.blocks[b];
    auto &block = p.before[b];
    if (ir[block.begin].op == "Func")
      entries[bb.fn] = b;
    auto live = block.out;
    for (int j = block.end - 1; j >= block.begin; j--) {
      auto &i = ir[j], &x = g.rows[j];
      if (i.implicit) {
        if (i.op == "Ret" && bb.executable) {
          auto &f = p.functions[bb.fn];
          p.errors.emplace_back("semantic",
                                "函数 '" + f.name + "' 存在未返回 " + f.type +
                                    " 的路径",
                                f.pos, "S312");
        }
        continue;
      }
      if (!bb.executable) {
        if (i.op != "Label" && i.op != "Jmp" && i.op != "Stop" &&
            i.op != "Arg" && i.op != "ArgRef")
          warn("W602", i.pos, "此处的代码不可达");
        continue;
      }
      if (i.op == "Cjmp" && constant(x.a))
        warn("W604", i.pos,
             string("此条件恒为 ") + (value(x.a) ? "true" : "false"));
      if ((i.op == "Get" || i.op == "Set") && constant(x.a)) {
        auto &s = p.symbols[i.other];
        int idx = value(x.a);
        if (idx < 0 || (s.length > 0 && idx >= s.length))
          warn("W605", i.pos,
               "数组 '" + s.name + "' 的下标 " + std::to_string(idx) +
                   " 超出范围");
      }
      if ((i.op == "/" || i.op == "%") && constant(x.b) && !value(x.b))
        warn("W606", i.pos, i.op == "/" ? "除数恒为 0" : "取余的除数恒为 0");
      if (defines(i)) {
        if (vars.contains(i.dst) && read.contains(i.dst) &&
            !live.contains(i.dst) && i.op != "Array" &&
            !defaultInit.contains(i.node))
          warn("W608", i.pos,
               "对 '" + p.names[i.dst] + "' 的本次写入在读取前失效");
        live.erase(i.dst);
      }
      merge(live, uses(i));
    }
  }
  // A base case must be reachable without entering the same recursive SCC.
  for (int f = 0; f < (int)entries.size(); f++) {
    if (!p.summaries[f].recursive)
      continue;
    bool base = false, cycle = false;
    vector<int> work{entries[f]};
    Set visited;
    while (!work.empty()) {
      int b = work.back();
      work.pop_back();
      if (!visited.insert(b).second)
        continue;
      bool recursive = false;
      for (int j = p.before[b].begin; j < p.before[b].end; j++) {
        auto &i = ir[j];
        if (i.op == "Call" &&
            (i.other == f || p.summaries[i.other].calls.contains(f))) {
          recursive = cycle = true;
          break;
        }
        if (i.op == "Ret" || i.op == "RetVoid")
          base = true;
      }
      if (!recursive)
        for (int y : g.blocks[b].edges)
          work.push_back(y);
    }
    if (cycle && !base)
      warn("W607", p.functions[f].pos,
           "递归函数 '" + p.functions[f].name + "' 可能缺少终止条件");
  }
  std::stable_sort(p.warnings.begin(), p.warnings.end(), [](auto &a, auto &b) {
    return std::tie(a.pos.line, a.pos.col, a.code) <
           std::tie(b.pos.line, b.pos.col, b.code);
  });
}
} // namespace minic

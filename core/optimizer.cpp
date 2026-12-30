#include "minic.hpp"
#include "rv_alloc.hpp"
#include "timing.hpp"
#include "validation.hpp"
#include <algorithm>
#include <deque>
#include <map>
namespace minic {
static bool branch(const IR &i) { return i.op == "Jmp" || i.op == "Cjmp"; }
static bool writes(const IR &i) {
  return i.dst >= 0 && !branch(i) && i.op != "Label";
}
static bool terminal(const IR &i) {
  return i.op == "Ret" || i.op == "RetVoid" || i.op == "Stop";
}
static bool effect(const IR &i) {
  return i.op == "Call" || i.op == "Get" || i.op == "Array";
}
// 顺序访问显式操作数和隐式读取，避免为每条指令分配临时容器。
template <class Visit>
static void visitReads(const IR &i, const vector<Symbol> &symbols, Visit visit) {
  if (i.a.slot >= 0)
    visit(i.a.slot);
  if (i.b.slot >= 0)
    visit(i.b.slot);
  if (i.op == "Get" || i.op == "Set")
    visit(i.other);
  // Without an interprocedural effect summary a call may observe any global.
  if (i.op == "Call")
    for (auto &s : symbols)
      if (!s.scope)
        visit(s.slot);
}
vector<Block> analyze(const vector<IR> &ir, const vector<Symbol> &symbols) {
  vector<Block> blocks;
  std::map<int, int> labels;
  for (int i = 0; i < (int)ir.size(); i++) {
    if (i == 0 || branch(ir[i - 1]) || terminal(ir[i - 1]) ||
        ir[i].op == "Label" || ir[i].op == "Func")
      blocks.push_back({i, i});
    if (ir[i].op == "Label")
      labels[ir[i].dst] = (int)blocks.size() - 1;
    auto &b = blocks.back();
    b.end++;
    visitReads(ir[i], symbols, [&](int v) {
      if (!b.def.contains(v))
        b.use.insert(v);
    });
    if (writes(ir[i]))
      b.def.insert(ir[i].dst);
  }
  if (blocks.size() > 512 || symbols.size() > 512)
    throw Error{"analysis", "基本块或变量超过教学版限制 (512)", {}};
  for (int k = 0; k < (int)blocks.size(); k++) {
    auto &b = blocks[k];
    auto &last = ir[b.end - 1];
    if (branch(last)) {
      b.next.push_back(labels.at(last.dst));
      if (last.op == "Cjmp")
        b.next.push_back(labels.at(last.other));
    } else if (!terminal(last) && k + 1 < (int)blocks.size() &&
               ir[blocks[k + 1].begin].op != "Func")
      b.next.push_back(k + 1);
    // Observable globals are live at every normal exit.
    else
      for (auto &s : symbols)
        if (s.scope == 0)
          b.out.insert(s.slot);
  }
  // Store only additions. Every variable enters each set at most once.
  for (auto &b : blocks)
    if (!b.out.empty())
      b.history.push_back({0, {}, vector<int>(b.out.begin(), b.out.end())});
  bool changed;
  int round = 0;
  do {
    ++round;
    changed = false;
    for (auto it = blocks.rbegin(); it != blocks.rend(); ++it) {
      auto &b = *it;
      Delta delta{round, {}, {}};
      for (int succ : b.next)
        for (int v : blocks[succ].in)
          if (b.out.insert(v).second)
            delta.out.push_back(v);
      for (int v : b.use)
        if (b.in.insert(v).second)
          delta.in.push_back(v);
      for (int v : b.out)
        if (!b.def.contains(v) && b.in.insert(v).second)
          delta.in.push_back(v);
      if (!delta.in.empty() || !delta.out.empty()) {
        changed = true;
        b.history.push_back(std::move(delta));
      }
      b.rounds = round;
    }
  } while (changed);
  return blocks;
}
namespace {
struct Fact {
  Int value;
  std::set<int> origins;
};
using Facts = std::map<int, Fact>;
bool fold(IR &i) {
  if (!writes(i) || i.op == "=" || i.a.slot >= 0 || i.b.slot >= 0 ||
      effect(i) || ((i.op == "/" || i.op == "%") && !i.b.value))
    return false;
  i.a = literal(calculate(i.op, i.a.value, i.b.value));
  i.b = {};
  i.op = "=";
  return true;
}
string simplify(IR &i) {
  auto is = [](Operand x, int v) { return x.slot < 0 && x.value == v; };
  auto assign = [&](Operand x, string rule) {
    i.op = "=";
    i.a = x;
    i.b = {};
    return rule;
  };
  if (i.op == "+" && is(i.b, 0))
    return assign(i.a, "x + 0 → x");
  if (i.op == "+" && is(i.a, 0))
    return assign(i.b, "0 + x → x");
  if (i.op == "-" && is(i.b, 0))
    return assign(i.a, "x − 0 → x");
  if (i.op == "-" && i.a.slot >= 0 && i.a.slot == i.b.slot)
    return assign(literal(0), "x − x → 0");
  if (i.op == "*" && (is(i.b, 0) || is(i.a, 0)))
    return assign(literal(0), "乘零得零");
  if (i.op == "*" && is(i.b, 1))
    return assign(i.a, "x × 1 → x");
  if (i.op == "*" && is(i.a, 1))
    return assign(i.b, "1 × x → x");
  if (i.op == "/" && is(i.b, 1))
    return assign(i.a, "x ÷ 1 → x");
  return {};
}
void propagate(Program &p, bool global, bool effectsOnly = false) {
  auto &ir = p.optimized;
  auto blocks = analyze(ir, p.symbols);
  if (blocks.empty())
    return;
  // Solve on copies. A loop back-edge can invalidate an earlier constant.
  vector<Facts> in(blocks.size());
  vector<bool> reached(blocks.size()), queued(blocks.size());
  auto transfer = [&](int k, bool commit) {
    auto known = in[k];
    auto &b = blocks[k];
    std::set<int> survived;
    IR i;
    for (int j = b.begin; j < b.end; ++j) {
      i = ir[j];
      auto &edit = p.changes[i.origin];
      bool changed = false;
      for (auto *v : {&i.a, &i.b}) {
        if (!known.contains(v->slot) ||
            (effectsOnly && !survived.contains(v->slot)))
          continue;
        const auto &fact = known.at(v->slot);
        if (global && !(p.passes & Local) && fact.origins.size() == 1 &&
            *fact.origins.begin() >= b.begin && *fact.origins.begin() < b.end)
          continue;
        if (commit) {
          edit.sources.insert(edit.sources.end(), fact.origins.begin(),
                              fact.origins.end());
          ++p.propagated;
        }
        *v = literal(fact.value);
        changed = true;
      }
      if (commit && changed)
        edit.reasons.push_back(effectsOnly ? "跨函数副作用分析 · 调用保留常量"
                               : global    ? "全局常量传播"
                                           : "常量传播");
      // Folding also participates in the analysis before committing any IR.
      bool folded = !effectsOnly && (p.passes & Fold) && fold(i);
      if (commit && folded) {
        edit.reasons.push_back("常量折叠");
        ++p.folded;
      }
      if (i.op == "Call") {
        if (p.passes & Effects) {
          for (int v : p.summaries[i.other].writes)
            known.erase(v);
          if (effectsOnly)
            for (auto &[v, fact] : known)
              survived.insert(v);
        } else
          known.clear();
      }
      if (writes(i)) {
        survived.erase(i.dst);
        if (i.op == "=" && i.a.slot < 0)
          known[i.dst] = {i.a.value, {i.origin}};
        else
          known.erase(i.dst);
      }
      if (commit)
        ir[j] = i;
    }
    return std::pair{std::move(known), i};
  };
  if (global) {
    // 从主程序和各函数入口出发。只保留所有已到达路径都同意的常量。
    // 求解期间不改写指令，否则首次经过循环头时的常量会污染后续迭代。
    std::deque<int> work{0};
    reached[0] = true;
    for (int k = 1; k < (int)blocks.size(); ++k)
      if (ir[blocks[k].begin].op == "Func") {
        work.push_back(k);
        reached[k] = true;
      }
    while (!work.empty()) {
      int k = work.front();
      work.pop_front();
      queued[k] = false;
      auto [out, last] = transfer(k, false);
      auto &edges = blocks[k].next;
      for (int edge = 0; edge < (int)edges.size(); ++edge) {
        if ((p.passes & Branch) && last.op == "Cjmp" && last.a.slot < 0 &&
            edge != (last.a.value ? 0 : 1))
          continue;
        int t = edges[edge];
        auto &dest = in[t];
        bool changed = !reached[t];
        // Intersection across executable predecessors, keeping all witnesses.
        if (!reached[t]) {
          dest = out;
          reached[t] = true;
        } else
          for (auto it = dest.begin(); it != dest.end();) {
            auto incoming = out.find(it->first);
            if (incoming == out.end() ||
                incoming->second.value != it->second.value) {
              it = dest.erase(it);
              changed = true;
            } else {
              auto &ids = it->second.origins;
              auto &other = incoming->second.origins;
              auto n = ids.size();
              ids.insert(other.begin(), other.end());
              changed |= ids.size() != n;
              ++it;
            }
          }
        if (changed && !queued[t]) {
          work.push_back(t);
          queued[t] = true;
        }
      }
    }
  }
  for (int k = 0; k < (int)blocks.size(); ++k)
    if (!global || reached[k])
      transfer(k, true);
}
void prune(Program &p) {
  auto &ir = p.optimized;
  auto blocks = analyze(ir, p.symbols);
  vector<bool> reachable(blocks.size());
  vector<int> todo;
  if (!ir.empty())
    todo.push_back(0);
  for (int k = 1; k < (int)blocks.size(); ++k)
    if (ir[blocks[k].begin].op == "Func")
      todo.push_back(k);
  while (!todo.empty()) {
    int k = todo.back();
    todo.pop_back();
    if (reachable[k])
      continue;
    reachable[k] = true;
    for (int v : blocks[k].next)
      todo.push_back(v);
  }
  vector<IR> kept;
  kept.reserve(ir.size());
  for (size_t k = 0; k < blocks.size(); k++)
    if (reachable[k])
      kept.insert(kept.end(), ir.begin() + blocks[k].begin,
                  ir.begin() + blocks[k].end);
    else
      for (int j = blocks[k].begin; j < blocks[k].end; ++j)
        p.changes[ir[j].origin].reasons.push_back("不可达代码");
  ir = std::move(kept);
}
void eliminate(Program &p) {
  auto &ir = p.optimized;
  // A removed use can make a definition in a predecessor dead.
  while (true) {
    auto blocks = analyze(ir, p.symbols);
    vector<bool> dead(ir.size());
    for (auto &b : blocks) {
      auto live = b.out;
      for (int k = b.end - 1; k >= b.begin; k--) {
        auto &i = ir[k];
        if (writes(i)) {
          // Both division and remainder can trap even if the result is unused.
          if (!live.contains(i.dst) && !effect(i) && i.op != "/" &&
              i.op != "%") {
            dead[k] = true;
            p.changes[i.origin].reasons.push_back("死代码消除");
            continue;
          }
          live.erase(i.dst);
        }
        visitReads(i, p.symbols, [&](int v) { live.insert(v); });
      }
    }
    vector<IR> next;
    next.reserve(ir.size());
    for (size_t i = 0; i < ir.size(); ++i)
      if (!dead[i])
        next.push_back(ir[i]);
    if (next.size() == ir.size())
      break;
    ir = std::move(next);
  }
}
// Record only the changed rows. Origin numbers stay stable even after deletion.
template <class F>
void perform(Program &p, int pass, string name, F action,
             const StageObserver &observer) {
  auto &ir = p.optimized;
  int n = (int)ir.size();
  auto &s =
      p.stages.emplace_back(Stage{pass, name, bool(p.passes & pass), n, n, {}});
  if (!s.enabled)
    return;
  double scratch = 0;
  Timer timer(p.profile.enabled,
              p.profile.enabled ? p.profile.passes[pass] : scratch);
  auto old = ir;
  vector<size_t> offsets;
  for (auto &e : p.changes)
    offsets.push_back(e.reasons.size());
  try {
    action();
    validateTAC(p, ir);
    p.after = analyze(ir, p.symbols);
    buildSSA(p, ir, p.after);
    rv::Image layout;
    rv::Allocation allocation(p, layout, ir, p.after);
  } catch (Error &error) {
    error.message = name + " · " + error.message;
    throw;
  }
  s.after = (int)ir.size();
  if (observer)
    observer(p, s);
  // Inlining can expand one origin into several rows and LICM can reorder
  // them. Keep the complete order and group changes by stable source ID.
  if (p.passes > O2) {
    std::map<int, string> prior, next;
    auto append = [&](auto &m, const IR &i) {
      auto &text = m[i.origin];
      if (!text.empty())
        text += "\n";
      text += tacText(i, p.names);
    };
    for (auto &i : old)
      append(prior, i);
    for (auto &i : ir) {
      if (!next.contains(i.origin))
        s.order.push_back(i.origin);
      append(next, i);
    }
    for (auto &[origin, text] : prior) {
      auto &reasons = p.changes[origin].reasons;
      if (offsets[origin] == reasons.size() && text == next[origin])
        continue;
      string why;
      for (size_t j = offsets[origin]; j < reasons.size(); ++j)
        if (why.find(reasons[j]) == string::npos)
          why += (why.empty() ? "" : " · ") + reasons[j];
      s.changes.push_back({origin, text, next[origin], why});
    }
    return;
  }
  for (auto &prev : old) {
    int origin = prev.origin;
    const auto &reasons = p.changes[origin].reasons;
    if (reasons.size() == offsets[origin])
      continue;
    auto it =
        std::lower_bound(ir.begin(), ir.end(), origin,
                         [](const IR &i, int id) { return i.origin < id; });
    string why;
    for (size_t t = offsets[origin]; t < reasons.size(); ++t)
      why += (why.empty() ? "" : " · ") + reasons[t];
    s.changes.push_back(
        {origin, tacText(prev, p.names),
         it != ir.end() && it->origin == origin ? tacText(*it, p.names) : "",
         why});
  }
}
} // namespace
void optimize(Program &p, const StageObserver &observer) {
  auto stage = [&](int bit, string title, auto action) {
    perform(p, bit, title, action, observer);
  };
  p.after = p.before;
  auto &ir = p.optimized;
  ir = p.raw;
  p.changes.assign(ir.size(), {});
  p.stages.clear();
  p.propagated = p.folded = 0;
  if (p.passes > O2) {
    ir = destroySSA(p.ssa);
    stage(Effects, "跨函数副作用分析", [&] { propagate(p, false, true); });
    for (auto [bit, title] :
         vector<std::pair<int, string>>{{Inline, "函数内联"},
                                        {Copy, "复制传播"},
                                        {CSE, "公共子表达式消除"},
                                        {GVN, "全局值编号"},
                                        {Strength, "强度削弱"},
                                        {LICM, "循环不变量外提"},
                                        {SCCP, "稀疏条件常量传播"}})
      stage(bit, title, [&] { advanced(p, bit); });
  }
  stage(Fold, "常量折叠", [&] {
    for (auto &i : ir)
      if (fold(i)) {
        ++p.folded;
        p.changes[i.origin].reasons.push_back("常量折叠");
      }
  });
  stage(Local, "局部常量传播", [&] { propagate(p, false); });
  stage(Algebra, "代数化简", [&] {
    for (auto &i : ir) {
      auto rule = simplify(i);
      if (!rule.empty())
        p.changes[i.origin].reasons.push_back("代数化简 · " + rule);
    }
  });
  stage(Global, "全局常量传播", [&] { propagate(p, true); });
  stage(Branch, "分支化简", [&] {
    for (auto &i : ir)
      if (i.op == "Cjmp" && i.a.slot < 0) {
        p.changes[i.origin].reasons.push_back("分支化简");
        i.op = "Jmp";
        if (!i.a.value)
          i.dst = i.other;
        i.other = -1;
        i.a = {};
      }
  });
  stage(Unreachable, "不可达代码", [&] { prune(p); });
  stage(Dead, "死代码消除", [&] { eliminate(p); });
  p.removed = std::max(0, (int)p.raw.size() - (int)ir.size());
}
} // namespace minic

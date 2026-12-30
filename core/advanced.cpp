#include "minic.hpp"
#include "validation.hpp"
#include <algorithm>
#include <bit>
#include <tuple>
namespace minic {
namespace {
using Set = std::set<int>;
bool arithmetic(const string &op) {
  static const std::set<string> ops = {"+",  "-",  "*", "<<", "neg", "!",
                                       "==", "!=", "<", "<=", ">",   ">="};
  return ops.contains(op);
}
void note(Program &p, const IR &i, string why, int src = -1) {
  auto &edit = p.changes.at(i.origin);
  edit.reasons.push_back(why);
  if (src >= 0 && src != i.origin)
    edit.sources.push_back(src);
}
void assign(IR &i, Operand x) {
  i.op = "=";
  i.a = x;
  i.b = {};
}
void strength(Program &p) {
  for (auto &i : p.optimized)
    if (i.op == "*") {
      auto a = i.a, b = i.b;
      if (b.slot >= 0)
        std::swap(a, b);
      if (b.slot < 0 && b.value > 1 && std::has_single_bit(uint32_t(b.value))) {
        i.op = "<<";
        i.a = a;
        i.b = literal(std::countr_zero(uint32_t(b.value)));
        note(p, i, "乘以 2 的幂改为左移");
      }
    }
}
// Expand small, straight-line scalar leaves. Parameter slots are private
// copies even for aliased actuals. The original function remains callable.
void inlineLeaves(Program &p) {
  auto &ir = p.optimized;
  std::map<int, vector<IR>> leaves;
  for (int j = 0; j < (int)ir.size(); j++)
    if (ir[j].op == "Func") {
      int f = ir[j].other;
      auto &sum = p.summaries[f];
      if (sum.recursive || sum.io || sum.trap || !sum.writes.empty() ||
          !sum.calls.empty() || !sum.reads.empty() ||
          p.functions[f].type == "void" || p.functions[f].params.size() > 6)
        continue;
      bool ok = true;
      for (auto &t : p.functions[f].types)
        if (t.ends_with("[]"))
          ok = false;
      if (!ok)
        continue;
      vector<IR> body;
      for (int k = j + 1; k < (int)ir.size() && k <= j + 10; k++) {
        auto &x = ir[k];
        if (x.op == "Ret") {
          body.push_back(x);
          leaves[f] = body;
          break;
        }
        if (x.op != "=" && !arithmetic(x.op))
          break;
        body.push_back(x);
      }
    }
  vector<IR> out;
  int caller = -1;
  // Conservative upper bound from the top-level entry. Saturate recursive
  // paths at the VM limit. A leaf call at that depth must still trap.
  vector<int> depth(p.functions.size() + 1, -1);
  depth[0] = 0;
  vector<std::pair<int, int>> edges;
  for (const auto &i : p.raw) {
    if (i.op == "Func")
      caller = i.other;
    if (i.op == "Call")
      edges.emplace_back(caller + 1, i.other + 1);
  }
  for (int pass = 0; pass <= MaxDepth; pass++) {
    bool changed = false;
    for (auto [u, v] : edges)
      if (depth[u] >= 0 && depth[v] < MaxDepth && depth[v] <= depth[u]) {
        depth[v] = std::min(MaxDepth, depth[u] + 1);
        changed = true;
      }
    if (!changed)
      break;
  }
  caller = -1;
  for (auto &i : ir) {
    if (i.op == "Func")
      caller = i.other;
    if (i.op != "Call" || !leaves.contains(i.other) ||
        depth[caller + 1] >= MaxDepth || p.names.size() > 12000) {
      out.push_back(i);
      continue;
    }
    auto &params = p.functions[i.other].params;
    std::map<int, int> slots;
    auto remap = [&](int v) {
      if (v < 0)
        return v;
      if (!slots.contains(v)) {
        int slot = (int)p.names.size();
        p.owners.push_back(caller);
        p.names.push_back("%ti" + std::to_string(slot));
        slots[v] = slot;
      }
      return slots.at(v);
    };
    for (size_t m = 0; m < params.size(); m++) {
      auto &a = out[out.size() - params.size() + m];
      a.op = "=";
      a.dst = remap(params[m]);
      note(p, a, "内联实参 " + i.callee);
    }
    for (auto x : leaves.at(i.other)) {
      int source = x.origin;
      x.a.slot = remap(x.a.slot);
      x.b.slot = remap(x.b.slot);
      if (x.op == "Ret") {
        x.op = "=";
        x.dst = i.dst;
      } else
        x.dst = remap(x.dst);
      x.origin = i.origin;
      x.node = i.node;
      x.pos = i.pos;
      out.push_back(x);
      if (source != i.origin)
        p.changes[i.origin].sources.push_back(source);
    }
    note(p, i, "内联 " + i.callee + "，为形参与临时值分配独立槽位");
  }
  ir.swap(out);
}
void sparse(Program &p, SSA &g, const vector<Block> &cfg) {
  solveSparse(g, cfg);
  for (int j = 0; j < (int)g.rows.size(); j++) {
    IR &i = g.rows[j];
    if (!g.blocks[g.owner[j]].executable)
      continue;
    bool changed = false;
    auto replace = [&](Operand &x) {
      if (!g.constants.contains(x.slot))
        return;
      int def = g.values[x.slot].row;
      if (def >= 0 && g.rows[def].origin != i.origin)
        p.changes[i.origin].sources.push_back(g.rows[def].origin);
      x = literal(g.constants.at(x.slot));
      changed = true;
      p.propagated++;
    };
    replace(i.a);
    replace(i.b);
    if (i.op == "Cjmp" && i.a.slot < 0) {
      if (!i.a.value)
        i.dst = i.other;
      i.op = "Jmp";
      i.other = -1;
      i.a = {};
      changed = true;
    } else if (i.op != "=" && i.dst >= g.base && i.op != "Cjmp" &&
               i.op != "Label" && i.op != "Jmp" &&
               g.constants.contains(i.dst)) {
      assign(i, literal(g.constants.at(i.dst)));
      changed = true;
      p.folded++;
    }
    if (changed)
      note(p, i, "SCCP · 仅合并可执行边上的常量");
  }
}
using Key = std::tuple<string, int64_t, int64_t>;
// Value numbers follow copies. Reuse only a dominating representative whose
// physical slot is still available when SSA names are coalesced.
void number(Program &p, SSA &g, const vector<Block> &cfg, int pass) {
  vector<int64_t> vn(g.values.size());
  vector<int> defs(g.base);
  vector<Operand> source(g.values.size());
  for (int id = g.base; id < (int)g.values.size(); id++) {
    vn[id] = id;
    source[id] = ref(id);
    if (g.values[id].block >= 0)
      ++defs[g.slot(id)];
  }
  auto keyOf = [&](Operand x) -> int64_t {
    return x.slot < 0 ? -1 - int64_t(uint32_t(x.value)) : vn[x.slot];
  };
  std::map<Key, vector<int>> expressions;
  vector<int> work;
  for (int b = 0; b < (int)cfg.size(); b++)
    if (g.blocks[b].reachable && g.blocks[b].idom < 0)
      work.push_back(b);
  while (!work.empty()) {
    int b = work.back();
    work.pop_back();
    auto &bb = g.blocks[b];
    for (int c : bb.children)
      work.push_back(c);
    if (pass == CSE)
      expressions.clear();
    std::map<int, int> latest;
    auto available = [&](int id) {
      if (id < 0)
        return true;
      int slot = g.slot(id);
      if (latest.contains(slot))
        return latest[slot] == id;
      return defs[slot] == 1 && p.names[slot].starts_with("%t") &&
             g.values[id].row >= 0;
    };
    for (auto &[slot, phi] : bb.phis)
      latest[slot] = phi.dst;
    for (int j = cfg[b].begin; j < cfg[b].end; j++) {
      auto &i = g.rows[j];
      for (auto *x : {&i.a, &i.b})
        if (x->slot >= g.base) {
          int id = x->slot;
          latest[g.slot(id)] = id;
          if (pass == Copy) {
            auto alt = source[id];
            if (alt.slot != id && available(alt.slot)) {
              int row = g.values[id].row;
              *x = alt;
              note(p, i, "复制传播 · 使用仍然有效的来源",
                   row < 0 ? -1 : g.rows[row].origin);
            }
          }
        }
      for (int v : g.kills[j])
        latest[g.slot(v)] = v;
      if (i.dst < g.base || i.op == "Label" || i.op == "Jmp" || i.op == "Cjmp")
        continue;
      int id = i.dst;
      if (i.op == "=") {
        vn[id] = keyOf(i.a);
        source[id] = i.a;
      } else if (pass != Copy && arithmetic(i.op)) {
        auto a = keyOf(i.a), c = keyOf(i.b);
        if ((i.op == "+" || i.op == "*" || i.op == "==" || i.op == "!=") &&
            a > c)
          std::swap(a, c);
        auto &leaders = expressions[{i.op, a, c}];
        for (auto it = leaders.rbegin(); it != leaders.rend(); ++it) {
          int old = *it;
          if (!bb.dom.contains(g.values[old].block) || !available(old))
            continue;
          assign(i, ref(old));
          vn[id] = vn[old];
          note(p, i, pass == CSE ? "块内公共子表达式" : "GVN · 复用支配定义",
               g.rows[g.values[old].row].origin);
          break;
        }
        if (i.op != "=")
          leaders.push_back(id);
      }
      latest[g.slot(id)] = id;
    }
  }
}
// Natural loops are discovered from backedges, never from the lexical order.
// Hoist only single-definition compiler temporaries and total operations.
void hoist(Program &p, const SSA &g, const vector<Block> &cfg) {
  auto &ir = p.optimized;
  std::map<int, Set> loops;
  for (int b = 0; b < (int)cfg.size(); b++)
    for (int h : cfg[b].next)
      if (g.blocks[b].dom.contains(h)) {
        auto &loop = loops[h];
        loop.insert(h);
        vector<int> work{b};
        while (!work.empty()) {
          int x = work.back();
          work.pop_back();
          if (!loop.insert(x).second)
            continue;
          for (int y : g.blocks[x].pred)
            if (g.blocks[y].reachable)
              work.push_back(y);
        }
      }
  vector<int> definitions(g.base);
  for (int j = 0; j < (int)ir.size(); j++)
    if (g.blocks[g.owner[j]].reachable && g.rows[j].dst >= g.base &&
        ir[j].op != "Label" && ir[j].op != "Jmp" && ir[j].op != "Cjmp")
      definitions[ir[j].dst]++;
  Set moved;
  std::map<int, vector<int>> before;
  for (auto &[head, loop] : loops) {
    // In structured MiniC the preheader falls through to the header label.
    // Backedges target the label and thus skip the moved instructions.
    if (ir[cfg[head].begin].op != "Label")
      continue;
    bool safe = true;
    for (int pred : g.blocks[head].pred)
      if (!loop.contains(pred) && g.blocks[pred].reachable) {
        auto &last = ir[cfg[pred].end - 1];
        if (pred + 1 != head || last.op == "Jmp" || last.op == "Cjmp")
          safe = false;
      }
    if (!safe)
      continue;
    Set modified;
    for (int b : loop) {
      modified.insert(cfg[b].def.begin(), cfg[b].def.end());
      for (int j = cfg[b].begin; j < cfg[b].end; j++)
        if (ir[j].op == "Call") {
          auto &s = p.summaries[ir[j].other];
          modified.insert(s.writes.begin(), s.writes.end());
        }
    }
    bool change;
    do {
      change = false;
      for (int b : loop)
        for (int j = cfg[b].begin; j < cfg[b].end; j++) {
          auto &i = ir[j];
          if (moved.contains(j) || !arithmetic(i.op) ||
              definitions[i.dst] != 1 || !p.names[i.dst].starts_with("%t") ||
              modified.contains(i.a.slot) || modified.contains(i.b.slot))
            continue;
          before[cfg[head].begin].push_back(j);
          moved.insert(j);
          modified.erase(i.dst);
          note(p, i, "LICM · 移至循环头 BB" + std::to_string(head) + " 之前");
          change = true;
        }
    } while (change);
  }
  vector<IR> out;
  for (int j = 0; j < (int)ir.size(); j++) {
    if (before.contains(j))
      for (int index : before[j])
        out.push_back(ir[index]);
    if (!moved.contains(j))
      out.push_back(ir[j]);
  }
  ir.swap(out);
}
} // namespace
void advanced(Program &p, int pass) {
  if (pass == Inline) {
    inlineLeaves(p);
    return;
  }
  if (pass == Strength) {
    strength(p);
    return;
  }
  auto cfg = analyze(p.optimized, p.symbols);
  auto graph = buildSSA(p, p.optimized, cfg);
  if (pass == LICM) {
    hoist(p, graph, cfg);
    return;
  }
  if (pass == SCCP)
    sparse(p, graph, cfg);
  else
    number(p, graph, cfg, pass);
  p.optimized = destroySSA(graph);
  // SCCP rewrites edges. The stage wrapper checks its rebuilt graph.
  if (pass != SCCP)
    validateGraph(p, p.optimized, cfg, graph);
}
} // namespace minic

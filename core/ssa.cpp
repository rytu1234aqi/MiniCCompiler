#include "minic.hpp"
#include "validation.hpp"
#include <algorithm>
#include <deque>
#include <functional>
#include <sstream>
namespace minic {
namespace {
using Set = std::set<int>;
bool defines(const IR &i) {
  return i.dst >= 0 && i.op != "Label" && i.op != "Cjmp" && i.op != "Jmp" &&
         i.op != "Array";
}
void dominators(SSA &g, const vector<Block> &cfg) {
  int n = (int)cfg.size(), fn = -1;
  g.blocks.resize(n);
  auto &bs = g.blocks;
  for (int b = 0; b < n; b++) {
    auto &entry = g.rows[cfg[b].begin];
    if (entry.op == "Func")
      fn = entry.other;
    bs[b].fn = fn;
    for (int to : cfg[b].next)
      bs[to].pred.insert(b);
    for (int j = cfg[b].begin; j < cfg[b].end; j++)
      g.owner[j] = b;
  }
  for (int root = 0; root < n; root++) {
    if (root && g.rows[cfg[root].begin].op != "Func")
      continue;
    Set region;
    vector<int> todo{root};
    while (!todo.empty()) {
      int b = todo.back();
      todo.pop_back();
      if (!region.insert(b).second)
        continue;
      bs[b].reachable = true;
      for (int v : cfg[b].next)
        todo.push_back(v);
    }
    for (int b : region)
      bs[b].dom = b == root ? Set{b} : region;
    bool changed;
    do {
      changed = false;
      for (int b : region)
        if (b != root) {
          Set next;
          bool first = true;
          for (int pred : bs[b].pred)
            if (region.contains(pred)) {
              if (first) {
                next = bs[pred].dom;
                first = false;
              } else
                std::erase_if(next,
                              [&](int d) { return !bs[pred].dom.contains(d); });
            }
          next.insert(b);
          if (next != bs[b].dom) {
            bs[b].dom.swap(next);
            changed = true;
          }
        }
    } while (changed);
    for (int b : region)
      if (b != root) {
        int parent = root;
        for (int d : bs[b].dom)
          if (d != b && bs[d].dom.size() > bs[parent].dom.size())
            parent = d;
        bs[b].idom = parent;
        bs[parent].children.insert(b);
      }
    for (int join : region)
      for (int pred : bs[join].pred)
        if (region.contains(pred))
          for (int runner = pred; runner >= 0 && runner != bs[join].idom;
               runner = bs[runner].idom)
            bs[runner].frontier.insert(join);
  }
}
} // namespace
// 基于原始三地址码和它的基本块建图，行号在两个输入中必须一致。
SSA buildSSA(const Program &p, const vector<IR> &ir, const vector<Block> &cfg) {
  SSA g;
  g.rows = ir;
  g.owner.resize(ir.size());
  g.kills.resize(ir.size());
  g.base = (int)p.names.size();
  g.values.resize(g.base);
  dominators(g, cfg);
  auto &bs = g.blocks;
  vector<Set> sites(g.base);
  Set memory;
  for (auto &s : p.symbols)
    if (s.length)
      memory.insert(s.slot);
  for (int j = 0; j < (int)ir.size(); ++j) {
    int b = g.owner[j];
    if (!bs[b].reachable)
      continue;
    auto &i = ir[j];
    if (defines(i))
      sites[i.dst].insert(b);
    if (i.op == "Call")
      for (int v : p.summaries[i.other].writes)
        if (!memory.contains(v))
          sites[v].insert(b);
  }
  // Iterated dominance frontiers, pruned by live-in. A phi is itself a def.
  for (int v = 0; v < g.base; v++) {
    vector<int> work(sites[v].begin(), sites[v].end());
    while (!work.empty()) {
      int b = work.back();
      work.pop_back();
      for (int y : bs[b].frontier) {
        if (!cfg[y].in.contains(v) || bs[y].phis.contains(v))
          continue;
        bs[y].phis.emplace(v, Phi{-1, {}});
        if (!sites[v].contains(y))
          work.push_back(y);
      }
    }
  }
  vector<vector<int>> stack(g.base);
  vector<int> counters(g.base);
  auto fresh = [&](int v, int block, int row) {
    int id = (int)g.values.size();
    g.values.push_back({v, ++counters[v], block, row});
    stack[v].push_back(id);
    return id;
  };
  std::function<void(int)> rename = [&](int b) {
    auto &bb = bs[b];
    vector<int> pushed;
    auto use = [&](int v) {
      if (v < 0 || memory.contains(v))
        return v;
      if (stack[v].empty())
        fresh(v, -1, -1); // live-in parameter or memory at entry
      return stack[v].back();
    };
    auto bind = [&](int v, int j) {
      pushed.push_back(v);
      return fresh(v, b, j);
    };
    for (auto &[v, phi] : bb.phis) {
      if (bb.idom < 0)
        phi.incoming[-1] = use(v);
      phi.dst = bind(v, -1);
    }
    for (int j = cfg[b].begin; j < cfg[b].end; j++) {
      auto &i = g.rows[j];
      i.a.slot = use(i.a.slot);
      i.b.slot = use(i.b.slot);
      if (defines(i))
        i.dst = bind(i.dst, j);
      // Scalar globals modified by a call get fresh, unknown definitions.
      if (i.op == "Call")
        for (int v : p.summaries[i.other].writes)
          if (!memory.contains(v))
            g.kills[j].push_back(bind(v, j));
    }
    for (int y : cfg[b].next)
      for (auto &[v, phi] : bs[y].phis)
        phi.incoming[b] = use(v);
    for (int child : bb.children)
      rename(child);
    for (int v : pushed)
      stack[v].pop_back();
  };
  for (int b = 0; b < (int)bs.size(); b++)
    if (bs[b].reachable && bs[b].idom < 0) {
      for (auto &s : stack)
        s.clear();
      rename(b);
    }
  validateGraph(p, ir, cfg, g);
  return g;
}
// Versions preserve the original live ranges. Rewrites only reuse an older
// version when its home is still available. Each phi edge therefore coalesces
// into an identity copy, including critical edges and loop backedges.
vector<IR> destroySSA(const SSA &g) {
  auto ir = g.rows;
  for (auto &b : g.blocks)
    for (auto &[home, phi] : b.phis) {
      if (g.slot(phi.dst) != home)
        throw Error{"verify", "无效的 φ 目标", {}, "C409"};
      for (auto [pred, src] : phi.incoming)
        if (g.slot(src) != home)
          throw Error{"verify", "φ 边无法合并槽位", {}, "C409"};
    }
  for (auto &i : ir) {
    if (defines(i))
      i.dst = g.slot(i.dst);
    i.a.slot = g.slot(i.a.slot);
    i.b.slot = g.slot(i.b.slot);
  }
  return ir;
}

namespace {
enum Kind { Unknown, Constant, Varying };
struct Value {
  Kind kind = Unknown;
  Int n = 0;
};
Value meet(Value a, Value b) {
  if (a.kind == Unknown)
    return b;
  if (b.kind == Unknown)
    return a;
  if (a.kind == Constant && b.kind == Constant && a.n == b.n)
    return a;
  return {Varying};
}
} // namespace
// Sparse conditional constant propagation. Only a new executable edge or
// an ascending lattice change enqueues work. Branches wait for their value.
void solveSparse(SSA &g, const vector<Block> &cfg) {
  int n = (int)cfg.size();
  vector<Value> facts(g.values.size());
  vector<Set> users(g.values.size());
  vector<bool> pending(n);
  std::deque<int> work;
  auto schedule = [&](int b) {
    if (!pending[b] && g.blocks[b].executable) {
      pending[b] = true;
      work.push_back(b);
    }
  };
  for (int id = 0; id < (int)facts.size(); id++)
    if (id < g.base || g.values[id].block < 0)
      facts[id] = {Varying};
  for (int b = 0; b < n; b++) {
    auto &bb = g.blocks[b];
    if (!bb.reachable)
      continue;
    for (auto &[slot, phi] : bb.phis)
      for (auto [pred, v] : phi.incoming)
        users[v].insert(b);
    for (int j = cfg[b].begin; j < cfg[b].end; j++) {
      auto &i = g.rows[j];
      for (int v : {i.a.slot, i.b.slot})
        if (v >= 0)
          users[v].insert(b);
      for (int id : g.kills[j])
        facts[id] = {Varying};
    }
    if (bb.idom < 0) {
      bb.executable = true;
      schedule(b);
    }
  }
  auto update = [&](int id, Value x) {
    auto &old = facts[id];
    auto result = meet(old, x);
    if (result.kind == old.kind)
      return;
    old = result;
    for (int use : users[id])
      schedule(use);
  };
  auto read = [&](Operand o) {
    return o.slot < 0 ? Value{Constant, o.value} : facts[o.slot];
  };
  while (!work.empty()) {
    int b = work.front();
    work.pop_front();
    pending[b] = false;
    auto &bb = g.blocks[b];
    for (auto &[slot, phi] : bb.phis) {
      Value x;
      for (auto [pred, id] : phi.incoming)
        if (pred < 0 || g.blocks[pred].edges.contains(b))
          x = meet(x, facts[id]);
      update(phi.dst, x);
    }
    for (int j = cfg[b].begin; j < cfg[b].end; j++) {
      const auto &i = g.rows[j];
      if (!defines(i))
        continue;
      auto a = read(i.a), c = read(i.b);
      Value x;
      if (i.op == "Call" || i.op == "Get")
        x = {Varying};
      else if (i.op == "=")
        x = a;
      else if (a.kind == Varying || c.kind == Varying)
        x = {Varying};
      else if (a.kind == Constant && c.kind == Constant) {
        if ((i.op == "/" || i.op == "%") && !c.n)
          x = {Varying};
        else
          x = {Constant, calculate(i.op, a.n, c.n)};
      }
      update(i.dst, x);
    }
    const auto &last = g.rows[cfg[b].end - 1];
    for (int e = 0; e < (int)cfg[b].next.size(); e++) {
      if (last.op == "Cjmp") {
        auto v = read(last.a);
        if (v.kind == Unknown || (v.kind == Constant && e != (v.n ? 0 : 1)))
          continue;
      }
      int y = cfg[b].next[e];
      if (bb.edges.insert(y).second) {
        g.blocks[y].executable = true;
        schedule(y);
      }
    }
  }
  for (int id = g.base; id < (int)facts.size(); id++)
    if (facts[id].kind == Constant)
      g.constants[id] = facts[id].n;
}
vector<string> versionNames(const Program &p) {
  vector<string> names = p.names;
  auto &g = p.ssa;
  names.resize(g.values.size());
  for (int id = g.base; id < (int)g.values.size(); id++) {
    auto &v = g.values[id];
    names[id] = p.names[v.slot] + "." + std::to_string(v.serial);
  }
  return names;
}
string ssaReport(const Program &p) {
  std::ostringstream out;
  auto names = versionNames(p);
  auto &g = p.ssa;
  for (int b = 0; b < (int)g.blocks.size(); b++) {
    auto &bb = g.blocks[b];
    out << "BB" << b << "  idom=" << bb.idom << "  DOM={";
    for (int d : bb.dom)
      out << " BB" << d;
    out << " }  DF={";
    for (int d : bb.frontier)
      out << " BB" << d;
    out << " }" << (bb.executable ? "" : "  [unreachable]") << "\n";
    for (auto &[v, phi] : bb.phis) {
      out << "  " << names[phi.dst] << " = φ(";
      bool first = true;
      for (auto [pred, id] : phi.incoming) {
        if (!first)
          out << ", ";
        out << (pred < 0 ? "entry" : "BB" + std::to_string(pred)) << ": "
            << names[id];
        first = false;
      }
      out << ") -> " << p.names[v] << "\n";
    }
    for (int j = p.before[b].begin; j < p.before[b].end; j++) {
      out << "  " << tacText(g.rows[j], names);
      for (int id : g.kills[j])
        out << "  def " << names[id];
      out << "\n";
    }
  }
  return out.str();
}
} // namespace minic

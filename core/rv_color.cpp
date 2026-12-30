#include "rv_alloc.hpp"
#include <algorithm>
#include <tuple>

namespace minic::rv {
// 图顶点使用当前函数的区间下标，不能把全程序的变量槽号直接当作顶点。
void color(Layout &f, const Program &p, const vector<IR> &ir,
           const vector<Block> &blocks, int k) {
  using Set = std::set<int>;
  const int count = (int)f.intervals.size();
  if (!count)
    return;
  vector<int> index(p.names.size(), -1);
  for (int i = 0; i < count; i++)
    index[f.intervals[i].slot] = i;
  auto id = [&](int s) { return s < 0 ? -1 : index.at(s); };
  auto def = [&](const IR &x) {
    return x.op == "Label" || x.op == "Jmp" || x.op == "Cjmp" ? -1 : id(x.dst);
  };
  auto uses = [&](const IR &x, auto visit) {
    for (int s :
         {x.a.slot, x.b.slot, (x.op == "Get" || x.op == "Set") ? x.other : -1})
      if (id(s) >= 0)
        visit(id(s));
  };
  // Entry-only globals are mirrored on stores. They do not need a register
  // at exit. Cross-procedure globals and local array objects live in memory.
  vector<int> region;
  vector<Set> gen(blocks.size()), kill(blocks.size()), in(blocks.size()),
      out(blocks.size());
  vector<int> cost(count, 0), weight(blocks.size(), 1);
  for (int b = 0; b < (int)blocks.size(); b++) {
    auto &bb = blocks[b];
    if (bb.begin < f.begin || bb.begin >= f.end)
      continue;
    region.push_back(b);
    for (int next : bb.next)
      if (next <= b)
        for (int i = next; i <= b; i++)
          weight[i] = std::min(100, weight[i] * 10);
    for (int j = bb.begin; j < bb.end; j++) {
      auto &x = ir[j];
      uses(x, [&](int v) {
        if (!kill[b].contains(v))
          gen[b].insert(v);
      });
      if (int d = def(x); d >= 0)
        kill[b].insert(d);
    }
  }
  bool changed;
  do {
    changed = false;
    for (auto it = region.rbegin(); it != region.rend(); ++it) {
      int b = *it;
      for (int s : blocks[b].next)
        out[b].insert(in[s].begin(), in[s].end());
      auto old = in[b].size();
      in[b].insert(gen[b].begin(), gen[b].end());
      for (int v : out[b])
        if (!kill[b].contains(v))
          in[b].insert(v);
      changed |= in[b].size() != old;
    }
  } while (changed);
  vector<Set> adj(count), preferred(count);
  auto connect = [&](int a, int b) {
    if (a != b) {
      adj[a].insert(b);
      adj[b].insert(a);
    }
  };
  if (f.fn >= 0) {
    // All parameters are materialized in the prologue, including unused ones.
    auto &args = p.functions[f.fn].params;
    for (int a : args)
      for (int b : args)
        if (a < b)
          connect(id(a), id(b));
  }
  for (int b : region) {
    auto live = out[b];
    for (int j = blocks[b].end - 1; j >= blocks[b].begin; j--) {
      auto &x = ir[j];
      int d = def(x);
      if (d >= 0) {
        cost[d] += weight[b];
        for (int v : live)
          connect(d, v);
        live.erase(d);
        if (int a = id(x.a.slot); x.op == "=" && a >= 0) {
          preferred[d].insert(a);
          preferred[a].insert(d);
        }
      }
      // A destination can reuse an input dying here. The selector reads
      // all operands before writing its result, including array access.
      uses(x, [&](int a) {
        cost[a] += weight[b];
        if (live.insert(a).second)
          for (int v : live)
            connect(a, v);
      });
    }
  }
  vector<int> degree(count), stack, colors(count, -1);
  for (int i = 0; i < count; ++i) {
    degree[i] = (int)adj[i].size();
    int slot = f.intervals[i].slot;
    for (int v : adj[i])
      if (slot < f.intervals[v].slot)
        f.edges.emplace_back(slot, f.intervals[v].slot);
  }
  // Optimistic simplification: a candidate still gets a color if one is
  // available on reinsertion. Lower weighted use cost per neighbor spills
  // first.
  for (int n = count; n > 0; --n) {
    int best = -1;
    for (int i = 0; i < count; i++)
      if (degree[i] >= 0) {
        if (best < 0)
          best = i;
        else if (degree[i] < k) {
          if (degree[best] >= k || degree[i] < degree[best])
            best = i;
        } else if (degree[best] >= k &&
                   int64_t(cost[i] + 1) * (degree[best] + 1) <
                       int64_t(cost[best] + 1) * (degree[i] + 1))
          best = i;
      }
    int slot = f.intervals[best].slot;
    if (degree[best] >= k)
      f.candidates.push_back(slot);
    stack.push_back(best);
    f.removal.push_back(slot);
    degree[best] = -1;
    for (int v : adj[best])
      if (degree[v] >= 0)
        --degree[v];
  }
  for (auto it = stack.rbegin(); it != stack.rend(); ++it) {
    int i = *it, free = (1 << k) - 1;
    for (int v : adj[i])
      if (colors[v] >= 0)
        free &= ~(1 << colors[v]);
    if (!free)
      continue;
    int c = 0;
    while (!(free & (1 << c)))
      ++c;
    for (int v : preferred[i])
      if (colors[v] >= 0 && (free & (1 << colors[v]))) {
        c = colors[v];
        break;
      }
    colors[i] = c;
    f.intervals[i].reg = c == 0 ? 9 : 17 + c;
  }
}
} // namespace minic::rv

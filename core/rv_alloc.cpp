#include "rv_alloc.hpp"
#include "validation.hpp"
#include <algorithm>
#include <tuple>

namespace minic::rv {
namespace {
int aligned(int n) { return (n + 15) & ~15; }
void scan(Layout &frame, int budget) {
  // s1..s8 survive calls. t0..t6 are reserved for instruction selection,
  // large displacements, and reloads. The runtime owns s9..s11.
  const int pool[] = {9, 18, 19, 20, 21, 22, 23, 24};
  std::set<int> free(pool, pool + budget);
  auto &list = frame.intervals;

  vector<Interval *> active;
  for (auto &v : list) {
    // Conservatively count both inputs and the destination as live on the
    // instruction itself, including multi-instruction expansions.
    std::erase_if(active, [&](Interval *x) {
      if (x->end >= v.begin)
        return false;
      free.insert(x->reg);
      return true;
    });
    if (free.empty()) {
      auto it =
          std::max_element(active.begin(), active.end(),
                           [](auto a, auto b) { return a->end < b->end; });
      if ((*it)->end <= v.end)
        continue;
      v.reg = (*it)->reg;
      (*it)->reg = -1;
      *it = &v;
    } else {
      v.reg = *free.begin();
      free.erase(free.begin());
      active.push_back(&v);
    }
  }
}
void place(Layout &frame, Allocation &loc) {
  auto &list = frame.intervals;
  int next = frame.outgoing;
  frame.saved = {1, 8};
  for (auto &v : list) {
    if (v.reg < 0) {
      ++frame.spillCount;
      loc.stack[v.slot] = v.offset = next;
      next += 4;
    } else {
      loc.reg[v.slot] = v.reg;
      frame.saved.insert(v.reg);
    }
  }
  if (!frame.arrays.empty())
    frame.saved.insert(25);
  for (auto &[slot, offset] : frame.arrays) {
    loc.stack[slot] = offset = next;
    next += 4 * (1 + loc.length[slot]);
  }
  frame.bytes = aligned(next + 4 * (int)frame.saved.size());
}
} // namespace
Allocation::Allocation(const Program &p, Image &image)
    : Allocation(p, image, p.optimize ? p.optimized : p.raw,
                 p.optimize ? p.after : p.before) {}
Allocation::Allocation(const Program &p, Image &image, const vector<IR> &ir,
                       const vector<Block> &blocks)
    : reg(p.names.size(), -1), stack(reg), global(reg), length(p.names.size()) {
  if (image.budget < 1 || image.budget > 8)
    throw std::invalid_argument("需要 1 到 8 个可分配寄存器");
  const int size = (int)ir.size();
  for (auto &s : p.symbols) {
    length[s.slot] = s.length;
    if (s.fn < 0 && (!s.scope || s.length)) {
      global[s.slot] = image.dataBytes;
      image.globals.push_back({s.slot, image.dataBytes, s.length});
      image.dataBytes += 4 * (1 + s.length);
    }
  }
  vector<bool> shared(p.names.size());
  image.layouts.push_back({-1, 0, size});
  auto operands = [&](const IR &x, auto use) {
    if (x.a.slot >= 0)
      use(x.a.slot);
    if (x.b.slot >= 0)
      use(x.b.slot);
    if (x.dst >= 0 && x.op != "Jmp" && x.op != "Cjmp" && x.op != "Label")
      use(x.dst);
    if (x.op == "Get" || x.op == "Set")
      use(x.other);
  };
  for (int j = 0; j < size; ++j) {
    const auto &x = ir[j];
    if (x.op == "Func") {
      image.layouts.back().end = j;
      image.layouts.push_back({x.other, j, size});
    }
    if (image.layouts.back().fn >= 0)
      operands(x, [&](int slot) {
        if (p.owners.at(slot) < 0)
          shared[slot] = true;
      });
  }
  // Global scalars seen by another procedure have a single memory home.
  // Entry-only outputs can have a register and are mirrored on each write.
  for (auto &f : image.layouts) {
    std::map<int, int> index;
    auto touch = [&](int slot, int row) {
      if (p.owners.at(slot) != f.fn || shared[slot] || length[slot] > 0)
        return;
      auto [it, fresh] = index.emplace(slot, (int)f.intervals.size());
      if (fresh)
        f.intervals.push_back({slot, row, row});
      else {
        auto &v = f.intervals[it->second];
        v.begin = std::min(row, v.begin);
        v.end = std::max(row, v.end);
      }
    };
    if (f.fn >= 0)
      for (int slot : p.functions.at(f.fn).params)
        touch(slot, f.begin);
    for (int j = f.begin; j < f.end; j++) {
      auto &x = ir[j];
      if (x.op == "Call")
        f.outgoing = std::max(f.outgoing, 4 * (x.b.value - 8));
      if (x.op == "Array" && f.fn >= 0)
        f.arrays[x.dst] = 0;
      operands(x, [&](int slot) { touch(slot, j); });
    }
    // Extend intervals over loop backedges and through blocks where a value
    // is live without a textual use. Never mix the PC spaces of procedures.
    for (auto &b : blocks)
      if (b.begin >= f.begin && b.begin < f.end) {
        for (int v : b.in)
          if (index.contains(v))
            touch(v, b.begin);
        for (int v : b.out)
          if (index.contains(v))
            touch(v, b.end - 1);
      }
    std::sort(f.intervals.begin(), f.intervals.end(), [](auto &a, auto &b) {
      return std::tie(a.begin, a.slot) < std::tie(b.begin, b.slot);
    });
    if (image.options.graph)
      color(f, p, ir, blocks, image.budget);
    else
      scan(f, image.budget);
    place(f, *this);
  }
  validateLayout(p, ir, image);
}
} // namespace minic::rv

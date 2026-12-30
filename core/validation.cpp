#include "validation.hpp"
#include <algorithm>
namespace minic {
namespace {
using Set = std::set<int>;
void check(bool ok, const char *code, const char *reason, Range pos = {}) {
  if (!ok)
    throw Error{"verify", reason, pos, code};
}
bool jump(const IR &i) { return i.op == "Jmp" || i.op == "Cjmp"; }
bool end(const IR &i) {
  return i.op == "Stop" || i.op == "Ret" || i.op == "RetVoid";
}
bool dest(const IR &i) { return i.dst >= 0 && !jump(i) && i.op != "Label"; }
} // namespace
void validateTAC(const Program &p, const vector<IR> &ir) {
  std::map<int, int> labels;
  int fn = -1, args = 0;
  auto slot = [&](int x) {
    return x >= 0 && x < (int)p.names.size() &&
           (p.owners[x] == fn || p.owners[x] < 0);
  };
  check(p.owners.size() == p.names.size(), "C410", "TAC 槽位表长度不一致");
  for (const auto &i : ir) {
    if (i.op == "Arg" || i.op == "ArgRef")
      ++args;
    else {
      check(i.op == "Call" ? args == i.b.value : args == 0, "C410",
            "TAC 实参序列不完整", i.pos);
      args = 0;
    }
    if (i.op == "Call" || i.op == "Func") {
      check(i.other >= 0 && i.other < (int)p.functions.size(), "C410",
            "TAC 函数编号无效", i.pos);
      if (i.op == "Func")
        fn = i.other;
      else
        check(i.b.value == (int)p.functions[i.other].params.size(), "C410",
              "TAC 调用参数数量不符", i.pos);
    }
    if (i.op == "Label")
      check(i.dst >= 0 && labels.emplace(i.dst, fn).second, "C411",
            "标签重复或无效", i.pos);
    for (int x : {i.a.slot, i.b.slot})
      check(x == -1 || slot(x), "C410", "TAC 操作数越界或跨函数", i.pos);
    if (i.op == "Array")
      check(slot(i.dst) && i.dst < (int)p.symbols.size() &&
                p.symbols[i.dst].length > 0,
            "C410", "TAC 数组声明无效", i.pos);
    if (dest(i))
      check(slot(i.dst), "C410", "TAC 写入无效槽位", i.pos);
    if (i.op == "Get" || i.op == "Set")
      check(slot(i.other) && i.other < (int)p.symbols.size() &&
                p.symbols[i.other].length,
            "C410", "TAC 数组地址无效", i.pos);
  }
  check(!args, "C410", "TAC 缺少调用");
  fn = -1;
  for (const auto &i : ir) {
    if (i.op == "Func")
      fn = i.other;
    auto target = [&](int t) {
      return labels.contains(t) && labels.at(t) == fn;
    };
    if (jump(i))
      check(target(i.dst) && (i.op == "Jmp" || target(i.other)), "C411",
            "跳转目标不存在或跨函数", i.pos);
  }
}
void validateGraph(const Program &p, const vector<IR> &ir,
                   const vector<Block> &cfg, const SSA &g) {
  const int n = (int)cfg.size(), m = (int)ir.size();
  check(g.base == (int)p.names.size() && (int)g.values.size() >= g.base &&
            g.blocks.size() == cfg.size() && g.owner.size() == ir.size() &&
            g.rows.size() == ir.size() && g.kills.size() == ir.size(),
        "C412", "SSA 表长度错误");
  vector<Set> pred(n);
  std::map<int, int> labels;
  Set roots;
  int cursor = 0, fn = -1;
  for (int b = 0; b < n; b++) {
    auto &c = cfg[b];
    check(c.begin == cursor && c.begin < c.end && c.end <= m, "C411",
          "基本块不连续");
    auto &entry = ir[c.begin];
    if (entry.op == "Label")
      labels[entry.dst] = b;
    if (entry.op == "Func")
      fn = entry.other;
    if (!b || entry.op == "Func")
      roots.insert(b);
    check(g.blocks[b].fn == fn, "C411", "基本块函数归属错误", entry.pos);
    for (; cursor < c.end; cursor++) {
      auto &i = ir[cursor];
      check(g.owner[cursor] == b &&
                (cursor == c.begin || (i.op != "Func" && i.op != "Label")) &&
                (cursor + 1 == c.end || (!jump(i) && !end(i))),
            "C411", "基本块边界错误", i.pos);
    }
  }
  check(cursor == m, "C411", "基本块未覆盖全部指令");
  for (int b = 0; b < n; b++) {
    auto &c = cfg[b];
    auto &i = ir[c.end - 1];
    vector<int> want;
    auto add = [&](int t) {
      check(labels.contains(t) && g.blocks[labels.at(t)].fn == g.blocks[b].fn,
            "C411", "非法跳转边", i.pos);
      want.push_back(labels.at(t));
    };
    if (jump(i)) {
      add(i.dst);
      if (i.op == "Cjmp")
        add(i.other);
    } else if (!end(i) && b + 1 < n && !roots.contains(b + 1))
      want.push_back(b + 1);
    check(c.next == want, "C411", "后继与终结指令不匹配", i.pos);
    for (int to : want)
      pred[to].insert(b);
  }
  vector<int> todo(roots.begin(), roots.end());
  Set reachable;
  while (!todo.empty()) {
    int b = todo.back();
    todo.pop_back();
    if (reachable.insert(b).second)
      for (int s : cfg[b].next)
        todo.push_back(s);
  }
  vector<bool> claimed(g.values.size());
  Set arrays;
  for (auto &s : p.symbols)
    if (s.length)
      arrays.insert(s.slot);
  auto version = [&](int id, Range pos) -> const Version & {
    check(id >= g.base && id < (int)g.values.size(), "C412", "SSA 版本号无效",
          pos);
    auto &v = g.values[id];
    check(v.slot >= 0 && v.slot < g.base && v.serial > 0 &&
              !arrays.contains(v.slot),
          "C412", "SSA 版本槽位错误", pos);
    return v;
  };
  auto def = [&](int id, int slot, int b, int row, Range pos) {
    auto &v = version(id, pos);
    check(!claimed[id] && v.slot == slot && v.block == b && v.row == row,
          "C412", "SSA 重复定义或定义位置错误", pos);
    claimed[id] = true;
  };
  auto use = [&](int id, int slot, int b, int row, Range pos) {
    if (slot < 0 || arrays.contains(slot)) {
      check(id == slot, "C412", "非标量被错误重命名", pos);
      return;
    }
    const auto &v = version(id, pos);
    check(v.slot == slot, "C412", "SSA 使用的槽位不匹配", pos);
    if (v.block == -1) {
      check(v.row == -1 && !p.names[slot].starts_with("%t"), "C410",
            "临时变量在定义前被读取", pos);
      return;
    }
    check(b >= 0 && v.block >= 0 && v.block < n &&
              g.blocks[b].dom.contains(v.block) &&
              (v.block != b || v.row < row),
          "C413", "定义未支配使用", pos);
  };
  for (int b = 0; b < n; b++) {
    auto &bb = g.blocks[b];
    auto &c = cfg[b];
    auto pos = ir[c.begin].pos;
    check(bb.pred == pred[b] && bb.reachable == reachable.contains(b), "C411",
          "前驱或可达性错误", pos);
    if (!bb.reachable) {
      check(bb.phis.empty(), "C414", "不可达块存在 φ", pos);
      continue;
    }
    Set inputs, dom;
    for (int d : pred[b])
      if (reachable.contains(d)) {
        if (inputs.empty())
          dom = g.blocks[d].dom;
        else
          std::erase_if(dom,
                        [&](int x) { return !g.blocks[d].dom.contains(x); });
        inputs.insert(d);
      }
    if (roots.contains(b)) {
      inputs.insert(-1);
      dom.clear();
    }
    dom.insert(b);
    check(bb.dom == dom, "C413", "支配集合错误", pos);
    if (roots.contains(b))
      check(bb.idom == -1, "C413", "入口块不应有直接支配者", pos);
    else
      check(bb.idom >= 0 && bb.idom < n && bb.idom != b &&
                dom.contains(bb.idom) &&
                g.blocks[bb.idom].dom.size() + 1 == dom.size() &&
                g.blocks[bb.idom].children.contains(b),
            "C413", "直接支配者错误", pos);
    for (auto &[home, phi] : bb.phis) {
      def(phi.dst, home, b, -1, pos);
      check(phi.incoming.size() == inputs.size(), "C414", "φ 输入未覆盖前驱",
            pos);
      for (auto [edge, id] : phi.incoming) {
        check(inputs.contains(edge), "C414", "φ 输入来自非法前驱", pos);
        use(id, home, edge, edge < 0 ? -1 : cfg[edge].end, pos);
      }
    }
    for (int j = c.begin; j < c.end; j++) {
      auto &x = ir[j];
      auto &s = g.rows[j];
      use(s.a.slot, x.a.slot, b, j, x.pos);
      use(s.b.slot, x.b.slot, b, j, x.pos);
      if (dest(x) && x.op != "Array")
        def(s.dst, x.dst, b, j, x.pos);
      Set kills;
      if (x.op == "Call")
        for (int slot : p.summaries[x.other].writes)
          if (!arrays.contains(slot))
            kills.insert(slot);
      for (int id : g.kills[j]) {
        int slot = version(id, x.pos).slot;
        check(kills.erase(slot), "C412", "无效的调用写入", x.pos);
        def(id, slot, b, j, x.pos);
      }
      check(kills.empty(), "C412", "缺少调用写入", x.pos);
    }
  }
  std::set<std::pair<int, int>> serials;
  for (int id = g.base; id < (int)g.values.size(); ++id) {
    auto &v = version(id, {});
    check(serials.emplace(v.slot, v.serial).second, "C412", "SSA 版本序号重复");
    check(claimed[id] || (v.block == -1 && v.row == -1 &&
                          !p.names[v.slot].starts_with("%t")),
          "C412", "SSA 缺少定义");
  }
}
namespace rv {
void validateLayout(const Program &p, const vector<IR> &ir, const Image &im) {
  check(im.budget >= 1 && im.budget <= 8, "C415", "寄存器预算错误");
  int start = 0;
  Set slots;
  for (auto &f : im.layouts) {
    check(f.begin == start && f.end >= start && f.end <= (int)ir.size() &&
              (f.fn < 0 ? start == 0
                        : (start < f.end && ir[start].op == "Func" &&
                           ir[start].other == f.fn)),
          "C416", "栈帧指令范围错误");
    start = f.end;
    int outgoing = 0, spills = 0;
    Set arrays, saved{1, 8};
    if (f.slim) {
      check(f.fn >= 0 && (im.options.mask & Leaf) &&
                p.functions.at(f.fn).params.size() <= 8,
            "C416", "叶函数布局无效");
      saved.clear();
    }
    for (int j = f.begin; j < f.end; j++) {
      if (ir[j].op == "Call") {
        check(!f.slim, "C416", "非叶函数缺少返回地址保存区");
        outgoing = std::max(outgoing, 4 * (ir[j].b.value - 8));
      }
      if (ir[j].op == "Array" && f.fn >= 0)
        arrays.insert(ir[j].dst);
    }
    check(f.outgoing == outgoing, "C416", "传参区长度错误");
    std::map<int, int> last, colors;
    int offset = outgoing, begin = -1;
    auto valid = [&](int s) {
      return s >= 0 && s < (int)p.owners.size() && p.owners[s] == f.fn &&
             slots.insert(s).second;
    };
    for (auto &v : f.intervals) {
      check(valid(v.slot) && v.begin >= f.begin && v.begin >= begin &&
                v.begin <= v.end && v.end < f.end,
            "C415", "无效的活跃区间");
      begin = v.begin;
      colors[v.slot] = v.reg;
      if (v.reg == -1) {
        check(v.offset == offset, "C416", "溢出栈槽重叠或偏移错误");
        offset += 4;
        spills++;
      } else {
        check((v.reg == 9 || (v.reg >= 18 && v.reg < 17 + im.budget)) &&
                  v.offset == -1 &&
                  (im.options.graph || !last.contains(v.reg) ||
                   last[v.reg] < begin),
              "C415", "寄存器越界或活跃区间冲突");
        last[v.reg] = v.end;
        saved.insert(v.reg);
      }
    }
    if (im.options.graph) {
      check(f.removal.size() == colors.size(), "C415", "冲突图缺少顶点");
      for (auto [a, b] : f.edges)
        check(a < b && colors.contains(a) && colors.contains(b) &&
                  (colors[a] < 0 || colors[a] != colors[b]),
              "C415", "干涉边两端分到了同一寄存器");
    }
    for (auto [s, at] : f.arrays) {
      check(valid(s) && arrays.erase(s) && s < (int)p.symbols.size() &&
                p.symbols[s].length > 0 && at == offset,
            "C416", "数组栈槽重叠或偏移错误");
      offset += 4 * (1 + p.symbols[s].length);
      saved.insert(25);
    }
    offset += 4 * (int)saved.size();
    check(arrays.empty() && f.saved == saved && f.spillCount == spills &&
              f.bytes % 16 == 0 && f.bytes >= offset && f.bytes - offset < 16,
          "C416", "栈帧大小、保存区或对齐错误");
  }
  check(start == (int)ir.size() && !im.layouts.empty(), "C416",
        "栈帧未覆盖全部过程");
}
} // namespace rv
} // namespace minic

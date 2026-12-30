#include "comparison.hpp"
#include "validation.hpp"
#include <algorithm>
#include <iostream>
#include <stdexcept>
using namespace minic;
void require(bool ok, string why) {
  if (!ok)
    throw std::runtime_error(why);
}
Program program(const string &src, int mask = O3, bool opt = true) {
  auto p = compile(src, opt, false, mask);
  if (!p.errors.empty())
    throw std::runtime_error(p.errors.front().message);
  return p;
}
string chain(int n) {
  string s;
  for (int i = 0; i < n; i++)
    s += "int f" + std::to_string(i) + "(){return " +
         (i + 1 == n ? "7" : "f" + std::to_string(i + 1) + "()") + ";}\n";
  return s + "print(1);print(f0());";
}
int main() try {
  for (int n : {128, 129, 130})
    for (int mask : {0, int(Inline), int(O3)}) {
      auto p = program(chain(n), mask, mask != 0);
      auto v = execute(p);
      require(n == 128
                  ? v.output == vector<string>{"1", "7"} && v.errorCode.empty()
                  : v.errorCode == "R506" && v.output == vector<string>{"1"},
              "inline depth " + std::to_string(n));
      auto rv = rv::evaluate(p, &v, 2, false);
      require(rv.verdict.status == (n == 128 ? "equal" : "trap"),
              rv.verdict.detail);
    }
  string leaf = "int add(int x){return x+2;} print(add(3));";
  auto a = execute(program(leaf, O2, false)),
       b = execute(program(leaf, O3, false));
  require(a.memory == b.memory && a.peakBytes == b.peakBytes, "O0 allocation");
  for (auto src : {"bool a = true || false; print(a);",
                   "bool a = false && true; print(a);"}) {
    auto test = program(src);
    int hits = 0;
    for (auto &w : test.warnings)
      if (w.code == "W602") {
        require(w.pos.col >= 18, "synthetic assignment warning");
        hits++;
      }
    require(hits == 1, "lost skipped operand warning");
  }
  auto recursive = program("int leaf(){return 4;}int f(int n){if(n==0)return "
                           "leaf();return f(n-1);}print(f(127));");
  require(execute(recursive).errorCode == "R506", "recursive leaf inlining");
  auto reject = [](auto action, string code) {
    try {
      action();
    } catch (const Error &e) {
      require(e.code == code, code + " expected, got " + e.code);
      return;
    }
    throw std::runtime_error("missed " + code);
  };
  auto p = program("int a=1; int b=2; if(a<b) a=3; else a=4; print(a+b);");
  auto graph = [&](auto &ssa) { validateGraph(p, p.raw, p.before, ssa); };
  auto g = p.ssa;
  for (auto &i : g.rows)
    if (i.op == "=") {
      i.dst = g.rows[0].dst;
      if (i.pos.col > 1)
        break;
    }
  reject([&] { graph(g); }, "C412");
  g = p.ssa;
  bool changed = false;
  for (auto &b : g.blocks)
    if (!b.phis.empty()) {
      auto &phi = b.phis.begin()->second;
      phi.incoming.erase(phi.incoming.begin());
      changed = true;
      break;
    }
  require(changed, "missing phi");
  reject([&] { graph(g); }, "C414");
  g = p.ssa;
  for (auto &i : g.rows)
    if (i.op == "+")
      for (auto &block : g.blocks)
        if (!block.phis.empty())
          i.a.slot = block.phis.begin()->second.incoming.begin()->second;
  reject([&] { graph(g); }, "C413");
  g = p.ssa;
  g.blocks[1].idom = -1;
  reject([&] { graph(g); }, "C413");
  auto bad = p.before;
  bad[0].next.clear();
  reject([&] { validateGraph(p, p.raw, bad, p.ssa); }, "C411");
  auto ir = p.raw;
  for (auto &i : ir)
    if (i.op == "Cjmp")
      i.dst = 999;
  reject([&] { validateTAC(p, ir); }, "C411");
  ir = p.raw;
  for (auto &i : ir)
    if (i.op == "+")
      i.a = ref(i.dst);
  reject([&] { buildSSA(p, ir, analyze(ir, p.symbols)); }, "C410");
  p.optimize = false;
  auto image = rv::generate(p, 8);
  auto &iv = image.layouts[0].intervals;
  require(iv.size() > 1 && iv[0].end >= iv[1].begin, "interval fixture");
  iv[1].reg = iv[0].reg;
  reject([&] { rv::validateLayout(p, p.raw, image); }, "C415");
  image = rv::generate(p, 1);
  for (auto &v : image.layouts[0].intervals)
    if (v.reg < 0)
      v.offset += 4;
  reject([&] { rv::validateLayout(p, p.raw, image); }, "C416");
  auto trap = program("print(7); print(3/0);");
  auto v = execute(trap), other = v;
  require(compareVM(trap, v, v).status == "trap", "matching trap");
  other.pos.col++;
  require(compareVM(trap, v, other).status == "different", "trap position");
  other = v;
  other.output.clear();
  require(compareVM(trap, v, other).status == "different", "trap prior output");
  other = v;
  other.errorCode = "R502";
  require(compareVM(trap, v, other).status == "limit", "limit");
  auto rvResult = rv::evaluate(trap, &v);
  other = v;
  other.pos.col++;
  require(rv::compare(trap, other, rvResult.image, *rvResult.run).status ==
              "different",
          "backend trap position");
  auto ok = compareVariants(trap, v, v, 1, true);
  require(ok.first.empty() && ok.stages.size() == 17 &&
              ok.stages.back().status == "trap",
          "verified stages");
  // Test-only failed execution injected through the runner, never into a real
  // optimizer.
  auto deep = program(chain(129));
  auto base = execute(deep);
  other = base;
  other.errorCode.clear();
  other.output.push_back("7");
  auto failure = compareVariants(deep, base, other, 2, false,
                                 [&](const Program &q, int bit) {
                                   return bit == Inline ? other : execute(q);
                                 });
  require(failure.first == "函数内联" &&
              failure.stages[2].status == "different" &&
              failure.stages[3].status == "skipped",
          "pass isolation");
  for (int edge : {-2050, -2049, 0, 2046, 2047, 2147483647}) {
    auto x = program("int n=0;while(n<3)n++;print(n<=" + std::to_string(edge) +
                     ");");
    auto y = execute(x);
    require(rv::evaluate(x, &y).verdict.status == "equal", "slti limits");
  }
  std::cout << "Reliability checks passed\n";
  return 0;
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
} catch (const Error &e) {
  std::cerr << e.message << "\n";
  return 1;
}

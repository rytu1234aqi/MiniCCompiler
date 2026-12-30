#include "minic.hpp"
#include <algorithm>
#include <fstream>
#include <iostream>
using namespace minic;
namespace {
void expect(bool ok, string msg) {
  if (!ok)
    throw std::runtime_error(msg);
}
bool has(const Program &p, string code) {
  for (auto &w : p.warnings)
    if (w.code == code)
      return true;
  return false;
}
Program make(string src, int mask = O3) {
  auto p = compile(src, mask != 0, false, mask);
  expect(p.errors.empty(), src + " failed to compile");
  return p;
}
int count(const Program &p, const Execution &run, string op) {
  int n = 0;
  for (size_t i = 0; i < p.code.size(); i++)
    if (p.code[i].op == op)
      n += run.hits[i];
  return n;
}
void same(const string &src, vector<string> out, string error = "") {
  for (int mask : vector<int>{0, O1, O2, O3, Effects, Inline, Copy, CSE, GVN,
                              Strength, LICM, SCCP}) {
    auto p = make(src, mask);
    auto vm = execute(p);
    expect(vm.output == out && vm.errorCode == error,
           "mask " + std::to_string(mask) + " wrong result in " + src);
  }
}
void validate(const Program &p) {
  auto &g = p.ssa;
  auto restored = destroySSA(g);
  expect(g.rows.size() == p.raw.size(), "SSA lost instructions");
  for (int j = 0; j < (int)g.rows.size(); j++) {
    auto &inst = g.rows[j];
    int b = g.owner[j];
    expect(tacText(restored[j], p.names) == tacText(p.raw[j], p.names),
           "SSA round trip");
    for (int id : {inst.a.slot, inst.b.slot})
      if (id >= g.base) {
        auto v = g.values[id];
        expect(v.block < 0 || g.blocks[b].dom.contains(v.block),
               "non-dominating definition");
        if (v.block == b)
          expect(v.row < j, "use precedes def");
      }
  }
  for (int b = 0; b < (int)g.blocks.size(); b++) {
    auto &d = g.blocks[b];
    if (!d.reachable)
      continue;
    expect(d.dom.contains(b), "reflexive dominance");
    if (d.idom >= 0) {
      auto dom = g.blocks[d.idom].dom;
      dom.insert(b);
      expect(dom == d.dom, "incorrect idom");
    }
    for (auto &[slot, phi] : d.phis) {
      expect(g.slot(phi.dst) == slot && g.values[phi.dst].block == b,
             "phi home");
      for (int pred : d.pred)
        if (g.blocks[pred].reachable) {
          int input = phi.incoming.at(pred);
          auto v = g.values[input];
          expect(v.slot == slot &&
                     (v.block < 0 || g.blocks[pred].dom.contains(v.block)),
                 "wrong phi edge");
        }
    }
  }
}
} // namespace
int main(int argc, char **argv) try {
  expect(argc == 2, "missing examples directory");
  auto example = [&](string name) {
    std::ifstream f(string(argv[1]) + "/" + name + ".mc");
    expect(bool(f), "missing " + name);
    return string(std::istreambuf_iterator<char>(f), {});
  };
  auto s = make(example("15_ssa"));
  validate(s);
  expect(execute(s).output == vector<string>{"22"}, "branch result");
  bool diamond = false, loop = false;
  for (int b = 0; b < (int)s.ssa.blocks.size(); b++) {
    auto &block = s.ssa.blocks[b];
    if (block.phis.empty())
      continue;
    if (block.frontier.contains(b))
      loop = true;
    if (block.fn == 0 && block.pred.size() == 2) {
      diamond = true;
      for (int from : block.pred)
        expect(s.ssa.blocks[from].frontier.contains(b), "diamond DF");
    }
  }
  expect(diamond && loop, "missing iterated phi placement");
  auto src = example("16_advanced");
  auto p = make(src);
  validate(p);
  auto vm = execute(p);
  expect(vm.output == vector<string>{"12", "9", "41124"} && vm.error.empty(),
         "O3 output");
  expect(count(p, vm, "MUL") == 1 && count(p, vm, "SHL") == 100,
         "strength/LICM");
  auto o2 = make(src, O2);
  auto ref = execute(o2);
  expect(count(o2, ref, "MUL") == 201 && ref.output == vm.output &&
             vm.steps < ref.steps,
         "old backend");
  expect(p.stages.size() == 15, "O3 pass count");
  for (int i = 0; i < 8; i++)
    expect(!p.stages[i].changes.empty(), p.stages[i].title + " no effect");
  for (int mask = 1; mask < 256; mask++) {
    auto test = make(src, (mask << 8) | O2);
    expect(execute(test).output == vm.output,
           "advanced mask " + std::to_string(mask));
  }
  auto w = make(example("17_warnings"));
  validate(w);
  for (int k = 601; k <= 608; k++)
    expect(has(w, "W" + std::to_string(k)), "missing W" + std::to_string(k));
  expect(execute(w).output == vector<string>{"2", "7"},
         "warnings should not block");
  expect(!has(make("bool k=false && 1/0>0;print(k);"), "W606"),
         "short-circuit false alarm");
  expect(!has(make("int a=1;while(a<4){a++;}print(a);"), "W604"),
         "backedge constant");
  expect(!has(make("int r(int n){if(n<=0)return 1;return r(n-1);}print(r(2));"),
              "W607"),
         "valid recursion");
  expect(!has(s, "W608"), "implicit zero initialization");
  auto invalid =
      compile("int f(bool cond){while(true){if(cond)break;return 7;}}");
  expect(invalid.errors.size() == 1 && invalid.errors[0].code == "S312" &&
             invalid.raw.empty() && invalid.code.empty(),
         "reachable fallthrough");
  same("int f(){while(true){return 7;}}print(f());", {"7"});
  same("int f(){bool yes=true;if(yes)return 5;}print(f());", {"5"});
  same("int a[2];print(4);{int unused=a[1+1];}", {"4"}, "R505");
  same("int a[2];a[-1]=2;", {}, "R505");
  same("if(false){int x=1/0;}print(2);", {"2"});
  same("int n=0;print(1);print(5%n);", {"1"}, "R504");
  same("int f(int x){return x*8;}print(f(2147483647));print(f(-7));",
       {"-8", "-56"});
  same("int a=4;int b=a;a++;print(b);int t=a+a;a++;print(a+a);", {"4", "12"});
  same("int mix(int x,int y){x+=3;return x*y;}int "
       "k=2;print(mix(k++,k++));print(k);",
       {"15", "4"});
  same("int x=2;void bump(){x++;}void f(){bump();}int main(){int s=0;for(int "
       "i=0;i<5;i++){s+=x*2;f();}print(s);print(x);}",
       {"40", "7"});
  same("int x=4;int f(int n){int t=x+n;if(n>0)x++;return t+x+n;}print(f(2));",
       {"13"});
  same("int n=1;void set(){n=9;}int main(){int n=4;set();print(n+2);}", {"6"});
  same("int x=2;int r(int n){if(n==0)return x; x++;return "
       "r(n-1);}print(r(4));print(x);",
       {"6", "6"});
  same("int f(int x){return x+1;}int r(int n){if(n==1)return f(n);return "
       "r(n-1);}print(r(128));",
       {}, "R506");
  auto alias = make("void a(int v[]){v[0]++;}void b(int u[]){a(u);}int "
                    "x[2];b(x);print(x[0]);");
  expect(alias.summaries[1].writesArgs.contains(0) &&
             alias.summaries[1].readsArgs.contains(0),
         "alias summary");
  expect(execute(alias).output == vector<string>{"1"}, "transitive alias");
  std::cout << "SSA, dominance, optimizations, diagnostics and 255 advanced "
               "combinations passed\n";
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
}

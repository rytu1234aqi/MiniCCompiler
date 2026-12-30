#include "riscv.hpp"
#include <algorithm>
#include <fstream>
#include <iostream>
#include <limits>
using namespace minic;
using rv::Word;
static void check(bool ok, const string &msg) {
  if (!ok)
    throw std::runtime_error(msg);
}
static string file(const string &path) {
  std::ifstream f(path);
  check(bool(f), "missing " + path);
  return {std::istreambuf_iterator<char>(f), {}};
}
static rv::Result run(const string &source, int mask, int n,
                      const string &trap = "") {
  auto p = compile(source, mask != 0, false, mask);
  if (!p.errors.empty())
    throw std::runtime_error(p.errors.front().message);
  auto vm = execute(p);
  check(vm.errorCode == trap, "unexpected reference error " + vm.errorCode);
  auto a = rv::evaluate(p, &vm, n);
  check(a.verdict.status == (trap.empty() ? "equal" : "trap"),
        a.verdict.detail + " " + source.substr(0, 130));
  auto &r = *a.run;
  check(r.regs[0] == 0 && r.calls == vm.calls && r.depth == vm.depth,
        "architectural counters");
  check(r.trace.size() == std::min(r.steps, rv::TraceLimit), "RV trace cap");
  if (trap.empty())
    check(r.regs[2] == rv::Stack && r.regs[1] == 0 && r.regs[8] == 0,
          "unbalanced entry frame");
  for (auto &f : a.image.layouts) {
    check(f.bytes % 16 == 0, "unaligned stack frame");
    for (auto &v : f.intervals) {
      if (v.reg < 0)
        check(v.offset >= f.outgoing &&
                  v.offset + 4 <= f.bytes - 4 * (int)f.saved.size(),
              "stack slot");
      for (auto &w : f.intervals)
        if (w.slot != v.slot && w.reg == v.reg && v.reg >= 0)
          check(v.end < w.begin || w.end < v.begin,
                "overlapping intervals share register");
    }
  }
  std::array<Word, 32> regs{};
  for (auto &e : r.trace) {
    if (e.rd > 0)
      regs[e.rd] = e.value;
    check(regs[2] % 16 == 0, "misaligned sp in trace");
    if (e.access)
      check(!(e.address % 4), "misaligned word access");
  }
  if (r.trace.size() == r.steps)
    check(regs == r.regs, "trace failed to reproduce registers");
  return a;
}
int main(int argc, char **argv) try {
  const string root = string(argv[1]) + "/";
  for (int mask : {0, int(O1), int(O2), int(O3)}) {
    for (int budget : {1, 2, 4, 8}) {
      auto p = run(file(root + "22_pressure.mc"), mask, budget);
      check(p.image.layouts[0].outgoing == 16 &&
                p.image.layouts.at(1).spillCount >= 4 && p.run->exitCode == 78,
            "stack argument convention");
      auto f = run(file(root + "23_rv_frames.mc"), mask, budget);
      check(f.run->exitCode == 17 && f.run->calls == 5 && f.run->depth == 5,
            "recursive array reference");
      run("int f(int x){return x;} int g(int x){return 2*f(x)+f(x+1);} int "
          "a=g(7);print(a);",
          mask, budget);
      run("int a=3;int inc(){a++;return a;}int main(){int "
          "b=a+inc();print(b);return a;}",
          mask, budget);
      run("int a=-2147483647-1;int "
          "b=-1;print(a/"
          "b);print(a%b);print(-a);print(a<b);print(a>=b);print(2147483647*2);"
          "print(2048);print(-2049);",
          mask, budget);
      run("bool yes=true;bool "
          "a[]={false,true};print(!yes);print(yes||a[9]);print(a[1]&&yes);",
          mask, budget);
      run("int a[1024];int z[1024];int f(int n){int t[1024]; int "
          "b[1024];t[1023]=n; b[1000]=t[1023];return b[1000];}int "
          "main(){z[0]=f(17);return z[0];}",
          mask, budget);
      run("int a=7;print(a);int b=10/(a-7);", mask, budget, "R501");
      run("print(false);print(2%0);", mask, budget, "R504");
      run("int f(int a[]){return a[-1];}int a[1];print(f(a));", mask, budget,
          "R505");
      run("int f(){return f();}print(f());", mask, budget, "R506");
    }
  }
  string many = "int x=1;while(x<2){";
  for (int i = 0; i < 290; i++)
    many += "x+=1;";
  auto loop = run(many + "}print(x);", 0, 1);
  check(loop.image.code.size() > 1024, "exercise long branches");
  auto src = file(root + "21_rv32im.mc");
  auto p = compile(src);
  auto vm = execute(p);
  auto image = rv::generate(p);
  for (auto &i : image.code) {
    i.ir = -1;
    i.text = "garbage";
    i.labels.clear();
  }
  auto s = rv::simulate(image);
  check(s.output == vector<string>({"20", "true"}), "machine words alone");
  auto mismatch = s;
  mismatch.output[0] = "21";
  check(rv::compare(p, vm, image, mismatch).status == "different",
        "output mismatch detection");
  mismatch = s;
  mismatch.memory[rv::Data] ^= 1;
  check(rv::compare(p, vm, image, mismatch).status == "different",
        "memory mismatch detection");
  check(rv::compare(p, vm, image, rv::simulate(image, false, 3)).status ==
            "limit",
        "step limit must not claim success");
  image.code[0].word = 0xffffffff;
  check(rv::simulate(image).errorCode == "RV01", "invalid instruction");
  // Literal instruction fixture independent of the MiniC assembler/selector.
  rv::Image fixture;
  for (Word w :
       {0x00700093u, 0xffd00113u, 0x022081b3u, 0x0220c233u, 0x0220e2b3u,
        0x0200c333u, 0x0200e3b3u, 0x05d00893u, 0x00000073u})
    fixture.code.push_back({w, -1, {}});
  auto m = rv::simulate(fixture);
  check(!m.error.size() && Int(m.regs[3]) == -21 && Int(m.regs[4]) == -2 &&
            m.regs[5] == 1 && Int(m.regs[6]) == -1 && m.regs[7] == 7,
        "binary M extension and native zero-divisor behavior");
  auto longRun = run("int i=0;while(i<3000){i++;}print(i);", 0, 2);
  check(longRun.run->steps > rv::TraceLimit &&
            longRun.run->output == vector<string>{"3000"},
        "long runs");
  std::cout << "RV32IM decode, ABI, liveness, spills, recursion, arrays, "
               "faults and agreement passed\n";
  return 0;
} catch (const std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}

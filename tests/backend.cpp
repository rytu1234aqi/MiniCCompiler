#include "validation.hpp"
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <stdexcept>
using namespace minic;
namespace fs = std::filesystem;
void check(bool ok, string why) {
  if (!ok)
    throw std::runtime_error(why);
}
int main(int argc, char **argv) try {
  int covered = 0, total = 0;
  bool improved = false, different = false;
  auto test = [&](string src, int opt, bool exhaustive = false) {
    auto p = compile(src, opt != 0, false, opt);
    check(p.errors.empty(), p.errors.empty() ? "" : p.errors[0].message);
    auto vm = execute(p);
    for (int k : {1, 2, 8}) {
      for (bool graph : {false, true}) {
        vector<int> masks = {0, 1, 2, 4, 8, 16, 32, 64, 128, 256, 511};
        if (exhaustive) {
          masks.clear();
          for (int i = 0; i < 512; i++)
            masks.push_back(i);
        }
        int before = 0;
        for (int mask : masks) {
          ++total;
          p.backend = {mask, graph, false};
          auto x = rv::evaluate(p, &vm, k, false);
          auto why = " mask " + std::to_string(mask) + " k " +
                     std::to_string(k) + " graph " + std::to_string(graph) +
                     " opt " + std::to_string(opt) + "\n" + src;
          check(x.verdict.status == (vm.errorCode.empty() ? "equal" : "trap"),
                x.verdict.detail + why);
          auto &r = *x.run;
          if (!mask)
            before = r.steps;
          if (mask == 511 && r.steps < before)
            improved = true;
          if (vm.errorCode.empty())
            check(r.regs[2] == rv::Stack && r.regs[8] == 0 && r.regs[1] == 0,
                  "unbalanced frame" + why);
          for (auto &e : x.image.edits) {
            check((e.pass & mask) != 0, "disabled rewrite");
            covered |= e.pass;
          }
          for (auto &f : x.image.layouts)
            if (graph)
              for (auto &a : f.intervals)
                for (auto &b : f.intervals)
                  if (a.slot < b.slot && a.reg >= 0 && a.reg == b.reg &&
                      a.end >= b.begin && b.end >= a.begin)
                    different = true;
        }
      }
    }
  };
  for (auto &file : fs::directory_iterator(argv[1]))
    if (file.path().extension() == ".mc") {
      std::ifstream f(file.path(), std::ios::binary);
      string src((std::istreambuf_iterator<char>(f)), {});
      for (int opt : {0, int(O2), int(O3)})
        test(src, opt);
    }
  test("int n=0;int "
       "sum=0;while(n<15){n++;if(n==3)continue;sum+=n;if(n==8)break;}print(sum)"
       ";",
       0, true);
  test("int x=1;int f(){x=2;x=4;int a=x+x;return a;}print(f());", 0);
  test("int n=0;while(n<4){int a=3;n+=a;}print(n);", 0);
  test("int a[2];print(5);print(a[-1]);", 0);
  test("int f(){return f();}print(f());", O3);
  test("int z=0;print(1);print(2%z);", 0);
  test("int z=0;print(2);print(2/z);", O3);
  test("int f(int x){int a[3];a[0]=x;return a[0];}print(f(-9));", 0);
  test("int a=1;int "
       "b=2147483647;print(a-2048);print(a-2047);print(b+1);print(b/(-1));",
       0);
  string many = "int a=1;while(a<2){";
  for (int i = 0; i < 290; i++)
    many += "a+=1;";
  test(many + "}print(a);", 0);
  // A physically overlapping pair must still be rejected if there is
  // an actual interference edge, even when interval envelopes are ignored.
  auto p =
      compile("int f(int x,int y){return x+y;}print(f(2,3));", false, false, 0);
  p.backend = {rv::AllMachine, true, true};
  auto vm = execute(p);
  auto result = rv::evaluate(p, &vm, 8, false);
  auto &frame = result.image.layouts.at(1);
  check(frame.slim && !frame.saved.contains(1) && !frame.saved.contains(8),
        "leaf save area");
  check(!frame.edges.empty(), "missing parameter edge");
  auto [u, v] = frame.edges.front();
  for (auto &slot : frame.intervals)
    if (slot.slot == u || slot.slot == v)
      slot.reg = 9;
  bool caught = false;
  try {
    rv::validateLayout(p, p.raw, result.image);
  } catch (const Error &e) {
    caught = e.code == "C415";
  }
  check(caught, "conflicting colors accepted");
  std::cout << total << " RV cases passed, covered mask " << covered << "\n";
  check(covered == rv::AllMachine, "missing rewrite coverage");
  check(improved && different,
        "missing optimization or interference-sensitive assignment");
  return 0;
} catch (const Error &e) {
  std::cerr << e.code << " " << e.message << "\n";
  return 1;
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
}

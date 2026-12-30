#include "debug.hpp"
#include <fstream>
#include <iostream>
using namespace minic;
static void require(bool ok, const string &msg) {
  if (!ok)
    throw std::runtime_error(msg);
}
static string source(string path) {
  std::ifstream file(path);
  return {std::istreambuf_iterator<char>(file), {}};
}
int main(int argc, char **argv) try {
  string root = string(argv[1]) + "/";
  auto t = compile(source(root + "18_journey.mc"), true, false, O2, true);
  std::map<string, int> events;
  int nesting = 0;
  for (auto &e : t.events) {
    ++events[e.kind];
    if (e.kind == "scope")
      ++nesting;
    if (e.kind == "pop")
      --nesting;
    if (e.kind == "patch")
      require(t.preCode.at(e.arg).op.starts_with("J"), "backpatch address");
  }
  for (string k : {"scan", "token", "enter", "leave", "node", "declare",
                   "resolve", "short", "label", "temp", "emit", "patch"})
    require(events[k] > 0, k);
  require(nesting == 0 && events["enter"] == events["leave"] &&
              events["emit"] == t.raw.size(),
          "event balance");
  for (bool opt : {false, true}) {
    auto p = compile(source(root + "19_breakpoint.mc"), opt);
    DebugSession d(p);
    for (auto &symbol : p.symbols)
      require(!d.visible(symbol.slot, 0), "no initialized values at entry");
    auto step = [&](string a) { d.move({a}); };
    require(!d.vm.done && d.vm.r.steps == 0 && d.vm.r.output.empty(),
            "lazy start");
    DebugRequest stop{"continue"};
    stop.lines[12] = "i == 50 && sum > 1000";
    d.move(stop, 10);
    require(d.reason == "running", "yield to worker");
    stop.action = "resume";
    while (d.reason == "running")
      d.move(stop, 99);
    require(d.reason == "条件断点" && d.evaluate("sum").value == 1225 &&
                d.evaluate("i").value == 50,
            "conditional");
    require(d.evaluate("sum==1225 || 1/0==0").value == 1,
            "short-circuit watch");
    for (string expr :
         {"i++", "twice(1)", "1/0", "i = 2", "print(2)", "i); i++; print(2"}) {
      bool blocked = false;
      try {
        d.evaluate(expr);
      } catch (const std::exception &) {
        blocked = true;
      }
      require(blocked && d.evaluate("i").value == 50, "read only " + expr);
    }
    int pos = d.vm.r.steps;
    step("save");
    DebugRequest write{"continue"};
    write.writes.insert(
        p.ast.children.back().children.back().children[0].children[0].slot);
    d.move(write);
    require(d.reason.starts_with("写入断点") && d.evaluate("sum").value == 1275,
            "write");
    step("back");
    require(d.evaluate("sum").value == 1225, "store undo");
    d.move({"seek", pos});
    require(d.vm.r.steps == pos && d.evaluate("sum").value == 1225,
            "checkpoint");
    DebugRequest caller{"continue"};
    caller.lines[15] = "";
    d.move(caller);
    require(d.reason == "行断点", "call line");
    int at = d.vm.r.steps;
    step("into");
    require(d.vm.frames.size() == 2 && d.evaluate("x").value == 5050,
            "step into");
    step("out");
    require(d.vm.frames.size() == 1 && d.vm.stack.back() == 10100, "step out");
    d.move({"seek", at});
    caller.action = "over";
    d.move(caller);
    require(d.vm.frames.size() == 1 && d.evaluate("answer").value == 10100 &&
                p.code.at(d.vm.pc).pos.line == 16,
            "step over");
    step("continue");
    auto all = execute(p, 100000, true);
    require(d.vm.done && all.output == d.vm.r.output &&
                all.memory == d.vm.r.memory && all.hits == d.vm.r.hits &&
                all.edgeHits == d.vm.r.edgeHits,
            "resume equivalence");
    step("restart");
    require(!d.vm.done && d.vm.r.steps == 0 && d.vm.r.output.empty() &&
                d.high == 0,
            "restart");
    auto array = compile("void add(int a[]){a[1]+=3;}\nint main(){int "
                         "x[]={1,2};\nadd(x);\nprint(x[1]);}",
                         opt);
    DebugSession a(array);
    a.move({"continue", 0, {{3, ""}}});
    a.move({"continue", 0, {}, {1}});
    require(a.reason.starts_with("写入断点") && a.evaluate("a[1]").value == 5,
            "alias tracking");
    a.move({"back"});
    require(a.evaluate("a[1]").value == 2, "undo alias");
    auto f = compile(source(root + "20_tree.mc"), opt);
    DebugSession fib(f);
    fib.move({"continue"});
    require(fib.vm.r.frames.size() == 16 && fib.vm.r.frames.at(1).result == 5,
            "recursion tree");
    auto trap = compile("int f(int n){return 1/n;} print(f(0));", opt);
    DebugSession fault(trap);
    fault.move({"continue"});
    require(fault.vm.done && fault.vm.r.errorCode == "R501" &&
                fault.vm.frames.size() == 2,
            "failure stack");
    fault.move({"back"});
    require(!fault.vm.done && fault.vm.stack.back() == 0, "undo trap");
    auto longRun = compile("int x=0;while(x<2000){x++;}", opt);
    DebugSession l(longRun);
    l.move({"continue", 0, {{1, "x==1999"}}});
    if (l.reason.starts_with("条件错误"))
      l.move({"continue", 0, {{1, "x==1999"}}});
    require(l.vm.r.steps > 5000 && !l.vm.done && l.evaluate("x").value == 1999,
            "live beyond trace");
  }
  std::cout << "P5 live machine and lesson events OK\n";
  return 0;
} catch (const std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}

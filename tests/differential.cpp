#include "riscv.hpp"
#include <iostream>
#include <memory>
#include <random>
using namespace minic;
namespace {
// This oracle only consumes the typed AST. No TAC, bytecode or VM arithmetic.
struct Interpreter {
  vector<Int> mem;
  const Program &p;
  using Array = std::shared_ptr<vector<Int>>;
  vector<Array> arrays;
  vector<const Node *> bodies;
  int depth = 0;
  Int returned = 0;
  int result = -1, fuel = 20000;
  enum Flow { Normal, Returned, Break, Continue } flow = Normal;
  vector<string> output;
  explicit Interpreter(const Program &p)
      : mem(p.names.size()), p(p), arrays(mem.size()) {
    for (auto &n : p.ast.children)
      if (n.kind == "Function")
        bodies.push_back(&n.children.back());
    for (auto &s : p.symbols)
      if (s.length > 0)
        arrays[s.slot] = std::make_shared<vector<Int>>(s.length);
    for (auto &s : p.symbols)
      if (s.name == "$return")
        result = s.slot;
  }
  Int &element(int slot, Int index) {
    auto &data = *arrays.at(slot);
    if (index < 0 || index >= (int)data.size())
      throw std::domain_error("R505");
    return data[index];
  }
  Int invoke(const Node &n) {
    auto &params = p.functions[n.fn].params;
    vector<Int> values;
    vector<Array> refs;
    for (auto &x : n.children) {
      bool ref = x.type.ends_with("[]");
      values.push_back(ref ? 0 : eval(x));
      refs.push_back(ref ? arrays[x.slot] : nullptr);
    }
    if (++depth > 128)
      throw std::domain_error("R506");
    auto saved = mem;
    auto oldArrays = arrays;
    for (size_t i = 0; i < params.size(); i++) {
      mem[params[i]] = values[i];
      arrays[params[i]] = refs[i];
    }
    visit(*bodies.at(n.fn));
    Int value = flow == Returned ? returned : 0;
    flow = Normal;
    --depth;
    for (auto &s : p.symbols)
      if (s.fn == n.fn) {
        mem[s.slot] = saved[s.slot];
        arrays[s.slot] = oldArrays[s.slot];
      }
    return value;
  }
  Int eval(const Node &n) {
    auto op = n.kind == "Compound" ? n.text.substr(0, 1) : n.text;
    if (n.kind == "Name")
      return mem.at(n.slot);
    if (n.kind == "Int")
      return std::stoi(op);
    if (n.kind == "Bool")
      return op == "true";
    auto &c = n.children;
    if (n.kind == "Call")
      return invoke(n);
    if (n.kind == "Index")
      return element(n.slot, eval(c[0]));
    if (n.kind == "Prefix" || n.kind == "Postfix") {
      Int &dst = c[0].kind == "Index" ? element(n.slot, eval(c[0].children[0]))
                                      : mem.at(n.slot);
      auto old = dst;
      dst = Int(int64_t(old) + (op == "++" ? 1 : -1));
      return n.kind == "Prefix" ? dst : old;
    }
    int64_t a = eval(c.at(0));
    if (n.kind == "Unary")
      return op == "!" ? !a : op == "-" ? Int(-a) : Int(a);
    if (op == "&&")
      return a && eval(c[1]);
    if (op == "||")
      return a || eval(c[1]);
    int64_t b = eval(c[1]);
    if (op == "+")
      return Int(a + b);
    if (op == "-")
      return Int(a - b);
    if (op == "*")
      return Int(a * b);
    if (op == "/" || op == "%") {
      if (!b)
        throw std::domain_error(op == "/" ? "R501" : "R504");
      return op == "/" ? Int(a / b) : Int(a % b);
    }
    if (op == "<")
      return a < b;
    if (op == "<=")
      return a <= b;
    if (op == ">")
      return a > b;
    if (op == ">=")
      return a >= b;
    if (op == "==")
      return a == b;
    if (op == "!=")
      return a != b;
    throw std::logic_error(op);
  }
  void visit(const Node &n) {
    if (flow != Normal)
      return;
    if (--fuel < 0)
      throw std::runtime_error("generator produced unbounded loop");
    const auto &c = n.children;
    if (n.kind == "Program") {
      for (auto &x : c)
        if (x.kind != "Function" && x.kind != "Main")
          visit(x);
      for (auto &x : c)
        if (x.kind == "Main")
          visit(x.children.back());
      return;
    }
    if (n.kind == "Discard") {
      eval(c[0]);
      return;
    }
    if (n.kind == "Decl" && n.length) {
      auto a = arrays[n.slot] = std::make_shared<vector<Int>>(n.length);
      for (size_t i = 0; i < c.size(); i++)
        (*a)[i] = eval(c[i]);
      return;
    }
    if (n.kind == "IndexAssign") {
      auto idx = eval(c[0].children[0]);
      int64_t a = n.text == "=" ? 0 : element(n.slot, idx);
      int64_t b = eval(c[1]);
      if (!b && (n.text == "/=" || n.text == "%="))
        throw std::domain_error(n.text == "/=" ? "R501" : "R504");
      element(n.slot, idx) = Int(n.text == "="    ? b
                                 : n.text == "+=" ? a + b
                                 : n.text == "-=" ? a - b
                                 : n.text == "*=" ? a * b
                                 : n.text == "/=" ? a / b
                                                  : a % b);
      return;
    }
    if (n.kind == "While" || n.kind == "For") {
      bool counted = n.kind == "For";
      if (counted)
        visit(c[0]);
      while (eval(c[counted ? 1 : 0])) {
        visit(c.back());
        if (flow == Returned)
          return;
        bool stop = flow == Break;
        flow = Normal;
        if (stop)
          break;
        if (counted)
          visit(c[2]);
      }
    } else if (n.kind == "Break")
      flow = Break;
    else if (n.kind == "Continue")
      flow = Continue;
    else if (n.kind == "Prefix" || n.kind == "Postfix")
      eval(n);
    else if (n.kind == "Compound")
      mem.at(n.slot) = eval(n);
    else if (n.kind == "Print") {
      auto v = eval(c[0]);
      output.push_back(c[0].type == "bool" ? (v ? "true" : "false")
                                           : std::to_string(v));
    } else if (n.kind == "If") {
      if (eval(c[0]))
        visit(c[1]);
      else if (c.size() == 3)
        visit(c[2]);
    } else if (n.kind == "Assign" || n.kind == "Decl")
      mem.at(n.slot) = c.empty() ? 0 : eval(c[0]);
    else if (n.kind == "Return") {
      returned = c.empty() ? 0 : eval(c[0]);
      if (!depth)
        mem.at(result) = returned;
      flow = Returned;
    } else if (n.kind == "Block" || n.kind == "Program" ||
               n.kind == "Declarations")
      for (auto &child : c)
        visit(child);
    else if (n.kind != "Empty")
      throw std::logic_error(n.kind);
  }
};
void compare(const string &src, int mask) {
  auto p = compile(src, mask != 0, false, mask);
  auto fail = [&](string why) {
    throw std::runtime_error(why + " mask " + std::to_string(mask) + "\n" +
                             src);
  };
  if (!p.errors.empty())
    fail(p.errors.front().message);
  Interpreter ast(p);
  string trap;
  try {
    ast.visit(p.ast);
  } catch (const std::domain_error &e) {
    trap = e.what();
  }
  auto vm = execute(p);
  auto rv32 = rv::evaluate(p, &vm, 1 + (mask % 8), false);
  auto &verdict = rv32.verdict;
  if (verdict.status != (trap.empty() ? "equal" : "trap"))
    fail("RISC-V " + verdict.detail);
  for (bool graph : {false, true}) {
    p.backend = {rv::AllMachine, graph, false};
    auto m = rv::evaluate(p, &vm, 1 + (mask % 8), false);
    if (m.verdict.status != verdict.status)
      fail(string(graph ? "graph " : "linear ") + m.verdict.detail);
  }
  if (vm.output != ast.output)
    fail("different print output");
  if (!trap.empty()) {
    if (vm.errorCode != trap)
      fail("lost trap");
    return;
  }
  if (!vm.error.empty())
    fail(vm.error);
  for (auto &s : p.symbols)
    if (!s.scope && (s.length ? vm.arrays[s.slot] != *ast.arrays[s.slot]
                              : vm.memory[s.slot] != ast.mem[s.slot]))
      fail(s.name + " differs");
}
struct Generator {
  std::mt19937 rng{20261217};
  int pick(int max) { return rng() % max; }
  string number() { return std::to_string(pick(12)); }
  string expr(int depth) {
    if (!depth) {
      vector<string> options = {"x", "y",          "i",     "0",
                                "1", "2147483647", number()};
      return options[pick((int)options.size())];
    }
    string a = expr(depth - 1), b = expr(depth - 1);
    string op = vector<string>{"+", "-", "*", "/", "%"}[pick(5)];
    if ((op == "/" || op == "%") && pick(3))
      b = std::to_string(pick(10) + 1);
    return "(" + a + op + b + ")";
  }
  string program() {
    string s = "int x=" + number() + ",y=" + number() + ",i=0; bool ok=false;";
    s += "while(i<" + number() + "){";
    s += "ok=(x<y || i==0) && !(y==" + number() + ");";
    s += "if(ok){int x=" + expr(2) + ";y=x+0;}else x=" + expr(2) + ";";
    s += "i=i+1;}";
    s += "for(int j=0;j<" + number() + ";++j){if(j%3==0)continue;if(j>" +
         number() + ")break;x+=" + expr(1) + ";print(x++);}";
    s += "if(i!=0 && (x/i>=y || ok)){y=" + expr(1) + ";}else{y=x*1;}";
    if (pick(2))
      s += "if(x<=y)return -x;";
    return s + "x=" + expr(2) + ";return x-y;";
  }
};
} // namespace
int main() try {
  Generator gen;
  for (int i = 0; i < 500; i++) {
    auto src = gen.program();
    for (int mask : vector<int>{0, O1, O2, gen.pick(256), O3,
                                ((i * 7919 + 33507) & 65535)})
      compare(src, mask);
  }
  for (int config = 0; config < 512; ++config) {
    int mask = config <= O2 ? config : ((config - 256) << 8) | O2;
    compare("int fib(int n){if(n<2)return n;return fib(n-1)+fib(n-2);}int "
            "main(){print(fib(7));return fib(0);}",
            mask);
    compare("int g=2;int bump(){print(g);return ++g;}int pick(int x,int "
            "y){return 10*x+y;}int main(){int "
            "v=g+bump();print(pick(g,bump()));g+=bump();print(g);return v;}",
            mask);
    compare("int sum(int a[],int i){if(i<0)return 0;int b[]={a[i]};a[i]+=i;int "
            "t=sum(a,i-1);return b[0]+t;}int main(){int "
            "a[4]={2,3,5};print(sum(a,3));return a[2];}",
            mask);
    compare("void inc(int a[],int b[]){int i=0;a[i++] += "
            "b[0]++;print(++b[i]);return;}int a[]={3,4};inc(a,a);print(a[0]);",
            mask);
    compare("bool even(int n){if(n==0)return true;return odd(n-1);}bool "
            "odd(int n){return n>0 && even(n-1);}bool "
            "a[]={even(6),odd(4)};print(a[0] && !a[1]);",
            mask);
    compare(
        "int a[]={1,2};int f(int b[]){int unused=b[2];return 0;}print(3);f(a);",
        mask);
    compare("int f(int a[],int i){a[i]=9;return 0;}int a[2];f(a,-1);", mask);
    compare(
        "int size=2;void set(){size=8;}int main(){set();print(size);for(int "
        "i=0;i<3;i++){int b[2]={i};print(b[1]++);}return size;}",
        mask);
    compare("int i=0,x=0;while(i<5){if(i<2)x=x+2;else x=x-1;i=i+1;}bool "
            "a=x==1||1/0>0;return x;",
            mask);
    compare("int n=1;while(n<4)n=n+1;if(n>2)n=7;else n=7;int x=n*1;return x+0;",
            mask);
    compare("int z=0;int x=(1/z)*0;", mask);
    compare("int i=0;for(;;){if(i++>4)break;for(int "
            "j=0;j<4;++j){if(j%2==0)continue;print(i+j);if(i==4)break;}}print("
            "i==6);",
            mask);
    compare("int x=1;print(x + ++x);print(x++ - --x);x+=x++;print(x);{int "
            "unused=1%0;}",
            mask);
    compare("int "
            "x=0;while(++x<10){if(x%2==1)continue;print(x);if(x>4)break;}print("
            "false && x++>0);return x;",
            mask);
  }
  std::cout << "500 seeded programs x 6 configurations, 14 fixtures x 512 "
               "masks (AST, VM, RV32IM) "
               "passed\n";
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
}

#include "minic.hpp"
#include <iostream>
#include <map>
using namespace minic;
void expect(bool ok, string why) {
  if (!ok)
    throw std::runtime_error(why);
}
void valid(string src, std::map<string, Int> expected) {
  for (bool opt : {false, true}) {
    auto p = compile(src, opt);
    expect(p.errors.empty(), "compile " + src);
    auto r = execute(p, 100000, true);
    expect(r.error.empty(), "runtime " + src);
    std::map<string, Int> got;
    for (auto &s : p.symbols)
      if (s.scope == 0)
        got[s.name] = r.memory.at(s.slot);
    expect(got == expected, "result " + src);
    expect(!r.trace.empty() && r.trace.back().stack.empty(), "stack balance");
  }
}
void invalid(string src, string stage) {
  auto p = compile(src);
  expect(!p.errors.empty() && p.errors[0].stage == stage && p.code.empty(),
         "missing error: " + src);
}
// Each stage can be called and inspected without running the whole pipeline.
void stages() {
  Program p;
  lex("int x=2+3*4;", p);
  expect(p.tokens.size() == 10 && p.tokens[1].kind == "IDENT" &&
             p.tokens[5].pos.col == 9,
         "token columns");
  parse(p);
  auto &expr = p.ast.children.at(0).children.at(0).children.at(0);
  expect(expr.text == "+" && expr.children.at(1).text == "*", "AST precedence");
  check(p);
  expect(expr.type == "int" && p.symbols.size() == 1 && p.raw.empty(),
         "typed AST");
  generate(p);
  expect(p.raw.size() == 3 && tacText(p.raw[0], p.names) == "%t0 = 3 * 4",
         "TAC order");
  lower(p);
  expect(p.code.front().op == "PUSH" && p.code[2].op == "MUL" &&
             p.code.back().op == "HALT",
         "bytecode");
  expect(execute(p).memory.at(0) == 14, "VM expression");
}
void regression() {
  for (auto src :
       {"int a[0];", "int a[1025];", "int a[];", "int a[2][3];", "void x;"})
    invalid(src, "parser");
  for (auto src : {"int a[1]={1,2};",
                   "int a[2]={true};",
                   "int a[2];print(a);",
                   "int a[2];a[false]=1;",
                   "int a;a[0]=3;",
                   "int a[2];a=a;",
                   "bool a[]={true};a[0]++;",
                   "print(missing());",
                   "int f(int x){if(x>0)return x;}",
                   "int f(){return false;}",
                   "int f(){return;}",
                   "int f(int a,int a){return a;}",
                   "int f(int n){int n;return n;}",
                   "int f(){return x;}int main(){int x=1;}",
                   "void f(){return 1;}",
                   "void f(){}int a=f();",
                   "void f(){}bool x=f()==f();",
                   "int f(){return 1;}int f(){return 2;}",
                   "void f(int a[]){}bool b[2];f(b);",
                   "void f(int a[]){}int a;f(a);",
                   "void f(int a){}f();",
                   "void f(int a){}f(false);",
                   "int main(int n){}",
                   "int main(){}int main(){}",
                   "void f(){break;}"})
    invalid(src, "semantic");
  for (bool opt : {false, true}) {
    auto p = compile("int f(int n){if(n==1)return 1;return n*f(n-1);}int "
                     "main(){return f(5);}",
                     opt);
    auto r = execute(p, 100000, true);
    expect(r.error.empty() && r.depth == 5 && r.calls == 5 &&
               r.frames.size() == 6 && r.trace.back().frame == 0,
           "recursive depth");
    for (int k = 1; k <= 5; k++) {
      auto &f = r.frames[k];
      expect(f.parent == k - 1 && f.args[0] == 6 - k && f.end > f.start &&
                 r.trace[f.start].frame == k && r.trace[f.end].frame == k - 1,
             "stack trace");
    }
    expect(r.frames[1].result == 120 && r.frames[5].result == 1,
           "recursive result");
    auto overflow =
        execute(compile("int rec(){return rec();}rec();", opt), 100000, true);
    expect(overflow.errorCode == "R506" && overflow.depth == 128,
           "recursion guard");
    auto trap = execute(compile("int a[3];print(4);{int unused=a[3];}", opt));
    expect(trap.errorCode == "R505" && trap.output == vector<string>{"4"},
           "unused array read can trap");
    auto many = execute(compile("void f(){}for(int i=0;i<2000;i++)f();", opt),
                        100000, true);
    expect(many.calls == 2000 && many.depth == 1 && many.trace.size() == 5000 &&
               many.frames.size() < 2000,
           "trace limit");
  }
  valid("int x=4;int f(){return ++x;}int main(){return x+f();}",
        {{"x", 5}, {"$return", 9}});
  valid("int f(int x){return x;}int main(){int n=6;return f(f(n));}",
        {{"n", 6}, {"$return", 6}});
  valid("int i=8,s=0;for(int i=1;i<=100;i++){if(i%2==0)continue;s+=i;}",
        {{"i", 8}, {"s", 2500}});
  valid("int i=0,s=0;for(;i<10;){++i;if(i>6)break;s+=i;}",
        {{"i", 7}, {"s", 21}});
  valid("int x=13;x-=1;x*=3;x/=4;x%=5;int y=x--,z=--x;",
        {{"x", 2}, {"y", 4}, {"z", 2}});
  valid("int x=-7%3,y=7%-3,z=(-2147483647-1)%-1;",
        {{"x", -1}, {"y", 1}, {"z", 0}});
  valid("int x=0;for(int k=0;k<3;k++){while(true){x++;break;}continue;}",
        {{"x", 3}});
  valid("int i=0;for(;;++i)if(i==3)return i;", {{"i", 3}, {"$return", 3}});
  invalid("int i=0;for(;1;i++){}", "semantic");
  invalid("for(int k=0;k<1;k++){}print(k);", "semantic");
  invalid("break;", "semantic");
  invalid("if(true)continue;", "semantic");
  invalid("bool b=true;b++;", "semantic");
  invalid("int x=1;x+=false;", "semantic");
  invalid("bool b=1%true;", "semantic");
  invalid("print();", "parser");
  invalid("for(int i=0 i<5;i++){}", "parser");
  for (bool opt : {false, true}) {
    auto out = execute(
        compile("int i=0;for(;;){if(i==3)break;print(i++);}print(i==3);{int "
                "unused=2%0;}",
                opt),
        10000, true);
    expect(out.output == vector<string>{"0", "1", "2", "true"} &&
               out.errorCode == "R504",
           "output survives trap");
    int next = 0;
    for (auto &s : out.trace)
      if (s.outputIndex != -1)
        expect(s.outputIndex == next++, "output replay index");
    expect(next == 4, "output replay length");
  }
  auto bad = compile("int 8x = @; #");
  expect(bad.errors.size() == 3 && bad.errors[0].code == "L102" &&
             bad.errors[2].code == "L101",
         "lex recovery");
  bad = compile("int x=2 // comment\nreturn x");
  expect(bad.errors.size() == 2 && bad.errors[0].pos.col == 8 &&
             bad.errors[0].fix == ";" && bad.errors[1].pos.col == 9,
         "insert location");
  bad = compile("int count;\nint count;\ncoutn=1;");
  expect(bad.errors.size() == 2 && bad.errors[0].hasRelated &&
             bad.errors[0].related.col == 5 && bad.errors[1].fix == "count",
         "suggestion");
  auto p = compile("int x=3; x=x+1; return x;");
  expect(p.symbols[0].pos.col == 5 && p.raw[0].pos.col == 1 &&
             p.raw[0].pos.endCol == 9 && p.raw[2].pos.endCol == 16 &&
             p.raw[3].pos.endCol == 26,
         "full statement");
  for (bool opt : {false, true}) {
    p = compile("int i=0;while(i<1000){i=i+1;}bool done=i==1000;", opt);
    auto vm = execute(p, 100000, true);
    expect(vm.steps > 5000 && vm.trace.size() == 5000 && vm.memory[1] &&
               vm.hits[vm.hits.size() - 2] == 1,
           "uncapped PC hits");
    expect(vm.blockHits == vector<int>{1, 1001, 1000, 1} &&
               vm.edgeHits[1] == vector<int>{1000, 1},
           "loop stats");
    int sum = 0;
    for (auto h : vm.hits)
      sum += h;
    expect(sum == vm.steps && execute(p).hits == vm.hits,
           "stats independent of recording");
    auto trapped = execute(compile("int x=1/0;", opt));
    expect(trapped.hits[2] == 1 && trapped.errorCode == "R501",
           "count failed instruction");
    auto limited = execute(compile("while(true){}", opt), 100000, true);
    expect(limited.steps == 100000 && limited.errorCode == "R502" &&
               limited.trace.size() == 5000,
           "limit diagnostic");
    auto skipped = execute(compile("bool x=false && 1/0>0;", opt));
    expect(skipped.error.empty() && skipped.memory[0] == 0, "short circuit");
  }
  p = compile("if(true){}else{} if(false){} int x=1;", false);
  auto hit = execute(p);
  expect(hit.blockHits == vector<int>{1, 1, 0, 1, 0, 1}, "label-only block");
  p = compile("int i=0,x=0;while(i<3)i=i+1;if(i>1)x=7;else x=7;int y=x+1;");
  expect(tacText(p.optimized.back(), p.names) == "y = 8", "global join");
  expect(!p.eliminated.empty() && p.maxStack == 2, "peephole and verifier");
  auto conflict =
      compile("int i=0,x=0;while(i<3)i=i+1;if(i>1)x=7;else x=5;int y=x+1;");
  expect(tacText(conflict.optimized.back(), conflict.names) != "y = 8" &&
             execute(conflict).memory[2] == 8,
         "disagreeing predecessors");
  for (int mask = 0; mask <= O2; ++mask) {
    auto q = compile("int n=2+3,i=0;while(i<n)i=i+1;if(n>0)i=i*1;else i=0;",
                     true, false, mask);
    expect(q.errors.empty() && q.stages.size() == 7, "pass pipeline");
    std::map<int, string> rows;
    for (auto &i : q.raw)
      rows[i.origin] = tacText(i, q.names);
    for (auto &s : q.stages) {
      expect(s.before == (int)rows.size() && s.enabled == bool(mask & s.pass) &&
                 (s.enabled || s.changes.empty()),
             "stage input");
      for (auto &c : s.changes) {
        expect(rows.at(c.origin) == c.before && !c.reason.empty(),
               "stage delta");
        if (c.after.empty())
          rows.erase(c.origin);
        else
          rows[c.origin] = c.after;
      }
      expect(s.after == (int)rows.size(), "stage output");
    }
    expect(rows.size() == q.optimized.size(), "replay size");
    for (auto &i : q.optimized)
      expect(rows.at(i.origin) == tacText(i, q.names),
             "replay matches optimized TAC");
    expect(q.code.size() + 2 * q.eliminated.size() == q.preCode.size() &&
               ((mask & Peephole) || q.eliminated.empty()),
           "peephole accounting");
  }
  auto invalidCode = [](vector<Instruction> bytes, string code) {
    try {
      verify(bytes, 1);
    } catch (const Error &e) {
      return e.code == code;
    }
    return false;
  };
  expect(invalidCode({{"JMP", 5}, {"HALT"}}, "C405"), "invalid jump");
  expect(invalidCode({{"ADD"}, {"HALT"}}, "C404"), "stack underflow");
  expect(invalidCode({{"PUSH"}, {"HALT"}}, "C407"), "dirty exit");
  expect(invalidCode({{"PUSH"}, {"JZ", 3}, {"PUSH"}, {"HALT"}}, "C406"),
         "join mismatch");
  expect(invalidCode({{"LOAD", 7}, {"HALT"}}, "C403"), "bad slot");
}
int main() try {
  regression();
  stages();
  valid("int a=2+3*4,b=(a-2)/3; bool ok=a==14 && b!=3;",
        {{"a", 14}, {"b", 4}, {"ok", 1}});
  valid("int i=0,s=0;while(i<10){i=i+1;s=s+i;}if(s>50)s=s*2;else s=0;",
        {{"i", 10}, {"s", 110}});
  valid("int x=4,y;{int x=9; y=x+1;}", {{"x", 4}, {"y", 10}});
  valid("int x=0;bool a=x!=0&&1/x>1,b=x==0||1/x>1;",
        {{"x", 0}, {"a", 0}, {"b", 1}});
  valid("int main(){int x=5; if(x==5)return -x; x=9;return 0;}",
        {{"x", 5}, {"$return", -5}});
  valid("int i=0,j,s;while(i<3){i=i+1;j=0;while(j<4){s=s+1;j=j+1;}}",
        {{"i", 3}, {"j", 4}, {"s", 12}});
  valid("/*中文*/ int a=2147483647+1;bool b=!(a>=0)||false;",
        {{"a", INT32_MIN}, {"b", 1}});
  valid("int a=1; if(true) if(false) a=3; else a=2;", {{"a", 2}});
  valid("int i=0;while(i<5 && i>=0){i=i+1;}", {{"i", 5}});
  valid("int i=0;while(false){i=8;}", {{"i", 0}});
  valid("", {});
  invalid("int 45ab;", "lexer");
  invalid("/* abc", "lexer");
  invalid("int x=@;", "lexer");
  invalid("int x=;", "parser");
  invalid("int x=1", "parser");
  invalid("if(true){", "parser");
  invalid("x=1;", "semantic");
  invalid("bool b=2;", "semantic");
  invalid("int a;int a;", "semantic");
  invalid("if(3){}", "semantic");
  invalid("int x=99999999999;", "semantic");
  invalid("int x=1;{int y=1;} x=y;", "semantic");
  for (bool opt : {false, true}) {
    auto trap = execute(compile("{int unused=1/0;}", opt));
    expect(!trap.error.empty(), "division");
    expect(execute(compile("while(true){}", opt), 50).steps == 50, "limit");
  }
  auto p = compile("int x=2+3;int y=x*4;if(y>10){int z=4;y=y+1;}else y=0;");
  expect(p.folded && p.propagated && p.removed &&
             p.before.size() > p.after.size(),
         "optimizer");
  expect(p.before.front().next.size() == 2, "cfg");
  expect(p.raw[0].node >= 0 && p.changes[1].sources == vector<int>{0},
         "source mapping");
  expect(p.changes[0].reasons == vector<string>{"常量折叠", "死代码消除"},
         "reasons");
  auto flow = compile("int x=0;while(x<3){x=x+1;}");
  for (const auto *graph : {&flow.before, &flow.after}) {
    expect((*graph)[2].out.contains(0), "loop-carried liveness");
    for (const auto &block : *graph) {
      std::set<int> in, out;
      for (const auto &d : block.history) {
        expect(d.round < block.rounds, "last round is stable");
        for (int v : d.in)
          expect(in.insert(v).second, "duplicate IN");
        for (int v : d.out)
          expect(out.insert(v).second, "duplicate OUT");
      }
      expect(in == block.in && out == block.out,
             "history reconstructs fixed point");
    }
  }
  auto t = compile("// demo\nint x = true;");
  expect(t.errors.at(0).pos.line == 2 && t.errors[0].pos.col == 9,
         "source range");
  std::cout << "Core checks passed\n";
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
}

#include "rv_alloc.hpp"
#include "validation.hpp"
#include <algorithm>
#include <chrono>
#include <sstream>

namespace minic::rv {
namespace {
using std::to_string;
enum {
  Z = 0,
  RA = 1,
  SP = 2,
  T0 = 5,
  T1 = 6,
  T2 = 7,
  FP = 8,
  A0 = 10,
  A7 = 17,
  Cells = 25,
  Depth = 26,
  Base = 27,
  T3 = 28,
  T4 = 29,
  T5 = 30,
  T6 = 31
};
string reg(int id) { return abi[id]; }
string label(int n) { return ".L" + to_string(n); }
bool small(int v) { return v >= -2048 && v <= 2047; }
Word bits(int n, int shift) { return Word(n) << shift; }
Word imm12(int n) { return (Word(n) & 4095u) << 20; }
struct Fixup {
  int pc;
  string target;
  bool branch;
};
struct Emitter {
  Image &out;
  int row = -1, serial = 0;
  vector<string> labels;
  std::map<string, int> addresses;
  vector<Fixup> fixes;
  string fresh() { return ".Ltmp" + to_string(serial++); }
  void mark(string name) {
    if (!addresses.emplace(name, (int)out.code.size()).second)
      throw std::logic_error("duplicate RV label");
    labels.push_back(name);
  }
  void emit(Word word, string text) {
    out.code.push_back({word, row, std::move(text), std::move(labels)});
    labels.clear();
  }
  void alu(string op, int d, int a, int b, int f3, int f7 = 0) {
    emit(0x33 | bits(d, 7) | bits(f3, 12) | bits(a, 15) | bits(b, 20) |
             bits(f7, 25),
         op + " " + reg(d) + ", " + reg(a) + ", " + reg(b));
  }
  void imm(string op, int d, int a, int v, int f3) {
    if (!small(v))
      throw std::logic_error("bad I immediate");
    emit(0x13 | bits(d, 7) | bits(f3, 12) | bits(a, 15) | imm12(v),
         op + " " + reg(d) + ", " + reg(a) + ", " + to_string(v));
  }
  void li(int d, Int v) {
    if (small(v)) {
      imm("addi", d, Z, v, 0);
      return;
    }
    Word hi = (Word(v) + 0x800u) >> 12;
    emit(0x37 | bits(d, 7) | (hi << 12),
         "lui " + reg(d) + ", " + to_string(hi));
    int lo = Int(Word(v) - (hi << 12));
    if (lo)
      imm("addi", d, d, lo, 0);
  }
  void mv(int d, int a) {
    if (d != a)
      imm("addi", d, a, 0, 0);
  }
  void plus(int d, int a, int v) {
    if (small(v))
      imm("addi", d, a, v, 0);
    else {
      li(T6, v);
      alu("add", d, a, T6, 0);
    }
  }
  void mem(bool write, int r, int base, int offset) {
    if (!small(offset)) {
      plus(T6, base, offset);
      base = T6;
      offset = 0;
    }
    Word w = bits(base, 15) | bits(2, 12);
    if (write)
      w |= 0x23 | bits(r, 20) | bits(offset & 31, 7) |
           bits((Word(offset) >> 5) & 127, 25);
    else
      w |= 0x03 | bits(r, 7) | imm12(offset);
    emit(w, string(write ? "sw " : "lw ") + reg(r) + ", " + to_string(offset) +
                "(" + reg(base) + ")");
  }
  void jump(string target, int d = Z) {
    fixes.push_back({(int)out.code.size(), target, false});
    emit(0x6f | bits(d, 7), "jal " + reg(d) + ", " + target);
  }
  void branch(string op, int a, int b, int f3, string target) {
    fixes.push_back({(int)out.code.size(), target, true});
    emit(0x63 | bits(f3, 12) | bits(a, 15) | bits(b, 20),
         op + " " + reg(a) + ", " + reg(b) + ", " + target);
  }
  void patch() {
    for (auto &f : fixes) {
      int n = 4 * (addresses.at(f.target) - f.pc);
      Word off = Word(n);
      auto &w = out.code.at(f.pc).word;
      if (f.branch) {
        if (n < -4096 || n >= 4096)
          throw std::logic_error("RV branch out of range");
        w |= ((off & 0x1000) << 19) | ((off & 0x7e0) << 20) |
             ((off & 0x1e) << 7) | ((off & 0x800) >> 4);
      } else {
        if (n < -1048576 || n >= 1048576)
          throw std::logic_error("RV jump out of range");
        w |= ((off & 0x100000) << 11) | ((off & 0x7fe) << 20) |
             ((off & 0x800) << 9) | (off & 0xff000);
      }
    }
  }
  void service(int id) {
    li(A7, id);
    emit(0x73, "ecall");
  }
  void guard(string op, int a, int b, int kind, int error) {
    auto ok = fresh();
    branch(op, a, b, kind, ok);
    service(error);
    mark(ok);
  }
};
struct Selector : Emitter {
  const Program &p;
  const Allocation &loc;
  const vector<IR> &ir;
  int arg = 0, ret = -1;
  Selector(const Program &program, Image &image, const Allocation &slots)
      : Emitter{image}, p(program), loc(slots),
        ir(p.optimize ? p.optimized : p.raw) {}
  string function(int fn) { return "mc_" + p.functions.at(fn).name; }
  int read(Operand x, int tmp) {
    if (x.slot < 0) {
      if (x.value == 0)
        return Z;
      li(tmp, x.value);
      return tmp;
    }
    if (loc.reg.at(x.slot) >= 0)
      return loc.reg[x.slot];
    if (loc.stack[x.slot] >= 0)
      mem(false, tmp, SP, loc.stack[x.slot]);
    else if (loc.global[x.slot] >= 0)
      mem(false, tmp, Base, loc.global[x.slot]);
    else
      throw std::logic_error("unallocated RV operand");
    return tmp;
  }
  void write(int slot, int src) {
    if (slot < 0)
      return;
    if (loc.reg.at(slot) >= 0)
      mv(loc.reg[slot], src);
    else if (loc.stack[slot] >= 0)
      mem(true, src, SP, loc.stack[slot]);
    else if (loc.global[slot] < 0)
      throw std::logic_error("unallocated RV definition");
    if (loc.global[slot] >= 0)
      mem(true, src, Base, loc.global[slot]);
  }
  void pointer(int slot) {
    if (loc.length.at(slot) < 0)
      mv(T3, read(ref(slot), T0));
    else if (loc.global[slot] >= 0)
      plus(T3, Base, loc.global[slot]);
    else
      plus(T3, SP, loc.stack.at(slot));
  }
  void initArray(int slot) {
    pointer(slot);
    int len = loc.length.at(slot);
    li(T0, len);
    if (loc.global[slot] < 0) {
      // A declaration inside a loop reuses the same array in this frame.
      auto seen = fresh();
      mem(false, T1, T3, 0);
      branch("bne", T1, Z, 1, seen);
      alu("add", Cells, Cells, T0, 0);
      li(T1, 1048577);
      guard("bltu", Cells, T1, 6, 507);
      mark(seen);
    }
    mem(true, T0, T3, 0);
    auto loop = fresh();
    mark(loop);
    mem(true, Z, T3, 4);
    plus(T3, T3, 4);
    plus(T0, T0, -1);
    branch("bne", T0, Z, 1, loop);
  }
  void access(const IR &x) {
    pointer(x.other);
    int idx = read(x.a, T0);
    mem(false, T4, T3, 0);
    guard("bltu", idx, T4, 6,
          505); // Unsigned comparison rejects negative indices too.
    imm("slli", T5, idx, 2, 1);
    alu("add", T3, T3, T5, 0);
    if (x.op == "Set")
      mem(true, read(x.b, T1), T3, 4);
    else {
      mem(false, T2, T3, 4);
      write(x.dst, T2);
    }
  }
  void prologue(const Layout &f) {
    plus(SP, SP, -f.bytes);
    int cursor = f.bytes;
    for (int r : f.saved)
      mem(true, r, SP, cursor -= 4);
    plus(FP, SP, f.bytes);
    if (f.fn < 0)
      return;
    plus(Depth, Depth, 1);
    for (auto [slot, offset] : f.arrays)
      mem(true, Z, SP, offset);
    const auto &params = p.functions.at(f.fn).params;
    for (int i = 0; i < (int)params.size(); ++i) {
      if (i < 8)
        write(params[i], A0 + i);
      else {
        mem(false, T0, FP, (i - 8) * 4);
        write(params[i], T0);
      }
    }
  }
  void epilogue(const Layout &f) {
    if (f.fn >= 0)
      plus(Depth, Depth, -1);
    int cursor = f.bytes;
    for (int r : f.saved)
      mem(false, r, SP, cursor -= 4);
    plus(SP, SP, f.bytes);
    if (f.fn >= 0)
      emit(0x8067, "jalr zero, 0(ra)");
    else
      service(93);
  }
  void print(const IR &x) {
    int v = read(x.a, T0);
    if (x.op == "Print") {
      mv(A0, v);
      service(1);
    } else {
      string no = fresh(), end = fresh();
      branch("beq", v, Z, 0, no);
      auto chars = [&](string word) {
        for (char c : word) {
          li(A0, c);
          service(11);
        }
      };
      chars("true");
      jump(end);
      mark(no);
      chars("false");
      mark(end);
    }
    li(A0, 10);
    service(11);
  }
  void calc(const IR &x) {
    auto &op = x.op;
    int a = read(x.a, T0), d = loc.reg.at(x.dst);
    if (d < 0)
      d = T2;
    if (op == "=")
      mv(d, a);
    else if (op == "neg")
      alu("sub", d, Z, a, 0, 32);
    else if (op == "!")
      imm("sltiu", d, a, 1, 3);
    else if (op == "<=" && x.b.slot < 0 && x.b.value >= -2049 &&
             x.b.value <= 2046)
      imm("slti", d, a, x.b.value + 1, 2);
    else if (op == "+" && x.b.slot < 0 && small(x.b.value))
      plus(d, a, x.b.value);
    else if (op == "<<" && x.b.slot < 0)
      imm("slli", d, a, x.b.value & 31, 1);
    else {
      int b = read(x.b, T1);
      if (op == "+")
        alu("add", d, a, b, 0);
      else if (op == "-")
        alu("sub", d, a, b, 0, 32);
      else if (op == "*")
        alu("mul", d, a, b, 0, 1);
      else if (op == "<<")
        alu("sll", d, a, b, 1);
      else if (op == "/" || op == "%") {
        guard("bne", b, Z, 1, op == "/" ? 501 : 504);
        alu(op == "/" ? "div" : "rem", d, a, b, op == "/" ? 4 : 6, 1);
      } else if (op == "==" || op == "!=") {
        alu("xor", d, a, b, 4);
        if (op == "==")
          imm("sltiu", d, d, 1, 3);
        else
          alu("sltu", d, Z, d, 3);
      } else if (op == "<" || op == ">" || op == "<=" || op == ">=") {
        bool swap = op == ">" || op == "<=";
        alu("slt", d, swap ? b : a, swap ? a : b, 2);
        if (op.size() == 2)
          imm("xori", d, d, 1, 4);
      } else
        throw std::logic_error("unknown TAC " + op);
    }
    write(x.dst, d);
  }
  void lower(const IR &x, const Layout &f) {
    auto &op = x.op;
    if (op == "Func" || op == "Stop")
      return;
    if (op == "Label")
      mark(label(x.dst));
    else if (op == "Jmp")
      jump(label(x.dst));
    else if (op == "Cjmp") {
      // Only a local B displacement is needed, even for a large if body.
      auto no = fresh();
      branch("beq", read(x.a, T0), Z, 0, no);
      jump(label(x.dst));
      mark(no);
      jump(label(x.other));
    } else if (op == "Print" || op == "PrintBool")
      print(x);
    else if (op == "Array")
      initArray(x.dst);
    else if (op == "Get" || op == "Set")
      access(x);
    else if (op == "Arg" || op == "ArgRef") {
      int v;
      if (op == "ArgRef") {
        pointer(x.a.slot);
        v = T3;
      } else
        v = read(x.a, T0);
      if (arg < 8)
        mv(A0 + arg, v);
      else
        mem(true, v, SP, (arg - 8) * 4);
      arg++;
    } else if (op == "Call") {
      if (arg != x.b.value)
        throw std::logic_error("RV argument count");
      // a7 may already contain the eighth argument. Only the failing path
      // writes the environment-call number.
      li(T0, MaxDepth);
      guard("bltu", Depth, T0, 6, 506);
      jump(function(x.other), RA);
      arg = 0;
      write(x.dst, A0);
    } else if (op == "Ret" || op == "RetVoid") {
      if (op == "Ret")
        mv(A0, read(x.a, T0));
      epilogue(f);
    } else
      calc(x);
  }
  void run() {
    mark("_start");
    li(SP, Stack);
    li(Base, Data);
    li(Depth, 0);
    li(Cells, 0);
    for (auto &g : out.globals) {
      if (p.names[g.slot] == "$return")
        ret = g.offset;
      if (g.length) {
        li(T0, g.length);
        mem(true, T0, Base, g.offset);
      }
    }
    for (auto &f : out.layouts) {
      row = f.fn < 0 ? -1 : f.begin;
      if (f.fn >= 0)
        mark(function(f.fn));
      prologue(f);
      for (row = f.begin; row < f.end; ++row)
        lower(ir[row], f);
      if (f.fn < 0) {
        row = f.end && ir[f.end - 1].op == "Stop" ? f.end - 1 : -1;
        if (ret >= 0)
          mem(false, A0, Base, ret);
        else
          li(A0, 0);
        epilogue(f);
      }
    }
    for (int pc = 0; pc < (int)out.code.size(); pc++)
      out.code[pc].origin = pc;
    for (auto &fx : fixes)
      out.code[fx.pc].target = fx.target;
    if (out.options.mask) {
      optimizeMachine(out, p, ir);
      validateLayout(p, ir, out);
      // Rebuild *both* relocation tables after deletions and scheduling.
      addresses.clear();
      fixes.clear();
      for (int pc = 0; pc < (int)out.code.size(); pc++) {
        auto &i = out.code[pc];
        for (auto &l : i.labels)
          if (!addresses.emplace(l, pc).second)
            throw std::logic_error("duplicate label after optimization");
        if (!i.target.empty())
          fixes.push_back({pc, i.target, (i.word & 127) == 0x63});
      }
    }
    patch();
  }
};
} // namespace
Image generate(const Program &p, int budget) {
  return generateWith(p, budget, p.backend);
}
Image generateWith(const Program &p, int budget, Options options) {
  if (options.mask < 0 || options.mask > AllMachine)
    throw std::invalid_argument("机器优化掩码须在 0 到 511 之间");
  if (!p.errors.empty())
    throw std::invalid_argument("请先解决编译错误");
  Image out;
  out.budget = budget;
  out.options = options;
  using Clock = std::chrono::steady_clock;
  auto start = options.lab ? Clock::now() : Clock::time_point{};
  Allocation loc(p, out);
  if (options.lab) {
    auto elapsed = [&] {
      return std::chrono::duration<double, std::micro>(Clock::now() - start)
          .count();
    };
    while (out.samples < 128 && elapsed() < 1500) {
      Image sample;
      sample.budget = budget;
      sample.options = options;
      Allocation repeat(p, sample);
      ++out.samples;
    }
    out.allocationUs = elapsed() / out.samples;
  }
  Selector(p, out, loc).run();
  return out;
}
string Image::assembly() const {
  std::ostringstream s;
  s << "# MiniC RV32IM | .text 0x00400000 | .data 0x10010000\n"
       ".option norvc\n.option norelax\n.text\n.globl _start\n";
  int prev = -2;
  for (auto &i : code) {
    for (auto &name : i.labels)
      s << name << ":\n";
    if (prev != i.ir && i.ir >= 0)
      s << "    # TAC " << i.ir << "\n";
    prev = i.ir;
    s << "    " << i.text << "\n";
  }
  if (dataBytes)
    s << ".data\n.balign 16\n__minic_globals:\n    .zero " << dataBytes << "\n";
  return s.str();
}
string Image::binary() const {
  string bytes;
  bytes.reserve(4 * code.size());
  for (auto &ins : code)
    for (int i = 0; i < 4; i++)
      bytes += char((ins.word >> (8 * i)) & 255);
  return bytes;
}
} // namespace minic::rv

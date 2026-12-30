#include "riscv.hpp"
#include <algorithm>
#include <sstream>
namespace minic::rv {
namespace {
Word extend(Word x, int width) {
  Word sign = Word(1) << (width - 1);
  return ((x & ((sign << 1) - 1)) ^ sign) - sign;
}
Int high(int64_t product) { return Int(uint64_t(product) >> 32); }
Word muldiv(unsigned op, Word a, Word b) {
  switch (op) {
  case 0:
    return a * b;
  case 1:
    return high(int64_t(Int(a)) * Int(b));
  case 2:
    return high(int64_t(Int(a)) * int64_t(b));
  case 3:
    return Word((uint64_t(a) * b) >> 32);
  case 4:
    return b ? Word(int64_t(Int(a)) / Int(b)) : ~Word(0);
  case 5:
    return b ? a / b : ~Word(0);
  case 6:
    return b ? Word(int64_t(Int(a)) % Int(b)) : a;
  default:
    return b ? a % b : a;
  }
}
} // namespace
// Decode the actual instruction words. No dependence on TAC, a source-level
// variable table, the VM instruction stream or pre-decoded operand metadata.
Run simulate(const Image &image, bool record, int limit) {
  Run r;
  r.hits.resize(image.code.size());
  auto &x = r.regs;
  string pending;
  bool stopped = false;
  int depth = 0;
  auto fault = [&](string code, string msg) {
    r.errorCode = code;
    r.error = msg;
    stopped = true;
  };
  auto illegal = [&] { fault("RV01", "未知或非法指令"); };
  auto ecall = [&] {
    switch (x[17]) {
    case 1:
      pending += std::to_string(Int(x[10]));
      break;
    case 11:
      if (x[10] == 10) {
        r.output.push_back(pending);
        pending.clear();
      } else
        pending += char(x[10] & 255);
      break;
    case 93:
      r.exitCode = Int(x[10]);
      stopped = true;
      break;
    case 501:
      fault("R501", "除数不能为 0");
      break;
    case 504:
      fault("R504", "取余的除数不能为 0");
      break;
    case 505:
      fault("R505", "数组下标越界");
      break;
    case 506:
      fault("R506", "调用深度超过 128 层");
      break;
    case 507:
      fault("R507", "活动栈帧的局部数组总长度超过 1048576");
      break;
    default:
      fault("RV02", "不支持的环境调用");
    }
  };
  while (!stopped && r.steps < limit) {
    Word pc = r.pc, idx = (pc - Text) / 4;
    if (pc < Text || pc % 4 || idx >= image.code.size()) {
      fault("RV03", "指令地址越界或未对齐");
      break;
    }
    Delta step{int(idx)};
    ++r.steps;
    ++r.hits[idx];
    Word w = image.code[idx].word, d = (w >> 7) & 31, op = w & 127,
         f = (w >> 12) & 7, s = (w >> 15) & 31, t = (w >> 20) & 31, g = w >> 25,
         a = x[s], b = x[t], i = extend(w >> 20, 12), next = pc + 4;
    auto put = [&](Word val) {
      if (d) {
        x[d] = val;
        step.rd = d;
        step.value = Int(val);
      }
    };
    switch (op) {
    case 0x37:
      put(w & 0xfffff000u);
      break;
    case 0x17:
      put(pc + (w & 0xfffff000u));
      break;
    case 0x6f: {
      Word j = extend(((w >> 31) << 20) | (w & 0xff000) | ((w >> 9) & 0x800) |
                          ((w >> 20) & 0x7fe),
                      21);
      put(pc + 4);
      next = pc + j;
      if (d == 1) {
        ++r.calls;
        if (++depth > r.depth)
          r.depth = depth;
      }
      break;
    }
    case 0x67:
      if (f) {
        illegal();
        break;
      }
      put(pc + 4);
      next = (a + i) & ~1u;
      if (s == 1 && !d && !i && depth > 0)
        --depth;
      if (d == 1) {
        ++r.calls;
        if (++depth > r.depth)
          r.depth = depth;
      }
      break;
    case 0x63: {
      bool jump = false;
      switch (f) {
      case 0:
        jump = a == b;
        break;
      case 1:
        jump = a != b;
        break;
      case 4:
        jump = Int(a) < Int(b);
        break;
      case 5:
        jump = Int(a) >= Int(b);
        break;
      case 6:
        jump = a < b;
        break;
      case 7:
        jump = a >= b;
        break;
      default:
        illegal();
      }
      if (jump)
        next = pc + extend(((w >> 31) << 12) | ((w << 4) & 0x800) |
                               ((w >> 20) & 0x7e0) | ((w >> 7) & 30),
                           13);
      break;
    }
    case 0x03:
    case 0x23: {
      bool store = op == 0x23;
      if ((store && f > 2) || f == 3 || f > 5) {
        illegal();
        break;
      }
      Word addr =
          a + (store ? extend(((w >> 7) & 31) | ((w >> 25) << 5), 12) : i);
      Word bytes = 1u << (f & 3), base = addr & ~3u, shift = 8 * (addr & 3);
      if (addr % bytes ||
          !((addr >= Data && addr - Data < Word(image.dataBytes)) ||
            (addr >= Stack - 0x10000000u && addr < Stack))) {
        fault("RV04", "访存地址越界或未对齐");
        break;
      }
      Word mask = bytes == 4 ? ~0u : (1u << (8 * bytes)) - 1;
      Word prev = r.peek(base);
      step.address = addr;
      if (store) {
        ++r.stores;
        step.access = 2;
        r.memory[base] = (prev & ~(mask << shift)) | ((b & mask) << shift);
        step.data = Int(r.memory[base]);
      } else {
        ++r.loads;
        step.access = 1;
        Word val = (prev >> shift) & mask;
        if (f < 2)
          val = extend(val, 8 * bytes);
        put(val);
        step.data = Int(val);
      }
      break;
    }
    case 0x13:
    case 0x33: {
      bool immediate = op == 0x13;
      if (!immediate && g == 1) {
        put(muldiv(f, a, b));
        break;
      }
      if (immediate)
        b = i;
      if (!immediate || f == 1 || f == 5) {
        if (g && !(g == 32 && (f == 5 || (!immediate && f == 0)))) {
          illegal();
          break;
        }
      }
      switch (f) {
      case 0:
        put(!immediate && g == 32 ? a - b : a + b);
        break;
      case 1:
        put(a << (b & 31));
        break;
      case 2:
        put(Int(a) < Int(b));
        break;
      case 3:
        put(a < b);
        break;
      case 4:
        put(a ^ b);
        break;
      case 5:
        put(g == 32 ? Word(Int(a) >> (b & 31)) : a >> (b & 31));
        break;
      case 6:
        put(a | b);
        break;
      case 7:
        put(a & b);
        break;
      }
      break;
    }
    case 0x0f:
      if (f)
        illegal();
      break; // FENCE on this single-hart machine
    case 0x73:
      if (w == 0x73)
        ecall();
      else if (w == 0x100073)
        fault("RV05", "EBREAK");
      else
        illegal();
      break;
    default:
      illegal();
    }
    if (record && r.trace.size() < TraceLimit)
      r.trace.push_back(step);
    if (!stopped)
      r.pc = next;
  }
  if (!stopped)
    fault("RV06", "RISC-V 执行达到指令上限");
  if (!pending.empty())
    r.output.push_back(pending);
  return r;
}
Verdict compare(const Program &p, const Execution &vm, const Image &im,
                const Run &r) {
  if (vm.errorCode == "R502" || r.errorCode == "RV06")
    return {"limit", "达到执行上限，无法判定"};
  if (vm.output != r.output)
    return {"different", "程序输出不同"};
  if (vm.errorCode != r.errorCode)
    return {"different", "运行错误类型不同"};
  if (!vm.errorCode.empty()) {
    auto pc = (r.pc - Text) / 4;
    auto &ir = p.optimize ? p.optimized : p.raw;
    int row = pc < im.code.size() ? im.code[pc].ir : -1;
    if (row < 0 || row >= (int)ir.size() || ir[row].pos.line != vm.pos.line ||
        ir[row].pos.col != vm.pos.col)
      return {"different", "运行错误位置不同"};
    return {"trap", vm.errorCode + " 的位置及此前的输出一致"};
  }
  Int expected = 0;
  int checked = 0;
  for (auto &s : p.symbols)
    if (!s.scope) {
      auto g = std::find_if(im.globals.begin(), im.globals.end(),
                            [&](auto &x) { return x.slot == s.slot; });
      if (g == im.globals.end())
        return {"different", "缺少 " + s.name};
      Word addr = Data + g->offset;
      if (s.length) {
        for (int i = 0; i < s.length; ++i) {
          if (r.peek(addr + 4 * (i + 1)) != vm.arrays.at(s.slot).at(i))
            return {"different", s.name + "[" + std::to_string(i) + "] 不同"};
          checked++;
        }
      } else {
        if (r.peek(addr) != vm.memory.at(s.slot))
          return {"different", p.names[s.slot] + " 的值不同"};
        if (s.name == "$return")
          expected = vm.memory[s.slot];
        checked++;
      }
    }
  if (expected != r.exitCode)
    return {"different", "返回值不同"};
  return {"equal", "输出、返回值和顶层内存一致", checked};
}
Result evaluate(const Program &p, const Execution *vm, int budget,
                bool record) {
  Result out{generate(p, budget)};
  if (vm) {
    out.run = simulate(out.image, record);
    out.verdict = compare(p, *vm, out.image, *out.run);
  } else
    out.verdict = {"idle", "运行后进行双后端对照"};
  if (p.backend.lab) {
    auto options = p.backend;
    options.graph = !options.graph;
    Image alternative = generateWith(p, budget, options);
    options.graph = p.backend.graph;
    options.mask = 0;
    options.lab = false;
    auto &lab = out.lab.emplace();
    lab.before = generateWith(p, budget, options);
    auto metrics = [&](const Image &im, const Run *run, const Verdict &v) {
      Metrics m{im.allocationUs, im.options.lab ? im.samples : 0,
                (int)im.code.size()};
      for (auto &f : im.layouts) {
        m.maxFrame = std::max(m.maxFrame, f.bytes);
        m.spills += f.spillCount;
      }
      m.verdict = v;
      if (run) {
        m.loads = run->loads;
        m.stores = run->stores;
        m.steps = run->steps;
      }
      return m;
    };
    auto inspect = [&](const Image &im, bool baseline) {
      if (!vm)
        return metrics(im, nullptr, out.verdict);
      auto r = simulate(im);
      auto v = compare(p, *vm, im, r);
      if (baseline)
        lab.hits = std::move(r.hits);
      return metrics(im, &r, v);
    };
    auto selected =
        metrics(out.image, out.run ? &*out.run : nullptr, out.verdict);
    auto other = inspect(alternative, false);
    lab.graph = p.backend.graph ? selected : other;
    lab.linear = p.backend.graph ? other : selected;
    lab.baseline = inspect(lab.before, true);
    lab.alternative = std::move(alternative.layouts);
  }
  return out;
}
string report(const Result &x) {
  std::ostringstream s;
  s << "RV32IM · " << x.image.code.size() << " 条指令\n";
  if (x.image.options.lab || x.image.options.graph || x.image.options.mask)
    s << (x.image.options.graph ? "图着色" : "线性扫描") << " · 机器优化掩码 "
      << x.image.options.mask << "\n";
  for (auto &f : x.image.layouts) {
    s << (f.fn < 0 ? "入口" : "函数 #" + std::to_string(f.fn)) << " · 栈帧 "
      << f.bytes << " B · 溢出 " << f.spillCount << "\n";
    for (auto &v : f.intervals)
      s << "  v" << v.slot << " [" << v.begin << ", " << v.end << "] -> "
        << (v.reg < 0 ? std::to_string(v.offset) + "(sp)" : abi[v.reg]) << "\n";
  }
  if (x.lab) {
    auto summary = [&](string title, const Metrics &m) {
      s << title << " · 最大帧 " << m.maxFrame << " B · 溢出 " << m.spills
        << " · 访存 " << m.loads + m.stores << " · 执行 " << m.steps
        << " 步 · 分配 " << m.allocUs << " μs · " << m.verdict.status << "\n";
    };
    summary("线性扫描", x.lab->linear);
    summary("图着色", x.lab->graph);
    s << "机器优化前 " << x.lab->baseline.steps << " 步 · "
      << x.lab->baseline.verdict.status << " · 改写记录 "
      << x.image.edits.size() << " 条\n";
  }
  if (x.run) {
    auto &r = *x.run;
    for (auto &line : r.output)
      s << line << "\n";
    s << "RISC-V steps = " << r.steps << ", calls = " << r.calls
      << ", depth = " << r.depth << "\n";
    if (!r.errorCode.empty())
      s << r.errorCode << " " << r.error << "\n";
    else
      s << "exit = " << r.exitCode << "\n";
  }
  s << "双后端对照 [" << x.verdict.status << "] " << x.verdict.detail << "\n";
  return s.str();
}
} // namespace minic::rv

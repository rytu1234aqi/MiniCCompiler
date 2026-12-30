#include "comparison.hpp"
#include <sstream>
namespace minic {
namespace {
string observed(const Program &p, const Execution &v) {
  string s;
  for (auto &line : v.output) {
    if (s.size() > 120) {
      s += " …";
      break;
    }
    if (!s.empty())
      s += " ";
    s += line;
  }
  if (!v.errorCode.empty())
    s += (s.empty() ? "" : " → ") + v.errorCode + " @ " +
         std::to_string(v.pos.line) + ":" + std::to_string(v.pos.col);
  if (s.empty())
    for (auto &sym : p.symbols) {
      if (sym.scope || sym.length)
        continue;
      if (s.size() > 90) {
        s += " …";
        break;
      }
      if (!s.empty())
        s += " · ";
      s += sym.name + " = " + std::to_string(v.memory.at(sym.slot));
    }
  return s.empty() ? "正常结束，无输出" : s;
}
string diff(Int a, Int b) {
  return " · " + std::to_string(a) + " → " + std::to_string(b);
}
} // namespace
rv::Verdict compareVM(const Program &p, const Execution &a,
                      const Execution &b) {
  if (a.errorCode == "R502" || b.errorCode == "R502")
    return {"limit", "达到执行上限，无法判定"};
  if (a.output != b.output)
    return {"different", "程序输出不同"};
  if (a.errorCode != b.errorCode)
    return {"different", "运行错误类型不同"};
  if (!a.errorCode.empty()) {
    if (a.pos.line != b.pos.line || a.pos.col != b.pos.col)
      return {"different", "运行错误位置不同"};
    return {"trap", a.errorCode + " 的位置及此前的输出一致"};
  }
  int checked = 0;
  for (const auto &s : p.symbols)
    if (!s.scope) {
      int k = s.slot;
      if (s.length) {
        auto &x = a.arrays.at(k), &y = b.arrays.at(k);
        if (x.size() != y.size())
          return {"different", s.name + " 长度不同"};
        for (size_t i = 0; i < x.size(); i++, checked++)
          if (x[i] != y[i])
            return {"different",
                    s.name + "[" + std::to_string(i) + "]" + diff(x[i], y[i])};
      } else {
        auto x = a.memory.at(k), y = b.memory.at(k);
        if (x != y)
          return {"different", s.name + diff(x, y)};
        checked++;
      }
    }
  return {"equal", "输出、返回值和顶层内存一致", checked};
}
Comparison
compareVariants(const Program &source, const Execution &raw,
                const Execution &optimized, int budget, bool inspect,
                const std::function<Execution(const Program &, int)> &runner) {
  Comparison result{raw.steps, optimized.steps,
                    compareVM(source, raw, optimized)};
  if (!inspect && result.verdict.status != "different")
    return result;
  // Replay the actual pass sequence. Compiling cumulative masks would silently
  // change the optimizer pipeline when the first high bit becomes enabled.
  Program p = source;
  p.profile = {};
  p.backend.lab = false;
  p.teaching = false;
  p.names.resize(p.rawSlots);
  p.owners.resize(p.rawSlots);
  bool stop = false;
  auto step = [&](int bit, string title) {
    StageCheck row{bit, title, "skipped", "", ""};
    if (!stop) {
      int mask = p.passes;
      if (bit != Peephole)
        p.passes &= ~Peephole;
      lower(p);
      p.passes = mask;
      Execution current;
      if (bit)
        current = runner ? runner(p, bit) : execute(p);
      const auto &v = bit ? current : raw;
      auto verdict = compareVM(p, raw, v);
      auto machine = rv::evaluate(p, &v, budget, false);
      row.steps = v.steps;
      row.rvSteps = machine.run->steps;
      row.observed = observed(p, v);
      if (verdict.status != "different" &&
          (machine.verdict.status == "different" ||
           machine.verdict.status == "limit")) {
        verdict = machine.verdict;
        verdict.detail = "RV32 · " + verdict.detail;
        if (verdict.status == "different") {
          const auto &r = *machine.run;
          row.observed +=
              " / RV32 " +
              (r.errorCode.empty()
                   ? (r.output.empty() ? "无输出" : r.output.front())
                   : r.errorCode);
        }
      }
      row.status = verdict.status;
      row.detail = verdict.detail;
      stop = row.status == "different" || row.status == "limit";
      if (row.status == "different")
        result.first = row.title;
    }
    result.stages.push_back(std::move(row));
  };
  p.optimize = false;
  step(0, "原始程序");
  p.optimize = true;
  optimize(p, [&](Program &, const Stage &s) { step(s.pass, s.title); });
  if (p.passes & Peephole)
    step(Peephole, "窥孔优化");
  return result;
}
string comparisonReport(const Comparison &result) {
  std::ostringstream os;
  os << "O0 / optimized [" << result.verdict.status << "] "
     << result.verdict.detail << "\n";
  for (auto &row : result.stages) {
    os << row.title << " [" << row.status << "] " << row.observed << " "
       << row.detail << "\n";
  }
  if (!result.first.empty())
    os << "首次异常阶段 · " << result.first << "\n";
  return os.str();
}
} // namespace minic

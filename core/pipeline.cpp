#include "minic.hpp"
#include "timing.hpp"
#include "validation.hpp"
namespace minic {
// 每次编译独占一个 Program。前端出错时保留已完成阶段，不生成可执行代码。
Program compile(std::string_view source, bool opt, bool analysisOnly,
                int passes, bool teaching, bool measure) {
  Program p;
  p.profile.enabled = measure;
  auto &t = p.profile;
  p.teaching = teaching;
  p.optimize = opt;
  p.passes = passes & O3;
  try {
    {
      Timer timer(measure, t.lex);
      lex(source, p);
    }
    if (p.errors.empty()) {
      Timer timer(measure, t.parse);
      parse(p);
    }
    if (p.errors.empty()) {
      Timer timer(measure, t.semantic);
      check(p);
    }
    if (p.errors.empty()) {
      const auto slots = p.names.size(), symbols = p.symbols.size();
      {
        Timer timer(measure, t.ir);
        generate(p);
      }
      {
        Timer timer(measure, t.analysis);
        validateTAC(p, p.raw);
        p.before = analyze(p.raw, p.symbols);
        summarize(p);
        p.ssa = buildSSA(p, p.raw, p.before);
        solveSparse(p.ssa, p.before);
        diagnose(p);
      }
      // 诊断也依赖控制流分析。仅分析时去掉临时槽和中间产物，保留诊断。
      if (analysisOnly || !p.errors.empty()) {
        p.raw.clear();
        p.before.clear();
        p.ssa = {};
        p.names.resize(slots);
        p.owners.resize(slots);
        p.symbols.resize(symbols);
        return p;
      }
      {
        Timer timer(measure, t.optimize);
        optimize(p);
      }
      lower(p);
    }
  } catch (const Error &e) {
    p.errors.push_back(e);
  }
  return p;
}
} // namespace minic

#pragma once
#include "riscv.hpp"
namespace minic {
struct StageCheck {
  int pass;
  string title, status, detail, observed;
  int steps = 0, rvSteps = 0;
};
struct Comparison {
  int raw = 0, optimized = 0;
  rv::Verdict verdict;
  string first;
  vector<StageCheck> stages;
};
rv::Verdict compareVM(const Program &, const Execution &, const Execution &);
Comparison compareVariants(
    const Program &, const Execution &raw, const Execution &optimized,
    int budget, bool inspect = false,
    const std::function<Execution(const Program &, int)> &runner = {});
string comparisonReport(const Comparison &);
} // namespace minic

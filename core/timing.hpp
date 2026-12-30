#pragma once
#include <chrono>
namespace minic {
// Never include AST serialization or browser rendering in compiler timings.
class Timer {
  using Clock = std::chrono::steady_clock;
  double *out;
  Clock::time_point start;

public:
  Timer(bool enabled, double &result) : out(enabled ? &result : nullptr) {
    if (out)
      start = Clock::now();
  }
  Timer(const Timer &) = delete;
  ~Timer() {
    if (out)
      *out = std::chrono::duration<double, std::micro>(Clock::now() - start)
                 .count();
  }
};
} // namespace minic

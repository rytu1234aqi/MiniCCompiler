#pragma once
#include "riscv.hpp"
namespace minic::rv {
void color(Layout &, const Program &, const vector<IR> &, const vector<Block> &,
           int budget);
struct Allocation {
  vector<int> reg, stack, global, length;
  Allocation(const Program &, Image &);
  Allocation(const Program &, Image &, const vector<IR> &,
             const vector<Block> &);
};
} // namespace minic::rv

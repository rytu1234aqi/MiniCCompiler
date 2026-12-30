#pragma once
#include "riscv.hpp"
namespace minic {
void validateTAC(const Program &, const vector<IR> &);
void validateGraph(const Program &, const vector<IR> &, const vector<Block> &,
                   const SSA &);
namespace rv {
void validateLayout(const Program &, const vector<IR> &, const Image &);
}
} // namespace minic

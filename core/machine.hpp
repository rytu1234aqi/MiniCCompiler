#pragma once
#include "minic.hpp"
#include <span>
namespace minic {
// A suspended machine owns all mutable state. The bytecode remains immutable.
struct Frame {
  int id, resume;
  vector<Int> locals, saved;
  std::map<int, vector<Int>> arrays;
  std::set<int> initialized;
};
struct Machine {
  // A host can bind selected scalar CALLs for this machine only. The ordinary
  // CLI, debugger and Wasm runtimes leave the table empty.
  using NativeCall = std::function<Int(std::span<const Int>)>;
  void bind(int fn, NativeCall call);
  const Program *program;
  bool record, fullCalls, done = false;
  Execution r;
  vector<Frame> frames{{0, -1}};
  vector<Int> stack;
  int pc = 0, localCells = 0, globalCells = 0, savedCells = 0;
  Step last{};
  Machine(const Program &, bool trace, bool allCalls, int limit = 100000);
  void enter(int k);
  void tick();
  void advance(int limit);

private:
  std::map<int, NativeCall> imports;
};
} // namespace minic

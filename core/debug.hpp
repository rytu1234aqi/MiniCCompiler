#pragma once
#include "machine.hpp"
namespace minic {
struct DebugRequest {
  string action;
  int target = 0;
  std::map<int, string> lines;
  std::set<int> writes;
  vector<string> watches;
};
struct Observed {
  Int value;
  bool boolean;
};
struct DebugSession {
  const Program &p;
  Machine vm;
  std::map<int, Machine> checkpoints;
  int high = 0;
  string reason = "就绪";
  vector<Range> bounds;
  vector<bool> globals;
  explicit DebugSession(const Program &);
  DebugSession(const DebugSession &) = delete;
  int current() const;
  bool visible(int slot, int depth) const;
  Int read(int slot, int depth) const;
  const vector<Int> &elements(int slot, int depth) const;
  Observed evaluate(const string &);
  void move(const DebugRequest &, int budget = 100000);

private:
  std::map<string, Node> expressions;
  int stopped = -1, startLine = 0, startDepth = 0;
  string pending;
};
string debugJson(DebugSession &, const string &);
} // namespace minic

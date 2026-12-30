#pragma once
#include "minic.hpp"
#include <array>
#include <optional>

namespace minic::rv {
using Word = uint32_t;
constexpr Word Text = 0x00400000, Data = 0x10010000, Stack = 0x7ff00000;
constexpr int TraceLimit = 10000;
inline constexpr const char *abi[] = {
    "zero", "ra", "sp", "gp", "tp",  "t0",  "t1", "t2", "s0", "s1", "a0",
    "a1",   "a2", "a3", "a4", "a5",  "a6",  "a7", "s2", "s3", "s4", "s5",
    "s6",   "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"};
enum MachinePass {
  Immediate = 1,
  Coalesce = 2,
  Fusion = 4,
  Thread = 8,
  Fallthrough = 16,
  Reload = 32,
  Store = 64,
  Hoist = 128,
  Leaf = 256,
  AllMachine = 511
};
inline constexpr const char *passNames[] = {
    "立即数折叠",   "复制合并",     "比较与分支融合", "跳转穿透",  "顺序落入",
    "冗余加载消除", "无效存储消除", "机器级循环外提", "叶函数简化"};
struct Edit {
  int pass, source, into;
  string kind;
};
struct Interval {
  int slot, begin, end, reg = -1, offset = -1;
};
struct Layout {
  int fn, begin, end, bytes = 0, outgoing = 0, spillCount = 0;
  vector<Interval> intervals;
  std::map<int, int> arrays;
  std::set<int> saved;
  bool slim = false;
  vector<std::pair<int, int>> edges;
  vector<int> removal, candidates;
};
struct Global {
  int slot, offset, length;
};
struct Line {
  Word word;
  int ir;
  string text;
  vector<string> labels;
  string target;
  int origin = -1;
};
struct Image {
  int budget = 8, dataBytes = 0;
  vector<Global> globals;
  vector<Layout> layouts;
  vector<Line> code;
  Options options;
  double allocationUs = 0;
  int samples = 1;
  vector<Edit> edits;
  string assembly() const;
  string binary() const;
};
struct Delta {
  int pc, rd = -1;
  Int value = 0;
  Word address = 0;
  Int data = 0;
  int access = 0; // 1 load, 2 store
};
struct Run {
  std::array<Word, 32> regs{};
  std::map<Word, Word> memory;
  vector<string> output;
  vector<Delta> trace;
  vector<int> hits;
  Word pc = Text;
  int steps = 0, loads = 0, stores = 0, calls = 0, depth = 0;
  Int exitCode = 0;
  string errorCode, error;
  Int peek(Word addr) const {
    auto it = memory.find(addr);
    return it == memory.end() ? 0 : Int(it->second);
  }
};
struct Verdict {
  string status, detail;
  int checked = 0;
};
struct Metrics {
  double allocUs;
  int samples, instructions, maxFrame = 0, spills = 0, loads = 0, stores = 0,
                             steps = 0;
  Verdict verdict;
};
struct Laboratory {
  Metrics linear, graph, baseline;
  Image before;
  vector<int> hits;
  vector<Layout> alternative;
};
struct Result {
  Image image;
  std::optional<Run> run;
  Verdict verdict;
  std::optional<Laboratory> lab;
};
void optimizeMachine(Image &, const Program &, const vector<IR> &);
Image generateWith(const Program &, int, Options);
Image generate(const Program &, int budget = 8);
Run simulate(const Image &, bool record = false, int limit = 2000000);
Verdict compare(const Program &, const Execution &, const Image &, const Run &);
Result evaluate(const Program &, const Execution *, int budget = 8,
                bool record = true);
string report(const Result &);
string json(const Result &);
} // namespace minic::rv

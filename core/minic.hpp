#pragma once
#include <cstdint>
#include <functional>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
namespace minic {
using std::string;
using std::vector;
using Int = int32_t;
inline constexpr int MaxDepth = 128;
struct Range {
  int line = 1, col = 1, endLine = 1, endCol = 1;
};
struct Error {
  string stage, message;
  Range pos;
  string code, fix;
  Range related;
  bool hasRelated = false;
  Error(string stage, string message, Range pos, string code = "",
        string fix = "")
      : stage(stage), message(message), pos(pos), code(code), fix(fix) {
    if (this->code.empty())
      this->code = stage == "lexer"      ? "L100"
                   : stage == "parser"   ? "P200"
                   : stage == "semantic" ? "S300"
                                         : "C400";
  }
};
struct Token {
  string kind, text;
  Range pos;
};
struct Node {
  string kind, text;
  Range pos;
  vector<Node> children;
  string type;
  int slot = -1;
  int id = -1; // Preorder index, also used by the flat AST export.
  Range namePos;
  int length = 0, fn = -1; // length -1 denotes an array parameter.
  int built = -1;
};
struct Symbol {
  string name, type;
  int scope, slot;
  Range pos;
  int length = 0, fn = -1;
};
struct Function {
  string name, type;
  Range pos;
  vector<string> types;
  vector<int> params;
  int entry = -1;
};
struct Operand {
  int slot = -1;
  Int value = 0;
};
inline Operand literal(Int x) { return {-1, x}; }
inline Operand ref(int i) { return {i, 0}; }
// For branches dst and other are label IDs. For expressions dst is a storage
// slot.
struct IR {
  string op;
  Range pos;
  int dst = -1;
  Operand a, b;
  int other = -1, origin = -1;
  int node = -1;
  string callee;
  bool implicit = false;
};
struct Rewrite {
  vector<int> sources; // Raw TAC definitions used for constant propagation.
  vector<string> reasons;
};
struct Delta {
  int round;
  vector<int> in, out;
};
struct Block {
  int begin, end; // half open
  vector<int> next;
  std::set<int> use, def, in, out;
  vector<Delta> history;
  int rounds = 0;
};
struct Instruction {
  string op;
  int arg, ir;
  Range pos;
  int originalPc = -1, block = -1;
  string callee;
};
enum Pass {
  Fold = 1,
  Local = 2,
  Algebra = 4,
  Global = 8,
  Branch = 16,
  Unreachable = 32,
  Dead = 64,
  Peephole = 128,
  O1 = Fold | Local | Branch | Unreachable | Dead,
  O2 = 255,
  CSE = 256,
  Copy = 512,
  Strength = 1024,
  LICM = 2048,
  GVN = 4096,
  SCCP = 8192,
  Inline = 16384,
  Effects = 32768,
  O3 = 65535
};
struct Summary {
  std::set<int> reads, writes, readsArgs, writesArgs, calls;
  bool io = false, trap = false, recursive = false;
};
// The first names.size() IDs reserve physical storage (including arrays).
// Fresh scalar versions above that range belong to exactly one definition.
struct Version {
  int slot, serial, block, row;
};
struct Phi {
  int dst;
  std::map<int, int> incoming;
};
struct DomBlock {
  int fn = -1, idom = -1;
  bool reachable = false, executable = false;
  std::set<int> pred, dom, frontier, children, edges;
  std::map<int, Phi> phis;
};
struct SSA {
  int base = 0;
  vector<DomBlock> blocks;
  vector<int> owner;
  vector<Version> values;
  vector<IR> rows;
  vector<vector<int>> kills;
  std::map<int, Int> constants;
  int slot(int id) const { return id < base ? id : values.at(id).slot; }
};
struct Change {
  int origin;
  string before, after, reason;
};
struct Stage {
  int pass;
  string title;
  bool enabled;
  int before, after;
  vector<Change> changes;
  vector<int> order;
};
struct LessonEvent {
  string kind;
  Range pos;
  string text;
  int arg;
};
struct Profile {
  bool enabled = false;
  int scopes = 1;
  int exitStatus = 0;
  double lex = 0, parse = 0, semantic = 0, ir = 0, analysis = 0, optimize = 0,
         code = 0, peephole = 0;
  std::map<int, double> passes;
};
namespace rv {
struct Options {
  int mask = 0;
  bool graph = false, lab = false;
};
} // namespace rv
struct Program {
  rv::Options backend;
  Profile profile;
  bool teaching = false;
  vector<LessonEvent> events;
  void note(const char *kind, Range pos, const string &text = "",
            int arg = -1) {
    if (teaching)
      events.push_back({kind, pos, text, arg});
  }
  vector<Token> tokens;
  Node ast;
  vector<Symbol> symbols;
  vector<Function> functions;
  vector<Summary> summaries;
  SSA ssa;
  vector<Error> warnings;
  vector<int> owners;
  vector<string> names;
  vector<IR> raw, optimized;
  vector<Rewrite> changes;
  vector<Block> before, after;
  vector<Instruction> code;
  vector<Instruction> preCode;
  vector<int> eliminated;
  vector<Stage> stages;
  int passes = O2, maxStack = 0;
  vector<Error> errors;
  int folded = 0, propagated = 0, removed = 0;
  bool optimize = false;
  int rawSlots = 0;
  int slotCount() const {
    return !optimize && rawSlots ? rawSlots : (int)names.size();
  }
};
struct Step {
  int pc, slot;
  Int value;
  vector<Int> stack;
  int edge = -1;
  int outputIndex = -1;
  int frame = 0, array = -1, index = -1;
};
struct Invocation {
  int parent, fn, pc, start;
  vector<Int> args;
  int end = -1;
  Int result = 0;
};
struct Execution {
  vector<string> output;
  vector<Int> memory;
  vector<vector<Int>> arrays;
  vector<Invocation> frames;
  int calls = 0, depth = 0;
  vector<Step> trace;
  vector<int> hits, blockHits;
  vector<vector<int>> edgeHits;
  int steps = 0, peakBytes = 0;
  string error, errorCode;
  Range pos;
};
void lex(std::string_view, Program &);
void parse(Program &);
void check(Program &);
void generate(Program &);
vector<Block> analyze(const vector<IR> &, const vector<Symbol> &);
using StageObserver = std::function<void(Program &, const Stage &)>;
void optimize(Program &, const StageObserver &observer = {});
void summarize(Program &);
SSA buildSSA(const Program &, const vector<IR> &, const vector<Block> &);
void solveSparse(SSA &, const vector<Block> &);
vector<IR> destroySSA(const SSA &);
void diagnose(Program &);
void advanced(Program &, int);
string ssaReport(const Program &);
vector<string> versionNames(const Program &);
void lower(Program &);
int verify(const vector<Instruction> &, int slots,
           const vector<Function> &functions = {});
Program compile(std::string_view source, bool opt = true,
                bool analysisOnly = false, int passes = O2,
                bool teaching = false, bool measure = false);
Int calculate(const string &op, Int a, Int b);
Execution execute(const Program &, int limit = 100000, bool record = false,
                  bool allCalls = false);
string tacText(const IR &, const vector<string> &);
string instructionText(const Instruction &);
namespace rv {
struct Result;
}
struct Comparison;
string toJson(const Program &, const Execution *run = nullptr,
              const rv::Result *other = nullptr,
              const Comparison *comparison = nullptr);
// Consumes the selected target, then lowers the other variant on the same IR.
string pairedJson(Program &, bool run, int budget = 8, bool artifacts = false,
                  bool verifyStages = false);
string report(const Program &, const Execution *, const string &part);
} // namespace minic

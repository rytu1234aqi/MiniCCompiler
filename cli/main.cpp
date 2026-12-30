#include "comparison.hpp"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
namespace fs = std::filesystem;
using namespace minic;
int main(int argc, char **argv) try {
  if (argc < 2 || string(argv[1]) == "--help") {
    std::cout << "minic file.mc [--run] [--no-opt] [--emit-all] [-o outputs] "
                 "[--json] [--profile] [--riscv] [--compare] [--verify] "
                 "[--rv-regs=1..8] [--rv-alloc=linear|graph] "
                 "[--rv-opt|--rv-passes=0..511] [--rv-lab] "
                 "[--lesson] "
                 "[--ssa] [-O0|-O1|-O2|-O3|--passes=0..65535]\n";
    return argc < 2 ? 1 : 0;
  }
  bool run = false, opt = true, emit = false, json = false, ssa = false,
       lesson = false, inspect = false;
  int passes = O2, budget = 8;
  bool profile = false, targetRV = false, compareRV = false;
  rv::Options backend;
  bool setMask = false, setAllocator = false;
  fs::path dir = "outputs";
  for (int i = 2; i < argc; i++) {
    string arg = argv[i];
    if (arg == "--profile")
      profile = true;
    else if (arg == "--verify")
      inspect = compareRV = run = true;
    else if (arg == "--riscv")
      targetRV = true;
    else if (arg == "--compare")
      compareRV = run = true;
    else if (arg == "--rv-lab") {
      backend.lab = true;
      targetRV = compareRV = run = true;
    } else if (arg == "--rv-opt") {
      backend.mask = rv::AllMachine;
      setMask = targetRV = true;
    } else if (arg == "--rv-alloc=linear" || arg == "--rv-alloc=graph") {
      backend.graph = arg == "--rv-alloc=graph";
      setAllocator = true;
      targetRV = true;
    } else if (arg.starts_with("--rv-passes=")) {
      auto bits = arg.substr(12);
      if (bits.empty() ||
          bits.find_first_not_of("0123456789") != string::npos ||
          (backend.mask = std::stoi(bits)) > rv::AllMachine)
        throw std::runtime_error("Expected --rv-passes=0..511");
      setMask = targetRV = true;
    } else if (arg.starts_with("--rv-regs=")) {
      if (arg.size() != 11 || arg.back() < '1' || arg.back() > '8')
        throw std::runtime_error("Expected --rv-regs=1..8");
      budget = arg.back() - '0';
      targetRV = true;
    } else if (arg == "--lesson")
      lesson = json = true;
    else if (arg == "--run")
      run = true;
    else if (arg == "--no-opt" || arg == "-O0")
      opt = false;
    else if (arg == "--ssa")
      ssa = true;
    else if (arg == "-O1" || arg == "-O2" || arg == "-O3") {
      opt = true;
      passes = arg == "-O1" ? O1 : arg == "-O3" ? O3 : O2;
    } else if (arg.starts_with("--passes=")) {
      string mask = arg.substr(9);
      if (mask.empty() ||
          mask.find_first_not_of("0123456789") != string::npos ||
          (passes = std::stoi(mask)) > O3)
        throw std::runtime_error("Expected --passes=0..65535");
      opt = passes != 0;
    } else if (arg == "--emit-all")
      emit = run = true;
    else if (arg == "--json")
      json = true;
    else if (arg == "-o" && i + 1 < argc)
      dir = argv[++i];
    else
      throw std::runtime_error("Invalid argument: " + arg);
  }
  std::ifstream in(argv[1], std::ios::binary);
  if (!in)
    throw std::runtime_error("Cannot read input");
  string source((std::istreambuf_iterator<char>(in)), {});
  auto p = compile(source, opt, false, passes, lesson, profile);
  if (backend.lab && !setMask)
    backend.mask = rv::AllMachine;
  if (backend.lab && !setAllocator)
    backend.graph = true;
  p.backend = backend;
  if (profile) {
    if (emit || lesson || ssa || backend.lab)
      throw std::runtime_error("Use --profile as a separate JSON query");
    bool bad = !p.errors.empty();
    std::cout << pairedJson(p, true, budget, false, inspect) << "\n";
    return bad ? 2 : p.profile.exitStatus;
  }
  if (!json) {
    for (auto &w : p.warnings)
      std::cerr << w.code << " " << w.pos.line << ":" << w.pos.col << " "
                << w.message << "\n";
    if (ssa && p.errors.empty())
      std::cout << ssaReport(p);
  }
  Execution vm;
  Execution *r = nullptr;
  if (run && p.errors.empty()) {
    vm = execute(p, 100000, json || emit, json || emit);
    r = &vm;
  }
  std::optional<rv::Result> other;
  if ((targetRV || compareRV || emit) && p.errors.empty())
    other = rv::evaluate(p, r, budget, json || emit);
  auto extra = other ? &*other : nullptr;
  std::optional<Comparison> comparison;
  if (r && (compareRV || emit || json)) {
    auto alt = p;
    alt.optimize = !p.optimize;
    alt.teaching = false;
    lower(alt);
    auto secondary = execute(alt);
    comparison = compareVariants(
        p, opt ? secondary : vm, opt ? vm : secondary, budget,
        inspect || (extra && extra->verdict.status == "different"));
  }
  auto comparisonPtr = comparison ? &*comparison : nullptr;
  if (json)
    std::cout << toJson(p, r, extra, comparisonPtr) << "\n";
  else if (!p.errors.empty())
    std::cerr << report(p, r, "semantic");
  else if (compareRV) {
    std::cout << "Stack VM steps = " << vm.steps << "\n"
              << rv::report(*other) << comparisonReport(*comparison);
  } else if (targetRV)
    std::cout << (run ? rv::report(*other) : other->image.assembly());
  else if (run)
    std::cout << report(p, r, "result");
  else if (!ssa)
    std::cout << report(p, r, "target");
  if (emit) {
    fs::create_directories(dir);
    auto save = [&](string name, string data) {
      auto path = dir / name;
      if (fs::exists(path) && fs::equivalent(path, argv[1]))
        throw std::runtime_error("Refusing to overwrite input");
      std::ofstream out;
      out.exceptions(std::ios::badbit | std::ios::failbit);
      out.open(path, std::ios::binary);
      out << data;
      out.close();
    };
    save("source.mc", source);
    save("ssa.txt", ssaReport(p));
    string diagnostics;
    for (auto &w : p.warnings)
      diagnostics += w.code + " " + std::to_string(w.pos.line) + ":" +
                     std::to_string(w.pos.col) + " " + w.message + "\n";
    save("warnings.txt", diagnostics);
    for (auto &[part, file] :
         std::map<string, string>{{"tokens", "01_tokens.txt"},
                                  {"ast", "02_ast.txt"},
                                  {"symbols", "03_symbols.txt"},
                                  {"semantic", "03_semantic.txt"},
                                  {"tac", "04_tac.txt"},
                                  {"target", "05_target.txt"},
                                  {"result", "06_result.txt"},
                                  {"stdout", "stdout.txt"},
                                  {"cfg", "cfg.dot"},
                                  {"optimized", "optimized_tac.txt"}})
      save(file, report(p, r, part));
    // Keep a failed export from displaying the last successful RV build.
    save("riscv-before.s",
         other && other->lab ? other->lab->before.assembly() : "");
    save("riscv.s", other ? other->image.assembly() : "");
    save("riscv.bin", other ? other->image.binary() : "");
    save("riscv.txt",
         other ? rv::report(*other) : "编译失败，请查看 03_semantic.txt\n");
    save("verification.txt",
         comparison ? comparisonReport(*comparison) : "编译失败\n");
    save("compilation.json", toJson(p, r, extra, comparisonPtr));
  }
  if (comparison &&
      (!comparison->first.empty() || comparison->verdict.status == "different"))
    return 4;
  if (comparison && comparison->verdict.status == "limit")
    return 3;
  if (comparison)
    for (auto &row : comparison->stages)
      if (row.status == "limit")
        return 3;
  if (other && other->lab) {
    bool incomplete = false;
    for (auto m :
         {&other->lab->linear, &other->lab->graph, &other->lab->baseline}) {
      if (m->verdict.status == "different")
        return 4;
      if (m->verdict.status == "limit")
        incomplete = true;
    }
    if (incomplete)
      return 3;
  }
  if (other && run && other->verdict.status == "different")
    return 4;
  if (other && run && other->verdict.status == "limit")
    return 3;
  return !p.errors.empty() ? 2 : !vm.error.empty() ? 3 : 0;
} catch (const Error &e) {
  std::cerr << e.code << " " << e.message << "\n";
  return 2;
} catch (const std::exception &e) {
  std::cerr << e.what() << "\n";
  return 1;
}

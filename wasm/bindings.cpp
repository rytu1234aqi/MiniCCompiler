#include "debug.hpp"
#include "riscv.hpp"
#include <emscripten/bind.h>
#include <memory>
using namespace minic;
static string studioWithPasses(string source, bool opt, string mode, int mask) {
  auto program =
      compile(source, opt, mode == "analyze", mask, mode == "lesson");
  if (mode == "run" && program.errors.empty()) {
    auto vm = execute(program, 100000, true, true);
    return toJson(program, &vm);
  }
  return toJson(program);
}
static string pairTargets(string source, bool opt, string mode, int mask,
                          int budget) {
  bool audit = mode == "audit" || mode == "materials" || mode == "verify";
  auto program = compile(source, opt, false, mask, false, audit);
  return pairedJson(program, mode == "run" || audit, budget,
                    mode == "materials", mode == "verify");
}
static string studio(string source, bool opt, string mode) {
  return studioWithPasses(source, opt, mode, O2);
}
static std::unique_ptr<Program> target;
static std::unique_ptr<DebugSession> session;
static string debugOpen(string source, bool opt, int mask) {
  session.reset();
  target = std::make_unique<Program>(compile(source, opt, false, mask));
  if (!target->errors.empty())
    return R"({"failure":"请先修复编译错误"})";
  session = std::make_unique<DebugSession>(*target);
  return debugJson(*session, R"({"action":"inspect"})");
}
static string debugMove(string request) {
  if (!session)
    return R"({"failure":"调试已结束"})";
  return debugJson(*session, request);
}
static string backend(string source, bool opt, int mask, int budget, bool run,
                      rv::Options settings) try {
  auto p = compile(source, opt, false, mask);
  if (!p.errors.empty())
    return R"({"failure":"请先修复编译错误"})";
  p.backend = settings;
  Execution vm;
  if (run)
    vm = execute(p);
  return rv::json(rv::evaluate(p, run ? &vm : nullptr, budget));
} catch (const Error &) {
  return R"({"failure":"后端结构验证失败"})";
} catch (const std::exception &) {
  return R"({"failure":"RISC-V 代码生成失败，请检查输入和配置"})";
}
static string riscv(string source, bool opt, int mask, int budget, bool run) {
  return backend(source, opt, mask, budget, run, {});
}
static string rvLab(string source, bool opt, int mask, int budget, bool run,
                    bool graph, int machine) {
  return backend(source, opt, mask, budget, run, {machine, graph, true});
}
EMSCRIPTEN_BINDINGS(minic_module) {
  emscripten::function("rvLab", &rvLab);
  emscripten::function("paired", &pairTargets);
  emscripten::function("riscv", &riscv);
  emscripten::function("debugOpen", &debugOpen);
  emscripten::function("debugMove", &debugMove);
  emscripten::function("studio", &studio);
  emscripten::function("studioWithPasses", &studioWithPasses);
}

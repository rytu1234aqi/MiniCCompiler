#include "comparison.hpp"
#include "timing.hpp"
#include <algorithm>
#include <nlohmann/json.hpp>
namespace minic {
using J = nlohmann::json;
static J range(Range r) {
  return {{"line", r.line},
          {"col", r.col},
          {"endLine", r.endLine},
          {"endCol", r.endCol}};
}
static void tree(J &out, const Node &n, int parent = -1) {
  int id = (int)out.size();
  out.push_back({{"parent", parent},
                 {"kind", n.kind},
                 {"text", n.text},
                 {"type", n.type},
                 {"slot", n.slot},
                 {"length", n.length},
                 {"fn", n.fn},
                 {"pos", range(n.pos)}});
  for (auto &c : n.children)
    tree(out, c, id);
}
static J ssaJson(const Program &p) {
  const auto &g = p.ssa;
  auto names = versionNames(p);
  auto restored = destroySSA(g);
  J rows = J::array(), blocks = J::array(), effects = J::array();
  auto renamed = [&](int id) {
    J x = {{"id", id}, {"name", names.at(id)}, {"slot", g.slot(id)}};
    if (id >= g.base) {
      x["row"] = g.values[id].row;
      x["block"] = g.values[id].block;
      if (g.constants.contains(id))
        x["constant"] = g.constants.at(id);
    }
    return x;
  };
  vector<vector<int>> defs(g.rows.size());
  for (int id = g.base; id < (int)g.values.size(); id++)
    if (g.values[id].row >= 0)
      defs[g.values[id].row].push_back(id);
  for (int j = 0; j < (int)g.rows.size(); ++j) {
    auto &i = g.rows[j];
    J outputs = J::array();
    for (int id : defs[j])
      outputs.push_back(renamed(id));
    string text = tacText(i, names);
    for (int id : g.kills[j])
      text += "  def " + names[id];
    rows.push_back({{"block", g.owner[j]},
                    {"text", text},
                    {"restored", tacText(restored[j], p.names)},
                    {"defs", std::move(outputs)},
                    {"a", i.a.slot},
                    {"b", i.b.slot}});
  }
  for (auto &b : g.blocks) {
    J phis = J::array();
    for (auto &[slot, phi] : b.phis) {
      J inputs = J::array();
      for (auto [from, id] : phi.incoming) {
        auto a = renamed(id);
        a["pred"] = from;
        a["live"] =
            from < 0 || g.blocks[from].edges.contains(g.values[phi.dst].block);
        inputs.push_back(std::move(a));
      }
      phis.push_back(
          {{"dst", renamed(phi.dst)}, {"inputs", std::move(inputs)}});
    }
    blocks.push_back({{"dom", b.dom},
                      {"idom", b.idom},
                      {"frontier", b.frontier},
                      {"pred", b.pred},
                      {"children", b.children},
                      {"edges", b.edges},
                      {"reachable", b.reachable},
                      {"executable", b.executable},
                      {"fn", b.fn},
                      {"phis", std::move(phis)}});
  }
  for (auto &s : p.summaries)
    effects.push_back({{"reads", s.reads},
                       {"writes", s.writes},
                       {"readsArgs", s.readsArgs},
                       {"writesArgs", s.writesArgs},
                       {"io", s.io},
                       {"trap", s.trap},
                       {"recursive", s.recursive},
                       {"calls", s.calls}});
  return {{"blocks", std::move(blocks)},
          {"rows", std::move(rows)},
          {"effects", std::move(effects)}};
}
static J rvLines(const rv::Image &im) {
  J lines = J::array();
  for (auto &i : im.code)
    lines.push_back({{"word", i.word},
                     {"ir", i.ir},
                     {"text", i.text},
                     {"labels", i.labels},
                     {"origin", i.origin}});
  return lines;
}
static J rvFrames(const vector<rv::Layout> &layouts) {
  J frames = J::array();
  for (auto &f : layouts) {
    J spans = J::array(), arrays = J::array();
    for (auto &v : f.intervals)
      spans.push_back({{"slot", v.slot},
                       {"begin", v.begin},
                       {"end", v.end},
                       {"reg", v.reg},
                       {"offset", v.offset}});
    for (auto [slot, offset] : f.arrays)
      arrays.push_back({{"slot", slot}, {"offset", offset}});
    frames.push_back({{"fn", f.fn},
                      {"begin", f.begin},
                      {"end", f.end},
                      {"bytes", f.bytes},
                      {"outgoing", f.outgoing},
                      {"spills", f.spillCount},
                      {"saved", f.saved},
                      {"leaf", f.slim},
                      {"edges", f.edges},
                      {"order", f.removal},
                      {"candidates", f.candidates},
                      {"arrays", std::move(arrays)},
                      {"intervals", std::move(spans)}});
  }
  return frames;
}
static J rvMetrics(const rv::Metrics &m) {
  return {{"allocUs", m.allocUs},
          {"samples", m.samples},
          {"instructions", m.instructions},
          {"maxFrame", m.maxFrame},
          {"spills", m.spills},
          {"loads", m.loads},
          {"stores", m.stores},
          {"steps", m.steps},
          {"status", m.verdict.status},
          {"detail", m.verdict.detail}};
}
static J rvObject(const rv::Result &out) {
  const auto &im = out.image;
  J globals = J::array();
  for (auto &g : im.globals) {
    J v = {{"slot", g.slot},
           {"address", rv::Data + g.offset},
           {"length", g.length}};
    if (out.run) {
      if (!g.length)
        v["value"] = out.run->peek(rv::Data + g.offset);
      else {
        v["values"] = J::array();
        for (int i = 0; i < g.length; ++i)
          v["values"].push_back(
              out.run->peek(rv::Data + g.offset + 4 * (i + 1)));
      }
    }
    globals.push_back(std::move(v));
  }
  auto &check = out.verdict;
  J result = {{"isa", "RV32IM"},
              {"textBase", rv::Text},
              {"dataBase", rv::Data},
              {"stackTop", rv::Stack},
              {"budget", im.budget},
              {"abi", rv::abi},
              {"assembly", im.assembly()},
              {"code", rvLines(im)},
              {"allocator", im.options.graph ? "graph" : "linear"},
              {"machineMask", im.options.mask},
              {"layouts", rvFrames(im.layouts)},
              {"globals", std::move(globals)},
              {"comparison",
               {{"status", check.status},
                {"detail", check.detail},
                {"checked", check.checked}}}};
  J edits = J::array();
  for (auto &e : im.edits)
    edits.push_back({{"pass", e.pass},
                     {"source", e.source},
                     {"into", e.into},
                     {"kind", e.kind}});
  result["edits"] = std::move(edits);
  if (out.lab) {
    auto &lab = *out.lab;
    result["lab"] = {{"linear", rvMetrics(lab.linear)},
                     {"graph", rvMetrics(lab.graph)},
                     {"baseline", rvMetrics(lab.baseline)},
                     {"before", rvLines(lab.before)},
                     {"assembly", lab.before.assembly()},
                     {"hits", lab.hits},
                     {"alternative", rvFrames(lab.alternative)},
                     {"passes", rv::passNames}};
  }
  if (out.run) {
    auto &r = *out.run;
    J events = J::array();
    for (auto &e : r.trace)
      events.push_back({e.pc, e.rd, e.value, e.access, e.address, e.data});
    result["run"] = {{"steps", r.steps},
                     {"registers", r.regs},
                     {"pc", r.pc},
                     {"output", r.output},
                     {"exitCode", r.exitCode},
                     {"calls", r.calls},
                     {"depth", r.depth},
                     {"loads", r.loads},
                     {"stores", r.stores},
                     {"errorCode", r.errorCode},
                     {"error", r.error},
                     {"hits", r.hits},
                     {"trace", std::move(events)}};
  }
  return result;
}
string rv::json(const rv::Result &out) { return rvObject(out).dump(); }
static void variant(J &j, const Program &p, const Execution *run) {
  j["slotCount"] = p.slotCount();
  j["code"] = J::array();
  j["preCode"] = J::array();
  j["maxStack"] = p.maxStack;
  j["eliminated"] = p.eliminated;
  for (bool pre : {false, true})
    for (auto &i : pre ? p.preCode : p.code)
      j[pre ? "preCode" : "code"].push_back({{"text", instructionText(i)},
                                             {"ir", i.ir},
                                             {"originalPc", i.originalPc},
                                             {"block", i.block},
                                             {"pos", range(i.pos)}});
  if (run) {
    J trace = J::array();
    J frames = J::array();
    for (auto &f : run->frames)
      frames.push_back({{"fn", f.fn},
                        {"parent", f.parent},
                        {"pc", f.pc},
                        {"start", f.start},
                        {"end", f.end},
                        {"args", f.args},
                        {"result", f.result}});
    for (auto &s : run->trace)
      trace.push_back({{"pc", s.pc},
                       {"outputIndex", s.outputIndex},
                       {"edge", s.edge},
                       {"frame", s.frame},
                       {"array", s.array},
                       {"index", s.index},
                       {"slot", s.slot},
                       {"value", s.value},
                       {"stack", s.stack}});
    j["vm"] = {{"steps", run->steps},         {"output", run->output},
               {"frames", std::move(frames)}, {"calls", run->calls},
               {"depth", run->depth},         {"arrays", run->arrays},
               {"hits", run->hits},           {"errorCode", run->errorCode},
               {"blockHits", run->blockHits}, {"edgeHits", run->edgeHits},
               {"memory", run->memory},       {"error", run->error},
               {"pos", range(run->pos)},      {"trace", std::move(trace)}};
  }
}
static J model(const Program &p, const Execution *run,
               const rv::Result *other) {
  J j;
  if (other)
    j["riscv"] = rvObject(*other);
  for (string key : {"errors", "tokens", "ast", "symbols", "raw", "optimized",
                     "before", "after", "code", "preCode", "stages", "changes"})
    j[key] = J::array();
  if (p.teaching) {
    j["events"] = J::array();
    for (auto &e : p.events)
      j["events"].push_back({e.kind, e.pos.line, e.pos.col, e.pos.endLine,
                             e.pos.endCol, e.text, e.arg});
  }
  j["success"] = p.errors.empty();
  j["ssa"] = ssaJson(p);
  j["warnings"] = J::array();
  for (auto &w : p.warnings) {
    J x = {{"code", w.code},
           {"stage", w.stage},
           {"pos", range(w.pos)},
           {"message", w.message},
           {"severity", w.code == "W601" || w.code == "W603" || w.code == "W608"
                            ? "info"
                            : "warning"}};
    if (w.hasRelated)
      x["related"] = range(w.related);
    j["warnings"].push_back(std::move(x));
  }
  j["optimize"] = p.optimize;
  j["names"] = p.names;
  j["owners"] = p.owners;
  j["functions"] = J::array();
  for (auto &f : p.functions)
    j["functions"].push_back({{"name", f.name},
                              {"type", f.type},
                              {"params", f.params},
                              {"types", f.types},
                              {"entry", f.entry},
                              {"pos", range(f.pos)}});
  j["passes"] = p.passes;

  for (auto &s : p.stages) {
    J changes = J::array();
    for (auto &c : s.changes)
      changes.push_back({{"origin", c.origin},
                         {"before", c.before},
                         {"after", c.after},
                         {"reason", c.reason}});
    j["stages"].push_back({{"title", s.title},
                           {"pass", s.pass},
                           {"enabled", s.enabled},
                           {"before", s.before},
                           {"after", s.after},
                           {"order", s.order},
                           {"changes", std::move(changes)}});
  }
  for (auto &e : p.errors) {
    J d = {{"stage", e.stage},
           {"message", e.message},
           {"code", e.code},
           {"pos", range(e.pos)}};
    if (!e.fix.empty())
      d["fix"] = e.fix;
    if (e.hasRelated)
      d["related"] = range(e.related);
    j["errors"].push_back(std::move(d));
  }
  for (auto &t : p.tokens)
    if (t.kind != "EOF")
      j["tokens"].push_back(
          {{"kind", t.kind}, {"text", t.text}, {"pos", range(t.pos)}});
  if (!p.ast.kind.empty())
    tree(j["ast"], p.ast);
  for (auto &s : p.symbols)
    j["symbols"].push_back({{"name", s.name},
                            {"type", s.type},
                            {"scope", s.scope},
                            {"length", s.length},
                            {"fn", s.fn},
                            {"slot", s.slot},
                            {"pos", range(s.pos)}});
  for (const auto &edit : p.changes)
    j["changes"].push_back(
        {{"sources", edit.sources}, {"reasons", edit.reasons}});
  for (bool opt : {false, true}) {
    for (auto &i : opt ? p.optimized : p.raw) {
      vector<int> reads;
      if (i.a.slot >= 0)
        reads.push_back(i.a.slot);
      if (i.b.slot >= 0)
        reads.push_back(i.b.slot);
      if (i.op == "Get" || i.op == "Set")
        reads.push_back(i.other);
      int write =
          (i.op == "Label" || i.op == "Jmp" || i.op == "Cjmp") ? -1 : i.dst;
      if (i.op == "Set")
        write = i.other;
      j[opt ? "optimized" : "raw"].push_back({{"text", tacText(i, p.names)},
                                              {"origin", i.origin},
                                              {"node", i.node},
                                              {"reads", reads},
                                              {"write", write},
                                              {"pos", range(i.pos)}});
    }
    for (auto &b : opt ? p.after : p.before) {
      J history = J::array();
      for (const auto &d : b.history)
        history.push_back({{"round", d.round}, {"in", d.in}, {"out", d.out}});
      j[opt ? "after" : "before"].push_back({{"begin", b.begin},
                                             {"rounds", b.rounds},
                                             {"history", std::move(history)},
                                             {"end", b.end},
                                             {"next", b.next},
                                             {"in", b.in},
                                             {"out", b.out},
                                             {"use", b.use},
                                             {"def", b.def}});
    }
  }
  j["folded"] = p.folded;
  j["propagated"] = p.propagated;
  j["removed"] = p.removed;
  variant(j, p, run);
  return j;
}
static string encode(const J &j) {
  return j.dump(-1, ' ', false, J::error_handler_t::replace);
}
static J comparisonJson(const Comparison &c) {
  J rows = J::array();
  for (auto &r : c.stages)
    rows.push_back({{"pass", r.pass},
                    {"title", r.title},
                    {"status", r.status},
                    {"detail", r.detail},
                    {"observed", r.observed},
                    {"steps", r.steps},
                    {"rvSteps", r.rvSteps}});
  auto &v = c.verdict;
  return {
      {"raw", c.raw},
      {"optimized", c.optimized},
      {"equal", v.status == "limit" ? J(nullptr) : J(v.status != "different")},
      {"status", v.status},
      {"detail", v.detail},
      {"checked", v.checked},
      {"first", c.first},
      {"stages", std::move(rows)}};
}
string toJson(const Program &p, const Execution *run, const rv::Result *other,
              const Comparison *comparison) {
  auto result = model(p, run, other);
  if (comparison)
    result["comparison"] = comparisonJson(*comparison);
  return encode(result);
}
static J profileTarget(const Program &p, const Execution &vm, double exec,
                       int budget, bool artifacts) {
  rv::Image image;
  rv::Run machine;
  double build = 0, simulate = 0;
  {
    Timer timer(true, build);
    image = rv::generate(p, budget);
  }
  {
    Timer timer(true, simulate);
    machine = rv::simulate(image);
  }
  auto check = rv::compare(p, vm, image, machine);
  int spills = 0, maxFrame = 0;
  std::set<int> regs;
  for (auto &f : image.layouts) {
    spills += f.spillCount;
    maxFrame = std::max(maxFrame, f.bytes);
    for (auto &i : f.intervals)
      if (i.reg >= 0)
        regs.insert(i.reg);
  }
  J j = {{"codeUs", p.profile.code},
         {"peepholeUs", p.profile.peephole},
         {"vmUs", exec},
         {"peakBytes", vm.peakBytes},
         {"instructions", p.code.size()},
         {"steps", vm.steps},
         {"depth", vm.depth},
         {"calls", vm.calls},
         {"rvCodeUs", build},
         {"rvRunUs", simulate},
         {"rvSize", image.code.size()},
         {"allocator", image.options.graph ? "graph" : "linear"},
         {"machineMask", image.options.mask},
         {"rvSteps", machine.steps},
         {"rvDepth", machine.depth},
         {"rvError", machine.errorCode},
         {"rvLoads", machine.loads},
         {"rvStores", machine.stores},
         {"registers", regs.size()},
         {"budget", budget},
         {"spills", spills},
         {"maxFrame", maxFrame},
         {"status", check.status},
         {"detail", check.detail}};
  if (artifacts)
    j["assembly"] = image.assembly();
  return j;
}
string pairedJson(Program &p, bool run, int budget, bool artifacts,
                  bool verifyStages) {
  if (!p.errors.empty())
    return toJson(p);
  auto &t = p.profile;
  const bool measure = t.enabled;
  const bool trace = !measure;
  J result;
  J stats = {{"unit", "us"},           {"scopes", t.scopes},
             {"lex", t.lex},           {"parse", t.parse},
             {"semantic", t.semantic}, {"ir", t.ir},
             {"analysis", t.analysis}, {"optimize", t.optimize},
             {"passes", J::array()}};
  if (measure)
    for (auto &s : p.stages)
      stats["passes"].push_back(s.enabled ? t.passes.at(s.pass) : 0);
  Execution first;
  for (int k = 0; k < 2; ++k) {
    if (k) {
      p.optimize = !p.optimize;
      lower(p);
    }
    Execution vm;
    double exec = 0;
    if (run) {
      Timer timer(measure, exec);
      vm = execute(p, 100000, trace, trace);
    }
    if (!k)
      result = model(p, run ? &vm : nullptr, nullptr);
    else
      variant(result["alt"], p, run ? &vm : nullptr);
    if (measure && run) {
      auto target = profileTarget(p, vm, exec, budget, artifacts);
      if (target["status"] == "different")
        t.exitStatus = 4;
      else if (target["status"] != "equal" && t.exitStatus == 0)
        t.exitStatus = 3;
      stats[p.optimize ? "optimized" : "raw"] = std::move(target);
    }
    if (run) {
      if (!k)
        first = std::move(vm);
      else {
        auto c =
            compareVariants(p, p.optimize ? first : vm, p.optimize ? vm : first,
                            budget, verifyStages || t.exitStatus == 4);
        if (c.verdict.status == "different" || !c.first.empty())
          t.exitStatus = 4;
        else if (t.exitStatus == 0 &&
                 (c.verdict.status != "equal" ||
                  (!c.stages.empty() &&
                   std::any_of(c.stages.begin(), c.stages.end(),
                               [](auto &s) { return s.status == "limit"; }))))
          t.exitStatus = 3;
        result["comparison"] = comparisonJson(c);
      }
    }
    if (!run && p.optimize)
      break;
  }
  if (measure)
    result["profile"] = std::move(stats);
  return encode(result);
}
} // namespace minic

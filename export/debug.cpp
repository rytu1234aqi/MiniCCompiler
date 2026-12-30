#include "debug.hpp"
#include <nlohmann/json.hpp>
namespace minic {
using Json = nlohmann::json;
string debugJson(DebugSession &d, const string &input) try {
  auto req = Json::parse(input);
  DebugRequest q{req.at("action").get<string>(), req.value("target", 0)};
  for (auto &b : req["lines"])
    q.lines[b.at("line").get<int>()] = b.value("condition", "");
  for (auto &v : req["writes"])
    q.writes.insert(v.get<int>());
  for (auto &v : req["watches"])
    q.watches.push_back(v.get<string>());
  d.move(q, 512);
  auto &m = d.vm;
  auto &r = m.r;
  Json out = {{"reason", d.reason}, {"steps", r.steps}};
  if (d.reason == "running")
    return out.dump();
  out["done"] = m.done;
  out["pc"] = d.current();
  out["high"] = d.high;
  out["stack"] = m.stack;
  out["output"] = r.output;
  out["error"] = r.error;
  out["errorCode"] = r.errorCode;
  out["hits"] = r.blockHits;
  out["edges"] = r.edgeHits;
  for (auto k : {"frames", "active", "snapshots", "values"})
    out[k] = Json::array();
  for (auto &[step, s] : d.checkpoints)
    out["snapshots"].push_back(step);
  for (auto &f : r.frames)
    out["frames"].push_back({{"parent", f.parent},
                             {"pc", f.pc},
                             {"fn", f.fn},
                             {"start", f.start},
                             {"end", f.end},
                             {"args", f.args},
                             {"result", f.result}});
  for (int i = 0; i < (int)m.frames.size(); ++i) {
    auto &f = m.frames[i];
    Json vars = Json::array();
    for (auto &s : d.p.symbols) {
      if ((s.fn < 0 && i != 0) || !d.visible(s.slot, i))
        continue;
      if (s.length)
        vars.push_back({{"slot", s.slot}, {"data", d.elements(s.slot, i)}});
      else
        vars.push_back({{"slot", s.slot}, {"value", d.read(s.slot, i)}});
    }
    out["active"].push_back(
        {{"id", f.id},
         {"vars", std::move(vars)},
         {"pc", i + 1 < (int)m.frames.size() ? m.frames[i + 1].resume - 1
                                             : d.current()}});
  }
  for (auto &expr : q.watches) {
    try {
      auto value = d.evaluate(expr);
      out["values"].push_back(
          {{"expr", expr},
           {"value", value.boolean ? (value.value ? "true" : "false")
                                   : std::to_string(value.value)}});
    } catch (const std::exception &e) {
      out["values"].push_back({{"expr", expr}, {"error", e.what()}});
    }
  }
  return out.dump();
} catch (const std::exception &e) {
  return Json{{"failure", e.what()}}.dump();
}
} // namespace minic

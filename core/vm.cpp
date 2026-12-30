#include "machine.hpp"
#include <map>
namespace minic {
// Both the optimizer and VM implement wrapping signed 32-bit arithmetic.
Int calculate(const string &op, Int a, Int b) {
  if (op == "<<")
    return Int(uint32_t(a) << (uint32_t(b) & 31u));
  if (op == "+")
    return Int(uint32_t(a) + uint32_t(b));
  if (op == "-")
    return Int(uint32_t(a) - uint32_t(b));
  if (op == "*")
    return Int(uint32_t(a) * uint32_t(b));
  if (op == "/") {
    if (!b)
      throw std::domain_error("除数不能为 0");
    return Int(int64_t(a) / b);
  }
  if (op == "%") {
    if (!b)
      throw std::domain_error("取余的除数不能为 0");
    return Int(int64_t(a) % b);
  }
  if (op == "neg")
    return Int(0u - uint32_t(a));
  if (op == "!")
    return !a;
  if (op == "==")
    return a == b;
  if (op == "!=")
    return a != b;
  if (op == "<")
    return a < b;
  if (op == "<=")
    return a <= b;
  if (op == ">")
    return a > b;
  if (op == ">=")
    return a >= b;
  throw std::logic_error("unknown operator");
}
Machine::Machine(const Program &p, bool trace, bool allCalls, int limit)
    : program(&p), record(trace), fullCalls(allCalls) {
  if (!p.errors.empty() || p.code.empty()) {
    r.error = "没有可执行目标代码";
    r.errorCode = "R500";
    done = true;
    return;
  }
  r.memory.resize(p.slotCount());
  r.arrays.resize(p.slotCount());
  for (auto &s : p.symbols)
    if (s.length > 0 && s.fn < 0)
      r.arrays[s.slot].resize(s.length);

  globalCells = p.slotCount();
  for (auto &a : r.arrays)
    globalCells += (int)a.size();
  r.peakBytes = globalCells * sizeof(Int);
  if (record || fullCalls)
    r.frames.push_back({-1, -1, -1, 0, {}});
  const auto &blocks = p.optimize ? p.after : p.before;

  r.hits.resize(p.code.size());
  r.blockHits.resize(blocks.size());
  for (auto &b : blocks)
    r.edgeHits.emplace_back(b.next.size(), 0);

  if (!blocks.empty() && limit > 0)
    enter(0);
}
void Machine::enter(int k) {
  const auto &p = *program;
  const auto &blocks = p.optimize ? p.after : p.before;
  const auto &ir = p.optimize ? p.optimized : p.raw;

  for (;;) {
    ++r.blockHits[k];
    auto &b = blocks[k];
    if (b.next.empty() || b.end != b.begin + 1 || ir[b.begin].op != "Label")
      return;
    ++r.edgeHits[k][0];
    k = b.next[0];
  }
}
void Machine::bind(int fn, NativeCall call) {
  const auto &f = program->functions.at(fn);
  if (program->optimize || record || fullCalls || r.steps || !call)
    throw std::invalid_argument("native bindings require a fresh untraced O0 VM");
  for (const auto &type : f.types)
    if (type != "int")
      throw std::invalid_argument("native arguments must be integers");
  if (f.type != "void" && f.type != "int")
    throw std::invalid_argument("native result must be int or void");
  imports.insert_or_assign(fn, std::move(call));
}
void Machine::tick() {
  const auto &p = *program;
  const auto &blocks = p.optimize ? p.after : p.before;
  static const std::map<string, string> operators = {
      {"SHL", "<<"}, {"ADD", "+"}, {"SUB", "-"},   {"MUL", "*"}, {"DIV", "/"},
      {"MOD", "%"},  {"NOT", "!"}, {"NEG", "neg"}, {"EQ", "=="}, {"NE", "!="},
      {"LT", "<"},   {"LE", "<="}, {"GT", ">"},    {"GE", ">="}};

  auto cell = [&](int slot) -> Int & {
    return p.owners.at(slot) < 0 ? r.memory.at(slot)
                                 : frames.back().locals.at(slot);
  };
  const int width = p.slotCount();
  auto handle = [&](int slot) {
    auto &s = p.symbols.at(slot);
    if (s.length < 0)
      return cell(slot);
    return s.fn < 0 ? slot : frames.back().id * width + slot;
  };
  auto array = [&](int address) -> vector<Int> & {
    if (address < width)
      return r.arrays.at(address);
    for (auto it = frames.rbegin(); it != frames.rend(); ++it)
      if (it->id == address / width)
        return it->arrays.at(address % width);
    throw std::runtime_error("数组引用失效");
  };

  auto pop = [&]() {
    if (stack.empty())
      throw std::runtime_error("操作数栈为空");
    auto v = stack.back();
    stack.pop_back();
    return v;
  };

  auto &i = p.code.at(pc);
  r.pos = i.pos;
  Step step{pc, -1, 0, {}};
  ++r.hits[pc];
  ++pc;
  ++r.steps;
  auto &op = i.op;
  const bool native = op == "CALL" && !imports.empty() && imports.contains(i.arg);
  bool tracing = record && r.trace.size() < 5000;
  try {
    if (op == "PUSH")
      stack.push_back(i.arg);
    else if (op == "LOAD")
      stack.push_back(cell(i.arg));
    else if (op == "STORE") {
      step.slot = i.arg;
      step.value = cell(i.arg) = pop();
      if (fullCalls && !record)
        frames[p.owners[i.arg] < 0 ? 0 : frames.size() - 1].initialized.insert(
            i.arg);
    } else if (op == "ARRAY") {
      step.array = handle(i.arg);
      auto &data =
          step.array < width ? r.arrays[i.arg] : frames.back().arrays[i.arg];
      int size = p.symbols.at(i.arg).length;
      if (data.empty() && step.array >= width) {
        localCells += size;
        if (localCells > 1048576) {
          r.errorCode = "R507";
          r.error = "活动栈帧的局部数组总长度超过 1048576";
          done = true;
          return;
        }
      }
      data.assign(size, 0);
      if (fullCalls && !record)
        frames[p.owners[i.arg] < 0 ? 0 : frames.size() - 1].initialized.insert(
            i.arg);
    } else if (op == "REF")
      stack.push_back(handle(i.arg));
    else if (op == "GET" || op == "SET") {
      step.array = handle(i.arg);
      auto &data = array(step.array);
      if (op == "SET")
        step.value = pop();
      step.index = pop();
      if (step.index < 0 || step.index >= (int)data.size()) {
        r.errorCode = "R505";
        r.error = "数组 " + p.names.at(i.arg) + " 下标 " +
                  std::to_string(step.index) + " 越界，有效范围为 0 到 " +
                  std::to_string(data.size() - 1);
        done = true;
        return;
      }
      if (op == "SET")
        data[step.index] = step.value;
      else
        stack.push_back(step.value = data[step.index]);
    } else if (native) {
      const auto &f = p.functions.at(i.arg);
      const auto count = f.params.size();
      if (count > stack.size())
        throw std::runtime_error("宿主调用缺少参数");
      auto result = imports.at(i.arg)(std::span<const Int>(stack).last(count));
      stack.resize(stack.size() - count);
      if (f.type == "int")
        stack.push_back(result);
      ++r.calls;
    } else if (op == "CALL") {
      if (frames.size() > MaxDepth) {
        r.errorCode = "R506";
        r.error = "调用深度超过 128 层，请检查递归终止条件";
        done = true;
        return;
      }
      auto &f = p.functions.at(i.arg);
      vector<Int> args(f.params.size());
      Frame next{++r.calls, pc, vector<Int>(width)};
      for (int k = (int)args.size() - 1; k >= 0; --k)
        next.locals.at(f.params[k]) = args[k] = pop();
      if (fullCalls && !record)
        next.initialized.insert(f.params.begin(), f.params.end());
      if (tracing || fullCalls)
        r.frames.push_back(
            {frames.back().id, i.arg, step.pc, r.steps - 1, args});
      savedCells += (int)stack.size();
      next.saved.swap(stack);
      frames.push_back(std::move(next));
      if ((int)frames.size() - 1 > r.depth)
        r.depth = (int)frames.size() - 1;
      pc = f.entry;
      enter(p.code.at(pc).block);
    } else if (op == "RET" || op == "RET_VOID") {
      auto &f = frames.back();
      if (op == "RET")
        step.value = pop();
      if (tracing || fullCalls) {
        auto &event = r.frames.at(f.id);
        event.end = r.steps - 1;
        event.result = step.value;
      }
      pc = f.resume;
      savedCells -= (int)f.saved.size();
      stack.swap(f.saved);
      if (op == "RET")
        stack.push_back(step.value);
      for (auto &[slot, data] : f.arrays)
        localCells -= (int)data.size();
      frames.pop_back();
      // A void call can be the last instruction before a label.
      int caller = p.code.at(pc - 1).block;
      if (p.code.at(pc).block != caller && !blocks[caller].next.empty()) {
        ++r.edgeHits[caller][0];
        enter(blocks[caller].next[0]);
      }
    } else if (op == "PRINT" || op == "PRINT_BOOL") {
      auto v = pop();
      step.outputIndex = (int)r.output.size();
      r.output.push_back(op == "PRINT_BOOL" ? (v ? "true" : "false")
                                            : std::to_string(v));
    } else if (op == "JMP") {
      pc = i.arg;
      step.edge = 0;
    } else if (op == "JZ") {
      if (!pop()) {
        pc = i.arg;
        step.edge = 1;
      }
    } else if (op != "HALT" && op != "ENTER") {
      Int b = (op == "NOT" || op == "NEG") ? 0 : pop();
      Int a = pop();
      stack.push_back(calculate(operators.at(op), a, b));
    }
  } catch (const std::exception &e) {
    r.error = e.what();
    r.errorCode = op == "DIV" ? "R501" : op == "MOD" ? "R504" : "R503";
    done = true;
    return;
  }
  // Logical 32-bit data only. Exclude history, instrumentation and host
  // containers.
  int cells = globalCells + localCells + savedCells + (int)stack.size() +
              ((int)frames.size() - 1) * width;
  if (cells * 4 > r.peakBytes)
    r.peakBytes = cells * 4;
  if (i.block >= 0 && (op != "CALL" || native) && op != "RET" && op != "RET_VOID") {
    const auto &b = blocks[i.block];
    if (op != "JZ" && op != "JMP" && !b.next.empty() &&
        p.code[pc].block != i.block)
      step.edge = 0;
    if (step.edge >= 0) {
      ++r.edgeHits[i.block][step.edge];
      enter(b.next[step.edge]);
    }
  }
  if (fullCalls && !record)
    last = step;
  if (tracing) {
    step.frame = frames.back().id;
    step.stack = stack;
    r.trace.push_back(std::move(step));
  }

  if (op == "HALT")
    done = true;
}
void Machine::advance(int limit) {
  if (done)
    return;
  if (r.steps < limit)
    tick();
  if (!done && r.steps >= limit) {
    done = true;
    r.error = "超过 " + std::to_string(limit) + " 步执行上限，可能存在死循环";

    r.errorCode = "R502";
  }
}
Execution execute(const Program &p, int limit, bool record, bool allCalls) {
  Machine m(p, record, allCalls, limit);
  while (!m.done)
    m.advance(limit);
  return std::move(m.r);
}
} // namespace minic

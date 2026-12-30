#include "riscv.hpp"
#include <algorithm>
#include <deque>

namespace minic::rv {
namespace {
using std::to_string;
int op(const Line &i) { return i.word & 127; }
int rd(const Line &i) { return (i.word >> 7) & 31; }
int a(const Line &i) { return (i.word >> 15) & 31; }
int b(const Line &i) { return (i.word >> 20) & 31; }
int fun(const Line &i) { return (i.word >> 12) & 7; }
int imm(const Line &i) { return Int(i.word) >> 20; }
int offset(const Line &i) {
  return op(i) == 35 ? ((imm(i) & ~31) | rd(i)) : imm(i);
}
bool move(const Line &i) { return op(i) == 19 && fun(i) == 0 && !imm(i); }
bool constant(const Line &i) { return op(i) == 19 && fun(i) == 0 && !a(i); }
bool jump(const Line &i) { return op(i) == 111 && !rd(i); }
bool branch(const Line &i) { return op(i) == 99; }
bool barrier(const Line &i) {
  return branch(i) || op(i) == 111 || op(i) == 103 || op(i) == 115;
}
Word bit(int n) { return n ? 1u << n : 0; }
int written(const Line &i) {
  switch (op(i)) {
  case 19:
  case 51:
  case 55:
  case 3:
  case 103:
  case 111:
    return rd(i);
  default:
    return 0;
  }
}
Word reads(const Line &i) {
  switch (op(i)) {
  case 3:
  case 19:
    return bit(a(i));
  case 51:
  case 35:
  case 99:
    return bit(a(i)) | bit(b(i));
  case 103:
    return ~Word(0); // preserve ABI and runtime registers on return
  case 111:
    return rd(i) ? ~Word(0) : 0;
  case 115:
    return bit(10) | bit(17);
  default:
    return 0;
  }
}
void typeI(Line &i, string name, int f, int dest, int src, int value) {
  i.word = 19u | (dest << 7) | (f << 12) | (src << 15) | (Word(value) << 20);
  i.text = name + " " + abi[dest] + ", " + abi[src] + ", " + to_string(value);
}
void conditional(Line &i, int f, int lhs, int rhs, string target) {
  static const string names[] = {"beq", "bne", "",     "",
                                 "blt", "bge", "bltu", "bgeu"};
  i.word = 99u | (f << 12) | (lhs << 15) | (rhs << 20);
  i.target = target;
  i.text = names[f] + " " + abi[lhs] + ", " + abi[rhs] + ", " + target;
}
struct Flow {
  std::map<string, int> labels;
  vector<int> target, refs;
  vector<Word> liveIn, liveOut;
  Flow(const vector<Line> &code, bool solve = true) {
    const int n = (int)code.size();
    target.assign(n, -1);
    refs.resize(n);
    for (int i = 0; i < n; ++i)
      for (auto &s : code[i].labels)
        labels[s] = i;
    for (int i = 0; i < n; ++i)
      if (!code[i].target.empty()) {
        target[i] = labels.at(code[i].target);
        refs[target[i]]++;
      }
    if (!solve)
      return;
    // Calls are barriers. Within procedures propagate physical register uses
    // backwards over the actual branch edges, including loop backedges.
    liveIn.resize(n);
    liveOut.resize(n);
    vector<vector<int>> pred(n);
    std::deque<int> queue;
    for (int i = n - 1; i >= 0; --i) {
      if (i + 1 < n && !jump(code[i]) && op(code[i]) != 103)
        pred[i + 1].push_back(i);
      if (branch(code[i]) || jump(code[i]))
        pred[target[i]].push_back(i);
      queue.push_back(i);
    }
    while (!queue.empty()) {
      int i = queue.front();
      queue.pop_front();
      Word next = reads(code[i]) | (liveOut[i] & ~bit(written(code[i])));
      if (next == liveIn[i])
        continue;
      liveIn[i] = next;
      for (int j : pred[i])
        if (next & ~liveOut[j]) {
          liveOut[j] |= next;
          queue.push_back(j);
        }
    }
  }
};
struct Machine {
  Image &im;
  vector<Line> &code;
  const vector<IR> &ir;
  const Program &p;
  int size() const { return (int)code.size(); }
  void note(int pass, const Line &i, string kind = "replace", int into = -1) {
    im.edits.push_back({pass, i.origin, into, std::move(kind)});
  }
  void drop(int pass, Line &i, int into = -1) {
    note(pass, i, into < 0 ? "delete" : "merge", into);
    i.word = 0;
  }
  void compact() {
    vector<string> labels;
    int n = 0;
    for (int j = 0; j < size(); ++j) {
      auto &x = code[j];
      if (!x.word) {
        labels.insert(labels.end(), x.labels.begin(), x.labels.end());
        continue;
      }
      if (!labels.empty()) {
        x.labels.insert(x.labels.begin(), labels.begin(), labels.end());
        labels.clear();
      }
      if (j != n)
        code[n] = std::move(x);
      ++n;
    }
    code.resize(n);
    if (!labels.empty())
      throw std::logic_error("orphan machine label");
  }
  void leaves() {
    int start = 0;
    for (auto &f : im.layouts) {
      if (f.fn < 0 || f.bytes > 2032 || p.functions[f.fn].params.size() > 8)
        continue;
      if (std::any_of(ir.begin() + f.begin, ir.begin() + f.end,
                      [](auto &x) { return x.op == "Call"; }))
        continue;
      int top = f.outgoing + 4 * f.spillCount;
      for (auto [slot, at] : f.arrays)
        top = std::max(top, at + 4 * (p.symbols[slot].length + 1));
      int old = f.bytes;
      f.slim = true;
      f.saved.erase(1);
      f.saved.erase(8);
      f.bytes = (top + 4 * (int)f.saved.size() + 15) & ~15;
      // Locate only the selector's prologue/epilogue instructions. Stack
      // arguments use FP and large offsets use t6, both excluded above.
      while (start < size() && code[start].ir < f.begin)
        ++start;
      for (int j = start; j < size() && code[j].ir < f.end; ++j) {
        auto &x = code[j];
        auto &kind = ir[x.ir].op;
        bool pro = kind == "Func";
        if (!pro && kind != "Ret" && kind != "RetVoid")
          continue;
        if (a(x) != 2)
          continue;
        if (op(x) == 19 && rd(x) == 8 && pro) {
          drop(Leaf, x);
          continue;
        }
        if (op(x) == 19 && rd(x) == 2) {
          if (!f.bytes)
            drop(Leaf, x);
          else if (f.bytes != old) {
            typeI(x, "addi", 0, 2, 2, pro ? -f.bytes : f.bytes);
            note(Leaf, x);
          }
          continue;
        }
        if (op(x) != (pro ? 35 : 3))
          continue;
        int r = pro ? b(x) : rd(x);
        if (r == 1 || r == 8) {
          drop(Leaf, x);
          continue;
        }
        if (!f.saved.contains(r))
          continue;
        int at = offset(x) + f.bytes - old + 8;
        if (at == offset(x))
          continue;
        x.word =
            pro ? (35u | (2 << 12) | (2 << 15) | (r << 20) | ((at & 31) << 7) |
                   (Word(at >> 5) << 25))
                : (3u | (r << 7) | (2 << 12) | (2 << 15) | (Word(at) << 20));
        x.text = string(pro ? "sw " : "lw ") + abi[r] + ", " + to_string(at) +
                 "(sp)";
        note(Leaf, x);
      }
    }
    compact();
  }
  void immediates() {
    Flow flow(code);
    for (int j = 1; j < size(); j++) {
      auto &x = code[j - 1], &y = code[j];
      if (!constant(x) || !y.labels.empty() || !rd(x))
        continue;
      int r = rd(x), v = imm(x), d = written(y);
      if (!d || (r != d && (flow.liveOut[j] & bit(r))))
        continue;
      if (move(y) && a(y) == r)
        typeI(y, "addi", 0, d, 0, v);
      else if (op(y) == 51 && a(y) != b(y)) {
        int f = fun(y), hi = y.word >> 25;
        if (!hi && (f == 0 || f == 4) && (a(y) == r || b(y) == r))
          typeI(y, f ? "xori" : "addi", f, d, a(y) == r ? b(y) : a(y), v);
        else if (!hi && f == 2 && b(y) == r)
          typeI(y, "slti", 2, d, a(y), v);
        else if (hi == 32 && f == 0 && b(y) == r && v != -2048)
          typeI(y, "addi", 0, d, a(y), -v);
        else
          continue;
      } else
        continue;
      note(Immediate, y);
      drop(Immediate, x, y.origin);
    }
    compact();
  }
  void copies() {
    Flow flow(code);
    for (int j = 1; j < size(); j++) {
      auto &x = code[j - 1], &y = code[j];
      if (!move(y) || !y.labels.empty() || !rd(y) || !a(y) ||
          written(x) != a(y) || barrier(x) || (flow.liveOut[j] & bit(a(y))))
        continue;
      // The original value dies at the copy. Retarget its single producer.
      x.word = (x.word & ~(31u << 7)) | (rd(y) << 7);
      auto pos = x.text.find(' ') + 1;
      x.text.replace(pos, x.text.find(',', pos) - pos, abi[rd(y)]);
      note(Coalesce, x);
      drop(Coalesce, y, x.origin);
    }
    compact();
  }
  void fuse() {
    Flow flow(code);
    for (int j = 1; j < size(); ++j) {
      auto &br = code[j], &x = code[j - 1];
      if (!branch(br) || fun(br) != 0 || b(br) || !br.labels.empty() ||
          !a(br) || written(x) != a(br) || (flow.liveOut[j] & bit(a(br))))
        continue;
      int r = a(br);
      auto combine = [&](int f, int lhs, int rhs) {
        conditional(br, f, lhs, rhs, br.target);
        note(Fusion, br);
        drop(Fusion, x, br.origin);
      };
      if (op(x) == 51 && fun(x) == 2 && !(x.word >> 25))
        combine(5, a(x), b(x));
      else if (op(x) == 19 && fun(x) == 2 && a(x) != 31 &&
               !(flow.liveOut[j] & bit(31))) {
        int src = a(x), v = imm(x);
        if (!v)
          combine(5, src, 0);
        else if (im.options.mask & Hoist) {
          // Expose a compare bound in a scratch register for loop hoisting.
          typeI(x, "addi", 0, 31, 0, v);
          conditional(br, 5, src, 31, br.target);
          note(Fusion, x);
          note(Fusion, br);
        }
      } else if (j >= 2 && x.labels.empty()) {
        auto &cmp = code[j - 2];
        if (op(cmp) != 51 || rd(cmp) != r || cmp.word >> 25)
          continue;
        if (fun(cmp) == 2 && op(x) == 19 && fun(x) == 4 && a(x) == r &&
            imm(x) == 1)
          combine(4, a(cmp), b(cmp));
        else if (fun(cmp) == 4 && op(x) == 19 && fun(x) == 3 && a(x) == r &&
                 imm(x) == 1)
          combine(1, a(cmp), b(cmp));
        else if (fun(cmp) == 4 && op(x) == 51 && fun(x) == 3 && !a(x) &&
                 b(x) == r)
          combine(0, a(cmp), b(cmp));
        else
          continue;
        drop(Fusion, cmp, br.origin);
      }
    }
    compact();
  }
  void memory(bool stores) {
    using Key = std::pair<int, int>;
    std::map<Key, int> known;
    for (int j = 0; j < size(); ++j) {
      auto &x = code[j];
      if (!x.labels.empty() || barrier(x) || written(x) == 2 ||
          written(x) == 27)
        known.clear();
      bool load = op(x) == 3, store = op(x) == 35;
      if (!load && !store) {
        if (!stores && written(x))
          std::erase_if(known, [&](auto &v) { return v.second == written(x); });
        continue;
      }
      // Only fixed offsets from sp or the data base have an unambiguous
      // address. Array pointers, expanded addresses and calls are barriers.
      if (a(x) != 2 && a(x) != 27) {
        known.clear();
        continue;
      }
      Key key{a(x), offset(x)};
      if (stores) {
        if (load)
          known.erase(key);
        else {
          if (known.contains(key))
            drop(Store, code[known[key]]);
          known[key] = j;
        }
      } else if (store)
        known[key] = b(x);
      else {
        int dest = rd(x);
        if (known.contains(key)) {
          if (known[key] == dest) {
            drop(Reload, x);
            continue;
          }
          typeI(x, "addi", 0, dest, known[key], 0);
          note(Reload, x);
        }
        std::erase_if(known, [&](auto &v) { return v.second == dest; });
        known[key] = dest;
      }
    }
    compact();
  }
  void hoist() {
    Flow flow(code);
    vector<std::pair<int, int>> schedule;
    int previous = -1;
    for (int tail = 0; tail < size(); ++tail) {
      int head = flow.target[tail];
      if (head <= previous || head >= tail || !jump(code[tail]))
        continue;
      bool ok = true;
      for (int j = 0; j < size(); ++j) {
        int to = flow.target[j];
        if ((j < head || j > tail) && to >= head && to <= tail) {
          ok = false;
          break;
        }
      }
      if (!ok)
        continue;
      int count[32] = {};
      for (int j = head; j <= tail; ++j) {
        auto &x = code[j];
        if ((op(x) == 111 && rd(x)) || op(x) == 103 ||
            (flow.target[j] == head && j != tail))
          ok = false;
        ++count[written(x)];
      }
      if (!ok)
        continue;
      for (int j = head; j < tail; ++j) {
        auto &x = code[j];
        int d = written(x);
        if (op(x) != 19 || fun(x) != 0 || !d || count[d] != 1 ||
            (a(x) && count[a(x)]) || (flow.liveIn[head] & bit(d)) ||
            (j != head && !x.labels.empty()))
          continue;
        if (d != 5 && d != 6 && d != 7 && d < 28)
          continue;
        schedule.emplace_back(head, j);
        note(Hoist, x, "move");
        previous = tail;
      }
    }
    // Insert before the header label. The latch must skip the preheader.
    for (auto it = schedule.rbegin(); it != schedule.rend(); ++it) {
      auto [head, j] = *it;
      auto labels = std::move(code[j].labels);
      Line x = std::move(code[j]);
      x.labels.clear();
      code.erase(code.begin() + j);
      code[j].labels.insert(code[j].labels.begin(), labels.begin(),
                            labels.end());
      code.insert(code.begin() + head, std::move(x));
      for (auto prev = it + 1; prev != schedule.rend() && prev->first == head;
           ++prev)
        ++prev->second;
    }
  }
  void thread() {
    Flow f(code, false);
    for (int j = 0; j < size(); ++j) {
      auto &x = code[j];
      if (!branch(x) && !jump(x))
        continue;
      int to = f.target[j];
      std::set<int> visited;
      while (jump(code[to]) && visited.insert(to).second)
        to = f.target[to];
      if (jump(code[to]) || visited.empty() ||
          (branch(x) && (to - j > 1023 || to - j < -1024)))
        continue;
      auto dest = code[to].labels.front();
      x.target = dest;
      x.text.replace(x.text.rfind(' ') + 1, string::npos, dest);
      note(Thread, x);
    }
  }
  void fallthrough() {
    Flow f(code, false);
    for (int j = 0; j + 2 < size(); ++j) {
      auto &x = code[j], &y = code[j + 1], &z = code[j + 2];
      if (!branch(x) || !jump(y) || !y.labels.empty())
        continue;
      int to = f.target[j], yes = f.target[j + 1];
      if (jump(z) && (to == j + 2 || to == f.target[j + 2]) &&
          f.refs[j + 2] == int(to == j + 2) &&
          (yes == j + 3 || f.target[j + 2] == j + 3)) {
        bool invert = yes != j + 3;
        int dest = invert ? yes : f.target[j + 2];
        if (dest - j > 1023 || dest - j < -1024)
          continue;
        conditional(x, fun(x) ^ int(invert), a(x), b(x),
                    invert ? y.target : z.target);
        note(Fallthrough, x);
        drop(Fallthrough, y);
        drop(Fallthrough, z);
      } else if (to == j + 2 && yes - j <= 1023 && yes - j >= -1024) {
        conditional(x, fun(x) ^ 1, a(x), b(x), y.target);
        note(Fallthrough, x);
        drop(Fallthrough, y);
      }
    }
    compact();
    Flow next(code, false);
    for (int j = 0; j < size(); ++j)
      if (jump(code[j]) && next.target[j] == j + 1)
        drop(Fallthrough, code[j]);
    compact();
  }
  void run() {
    int mask = im.options.mask;
    if (mask & Leaf)
      leaves();
    if (mask & Immediate)
      immediates();
    if (mask & Reload)
      memory(false);
    if (mask & Store)
      memory(true);
    if (mask & Coalesce)
      copies();
    if (mask & Fusion)
      fuse();
    if (mask & Hoist)
      hoist();
    if (mask & Thread)
      thread();
    if (mask & Fallthrough)
      fallthrough();
  }
};
} // namespace
void optimizeMachine(Image &im, const Program &p, const vector<IR> &ir) {
  Machine{im, im.code, ir, p}.run();
}
} // namespace minic::rv

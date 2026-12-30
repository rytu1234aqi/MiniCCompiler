#include "minic.hpp"
#include <algorithm>
#include <charconv>
#include <map>
#include <numeric>
namespace minic {
namespace {
// Bounded edit distance with adjacent transpositions for common typos.
int distance(const string &a, const string &b, int limit) {
  if (std::abs((int)a.size() - (int)b.size()) > limit)
    return limit + 1;
  vector<int> prev(b.size() + 1), older(prev), cur(prev);
  std::iota(prev.begin(), prev.end(), 0);
  for (int i = 1; i <= (int)a.size(); ++i) {
    cur[0] = i;
    int least = i;
    for (int j = 1; j <= (int)b.size(); ++j) {
      cur[j] = std::min(
          {prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1])});
      if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1])
        cur[j] = std::min(cur[j], older[j - 2] + 1);
      least = std::min(least, cur[j]);
    }
    if (least > limit)
      return limit + 1;
    older.swap(prev);
    prev.swap(cur);
  }
  return prev.back();
}
struct Checker {
  Program &p;
  vector<std::map<string, int>> scopes{{}};
  int scope = 0, last = 0, loops = 0;
  int fn = -1;
  std::map<string, int> functions;
  void run() {
    p.note("scope", p.ast.pos, "全局", 0);
    Node *main = nullptr;
    for (auto &n : p.ast.children) {
      if (n.kind == "Main") {
        if (main || n.type != "int" || n.children.size() != 1)
          error(n, "入口只能定义一次，签名为 int main()", "S310");
        main = &n;
      }
      if (n.kind != "Function")
        continue;
      n.fn = (int)p.functions.size();
      if (!functions.emplace(n.text, n.fn).second)
        error(n, "重复定义函数 '" + n.text + "'", "S310");
      Function f{n.text, n.type, n.namePos};
      for (auto &arg : n.children)
        if (arg.kind == "Param")
          f.types.push_back(arg.type + (arg.length ? "[]" : ""));
      if (f.types.size() > 64)
        error(n, "函数参数上限为 64 个", "S311");
      p.functions.push_back(std::move(f));
      p.note("signature", n.namePos, n.text, n.fn);
    }
    for (auto &n : p.ast.children) {
      if (n.kind == "Function" || n.kind == "Main")
        continue;
      if (main && n.kind != "Declarations" && n.kind != "Empty")
        error(n, "存在 main 时，请将可执行语句放入函数体", "S310");
      visit(n);
    }
    for (auto &n : p.ast.children) {
      if (n.kind != "Function")
        continue;
      fn = n.fn;
      scope = ++last;
      ++p.profile.scopes;
      scopes.emplace_back();
      p.note("scope", n.namePos, n.text, scope);
      for (auto &arg : n.children) {
        if (arg.kind == "Param") {
          visit(arg);
          p.functions[fn].params.push_back(arg.slot);
        } else {
          for (auto &x : arg.children)
            visit(x);
        }
      }
      scopes.pop_back();
      p.note("pop", n.pos, n.text, scope);
      scope = 0;
      fn = -1;
    }
    if (main) {
      p.note("scope", main->namePos, "main", 0);
      ++p.profile.scopes;
      scopes.emplace_back();
      for (auto &x : main->children.back().children)
        visit(x);
      scopes.pop_back();
      p.note("pop", main->pos, "main", 0);
    }
    p.note("pop", p.ast.pos, "全局", 0);
  }
  void error(const Node &n, string message, string code = "S303") {
    p.errors.emplace_back("semantic", message, n.pos, code);
  }
  void require(const Node &n, string type) {
    if (!type.empty() && !n.type.empty() && n.type != type)
      error(n, "类型不匹配，需要 " + type + "，实际为 " + n.type);
  }
  void resolve(Node &n) {
    for (auto i = scopes.rbegin(); i != scopes.rend(); ++i) {
      auto found = i->find(n.text);
      if (found != i->end()) {
        n.slot = found->second;
        p.note("resolve", n.namePos, n.text, n.slot);
        n.type = p.symbols[n.slot].type;
        if (p.symbols[n.slot].length)
          n.type += "[]";
        return;
      }
    }
    int limit = n.text.size() >= 5 ? 2 : 1, best = limit + 1;
    string suggestion;
    if (n.text.size() > 1)
      for (auto i = scopes.rbegin(); i != scopes.rend(); ++i)
        for (const auto &[name, slot] : *i) {
          int d = distance(n.text, name, limit);
          if (d < best) {
            best = d;
            suggestion = name;
          } else if (d == best && name != suggestion)
            suggestion.clear();
        }
    string message = "未声明的变量 '" + n.text + "'";
    if (!suggestion.empty())
      message += "，你是否想写 '" + suggestion + "'？";
    p.errors.emplace_back("semantic", message, n.namePos, "S301", suggestion);
  }
  void nested(Node &n) {
    int prev = scope;
    scope = ++last;
    ++p.profile.scopes;
    scopes.emplace_back();
    p.note("scope", n.pos, n.kind, scope);
    if (n.kind == "Block") {
      for (auto &child : n.children)
        visit(child);
    } else
      visit(n);
    scopes.pop_back();
    p.note("pop", n.pos, n.kind, scope);
    scope = prev;
  }
  void visit(Node &n) {
    if (p.errors.size() >= 32)
      throw Error{"semantic", "错误过多，停止分析", n.pos, "S399"};
    auto &c = n.children;
    const auto &k = n.kind;
    if (k == "Call") {
      for (auto &arg : c)
        visit(arg);
      if (!functions.contains(n.text)) {
        error(n, "未定义的函数 '" + n.text + "'", "S313");
        return;
      }
      for (auto &s : scopes)
        if (s.contains(n.text)) {
          error(n, "变量 '" + n.text + "' 不能作为函数调用", "S313");
          return;
        }
      n.fn = functions.at(n.text);
      auto &f = p.functions[n.fn];
      n.type = f.type;
      if (c.size() != f.types.size())
        error(n,
              "函数 '" + n.text + "' 需要 " + std::to_string(f.types.size()) +
                  " 个参数，实际为 " + std::to_string(c.size()),
              "S311");
      else
        for (size_t i = 0; i < c.size(); i++)
          require(c[i], f.types[i]);
      return;
    }
    if (k == "Block") {
      nested(n);
      return;
    }
    if (k == "Break" || k == "Continue") {
      if (!loops)
        error(n, n.text + " 只能用于循环体内", "S305");
      return;
    }
    if (k == "For") {
      // The initializer is visible in the condition, update and body only.
      int prev = scope;
      scope = ++last;
      ++p.profile.scopes;
      scopes.emplace_back();
      p.note("scope", n.pos, "for", scope);
      visit(c[0]);
      visit(c[1]);
      require(c[1], "bool");
      visit(c[2]);
      ++loops;
      nested(c[3]);
      --loops;
      scopes.pop_back();
      p.note("pop", n.pos, n.kind, scope);
      scope = prev;
      return;
    }
    if (k == "If" || k == "While") {
      visit(c[0]);
      require(c[0], "bool");
      if (k == "While")
        ++loops;
      for (size_t i = 1; i < c.size(); ++i)
        nested(c[i]);
      if (k == "While")
        --loops;
      return;
    }
    for (auto &child : c)
      visit(child);
    if (k == "Decl" || k == "Param") {
      if (scopes.size() == 1 && functions.contains(n.text))
        error(n, "全局变量与函数重名 '" + n.text + "'", "S310");
      if (scopes.back().contains(n.text)) {
        auto first = p.symbols[scopes.back().at(n.text)].pos;
        auto &e =
            p.errors.emplace_back("semantic",
                                  "重复声明 '" + n.text + "'，首次声明在第 " +
                                      std::to_string(first.line) + " 行第 " +
                                      std::to_string(first.col) + " 列",
                                  n.namePos, "S302");
        e.related = first;
        e.hasRelated = true;
        return;
      }
      if (n.length > 0 && (int)c.size() > n.length)
        error(n, "初始值个数超过数组长度", "S314");
      for (auto it = scopes.rbegin() + 1; it != scopes.rend(); ++it)
        if (it->contains(n.text)) {
          auto &w = p.warnings.emplace_back(
              "semantic", "局部声明遮蔽外层变量 '" + n.text + "'", n.namePos,
              "W603");
          w.related = p.symbols[it->at(n.text)].pos;
          w.hasRelated = true;
          break;
        }
      for (auto &x : c)
        require(x, n.type);
      n.slot = (int)p.names.size();
      scopes.back()[n.text] = n.slot;
      p.symbols.push_back(
          {n.text, n.type, scope, n.slot, n.namePos, n.length, fn});
      p.note("declare", n.namePos, n.text, n.slot);
      p.owners.push_back(fn);
      p.names.push_back(n.text +
                        (scope ? "@" + std::to_string(scope)
                         : scopes.size() > 1 && scopes.front().contains(n.text)
                             ? "@main"
                             : ""));
    } else if (k == "Index") {
      resolve(n);
      require(c[0], "int");
      if (n.type.ends_with("[]"))
        n.type.resize(n.type.size() - 2);
      else if (n.slot >= 0)
        error(n, "下标只能用于数组", "S315");
    } else if (k == "IndexAssign") {
      n.slot = c[0].slot;
      n.type = c[0].type;
      require(c[1], n.type);
      if (n.text != "=")
        require(c[0], "int");
    } else if (k == "Assign" || k == "Name") {
      resolve(n);
      if (k == "Assign" && n.type.ends_with("[]"))
        error(n, "请通过下标写入数组元素", "S315");
      else if (k == "Assign")
        require(c[0], n.type);
    } else if (k == "Compound" || k == "Prefix" || k == "Postfix") {
      for (auto &child : c)
        require(child, "int");
      n.slot = c[0].slot;
      n.type = "int";
    } else if (k == "Bool")
      n.type = "bool";
    else if (k == "Int") {
      Int v;
      if (std::from_chars(n.text.data(), n.text.data() + n.text.size(), v).ec !=
          std::errc{})
        error(n, "整数超出 int32 范围", "S304");
      n.type = "int";
    } else if (k == "Unary") {
      n.type = n.text == "!" ? "bool" : "int";
      require(c[0], n.type);
    } else if (k == "Binary") {
      auto op = n.text;
      bool logic = op == "&&" || op == "||";
      if ((op == "==" || op == "!=") &&
          (c[0].type.ends_with("[]") || c[0].type == "void"))
        error(n, "比较运算需要标量值");
      else if (op == "==" || op == "!=")
        require(c[1], c[0].type);
      else
        for (auto &x : c)
          require(x, logic ? "bool" : "int");
      n.type = op == "+" || op == "-" || op == "*" || op == "/" || op == "%"
                   ? "int"
                   : "bool";
    } else if (k == "Print") {
      if (c[0].type == "void" || c[0].type.ends_with("[]"))
        error(n, "print 需要 int 或 bool 值", "S315");
    } else if (k == "Return") {
      string type = fn < 0 ? "int" : p.functions[fn].type;
      if (type == "void") {
        if (!c.empty())
          error(n, "void 函数只能使用 return 退出", "S312");
      } else if (c.empty())
        error(n, "return 缺少 " + type + " 返回值", "S312");
      else
        require(c[0], type);
    }
  }
};
} // namespace
void check(Program &p) { Checker{p}.run(); }
} // namespace minic

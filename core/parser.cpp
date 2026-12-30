#include "minic.hpp"
#include <charconv>
#include <map>
namespace minic {
namespace {
Range span(Range a, Range b) { return {a.line, a.col, b.endLine, b.endCol}; }
struct Parser {
  Program &p;
  size_t i = 0;
  int depth = 0;
  struct Guard {
    int &n;
    Guard(int &d, Range pos) : n(d) {
      if (++n > 100)
        throw Error{"parser", "嵌套过深", pos};
    }
    ~Guard() { --n; }
  };
  const Token &cur() { return p.tokens[i]; }
  bool at(string text) { return cur().text == text; }
  bool eat(string text) {
    if (!at(text))
      return false;
    ++i;
    return true;
  }
  Token need(string text) {
    if (text == ";" && !at(";") && i > 0) {
      auto end = p.tokens[i - 1].pos;
      Range atEnd{end.endLine, end.endCol, end.endLine, end.endCol};
      if (p.errors.size() >= 16)
        throw Error{"parser", "错误过多，停止分析", atEnd, "P299"};
      p.errors.emplace_back("parser", "缺少 ';'", atEnd, "P201", ";");
      return {"DELIM", ";", atEnd};
    }
    if (!eat(text))
      throw Error{"parser", "缺少 '" + text + "'", cur().pos, "P202"};
    return p.tokens[i - 1];
  }
  Token identifier() {
    if (cur().kind != "IDENT")
      throw Error{"parser", "需要变量名", cur().pos, "P203"};
    return p.tokens[i++];
  }
  int nesting = 0;
  void built(Node &n) {
    if (!p.teaching || n.built >= 0)
      return;
    for (auto &c : n.children)
      built(c);
    n.built = (int)p.events.size();
    p.note("node", n.pos, n.kind);
  }
  template <class F> Node descend(const char *name, F read) {
    if (!p.teaching)
      return read();
    p.note("enter", cur().pos, name, ++nesting);
    try {
      auto n = read();
      built(n);
      p.note("leave", n.pos, name, nesting--);
      return n;
    } catch (...) {
      p.note("leave", cur().pos, name, nesting--);
      throw;
    }
  }
  Node name(Token t) {
    Node n{"Name", t.text, t.pos};
    n.namePos = t.pos;
    return n;
  }
  Node access(Token id) {
    return descend("access", [&] { return parse_access(id); });
  }
  Node parse_access(Token id) {
    auto n = name(id);
    if (eat("[")) {
      n.kind = "Index";
      n.children.push_back(expr());
      n.pos = span(id.pos, need("]").pos);
    }
    return n;
  }
  Node call(Token id) {
    return descend("call", [&] { return parse_call(id); });
  }
  Node parse_call(Token id) {
    Node n{"Call", id.text, id.pos};
    n.namePos = id.pos;
    need("(");
    if (!at(")"))
      do {
        n.children.push_back(expr());
      } while (eat(","));
    n.pos = span(id.pos, need(")").pos);
    return n;
  }
  Node update(Node id, Token op, bool prefix) {
    return {prefix ? "Prefix" : "Postfix",
            op.text,
            prefix ? span(op.pos, id.pos) : span(id.pos, op.pos),
            {std::move(id)}};
  }
  Node primary() {
    return descend("primary", [&] { return parse_primary(); });
  }
  Node parse_primary() {
    Guard guard(depth, cur().pos);
    auto t = cur();
    if (eat("++") || eat("--"))
      return update(access(identifier()), t, true);
    if (eat("(")) {
      auto x = expr();
      x.pos = span(t.pos, need(")").pos);
      return x;
    }
    if (eat("!") || eat("-") || eat("+")) {
      Node n{"Unary", t.text, t.pos};
      n.children.push_back(primary());
      n.pos = span(t.pos, n.children[0].pos);
      return n;
    }
    if (t.kind == "IDENT" || t.kind == "INT" || t.kind == "BOOL") {
      ++i;
      if (t.kind == "IDENT") {
        if (at("("))
          return call(t);
        auto x = access(t);
        if (at("++") || at("--"))
          return update(std::move(x), p.tokens[i++], false);
        return x;
      }
      return {t.kind == "BOOL" ? "Bool" : "Int", t.text, t.pos};
    }
    throw Error{"parser", "需要表达式", t.pos, "P204"};
  }
  // Higher precedence binds first. Raising min on the right gives left
  // associativity.
  Node expr(int min = 1) {
    return descend("expr", [&] { return parse_expr(min); });
  }
  Node parse_expr(int min) {
    static const std::map<string, int> precedence = {
        {"||", 1}, {"&&", 2}, {"==", 3}, {"!=", 3}, {"<", 4},
        {"<=", 4}, {">", 4},  {">=", 4}, {"+", 5},  {"-", 5},
        {"*", 6},  {"/", 6},  {"%", 6}};
    Node lhs = primary();
    int length = 0;
    while (true) {
      auto it = precedence.find(cur().text);
      if (it == precedence.end() || it->second < min)
        break;
      if (++length > 128)
        throw Error{"parser", "表达式过长", cur().pos};
      auto op = p.tokens[i++];
      auto rhs = expr(it->second + 1);
      Node binary{"Binary", op.text, span(lhs.pos, rhs.pos)};
      binary.children.push_back(std::move(lhs));
      binary.children.push_back(std::move(rhs));
      built(binary);
      lhs = std::move(binary);
    }
    return lhs;
  }
  Node function() {
    return descend("function", [&] { return parse_function(); });
  }
  Node parse_function() {
    auto type = p.tokens[i++];
    auto id = identifier();
    Node f{id.text == "main" ? "Main" : "Function",
           id.text,
           type.pos,
           {},
           type.text};
    f.namePos = id.pos;
    need("(");
    if (!eat("void") && !at(")"))
      do {
        auto t = cur();
        if (!eat("int") && !eat("bool"))
          throw Error{"parser", "参数需要 int 或 bool 类型", t.pos, "P205"};
        auto arg = identifier();
        Node param{"Param", arg.text, span(t.pos, arg.pos), {}, t.text};
        param.namePos = arg.pos;
        if (eat("[")) {
          param.pos = span(t.pos, need("]").pos);
          param.length = -1;
        }
        built(param);
        f.children.push_back(std::move(param));
      } while (eat(","));
    need(")");
    f.children.push_back(statements(false));
    f.pos = span(type.pos, f.children.back().pos);
    return f;
  }
  Node statements(bool root) {
    return descend("statements", [&] { return parse_statements(root); });
  }
  Node parse_statements(bool root) {
    Node n{root ? "Program" : "Block", "", cur().pos};
    if (!root)
      need("{");
    while (cur().kind != "EOF" && !(at("}") && !root)) {
      auto start = i;
      try {
        if (root && (at("int") || at("bool") || at("void")) &&
            p.tokens[i + 1].kind == "IDENT" && p.tokens[i + 2].text == "(")
          n.children.push_back(function());
        else
          n.children.push_back(statement());
      } catch (const Error &e) {
        p.errors.push_back(e);
        if (p.errors.size() >= 16)
          throw Error{"parser", "错误过多，停止分析", cur().pos};
        if (i == start)
          ++i;
        while (cur().kind != "EOF" && !at("}") && !at("int") && !at("bool") &&
               !at("while") && !at("if") && !at("for") && !at("return") &&
               !at("break") && !at("continue") && !at("print") &&
               cur().kind != "IDENT") {
          if (eat(";"))
            break;
          ++i;
        }
      }
    }
    n.pos = span(n.pos, root ? cur().pos : need("}").pos);
    return n;
  }
  // An update or assignment without its delimiter, shared by for headers.
  Node action() {
    return descend("action", [&] { return parse_action(); });
  }
  Node parse_action() {
    if (at("++") || at("--"))
      return primary();
    auto id = identifier();
    if (at("(")) {
      auto x = call(id);
      return {"Discard", "", x.pos, {std::move(x)}};
    }
    auto target = access(id);
    auto op = cur();
    if (eat("++") || eat("--"))
      return update(std::move(target), op, false);
    bool compound =
        eat("+=") || eat("-=") || eat("*=") || eat("/=") || eat("%=");
    if (!compound)
      need("=");
    Node n{compound ? "Compound" : "Assign", compound ? op.text : id.text,
           id.pos};
    n.namePos = id.pos;
    if (target.kind == "Index") {
      n.kind = "IndexAssign";
      n.text = op.text;
    }
    if (compound || target.kind == "Index")
      n.children.push_back(std::move(target));
    n.children.push_back(expr());
    n.pos = span(id.pos, n.children.back().pos);
    return n;
  }
  Node statement() {
    return descend("statement", [&] { return parse_statement(); });
  }
  Node parse_statement() {
    Guard guard(depth, cur().pos);
    auto t = cur();
    if (at("{"))
      return statements(false);
    if (eat("break") || eat("continue"))
      return {t.text == "break" ? "Break" : "Continue", t.text,
              span(t.pos, need(";").pos)};
    if (eat("print")) {
      need("(");
      Node n{"Print", "print", t.pos};
      n.children.push_back(expr());
      need(")");
      n.pos = span(t.pos, need(";").pos);
      return n;
    }
    if (eat("for")) {
      need("(");
      Node n{"For", "", t.pos};
      if (at("int") || at("bool") || at(";"))
        n.children.push_back(statement());
      else {
        n.children.push_back(action());
        need(";");
      }
      n.children.push_back(at(";") ? Node{"Bool", "true", cur().pos} : expr());
      need(";");
      n.children.push_back(at(")") ? Node{"Empty", "", cur().pos} : action());
      need(")");
      n.children.push_back(statement());
      n.pos = span(t.pos, n.children.back().pos);
      return n;
    }
    if (eat("if") || eat("while")) {
      need("(");
      Node n{t.text == "if" ? "If" : "While", "", t.pos};
      n.children.push_back(expr());
      need(")");
      n.children.push_back(statement());
      if (t.text == "if" && eat("else"))
        n.children.push_back(statement());
      n.pos = span(t.pos, n.children.back().pos);
      return n;
    }
    if (eat("int") || eat("bool")) {
      Node group{"Declarations", t.text, t.pos};
      do {
        auto id = identifier();
        Node n{"Decl", id.text, id.pos, {}, t.text};
        n.namePos = id.pos;
        if (eat("[")) {
          bool infer = at("]");
          if (!infer) {
            auto size = cur();
            if (size.kind != "INT")
              throw Error{"parser", "数组长度需要正整数字面量", size.pos,
                          "P206"};
            ++i;
            if (std::from_chars(size.text.data(),
                                size.text.data() + size.text.size(), n.length)
                        .ec != std::errc{} ||
                n.length < 1 || n.length > 1024)
              throw Error{"parser", "数组长度范围为 1 到 1024", size.pos,
                          "P206"};
          }
          need("]");
          if (eat("=")) {
            need("{");
            while (!at("}")) {
              n.children.push_back(expr());
              if (!eat(","))
                break;
            }
            need("}");
          }
          if (infer) {
            n.length = (int)n.children.size();
            if (!n.length || n.length > 1024)
              throw Error{"parser", "省略长度时需要 1 到 1024 个初始值", id.pos,
                          "P206"};
          }
        } else if (eat("="))
          n.children.push_back(expr());
        n.pos =
            span(group.children.empty() ? t.pos : id.pos, p.tokens[i - 1].pos);
        built(n);
        group.children.push_back(std::move(n));
      } while (eat(","));
      group.pos = span(t.pos, need(";").pos);
      group.children.back().pos = span(group.children.back().pos, group.pos);
      return group;
    }
    if (eat(";"))
      return {"Empty", "", t.pos};
    if (eat("return")) {
      Node n{"Return", "", t.pos};
      if (!at(";"))
        n.children.push_back(expr());
      n.pos = span(t.pos, need(";").pos);
      return n;
    }
    auto n = action();
    n.pos = span(n.pos, need(";").pos);
    return n;
  }
  void run() {
    p.ast = statements(true);
    if (p.ast.children.size() == 1) {
      auto &f = p.ast.children.front();
      if (f.kind == "Main" && f.type == "int" && f.children.size() == 1) {
        auto body = std::move(f.children.back());
        body.kind = "Program";
        p.ast = std::move(body);
      }
    }
  }
};
} // namespace
void parse(Program &p) {
  Parser{p}.run();
  if (p.teaching) {
    int id = 0;
    auto bind = [&](auto &&self, Node &n) -> void {
      if (n.built >= 0) {
        auto &e = p.events.at(n.built);
        e.arg = id;
        e.text = n.kind;
        e.pos = n.pos;
      }
      ++id;
      for (auto &c : n.children)
        self(self, c);
    };
    bind(bind, p.ast);
  }
}
} // namespace minic

#include "minic.hpp"
#include <cctype>
namespace minic {
void lex(std::string_view s, Program &p) {
  if (s.size() > 131072)
    throw Error{"lexer", "源码超过 128 KiB", {}};
  size_t i = s.starts_with("\xEF\xBB\xBF") ? 3 : 0;
  int line = 1, col = 1;
  auto peek = [&](size_t n = 0) { return i + n < s.size() ? s[i + n] : '\0'; };
  string state;
  auto take = [&]() {
    int l = line, b = col;
    unsigned char c = s[i++];
    if (c == '\n') {
      line++;
      col = 1;
    } else if ((c & 192) != 128)
      col += c >= 240 ? 2 : 1; // Monaco uses UTF-16 columns
    if (p.teaching && (c & 192) != 128)
      p.note("scan", {l, b, line, col}, state);
  };
  auto idStart = [](unsigned char c) { return std::isalpha(c) || c == '_'; };
  auto digit = [](unsigned char c) { return std::isdigit(c); };
  while (i < s.size()) {
    if (p.errors.size() >= 32)
      throw Error{
          "lexer", "错误过多，停止分析", {line, col, line, col}, "L199"};
    if (p.teaching)
      state = "空白";
    if (std::isspace((unsigned char)peek())) {
      take();
      continue;
    }
    size_t start = i;
    int l = line, c = col;
    auto range = [&]() { return Range{l, c, line, col}; };
    auto word = [&]() { return string(s.substr(start, i - start)); };
    auto add = [&](string kind) {
      p.tokens.push_back({kind, word(), range()});
      p.note("token", range(), kind, (int)p.tokens.size() - 1);
    };
    if (p.tokens.size() > 6000)
      throw Error{"lexer", "Token 数量超过限制", range()};
    if (peek() == '/' && peek(1) == '/') {
      if (p.teaching)
        state = "行注释";
      while (i < s.size() && peek() != '\n')
        take();
      continue;
    }
    if (peek() == '/' && peek(1) == '*') {
      if (p.teaching)
        state = "块注释";
      take();
      take();
      while (i < s.size() && !(peek() == '*' && peek(1) == '/'))
        take();
      if (i == s.size())
        throw Error{"lexer", "块注释缺少 */", range(), "L103"};
      take();
      take();
      continue;
    }
    if (idStart(peek())) {
      if (p.teaching)
        state = "标识符";
      do {
        take();
      } while (idStart(peek()) || digit(peek()));
      auto w = word();
      if (w.size() > 96) {
        p.errors.emplace_back("lexer", "标识符过长", range(), "L104");
        continue;
      }
      if (w == "true" || w == "false")
        add("BOOL");
      else if (w == "int" || w == "bool" || w == "while" || w == "if" ||
               w == "else" || w == "return" || w == "for" || w == "break" ||
               w == "continue" || w == "print" || w == "void")
        add("KW");
      else
        add("IDENT");
    } else if (digit(peek())) {
      if (p.teaching)
        state = "整数";
      do {
        take();
      } while (digit(peek()));
      if (idStart(peek())) {
        while (idStart(peek()) || digit(peek()))
          take();
        p.errors.emplace_back("lexer", "标识符不能以数字开头", range(), "L102");
        continue;
      }
      add("INT");
    } else {
      auto pair = s.substr(i, 2);
      if (p.teaching)
        state = "运算符";
      if (pair == "==" || pair == "!=" || pair == "<=" || pair == ">=" ||
          pair == "&&" || pair == "||" || pair == "++" || pair == "--" ||
          pair == "+=" || pair == "-=" || pair == "*=" || pair == "/=" ||
          pair == "%=") {
        take();
        take();
        add("OP");
      } else if (string("+-*/%<>=!").find(peek()) != string::npos) {
        take();
        add("OP");
      } else if (string("(){}[];,").find(peek()) != string::npos) {
        if (p.teaching)
          state = "分隔符";
        take();
        add("DELIM");
      } else {
        if (p.teaching)
          state = "非法字符";
        take();
        while (i < s.size() && ((unsigned char)peek() & 192) == 128)
          take();
        p.errors.emplace_back("lexer", "非法字符 " + word(), range(), "L101");
      }
    }
  }
  p.tokens.push_back({"EOF", "", {line, col, line, col}});
}
} // namespace minic

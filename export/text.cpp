#include "minic.hpp"
#include <sstream>
namespace minic {
static void tree(std::ostream &out, const Node &n, int depth) {
  out << string(depth * 2, ' ') << n.kind << " " << n.text;
  if (!n.type.empty())
    out << " : " << n.type;
  if (n.length)
    out << "[" << (n.length > 0 ? std::to_string(n.length) : "") << "]";
  out << "\n";
  for (auto &c : n.children)
    tree(out, c, depth + 1);
}
string report(const Program &p, const Execution *vm, const string &part) {
  std::ostringstream out;
  if (part == "tokens") {
    for (auto &t : p.tokens)
      if (t.kind != "EOF")
        out << t.pos.line << ":" << t.pos.col << "\t" << t.kind << "\t"
            << t.text << "\n";
  }
  if (part == "ast" && !p.ast.kind.empty())
    tree(out, p.ast, 0);
  if (part == "symbols") {
    out << "name\ttype\tscope\tslot\tline:col\n";
    for (auto &s : p.symbols)
      out << s.name << "\t" << s.type
          << (s.length
                  ? "[" + (s.length > 0 ? std::to_string(s.length) : "") + "]"
                  : "")
          << "\t" << s.scope << "\t" << s.slot << "\t" << s.pos.line << ":"
          << s.pos.col << "\n";
    for (auto &f : p.functions) {
      out << f.type << " " << f.name << "(";
      for (size_t i = 0; i < f.types.size(); i++)
        out << (i ? ", " : "") << f.types[i];
      out << ")\tPC " << f.entry << "\n";
    }
  }
  if (part == "semantic") {
    out << (p.errors.empty() ? "PASS" : "FAIL") << "\n";
    for (auto &e : p.errors)
      out << e.code << " " << e.stage << " " << e.pos.line << ":" << e.pos.col
          << " " << e.message << "\n";
  }
  if (part == "tac" || part == "optimized")
    for (auto &i : part == "tac" ? p.raw : p.optimized)
      out << tacText(i, p.names) << "\n";
  if (part == "target")
    for (size_t k = 0; k < p.code.size(); k++)
      out << k << "\t" << instructionText(p.code[k]) << "\n";
  if (part == "cfg") {
    out << "digraph CFG {\n";
    for (int k = 0; k < (int)p.before.size(); k++) {
      auto &b = p.before[k];
      out << "BB" << k << " [shape=box,label=\"BB" << k << "\\l";
      for (int i = b.begin; i < b.end; i++)
        out << tacText(p.raw[i], p.names) << "\\l";
      out << "\"];\n";
      for (size_t t = 0; t < b.next.size(); t++)
        out << "BB" << k << " -> BB" << b.next[t] << " [label=\""
            << (b.next.size() == 2 ? (t ? "false" : "true") : "") << "\"];\n";
    }
    out << "}\n";
  }
  if ((part == "stdout" || part == "result") && vm)
    for (auto &line : vm->output)
      out << line << "\n";
  if (part == "result" && vm) {
    if (!vm->error.empty())
      out << vm->errorCode << " runtime " << vm->pos.line << ":" << vm->pos.col
          << " " << vm->error << "\n";
    else
      for (auto &s : p.symbols)
        if (!s.scope) {
          auto show = [&](Int v) {
            return s.type == "bool" ? (v ? "true" : "false")
                                    : std::to_string(v);
          };
          out << p.names[s.slot] << " = ";
          if (s.length) {
            out << "[";
            for (int i = 0; i < s.length; i++)
              out << (i ? ", " : "") << show(vm->arrays[s.slot][i]);
            out << "]";
          } else
            out << show(vm->memory[s.slot]);
          out << "\n";
        }
    if (vm->calls)
      out << "calls = " << vm->calls << ", max depth = " << vm->depth << "\n";
    out << "steps = " << vm->steps << "\n";
  }
  return out.str();
}
} // namespace minic

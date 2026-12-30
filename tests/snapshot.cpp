#include "minic.hpp"
#include <fstream>
#include <iostream>
#include <sstream>
using namespace minic;
int main(int argc, char **argv) {
  if (argc != 2)
    return 2;
  auto p = compile("int x=2+3*4;");
  auto r = execute(p);
  string actual;
  for (string part : {"tokens", "ast", "symbols", "semantic", "tac",
                      "optimized", "target", "result"})
    actual += "[" + part + "]\n" + report(p, &r, part);
  std::ifstream expected(argv[1]);
  std::istringstream got(actual);
  string a, b;
  int line = 0;
  while (std::getline(got, a)) {
    ++line;
    while (a.ends_with(' '))
      a.pop_back();
    if (!std::getline(expected, b))
      return 1;
    if (b.ends_with('\r'))
      b.pop_back();
    if (a != b) {
      std::cerr << line << " expected " << b << " got " << a << "\n";
      return 1;
    }
  }
  return std::getline(expected, b) ? 1 : 0;
}

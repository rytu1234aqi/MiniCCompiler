#include "machine.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <numbers>
#include <raylib.h>
#include <string_view>

namespace fs = std::filesystem;
using minic::Int;
using Args = std::span<const Int>;
using namespace std::chrono;

namespace {
// Bodies only provide the front end with typed signatures. All declared
// imports must be bound before the first tick. O0 preserves every CALL.
struct Signature {
  std::string_view name, declaration;
};
#define MC(type, name, ...) {#name, #type " " #name "(" #__VA_ARGS__ ")"},
constexpr Signature api[] = {
#include "api.def"
};
#undef MC

struct Host {
  bool test = false;
  bool toggles[128]{};
  int clocks[2][7]{};
  int draws = 0;
  void sample() {
    draws = 0;
    auto now = floor<milliseconds>(system_clock::now());
    auto whole = floor<seconds>(now);
    auto t = system_clock::to_time_t(whole);
    for (int n : {0, 1}) {
      const auto *date = n ? std::gmtime(&t) : std::localtime(&t);
      if (!date)
        throw std::runtime_error("system clock unavailable");
      auto tm = *date;
      int *p = clocks[n];
      p[0] = tm.tm_hour;
      p[1] = tm.tm_min;
      p[2] = tm.tm_sec;
      p[3] = int((now - whole).count());
      p[4] = tm.tm_year + 1900;
      p[5] = tm.tm_mon + 1;
      p[6] = tm.tm_mday;
    }
  }
  static Color color(Int c) { return GetColor((uint32_t(c) << 8) | 255u); }
  static Int bounded(Int v, int lo, int hi) {
    if (v < lo || v > hi)
      throw std::runtime_error("graphics argument outside range");
    return v;
  }
  Int dispatch(std::string_view fn, Args a) {
    if (fn == "TimePart")
      return clocks[bounded(a[1], 0, 1)][bounded(a[0], 0, 6)];
    if (fn == "Toggle")
      return toggles[bounded(a[0], 0, 127)];
    if (fn == "RGB")
      return (bounded(a[0], 0, 255) << 16) | (bounded(a[1], 0, 255) << 8) |
             bounded(a[2], 0, 255);
    if (fn == "PolarX" || fn == "PolarY") {
      auto rad = (a[1] % 3600) * std::numbers::pi / 1800.0;
      return Int(
          std::lround(bounded(a[0], -8192, 8192) *
                      (fn == "PolarX" ? std::sin(rad) : -std::cos(rad))));
    }
    if (++draws > 4096)
      throw std::runtime_error("frame exceeds 4096 drawing commands");
    auto col = color(a.back());
    auto xy = [&](int k) {
      return Vector2{float(bounded(a[k], -8192, 8192)),
                     float(bounded(a[k + 1], -8192, 8192))};
    };
    if (fn == "ClearScreen") {
      if (!test)
        ClearBackground(col);
    } else if (fn == "Circle") {
      auto pos = xy(0);
      float r = float(bounded(a[2], 1, 2048));
      if (!test)
        DrawCircleV(pos, r, col);
    } else if (fn == "Line") {
      auto p = xy(0), q = xy(2);
      float w = float(bounded(a[4], 1, 128));
      if (!test)
        DrawLineEx(p, q, w, col);
    } else if (fn == "Number" || fn == "Glyph") {
      char text[32]{};
      int k = fn == "Number" ? 2 : 1;
      if (k == 2)
        std::snprintf(text, sizeof text, "%0*d", bounded(a[1], 1, 10), a[0]);
      else
        text[0] = char(bounded(a[0], 32, 126));
      auto pos = xy(k);
      int size = bounded(a[k + 2], 8, 192);
      if (!test) {
        int width = MeasureText(text, size);
        DrawText(text, int(pos.x) - width / 2, int(pos.y) - size / 2, size,
                 col);
      }
    } else
      throw std::runtime_error("missing binding");
    return 0;
  }
};

struct App {
  minic::Program program;
  std::vector<std::pair<int, std::string_view>> links;
  bool load(const fs::path &src) {
    std::ifstream in(src, std::ios::binary);
    if (!in) {
      std::cerr << "Cannot read MiniC source\n";
      return false;
    }
    std::string code((std::istreambuf_iterator<char>(in)), {});
    if (code.starts_with("\xef\xbb\xbf"))
      code.erase(0, 3);
    for (auto f : api) {
      code += '\n';
      code += f.declaration;
      code += f.declaration.starts_with("int ") ? "{return 0;}" : "{}";
    }
    program = minic::compile(code, false, false, 0);
    for (auto &e : program.errors)
      std::cerr << e.code << " " << e.pos.line << ":" << e.pos.col << " "
                << e.message << '\n';
    if (!program.errors.empty())
      return false;
    for (auto f : api) {
      const auto &all = program.functions;
      auto it = std::find_if(all.begin(), all.end(),
                             [&](const auto &fn) { return fn.name == f.name; });
      if (it == all.end())
        throw std::runtime_error("missing host function signature");
      links.emplace_back(int(it - all.begin()), f.name);
    }
    return true;
  }
  int frame(Host &host, bool verbose) const {
    minic::Machine vm(program, false, false);
    for (auto [id, name] : links)
      vm.bind(id,
              [&host, name](Args args) { return host.dispatch(name, args); });
    host.sample();
    while (!vm.done)
      vm.advance(100000);
    auto &r = vm.r;
    if (!r.error.empty()) {
      std::cerr << r.errorCode << " " << r.pos.line << ":" << r.pos.col << " "
                << r.error << '\n';
      return 3;
    }
    if (verbose) {
      for (auto &v : r.output)
        std::cout << v << '\n';
      std::cout << "steps=" << r.steps << " draws=" << host.draws << '\n';
    }
    for (auto &sym : program.symbols)
      if (sym.name == "$return" && r.memory.at(sym.slot) != 0)
        return 4;
    return 0;
  }
};
} // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t **argv)
#else
int main(int argc, char **argv)
#endif
    try {
  std::filesystem::path source =
      argc > 1 ? fs::path(argv[1])
               : fs::absolute(argv[0]).parent_path() / "clock.mc";
  Host host;
  bool snapshot = argc == 3 && fs::path(argv[2]) == "--snapshot";
  host.test = argc == 3 && fs::path(argv[2]) == "--test";
  if (argc > 3 || (argc == 3 && !host.test && !snapshot)) {
    std::cerr << "minic-gui file.mc [--test|--snapshot]\n";
    return 1;
  }
  App app;
  if (!app.load(source))
    return 2;
  if (host.test)
    return app.frame(host, true);

  SetTraceLogLevel(LOG_WARNING);
  SetConfigFlags(FLAG_MSAA_4X_HINT | (snapshot ? FLAG_WINDOW_HIDDEN : 0));
  const char *title =
      "MiniC  |  Space: UTC    H: 12/24h    R: Reload    Esc: Exit";
  InitWindow(560, 680, title);
  if (!IsWindowReady())
    return 5;
  SetTargetFPS(30);
  int status = 0;
  while (!WindowShouldClose()) {
    for (int k = 32; k < 128; k++)
      if (IsKeyPressed(k))
        host.toggles[k] = !host.toggles[k];
    if (IsKeyPressed(KEY_R)) {
      App next;
      if (next.load(source)) {
        app = std::move(next);
        SetWindowTitle(title);
      } else
        SetWindowTitle(
            "MiniC   /   Compile error - last working version retained");
    }
    BeginDrawing();
    ClearBackground(RAYWHITE);
    status = app.frame(host, false);
    EndDrawing();
    if (status)
      break;
    if (snapshot) {
      TakeScreenshot("minic-frame.png");
      break;
    }
  }
  CloseWindow();
  return status;
} catch (const std::exception &e) {
  std::cerr << e.what() << '\n';
  return 5;
}

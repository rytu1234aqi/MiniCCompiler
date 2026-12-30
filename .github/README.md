# MiniC Studio

MiniC Studio 是一个用 C++20 编写的 MiniC 编译器。同一套编译内核支持命令行、浏览器工作台和 VS Code 扩展。编译器可以生成栈式虚拟机指令和 RV32IM 汇编，并用内置模拟器对照两种后端的执行结果。

## 运行第一个程序

需要支持 C++20 的编译器、CMake 3.20 及以上版本和 Python 3.9 及以上版本。在仓库根目录运行以下命令，构建原生编译器并执行 CTest。

```sh
python scripts/build.py
./build/minic examples/07_sum.mc -O2 --run
./build/minic examples/07_sum.mc -O2 --compare
```

Windows 使用 MinGW 时，也可以在 PowerShell 中运行以下命令。

```powershell
./Build.ps1 -NativeOnly
./build/minic.exe examples/07_sum.mc -O2 --run --emit-all -o build/trace07
./build/minic.exe examples/07_sum.mc -O2 --compare
```

示例 `07_sum.mc` 计算 1 到 10 的和。运行结果包含 `sum = 55` 和 `correct = true`。使用 O2 时栈机执行 155 步，使用 O0 时执行 223 步。`--compare` 会对照两个后端的结果，`--emit-all` 将各个编译阶段的产物写入指定目录。

## 编译器实现

- 前端依次完成词法分析、递归下降语法分析和语义检查，生成带源码位置的抽象语法树。
- 中间层生成三地址码和控制流图，支持 O0 到 O3、SSA、常量传播、死代码消除和循环不变量外提等优化。
- 栈机支持指令单步执行、断点和变量观察。RV32IM 后端支持寄存器分配、溢出处理和机器指令优化。

可以从 `core/pipeline.cpp` 阅读完整编译流程。语言文法在 `docs/MiniC.ebnf`，23 个示例在 `examples/`，回归测试在 `tests/`。

## Web 工作台

在原生构建环境的基础上，准备 Node.js、npm 和已激活的 Emscripten SDK。仓库的 CI 使用 Node.js 22.16.0 和 Emscripten 4.0.23。

```sh
python scripts/build.py --web
```

Windows 使用 MinGW 时可以执行 `./Build.ps1`。构建完成后，用 Chrome 或 Edge 打开 `outputs/MiniC-Showcase.html`。单文件工作台支持离线编译、查看语法树和控制流图、对比优化结果及调试虚拟机。

安装 Chrome 后，可用 `python scripts/build.py --browser-test` 运行浏览器测试。Windows 对应命令为 `./Build.ps1 -BrowserTest`。

## VS Code 插件和 raylib 时钟

在 Windows x64 上先用 `./Build.ps1` 生成 WebAssembly，再使用 PowerShell 7、MinGW、CMake 和 Python 运行以下命令。

```powershell
./Build-Apps.ps1
```

脚本会下载并校验 raylib 5.5 的 MinGW SDK，也可通过 `-RaylibRoot` 指定本地 SDK 目录。构建后可以用两种方式运行示例。

- **VS Code**　从 VSIX 安装 `outputs/minic-studio-1.0.0.vsix`，在可信工作区打开 `.mc` 文件。按 Ctrl + Enter 运行，按 Ctrl + Shift + Enter 查看三地址码和目标指令。
- **独立时钟**　解压 `outputs/MiniC-Clock-Windows-x64.zip`，双击 `minic-gui.exe`。修改同目录的 `clock.mc` 并保存，在时钟窗口按 R 重新编译。编译失败时会保留上一次成功运行的版本。

图形接口定义在 `apps/graphics/api.def`。时钟程序由 Windows 图形宿主执行，普通命令行和网页工作台不提供这些图形函数。

## 目录

| 路径 | 内容 |
| --- | --- |
| `core/` | 编译前端、中间表示、优化器、栈机和 RISC-V 后端 |
| `cli/`、`export/` | 命令行入口及文本、JSON 导出 |
| `wasm/`、`web/` | Emscripten 绑定、React 工作台和浏览器测试 |
| `vscode/`、`apps/graphics/` | VS Code 扩展、raylib 宿主和时钟示例 |
| `scripts/`、`.github/workflows/` | 构建脚本与自动化测试流程 |
| `third_party/`、`THIRD_PARTY_NOTICES.txt` | 第三方依赖及许可说明 |

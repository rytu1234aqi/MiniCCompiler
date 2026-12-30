# MiniC Studio

在 VS Code 的扩展面板选择“从 VSIX 安装”，打开受信任的本地文件夹和 .mc 文件。扩展使用本地 WebAssembly 内核。首次运行无需联网，也不用设置 CMake、MinGW 或 PATH。

- Ctrl + Enter 编译并运行，输出面板显示 print 输出、顶层变量值和执行步数。
- Ctrl + Shift + Enter 显示三地址码和目标指令。
- 修改代码后自动检查，按 F8 可移动到下一处诊断。设置中的 minic.optimization 支持 O0 到 O3。
- 在命令面板运行“MiniC: 新建图形时钟示例”，保存到一个新文件。按 Ctrl + Enter 启动时钟。

## 图形程序

Windows x64 图形程序首行使用 // @minic-graphics。编译时按图形接口签名检查，运行时使用扩展自带的 minic-gui.exe 和 O0 栈机。时钟窗口内按空格切换 UTC，按 H 切换 12 / 24 小时制，按 R 重新读取已保存的源码，按 Esc 退出。普通程序运行时使用编辑器中的源码，图形程序会先保存到本地。

图形接口仅支持列出的整数函数，不能任意加载动态库。源代码和接口文档见项目 apps/graphics。

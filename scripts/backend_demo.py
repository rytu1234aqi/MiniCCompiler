"""Export the three teaching experiments from real CLI invocations."""
import csv
import io
import json
import os
from pathlib import Path
import struct
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
compiler = root / "build" / ("minic.exe" if os.name == "nt" else "minic")
experiments = [
    ("examples/07_sum.mc", "-O2", 8, []),
    ("examples/22_pressure.mc", "-O2", 2, ["78"]),
    ("tests/backend-memory.mc", "-O0", 8, ["8"]),
]


def words(code):
    return b"".join(struct.pack("<I", line["word"]) for line in code)


def collect():
    data = {}
    sheet = io.StringIO()
    writer = csv.writer(sheet)
    writer.writerow(["程序", "中间代码", "预算", "分配算法", "机器优化", "最大帧 B", "溢出数",
                     "加载", "存储", "静态指令", "动态指令", "与 VM 对照"])
    for file, level, budget, expected in experiments:
        source = root / file
        data[f"{source.stem}/{source.name}"] = source.read_bytes()
        for algorithm in ("linear", "graph"):
            cmd = [str(compiler), str(source), level, "--rv-lab", "--rv-alloc=" + algorithm,
                   f"--rv-regs={budget}", "--json"]
            result = subprocess.run(cmd, capture_output=True, check=True)
            model = json.loads(result.stdout)
            im = model["riscv"]
            lab = im["lab"]
            prefix = f"{source.stem}/{algorithm}/"
            assert im["run"]["output"] == expected and im["machineMask"] == 511
            assert all(lab[x]["status"] == "equal" for x in ("linear", "graph", "baseline"))
            for enabled, summary, assembly, code, hits in [
                (False, lab["baseline"], lab["assembly"], lab["before"], lab["hits"]),
                (True, lab[algorithm], im["assembly"], im["code"], im["run"]["hits"]),
            ]:
                assert sum(hits) == summary["steps"] and len(code) == summary["instructions"]
                writer.writerow([source.name, level[1:], budget, "线性扫描" if algorithm == "linear" else "图着色",
                                 "开启" if enabled else "关闭", summary["maxFrame"], summary["spills"],
                                 summary["loads"], summary["stores"], len(code), sum(hits), summary["status"]])
                base = prefix + ("after" if enabled else "before")
                data[base + ".s"] = assembly.encode()
                data[base + ".bin"] = words(code)
            data[prefix + "compilation.json"] = result.stdout
    data["实验数据.csv"] = sheet.getvalue().encode("utf-8-sig")
    data["使用说明.txt"] = (
        "MiniC Studio · RV32IM 后端实验\n\n"
        "从实验数据.csv 开始。每个程序有两种分配算法和两组机器优化开关，共四行。\n"
        "linear 表示线性扫描，graph 表示图着色。before 关闭机器优化，after 启用九项。\n"
        ".s 为汇编，.bin 为模拟器使用的小端指令流。compilation.json 记录实测轨迹与改写。\n"
        "在工作台选择双后端模式，打开后端实验复现。求和与寄存器压力示例选 O2，内存示例选 O0。\n"
        "读写次数按加载和存储指令计数。溢出数按各过程分配到栈上的虚拟寄存器总数统计。\n"
    ).encode()
    return data


if __name__ == "__main__":
    files = collect()
    target = root / "outputs" / "MiniC-P9-后端实验.zip"
    target.parent.mkdir(exist_ok=True)
    with ZipFile(target, "w", compression=ZIP_DEFLATED) as archive:
        for name, buf in files.items():
            archive.writestr(name, buf)
    with ZipFile(target) as archive:
        assert len(archive.namelist()) == len(files) == 35
        for name, buf in files.items():
            assert archive.read(name) == buf
    print("Verified 12 machine configurations and 35 files in the backend demo archive.")

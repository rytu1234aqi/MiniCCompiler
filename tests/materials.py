"""Check the offline acceptance package produced by web/p7.test.mjs."""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree
from collections import Counter
import json
import re

root = Path(__file__).resolve().parents[1]
directory = root / "outputs"
prefix = "MiniC-验收材料/"
with ZipFile(directory / "MiniC-验收材料.zip") as package:
    assert package.testzip() is None
    names = set(package.namelist())
    assert len(names) == len(package.namelist()) == 23 * 12 + 4
    assert all(n.startswith(prefix) and '..' not in n and '\\' not in n for n in names)
    report = json.loads(package.read(prefix+"测试记录.json"))
    checks = report["checks"]
    assert len(checks) == 103 and not any(c["id"] for c in checks)
    assert Counter(c["group"] for c in checks) == {"内置示例":23,"错误诊断":16,"随机程序":64}
    assert len([c for c in checks if "raw" in c]) == 91
    assert checks[0]["values"]["total"] == 18 and checks[22]["values"]["values"] == [2,5,10,17]
    assert package.read(prefix+"自动化测试报告.html") == (directory/"自动化测试报告.html").read_bytes()
    entries = sorted(n for n in names if n.endswith("/源程序.mc"))
    assert len(entries) == 23
    for i, (entry, example) in enumerate(zip(entries, sorted((root/"examples").glob("*.mc")))):
        folder = entry[:-len("源程序.mc")]
        assert package.read(entry).decode().replace("\r\n","\n") == example.read_text(encoding="utf8")
        for file in ("Token序列.txt","符号表.csv","三地址码.txt","优化后三地址码.txt","目标代码.txt","原始目标代码.txt","RV32IM.s","执行结果.txt"):
            assert package.read(folder+file)
        for file in ("AST.svg","控制流图.svg","优化后控制流图.svg"):
            svg = ElementTree.fromstring(package.read(folder+file))
            assert svg.tag.endswith("}svg") and float(svg.attrib["width"]) > 0
            assert len(svg.findall("{*}g")) > 0
        assert "测试 · 通过" in package.read(folder+"执行结果.txt").decode()
    html = package.read(prefix+"优化对比报告.html").decode()
    links = re.findall(r'href="([^"]+)"',html)
    assert len(links) == 23*5 and all(prefix+link in names for link in links)
    print(f"Verified {len(names)} ZIP entries, 69 SVGs, 23 source files and both reports.")

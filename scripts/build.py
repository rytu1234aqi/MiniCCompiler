"""Build MiniC from any working directory. Requires Python 3.9+ and CMake 3.20+."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]


def run(tool, *args, cwd=root):
    exe = shutil.which(tool)
    if not exe:
        raise SystemExit(f"Missing {tool}. See README.md for prerequisites.")
    subprocess.run([exe, *map(str, args)], cwd=cwd, check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--web", action="store_true", help="Also build WASM and offline HTML")
    parser.add_argument("--browser-test", action="store_true", help="Build everything and run browser checks")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 2))
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    jobs = ["--parallel", args.jobs]
    run("cmake", "-S", ".", "-B", "build", "-DCMAKE_BUILD_TYPE=Release",
        f"-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE={(root/'build').as_posix()}")
    run("cmake", "--build", "build", "--config", "Release", *jobs)
    run("ctest", "--test-dir", "build", "-C", "Release", "--output-on-failure")
    if not (args.web or args.browser_test):
        return
    run("emcmake", "cmake", "-S", ".", "-B", "build-wasm", "-DCMAKE_BUILD_TYPE=Release")
    run("cmake", "--build", "build-wasm", "--config", "Release", *jobs)
    web = root / "web"
    if not (web / "node_modules/.bin/vite").exists():
        run("npm", "ci", "--no-audit", "--no-fund", cwd=web)
    run("npm", "run", "build", cwd=web)
    if args.browser_test:
        for test in ["test", "showcase.test", "desk.test", "p3.test", "p4.test",
                     "p5.test", "session.test", "p6.test", "rv.test", "p7.test", "p8.test", "p9.test", "ui.test", "polish.test", "qc.test"]:
            run("node", test+".mjs", cwd=web)
        run(sys.executable, "scripts/backend_demo.py")
        run(sys.executable, "tests/materials.py")


if __name__ == "__main__":
    main()

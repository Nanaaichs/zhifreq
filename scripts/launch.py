"""Cross-platform bootstrap. No downloads when a suitable fitz is available."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

root = Path(__file__).resolve().parents[1]
os.chdir(root)
local = root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
python = str(local) if local.is_file() else sys.executable
flags = ["-B", "-X", "utf8"]
if subprocess.call(
    [
        python,
        *flags,
        "-c",
        "import fitz; import sys;sys.exit(tuple(map(int,fitz.VersionBind.split('.')[:2])) < (1,23))",
    ],
    stderr=subprocess.DEVNULL,
):
    if not local.exists():
        venv.create(root / ".venv", with_pip=True)
    python = str(local)
    subprocess.check_call(
        [python, *flags, "-m", "pip", "install", "-r", "requirements.txt"]
    )
if not shutil.which("node"):
    print(
        "未发现 Node.js。浏览与双语对读可用，离线数学编译和部分导出需安装 Node.js。",
        flush=True,
    )
if not (
    os.getenv("ZHIFREQ_DATA_DIR")
    or any(arg.split("=")[0] == "--data-dir" for arg in sys.argv)
    or Path("data/catalog.json").exists()
    or Path("my_pack/catalog.json").exists()
):
    if any(
        p.suffix.lower() == ".pdf" and p.is_file() for p in Path("papers").rglob("*")
    ):
        subprocess.check_call(
            [
                python,
                *flags,
                "scripts/manage_pack.py",
                "init",
                "--papers-dir",
                "papers",
                "--out",
                "my_pack",
            ]
        )
command = [python, *flags, "server.py", *sys.argv[1:]]
if os.name == "nt":
    try:
        sys.exit(subprocess.call(command))
    except KeyboardInterrupt:
        sys.exit(0)
os.execv(python, command)

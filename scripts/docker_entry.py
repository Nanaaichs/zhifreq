"""Initialize only a fresh, writable pack, then replace PID 1 with the reading server."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ee_presets import PRESETS  # noqa: E402


def initialize(args):
    if os.getenv("ZHIFREQ_DATA_DIR") or any(arg.partition("=")[0] == "--data-dir" for arg in args):
        return
    if any((ROOT / name / "catalog.json").is_file() for name in ("data", "my_pack")):
        return
    papers = ROOT / "papers"
    if not any(f.suffix.lower() == ".pdf" and f.is_file() and f.resolve() == f for f in papers.rglob("*")):
        return
    preset = os.getenv("ZHIFREQ_PRESET") or "ee_general"
    if preset not in PRESETS:
        raise SystemExit("ZHIFREQ_PRESET 无效，可选方向为 " + ", ".join(PRESETS))
    name = os.getenv("ZHIFREQ_NAME") or "我的课题工作台"
    if not os.access(ROOT / "my_pack" if (ROOT / "my_pack").exists() else ROOT, os.W_OK):
        raise SystemExit("请让容器用户 UID 1000 可写 my_pack，原始 papers 目录只需读取权限。")
    subprocess.run([sys.executable, "-B", "-X", "utf8", "scripts/manage_pack.py", "init",
                    "--preset", preset, "--papers-dir", "papers", "--out", "my_pack", "--name", name],
                   cwd=ROOT, check=True)


def main():
    os.chdir(ROOT)
    args = sys.argv[1:]
    initialize(args)
    os.execv(sys.executable, [sys.executable, "-B", "-X", "utf8", "server.py",
                              "--no-browser", "--port", "8765", *args])


if __name__ == "__main__":
    main()

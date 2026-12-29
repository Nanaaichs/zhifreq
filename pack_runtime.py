"""Directory selection shared by the HTTP server, verification CLI and worker threads."""

import os
import time
from contextvars import ContextVar
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ACTIVE = ContextVar("pack", default=None)


def data_path(explicit=None):
    chosen = explicit or os.getenv("ZHIFREQ_DATA_DIR")
    if chosen:
        return Path(chosen).expanduser().resolve()
    for name in ("data", "my_pack", "starter_pack"):
        folder = ROOT / name
        if (folder / "catalog.json").is_file():
            return folder.resolve()
    return ROOT / "data"


def current():
    return ACTIVE.get() or data_path()


def owned(folder, relative):
    """Return a real, in-tree file. Reject symlinks, junctions and drive-relative input."""
    if (
        not relative
        or any(c in relative for c in ("\\", ":", "\0"))
        or any(part in ("", ".", "..") for part in relative.split("/"))
    ):
        raise ValueError("包内文件路径无效")
    path = folder / relative
    if path.resolve() != path or not path.is_relative_to(folder):
        raise ValueError("文件超出数据包范围")
    if not path.is_file():
        raise FileNotFoundError(relative)
    return path


def asset(folder, path, figure=False):
    if folder == ROOT / "data" and path.startswith("../") and not figure:
        from wireless_defaults import FOLDERS

        if path[3:].partition("/")[0] in FOLDERS.values():
            path = path[3:]
    name = path.removeprefix("learning-portal/data/").removeprefix("data/")
    if figure:
        if not name.startswith("figures/") or not name.lower().endswith(".png"):
            raise ValueError("插图路径不合法")
    elif not (
        name.lower().endswith((".pdf", ".zip"))
        or (name.startswith("standards/") and name.endswith(".html"))
    ):
        raise ValueError("文献类型不合法")
    # Only the original catalog may address adjacent, separately stored papers.
    bases = [folder]
    if folder == ROOT / "data" or name.startswith("papers/"):
        bases.extend((ROOT, ROOT.parent))
    for base in bases:
        try:
            return owned(base, name)
        except FileNotFoundError:
            continue
    raise FileNotFoundError(name)


def publish(source, dest, *, replace=False):
    """Keep a same-volume atomic rename when Windows momentarily locks a fresh file."""
    move = os.replace if replace else os.rename
    for delay in (0.03, 0.07, 0.15, 0.3, None):
        try:
            move(source, dest)
            return
        except OSError as err:
            if (delay is None or getattr(err, "winerror", None) not in (5, 32, 33, 267)
                    or not source.exists() or (not replace and dest.exists())):
                raise
            time.sleep(delay)

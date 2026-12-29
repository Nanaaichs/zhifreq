"""Self-contained eleven-column glossary check for built-in and exported Markdown."""
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import validate_term_fields

HEADER = "编号 范围 中文名称 英文名称 缩写 符号 统一单位 旧称与检索词 定义及适用条件 依据 状态".split()


def check(text):
    rows, seen = [], set()
    table = False
    for i, line in enumerate(text.splitlines(), 1):
        if not line.startswith("|"):
            table = False
            continue
        cells = [c.strip() for c in re.split(r"(?<!\\)\|", line.strip("|"))]
        if cells[0] == "编号":
            if cells != HEADER:
                raise ValueError(f"第 {i} 行术语表头异常")
            table = True
            continue
        if not table and not re.fullmatch(r"[CWNIU]\d+", cells[0]):
            continue
        if not table or len(cells) != 11 or not all(cells) or not line.endswith("|"):
            raise ValueError(f"第 {i} 行须按十一列完整填写")
        if all(re.fullmatch(":?-{3,}:?", c) for c in cells):
            continue
        if not re.fullmatch(r"[CWNIU]\d+", cells[0]) or cells[0] in seen:
            raise ValueError(f"第 {i} 行编号无效或重复")
        seen.add(cells[0])
        rows.append(cells)
    if not rows:
        raise ValueError("未找到术语主表")
    validate_term_fields(rows)
    return len(rows)


if __name__ == "__main__":
    try:
        print(check(Path(sys.argv[1]).read_text("utf-8-sig")), "条记录，十一列与名称、缩写、符号冲突检查通过")
    except (OSError, ValueError, IndexError) as error:
        sys.exit(str(error))

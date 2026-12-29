"""Single source of truth for the standalone skill CLIs and the server-side replay."""
import argparse
from collections import Counter
import json
from pathlib import Path
import pack_runtime
import re
import sys
import tempfile

import bilingual_qa as qa

ROOT = Path(__file__).resolve().parent
DATA = pack_runtime.data_path()  # Backward-compatible CLI import.



def read(path):
    return json.loads(path.read_bytes())


def numbers(cell):
    normalized = cell.replace("−", "-").replace("–", "-").replace("二维", "2D").replace("三维", "3D")
    return re.findall(r"[+-]?\d+(?:\.\d+)?", normalized)


def table_check(row, source):
    label = row["block_id"]
    for key in ("headers", "rows"):
        en, zh = (row[key + "_" + lang] for lang in ("en", "zh"))
        if source.get(key + "_en") and source[key + "_en"] != en:
            raise ValueError(label + " 英文表格与源表格不一致")
        for i, (a, b) in enumerate(zip(qa.strings(en), qa.strings(zh)), 1):
            if numbers(a) != numbers(b):
                raise ValueError(f"{label} {key} 第 {i} 个单元格数值不一致")
    tokens = numbers(source.get("source_text", ""))
    if tokens:
        actual = Counter(n for c in qa.strings(row["rows_en"]) for n in numbers(c))
        missing = actual - Counter(tokens)
        if missing:
            raise ValueError(f"{label} 原表文本未找到相应数值或次数不足 {list(missing.items())[:8]}")
        return "pdf_text_counts"
    return "reference_cells" if source.get("rows_en") else "bilingual_only"


def review_task(kind, task, result):
    """Validate *the file*, using the caller's original instructions, not the agent's claims."""
    if not isinstance(result, dict):
        raise ValueError("结果必须是 JSON 对象")
    if kind == "edition":
        from bilingual_engine import materialize, validate_terms
        if task["task"] == "prepare":
            validate_terms(result)
            if not result["symbols"]:
                raise ValueError("缺少符号表")
            return {"symbols": len(result["symbols"])}
        source, answers = task["blocks"], result["blocks"]
        if [b["block_id"] for b in source] != [b["block_id"] for b in answers]:
            raise ValueError("块标识或次序不匹配，须逐块原序返回")
        rows = [materialize(a, b) for a, b in zip(source, answers)]
        qa.validate_section(source, rows)
        tables = [table_check(b, a) for a, b in zip(source, rows) if b["kind"] == "table"]
        return {"blocks": len(rows), "tables": tables}
    if kind == "derivation":
        from formula_deriver import fields, validate
        fields(result, ["dimensions", "steps", "intuition_code"])
        row = dict(task["target"], **result, preset=False, updated_at="CLI")
        return {"math_count": validate(row)}
    from writing_engine import check_pairs, string
    from writing_linter import lint
    latex = string(result["latex_en"], 120000, True)
    report = lint(latex, task["genre"], task["allowed_cite_keys"], task["locked_terms"])
    errors = [i for i in report["issues"] if i["severity"] == "hard"]
    if task["mode"] == "related_work":
        missing = set(task["allowed_cite_keys"]) - set(report["cite_keys"])
        if missing:
            errors.append(dict(code="missing_citations", required=sorted(missing)))
    if errors:
        raise ValueError(json.dumps(errors[:10], ensure_ascii=False))
    check_pairs(result["sentence_pairs"])
    if " ".join(" ".join(p["target_en"] for p in result["sentence_pairs"]).split()) != " ".join(latex.split()):
        raise ValueError("sentence_alignment 逐句译文与正文不一致")
    string(result.get("notes_zh", ""), 12000)
    return report


def blocks(d):
    return [b for section in d["sections"] for b in section["blocks"]]


def verify_edition(d, path, source=None, pdf=None):
    from bilingual_engine import validate_terms
    ident = d["id"]
    if not re.fullmatch("[a-z0-9_]{1,100}", ident) or d["status"] != "completed":
        raise ValueError("译本标识无效或尚未完成")
    preset = pack_runtime.current() / "bilingual" / ident / "edition.json"
    base = read(source) if source else read(preset) if preset.is_file() else None
    rows = blocks(d)
    if not rows or any(s["status"] != "completed" for s in d["sections"]):
        raise ValueError("缺少已完成的章节")
    originals = blocks(base) if base else rows
    if base:
        for key, field in (("sections", "id"), ("references", "num"), ("footnotes", "num")):
            if [x[field] for x in base[key]] != [x[field] for x in d[key]]:
                raise ValueError(key + " 与原文顺序或数量不一致")
    if [b["block_id"] for b in rows] != [b["block_id"] for b in originals]:
        raise ValueError("块数量、标识或次序不一致")
    qa.validate_section(originals, rows)
    for obj in [d["meta"], *d["sections"]]:
        for stem in ("title", "abstract", "index_terms"):
            if obj.get(stem+"_en"):
                qa.safe(obj.get(stem+"_zh"))
    for f in d["footnotes"]:
        qa.block_math(dict(f, kind="footnote"))
    validate_terms(d["terminology"])
    formulas = [(tex, False) for s in qa.strings(d) for tex in qa.formulas(s)]
    formulas += [(b["latex"], True) for b in rows if b["kind"] == "equation" and b.get("latex")]
    formulas += [(s["symbol_latex"], False) for s in d["terminology"]["symbols"]]
    for (tex, _), check in zip(formulas, qa.katex(formulas)):
        if not check["ok"]:
            raise ValueError(tex[:90] + " " + check["error"])
    pdf_tables = {}
    if pdf:
        from bilingual_pdf import extract_pdf
        with tempfile.TemporaryDirectory() as folder:
            raw = extract_pdf(pdf, Path(folder), ident)
            if raw["page_count"] != d["page_count"]:
                raise ValueError("原 PDF 页数不匹配")
            pdf_tables = {(b["page"], b["table_num"]): b for b in blocks(raw) if b["kind"] == "table"}
            if d["meta"].get("source_mode") != "arxiv_tex":
                def layout(items):
                    return [(b["block_id"], b["kind"], b["page"]) for b in items]
                if layout(blocks(raw)) != layout(rows):
                    raise ValueError("原 PDF 块数量、编号、类型或所在页与译本不一致")
            if len(pdf_tables) != sum(b["kind"] == "table" for b in rows):
                raise ValueError("PDF 原表数量与译本不一致")
    crops, tables, warnings = 0, [], []
    for b, original in zip(rows, originals):
        if not 1 <= b["page"] <= d["page_count"]:
            raise ValueError("页码越界")
        for key in ("img_url", "crop_url"):
            if not b.get(key):
                continue
            match = re.fullmatch(r"/(?:api/bilingual/assets|data/bilingual)/"+ident+r"/crops/([A-Za-z0-9_-]+\.png)", b[key])
            if not match:
                raise ValueError("非法切片路径")
            file = path.parent / "crops" / match[1]
            if not file.exists() and preset.is_file():
                file = preset.parent / "crops" / match[1]
            if not file.is_file() or file.resolve() != file:
                raise ValueError("缺少有效 PNG " + match[1])
            import fitz
            if not file.read_bytes().startswith(b"\x89PNG\r\n\x1a\n") or not fitz.Pixmap(str(file)).width:
                raise ValueError("切片损坏")
            crops += 1
        if b["kind"] == "table":
            ref = original if base else {}
            if (ROOT / "wireless_defaults.py").is_file():
                from wireless_defaults import table_reference
                ref = table_reference(ident, b, ref)
            if pdf:
                raw = pdf_tables[b["page"], b["table_num"]]
                ref = dict(ref, source_text=raw.get("source_text", ""))
            basis = table_check(b, ref)
            tables.append({"table": b["table_num"], "basis": basis})
            if basis == "bilingual_only":
                warnings.append(b["block_id"] + " 缺少独立表格文本，须人工核对原图")
    if not base:
        warnings.append("无冻结源清单，仅核对双语内部对齐")
    return dict(blocks=len(rows), math_count=len(formulas), crops=crops, tables=tables,
                alignment="source" if base else "internal", warnings=warnings)


def main(kind):
    parser = argparse.ArgumentParser()
    parser.add_argument("file", nargs="?", default="-")
    parser.add_argument("--task", type=Path)
    if kind == "edition":
        parser.add_argument("--source", type=Path)
        parser.add_argument("--pdf", type=Path)
    if kind == "writing":
        parser.add_argument("--draft", type=Path)
        parser.add_argument("--genre")
        parser.add_argument("--allow", action="append")
    parser.add_argument("--data-dir")
    args = parser.parse_args()
    pack_runtime.ACTIVE.set(pack_runtime.data_path(args.data_dir))
    try:
        path = Path(args.file).absolute()
        raw = (sys.stdin.buffer.read() if args.file == "-" else path.read_bytes()).decode("utf-8-sig")
        if args.task:
            spec = read(args.task)
            if spec["kind"] != kind:
                raise ValueError("任务类型与门禁不一致")
            report = review_task(kind, spec["task"], json.loads(raw))
        elif kind == "edition":
            report = verify_edition(json.loads(raw), path, args.source, args.pdf)
        elif kind == "writing":
            from writing_engine import match_glossary_reverse, term_fields
            from writing_linter import lint
            row = json.loads(raw) if raw.lstrip().startswith("{") else {"latex_en": raw}
            draft = args.draft.read_text("utf-8-sig") if args.draft else row.get("draft_text", "")
            hits = match_glossary_reverse(draft, read(pack_runtime.current() / "glossary.json"))
            terms = [term_fields(h) for h in hits]
            keys = {r["citation"]["bibtex_key"] for r in read(pack_runtime.current() / "atlas.json")}
            if args.allow is not None:
                keys.intersection_update(args.allow)
            if "cite_keys" in row:
                keys.intersection_update(row["cite_keys"])
            if not row["latex_en"].strip():
                raise ValueError("稿件为空")
            report = lint(row["latex_en"], args.genre or row.get("genre", ""), keys, terms)
            report["locked_terms"] = terms
        else:
            from formula_deriver import validate
            report = {"math_count": validate(json.loads(raw))}
        ok = not report.get("hard_count")
        print(json.dumps(dict(report, ok=ok), ensure_ascii=False, allow_nan=False))
        return 0 if ok else 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)[:1800]}, ensure_ascii=False))
        return 1

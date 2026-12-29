"""Deterministic Pass 3 for aligned Chinese/English IEEE blocks. No network calls."""

import json
import re
import subprocess
import unicodedata
import pack_runtime
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent
KATEX = ROOT / "web/vendor/katex"
TEXT = {"paragraph", "list_item", "remark", "theorem", "lemma", "proposition", "proof", "footnote"}
UNSAFE = re.compile(
    r"[\x00-\x1f\x7f-\x9f\ufffd\ue000-\uf8ff]|<\s*/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta|form|video|audio)\b|"
    r"<[^<>]*\son\w+\s*=|(?:javascript|vbscript)\s*:|!\[[^\]]*\]\(|"
    r"\\(?:href|url|includegraphics|input|html\w+|def|gdef|newcommand|renewcommand|require)\b",
    re.I,
)
INLINE = re.compile(r"(?<!\\)\$((?:\\.|[^$\\])+?)(?<!\\)\$")


def forbidden():
    return _blacklist(pack_runtime.current())


@lru_cache(maxsize=16)
def _blacklist(folder):
    data = json.loads(pack_runtime.owned(folder, "glossary.json").read_bytes())
    terms = {w for t in data["terms"] for w in t["forbidden"] if w and w != "—"}
    master = pack_runtime.owned(folder, "科研术语与指标定义.md").read_text(encoding="utf-8-sig")
    for group in re.findall(r"此处禁用([^）\n]+)", master):
        terms.update(re.findall("“([^”]+)”", group))
    return sorted(terms)


def safe(text, required=True, limit=50000):
    if not isinstance(text, str) or len(text) > limit or (required and not text.strip()):
        raise ValueError("内容为空或超长")
    if UNSAFE.search(text):
        raise ValueError("存在控制字符、损坏字形或不安全的标记")
    for word in forbidden():
        if word in text:
            raise ValueError("禁用词：" + word)
    return text


def strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for value in obj.values():
            yield from strings(value)
    elif isinstance(obj, list):
        for value in obj:
            yield from strings(value)


def formulas(text):
    safe(text, required=False)
    rest = INLINE.sub("", text)
    if re.search(r"(?<!\\)\$", rest) or re.search(r"[⊙∈∉∑∏∥ℂℝℤ≤≥]|#D\b|CNr×1|RS×F×|σ2\s*n", rest):
        raise ValueError("行内数学未闭合或存在裸数学字形")
    return [m.group(1) for m in INLINE.finditer(text)]


def katex(expressions, render=False, *, mathml=False):
    """One actual render per expression. The exported markup needs no JS math runtime."""
    if not expressions:
        return []
    code = """
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const {default:katex}=await import(pathToFileURL(process.argv[1]));
const html=process.argv[2]==='html';
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(([tex,displayMode])=>{
  try{
    const result=katex.renderToString(tex,{displayMode,throwOnError:true,trust:false,
        maxExpand:1000,maxSize:50,strict:'ignore',output:process.argv[3] || 'html'});
    return {ok:true,html:html?result:''};
  }catch(e){return {ok:false,error:String(e.message).slice(0,320)}}
})));
"""
    try:
        result = subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                code,
                str(KATEX / "katex.js"),
                "html" if render else "check",
                "htmlAndMathml" if mathml else "html",
            ],
            input=json.dumps(expressions),
            capture_output=True,
            encoding="utf-8",
            timeout=50,
            check=True,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise RuntimeError("本地 Node / KaTeX 校验器不可用") from exc


def prose(s):
    # Ignore math fonts and line-wrap hyphens, retain the order of lexical words.
    s = unicodedata.normalize("NFKC", s)
    return re.findall(r"[A-Za-z]{3,}", re.sub(r"\\[a-zA-Z]+", " ", s).lower())


def align_english(source, target):
    if source == target:
        return
    from difflib import SequenceMatcher

    if not INLINE.search(target) or (
        INLINE.search(source) and INLINE.sub("$", source) != INLINE.sub("$", target)
    ):
        raise ValueError("英文原句只能修复行内数学")
    # Subscripts and exponents can move when the PDF's reading order is repaired.
    if sorted(re.findall(r"\d+", source)) != sorted(re.findall(r"\d+", target)):
        raise ValueError("英文原句中的数字有变动")
    a, b = prose(source), prose(target)
    # Restoring math can remove flattened labels, but cannot remove a sentence.
    if a != b:
        for op, i, j, k, end in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
            if op != "equal" and (
                max(j - i, end - k) > 2
                or any(len(w) > 5 for w in a[i:j] + b[k:end])
                or any(
                    w in {"not", "and", "for", "are", "the", "all", "but", "can", "only"}
                    for w in a[i:j] + b[k:end]
                )
            ):
                raise ValueError("英文原词与输入不符，请只修复行内数学")
    if re.findall(r"\[\^?\d+\]", source) != re.findall(r"\[\^?\d+\]", target):
        raise ValueError("引用或脚注编号不一致")


def block_math(b, original=None):
    """Validate shape and return ordered (latex, display) pairs."""
    kind = b["kind"]
    if original:
        for key in (
            "kind",
            "block_id",
            "page",
            "eq_num",
            "fig_num",
            "table_num",
            "alg_num",
            "crop_url",
            "img_url",
        ):
            if b.get(key) != original.get(key):
                raise ValueError("原文编号、类型、页码或切片绑定发生变化")
    if b.get("render_mode") == "crop_fallback":
        if kind not in ("equation", "table", "algorithm") or not b.get("crop_url"):
            raise ValueError("缺少原始切片")
        if kind == "equation":
            if b.get("latex"):
                raise ValueError("降级公式不能含损坏的 LaTeX")
            return []
        if any(b.get(k) for k in ("lines", "rows_en", "rows_zh", "headers_en", "headers_zh")):
            raise ValueError("原图回退不得保留损坏的表格或算法行")
    if kind == "equation":
        tex = safe(b.get("latex"), limit=16000)
        if "$" in tex or not b.get("eq_num") or (not b.get("crop_url") and b.get("source_mode") != "arxiv_tex"):
            raise ValueError("独立公式缺失编号、切片或包含外层美元符")
        return [(tex, True)]
    fields = []
    if kind in TEXT:
        fields = ["en_md", "zh_md"]
    elif kind in ("figure", "table"):
        fields = ["caption_en", "caption_zh"]
        if not b.get("img_url" if kind == "figure" else "crop_url") and (
                kind == "figure" or b.get("source_mode") != "arxiv_tex"):
            raise ValueError("缺少图表切片")
        if kind == "table" and b.get("render_mode") != "crop_fallback":
            if "notes_en" in b or "notes_zh" in b:
                for name in ("notes_en", "notes_zh"):
                    safe(b.get(name))
            for lang in ("en", "zh"):
                headers, rows = b.get("headers_" + lang), b.get("rows_" + lang)
                if not isinstance(headers, list) or not headers or not isinstance(rows, list) or not rows:
                    raise ValueError("表头或数据为空")
                if any(not isinstance(r, list) or len(r) != len(headers) for r in rows):
                    raise ValueError("表格行列不齐")
                if any(not isinstance(c, str) for r in [headers, *rows] for c in r):
                    raise ValueError("单元格须为文本")
            if (len(b["rows_en"]), len(b["headers_en"])) != (len(b["rows_zh"]), len(b["headers_zh"])):
                raise ValueError("双语表格行列不匹配")
            for r1, r2 in zip(b["rows_en"], b["rows_zh"]):
                for x, y in zip(r1, r2):
                    if bool(x.strip()) != bool(y.strip()):
                        raise ValueError("表格漏译")
                    if re.findall(r"\d+(?:\.\d+)?", x) != re.findall(
                        r"\d+(?:\.\d+)?", y.replace("二维", "2D").replace("三维", "3D")
                    ):
                        raise ValueError("表格数字不一致")
    elif kind == "algorithm":
        fields = ["title_en", "title_zh"]
        if not isinstance(b.get("lines"), list) or (
            not b["lines"] and b.get("render_mode") != "crop_fallback"
        ):
            raise ValueError("算法行丢失")
        seen = set()
        for line in b["lines"]:
            if (
                not isinstance(line, dict)
                or set(line) - {"line_no", "code_md", "comment_en", "comment_zh"}
                or not re.fullmatch(r"\d{1,5}", str(line.get("line_no", "")))
                or str(line["line_no"]) in seen
            ):
                raise ValueError("算法行号缺失或重复")
            seen.add(str(line["line_no"]))
            safe(line.get("code_md"))
            if bool(line.get("comment_en")) != bool(line.get("comment_zh")):
                raise ValueError("算法注释漏译")
            for name in ("comment_en", "comment_zh"):
                safe(line.get(name, ""), required=False)
    else:
        raise ValueError("未知的段落类型")
    for f in fields:
        safe(b.get(f))
    if not re.search(r"[\u3400-\u9fff]", b[fields[1]]) and re.search("[a-zA-Z]{4}", b[fields[0]]):
        raise ValueError("缺少中文译文")
    if original and original.get(fields[0]):
        align_english(original[fields[0]], b[fields[0]])
    if re.findall(r"\[\^?\d+\]", b[fields[0]]) != re.findall(r"\[\^?\d+\]", b[fields[1]]):
        raise ValueError("文献引用或脚注标号未对齐")
    return [(tex, False) for s in strings(b) for tex in formulas(s)]


def inspect_blocks(originals, blocks):
    """Report only the failing block IDs. Never allow missing or extra blocks."""
    if not isinstance(blocks, list) or not all(isinstance(b, dict) for b in blocks):
        raise ValueError("译文块须为数组")
    source = {b["block_id"]: b for b in originals}
    if len(source) != len(originals):
        raise ValueError("原文块编号重复")
    errors = {key: "译文缺失" for key in source}
    seen, queue, owners = set(), [], []
    for b in blocks:
        key = b.get("block_id")
        if not isinstance(key, str) or key not in source or key in seen:
            raise ValueError("译文块编号重复或不在原文内")
        seen.add(key)
        try:
            pairs = block_math(b, source[key])
            queue.extend(pairs)
            owners.extend([key] * len(pairs))
            errors.pop(key)
        except (ValueError, TypeError, KeyError) as exc:
            errors[key] = str(exc)
    for key, result in zip(owners, katex(queue)):
        if not result["ok"]:
            errors[key] = result["error"]
    return errors


def validate_section(originals, blocks):
    issues = inspect_blocks(originals, blocks)
    if issues:
        raise ValueError(str(issues)[:600])
    if [b["block_id"] for b in originals] != [b["block_id"] for b in blocks]:
        raise ValueError("段落顺序不一致")

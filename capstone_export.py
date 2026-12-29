"""Read-only cross-paper comparisons and portable discussion handouts.

The same matrix rows feed the interactive preview, GFM, IEEE tables and appendix.
Only the server's approved asset resolvers ever see image paths.
"""

import base64
from hashlib import sha256
from html import escape
from math import ceil
import re
import unicodedata

import bilingual_qa as qa
from bilingual_engine import EXT
from bilingual_export import stylesheet, uri
from formula_deriver import digest, norm

DIMENSIONS = {
    "positioning": "研究定位与任务",
    "signal_io": "输入信号与域表征",
    "architecture_scale": "骨干架构与模型规模",
    "radio_channel": "载频、阵列与信道数据",
    "sync_impairments": "同步与频偏、相噪假设",
    "pilots_snr": "导频开销、移动性与信噪比",
    "baselines_metrics": "对比基线与损失指标",
    "blind_spots": "核心盲区与开题切口",
}
try:
    from wireless_defaults import PRESETS
except ModuleNotFoundError:
    PRESETS = []
COLORS = {"amber": "重点核心", "rose": "存疑排雷", "teal": "方法借鉴"}
APPENDIX = ["positioning", "sync_impairments", "pilots_snr"]
MAX_CELL = 360


def dimensions(keys):
    return [{"key": key, "label": DIMENSIONS[key]} for key in keys]


def presets(groups=None):
    return dict(
        dimensions=dimensions(DIMENSIONS),
        presets=PRESETS if groups is None else groups,
        limits=dict(min_papers=2, max_papers=15, title=160, cell=MAX_CELL),
    )


def clean(value, limit):
    if (
        not isinstance(value, str)
        or not value.strip()
        or len(value) > limit
        or any(unicodedata.category(c) in {"Cc", "Cs", "Cf", "Zl", "Zp"} for c in value)
    ):
        raise ValueError(f"请提供 1 至 {limit} 字的单行文本，不含控制字符。")
    return value.strip()


def select(values, allowed, low, high):
    if (
        not isinstance(values, list)
        or len(values) > high
        or any(not isinstance(i, str) or i not in allowed for i in values)
    ):
        raise ValueError("文献或维度列表无效。")
    ordered = list(dict.fromkeys(values))
    if len(ordered) < low:
        raise ValueError("请选择足够数量的不同文献及对比维度。")
    return ordered


def joined(value):
    return re.sub("([。！？；])；", r"\1", "；".join(value)) if isinstance(value, list) else value


class Comparison:
    def __init__(self, lib, nodes, sections):
        self.lib = lib
        self.nodes = nodes
        self.chapters = {
            k: [
                (m[1].strip(), int(m[2]))
                for s in entries
                if (m := re.fullmatch(r"(.*?)\s*\[p\.(\d+)\]", s["title"]))
            ]
            for k, entries in sections.items()
        }

    def row(self, doc_id, columns, overrides):
        doc = self.lib.docs[doc_id]
        guide = self.lib.derivations.guides[doc_id]
        atlas = self.lib.derivations.atlas[doc_id]
        sim = atlas["sim_setup"]
        io = guide["io_pipeline"]
        radar = guide["assumption_radar"]
        # Guide judgements have reading anchors, not fabricated direct quotations.
        specs = {
            "positioning": (atlas["task_category"] + " · " + guide["one_liner"], (1,), ()),
            "signal_io": ("输入：" + joined(io["inputs"]) + "；输出：" + joined(io["outputs"]), (2,), ()),
            "architecture_scale": (io["architecture"], (3,), ("scale_and_hardware",)),
            "radio_channel": ("", (), ("carrier_and_bw", "antenna_and_orbit", "channel_and_dataset")),
            "sync_impairments": (radar["synchronization"], (2,), ()),
            "pilots_snr": (radar["channel_and_pilots"], (2,), ("mobility_and_snr",)),
            "baselines_metrics": (io["loss_and_training"], (3, 5), ("baselines",)),
            "blind_spots": (joined(radar["fatal_blind_spots"]), (5, 6), ()),
        }
        cells = {}
        for key in columns:
            text, chapters, fields = specs[key]
            parts = [text] if text else []
            sources = []
            for n in chapters:
                title, p = self.chapters[doc_id][n - 1]
                sources.append(dict(page=p, label="导学核对 · " + title))
            for field in fields:
                value = sim[field]
                parts.append(joined(value) or "原文未披露")
                pages = sim["evidence_pages"][field]
                for i, p in enumerate(pages):
                    for page in p if isinstance(p, list) else [p]:
                        label = sim["evidence_label"] if page == sim["evidence_page"] else chapter(doc, page)
                        if field == "baselines":
                            label = value[i] + " · " + label
                        sources.append(dict(page=page, label=label, field=field))
            if not sources:
                sources.append(dict(page=sim["evidence_page"], label=sim["evidence_label"]))
            original = joined(parts)
            override = overrides.get(doc_id + ":" + key)
            cells[key] = dict(
                text=override or original,
                overridden=override is not None,
                pages=sorted({s["page"] for s in sources}),
                sources=sources,
            )
        citation = atlas["citation"]
        return dict(
            doc_id=doc_id,
            title=doc["title_zh"],
            short_title=self.nodes[doc_id]["short_title_zh"],
            year=doc["year"],
            bibtex_key=citation["bibtex_key"],
            cells=cells,
        )

    def export(self, req):
        if not isinstance(req, dict) or req.keys() - {
            "doc_ids",
            "columns",
            "orientation",
            "format",
            "title",
            "cell_overrides",
        }:
            raise ValueError("对比参数无效。")
        ids = select(req.get("doc_ids"), self.lib.docs, 2, 15)
        keys = select(req.get("columns"), DIMENSIONS, 1, 8)
        orient = req.get("orientation", "papers_rows")
        fmt = req.get("format", "bundle")
        if orient not in ("papers_rows", "dims_rows") or fmt not in ("latex", "markdown", "bundle"):
            raise ValueError("请选择有效朝向与导出格式。")
        title = clean(req.get("title", "文献横向对比"), 160)
        edits = req.get("cell_overrides", {})
        if not isinstance(edits, dict) or edits.keys() - {d + ":" + key for d in ids for key in keys}:
            raise ValueError("改写只能作用于所选矩阵单元格。")
        edits = {key: clean(v, MAX_CELL) for key, v in edits.items()}
        rows = [self.row(d, keys, edits) for d in ids]
        # IEEEtran.bst takes initials bytewise. Protect multibyte initials in the
        # exported copy so Ömer and İbrahim do not become U+FFFD in the .bbl.
        bib = "\n\n".join(self.lib.derivations.atlas[d]["citation"]["bibtex"].strip() for d in ids)
        bib = bib.replace(", Ö", r", {\"O}").replace(", İ", r", {\.I}")
        out = dict(title=title, orientation=orient, dimensions=dimensions(keys), rows=rows, bibtex=bib + "\n")
        if fmt != "markdown":
            out["preamble"] = PREAMBLE
            out["latex"] = latex_table(title, rows, keys, orient)
        if fmt != "latex":
            out["markdown"] = "## " + md_inline(title) + "\n\n" + md_table(rows, keys, orient) + "\n"
        return out


def chapter(doc, page):
    return next((h["title"] for h in reversed(doc["section_anchors"]) if h["page"] <= page), "原文")


def md(value):
    # No user-controlled links, inline images or HTML in the exported Markdown.
    return re.sub(r"([\\`*_[\]|!~#])", r"\\\1", escape(" ".join(value.splitlines()), quote=False))


def md_table(rows, keys, orient="papers_rows"):
    def body(r, k):
        c = r["cells"][k]
        source = ", ".join("p." + str(p) for p in c["pages"])
        return md_inline(c["text"]) + ("（个人改写）" if c["overridden"] else "") + " 〔" + source + "〕"

    papers = [md(r["short_title"]) + " (`" + r["bibtex_key"] + "`)" for r in rows]
    labels = [DIMENSIONS[k] for k in keys]
    if orient == "papers_rows":
        head = ["文献", *labels]
        data = [[name, *[body(r, k) for k in keys]] for name, r in zip(papers, rows)]
    else:
        head = ["维度", *papers]
        data = [[DIMENSIONS[k], *[body(r, k) for r in rows]] for k in keys]
    return "\n".join(
        "| " + " | ".join(re.sub(r"(?<!\\)\|", r"\\|", cell) for cell in line) + " |"
        for line in [head, ["---"] * len(head), *data]
    )


# Inline mathematics is a limited data language here, not an escape hatch to TeX I/O.
TEXT_ESCAPE = dict(
    zip(
        "&%$#_{}~^\\",
        (
            r"\&",
            r"\%",
            r"\$",
            r"\#",
            r"\_",
            r"\{",
            r"\}",
            r"\textasciitilde{}",
            r"\textasciicircum{}",
            r"\textbackslash{}",
        ),
    )
)
MATH_GLYPHS = dict(
    zip(
        "°±²³×ελμπτᵣ′⁴⁷⁻₀₂ₒₜ→−∶",
        (
            r"{}^\circ",
            r"\pm",
            "{}^2",
            "{}^3",
            r"\times",
            r"\epsilon",
            r"\lambda",
            r"\mu",
            r"\pi",
            r"\tau",
            "{}_r",
            r"{}^\prime",
            "{}^4",
            "{}^7",
            "{}^-",
            "{}_0",
            "{}_2",
            "{}_o",
            "{}_t",
            r"\to",
            "-",
            ":",
        ),
    )
)
TEXT_ESCAPE.update(
    {
        k: r"\textsubscript{" + v[-1] + "}" if v.startswith("{}_") else r"\ensuremath{" + v + "}"
        for k, v in MATH_GLYPHS.items()
    }
)
MATH_WORDS = set(
    """
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi
rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma
Upsilon Phi Psi Omega partial nabla infty imath jmath forall exists nexists neg ell hbar aleph
top bot perp parallel in notin ni subset subseteq supset supseteq setminus emptyset varnothing
equiv approx sim simeq asymp propto le ge neq ne leq geq ll gg triangleq cong gets mapsto to
longrightarrow rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow implies iff
uparrow downarrow colon mid nmid dots cdots ldots vdots ddots pm mp div times cdot odot ast star
circ bullet bigcirc otimes oplus ominus wedge vee cap cup bigcup bigcap bigoplus bigotimes
sum prod int iint iiint oint limits nolimits lim limsup liminf max min arg sin cos tan arcsin arccos
arctan exp log ln lg det ker dim sup inf mod pmod bmod gcd Pr Re Im frac dfrac tfrac sqrt binom
dbinom tbinom overline underline overbrace underbrace overrightarrow widehat widetilde hat check
tilde bar vec dot ddot acute grave breve mathrm mathsf mathcal mathbf mathit mathbb mathfrak
mathtt boldsymbol text textrm textbf textit textnormal operatorname mathop mathbin mathrel
mathord mathopen mathclose mathpunct mathinner mathstrut overset underset stackrel substack
left right middle big Big bigg Bigg bigl Bigl biggl Biggl bigr Bigr biggr Biggr
Vert vert lVert rVert lvert rvert langle rangle lceil rceil lfloor rfloor
quad qquad enspace thinspace displaystyle textstyle scriptstyle scriptscriptstyle prime
""".split()
)
MATH_TOKEN = re.compile(
    r"\\(begin|end)\{((?:[bpvVB]?matrix|aligned|gathered|cases|smallmatrix))\}|\\([A-Za-z]+|.)"
)
PAIR = re.compile(r"(?<![\\$])\$((?:\\.|[^\\$\n])+?)\$(?!\$)")


def validate_math(expr):
    pos = 0
    env = []
    for m in MATH_TOKEN.finditer(expr):
        check_math_chars(expr[pos : m.start()], env)
        if m[1] == "begin":
            env.append(m[2])
        elif m[1] == "end":
            if not env or env.pop() != m[2]:
                raise ValueError("行内公式环境未闭合。")
        elif m[3] not in MATH_WORDS and m[3] not in set(r"{}%_$#&|,;:! /") and not (m[3] == "\\" and env):
            raise ValueError("行内公式含不支持的命令，请使用标准数学记号。")
        pos = m.end()
    check_math_chars(expr[pos:], env)
    if env:
        raise ValueError("行内公式环境未闭合。")


def check_math_chars(s, env):
    if re.search(r"[\\%#$]|\^\^", s) or ("&" in s and not env):
        raise ValueError("行内公式包含未转义字符。")


def tex_fragment(text, expressions):
    def plain(s):
        return "".join(TEXT_ESCAPE.get(c, c) for c in s)

    parts = []
    pos = 0
    for m in PAIR.finditer(text):
        if not m[1].strip():
            continue
        validate_math(m[1])
        expressions.add(m[1])
        parts.extend((plain(text[pos : m.start()]), m[0]))
        pos = m.end()
    return "".join(parts) + plain(text[pos:])


def check_tex(source):
    depth = 0
    math = False
    for token in re.findall(r"\\.|[{}$]", source):
        if token == "$":
            math = not math
        elif token == "{":
            depth += 1
        elif token == "}":
            depth -= 1
            if depth < 0:
                raise ValueError("导出表中存在多余右括号。")
    if depth or math:
        raise ValueError("导出表中有未闭合的数学定界符或花括号。")


PREAMBLE = r"""\usepackage{booktabs,threeparttable,array}
\usepackage{amsmath,amssymb}
\usepackage{xeCJK}
\IfFontExistsTF{Times New Roman}{\setmainfont{Times New Roman}}{\setmainfont{TeX Gyre Termes}}
\IfFontExistsTF{SimSun}{\setCJKmainfont[BoldFont=SimHei]{SimSun}}{\setCJKmainfont[BoldFont=FandolSong-Bold.otf]{FandolSong-Regular.otf}}"""


def panels(line_items, count):
    # 7.16 in text width, roughly 57 full-width glyphs in footnotesize.
    # Keep the float below a page even when there are many long annotations.
    pages = []
    current = []
    used = 0
    for line in line_items:
        height = (
            max(
                ceil(sum(1 if ord(c) > 127 else 0.53 for c in s) / (10 if i == 0 else 41 / count))
                for i, s in enumerate(line)
            )
            + 1
        )
        if used + height > 42 and current:
            pages.append(current)
            current = []
            used = 0
        current.append(line)
        used += height
    return pages + [current]


def latex_table(title, rows, keys, orientation):
    expressions = set()

    def encode(s):
        return tex_fragment(s, expressions)

    caption = encode(title)

    def cite(r):
        key = r["bibtex_key"]
        if not re.fullmatch(r"[A-Za-z0-9:_-]+", key):
            raise ValueError("引用键不符合 BibTeX 规范。")
        return encode(r["short_title"]) + r"~\cite{" + key + "}"

    papers = orientation == "papers_rows"
    x, y = (keys, rows) if papers else (rows, keys)
    parts = []
    for offset in range(0, len(x), 4):
        group = x[offset : offset + 4]
        header = ["文献" if papers else "维度"] + [
            encode(DIMENSIONS[v]) if papers else cite(v) for v in group
        ]
        lines = []
        for v in y:
            row = [cite(v) if papers else encode(DIMENSIONS[v])]
            for u in group:
                r, k = (v, u) if papers else (u, v)
                row.append(encode(r["cells"][k]["text"]))
            lines.append(row)
        n = len(group)
        widths = [0.19] + [0.81 / n] * n
        columns = (
            "@{}"
            + "".join(
                r">{\raggedright\arraybackslash}p{\dimexpr" + f"{w:.5f}" + r"\textwidth-2\tabcolsep\relax}"
                for w in widths
            )
            + "@{}"
        )
        for batch in panels(lines, n):
            parts.append((columns, header, batch))
    if expressions:
        verdicts = qa.katex([(v, False) for v in sorted(expressions)])
        if not all(r["ok"] for r in verdicts):
            raise ValueError("改写后的行内公式未通过本地 KaTeX 校验。")
    # Non-executing preamble reminder. The fragment itself belongs after begin{document}.
    result = [r"\iffalse", "IEEEtran / XeLaTeX", PREAMBLE, r"\fi"]
    for number, (columns, header, batch) in enumerate(parts, 1):
        suffix = "" if number == 1 else "_" + str(number)
        part = "" if len(parts) == 1 else f" ({number}/{len(parts)})"
        result.extend(
            [
                r"\begin{table*}[t]",
                r"\centering",
                r"\begin{threeparttable}",
                r"\caption{" + caption + part + "}",
                r"\label{tab:literature_comparison" + suffix + "}",
                r"\footnotesize",
                r"\setlength{\tabcolsep}{4.5pt}",
                r"\begin{tabular}{" + columns + "}",
                r"\toprule",
                " & ".join(header) + r" \\",
                r"\midrule",
                *[" & ".join(line) + r" \\" for line in batch],
                r"\bottomrule",
                r"\end{tabular}",
                r"\begin{tablenotes}[flushleft]",
                r"\footnotesize",
                r"\item Note: Each entry follows the assumptions and evaluation protocol of the cited study.",
                r"\end{tablenotes}",
                r"\end{threeparttable}",
                r"\end{table*}",
                "",
            ]
        )
    out = "\n".join(result)
    check_tex(out)
    return out


def board_request(lib, req):
    if not isinstance(req, dict) or req.keys() - {
        "board_id",
        "board",
        "format",
        "include_derivations",
        "include_matrix",
    }:
        raise ValueError("专题导出参数无效。")
    fmt = req.get("format", "preview")
    if fmt not in ("preview", "html", "md") or any(
        type(req.get(k, True)) is not bool for k in ("include_derivations", "include_matrix")
    ):
        raise ValueError("格式或附录开关无效。")
    bid = req.get("board_id")
    if not isinstance(bid, str) or not re.fullmatch(r"[\w-]{1,80}", bid, re.ASCII):
        raise ValueError("请提供有效的专题编号。")
    notes = lib.store("my_notes.json")
    board = (
        req["board"] if "board" in req else next((b for b in notes.get("boards", []) if b["id"] == bid), None)
    )
    if not isinstance(board, dict) or board.get("id") != bid or not isinstance(board.get("items"), list):
        raise ValueError("专题不存在或编号不符。")
    # Only shallow-copy the mutable rows. An arbitrary nested request may be too
    # deep for deepcopy, and is rejected by the shared schema checks below.
    board = dict(board, items=[dict(i) if isinstance(i, dict) else i for i in board["items"]])
    ids = {}
    for item in board["items"]:
        key = item.get("doc_id") if isinstance(item, dict) else None
        if not isinstance(key, str) or not (key in lib.docs or EXT.fullmatch(key)):
            raise ValueError("专题引用了未知文献。")
        if "guide_index" in item and key not in lib.guide_sizes:
            raise ValueError("外部文献没有库内导学。")
        ids[key] = notes.get("docs", {}).get(key, {})
        # Map alternate storage prefixes to controlled URLs before ownership validation.
        path = item.get("fig_path")
        if isinstance(path, str):
            if path.startswith("/data/bilingual_batch/"):
                item["fig_path"] = path.replace("/data/bilingual_batch/", "/data/bilingual/", 1)
            elif path.startswith("/user_data/translations/"):
                item["fig_path"] = path.replace("/user_data/translations/", "/api/bilingual/assets/", 1)
    docs = lib.validated_evidence({"boards": [board], "docs": ids})
    highlights = {(key, h["id"]): h for key, entry in ids.items() for h in entry.get("highlights", [])}
    return board, docs, highlights, list(ids)


def image_path(lib, item):
    url = item["fig_path"]
    try:
        if "/bilingual/" in url:
            path = lib.bilingual.asset(url)
        else:
            if url.startswith("/data/figures/") and not any(
                f["rel_path"].removeprefix("learning-portal/data/").removeprefix("data/") == url[6:] and f["page"] == item["page"]
                for f in lib.docs[item["doc_id"]]["figures"]
            ):
                raise ValueError("原图与文献页码不符。")
            path = lib.file(url)
        if path.resolve() != path or path.suffix != ".png" or not path.is_file():
            raise ValueError("原图路径无效。")
        with path.open("rb") as source:
            if source.read(8) != b"\x89PNG\r\n\x1a\n":
                raise ValueError("证据图片不是有效的 PNG。")
        return path
    except OSError:
        raise ValueError("证据图片不存在或不可读。") from None


def norm_math(s):
    # Whitespace between a control word and a letter separates TeX tokens.
    return tuple(re.findall(r"\\[a-zA-Z]+|\\.|[^\s]", s.strip().rstrip(",.;，。")))


class DerivationIndex:
    def __init__(self, records):
        self.by_key = {r["formula_key"]: r for r in records}
        self.by_text = {}
        for r in sorted(records, key=lambda d: bool(d["preset"])):
            for key in r.get("aliases", []):
                self.by_key.setdefault(key, r)
            self.by_text.setdefault((r["doc_id"], norm_math(r["target_latex"])), r)

    def find(self, item):
        doc = item["doc_id"]
        for name, field in [("bilingual", "block_id"), ("guide", "guide_index"), ("atlas", "atlas_index")]:
            if field in item:
                key = f"{doc}:{name}:{item[field]}"
                break
        else:
            key = f"{doc}:edition:{digest(item['latex'])}"
        result = self.by_key.get(key) or self.by_text.get((doc, norm_math(item["latex"])))
        return result if result and result["doc_id"] == doc else None


def reference(lib, key):
    if key in lib.docs:
        doc = lib.docs[key]
        return dict(
            doc_id=key,
            title=doc["title_zh"],
            team=doc["team_label"],
            year=doc["year"],
            ieee_text=lib.derivations.atlas[key]["citation"]["ieee_text"],
        )
    meta = lib.bilingual.load(key)["meta"]
    authors = meta.get("authors") or []
    authors = ", ".join(authors) if isinstance(authors, list) else authors
    title = meta.get("title_zh") or meta.get("title_en") or key
    citation = ", ".join(
        str(v)
        for v in [
            authors,
            meta.get("title_en") or title,
            meta.get("venue"),
            meta.get("year"),
            meta.get("doi_or_arxiv"),
        ]
        if v
    )
    return dict(
        doc_id=key, title=title, team=authors or "外部译本", year=meta.get("year"), ieee_text=citation
    )


def handout(lib, req):
    board, docs, highlights, ids = board_request(lib, req)
    enabled = req.get("include_derivations", True)
    derivs = DerivationIndex(lib.derivations.records()["derivations"] if enabled else [])
    references = [reference(lib, key) for key in ids]
    cards = []
    assets = {}
    size = 0
    for item in board["items"]:
        doc = item["doc_id"]
        card = {**item, "ref": ids.index(doc) + 1}
        if doc in lib.docs:
            radar = lib.derivations.guides[doc]["assumption_radar"]
            card.update(
                synchronization=radar["synchronization"], channel_and_pilots=radar["channel_and_pilots"]
            )
        if item["kind"] == "text":
            h = highlights[doc, item["highlight_id"]]
            if h["page"] != item["page"]:
                raise ValueError("摘录的来源页与高亮不符。")
            card.update(
                quote=h["quote"], comment=h["comment"], color=h["color"], color_label=COLORS[h["color"]]
            )
            if "block_id" in h:
                b = docs[doc]["bilingual"][h["block_id"]]
                card.update(block_id=h["block_id"], en_md=b.get("en_md", ""), zh_md=b.get("zh_md", ""))
        elif item["kind"] == "equation":
            if "guide_index" in item:
                eq = lib.derivations.guides[doc]["reading_navigation"]["key_equations"][item["guide_index"]]
                if eq["page"] != item["page"] or norm(eq["latex"]) != norm(item["latex"]):
                    raise ValueError("导学公式与原文或页码不匹配。")
            d = derivs.find(item)
            if d:
                card["derivation"] = {
                    k: d[k]
                    for k in (
                        "formula_key",
                        "target_label",
                        "target_latex",
                        "dimensions",
                        "steps",
                        "intuition_code",
                        "preset",
                    )
                }
        else:
            path = image_path(lib, item)
            assets[item["id"]] = path
            size += path.stat().st_size
        cards.append(card)
    local = [k for k in ids if k in lib.docs]
    matrix = None
    if req.get("include_matrix", True) and len(local) > 1:
        matrix = dict(
            dimensions=dimensions(APPENDIX), rows=[lib.comparison.row(k, APPENDIX, {}) for k in local]
        )
    data = dict(
        board_id=board["id"],
        title=board["title"],
        intro=board["intro"],
        cards=cards,
        references=references,
        matrix=matrix,
    )
    fmt = req.get("format", "preview")
    if fmt == "html":
        if size > 96 * 1024**2:
            raise ValueError("内联图片合计超过 96 MiB，请拆分专题或使用 Markdown。")
        return html_handout(data, assets)
    if fmt == "md":
        return markdown_handout(data)
    return data


def md_inline(text):
    parts = []
    for i, part in enumerate(split_inline(text)):
        if i % 2:
            raw = part[0]
            parts.append(md(raw) if re.search(r"<\s*/?[a-zA-Z][^>]*>|!\[|\]\(", raw) else raw)
        else:
            parts.append(md(part))
    return "".join(parts)


def split_inline(text):
    pos = 0
    for m in qa.INLINE.finditer(text):
        yield text[pos : m.start()]
        yield m
        pos = m.end()
    yield text[pos:]


def md_math(tex):
    return "$$\n" + tex + "\n$$"


def md_derivation(d):
    dims = d["dimensions"]
    lines = [
        "<details>",
        "<summary>推导与量纲验算 · " + md(d["target_label"]) + "</summary>",
        "",
        "| 符号 | 形状 | 数域 | 物理含义 |",
        "|---|---|---|---|",
    ]
    for s in dims["symbols"]:
        lines.append(
            "| $"
            + s["symbol_latex"]
            + "$ | $"
            + s["shape_latex"]
            + "$ | "
            + md(s["domain_zh"])
            + " | "
            + md_inline(s["meaning_zh"])
            + " |"
        )
    lines.extend(["", md_math(dims["chain_latex"]), "", md_inline(dims["audit_zh"]), ""])
    for step in d["steps"]:
        lines.extend(
            [
                f"**{step['step_no']}. {step['tag']} · {md(step['title_zh'])}**",
                "",
                md_math(step["latex"]),
                "",
                md_inline(step["note_zh"]),
                "",
            ]
        )
    mapping = d["intuition_code"]
    lines.extend(
        [
            "**物理直觉** " + md_inline(mapping["intuition_zh"]),
            "",
            "**失效边界** " + md_inline(mapping["boundary_zh"]),
            "",
            "```python",
            mapping["code_py"].replace("```", "` ` `"),
            "```",
            "",
            "</details>",
        ]
    )
    return "\n".join(lines)


def markdown_handout(data):
    lines = ["# " + md(data["title"]), md_inline(data["intro"])]
    for i, c in enumerate(data["cards"], 1):
        ref = data["references"][c["ref"] - 1]
        lines.extend(
            [
                f"## {i}. " + md(c.get("color_label") or c.get("caption") or c.get("label")),
                f"〔{c['ref']}〕{md(ref['title'])} · {md(c['section'])} · p.{c['page']}",
            ]
        )
        if c["kind"] == "text":
            lines.append("> " + md_inline(c["quote"]))
            if c.get("en_md"):
                lines.append("**英文原段** " + md_inline(c["en_md"]))
            if c.get("zh_md"):
                lines.append("**中文精译** " + md_inline(c["zh_md"]))
            if c["comment"]:
                lines.append("**行内批注** " + md_inline(c["comment"]))
        elif c["kind"] == "figure":
            lines.append(
                "**原图索引** `" + c["fig_path"].lstrip("/") + "`（见上方来源页，高清图片随离线 HTML 提供。）"
            )
        else:
            lines.append(md_math(c["latex"]))
            if c.get("derivation"):
                lines.append(md_derivation(c["derivation"]))
        if c.get("synchronization"):
            lines.extend(
                [
                    "**同步假设** " + md_inline(c["synchronization"]),
                    "**信道与导频** " + md_inline(c["channel_and_pilots"]),
                ]
            )
        lines.append("**跨文眉批** " + md_inline(c["remark"]))
    if data["matrix"]:
        lines.extend(["## 文献横向对比", md_table(data["matrix"]["rows"], APPENDIX)])
    lines.extend(
        [
            "## 参考文献",
            *["[" + str(i) + "] " + md(r["ieee_text"]) for i, r in enumerate(data["references"], 1)],
        ]
    )
    return "\n\n".join(lines) + "\n"


class MathHTML:
    """Batch all formula rendering in one local Node process, including both languages."""

    def __init__(self, data):
        expressions = {(m[1], False) for s in qa.strings(data) for m in qa.INLINE.finditer(s)}
        required = set()
        for c in data["cards"]:
            if c["kind"] == "equation":
                required.add((c["latex"], True))
            if d := c.get("derivation"):
                required.add((d["dimensions"]["chain_latex"], True))
                required.add((d["target_latex"], True))
                required.update((st["latex"], True) for st in d["steps"])
                for s in d["dimensions"]["symbols"]:
                    required.update([(s["symbol_latex"], False), (s["shape_latex"], False)])
        ordered = sorted(expressions | required)
        if len(ordered) > 4096 or sum(len(s) for s, _ in ordered) > 500000:
            raise ValueError("单次内联公式过多，请分成较小的讨论专题。")
        self.cache = {}
        for expr, response in zip(ordered, qa.katex(ordered, render=True, mathml=True)):
            if response["ok"]:
                # HTML defines MathML/SVG namespaces implicitly. No resource URLs required.
                self.cache[expr] = re.sub(r' xmlns="http://www.w3.org/[^"]+"', "", response["html"])
            elif expr in required:
                raise ValueError("公式排版失败：" + response["error"][:160])

    def display(self, s):
        return '<div class="math">' + self.cache[s, True] + "</div>"

    def text(self, s):
        return "".join(
            self.cache.get((v[1], False), escape(v[0])) if i % 2 else escape(v)
            for i, v in enumerate(split_inline(s))
        )


def html_derivation(d, math):
    dims = d["dimensions"]
    parts = [
        '<details class="proof"><summary>推导与量纲验算 · ' + escape(d["target_label"]) + "</summary>",
        math.display(d["target_latex"]),
        "<h3>矩阵维度配平</h3>",
        '<div class="scroll"><table><thead><tr><th>符号</th><th>形状</th><th>数域</th><th>物理含义</th></tr></thead><tbody>',
    ]
    for s in dims["symbols"]:
        parts.append(
            "<tr><td>"
            + math.cache[s["symbol_latex"], False]
            + "</td><td>"
            + math.cache[s["shape_latex"], False]
            + "</td><td>"
            + math.text(s["domain_zh"])
            + "</td><td>"
            + math.text(s["meaning_zh"])
            + "</td></tr>"
        )
    parts.extend(
        [
            "</tbody></table></div>",
            math.display(dims["chain_latex"]),
            "<p>" + math.text(dims["audit_zh"]) + "</p><h3>逐步推导</h3>",
        ]
    )
    for st in d["steps"]:
        parts.extend(
            [
                '<div class="step"><b>'
                + escape(str(st["step_no"]))
                + " · "
                + math.text(st["title_zh"])
                + "</b> <small>"
                + escape(st["tag"])
                + "</small>",
                math.display(st["latex"]),
                "<p>" + math.text(st["note_zh"]) + "</p></div>",
            ]
        )
    code = d["intuition_code"]
    parts.extend(
        [
            "<h3>物理直觉</h3><p>" + math.text(code["intuition_zh"]) + "</p>",
            "<h3>失效边界</h3><p>" + math.text(code["boundary_zh"]) + "</p>",
            "<pre><code>" + escape(code["code_py"]) + "</code></pre></details>",
        ]
    )
    return "".join(parts)


def html_card(c, index, data, assets, math):
    ref = data["references"][c["ref"] - 1]
    heading = c.get("color_label") or c.get("caption") or c.get("label")
    parts = [
        f'<article class="slide"><small>证据 {index:02d}　/　来源 [{c["ref"]}]　p.{c["page"]}</small>',
        "<h2>" + math.text(heading) + '</h2><div class="layout"><div class="primary">',
    ]
    if c["kind"] == "figure":
        src = uri(assets[c["id"]].read_bytes())
        parts.append(
            '<button class="image" aria-label="原尺寸查看"><img src="'
            + src
            + '" alt="'
            + escape(c["caption"])
            + '"></button><small>点击图像查看原尺寸</small>'
        )
    elif c["kind"] == "equation":
        parts.append(math.display(c["latex"]))
    else:
        parts.append(f'<blockquote class="{c["color"]}">' + math.text(c["quote"]) + "</blockquote>")
        for key, label in [("en_md", "英文原段"), ("zh_md", "中文精译"), ("comment", "行内批注")]:
            if c.get(key):
                parts.append(f'<h3>{label}</h3><p class="{key}">' + math.text(c[key]) + "</p>")
    parts.extend(
        ['</div><aside><h3>跨文眉批</h3><p class="remark">' + math.text(c["remark"] or "—") + "</p>"]
    )
    if d := c.get("derivation"):
        parts.append(html_derivation(d, math))
    if c.get("synchronization"):
        parts.extend(
            [
                "<h3>同步假设</h3><p>" + math.text(c["synchronization"]) + "</p>",
                "<h3>信道与导频</h3><p>" + math.text(c["channel_and_pilots"]) + "</p>",
            ]
        )
    parts.extend(
        [
            "<footer><b>" + escape(ref["title"]) + "</b><br>" + escape(c["section"]) + f" · p.{c['page']}",
            "<p>" + escape(ref["ieee_text"]) + "</p></footer></aside></div></article>",
        ]
    )
    return "".join(parts)


def html_matrix(matrix, math):
    parts = [
        '<section class="slide"><h2>文献横向对比</h2><div class="scroll"><table><thead><tr><th>文献</th>',
        *["<th>" + DIMENSIONS[key] + "</th>" for key in APPENDIX],
        "</tr></thead><tbody>",
    ]
    for r in matrix["rows"]:
        parts.append("<tr><th>" + escape(r["short_title"]) + "</th>")
        for key in APPENDIX:
            c = r["cells"][key]
            parts.append(
                "<td>"
                + math.text(c["text"])
                + "<br><small>"
                + ", ".join(f"p.{p}" for p in c["pages"])
                + "</small></td>"
            )
        parts.append("</tr>")
    return "".join(parts) + "</tbody></table></div></section>"


HANDOUT_STYLE = """
body{color:#202323;overflow-wrap:anywhere}
main{margin:1.2em auto;padding:2.3vw 3vw 3rem;max-width:1500px}
nav{display:flex;align-items:center;justify-content:center;gap:.6em;flex-wrap:wrap;border-bottom:1px solid #ddd9cc}
button{font:inherit;color:#24303f;background:#fff;border:1px solid #d7d5ca;border-radius:6px;cursor:pointer;padding:4px .85em}
button:disabled{opacity:.5;cursor:default}button[aria-pressed=true]{background:#193e8b;color:white}
h1{font-size:1.6em;margin:0}h2{font-size:1.4em;margin:8px 0 24px}h3{font-size:1em;color:#11675f}
p{margin:.3em 0 1em;white-space:pre-line}header{padding-bottom:1.3em}
small,summary{font-weight:600;color:#2453a3}summary{padding:.6em 0}
.slide{border-top:1px solid #cecabe;padding:1.5em 0}
.layout{display:grid;grid-template-columns:1.35fr 1fr;gap:3vw}
.primary,aside{min-width:0}.primary{font-size:1.1em}aside{border-left:1px solid #ddd;padding-left:2vw}
aside h3:first-child{margin-top:0}.remark,pre,blockquote{padding:1em;background:#f5f4ee;border-radius:5px}
blockquote{margin:0;border-left:4px solid #b26811}.teal{border-color:#16786d}.rose{border-color:#b54350}
.en_md,footer{font-family:Georgia,"Microsoft YaHei",serif}footer{color:#515560;font-size:.9em;border-top:1px solid #ddd;padding-top:.8em}
.image{display:block;width:100%;padding:0;border:0}.image img{max-height:66vh;cursor:zoom-in}
dialog{max-width:96vw;max-height:95vh;border:0;padding:0}dialog img{max-width:none;margin:0;cursor:zoom-out}
dialog::backdrop{background:#121821de}pre{white-space:pre-wrap;font-size:.92em}
.math{padding:1em 0}.primary>.math{background:#f7f8fb;font-size:1.12em;border-radius:6px}
tr{vertical-align:top}.proof{border-block:1px solid #ddd;padding-bottom:.4em}
@media screen{body.deck .slide:not(.active){display:none}}
@media(max-width:920px){.layout{display:block}aside{margin-top:1em;border:0;padding:0}nav{font-size:.84em}}
@page{margin:16mm}
@media print{
body,main{background:white;font-size:10pt;margin:0;padding:0}
nav,dialog,.image+small{display:none!important}.layout,.slide{display:block}
aside{margin-top:1em;padding:0;border:0}h2,h3,summary{break-after:avoid}
.math,blockquote,tr,pre,.step,.image,footer,p{break-inside:avoid}
.scroll,.math{overflow:visible}table{font-size:9pt}
.image img{max-height:65vh}details::details-content{display:block;content-visibility:visible}
}
"""

# No interpolation of board content into executable code. Authorize only this script by hash.
CONTROLS = """(()=>{
const el=id=>document.getElementById(id), slides=Array.from(document.querySelectorAll('.slide'));
const zoom=el('zoom'),proofs=Array.from(document.querySelectorAll('details'));
let index=0, expanded=[];
function show(i,deck=true){
 index=Math.max(0,Math.min(i,slides.length-1));
 document.body.classList.toggle('deck',deck);
 slides.forEach((s,j)=>s.classList.toggle('active',j===index));
 el('deck').setAttribute('aria-pressed',String(deck));
 el('paper').setAttribute('aria-pressed',String(!deck));
 el('count').textContent=deck?(index+1)+' / '+slides.length:'共 '+slides.length+' 张';
 el('prev').disabled=!deck||index===0;
 el('next').disabled=!deck||index===slides.length-1;
 window.scrollTo(0,0);
}
el('prev').onclick=()=>show(index-1);
el('next').onclick=()=>show(index+1);
el('deck').onclick=()=>show(index);
el('paper').onclick=()=>show(index,false);
el('print').onclick=()=>window.print();
document.addEventListener('keydown',e=>{
 if(zoom.open||!document.body.classList.contains('deck')||e.altKey||e.metaKey||e.ctrlKey)return;
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
   e.preventDefault();show(index+(e.key==='ArrowRight'?1:-1));
 }
});
document.querySelectorAll('.image').forEach(b=>b.onclick=()=>{
 zoom.firstElementChild.src=b.firstElementChild.src;
 zoom.firstElementChild.alt=b.firstElementChild.alt;
 zoom.showModal();
});
zoom.onclick=()=>zoom.close();
window.addEventListener('beforeprint',()=>{expanded=proofs.filter(d=>!d.open);proofs.forEach(d=>d.open=true)});
window.addEventListener('afterprint',()=>expanded.forEach(d=>d.open=false));
show(0);
})();"""


def html_handout(data, assets):
    math = MathHTML(data)
    signature = base64.b64encode(sha256(CONTROLS.encode()).digest()).decode()
    policy = (
        "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; "
        "font-src data:; style-src 'unsafe-inline'; script-src 'sha256-" + signature + "'"
    )
    title = escape(data["title"])
    parts = [
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
        '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        "<title>" + title + "</title><style>",
        stylesheet(),
        HANDOUT_STYLE,
        "</style></head><body>",
        '<nav aria-label="讲义模式"><button id="deck">逐卡大屏讨论</button><button id="paper">一页长卷讲义</button>',
        '<button id="prev">← 上一张</button><span id="count"></span><button id="next">下一张 →</button>',
        '<button id="print">打印 / 保存 PDF</button></nav>',
        "<main><header><h1>" + title + "</h1><p>" + math.text(data["intro"]) + "</p></header>",
    ]
    for i, c in enumerate(data["cards"], 1):
        parts.append(html_card(c, i, data, assets, math))
    if data["matrix"]:
        parts.append(html_matrix(data["matrix"], math))
    parts.append('<section class="slide"><h2>参考文献</h2>')
    for i, r in enumerate(data["references"], 1):
        parts.append(f'<p class="en_md">[{i}] ' + escape(r["ieee_text"]) + "</p>")
    parts.extend(
        [
            '</section></main><dialog id="zoom" aria-label="原尺寸图片，按 Esc 关闭"><img alt=""></dialog>',
            "<script>",
            CONTROLS,
            "</script></body></html>",
        ]
    )
    return "".join(parts)

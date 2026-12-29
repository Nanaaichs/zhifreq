"""Bounded arXiv source reader. Never run TeX, unpack paths to disk or follow redirects."""

import gzip
import hashlib
import io
import posixpath
import re
import pack_runtime
import tarfile
import tempfile
import unicodedata
import zlib
from collections import Counter
from pathlib import Path
from urllib import error, request

import bilingual_qa as qa
from bilingual_engine import PDF_LOCK, NoRedirect, encode, protected

MIB = 1 << 20
PDF_LIMIT, SOURCE_LIMIT, EXPANDED_LIMIT = 48 * MIB, 32 * MIB, 64 * MIB
TEXT_LIMIT = 2 * MIB
ARXIV = re.compile(
    r"(?:[0-9]{2}(?:0[1-9]|1[0-2])\.[0-9]{4,5}|"
    r"[a-z][a-z0-9-]{0,30}(?:\.[A-Za-z]{2})?/[0-9]{2}(?:0[1-9]|1[0-2])[0-9]{3})"
    r"(?:v[1-9][0-9]{0,5})?"
)


class UnsafeArchive(ValueError):
    """Policy failures abort ingestion, unlike missing or unparseable TeX."""


class UnsupportedTex(ValueError):
    """A source that cannot be represented faithfully should use the PDF instead."""


def parse_arxiv_id(raw):
    if not isinstance(raw, str) or len(raw) > 180:
        raise ValueError("缺少 arXiv 编号。")
    key = re.sub(r"(?i)^arxiv:\s*", "", raw.strip())
    url = re.fullmatch(r"https://arxiv\.org/(abs|pdf)/(.+)", key)
    if url:
        key = url[2].removesuffix(".pdf") if url[1] == "pdf" else url[2]
    if not ARXIV.fullmatch(key):
        raise ValueError("仅接受 arXiv 编号或官方 abs / pdf 链接。")
    return key


def download(url, limit):
    # No user-controlled origin, arbitrary redirects or transparent decompression.
    query = request.Request(url, headers={"User-Agent": "LearningPortal/1.0 (interactive import)"})
    with request.build_opener(NoRedirect).open(query, timeout=24) as response:
        if int(response.headers.get("Content-Length") or 0) > limit:
            raise UnsafeArchive("下载文件过大。")
        return response.read(limit + 1)


def fetch(work, key, pdf=False):
    limit = PDF_LIMIT if pdf else SOURCE_LIMIT
    url = "https://arxiv.org/" + ("pdf/" + key + ".pdf" if pdf else "e-print/" + key)
    try:
        data = (work.fetcher or download)(url, limit)
    except error.HTTPError as exc:
        if not pdf and exc.code in (404, 410):
            return b""
        raise ValueError(f"arXiv 返回 HTTP {exc.code}，请稍后重试。") from None
    except OSError:
        raise ValueError("arXiv 下载失败或超时，请稍后重试。") from None
    if not isinstance(data, bytes) or len(data) > limit:
        raise UnsafeArchive(f"下载内容无效或超过 {limit // MIB} MiB。")
    if pdf and not data.startswith(b"%PDF-"):
        raise ValueError("arXiv 未返回 PDF。")
    return data


def safe_name(name):
    if (
        not name
        or len(name) > 512
        or name.startswith("/")
        or ".." in name.split("/")
        or re.search(r"[:\\\x00-\x1f]", name)
    ):
        raise UnsafeArchive("源码成员或引用路径不安全。")
    return posixpath.normpath(name)


def unpack_source(raw):
    """Read only ordinary files into a virtual filesystem. Check headers before bodies."""
    if len(raw) > SOURCE_LIMIT:
        raise UnsafeArchive("源码包超过 32 MiB。")
    try:
        if raw.startswith(b"\x1f\x8b"):
            with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:
                raw = f.read(EXPANDED_LIMIT + 1)
    except (EOFError, OSError, zlib.error):
        raise UnsafeArchive("压缩流损坏。") from None
    if len(raw) > EXPANDED_LIMIT:
        raise UnsafeArchive("解压数据超过 64 MiB。")
    if not raw or raw.startswith(b"%PDF-"):
        return {}
    if b"\0" not in raw[:512] and raw[257:262] != b"ustar":
        return {"main.tex": raw}
    files, offset, total = {}, 0, 0
    # Read individual headers, so PAX path overrides, sparse maps and long-link
    # pseudo-members cannot bypass the count, type or expansion limits.
    while offset < len(raw):
        header = raw[offset : offset + 512]
        if not header.strip(b"\0"):
            if raw[offset:].strip(b"\0"):
                raise UnsafeArchive("归档结束后仍有内容。")
            break
        try:
            entry = tarfile.TarInfo.frombuf(header, "utf-8", "strict")
        except (tarfile.TarError, UnicodeError, ValueError):
            raise UnsafeArchive("非法归档头。") from None
        name = safe_name(entry.name)
        if entry.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or entry.linkname or name == ".":
            raise UnsafeArchive("仅接受普通文件，不允许链接或特殊成员。")
        offset += 512
        total += entry.size
        if (
            len(files) >= 400
            or entry.size < 0
            or total > EXPANDED_LIMIT
            or offset + entry.size > len(raw)
            or name in files
        ):
            raise UnsafeArchive("成员重复、过多或大小无效。")
        files[name] = raw[offset : offset + entry.size]
        offset += (entry.size + 511) // 512 * 512
    return files


def strip_comments(text):
    # Match escaped backslashes in pairs before testing an unescaped percent sign.
    return re.sub(r"\\\\|\\%|%[^\r\n]*(?:\r?\n)?", lambda m: "" if m[0][0] == "%" else m[0], text)


def merge_files(files):
    docs = {}
    if (
        sum(
            len(data) for key, data in files.items() if key.lower().endswith((".tex", ".ltx", ".bib", ".bbl"))
        )
        > 8 * MIB
    ):
        raise UnsupportedTex("文本源文件总量过大")
    for key, data in files.items():
        if key.lower().endswith((".tex", ".bbl", ".bib", ".ltx")):
            try:
                text = data.decode("utf-8-sig")
            except UnicodeError:
                text = data.decode("latin1")
            docs[key] = strip_comments(text)
    roots = [
        k
        for k, t in docs.items()
        if re.search(r"\\documentclass\b", t) and r"\begin{document}" in t and k.endswith((".tex", ".ltx"))
    ]
    if not roots:
        raise UnsupportedTex("无可读主文件")
    root = min(roots, key=lambda k: (posixpath.basename(k) != "main.tex", k.count("/"), k))
    budget = [0, 0]

    def load(key, ancestors):
        budget[0] += 1
        budget[1] += len(docs[key])
        if key in ancestors or len(ancestors) >= 24 or budget[0] > 500 or budget[1] > TEXT_LIMIT:
            raise UnsupportedTex("循环引用或正文超出预算")

        def include(m):
            name = safe_name((m[1] or m[2]).strip())
            for base in (root, key):
                path = posixpath.join(posixpath.dirname(base), name)
                for candidate in (path, path + ".tex"):
                    if candidate in docs and candidate.endswith((".tex", ".ltx", ".bbl")):
                        return "\n" + load(candidate, ancestors + (key,)) + "\n"
            raise UnsupportedTex("缺少引用文件")

        return re.sub(r"\\(?:input|include)\b\s*(?:\{([^{}]+)\}|([^\s{}]+))", include, docs[key])

    return load(root, ()), docs, root


def group(text, start, op="{"):
    """Balanced TeX arguments, including nested groups and escaped delimiters."""
    while start < len(text) and text[start].isspace():
        start += 1
    if text[start : start + 1] != op:
        raise UnsupportedTex("参数缺失")
    depth, i = 1, start + 1
    close = "}" if op == "{" else "]"
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == op:
            depth += 1
        if text[i] == close:
            depth -= 1
            if depth == 0:
                return text[start + 1 : i], i + 1
        i += 1
    raise UnsupportedTex("参数未闭合")


COMMAND = re.compile(r"\\[A-Za-z@]+|\\.")
DEFINITION = re.compile(r"\\(newcommand|providecommand|renewcommand|DeclareMathOperator|def)\b\*?\s*")


def macros(preamble):
    result = {}
    for index, m in enumerate(DEFINITION.finditer(preamble)):
        if index >= 2048:
            raise UnsupportedTex("宏定义过多")
        p = m.end()
        if preamble[p : p + 1] == "{":
            name, p = group(preamble, p)
        else:
            token = COMMAND.match(preamble, p)
            if not token:
                continue
            name, p = token[0], token.end()
        if not COMMAND.fullmatch(name):
            continue
        argc, default = 0, None
        if m[1] == "def":
            args = re.compile(r"(?:#[1-4])*").match(preamble, p)
            argc, p = len(args[0]) // 2, args.end()
        else:
            option = re.compile(r"\s*\[([0-4])\]\s*").match(preamble, p)
            if option:
                argc, p = int(option[1]), option.end()
                if preamble[p : p + 1] == "[":
                    default, p = group(preamble, p, "[")
        body, _ = group(preamble, p)
        if m[1] == "DeclareMathOperator":
            body = r"\operatorname" + ("*" if "*" in m[0] else "") + "{" + body + "}"
        if m[1] != "providecommand" or name not in result:
            result[name] = (argc, default, body)
    return result


def expand_macros(text, definitions):
    """Expand only the supported pure substitutions. Charge before allocating copies."""
    fuel = [30000, TEXT_LIMIT * 4]

    def walk(s, depth):
        if depth > 16:
            raise UnsupportedTex("宏展开超过 16 层")
        i, out = 0, []
        while True:
            match = COMMAND.search(s, i)
            if not match:
                return "".join(out) + s[i:]
            out.append(s[i : match.start()])
            i = match.end()
            if match[0] not in definitions:
                out.append(match[0])
                continue
            count, default, body = definitions[match[0]]
            fuel[0] -= 1
            fuel[1] -= len(body)
            if min(fuel) < 0:
                raise UnsupportedTex("宏展开超出预算")
            args = {}
            for a in range(1, count + 1):
                while i < len(s) and s[i].isspace():
                    i += 1
                if a == 1 and default is not None:
                    if s[i : i + 1] == "[":
                        value, i = group(s, i, "[")
                    else:
                        value = default
                elif s[i : i + 1] == "{":
                    value, i = group(s, i)
                elif i < len(s):
                    token = COMMAND.match(s, i)
                    value, i = (token[0], token.end()) if token else (s[i], i + 1)
                else:
                    raise UnsupportedTex("宏实参缺失")
                args[str(a)] = value
                fuel[1] -= len(value) * body.count("#" + str(a))
                if fuel[1] < 0:
                    raise UnsupportedTex("宏参数展开超出预算")
            replaced = re.sub(r"#([1-4])", lambda m, args=args: args.get(m[1], m[0]), body)
            out.append(walk(replaced, depth + 1))

    return walk(text, 0)


def clean(value):
    return " ".join(unicodedata.normalize("NFC", value).split())


def plain(text):
    text = re.sub(r"\\(?:emph|textbf|textit|textrm|texttt|underline|mbox|protect)\{([^{}]*)\}", r"\1", text)
    text = re.sub(
        r"\\(?:maketitle|centering|noindent|smallskip|medskip|bigskip|newpage|par|appendix)\b", " ", text
    )
    text = re.sub(r"\\(?:label|bibliography|bibliographystyle|vspace|hspace)\*?\{[^{}]*\}", "", text)
    text = re.sub(r"\\\((.*?)\\\)", r"$\1$", text, flags=re.S)
    text = re.sub(r"\\(?:url|href)\{([^{}]*)\}", r"\1", text)
    chunks = re.split(r"((?<!\\)\$(?:\\.|[^$\\])+(?<!\\)\$)", text)
    for i in range(0, len(chunks), 2):
        chunks[i] = chunks[i].replace("~", " ").replace(r"\%", "%").replace(r"\&", "&")
    return clean("".join(chunks))


def arg(text, name):
    m = re.search(r"\\" + name + r"\*?\s*(?:\[[^\]]*\]\s*)?(?=\{)", text)
    return group(text, m.end())[0] if m else ""


def bibliography(body, docs, root):
    bbl = posixpath.splitext(root)[0] + ".bbl"
    text = body if r"\bibitem" in body else docs.get(bbl, "")
    if not text:
        text = "\n".join(t for k, t in sorted(docs.items()) if k.endswith(".bbl"))
    refs = {}
    split = re.split(r"\\bibitem\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}", text)
    for key, entry in zip(split[1::2], split[2::2]):
        item = entry.partition(r"\end{thebibliography}")[0].replace(r"\newblock", " ")
        refs[key] = plain(item)
    if not refs:
        entries = {}
        for k, t in docs.items():
            if not k.endswith(".bib"):
                continue
            for m in re.finditer(r"@\w+\s*\{\s*([^,\s{}]+)\s*,", t):
                raw, _ = group(t, t.index("{", m.start()))
                entries[m[1]] = clean("@" + t[m.start() + 1 : t.index("{", m.start())] + "{" + raw + "}")
        for keys in re.findall(r"\\cite\w*\{([^{}]+)\}", body):
            for key in keys.split(","):
                if key.strip() in entries:
                    refs[key.strip()] = entries[key.strip()]
        if not refs:
            refs = entries
    return [
        dict(num=str(i), ref_id="ref-" + str(i), cite_key=k, text_en=v)
        for i, (k, v) in enumerate(refs.items(), 1)
        if v
    ]


def roman(n):
    result = ""
    for value, token in [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ]:
        result += token * (n // value)
        n %= value
    return result


def table_data(raw):
    m = re.search(r"\\begin\{tabular(\*|x)?\}\s*(?:\[[^\]]*\])?", raw)
    if not m:
        raise UnsupportedTex("缺少 tabular")
    _, i = group(raw, m.end())
    if m[1]:
        _, i = group(raw, i)
    body = raw[i:].partition(r"\end{tabular")[0]
    body = re.sub(
        r"\\(?:toprule|midrule|bottomrule|hline|addlinespace)\b(?:\[[^\]]*\])?|"
        r"\\c?midrule(?:\([^)]*\))?\{[^}]+\}|\\cline\{[^}]+\}",
        "",
        body,
    )
    rows = []
    for line in re.split(r"\\\\(?:\[[^\]]*\])?|\\tabularnewline\b", body):
        if not line.strip():
            continue
        cells = []
        for s in re.split(r"(?<!\\)&", line):
            span = re.match(r"\s*\\multicolumn\{([0-9]{1,2})\}\{[^}]*\}\{(.*)\}\s*$", s, re.S)
            if span:
                cells.extend([plain(span[2])] + [""] * (int(span[1]) - 1))
            else:
                cells.append(plain(s))
        rows.append(cells)
    if len(rows) < 2 or max(map(len, rows)) > 100:
        raise UnsupportedTex("表格列或行数异常")
    width = max(map(len, rows))
    for row in rows:
        row.extend([""] * (width - len(row)))
    return dict(headers_en=rows[0], rows_en=rows[1:], headers_zh=[], rows_zh=[], render_mode="table")


def algorithm_lines(raw):
    raw = re.sub(r"\\(?:begin|end)\{algorithmic\}(?:\[\d+\])?", "", raw)
    m = re.search(r"\\caption\s*(?:\[[^\]]*\])?", raw)
    if m:
        _, end = group(raw, m.end())
        raw = raw[: m.start()] + raw[end:]
    result = []
    for line in re.split(r"\n|(?=\\(?:STATE|State|Require|Ensure|For|EndFor|If|EndIf|Return)\b)", raw):
        match = re.search(r"\\(?:Comment|COMMENT)\s*\{(.*)\}", line)
        code = plain(re.sub(r"^\s*\\(?:State|STATE)\b", "", line[: match.start()] if match else line))
        if code:
            item = dict(line_no=len(result) + 1, code_md=code)
            if match:
                item.update(comment_en=plain(match[1]), comment_zh="")
            result.append(item)
    return result


EVENT = re.compile(
    r"\\(?:(subsubsection|subsection|section)\*?\s*(?:\[[^\]]*\]\s*)?|"
    r"begin\{(figure|table|algorithm|algorithmic|equation|align|gather|multline|"
    r"IEEEeqnarray|lemma|theorem|proposition|proof|remark|itemize|enumerate)(\*?)\}|"
    r"(item)\b\s*(?:\[[^\]]*\])?)"
)
DISPLAY = ("equation", "align", "gather", "multline", "IEEEeqnarray")
NUM = dict(equation="eq_num", figure="fig_num", table="table_num", algorithm="alg_num")


def environment(text, start, name):
    """Balance like-named environments, in particular nested IEEE lists."""
    level = 1
    token = re.compile(r"\\(begin|end)\{" + re.escape(name) + r"\}")
    for match in token.finditer(text, start):
        level += 1 if match[1] == "begin" else -1
        if not level:
            return text[start : match.start()], match.end()
    raise UnsupportedTex("环境未闭合")


def display_rows(text):
    """Only top-level alignment breaks consume an equation number."""
    stack = []
    start = 0
    for m in re.finditer(r"\\(begin|end)\{([^{}]+)\}|\\\\(?:\[[^\]]*\])?", text):
        if m[1] == "begin":
            stack.append(m[2])
        elif m[1] == "end":
            if not stack or stack.pop() != m[2]:
                raise UnsupportedTex("公式内环境错配")
        elif not stack:
            yield text[start : m.start()]
            start = m.end()
    if stack:
        raise UnsupportedTex("公式内环境未闭合")
    yield text[start:]


class Article:
    def __init__(self, pdf):
        self.sections, self.notes, self.labels = [], [], {}
        self.count, self.levels = Counter(), [0] * 3
        self.media, self.pages = {}, {}
        self.page = 1
        for s in pdf["sections"]:
            for b in s["blocks"]:
                if b["kind"] in NUM:
                    self.media[b["kind"], str(b[NUM[b["kind"]]])] = b
                else:
                    for words in re.findall(r"[a-z]{4,}", b.get("en_md", "").lower()):
                        self.pages.setdefault(words, set()).add(b["page"])

    def locate(self, text):
        hits = Counter()
        for word in set(re.findall(r"[a-z]{4,}", text.lower())):
            pages = self.pages.get(word, ())
            for p in pages:
                if p >= self.page:
                    hits[p] += 1 / len(pages)
        if hits and max(hits.values()) >= 2:
            self.page = max(sorted(hits), key=hits.get)
        return self.page

    def section(self, title, level=1, number=""):
        i = len(self.sections) + 1
        if i > 1000:
            raise UnsupportedTex("章节过多")
        self.sections.append(
            dict(
                id=f"s{i:02d}",
                number=number,
                title_en=plain(title),
                title_zh="",
                level=level,
                page_start=self.page,
                page_end=self.page,
                status="uploaded",
                blocks=[],
            )
        )

    def add(self, kind, page=None, **attrs):
        self.count["blocks"] += 1
        if self.count["blocks"] > 10000:
            raise UnsupportedTex("正文块过多")
        if not self.sections:
            self.section("Main text")
        s = self.sections[-1]
        page = page or self.page
        if not s["blocks"]:
            s["page_start"] = page
        s["page_start"] = min(page, s["page_start"])
        s["page_end"] = max(page, s["page_end"])
        b = dict(block_id=s["id"] + f"b{len(s['blocks']) + 1:02d}", kind=kind, page=page, **attrs)
        s["blocks"].append(b)
        return b

    def paragraph(self, raw, kind="paragraph"):
        for fragment in re.split(r"\n\s*\n", raw):
            text = plain(fragment)
            if not text:
                continue
            self.locate(text)
            parts, i = [], 0
            while True:
                m = re.compile(r"\\footnote\s*\{").search(text, i)
                if not m:
                    break
                foot, end = group(text, m.end() - 1)
                num = str(len(self.notes) + 1)
                self.notes.append(dict(num=num, en_md=foot, zh_md="", page=self.page))
                parts.extend([text[i : m.start()], "[^" + num + "]"])
                i = end
            self.add(kind, en_md="".join(parts) + text[i:], zh_md="", source_mode="arxiv_tex")

    def media_block(self, kind, raw, star=False):
        self.count[kind] += 1
        seq = self.count[kind]
        num = roman(seq) if kind == "table" else str(seq)
        if kind == "equation":
            tag = arg(raw, "tag")
            if star and not tag:
                self.count[kind] -= 1
                self.count["unnumbered"] += 1
                num = "u" + str(self.count["unnumbered"])
            num = tag or num
        for k in re.findall(r"\\label\{([^}]+)\}", raw):
            self.labels[k] = num
        match = self.media.pop((kind, num), {})
        if kind == "table" and not match:
            match = self.media.pop((kind, str(seq)), {})
        attrs = {NUM[kind]: num, "page": match.get("page", self.page), "source_mode": "arxiv_tex"}
        if kind == "figure":
            if not match:
                raise UnsupportedTex("插图未能匹配 PDF 图号")
            self.add(
                kind,
                **attrs,
                label="Fig. " + num,
                img_url=match["img_url"],
                caption_en=plain(arg(raw, "caption")) or match["caption_en"],
                caption_zh="",
            )
            return
        attrs["crop_url"] = match.get("crop_url")
        if kind == "equation":
            tex = clean(re.sub(r"\\(?:label|tag\*?)\{[^}]+\}|\\(?:nonumber|notag)\b", "", raw))
            tex = tex.replace(r"\begin{split}", r"\begin{aligned}").replace(r"\end{split}", r"\end{aligned}")
            if "&" in tex and not tex.startswith(r"\begin{aligned}"):
                tex = r"\begin{aligned}" + tex + r"\end{aligned}"
            self.add(kind, **attrs, latex=tex, render_mode="katex", numbered=not star or bool(tag))
        elif kind == "table":
            title = "Table " + num
            self.add(
                kind,
                **attrs,
                label=title,
                caption_en=plain(arg(raw, "caption")) or title,
                caption_zh="",
                **table_data(raw),
            )
        else:
            title = "Algorithm " + num
            lines = algorithm_lines(raw)
            if not lines:
                raise UnsupportedTex("算法行为空")
            self.add(
                kind,
                **attrs,
                label=title,
                title_en=plain(arg(raw, "caption")) or title,
                title_zh="",
                lines=lines,
                render_mode="algorithm",
            )

    def parse(self, text, depth=0, prose="paragraph"):
        if depth > 12:
            raise UnsupportedTex("环境嵌套过深")
        cursor, kind = 0, prose
        while True:
            m = EVENT.search(text, cursor)
            self.paragraph(text[cursor : m.start() if m else None], kind)
            if not m:
                return
            cursor, kind = m.end(), prose
            if m[1]:
                title, cursor = group(text, cursor)
                lv = ("section", "subsection", "subsubsection").index(m[1])
                self.levels[lv] += 1
                self.levels[lv + 1 :] = [0] * (2 - lv)
                self.section(title, lv + 1, "" if "*" in m[0] else ".".join(map(str, self.levels[: lv + 1])))
            elif m[4]:
                kind = "list_item"
            else:
                env = m[2] + m[3]
                raw, cursor = environment(text, cursor, env)
                if m[2] in ("figure", "table", "algorithm", "algorithmic"):
                    raw = re.sub(r"^\s*\[[^\]]*\]", "", raw)
                if m[2] in ("enumerate", "itemize"):
                    self.parse(raw, depth + 1)
                elif m[2] in DISPLAY:
                    if m[2] == "IEEEeqnarray":
                        _, pos = group(raw, 0)
                        raw = raw[pos:]
                    rows = display_rows(raw) if m[2] in ("align", "gather", "IEEEeqnarray") else [raw]
                    for row in rows:
                        if row.strip():
                            self.media_block(
                                "equation", row, m[3] or re.search(r"\\(?:nonumber|notag)\b", row)
                            )
                elif m[2] in NUM or m[2] == "algorithmic":
                    self.media_block("algorithm" if m[2] == "algorithmic" else m[2], raw)
                else:
                    self.parse(raw, depth + 1, m[2])


def parse_source(files, pdf):
    source, docs, root = merge_files(files)
    preamble, _, body = source.partition(r"\begin{document}")
    body, terminator, _ = body.partition(r"\end{document}")
    if not terminator:
        raise UnsupportedTex("缺少正文结束标记")
    commands = macros(preamble)
    body = expand_macros(body, commands)
    if re.search(
        r"\\(?:input|include|write|openout|openin|read|directlua|catcode|csname|def|newcommand)(?![a-zA-Z])",
        body,
    ):
        raise UnsupportedTex("含动态 TeX 命令")
    refs = bibliography(body, docs, root) or pdf["references"]
    cites = {r.get("cite_key"): r["num"] for r in refs}
    body = re.sub(r"\\begin\{thebibliography\}.*?\\end\{thebibliography\}", "", body, flags=re.S)
    body = re.sub(
        r"\\cite\w*(?:\[[^\]]*\])?\{([^{}]+)\}",
        lambda m: ", ".join("[" + cites.get(k.strip(), k.strip()) + "]" for k in m[1].split(",")),
        body,
    )
    meta = dict(pdf["meta"])
    for field, cmd in [("title_en", "title"), ("authors", "author")]:
        raw = arg(preamble, cmd) or arg(body, cmd)
        if raw:
            value = plain(expand_macros(raw, commands))
            if cmd == "author":
                value = re.sub(r"\\(?:thanks|IEEEmembership)\{[^{}]*\}", "", value)
                value = [x.strip() for x in re.split(r"\s*\\and\b|,|\band\b", value) if x.strip()]
            meta[field] = value
    for env, key in [
        ("abstract", "abstract_en"),
        ("IEEEkeywords", "index_terms_en"),
        ("keywords", "index_terms_en"),
    ]:
        pattern = r"\\begin\{" + env + r"\}(.*?)\\end\{" + env + r"\}"
        found = re.search(pattern, body, re.S)
        if found:
            meta[key] = plain(found[1])
            body = body[: found.start()] + body[found.end() :]
    body = re.sub(
        r"\\\[(.*?)\\\]|\$\$(.*?)\$\$",
        lambda m: r"\begin{equation*}" + (m[1] or m[2] or "") + r"\end{equation*}",
        body,
        flags=re.S,
    )
    article = Article(pdf)
    article.parse(body)
    if not any(s["blocks"] for s in article.sections):
        raise UnsupportedTex("无可识别正文")
    # Keep PDF-only illustrations (e.g., wrapper macros), never substitute an
    # unrelated crop for a missing formula, table or algorithm.
    extra = [v for (k, n), v in article.media.items() if k == "figure"]
    if extra:
        article.section("Additional PDF figures")
        for b in extra:
            article.add(**{k: v for k, v in b.items() if k != "block_id"})
    math = []

    def resolve(v):
        if isinstance(v, list):
            return [resolve(x) for x in v]
        if isinstance(v, dict):
            return {k: resolve(x) for k, x in v.items()}
        if not isinstance(v, str):
            return v

        def replace(m):
            n = article.labels.get(m[2], m[2])
            return "(" + n + ")" if m[1] else n

        v = re.sub(r"\\(eq)?ref\{([^{}]+)\}", replace, v)
        if "$" in v:
            math.extend((t, False) for t in qa.formulas(v))
        elif v:
            qa.safe(v)
        return v

    meta, sections, notes = resolve([meta, article.sections, article.notes])
    for reference in refs:
        qa.safe(reference["text_en"])
        if "cite_key" in reference:
            qa.safe(reference["cite_key"], limit=512)
    for s in sections:
        for b in s["blocks"]:
            if b["kind"] == "equation":
                math.append((qa.safe(b["latex"]), True))
    if len(math) > 5000 or any(not r["ok"] for r in qa.katex(math)):
        raise UnsupportedTex("源码数学未通过 KaTeX")
    meta["source_mode"] = "arxiv_tex"
    return dict(pdf, sections=sections, meta=meta, footnotes=notes, references=refs)


def combine(files, pdf):
    try:
        return parse_source(files, pdf)
    except UnsafeArchive:
        raise
    except (ValueError, RecursionError) as exc:
        return dict(pdf, meta=dict(pdf["meta"], source_mode="pdf_fallback", source_warning=str(exc)[:140]))


def ingest(work, payload):
    import fitz
    from bilingual_pdf import extract_pdf

    doc_id = payload.get("catalog_id")
    raw = payload.get("arxiv_id", payload.get("id", payload.get("raw")))
    doc = None
    if doc_id is not None:
        if not isinstance(doc_id, str) or doc_id not in work.lib.docs:
            raise ValueError("库内文献编号无效。")
        doc = work.lib.docs[doc_id]
        key = parse_arxiv_id(doc["doi_or_arxiv"])
        if raw is not None and parse_arxiv_id(raw) != key:
            raise ValueError("arXiv 编号或版本与本地论文不一致。")
    else:
        key = parse_arxiv_id(raw)
        doc_id = "arxiv_" + re.sub(r"[/.-]", "_", key.lower())
    folder = work.folder(doc_id)
    with work.lock:
        if doc_id in work.jobs:
            raise ValueError("文献正在处理中。")
        if (folder / "edition.json").exists():
            current = work.load(doc_id)
            if current["meta"].get("doi_or_arxiv") != "arXiv:" + key:
                raise ValueError("该文已有其他译本，请先备份并移除该译本。")
            return current
        work.jobs[doc_id] = None
    try:
        raw = fetch(work, key)
        files = unpack_source(raw)
        protected(work.base).mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=work.base, prefix=".ingest-") as tmp:
            stage = Path(tmp) / "edition"
            stage.mkdir()
            if doc:
                path = work.lib.file("/" + doc["viewer_rel_path"])
            else:
                path = stage / "source.pdf"
                path.write_bytes(fetch(work, key, True))
            if raw:
                (stage / "source.eprint").write_bytes(raw)
            try:
                with PDF_LOCK:
                    with fitz.open(path) as reader:
                        if reader.needs_pass or not reader.is_pdf or not 0 < len(reader) <= 1000:
                            raise ValueError
                    pdf = extract_pdf(path, stage, doc_id, "catalog" if doc else "external")
            except Exception as exc:
                raise ValueError("PDF 损坏、加密或无可用文字层。") from exc
            edition = combine(files, pdf)
            if doc:
                edition["viewer_pdf_url"] = "/" + doc["viewer_rel_path"]
                edition["meta"].update({k: doc[k] for k in ("title_zh", "venue", "year")})
            else:
                edition["meta"]["venue"] = "arXiv"
            edition["meta"]["doi_or_arxiv"] = "arXiv:" + key
            edition["status"] = "uploaded"
            for s in edition["sections"]:
                s["status"] = "uploaded"
            edition["progress"]["total_sections"] = len(edition["sections"])
            edition["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
            work.writer(stage / "edition.json", encode(edition))
            with work.lock:
                if folder.exists():
                    raise ValueError("目标已有文件，未覆盖。")
                pack_runtime.publish(stage, folder)
            return edition
    finally:
        with work.lock:
            work.jobs.pop(doc_id, None)

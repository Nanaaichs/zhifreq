"""Read IEEE columns in publication order and keep the PDF as the visual authority.

No OCR is guessed: display math, diagrams, tables and algorithms keep their
240-dpi source, and two-column prose gets shared, section-sized visual context.
"""

import re
import unicodedata
from datetime import datetime
from pathlib import Path

import fitz


_DPI = 240
_FIG = re.compile(r"^(?:Fig(?:ure)?\.?)\s*(\d+[a-z]?)\s*[.:]\s*(.*)", re.I)
_TABLE = re.compile(r"^TABLE\s+([IVXLC]+|\d+)[.:]?\s*(.*)")
_ALG = re.compile(r"^Algorithm\s+(\d+)[.:]?\s*(.*)", re.I)
# In IEEE papers 'C.' almost always means subsection C, never section 100.
_MAIN = re.compile(r"^([IVX]+|\d+)\.\s+(.+)")
_SUB = re.compile(r"^([A-Z]|\d+(?:\.\d+)+)\.?\s+(.+)")
_INLINE = re.compile(r"^(\d+|[a-z])\)\s+(.+)")
_LABEL = re.compile(r"^([,.;:]?\s*)\((\d+[a-z]?)\)$")
_FOOTNOTE = re.compile(r"^(\d{1,2})\s*(?=[^\d])(.+)")
_ABSTRACT = re.compile(r"^abstract\s*[—–:.-]*\s*", re.I)
_INDEX = re.compile(r"^(?:Index Terms|Key\s*words)\s*[—–:.-]*\s*", re.I)
_REFS = re.compile(r"^(?:[IVXL]+\.\s+)?(?:REFERENCES|BIBLIOGRAPHY)$", re.I)
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\uE000-\uF8FF\uFFFD]")
_CONTINUE = re.compile(
    r"(?:squares|high|link|Gaussian|noise|Model|two|multi|pre|non|single|time|phase|"
    r"signal|data|state|end|deep|neural|model|real|low|cross|user|down|uplink|"
    r"satellite|frequency|large|SNR|full|line|block|CSI|channel|multiuser|long)-$"
)


def _clean(text):
    text = unicodedata.normalize("NFKC", text.replace("¨o", "ö").replace("¨u", "ü"))
    text = _CONTROL.sub(" ", text)
    return " ".join(text.split())


def _join(a, b):
    if not a or not b:
        return a or b
    if a.endswith("-"):
        compound = (
            _CONTINUE.search(a)
            or (a.endswith("inter-") and not b.startswith("ference"))
            or b[:1].isupper()
            or b[0].isdigit()
        )
        if b.startswith("ple") and a.endswith("multi-"):
            compound = False
        return (a if compound else a[:-1]) + b
    if re.search(r"https?://\S+[./]$", a) and not b.startswith("["):
        return a + b
    if b[0] in ",;.)]" or a.endswith(("(", "[")):
        return a + b
    return a + " " + b


def _text(lines):
    result = ""
    for line in lines:
        result = _join(result, line.text)
    return result


def _union(rects):
    it = iter(rects)
    rect = fitz.Rect(next(it))
    for r in it:
        rect |= r
    return rect


def _expand(rect, delta):
    return rect + (-delta, -delta, delta, delta)


class _Line:
    def __init__(self, data, page, index, block):
        self.page, self.index, self.block = page, index, block
        self.rect = fitz.Rect(data["bbox"])
        self.spans = data["spans"]
        self.font = self.spans[0]["font"]
        self.size = max(s["size"] for s in self.spans)
        self.raw = "".join(s["text"] for s in self.spans)
        self.text = _clean(self.raw)
        self.col = int(self.rect.x0 >= page.rect.width / 2 - 1)
        self.margin = page.rect.width * (0.51 if self.col else 0.08)
        self.indent = self.rect.x0 - self.margin
        self.inset = abs(self.indent - 10) < 2.4


def _read_page(page):
    groups = []
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES
    for i, block in enumerate(page.get_text("dict", flags=flags)["blocks"]):
        lines = [_Line(d, page, j, i) for j, d in enumerate(block["lines"]) if d["spans"]]
        if not lines:
            continue
        text = _text(lines)
        rect = fitz.Rect(block["bbox"])
        if (
            rect.y1 < page.rect.height * 0.055
            or rect.y0 > page.rect.height * 0.96
            or "Authorized licensed use limited to" in text
            or "Downloaded on " in text
            and "IEEE Xplore" in text
        ):
            continue
        if page.number == 0 and (
            re.match(r"^(?:Manuscript (?:received|submitted)|Received (?:\d|[A-Z][a-z]))", text)
            or rect.y0 > 0.78 * page.rect.height
            and re.search(r"Personal use|©|All rights reserved|IEEE author", text, re.I)
        ):
            continue
        groups.append(lines)

    # Reorder whole blocks; sorting every individual glyph by y would corrupt
    # subscripts, fractions and run-in headings. Wide head matter comes first.
    def key(group):
        rect = _union(line.rect for line in group)
        column = -1 if rect.width > page.rect.width * 0.54 else group[0].col
        return column, rect.y0, group[0].block

    return sorted(groups, key=key)


def _graphics(page):
    # Merge nearby marks in both axes; retain narrow table rules. A rectangular
    # path or a separate bitmap is not necessarily a complete original figure.
    parts = [d["rect"] for d in page.get_drawings()]
    parts.extend(fitz.Rect(i["bbox"]) for i in page.get_image_info())
    groups = []
    rules = []
    for r in sorted(parts, key=lambda b: b.y0):
        if r.width + r.height < 2 or r.width > 0.94 * page.rect.width or r.height > 0.88 * page.rect.height:
            continue
        if r.height <= 2 and r.width > page.rect.width * 0.27:
            rules.append(r)
        box = _expand(r, 1)
        merged = [a for a in groups if _expand(a, 10).intersects(box)]
        for old in merged:
            groups.remove(old)
            box |= old
        groups.append(box)
    return [g for g in groups if g.width >= 15 and g.height >= 9], rules


def _save(page, box, directory, name):
    clip = box & page.rect
    if clip.width < 1 or clip.height < 1:
        raise ValueError("PDF 含空切片，请检查原页面。")
    page.get_pixmap(clip=clip, dpi=_DPI, alpha=False).save(str(directory / (name + ".png")))


def _region(page, label, graphics, kind):
    # Choose the row nearest the caption first. A spanning figure can have
    # separated panels and a caption narrower than the illustration itself.
    top = kind == "figure"
    center = (label.x0 + label.x1) / 2
    candidates = []
    for box in graphics:
        gap = label.y0 - box.y1 if top else box.y0 - label.y1
        if -3 <= gap <= 55 and (
            box.x0 - 4 < center < box.x1 + 4 or min(box.x1, label.x1) - max(box.x0, label.x0) > 10
        ):
            candidates.append((max(0, gap), box))
    if not candidates:
        return None
    first = min(candidates, key=lambda z: z[0])[1]
    wide = (
        label.width > 0.44 * page.rect.width
        or first.x0 < 0.48 * page.rect.width
        and first.x1 > 0.52 * page.rect.width
    )
    panels = [first]
    for b in graphics:
        if not wide and (b.x0 + b.x1 > page.rect.width) != (center > page.rect.width / 2):
            continue
        if abs(b.y1 - first.y1) < 14 and min(b.y1, first.y1) > max(b.y0, first.y0):
            panels.append(b)
    return _expand(_union(panels), 4)


def _text_region(page, cap, lines, before):
    # Fallback for figures made only of text or tables with thin isolated rules.
    full = cap.width > 0.43 * page.rect.width or cap.x0 < page.rect.width * 0.5 < cap.x1
    left = 0 if cap.x0 < page.rect.width * 0.5 or full else page.rect.width * 0.5
    right = page.rect.width if left or full else page.rect.width * 0.5
    near = []
    for ln in lines:
        if not left <= ln.rect.x0 < right:
            continue
        if before and ln.rect.y1 <= cap.y0 or not before and ln.rect.y0 >= cap.y1:
            near.append(ln)
    near.sort(key=lambda ln: ln.rect.y0, reverse=before)
    pieces = []
    for ln in near:
        if ln.size >= 9 and len(ln.text) > 40 and ln.indent < 13:
            break
        pieces.append(ln.rect)
    if pieces:
        return _expand(_union(pieces), 3)
    y0, y1 = (
        (max(40, cap.y0 - 185), cap.y0 - 1)
        if before
        else (cap.y1 + 1, min(page.rect.height - 30, cap.y1 + 185))
    )
    return fitz.Rect(left + 5, y0, right - 5, y1)


def _alg_lines(lines):
    records = []
    for line in lines:
        t = line.text
        match = re.match(r"^(\d{1,3})\s*:?\s*(.*)$", t)
        if match and line.indent <= 12 and line.size >= 7.5:
            records.append({"line_no": int(match[1]), "code_md": match[2]})
        elif records:
            records[-1]["code_md"] = _join(records[-1]["code_md"], t)
        elif t:
            records.append({"line_no": 1, "code_md": t})
    return records


def _floats(page, groups, directory, prefix, table_index):
    lines = [ln for group in groups for ln in group]
    media = {}
    removed = set()
    caps = []
    for i, group in enumerate(groups):
        text = _text(group)
        if group[0].size < 11 and (_FIG.match(text) or _TABLE.match(text) or _ALG.match(text)):
            caps.append(i)
    if not caps:
        return media, removed
    graphics, rules = _graphics(page)
    for index in caps:
        label_lines = list(groups[index])
        leader = label_lines[0]
        if leader in removed or leader.size > 10.5:
            continue
        text = _text(label_lines)
        fig, table, alg = _FIG.match(text), _TABLE.match(text), _ALG.match(text)
        if fig and leader.size > 9.5 and not re.match(r"^Fig(?:ure)?\.?\s*\d+[\.:]\s*$", leader.text):
            continue
        if table and not table[2]:
            # A page-wide title sorts before its narrow, centred TABLE label.
            # Find the text geometrically, not by the order of the column stream.
            centre = (leader.rect.x0 + leader.rect.x1) / 2
            candidates = [
                g
                for g in groups
                if 0 <= g[0].rect.y0 - leader.rect.y1 < 10
                and g[0].size <= 9.5
                and g[0].rect.x0 - 4 <= centre <= g[0].rect.x1 + 4
            ]
            if candidates:
                nxt = min(candidates, key=lambda g: g[0].rect.y0)
                label_lines.extend(nxt)
                table = _TABLE.match(_text(label_lines))
        cap = _union(ln.rect for ln in label_lines)
        if alg:
            left = leader.margin
            horizontal = sorted(r.y0 for r in rules if r.x0 - 7 <= left <= r.x0 + 7)
            start = max((y for y in horizontal if cap.y0 - 10 <= y <= cap.y0 + 2), default=cap.y0)
            end = min((y for y in horizontal if y > cap.y1 + 9), default=None)
            if not end:
                end = min(
                    (
                        line.rect.y0
                        for line in lines
                        if line.col == leader.col
                        and line.rect.y0 > cap.y1 + 25
                        and line.indent < 2
                        and len(line.text) > 45
                    ),
                    default=page.rect.height - 34,
                )
            box = fitz.Rect(left - 3, start - 3, left + page.rect.width * 0.41 + 3, end + 2)
            kind, stem = "algorithm", "alg" + alg[1]
            content = [line for line in lines if line not in label_lines and box.contains(line.rect.tl)]
            attrs = dict(
                alg_num=alg[1],
                label="Algorithm " + alg[1],
                title_en=alg[2],
                title_zh="",
                lines=_alg_lines(content),
                render_mode="crop_fallback",
            )
        else:
            kind = "figure" if fig else "table"
            box = _region(page, cap, graphics, kind) or _text_region(page, cap, lines, bool(fig))
            if fig:
                stem = "fig" + fig[1]
                attrs = dict(fig_num=fig[1], label="Fig. " + fig[1], caption_en=fig[2], caption_zh="")
            else:
                table_index[0] += 1
                stem = "table" + str(table_index[0])
                attrs = dict(
                    table_num=table[1],
                    label="Table " + table[1],
                    caption_en=table[2],
                    caption_zh="",
                    headers_en=[],
                    headers_zh=[],
                    rows_en=[],
                    rows_zh=[],
                    render_mode="crop_fallback",
                )
        _save(page, box, directory, stem)
        attrs["img_url" if fig else "crop_url"] = prefix + stem + ".png"
        area = [line for line in lines if box.contains((line.rect.tl + line.rect.br) * 0.5)]
        if kind != "figure" and area:
            attrs["source_text"] = _text(area)
        media[leader] = dict(kind=kind, page=page.number + 1, **attrs)
        removed.update(area)
        removed.update(label_lines)
    return media, removed


def _math(ln):
    # A prose line can start in a math font after wrapping an inline expression.
    if any("Times" in s["font"] and re.search(r"\b[A-Za-z]{3,}\s+[A-Za-z]{2,}", s["text"]) for s in ln.spans):
        return False
    if "CM" in ln.font or "Symbol" in ln.font or ln.size < 8:
        return True
    if ln.text in {"where", "as", "with", "and", "is", "of", "in", "if", "for", "on", "by"}:
        return False
    if re.search(r"[A-Za-z]{3}", ln.text):
        return False
    return True


def _equations(page, lines, media, removed, directory, prefix):
    # Formula numbers sit flush right while references such as "using (1)"
    # occupy a prose line. Include split superscripts and fraction fragments.
    for col in (0, 1):
        column = [line for line in lines if line.col == col and line not in removed]

        def number(ln):
            m = _LABEL.match(ln.text)
            if m and ln.size > 8 and abs(ln.rect.x1 - page.rect.width * (0.49 if col == 0 else 0.92)) < 8:
                return m[2]

        marks = {i: number(ln) for i, ln in enumerate(column) if number(ln)}
        for i, num in marks.items():
            anchor = column[i]
            start = i
            while start and start - 1 not in marks and _math(column[start - 1]):
                prev = column[start - 1]
                if max(0, column[start].rect.y0 - prev.rect.y1) > 16 or prev in removed:
                    break
                start -= 1
            if start == i:
                start = max(0, i - 1)
            end = i + 1
            while end < len(column) and end not in marks and _math(column[end]):
                if column[end].rect.y0 > anchor.rect.y1 + 6:
                    break
                if end + 1 < len(column) and any(
                    k in marks and column[k].block == column[end].block
                    for k in range(end, min(len(column), end + 18))
                ):
                    break
                end += 1
            parts = column[start:end]
            box = _union(line.rect for line in parts)
            upper = max(
                (ln.rect.y1 for ln in column[max(0, start - 8) : start] if ln.rect.y0 < box.y0), default=0
            )
            lower = min(
                (ln.rect.y0 for ln in column[end : end + 8] if ln.rect.y1 > box.y1), default=page.rect.height
            )
            # Font boxes may overlap the adjacent line by a fraction of a point.
            top = max(box.y0 - 4, min(upper + 0.6, box.y0 + 2))
            bottom = min(box.y1 + 4, max(lower - 0.6, box.y1 - 1))
            clip = fitz.Rect(box.x0 - 5, top, box.x1 + 4, bottom)
            stem = "eq" + num
            _save(page, clip, directory, stem)
            media[parts[0]] = dict(
                kind="equation",
                page=page.number + 1,
                eq_num=num,
                latex="",
                crop_url=prefix + stem + ".png",
                render_mode="crop_fallback",
                source_text=_text(parts),
            )
            removed.update(parts)


def _metadata(doc, groups):
    md = doc.metadata or {}
    abstract = next((i for i, g in enumerate(groups) if _ABSTRACT.match(g[0].text)), None)
    # Without an Abstract heading there is no evidence that the first two
    # extracted blocks are disposable. Retain the text for alignment.
    front = groups[:abstract] if abstract is not None else []
    title = md.get("title") or (_text(front[0]) if front else groups[0][0].text if groups else "")
    authors = md.get("author") or (_text(front[1]) if len(front) > 1 else "")
    authors = re.sub(
        r"\s*,\s*(?:(?:Graduate Student|Student|Senior|Life|Associate)\s+)?(?:Member|Fellow)\s*,\s*IEEE\b",
        "",
        authors,
    )
    authors = [_clean(s) for s in re.split(r"(?:,\s*(?:and\s+)?|;|\s+and\s+)", authors) if s.strip()]
    subject = md.get("subject") or ""
    full = subject + " " + doc[0].get_text()
    year = re.search(r"\b(19[89]\d|20\d\d)\b", full)
    doi = re.search(r"\b10\.\d{4,9}/[\w.-]+", full)
    arxiv = re.search(r"arXiv:\s*(\d{4}\.\d{4,6}(?:v\d+)?)", full, re.I)
    venue = subject.split(";")[0] if ";" in subject else ""
    return dict(
        title_en=_clean(title),
        title_zh="",
        authors=authors,
        venue=_clean(venue),
        year=int(year[0]) if year else None,
        doi_or_arxiv=doi[0].rstrip(".") if doi else ("arXiv:" + arxiv[1] if arxiv else ""),
        abstract_en="",
        abstract_zh="",
        index_terms_en="",
        index_terms_zh="",
    ), {line for group in front for line in group}


class _Edition:
    def __init__(self, doc, directory, identifier, kind, meta):
        self.doc = doc
        self.directory = directory
        self.prefix = f"/api/bilingual/assets/{identifier}/crops/"
        self.sections = []
        self.footnotes = []
        self.refs = []
        self.current = None
        self.last = None
        self.mode = None
        self.meta = meta
        self.layouts = {}
        self.data = dict(
            id=identifier,
            source_kind=kind,
            catalog_id=identifier if kind == "catalog" else None,
            viewer_pdf_url=f"/api/bilingual/assets/{identifier}/source.pdf",
            page_count=len(doc),
            status="prepared",
            meta=meta,
            terminology=dict(symbols=[], novel_terms=[], matched_term_ids=[]),
            sections=self.sections,
            footnotes=self.footnotes,
            references=self.refs,
        )

    def section(self, p, n, title, level):
        self.current = dict(
            id=f"s{len(self.sections) + 1:02d}",
            number=n,
            title_en=title,
            title_zh="",
            level=level,
            page_start=p,
            page_end=p,
            status="prepared",
            blocks=[],
        )
        self.sections.append(self.current)
        self.last = self.mode = None

    def block(self, **data):
        if self.current is None:
            self.section(data["page"], "", "Main text", 1)
        blocks = self.current["blocks"]
        record = dict(block_id=self.current["id"] + f"b{len(blocks) + 1:02d}", **data)
        blocks.append(record)
        self.current["page_end"] = data["page"]
        return record

    def visual(self, line, target):
        # One clip per section, sheet and column. Several paragraphs can refer
        # to one asset; the model client can deduplicate the URLs per request.
        sid = self.current["id"] if self.current else "meta"
        key = (sid, line.page.number, line.col)
        if key not in self.layouts:
            self.layouts[key] = (fitz.Rect(line.rect), "text" + str(len(self.layouts) + 1))
        rect, name = self.layouts[key]
        rect.include_rect(line.rect)
        urls = target.setdefault("layout_urls", [])
        url = self.prefix + name + ".png"
        if url not in urls:
            urls.append(url)

    def page(self, lines, media, removed, front):
        i = 0
        while i < len(lines):
            line = lines[i]
            p = line.page.number + 1
            t = line.text
            i += 1
            if line in media:
                self.block(**media[line])
                if media[line]["kind"] == "equation":
                    self.last = None
            if line in removed or line in front or not t:
                continue
            if _REFS.match(t):
                self.mode = "references"
                continue
            if self.mode == "references":
                if line.index == 0 and self.refs and re.search(r"\breceived\b|\bwas born\b", t, re.I):
                    self.section(p, "", "Author Biographies", 1)
                    self.mode = "bio"
                else:
                    ref = re.match(r"^\[(\d+)\]\s*(.*)", t)
                    if ref:
                        self.refs.append(dict(num=ref[1], ref_id="ref-" + ref[1], text_en=ref[2]))
                    elif self.refs:
                        r = self.refs[-1]
                        r["text_en"] = _join(r["text_en"], t)
                    continue
            if self.mode == "bio":
                if line.index == 0:
                    self.last = self.block(kind="paragraph", page=p, en_md="", zh_md="")
                self.last["en_md"] = _join(self.last["en_md"], t)
                self.visual(line, self.last)
                continue
            foot = _FOOTNOTE.match(t)
            if (
                foot
                and line.spans[0]["size"] < 7.5
                and line.rect.y0 > line.page.rect.height * 0.59
                and 3 < line.indent < 12
            ):
                record = dict(num=foot[1], page=p, en_md=foot[2], zh_md="")
                self.footnotes.append(record)
                self.visual(line, record)
                while i < len(lines) and lines[i].block == line.block:
                    extra = lines[i]
                    if _FOOTNOTE.match(extra.text) and 3 < extra.indent < 12 and extra.spans[0]["size"] < 7.5:
                        break
                    record["en_md"] = _join(record["en_md"], extra.text)
                    self.visual(extra, record)
                    i += 1
                continue
            if _ABSTRACT.match(t) and not self.sections:
                self.mode = "abstract_en"
                t = _ABSTRACT.sub("", t)
            elif _INDEX.match(t) and not self.sections:
                self.mode = "index_terms_en"
                t = _INDEX.sub("", t)
            elif _MAIN.match(t) or (
                t.upper().startswith("APPENDIX")
                or t.upper() in ("ACKNOWLEDGMENT", "ACKNOWLEDGMENTS", "ACKNOWLEDGEMENTS", "ACKNOWLEDGEMENT")
            ):
                head = _MAIN.match(t)
                title = head[2] if head else t
                while (
                    i < len(lines)
                    and lines[i].block == line.block
                    and len(lines[i].text) > 3
                    and lines[i].text.isupper()
                ):
                    title = _join(title, lines[i].text)
                    i += 1
                self.section(p, head[1] if head else "", title, 1)
                continue
            elif self.mode in ("abstract_en", "index_terms_en"):
                if self.mode == "index_terms_en" and line.size > 9.5 and line.index == 0:
                    self.mode = None
                else:
                    self.meta[self.mode] = _join(self.meta[self.mode], t)
                    self.visual(line, self.meta)
                    continue
            if self.mode in ("abstract_en", "index_terms_en"):
                self.meta[self.mode] = _join(self.meta[self.mode], t)
                self.visual(line, self.meta)
                continue
            head = _SUB.match(t)
            if (
                head
                and (line.index == 0 or ("Ital" in line.font and line.indent < 2))
                and not t.endswith(".")
                and t[1] != " "
            ):
                self.section(p, head[1], head[2], 2)
                continue
            if (
                line.indent < 2
                and line.index == 0
                and "Ital" in line.font
                and 6 <= len(t) < 68
                and t[-1].isalpha()
            ):
                if all("Ital" in s["font"] for s in line.spans):
                    self.section(p, "", t, 2)
                    continue
            inline = _INLINE.match(t)
            if inline and line.inset and "Ital" in line.font:
                title = inline[2]
                while (
                    ":" not in title and i < len(lines) and lines[i].block == line.block and len(title) < 165
                ):
                    title = _join(title, lines[i].text)
                    i += 1
                title, _, t = title.partition(":")
                self.section(p, inline[1], title, 3)
                t = t.strip()
                if not t:
                    continue
            if line.size > 20 and len(t) == 1 and i < len(lines):
                t += lines[i].text
                i += 1
            if len(line.spans) > 1:
                for span in line.spans:
                    if (
                        span["flags"] & 1
                        and span["text"].isnumeric()
                        and span["size"] < 8
                        and ("Times" in span["font"] or "Nimbus" in span["font"])
                    ):
                        t = re.sub(
                            r"(?<=[\w.])" + span["text"] + r"(?= |$)", "[^" + span["text"] + "]", t, count=1
                        )
            label = re.match(r"^(Remark|Lemma|Theorem|Proposition|Corollary|Definition|Proof)\b", t)
            bullet = t.startswith(("•", "●", "▪"))
            if (
                not self.last
                or bullet
                or line.inset
                or label
                or self.last["kind"] == "list_item"
                and line.indent < 3
                and len(t) > 30
            ):
                kind = "list_item" if bullet else "paragraph"
                if label:
                    kind = (
                        label[1].lower()
                        if label[1] in ("Proof", "Remark", "Lemma", "Proposition")
                        else "theorem"
                    )
                self.last = self.block(kind=kind, page=p, en_md="", zh_md="")
            self.last["en_md"] = _join(self.last["en_md"], t.lstrip("•●▪ "))
            self.current["page_end"] = p
            self.visual(line, self.last)

    def finish(self):
        if not self.sections:
            raise ValueError("未找到可提取的正文文本层，请提供有文字层的 PDF。")
        for (_, page, _), (rect, name) in self.layouts.items():
            _save(self.doc[page], _expand(rect, 2), self.directory, name)
        self.data["progress"] = dict(
            total_sections=len(self.sections),
            completed_sections=0,
            current_sections=[],
            updated_at=datetime.now().isoformat(timespec="seconds"),
            error="",
        )
        return self.data


def extract_pdf(pdf_path, output_dir, trans_id, source_kind="catalog"):
    """Read one document, writing only image assets below output_dir/crops."""
    directory = Path(output_dir) / "crops"
    directory.mkdir(parents=True, exist_ok=True)
    with fitz.open(pdf_path) as doc:
        if not doc.is_pdf or doc.needs_pass or not len(doc):
            raise ValueError("不是有效的未加密 PDF。")
        table_index = [0]
        for page in doc:
            groups = _read_page(page)
            front = set()
            if page.number == 0:
                meta, front = _metadata(doc, groups)
                edition = _Edition(doc, directory, trans_id, source_kind, meta)
            media, removed = _floats(page, groups, directory, edition.prefix, table_index)
            lines = [line for group in groups for line in group]
            _equations(page, lines, media, removed, directory, edition.prefix)
            edition.page(lines, media, removed, front)
        return edition.finish()

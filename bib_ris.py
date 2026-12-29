"""Offline bibliography import. Attachment strings are identifiers, never file access paths."""
from collections import Counter, defaultdict
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote

DOI = re.compile(r"10\.\d{4,9}/[-._;()/:A-Z0-9+]+", re.I | re.ASCII)
TYPES = {"article", "book", "inbook", "incollection", "inproceedings", "conference",
         "mastersthesis", "phdthesis", "techreport", "misc", "unpublished", "proceedings"}
_ACCENTS = dict(zip("'`^\"~= .uvHckr", "\u0301\u0300\u0302\u0308\u0303\u0304 \u0307\u0306\u030c\u030b\u0327\u0328\u030a"))


def clean(value):
    return " ".join(str(value or "").split()).replace("\0", "")


def plain(value):
    s = re.sub(r"\\(['`^\"~=.uvHckr])\s*\{?([A-Za-z])\}?",
               lambda m: m[2] + _ACCENTS[m[1]], value)
    s = re.sub(r"\\([&%$#_{}])", r"\1", s)
    s = re.sub(r"\\(?:textit|emph|textbf|textrm|mathrm|url)\b", "", s)
    return unicodedata.normalize("NFC", clean(s.translate(str.maketrans("", "", "{}"))
                                               .replace("---", "—").replace("--", "–")))


def normalize_doi(value):
    m = DOI.fullmatch(re.sub(r"^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)", "", clean(value), flags=re.I))
    return m[0].lower() if m and ".." not in m[0] and "//" not in m[0] and len(m[0]) <= 250 else ""


def _split(s, sep):
    """Split at the outer level, respecting quotes, braced corporate authors and escapes."""
    depth = 0
    quote = escape = False
    start = 0
    pattern = re.compile(sep, re.I)
    for i, c in enumerate(s):
        if escape:
            escape = False
        elif c == "\\":
            escape = True
        elif c == "{":
            depth += 1
        elif c == "}" and depth:
            depth -= 1
        elif not depth and c == '"':
            quote = not quote
        elif i >= start and not depth and not quote and (m := pattern.match(s, i)):
            yield s[start:i].strip()
            start = m.end()
    yield s[start:].strip()


def _bib(s):
    pos = 0
    while m := re.compile(r"@(\w+)\s*([{(])").search(s, pos):
        begin = m.end()
        delim = "}" if m[2] == "{" else ")"
        depth = 0
        quote = escape = False
        for pos in range(begin, len(s)):
            c = s[pos]
            if escape:
                escape = False
            elif c == "\\":
                escape = True
            elif not depth and c == '"':
                quote = not quote
            elif not depth and not quote and c == delim:
                break
            elif c == "{":
                depth += 1
            elif c == "}" and depth:
                depth -= 1
        else:
            break
        fields = iter(_split(s[begin:pos], ","))
        pos += 1
        kind = m[1].lower()
        if kind in ("comment", "string", "preamble"):
            continue
        data = {"kind": kind, "key": next(fields, "")}
        for field in fields:
            key, equal, value = field.partition("=")
            if equal:
                parts = _split(value.strip(), "#")
                data[key.lower().strip()] = "".join(
                    v[1:-1] if (v[:1], v[-1:]) in (("{", "}"), ('"', '"')) else v for v in parts)
        data["authors"] = list(_split(data.get("author", ""), r"\s+and\s+"))
        yield data


_TAGS = {tag: field for field, tags in {
    "type": "TY RT", "title": "TI T1", "authors": "AU A1",
    "journal": "JO JF T2 JA J2", "year": "PY Y1 YR", "doi": "DO DI",
    "abstract": "AB N2", "keywords": "KW K1", "file": "L1 L2 UL UR LK",
    "volume": "VL VO", "number": "IS", "pages": "SP", "end": "EP", "key": "ID",
}.items() for tag in tags.split()}


def _ris(s):
    d = defaultdict(list)
    last = None
    for line in [*s.splitlines(), "ER  -"]:
        m = re.match(r"^([A-Z][0-9A-Z])(?:[ \t]+-?[ \t]*|$)(.*)", line.strip())
        if not m:
            if line.strip() and last:
                d[last][-1] += " " + line.strip()
            continue
        tag, v = m.groups()
        if tag in ("RT", "TY", "ER") and d:
            data = {k: vals[0] for k, vals in d.items()}
            for k in ("keywords", "file"):
                data[k] = "; ".join(d.get(k, []))
            data["authors"] = [a for x in d["authors"]
                               for a in re.split(r"[;；、]|(?<=[一-鿿])[,，](?=\s*[一-鿿])", x)]
            code = data.get("type", "").upper()
            data["kind"] = {"CONF": "inproceedings", "CPAPER": "inproceedings",
                            "THES": "phdthesis", "RPRT": "techreport", "BOOK": "book"}.get(code, "article")
            if data.get("end"):
                data["pages"] = data.get("pages", "") + "–" + data["end"]
            d.clear()
            yield data
        last = _TAGS.get(tag)
        if last:
            d[last].append(v.strip())


def _name(value):
    if value.strip().startswith("{"):
        return plain(value)
    parts = [clean(p) for p in plain(value).split(",")]
    return clean(" ".join([parts[-1], *parts[:-1]]))


def parse(text):
    if not isinstance(text, str) or len(text) > 32 * 1024 * 1024:
        raise ValueError("题录须为不超过 32 MiB 的文本")
    text = text.lstrip("\ufeff")
    records = []
    for d in (_bib(text) if re.search(r"(?m)^\s*@\w+\s*[{(]", text) else _ris(text)):
        if not d.get("title"):
            continue
        files = d.get("file", "")
        doi = normalize_doi(d.get("doi"))
        if not doi and (link := re.search(r"https?://(?:dx\.)?doi\.org/([^; \n]+)", files)):
            doi = normalize_doi(link[1])
        year = re.search(r"\b(?:18|19|20)\d{2}", d.get("year") or d.get("date", ""))
        arxiv = re.search(r"(?:arxiv:|arxiv\.org/(?:abs|pdf)/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z.-]+/\d{7}(?:v\d+)?)",
                          d.get("eprint", "") if d.get("archiveprefix", "arXiv").lower() == "arxiv" else "", re.I)
        records.append(dict(
            kind=d["kind"] if d["kind"] in TYPES else "misc", cite_key=clean(d.get("key")),
            title=plain(d["title"]), title_zh=plain(d.get("title_zh", "")),
            authors=[_name(a) for a in d["authors"] if a.strip()],
            venue=plain(d.get("journal") or d.get("booktitle") or d.get("school") or d.get("institution", "")),
            year=int(year[0]) if year else None, doi=doi, arxiv_id=arxiv[1] if arxiv else "",
            keywords=plain(d.get("keywords", "")), abstract=plain(d.get("abstract", "")),
            files=[unquote(p).replace("\\:", ":").replace("\\", "/").strip().removesuffix(":PDF")
                   for p in re.split(r";\s*", files, flags=re.I) if p.strip()],
            **{k: plain(d.get(k, "")) for k in ("volume", "number", "pages", "publisher")}))
    return records


def title_key(title):
    norm = "".join(c for c in unicodedata.normalize("NFKC", title).casefold() if c.isalnum())
    return norm if len(norm) >= 12 else ""


class Index:
    def __init__(self, root, extra=None, papers=None):
        self.root = root
        self.names = Counter(f.name.casefold() for f in (papers if papers is not None else root.rglob("*"))
                             if f.suffix.lower() == ".pdf")
        self.maps = {name: defaultdict(list) for name in ("path", "name", "doi", "key", "title")}
        paths = set()
        for src in [root] + ([Path(extra).resolve()] if extra else []):
            if not src.exists():
                raise ValueError("找不到指定的题录文件或目录")
            if src.is_file() and src.suffix.lower() == ".txt":
                paths.add(src)
                continue
            if src.is_file() and src.suffix.lower() not in (".bib", ".ris"):
                raise ValueError("指定的题录文件须为 .bib、.ris 或 RefWorks .txt")
            paths.update(f for f in (src.rglob("*") if src.is_dir() else [src])
                         if f.suffix.lower() in (".bib", ".ris") and f.is_file() and f.resolve() == f)
        for path in sorted(paths):
            raw = path.read_bytes()
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("gb18030")
            for r in parse(text):
                for p in r["files"]:
                    p = re.sub(r":pdf$", "", p.casefold()).strip(":")
                    if p.endswith(".pdf"):
                        self.maps["name"][p.split("/")[-1]].append(r)
                        self.maps["path"][p].append(r)
                for key, val in (("doi", r["doi"]), ("title", title_key(r["title"])), ("key", r["cite_key"])):
                    if val:
                        self.maps[key][val].append(r)

    def match(self, file, pdf, title):
        rel = file.relative_to(self.root).as_posix().casefold()
        name = file.name.casefold()
        paths = [k for k in self.maps["path"] if (k == rel or k.endswith("/" + rel))
                 and ("/" in rel or self.names[name] <= 1)]
        unique = self.names[name] <= 1
        for kind, keys in [("path", paths), ("name", [name] if unique else []), ("doi", None),
                           ("key", [file.stem] if unique else []), ("title", [title_key(title)])]:
            if keys is None:
                keys = []
                for i in range(min(2, len(pdf))):
                    for m in DOI.finditer(pdf[i].get_text()):
                        value = m[0].rstrip(".,;:").lower()
                        if value.endswith(")") and value.count(")") > value.count("("):
                            value = value[:-1]
                        keys.append(value)
            hits = [r for key in keys for r in self.maps[kind].get(key, [])]
            if hits:
                if all(r == hits[0] for r in hits):
                    return hits[0]
                # A repeated filename can be disambiguated by an independent, exact identifier.
                if kind not in ("name", "path"):
                    break
        return None


def _tex(value):
    return re.sub(r"[\\{}%#&_$~^]", lambda m: {"\\": r"\textbackslash{}", "~": r"\textasciitilde{}",
                  "^": r"\textasciicircum{}"}.get(m[0], "\\" + m[0]), clean(value))


def citation(item, fallback="reference", used=None):
    key = re.sub(r"[^A-Za-z0-9:_-]", "", item.get("cite_key", "")) or fallback
    if used is not None:
        if key in used:
            key = fallback
        while key in used:
            key += "a"
        used.add(key)
    kind = item.get("kind", "article")
    if kind not in TYPES:
        kind = "article"
    source = {"inproceedings": "booktitle", "conference": "booktitle", "incollection": "booktitle",
              "techreport": "institution", "phdthesis": "school", "mastersthesis": "school",
              "misc": "howpublished"}.get(kind, "journal")
    authors = item.get("authors", [])
    fields = {"title": "{" + _tex(item["title"]) + "}", "author": " and ".join(map(_tex, authors)),
              source: _tex(item.get("venue"))}
    for k in ("publisher", "year", "volume", "number", "pages", "doi"):
        if item.get(k):
            fields[k] = _tex(item[k]).replace("–", "--")
    if item.get("arxiv_id"):
        fields.update(eprint=item["arxiv_id"], archivePrefix="arXiv")
    body = ",\n".join(f"  {k} = {{{v}}}" for k, v in fields.items() if v)
    names = []
    for name in authors:
        words = name.split()
        names.append(" ".join([*(w[0] + "." for w in words[:-1]), words[-1]]) if words else "")
    parts = [", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else "".join(names),
             f'“{item["title"]}”', item.get("venue")]
    parts.extend(t + str(item[k]) for k, t in (("volume", "vol. "), ("number", "no. "), ("pages", "pp. "),
                 ("year", ""), ("doi", "doi: "), ("arxiv_id", "arXiv:")) if item.get(k))
    line = ", ".join(str(v) for v in parts if v).replace("”,", ",”")
    return dict(bibtex_key=key, bibtex=f"@{kind}{{{key},\n{body}\n}}", ieee_text=line + ".")

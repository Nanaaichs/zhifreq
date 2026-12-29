"""One bounded metadata request per provider, only on an explicit radar refresh.

Query contracts:
https://info.arxiv.org/help/api/user-manual.html
https://help.openalex.org/api/filtering/
https://help.openalex.org/api/searching/
https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/
https://github.com/CrossRef/rest-api-doc#multiple-filters
"""
from datetime import date, datetime, timedelta, timezone
from html import unescape
import json
from queue import Empty, Queue
import re
import socket
from threading import Lock, Thread
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
import xml.etree.ElementTree as ET


ENDPOINTS = {
    "arxiv": "https://export.arxiv.org/api/query",
    "openalex": "https://api.openalex.org/works",
    "crossref": "https://api.crossref.org/works",
}
TIMEOUT = 22
MAX_BYTES = 8 * 1024 * 1024
PAGE_SIZE = 100
# The arXiv legacy API requires one connection and >= 3 s between calls.
# Crossref's anonymous public query pool allows one query/s, concurrency 1.
_INTERVAL = {"arxiv": 3, "crossref": 1, "openalex": 1}
_LOCKS = {key: Lock() for key in ENDPOINTS}
_NEXT = {key: 0.0 for key in ENDPOINTS}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _Busy(Exception):
    pass


def download(url):
    """Fetch only from fixed HTTPS endpoints. A rapid second click never queues a retry."""
    provider = next((k for k, base in ENDPOINTS.items() if url.startswith(base + "?")), None)
    if provider is None:
        raise ValueError("Invalid metadata endpoint")
    lock = _LOCKS[provider]
    if not lock.acquire(blocking=False):
        raise _Busy
    try:
        now = monotonic()
        if now < _NEXT[provider]:
            raise _Busy
        _NEXT[provider] = now + _INTERVAL[provider]
        accept = "application/atom+xml" if provider == "arxiv" else "application/json"
        req = Request(url, headers={
            "User-Agent": "Zhipin-Radar/1.0 (mailto:zhipin-radar@localhost.invalid)",
            "Accept": accept,
        })
        with build_opener(_NoRedirect).open(req, timeout=TIMEOUT) as response:
            data = bytearray()
            while monotonic() < now + TIMEOUT:
                chunk = response.read1(64 * 1024)
                if not chunk:
                    return bytes(data)
                if len(data) + len(chunk) > MAX_BYTES:
                    raise ValueError("Response too large")
                data.extend(chunk)
            raise TimeoutError
    finally:
        lock.release()


def _queries(config, prefs, start, end):
    # Only the explicitly selected search terms leave the device. Never include
    # paper titles, notes, author preferences or the locally inferred profile.
    profiles = [config["query_profiles"][key] for key in prefs["tracks"]]
    categories = sorted({cat for p in profiles for cat in p["categories"]})
    issns = sorted({n for j in config["ieee_journals"] for n in j["issns"] if n})
    def collect(limit, ascii_only=False):
        items = []
        for profile in profiles:
            weights = profile["keywords"]
            # A pack may use a private folder name as a local reranking keyword.
            local = profile.get("local_keywords", ())
            ranked = sorted((w for w in weights if w not in local), key=weights.get, reverse=True)
            if ascii_only:
                ranked = [w for w in ranked if w.isascii() and re.search("[a-zA-Z]", w)]
            items.extend(ranked[:limit])
        items.extend(prefs.get("custom_keywords", []))
        out = []
        for word in dict.fromkeys(items):
            cleaned = " ".join(re.sub(r'[^\w +.-]', " ", word).split())
            if cleaned and (not ascii_only or (cleaned.isascii() and re.search("[a-zA-Z]", cleaned))):
                out.append('"' + cleaned + '"')
        return out

    compact_phrases = collect(4)
    full_phrases = collect(12)
    cats = " OR ".join("cat:" + cat for cat in categories)
    terms = " OR ".join("all:" + phrase for phrase in collect(4, ascii_only=True))
    arxiv_query = " AND ".join(f"({s})" for s in (cats, terms) if s) or "cat:eess.SP"
    alex_filter = f"from_publication_date:{start},to_publication_date:{end}"
    if issns:
        alex_filter += ",primary_location.source.issn:" + "|".join(issns)
    # Crossref ORs repeated filters with the same name, ANDs different ones.
    cross_filter = [f"from-pub-date:{start}", f"until-pub-date:{end}", "type:journal-article"]
    cross_filter.extend("issn:" + n for n in issns)
    params = {
        "arxiv": {"search_query": arxiv_query,
                  "sortBy": "submittedDate", "sortOrder": "descending", "max_results": PAGE_SIZE},
        "openalex": {"filter": alex_filter, "search.title_and_abstract": " OR ".join(full_phrases),
                     "sort": "publication_date:desc", "per_page": PAGE_SIZE,
                     "select": "id,ids,title,publication_date,doi,authorships,"
                               "abstract_inverted_index,primary_location"},
        "crossref": {"filter": ",".join(cross_filter), "sort": "published", "order": "desc",
                     "query.bibliographic": " ".join(p.strip('"') for p in compact_phrases), "rows": PAGE_SIZE,
                     "select": "DOI,title,original-title,abstract,author,ISSN,container-title,"
                               "published-online,published-print,issued"},
    }
    return {k: base + "?" + urlencode({field: v for field, v in params[k].items() if v})
            for k, base in ENDPOINTS.items()}


def _text(value):
    if not isinstance(value, str):
        return ""
    text = unescape(re.sub(r"</?[A-Za-z][^<>]*>", " ", value))
    return " ".join(re.sub(r"[\x00\ud800-\udfff]", " ", text).split())


def _doi(value):
    key = re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", _text(value), flags=re.I)
    return key if re.fullmatch(r"10\.\d{4,9}/[^\s<>]{1,480}", key) else ""


def _arxiv_id(value):
    match = re.search(r"(?:^|/abs/|arxiv[:.])(\d{4}\.\d{4,5})(?:v\d+)?$", _text(value), re.I)
    return match.group(1) if match else ""


def _atom(data):
    xml = data.decode("utf-8-sig")
    if "<!DOCTYPE" in xml or "<!ENTITY" in xml:
        raise ValueError("DTD prohibited")
    root = ET.fromstring(xml)
    if root.tag.split("}")[-1] != "feed":
        raise ValueError("Not an Atom feed")
    for entry in root.findall("{*}entry")[:PAGE_SIZE]:
        raw_id = entry.findtext("{*}id", "")
        if "/api/errors" in raw_id or entry.findtext("{*}title") == "Error":
            raise ValueError("arXiv query rejected")
        arxiv_id = _arxiv_id(raw_id)
        category = entry.find("{*}primary_category")
        if category is None:
            category = entry.find("{*}category")
        code = category.get("term") if category is not None else ""
        yield {
            "title": _text(entry.findtext("{*}title")), "title_zh": "",
            "abstract": _text(entry.findtext("{*}summary")),
            "authors": [_text(n.text) for n in entry.findall("{*}author/{*}name")],
            "published": _text(entry.findtext("{*}published"))[:10],
            "arxiv_id": arxiv_id, "doi": _doi(entry.findtext("{*}doi")),
            "url": "https://arxiv.org/abs/" + arxiv_id if arxiv_id else "",
            "venue": ("arXiv " + _text(code)).strip(), "issns": [],
        }


def _abstract(index):
    # A sparse map avoids allocating an array from untrusted position values.
    tokens = {pos: term for term, positions in (index or {}).items() for pos in positions
              if type(pos) is int and 0 <= pos < 4096}
    return _text(" ".join(tokens[i] for i in sorted(tokens)))


def _published(row):
    for key in ("published-online", "published", "issued", "published-print"):
        parts = (row.get(key) or {}).get("date-parts")
        if parts and len(parts[0]) == 3:
            return date(*parts[0]).isoformat()
    return ""


def _journal(source, row, journals):
    if source == "openalex":
        journal = (row.get("primary_location") or {}).get("source") or {}
        publication = journal.get("display_name")
        issns = journal.get("issn") or [journal.get("issn_l")]
        title = _text(row.get("title") or row.get("display_name"))
        others = row.get("alternate_titles") or []
        authors = [_text((a.get("author") or {}).get("display_name") or a.get("raw_author_name"))
                   for a in row.get("authorships") or []]
        abstract = _abstract(row.get("abstract_inverted_index"))
        published = row.get("publication_date", "")
        ids = row.get("ids") or {}
        doi = _doi(row.get("doi") or ids.get("doi"))
        arxiv_id = _arxiv_id(ids.get("arxiv"))
        work = _text(row.get("id"))
        link = work if re.fullmatch(r"https://openalex\.org/W\d+", work) else ""
    else:
        issns = row.get("ISSN") or []
        publication = (row.get("container-title") or [""])[0]
        titles = row.get("title") or [""]
        title = _text(titles[0])
        others = titles[1:] + (row.get("original-title") or [])
        authors = [_text(a.get("name") or " ".join([a.get("given") or "", a.get("family") or ""]))
                   for a in row.get("author") or []]
        abstract = _text(row.get("abstract"))
        published = _published(row)
        doi = _doi(row.get("DOI"))
        arxiv_id, link = "", ""
    issns = [_text(n) for n in issns if n]
    venue = next((journals[n] for n in issns if n in journals), "")
    if not journals:
        venue = _text(publication) or ("OpenAlex" if source == "openalex" else "Crossref")
    if not venue:
        return None
    zh = next((_text(t) for t in others if re.search(r"[\u4e00-\u9fff]", _text(t))), "")
    return {
        "title": title, "title_zh": zh, "abstract": abstract, "authors": authors,
        "published": published, "doi": doi, "arxiv_id": arxiv_id, "issns": issns, "venue": venue,
        "url": "https://doi.org/" + quote(doi, safe="/") if doi else link,
    }


def _parse(source, data, journals, start, end):
    if source == "arxiv":
        rows = _atom(data)
    else:
        doc = json.loads(data)
        if source == "openalex" and (doc.get("meta") or {}).get("timed_out"):
            raise TimeoutError
        rows = doc["results"] if source == "openalex" else doc["message"]["items"]
        if not isinstance(rows, list):
            raise ValueError("Invalid result set")
        rows = rows[:PAGE_SIZE]
    items = []
    for row in rows:
        try:
            item = row if source == "arxiv" else _journal(source, row, journals)
            if not item or not item["title"] or not item["url"]:
                continue
            if not start <= date.fromisoformat(item["published"]) <= end:
                continue
            item["authors"] = [name[:160] for name in item["authors"] if name][:80]
            item["abstract"] = item["abstract"][:6000]
            item["title"] = item["title"][:800]
            item["title_zh"] = item["title_zh"][:800]
            items.append({"source": source, **item})
        except (TypeError, ValueError, AttributeError, KeyError, IndexError, OverflowError):
            continue  # A malformed record must not hide other papers in a valid feed.
    return items


def _failure(exc):
    if isinstance(exc, HTTPError):
        if exc.fp is not None:
            exc.close()
        if exc.code in (408, 504):
            return "timeout", f"接口超时 HTTP {exc.code}"
        return "error", f"接口返回 HTTP {exc.code}，请稍后再试"
    if isinstance(exc, URLError):
        exc = exc.reason
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return "timeout", "请求超时"
    if isinstance(exc, _Busy):
        return "error", "请求过于频繁，请稍后再试"
    if isinstance(exc, OSError):
        return "error", "无法连接，检查网络后重试"
    return "error", "未能读取题录，请稍后再试"


def fetch_all(config, prefs):
    """Run three independent requests. Only this thread combines their results."""
    end = datetime.now(timezone.utc).date()
    start = end - timedelta(days=prefs["days"] - 1)
    journals = {n: j["name"] for j in config["ieee_journals"] for n in j["issns"]}
    urls = _queries(config, prefs, start, end)
    results = Queue()

    def fetch(source, url):
        try:
            entries = _parse(source, download(url), journals, start, end)
            results.put((source, entries, "ok", ""))
        except Exception as exc:
            results.put((source, [], *_failure(exc)))

    # The socket timeout alone doesn't bound DNS lookup or a trickling response.
    # A wall deadline also prevents any late worker from mutating returned data.
    deadline = monotonic() + TIMEOUT
    for source, url in urls.items():
        Thread(target=fetch, args=(source, url), daemon=True).start()
    groups = {}
    statuses = {key: {"status": "timeout", "count": 0, "message": "请求超时"} for key in urls}
    while len(groups) < len(urls):
        try:
            key, items, status, message = results.get(timeout=max(0, deadline - monotonic()))
        except Empty:
            break
        groups[key] = items
        statuses[key] = {"status": status, "count": len(items), "message": message}
    return [item for key in urls for item in groups.get(key, [])], statuses

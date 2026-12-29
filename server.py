"""Local-only reading server. Run with Python 3.9+ from any working directory."""
import argparse
import base64
from contextlib import suppress
import errno
import gzip
import hashlib
import hmac
from http.cookies import SimpleCookie
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import socket
import tempfile
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote
import webbrowser

import radar
import radar_fetch
import capstone_export
from bilingual_engine import Workshop
import dsh_harness
from formula_deriver import Derivations
from writing_engine import WritingStudio
from figure_gallery import Gallery


import pack_runtime

ROOT = Path(__file__).resolve().parent

DATA = ROOT / "data"


def pack_info(folder, docs):
    if (folder / "pack.json").exists():
        pack = load_json(pack_runtime.owned(folder, "pack.json"))
        pack["scope"] = hashlib.sha256(str(folder).encode()).hexdigest()[:12]
    else:
        pack = dict(brand_title="知频研读", subtitle="无线通信论文工作台",
                    default_doc_id=next(iter(capstone_export.PRESETS[0]["doc_ids"]), "") if capstone_export.PRESETS else "",
                    domains=dict(ai_phy_wfm="AI-PHY / WFM", ntn_sync_prach="NTN 同步与接入",
                                 isac_terminal="ISAC 与终端感知", standards_3gpp="3GPP 标准"),
                    comparison_presets=capstone_export.PRESETS)
    if any(not re.fullmatch(r"[A-Za-z0-9_-]+", key) for key in pack["domains"]):
        raise ValueError("赛道编号无效")
    if pack.get("default_doc_id") not in docs:
        pack["default_doc_id"] = next(iter(docs), "")
    groups = []
    for row in pack.get("comparison_presets", []):
        ids = list(dict.fromkeys(k for k in row["doc_ids"] if k in docs))[:15]
        if len(ids) >= 2:
            groups.append(dict(row, doc_ids=ids))
    if not groups and len(docs) >= 2:
        groups.append(dict(id="library", title="本库代表文献", doc_ids=list(docs)[:8]))
    return dict(pack, comparison_presets=groups)

WEB = ROOT / "web"
HOST = "127.0.0.1"
LOOPBACK = {"127.0.0.1", "localhost", "[::1]"}
ANY_ADDR = {"0.0.0.0", "[::]"}
CHALLENGE = 'Basic realm="Zhifreq Workbench", charset="UTF-8"'
SESSION_COOKIE = "zhifreq_session"
PUBLIC_WEB = {"/web/login.html", "/web/mark.svg", "/web/manifest.webmanifest"}
VIEWER_SAFE_POSTS = frozenset({
    "/api/comparison/export",
    "/api/pinboard/export",
    "/api/writing/lint",
    "/api/writing/match-terms",
    "/api/auth/logout",
})
HOSTNAME_RE = re.compile(
    r"(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*"
)


def canonical_host(raw):
    text = (raw or "").strip().lower()
    if not text:
        raise ValueError("主机名不能为空。")
    inner = text[1:-1] if text.startswith("[") and text.endswith("]") else text
    if ":" in inner:
        try:
            return "[" + str(ipaddress.IPv6Address(inner)) + "]"
        except ValueError as exc:
            raise ValueError(f"无效的 IPv6 主机地址：{raw}") from exc
    if "[" in text or "]" in text:
        raise ValueError(f"无效的主机名：{raw}")
    try:
        return str(ipaddress.IPv4Address(text))
    except ValueError:
        pass
    if HOSTNAME_RE.fullmatch(text):
        return text
    raise ValueError(f"无效的主机名或白名单项（请勿包含协议、端口或通配子域）：{raw}")


def parse_authority(raw):
    text = (raw or "").strip().lower()
    if not text or any(c.isspace() for c in text) or "/" in text or "@" in text:
        return None, None
    if text.startswith("["):
        match = re.fullmatch(r"(\[[^\[\]]+\])(?::([1-9][0-9]{0,4}))?", text)
    else:
        match = re.fullmatch(r"([^:\[\]]+)(?::([1-9][0-9]{0,4}))?", text)
    if not match:
        return None, None
    port = int(match[2]) if match[2] else None
    if port is not None and port > 65535:
        return None, None
    try:
        return canonical_host(match[1]), port
    except ValueError:
        return None, None


def parse_network_policy(host=None, allowed_hosts=None, auth=None, viewer_auth=None):
    raw_host = HOST if host is None else str(host).strip()
    if not raw_host:
        raw_host = HOST
    canonical_bind = canonical_host(raw_host)
    bind_addr = canonical_bind[1:-1] if canonical_bind.startswith("[") else canonical_bind

    raw_allowed = os.getenv("ZHIFREQ_ALLOWED_HOSTS", "") if allowed_hosts is None else str(allowed_hosts)
    tokens = [item.strip() for item in raw_allowed.split(",") if item.strip()]
    allow_any = False
    external_hosts = set()
    for token in tokens:
        if token == "*":
            allow_any = True
        else:
            parsed = canonical_host(token)
            if parsed in ANY_ADDR:
                raise ValueError("ZHIFREQ_ALLOWED_HOSTS 请填写具体访问域名或 IP，不要填 0.0.0.0。")
            if parsed not in LOOPBACK:
                external_hosts.add(parsed)
    if canonical_bind not in LOOPBACK and canonical_bind not in ANY_ADDR:
        external_hosts.add(canonical_bind)

    container = os.getenv("ZHIFREQ_CONTAINER") == "1"
    published_bind = canonical_host(os.getenv("ZHIFREQ_BIND", HOST)) if container and os.getenv("ZHIFREQ_BIND", "").strip() else HOST
    remote_exposed = bool(allow_any or external_hosts or (container and published_bind not in LOOPBACK))

    if auth is not None:
        if not isinstance(auth, (tuple, list)) or len(auth) != 2:
            raise ValueError("认证配置无效，请设置环境变量 ZHIFREQ_PASSWORD。")
        user, raw_pw = str(auth[0]).strip(), str(auth[1]).strip()
        pw_configured = True
    else:
        user = os.getenv("ZHIFREQ_USER", "zhifreq").strip() or "zhifreq"
        env_pw = os.getenv("ZHIFREQ_PASSWORD", "")
        raw_pw = env_pw.strip()
        pw_configured = bool(env_pw)

    if (pw_configured or remote_exposed) and (not user or len(raw_pw) < 8):
        raise ValueError("开放非回环访问或启用认证时，必须设置至少 8 位的环境变量 ZHIFREQ_PASSWORD。")

    if viewer_auth is not None:
        if not isinstance(viewer_auth, (tuple, list)) or len(viewer_auth) != 2:
            raise ValueError("访客认证配置无效，请设置环境变量 ZHIFREQ_VIEWER_PASSWORD。")
        v_user, v_pw = str(viewer_auth[0]).strip(), str(viewer_auth[1]).strip()
        viewer_configured = True
    else:
        v_user = os.getenv("ZHIFREQ_VIEWER_USER", "viewer").strip() or "viewer"
        env_vpw = os.getenv("ZHIFREQ_VIEWER_PASSWORD", "")
        v_pw = env_vpw.strip()
        viewer_configured = bool(env_vpw)

    if viewer_configured:
        if not raw_pw:
            raise ValueError("启用访客只读口令 ZHIFREQ_VIEWER_PASSWORD 前，必须先设置管理员口令 ZHIFREQ_PASSWORD。")
        if not v_user or len(v_pw) < 8:
            raise ValueError("访客只读口令 ZHIFREQ_VIEWER_PASSWORD 长度至少为 8 位。")
        if hmac.compare_digest(v_pw.encode("utf-8"), raw_pw.encode("utf-8")):
            raise ValueError("访客只读口令不能与管理员口令相同。")

    published_port = None
    if container and os.getenv("ZHIFREQ_PORT", "").strip():
        raw_port = os.getenv("ZHIFREQ_PORT", "").strip()
        if re.fullmatch(r"[1-9][0-9]{0,4}", raw_port) and int(raw_port) <= 65535:
            published_port = int(raw_port)

    credentials = (user.encode("utf-8"), raw_pw.encode("utf-8")) if raw_pw else None
    viewer_credentials = (v_user.encode("utf-8"), v_pw.encode("utf-8")) if viewer_configured else None
    cookie_secret = hashlib.sha256(
        secrets.token_bytes(32) + (credentials[1] if credentials else b"") + (viewer_credentials[1] if viewer_credentials else b"")
    ).digest()
    desktop_isolated = container or canonical_bind not in LOOPBACK
    return dict(
        bind_addr=bind_addr,
        canonical_bind=canonical_bind,
        ipv6=":" in bind_addr,
        allow_any=allow_any,
        external_hosts=frozenset(external_hosts),
        credentials=credentials,
        viewer_credentials=viewer_credentials,
        cookie_secret=cookie_secret,
        desktop_isolated=desktop_isolated,
        published_port=published_port,
    )
NOTES = "my_notes.json"
CUSTOM = "custom_glossary.json"
RADAR = "radar_state.json"
STORES = {"/api/user-state": NOTES, "/api/custom-glossary": CUSTOM,
          "/api/glossary/custom": CUSTOM}
MAX_BODY = 8 * 1024 * 1024
MAX_UPLOAD = 48 * 1024 * 1024
JSON = "application/json; charset=utf-8"
MARKDOWN = "text/markdown; charset=utf-8"
MIME = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".json": JSON, ".md": MARKDOWN, ".pdf": "application/pdf", ".zip": "application/zip",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
    ".wasm": "application/wasm", ".bcmap": "application/octet-stream",
    ".pfb": "application/octet-stream", ".otf": "font/otf", ".icc": "application/octet-stream",
    ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
}


def as_json(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def private_dir(path):
    folder = Path(path)
    if not folder.is_absolute():
        base = ROOT.parent if folder.parts[:1] == (ROOT.name,) else ROOT
        folder = base / folder
    folder = folder.resolve()
    if ROOT not in folder.parents or folder.is_relative_to(WEB) or folder.is_relative_to(DATA):
        raise ValueError("用户目录须位于 learning-portal 内，且不能放进 web 或 data。")
    return folder


def atomic_write(path, payload):
    """Commit complete UTF-8 files on the same volume, including on Windows."""
    path.parent.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".tmp")
    tmp = Path(f.name)
    try:
        with f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        pack_runtime.publish(tmp, path, replace=True)
    finally:
        tmp.unlink(missing_ok=True)


def string_list(value):
    return isinstance(value, list) and all(isinstance(x, str) for x in value)


UNSAFE_EVIDENCE = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|"
    r"<\s*/?\s*(?:script|iframe|object|embed|svg|math|img|style|link|base|meta|form|video|audio)\b|"
    r"<[^<>]*\son[a-z]+\s*=|\b(?:javascript|vbscript)\s*:|"
    r"\b(?:file|data)\s*:\s*(?:[\\/,]|;base64,|[a-z]+/)|"
    r"\\(?:href|url|includegraphics|input|html\w+|def|gdef|newcommand|renewcommand)\b", re.I)


def evidence_text(row, key, maximum, minimum=0):
    """Offsets and maxlength in the reader count UTF-16 code units, including paired surrogates."""
    value = row.get(key)
    if not isinstance(value, str) or len(value) > maximum or (minimum and not value.strip()):
        raise ValueError(f"高亮或专题的 {key} 字段无效。")
    units = len(value.encode("utf-16-le")) // 2
    if not minimum <= units <= maximum or UNSAFE_EVIDENCE.search(value):
        raise ValueError(f"高亮或专题的 {key} 长度或内容无效。")
    return units


def evidence_rows(rows, label, limit=4096):
    if not isinstance(rows, list) or len(rows) > limit:
        raise ValueError(f"{label}须为不超过 {limit} 项的数组。")
    seen = set()
    for row in rows:
        key = row.get("id") if isinstance(row, dict) else None
        if (not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", key)
                or key in seen or key in ("__proto__", "constructor", "prototype")):
            raise ValueError(f"{label}编号无效或重复。")
        seen.add(key)
        yield row


def evidence_index(row, key, upper=1_000_000, lower=0):
    index = row.get(key)
    if type(index) is not int or not lower <= index <= upper:
        raise ValueError(f"高亮或专题的 {key} 位置无效。")
    return index


def evidence_source(row, doc):
    evidence_text(row, "section", 500, 1)
    evidence_index(row, "page", doc["page_count"], 1)


def validate_highlights(rows, doc):
    ids = set()
    for row in evidence_rows(rows, "高亮"):
        extra = set()
        if "block_id" in row:
            extra = {"block_id", "lang"}
            block = bilingual_source(row, doc)
            lang = row.get("lang")
            if lang not in ("en", "zh") or not block.get(lang + "_md"):
                raise ValueError("双语正文或语种无效。")
        if set(row) != extra | {"id", "block", "start", "end", "quote", "prefix", "suffix",
                        "color", "comment", "section", "page"} or row["color"] not in ("amber", "rose", "teal"):
            raise ValueError("高亮字段或颜色无效。")
        evidence_source(row, doc)
        evidence_index(row, "block")
        size = evidence_text(row, "quote", 6000, 2)
        if evidence_index(row, "end") - evidence_index(row, "start") != size:
            raise ValueError("高亮起止偏移与摘录长度不符。")
        evidence_text(row, "prefix", 64)
        evidence_text(row, "suffix", 64)
        evidence_text(row, "comment", 3000)
        ids.add(row["id"])
    return ids


def bilingual_source(row, doc):
    key = row.get("block_id")
    block = doc.get("bilingual", {}).get(key) if isinstance(key, str) else None
    if not block or row.get("page") != block["page"]:
        raise ValueError("双语块编号与原文页码不符。")
    return block


def validate_boards(boards, docs, highlights, guide_sizes, atlas, gallery=None):
    for board in evidence_rows(boards, "专题", 512):
        if set(board) != {"id", "title", "intro", "items"}:
            raise ValueError("专题字段无效。")
        evidence_text(board, "title", 80, 1)
        evidence_text(board, "intro", 2000)
        for item in evidence_rows(board["items"], "证据"):
            doc_id = item.get("doc_id")
            if not isinstance(doc_id, str) or doc_id not in docs:
                raise ValueError("证据来源文献无效。")
            doc = docs[doc_id]
            evidence_source(item, doc)
            evidence_text(item, "remark", 3000)
            fields = {"id", "kind", "doc_id", "section", "page", "remark"}
            if item.get("kind") == "text":
                fields.add("highlight_id")
                ref = item.get("highlight_id")
                if not isinstance(ref, str) or ref not in highlights.get(doc_id, ()):
                    raise ValueError("专题引用的高亮不存在于该篇文献。")
            elif item.get("kind") == "figure":
                fields.update(("block", "caption", "fig_path"))
                evidence_index(item, "block")
                evidence_text(item, "caption", 2000, 1)
                path = item.get("fig_path")
                # Check the exact browser URL against this document's original figure list.
                if isinstance(path, str) and "/bilingual/" in path:
                    if "block_id" in item:
                        fields.add("block_id")
                        candidates = [bilingual_source(item, doc)]
                    else:
                        candidates = doc.get("bilingual", {}).values()
                    normalized = path.replace("/data/bilingual/", "/api/bilingual/assets/", 1)
                    if not re.fullmatch(r"/(?:data/bilingual|api/bilingual/assets)/" + re.escape(doc_id)
                                        + r"/crops/(?:fig|eq|table|alg)\d+[a-z]?\d*\.png", path) or not any(
                            b["page"] == item["page"] and normalized == (b.get("img_url") or b.get("crop_url") or "")
                            .replace("/data/bilingual/", "/api/bilingual/assets/", 1) for b in candidates):
                        raise ValueError("双语切片与来源不匹配。")
                elif isinstance(path, str) and path.startswith("/data/gallery_figures/"):
                    if not gallery or not gallery.agrees(path, doc_id, item["page"]):
                        raise ValueError("画廊插图与来源或页码不匹配。")
                elif (not isinstance(path, str) or not re.fullmatch(r"/data/figures/[a-z0-9_]+/fig[0-9]+\.png", path)
                        or not any(path[6:] == f["rel_path"].removeprefix("learning-portal/data/").removeprefix("data/") for f in doc["figures"])):
                    raise ValueError("证据图片须为该篇文献已收录的原图。")
            elif item.get("kind") == "equation":
                fields.update(("latex", "label"))
                evidence_text(item, "label", 500, 1)
                evidence_text(item, "latex", 12000, 1)
                if "block_id" in item:
                    fields.add("block_id")
                    if bilingual_source(item, doc).get("latex") != item["latex"]:
                        raise ValueError("双语公式内容不匹配。")
                elif "atlas_index" in item:
                    fields.add("atlas_index")
                    if atlas is None:
                        atlas = {r["id"]: r["formulas"] for r in load_json(pack_runtime.current() / "atlas.json")}
                    source = atlas.get(doc_id, [])
                    eq = source[evidence_index(item, "atlas_index", len(source) - 1)]
                    if eq["latex"] != item["latex"] or eq["page"] != item["page"]:
                        raise ValueError("公式或页码与图鉴原始条目不一致。")
                elif "guide_index" in item:
                    fields.add("guide_index")
                    if doc_id not in guide_sizes:
                        guide = load_json(pack_runtime.current() / "guides" / (doc_id + ".json"))
                        guide_sizes[doc_id] = len(guide["reading_navigation"]["key_equations"])
                    evidence_index(item, "guide_index", guide_sizes[doc_id] - 1)
                else:
                    fields.add("block")
                    evidence_index(item, "block")
            else:
                raise ValueError("专题证据类型无效。")
            if set(item) != fields:
                raise ValueError("专题证据字段与类型不匹配。")


def validate_notes(state, docs, topics, guide_sizes=None, atlas=None, gallery=None):
    if not isinstance(state, dict) or not all(isinstance(state.get(k, {}), dict)
                                               for k in ("docs", "topics", "prefs")):
        raise ValueError("研读记录及 docs、topics、prefs 须为对象。")
    highlights = {}
    for key, entry in state.get("docs", {}).items():
        if key not in docs or not isinstance(entry, dict):
            raise ValueError("文献编号或研读记录无效。")
        if (entry.get("status", "unread") not in ("unread", "reading", "done")
                or not string_list(entry.get("tags", []))
                or not isinstance(entry.get("note", ""), str)
                or not isinstance(entry.get("favorite", False), bool)):
            raise ValueError("研读状态、标签、笔记或收藏字段无效。")
        highlights[key] = validate_highlights(entry.get("highlights", []), docs[key])
    if "saved_figures" in state:
        if gallery is None:
            raise ValueError("画廊索引不可用。")
        gallery.validate_saved(state["saved_figures"], evidence_text)
    validate_boards(state.get("boards", []), docs, highlights, guide_sizes or {}, atlas, gallery)
    for key, note in state.get("topics", {}).items():
        if key not in topics or not isinstance(note, str):
            raise ValueError("课题编号或笔记无效。")
    return state


def cell(value):
    # Keep every term on exactly one table row, even for pasted multiline notes.
    text = " ".join(value.splitlines()).strip()
    return re.sub(r"(?<!\\)\|", r"\\|", text) or "—"


def term_fields(term):
    symbol = term["symbol_latex"].strip("$")
    forbidden = term["forbidden"]
    desc = term["definition"]
    if forbidden:
        desc += "（此处禁用“" + "”“".join(forbidden) + "”）"
    return [cell(v) for v in (
        term["id"], term["scope"], term["zh"], term["en"], term["abbr"],
        "$" + symbol + "$" if symbol and symbol != "—" else "—", term["unit"],
        "、".join(term["aliases"] + forbidden), desc, term["source_text"], term["status"])]


def term_key(value):
    """Match the glossary checker's spelling and subscript conventions."""
    value = unicodedata.normalize("NFC", value).replace("µ", "μ").replace(r"\%", "%")
    value = re.sub(r"(?<!\\)\$+|\\[()\[\]]|\\(?:,|;|!|quad\b|qquad\b)|~", " ", value)
    value = re.sub(r"\\(?:mathrm|text|textrm|operatorname|si)\{([^{}]+)\}", r"\1", value)
    value = re.sub(r"\\mu\s*(?=s\b|J\b)", "μ", value)
    value = re.sub(r"\\(mathbf|mathcal|mathsf|mathbb|boldsymbol)\s+([A-Za-z])(?![A-Za-z])",
                   r"\\\1{\2}", value)
    value = re.sub(r"([_^])\{([a-zA-Z0-9])\}", r"\1\2", value)
    return " ".join(value.split())


def custom_terms(rows, master):
    if not isinstance(rows, list) or any(not isinstance(t, dict) for t in rows):
        raise ValueError("自定义术语须为数组。")
    result = []
    ids = set()
    for term in rows:
        code = term.get("id", "")
        if code:
            if (not isinstance(code, str) or not re.fullmatch(r"U[0-9]{3,9}", code)
                    or int(code[1:]) == 0 or code in ids):
                raise ValueError("自定义编号须从 U001 开始且不能重复。")
            ids.add(code)
    next_num = 1
    for term in rows:
        entry = {"scope": "自定义", "status": "待核实", "zh": "", "en": "", "abbr": "",
                 "definition": "", "symbol_latex": "", "unit": "", "source_text": ""}
        for field in entry:
            value = term.get(field, entry[field])
            if not isinstance(value, str) or "\x00" in value:
                raise ValueError("术语文本字段无效。")
            entry[field] = value.strip()
        if not entry["zh"] or cell(entry["scope"]) in ("—", "-", "待核实", "不适用"):
            raise ValueError("请填写中文名称和有效范围。")
        for field in ("aliases", "forbidden"):
            values = term.get(field, [])
            if not string_list(values) or any("\x00" in v for v in values):
                raise ValueError("别名和禁用词须为字符串数组。")
            entry[field] = [v.strip() for v in values if v.strip()]
        while f"U{next_num:03d}" in ids:
            next_num += 1
        entry["id"] = term.get("id") or f"U{next_num:03d}"
        ids.add(entry["id"])
        result.append({**term, **entry, "sources": []})

    # Validate the combined table before replacing even one custom record.
    if result:
        fields = [re.split(r"(?<!\\)\|", line.strip("|")) for line in master.splitlines()
                  if re.match(r"^\|\s*[CWNI]\d+\s*\|", line)]
        fields.extend(term_fields(t) for t in result)
        validate_term_fields(fields)
    return result


def validate_term_fields(fields):
    """Validate merged names, symbols and aliases with project/global scope rules."""
    shared = {"公共", "全局", "*"}
    seen = {}
    for parts in sorted(fields, key=lambda row: row[1].strip() not in shared):
        code, scope, zh, en, abbr, symbol, _, aliases, *_ = map(str.strip, parts)
        region = "*" if scope in shared else scope
        keys = set()
        for kind, value in [("符号", symbol)] + [
                ("名称或缩写", word.strip()) for word in (zh, en, abbr, *aliases.split("、"))]:
            if value not in ("", "—", "-", "待核实", "不适用"):
                key = term_key(value)
                keys.add((kind, key if kind == "符号" else key.casefold()))
        for key in keys:
            previous = seen.setdefault(key, {})
            conflict = previous.get("*") or previous.get(region)
            if conflict:
                raise ValueError(f"{code} 与 {conflict} 的{key[0]}重复，请核对范围和定义。")
            previous[region] = code


def export_terms(master, entries):
    if not entries:
        return master.encode()
    head, sep, tail = master.partition("## 3. 数学符号与系统模型")
    header = next(s for s in master.splitlines() if s.startswith("| 编号 | 范围 |"))
    lines = ["### 自定义术语（{} 条）".format(len(entries)), "", header, "|" + "---|" * 11]
    lines.extend("| " + " | ".join(term_fields(t)) + " |" for t in entries)
    return (head + "\n".join(lines) + "\n\n" + sep + tail).encode()


def search_sections(doc_id, folder=DATA):
    text = pack_runtime.owned(folder, f"chinese_editions/{doc_id}.md").read_text(encoding="utf-8-sig")
    parts = re.split(r"^## +([^\n]+)$", text, flags=re.MULTILINE)
    return [{"title": title.strip(), "text": content.strip()}
            for title, content in zip(parts[1::2], parts[2::2])]


def cached_json(data):
    body = as_json(data)
    return body, gzip.compress(body, compresslevel=3, mtime=0), 'W/"' + hashlib.sha256(body).hexdigest() + '"'


class Library:
    def __init__(self, user_dir, data_dir=None):
        self.data_dir = folder = pack_runtime.data_path(data_dir)
        if str(user_dir) == "user_data" and folder != DATA:
            user_dir = Path("user_data") / ("pack-" + hashlib.sha256(str(folder).encode()).hexdigest()[:12])
        self.user_dir = private_dir(user_dir)
        if self.user_dir.is_relative_to(folder) or folder.is_relative_to(self.user_dir):
            raise ValueError("学科包与用户目录必须分开")
        self.lock = threading.RLock()
        self.refresh_lock = threading.Lock()
        datasets = {name: load_json(pack_runtime.owned(folder, name + ".json"))
                    for name in ("catalog", "roadmap", "compass", "glossary", "radar_sources",
                                 "playgrounds", "atlas", "lineage_map")}
        self.docs = {item["id"]: item for item in datasets["catalog"]}
        if len(self.docs) != len(datasets["catalog"]) or not all(re.fullmatch("[a-z0-9_]+", d) for d in self.docs):
            raise ValueError("文献 ID 重复或无效")
        self.pack = datasets["pack"] = pack_info(folder, self.docs)
        if datasets["lineage_map"]["nodes"].keys() != self.docs.keys():
            raise ValueError("图谱节点与文献目录不一致。")
        self.atlas = {row["id"]: row["formulas"] for row in datasets["atlas"]}
        if len(self.atlas) != len(datasets["atlas"]) or self.atlas.keys() != self.docs.keys():
            raise ValueError("图鉴与文献目录不一致。")
        references = {"papers": self.docs, "terms": {t["id"] for t in datasets["glossary"]["terms"]},
                      "cards": {c["id"] for c in datasets["roadmap"]["concept_cards"]}}
        for lab in datasets["playgrounds"]:
            for field, valid in references.items():
                if not lab[field] or set(lab[field]).difference(valid):
                    raise ValueError(f"沙盒 {lab['id']} 的 {field} 引用无效。")
        self.topics = {t["topic_id"] for t in datasets["compass"]["phd_topic_sandbox"]}
        self.master = pack_runtime.owned(folder, "科研术语与指标定义.md").read_text(encoding="utf-8-sig")
        self.files = {}
        for doc in self.docs.values():
            for item in [doc, *doc["alt_versions"]]:
                for key in ("raw_rel_path", "viewer_rel_path"):
                    path = item[key]
                    self.files["/" + path] = pack_runtime.asset(folder, path)
            for figure in doc["figures"]:
                path = figure["rel_path"]
                image = pack_runtime.asset(folder, path, True)
                self.files["/" + path] = image
                self.files["/data/figures/" + doc["id"] + "/" + image.name] = image
        datasets["guides"] = {doc: load_json(pack_runtime.owned(folder, f"guides/{doc}.json"))
                              for doc in self.docs}
        self.guide_sizes = {doc: len(guide["reading_navigation"]["key_equations"])
                            for doc, guide in datasets["guides"].items()}
        self.radar = radar.Radar(datasets)
        self.bilingual = Workshop(self, atomic_write, datasets["glossary"]["terms"], custom_terms)
        self.derivations = Derivations(self.bilingual, datasets["guides"], datasets["atlas"])
        self.gallery = Gallery(self.bilingual, pack_runtime.owned(folder, "figure_gallery.json"), cached_json)
        self.writing = WritingStudio(self, pack_runtime.owned(folder, "writing_studio.json"), datasets["guides"],
                                     datasets["atlas"], cached_json)
        sections = {doc: search_sections(doc, folder) for doc in self.docs}
        self.comparison = capstone_export.Comparison(self, datasets["lineage_map"]["nodes"], sections)
        self.cached = {
            "/api/corpus": cached_json(datasets),
            "/api/search-index": cached_json(sections),
        }

        # The original unversioned client expects a closed schema. Build it on
        # demand so the browser only pays for the pack-aware representation.
        self.legacy_corpus = None

    def corpus(self, pack_requested):
        if pack_requested or self.pack.get("scope"):
            return self.cached["/api/corpus"]
        with self.lock:
            if self.legacy_corpus is None:
                legacy = json.loads(self.cached["/api/corpus"][0])
                legacy.pop("pack")
                self.legacy_corpus = cached_json(legacy)
            return self.legacy_corpus

    def validated_evidence(self, state):
        """Use the same source ownership checks for saved notes and transient exports."""
        docs = self.bilingual.evidence_docs(state)
        validate_notes(state, docs, self.topics, self.guide_sizes, self.atlas, self.gallery)
        return docs

    def store(self, name, payload=None):
        path = self.user_dir / name
        with self.lock:
            if path.resolve() != path:
                raise ValueError("用户数据路径无效。")
            if payload is None:
                raw = path.read_bytes() if path.exists() else (b"{}" if name == NOTES else b"[]")
                try:
                    return json.loads(raw)
                except (ValueError, RecursionError) as exc:
                    raise OSError("用户文件损坏，请先备份并检查内容。") from exc
            if name == NOTES:
                self.validated_evidence(payload)
                entry = payload
            else:
                entry = custom_terms(payload, self.master)
            atomic_write(path, as_json(entry))
            return entry

    def radar_state(self, patch=None, result=None, query=None):
        path = self.user_dir / RADAR
        with self.lock:
            if path.resolve() != path:
                raise ValueError("雷达文件路径无效。")
            state = radar.empty_state(self.radar.profiles)
            if path.exists():
                stored = load_json(path)
                if not isinstance(stored, dict):
                    raise ValueError("雷达文件无效，请先检查本地备份。")
                state.update(stored)
                if not set(state["prefs"]["tracks"]) <= self.radar.profiles.keys():
                    state["prefs"]["tracks"] = list(self.radar.profiles)
            if patch is not None:
                self.radar.update(state, patch)
            if result is not None:
                self.radar.absorb(state, result, query)
            summary = self.radar.rank(state, self.store(NOTES))
            if patch is not None or result is not None:
                atomic_write(path, as_json(state))
            return {**state, "summary": summary}

    def refresh(self, payload):
        if not isinstance(payload, dict):
            raise ValueError("请提供雷达设置。")
        if not self.refresh_lock.acquire(blocking=False):
            raise ValueError("已有拉取请求正在执行，请稍后查看。")
        try:
            # Snapshot preferences under the disk lock, never hold it during
            # network operations. Concurrent feedback survives a slow refresh.
            query = self.radar_state({"prefs": payload.get("prefs", payload)})["prefs"]
            result = radar_fetch.fetch_all(self.radar.config, query)
            return self.radar_state(result=result, query=query)
        finally:
            self.refresh_lock.release()

    def radar_export(self, filename):
        with self.lock:
            state = self.radar_state()
            if filename == "intake.md":
                return self.radar.intake(state).encode(), MARKDOWN
            profile = self.radar.profile(state, self.store(NOTES))
        if filename == "profile.md":
            return radar.profile_markdown(profile).encode(), MARKDOWN
        return json.dumps(profile, ensure_ascii=False, indent=2).encode(), JSON

    def file(self, url):
        if url == "/":
            url = "/web/index.html"
        if url.startswith("/learning-portal/"):
            url = url[len("/learning-portal"):]
        if url.startswith("/web/"):
            path = WEB / url[5:]
            if path.suffix.lower() not in MIME or not path.resolve().is_relative_to(WEB):
                raise FileNotFoundError
        elif url.startswith("/data/gallery_figures/"):
            path = self.gallery.file(url)
        elif url.startswith("/api/edition/"):
            doc_id = url[len("/api/edition/"):]
            if doc_id not in self.docs:
                raise FileNotFoundError
            path = self.data_dir / "chinese_editions" / (doc_id + ".md")
        else:
            if url.startswith("/data/") and url not in self.files:
                url = "/learning-portal" + url
            path = self.files.get(url)
            if path is None:
                raise FileNotFoundError
        if path.resolve() != path or not path.is_file():
            raise FileNotFoundError
        return path

    def external(self, payload):
        if not isinstance(payload, dict) or not isinstance(payload.get("doc_id"), str):
            raise ValueError("请传入文献编号。")
        if set(payload) - {"doc_id", "alt", "raw"} or any(
                not isinstance(payload.get(key, False), bool) for key in ("alt", "raw")):
            raise ValueError("只允许打开目录内的文献。")
        doc = self.docs.get(payload["doc_id"])
        if not doc or (payload.get("alt") and not doc["alt_versions"]):
            raise FileNotFoundError
        item = doc["alt_versions"][0] if payload.get("alt") else doc
        path = self.file("/" + item["raw_rel_path" if payload.get("raw") else "viewer_rel_path"])
        if path.suffix.lower() not in {".pdf", ".html", ".zip"}:
            raise ValueError("无法打开该文件类型。")
        if not hasattr(os, "startfile"):
            raise OSError("外部打开需要 Windows。")
        os.startfile(str(path))

    def pdf_page(self, doc_id, page_no):
        import fitz

        if doc_id in self.docs:
            doc = self.docs[doc_id]
            rel = doc["viewer_rel_path"] if doc["viewer_rel_path"].lower().endswith(".pdf") else doc["raw_rel_path"]
            if not rel.lower().endswith(".pdf"):
                raise FileNotFoundError
            path = self.file("/" + rel)
        elif re.fullmatch(r"(?:ext_[a-f0-9]{12}|arxiv_[a-z0-9_]{6,55})", doc_id):
            path = self.bilingual.asset(f"/api/bilingual/assets/{doc_id}/source.pdf")
        else:
            raise FileNotFoundError
        with fitz.open(path) as pdf:
            total = len(pdf)
            if not 1 <= page_no <= min(total, 800):
                raise FileNotFoundError
            page = pdf[page_no - 1]
            scale = min(168 / 72, 2200 / max(page.rect.width, page.rect.height, 1.0))
            png = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).tobytes("png")
        stat = path.stat()
        etag = f'"pg-{hashlib.sha256(f"{path}:{stat.st_mtime_ns}:{page_no}".encode()).hexdigest()[:16]}"'
        return png, etag, total


def byte_range(value, size):
    match = re.fullmatch(r"bytes=(\d{0,19})-(\d{0,19})", value.strip(), re.ASCII | re.I)
    if not match or size == 0:
        raise ValueError
    first, last = match.groups()
    if not first:
        if not last or int(last) == 0:
            raise ValueError
        return max(0, size - int(last)), size - 1
    start = int(first)
    end = min(size - 1, int(last)) if last else size - 1
    if start > end:
        raise ValueError
    return start, end


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    # Avoid waiting for a delayed ACK between headers and small local responses.
    disable_nagle_algorithm = True
    timeout = 20

    def handle(self):
        # Chromium can cancel a keep-alive connection between PDF range requests.
        try:
            token = pack_runtime.ACTIVE.set(self.server.library.data_dir)
            try:
                super().handle()
            finally:
                pack_runtime.ACTIVE.reset(token)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            self.close_connection = True

    def log_request(self, code="-", size="-"):
        if code != "-" and int(code) >= 400:
            self.log_message("%s %s %s", self.command, repr(getattr(self, "path", "")[:180]), code)

    def headers_for(self, status, mime, length, extra):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(length))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-DNS-Prefetch-Control", "off")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        if "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-store")
        if self.close_connection:
            self.send_header("Connection", "close")
        for key, value in extra.items():
            self.send_header(key, value)
        self.end_headers()

    def respond(self, body, mime=JSON, status=200, **headers):
        self.headers_for(status, mime, len(body), headers)
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def fail(self, status, message, **headers):
        self.close_connection = True
        self.respond(as_json({"error": message}), status=status, **headers)
        if self.command == "POST":
            # A rejected POST may still be arriving. Closing with unread data
            # can reset the connection on Windows and discard the error reply.
            with suppress(OSError):
                self.connection.shutdown(socket.SHUT_WR)
                self.connection.settimeout(0.2)
                remaining = 512 * 1024
                while remaining > 0 and self.rfile.read(min(64 * 1024, remaining)):
                    remaining -= 64 * 1024

    def match_credentials(self, user_text, pw_text, allow_password_only=False):
        policy = self.server.policy
        admin = policy["credentials"]
        viewer = policy["viewer_credentials"]
        u_bytes = (user_text or "").strip().encode("utf-8")
        p_bytes = (pw_text or "").strip().encode("utf-8")
        role = None
        if admin is not None:
            u_ok = hmac.compare_digest(u_bytes, admin[0])
            p_ok = hmac.compare_digest(p_bytes, admin[1])
            if p_ok and (u_ok or (allow_password_only and not u_bytes)):
                role = "admin"
        if viewer is not None:
            vu_ok = hmac.compare_digest(u_bytes, viewer[0])
            vp_ok = hmac.compare_digest(p_bytes, viewer[1])
            if vp_ok and (vu_ok or (allow_password_only and not u_bytes)) and role is None:
                role = "viewer"
        return role

    def sign_session(self, role, ttl):
        exp = int(time.time()) + ttl
        payload = f"{role}.{exp}"
        sig = hmac.new(self.server.policy["cookie_secret"], payload.encode("utf-8"), hashlib.sha256).hexdigest()
        return f"{payload}.{sig}"

    def cookie_role(self):
        raw = self.headers.get("Cookie", "")
        if not raw:
            return None
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            return None
        morsel = jar.get(SESSION_COOKIE)
        if morsel is None:
            return None
        parts = morsel.value.split(".")
        if len(parts) != 3:
            return None
        role, exp_text, sig = parts
        if role not in ("admin", "viewer") or not re.fullmatch(r"[0-9]{9,12}", exp_text):
            return None
        if role == "viewer" and self.server.policy["viewer_credentials"] is None:
            return None
        expected = hmac.new(
            self.server.policy["cookie_secret"], f"{role}.{exp_text}".encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(sig, expected) or int(exp_text) <= int(time.time()):
            return None
        return role

    def current_role(self):
        policy = self.server.policy
        if policy["credentials"] is None:
            return "local"
        if "Authorization" in self.headers:
            header = self.headers.get("Authorization", "")
            scheme, _, token = header.partition(" ")
            if scheme.lower() != "basic" or not token.strip():
                return None
            try:
                decoded = base64.b64decode(token.strip(), validate=True).decode("utf-8")
            except (ValueError, UnicodeDecodeError):
                return None
            if ":" not in decoded:
                return None
            user, password = decoded.split(":", 1)
            return self.match_credentials(user, password, allow_password_only=False)
        return self.cookie_role()

    def handle_auth_post(self, url):
        if self.headers.get_content_type() != "application/json":
            return self.fail(415, "请发送 application/json。")
        length = self.headers.get("Content-Length", "")
        if (self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) != 1
                or not re.fullmatch(r"[0-9]{1,7}", length) or int(length) > 16384):
            return self.fail(400, "请求长度无效。")
        try:
            payload = json.loads(self.rfile.read(int(length)).decode("utf-8"))
        except (ValueError, RecursionError):
            return self.fail(400, "JSON 格式无效。")
        if not isinstance(payload, dict):
            return self.fail(400, "请提交登录对象。")
        secure = "; Secure" if self.headers.get("Origin", "").lower().startswith("https://") else ""
        if url == "/api/auth/logout":
            cookie = f"{SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{secure}"
            return self.respond(b'{"ok":true}', **{"Set-Cookie": cookie})
        policy = self.server.policy
        if policy["credentials"] is None:
            return self.respond(as_json({"ok": True, "role": "local"}))
        user = payload.get("user", "")
        password = payload.get("password", "")
        remember = payload.get("remember", True)
        if not isinstance(user, str) or not isinstance(password, str) or not isinstance(remember, bool):
            return self.fail(400, "登录字段格式无效。")
        role = self.match_credentials(user, password, allow_password_only=True)
        if role is None:
            return self.fail(401, "账号或访问口令不正确。")
        ttl = 30 * 86400 if remember else 12 * 3600
        token = self.sign_session(role, ttl)
        max_age = f"; Max-Age={ttl}" if remember else ""
        cookie = f"{SESSION_COOKIE}={token}; Path=/{max_age}; HttpOnly; SameSite=Lax{secure}"
        return self.respond(as_json({"ok": True, "role": role}), **{"Set-Cookie": cookie})

    def post(self, url, lib, role="local"):
        if role == "viewer" and url not in VIEWER_SAFE_POSTS:
            return self.fail(403, "当前为访客只读模式，个人阅读进度仅保存在本机浏览器，无法修改服务器资料或调用大模型。")
        if url == "/api/open-external" and self.server.policy["desktop_isolated"]:
            return self.fail(403, "容器或远程服务器模式下不支持调用宿主机外部程序，请在浏览器内直接阅读或下载 PDF。")
        bilingual = url.startswith("/api/bilingual/")
        writing = url in ("/api/writing/match-terms", "/api/writing/lint",
                          "/api/writing/generate", "/api/writing/drafts")
        upload = url == "/api/bilingual/upload"
        derivation = url in ("/api/derivations/derive", "/api/derivations/delete")
        exports = url in ("/api/comparison/export", "/api/pinboard/export", "/api/databases/resolve")
        if not (bilingual or writing or derivation or exports) and url not in STORES and url not in ("/api/open-external", "/api/radar-state", "/api/radar/refresh", "/api/skills/task-pack"):
            return self.fail(404, "接口不存在。")
        binary = upload and self.headers.get_content_type() == "application/pdf"
        if not binary and self.headers.get_content_type() != "application/json":
            return self.fail(415, "请发送 application/json。")
        length = self.headers.get("Content-Length", "")
        if (self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) != 1
                or not re.fullmatch(r"[0-9]{1,12}", length)):
            return self.fail(400, "请求长度无效。")
        if int(length) > MAX_UPLOAD and upload:
            return self.fail(413, "上传 PDF 请控制在 48 MiB 以内。")
        if not upload and int(length) > MAX_BODY:
            return self.fail(413, "单次提交请控制在 8 MiB 以内。")
        if binary:
            return self.respond(as_json(lib.bilingual.upload(self.rfile.read(int(length)), self.headers.get("X-Filename"))))
        try:
            payload = json.loads(self.rfile.read(int(length)).decode("utf-8"))
        except (ValueError, RecursionError):
            return self.fail(400, "JSON 格式无效。")
        if payload is None:
            return self.fail(400, "请提供完整的保存内容。")
        if url == "/api/databases/resolve":
            from ee_databases import resolve
            return self.respond(as_json(resolve(payload)))
        if url == "/api/comparison/export":
            return self.respond(as_json(lib.comparison.export(payload)))
        if url == "/api/pinboard/export":
            output = capstone_export.handout(lib, payload)
            if isinstance(output, dict):
                return self.respond(as_json(output))
            ext = payload["format"]
            return self.respond(output.encode("utf-8"), MARKDOWN if ext == "md" else MIME[".html"],
                                **{"Content-Disposition": f'attachment; filename="discussion.{ext}"'})
        if url == "/api/skills/task-pack":
            return self.respond(as_json(dsh_harness.pack(lib, payload)))
        if upload:
            if not isinstance(payload, dict) or not isinstance(payload.get("pdf_base64"), str):
                return self.fail(400, "请提供 pdf_base64。")
            raw = base64.b64decode(payload["pdf_base64"], validate=True)
            return self.respond(as_json(lib.bilingual.upload(raw, payload.get("filename"))))
        if derivation:
            if not isinstance(payload, dict):
                raise ValueError("请提供推导参数。")
            action = lib.derivations.derive if url.endswith("/derive") else lib.derivations.delete
            return self.respond(as_json(action(payload)))
        if writing:
            return self.respond(as_json(lib.writing.post(url.rsplit("/", 1)[-1], payload)))
        if bilingual:
            return self.respond(as_json(lib.bilingual.post(url[len("/api/bilingual/"):], payload)))
        if url == "/api/radar-state":
            return self.respond(as_json(lib.radar_state(payload)))
        if url == "/api/radar/refresh":
            return self.respond(as_json(lib.refresh(payload)))
        if url == "/api/open-external":
            lib.external(payload)
            return self.respond(b'{"ok":true}')
        self.respond(as_json(lib.store(STORES[url], payload)))

    def send_file(self, path):
        with path.open("rb") as f:
            size = os.fstat(f.fileno()).st_size
            status, start, length = 200, 0, size
            headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, no-cache"}
            if "Range" in self.headers:
                try:
                    start, end = byte_range(self.headers["Range"], size)
                except ValueError:
                    headers["Content-Range"] = f"bytes */{size}"
                    return self.respond(b"", status=416, **headers)
                status, length = 206, end - start + 1
                headers["Content-Range"] = f"bytes {start}-{end}/{size}"
                f.seek(start)
            self.headers_for(status, MIME[path.suffix.lower()], length, headers)
            if self.command == "HEAD":
                return
            while length:
                chunk = f.read(min(length, 256 * 1024))
                if not chunk:
                    self.close_connection = True
                    break
                self.wfile.write(chunk)
                length -= len(chunk)

    def valid_request_origin(self):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1:
            return False
        raw_authority = hosts[0].strip().lower()
        name, port = parse_authority(raw_authority)
        if name is None:
            return False
        policy = self.server.policy
        local_ports = {self.server.server_port}
        if policy["published_port"]:
            local_ports.add(policy["published_port"])
        if not policy["allow_any"]:
            if name in LOOPBACK:
                allowed_ports = set(local_ports)
                if 80 in local_ports or 443 in local_ports:
                    allowed_ports.add(None)
                if port not in allowed_ports:
                    return False
            elif name in policy["external_hosts"]:
                if port not in ({None, 80, 443} | local_ports):
                    return False
            else:
                return False
        origins = self.headers.get_all("Origin", [])
        if len(origins) > 1:
            return False
        if origins and origins[0].strip().lower() not in (f"http://{raw_authority}", f"https://{raw_authority}"):
            return False
        return True

    def dispatch(self):
        if not self.valid_request_origin():
            return self.fail(403, "仅允许已授权主机的同源请求。")
        if self.command == "POST" and self.headers.get("Sec-Fetch-Site") == "cross-site":
            return self.fail(403, "不接受跨站写入。")
        raw_path = self.path.partition("?")[0]
        if self.command == "GET" and raw_path == "/api/health":
            return self.respond(b'{"ok":true}')
        url = unquote(raw_path, errors="strict")
        if (not url.startswith("/") or re.search(r'[\x00-\x1f\\:*?"<>|]', url)
                or (url != "/" and any(not p or p.startswith(".") or p.endswith((" ", "."))
                                       for p in url[1:].split("/")))):
            return self.fail(403, "访问路径无效。")
        role = self.current_role()
        policy = self.server.policy
        if url == "/api/auth/session" and self.command == "GET":
            return self.respond(as_json({
                "auth_required": policy["credentials"] is not None,
                "authenticated": role is not None,
                "role": role or "anonymous",
                "viewer_enabled": policy["viewer_credentials"] is not None,
            }))
        if url in ("/api/auth/login", "/api/auth/logout") and self.command == "POST":
            return self.handle_auth_post(url)
        lib = self.server.library
        if role is None:
            if self.command in ("GET", "HEAD") and url in PUBLIC_WEB and (WEB / url[5:]).is_file():
                return self.send_file(lib.file(url))
            accept = self.headers.get("Accept", "").lower()
            if (self.command in ("GET", "HEAD") and url in ("/", "/login")
                    and "text/html" in accept and "Authorization" not in self.headers
                    and (WEB / "login.html").is_file()):
                return self.send_file(lib.file("/web/login.html"))
            return self.fail(401, "需要访问口令。", **{"WWW-Authenticate": CHALLENGE})
        if url == "/login" and self.command in ("GET", "HEAD"):
            if (WEB / "login.html").is_file():
                return self.send_file(lib.file("/web/login.html"))
            url = "/"
        if self.command == "POST":
            return self.post(url, lib, role=role)
        page_match = re.fullmatch(r"/api/pdf-page/([a-z0-9_]+)/([1-9][0-9]{0,2})\.png", url)
        if page_match:
            png, etag, total = lib.pdf_page(page_match[1], int(page_match[2]))
            headers = {"ETag": etag, "Cache-Control": "private, max-age=3600", "X-Page-Count": str(total)}
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                for key, value in headers.items():
                    self.send_header(key, value)
                return self.end_headers()
            return self.respond(png, MIME[".png"], **headers)
        if url.startswith(("/api/bilingual/assets/", "/data/bilingual/")):
            return self.send_file(lib.bilingual.asset(url))
        if url == "/api/skills":
            return self.respond(as_json({"skills": dsh_harness.skills()}))
        if url == "/api/databases":
            from ee_databases import directory
            return self.respond(as_json(directory()))
        if url == "/api/pack-presets":
            from ee_presets import PRESETS
            return self.respond(as_json(PRESETS))
        if url == "/api/comparison/presets":
            return self.respond(as_json(capstone_export.presets(lib.pack["comparison_presets"])))
        if url == "/api/derivations":
            return self.respond(as_json(lib.derivations.records()))
        if url == "/api/bilingual/config":
            if role == "viewer":
                return self.respond(as_json({
                    "engine_mode": "direct_api", "base_url": "", "model": "", "concurrency": 1,
                    "has_key": False, "key_masked": "", "key_source": "none",
                    "dsh_model": "", "dsh_provider": "", "dsh_reasoning": "medium",
                    "dsh_status": {"available": False, "has_credentials": False, "runtime_label": "访客只读模式"},
                    "viewer_readonly": True,
                }))
            return self.respond(as_json(lib.bilingual.settings()))
        if url == "/api/bilingual/list":
            return self.respond(as_json(lib.bilingual.listings()))
        if url == "/api/bilingual/search":
            return self.respond(as_json(lib.bilingual.search_index()))
        match = re.fullmatch(r"/api/bilingual/edition/([a-z0-9_]+)", url)
        if match:
            return self.respond(as_json(lib.bilingual.load(match[1])))
        match = re.fullmatch(r"/api/bilingual/export/([a-z0-9_]+)\.(html|md)", url)
        if match:
            from bilingual_export import export
            doc_id, fmt = match.groups()
            content = export(lib.bilingual.load(doc_id), lib.bilingual.asset, fmt)
            return self.respond(content, MIME["." + fmt], **{
                "Content-Disposition": f'attachment; filename="{doc_id}.{fmt}"'})
        if url == "/api/writing/drafts":
            if role == "viewer":
                return self.respond(b'{"drafts":[]}')
            return self.respond(as_json(lib.writing.drafts()))
        lazy = {"/api/figure-gallery": lib.gallery, "/api/writing/studio": lib.writing}
        if url in lib.cached or url in lazy:
            if url == "/api/corpus":
                body, compressed, etag = lib.corpus("pack=1" in self.path.partition("?")[2].split("&"))
            else:
                body, compressed, etag = lazy[url].snapshot() if url in lazy else lib.cached[url]
            headers = {"ETag": etag, "Vary": "Accept-Encoding", "Cache-Control": "private, no-cache"}
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                for key, value in headers.items():
                    self.send_header(key, value)
                return self.end_headers()
            for coding in self.headers.get("Accept-Encoding", "").lower().split(","):
                name, _, options = coding.strip().partition(";")
                if name == "gzip" and not re.fullmatch(r"\s*q\s*=\s*0(?:\.0*)?\s*", options):
                    headers["Content-Encoding"] = "gzip"
                    return self.respond(compressed, **headers)
            return self.respond(body, **headers)
        if url in STORES:
            role_header = {"X-Zhifreq-Role": role}
            if role == "viewer" and STORES[url] == NOTES:
                return self.respond(b"{}", **role_header)
            return self.respond(as_json(lib.store(STORES[url])), **role_header)
        if url == "/api/radar-state":
            if role == "viewer":
                raw_state = lib.radar_state()
                clean_items = [{**item, "eligible": True} for item in raw_state["cached_feed"].get("items", [])]
                return self.respond(as_json({
                    "checked_sources": {},
                    "feedback": {},
                    "prefs": raw_state["prefs"],
                    "cached_feed": {**raw_state["cached_feed"], "items": clean_items},
                    "summary": {"anchors": 0, "teams": 0, "positive": 0, "negative": 0},
                }))
            return self.respond(as_json(lib.radar_state()))
        if url in ("/api/export/profile.json", "/api/export/profile.md", "/api/export/intake.md"):
            if role == "viewer":
                return self.fail(403, "访客只读模式不导出管理员个人画像。")
            filename = url.rsplit("/", 1)[1]
            body, mime = lib.radar_export(filename)
            return self.respond(body, mime, **{"Content-Disposition": "attachment; filename=" + filename})
        if url == "/api/export/glossary.md":
            filename = quote("科研术语与指标定义.md")
            return self.respond(export_terms(lib.master, lib.store(CUSTOM)), MARKDOWN,
                                **{"Content-Disposition": "attachment; filename=glossary.md; filename*=UTF-8''" + filename})
        self.send_file(lib.file(url))

    def do_GET(self):
        try:
            self.dispatch()
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except FileNotFoundError:
            self.fail(404, "未找到该资源。")
        except (UnicodeError, RecursionError):
            self.fail(400, "请检查文本编码和数据层级。")
        except ValueError as exc:
            self.fail(400, str(exc))
        except RuntimeError:
            self.fail(500, "本地处理失败，请检查 PDF 文字层、PyMuPDF 与 Node.js 环境。")
        except OSError as exc:
            self.log_error("本地操作失败 %r", exc)
            self.fail(500, "本地操作失败，请检查用户文件或系统关联程序。")

    do_HEAD = do_POST = do_GET


class Server(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR would let two instances bind the same port.
    allow_reuse_address = False
    request_queue_size = 64


class ServerV6(Server):
    address_family = socket.AF_INET6


def make_server(port=8765, user_dir="user_data", data_dir=None, *, host=None, allowed_hosts=None, auth=None, viewer_auth=None):
    if not 0 <= port <= 65535:
        raise ValueError("端口须在 0 到 65535 之间。")
    policy = parse_network_policy(
        os.getenv("ZHIFREQ_HOST", HOST) if host is None else host,
        allowed_hosts,
        auth,
        viewer_auth,
    )
    lib = Library(user_dir, data_dir)
    cls = ServerV6 if policy["ipv6"] else Server
    candidates = [0] if port == 0 else range(port, 65536)
    for number in candidates:
        try:
            server = cls((policy["bind_addr"], number), Handler)
        except OSError as exc:
            if port == 0 or exc.errno not in (errno.EADDRINUSE, errno.EACCES):
                raise
            continue
        server.library = lib
        server.policy = policy
        return server
    raise OSError("未找到可用端口，请用 --port 指定较小的起始端口。")


def main():
    parser = argparse.ArgumentParser(description="启动知频研读工作台")
    parser.add_argument("--host", default=None, help="监听地址（默认 127.0.0.1，可由 ZHIFREQ_HOST 指定）")
    parser.add_argument("--port", type=int, default=8765, help="首选端口（默认 8765）")
    parser.add_argument("--allowed-hosts", default=None, help="逗号分隔的允许访问域名或 IP（需配合 ZHIFREQ_PASSWORD）")
    parser.add_argument("--no-browser", action="store_true", help="不自动打开浏览器")
    parser.add_argument("--user-dir", default="user_data", help="learning-portal 内的独立用户数据目录")
    parser.add_argument("--data-dir", help="学科包根目录")
    args = parser.parse_args()
    try:
        server = make_server(args.port, args.user_dir, args.data_dir,
                             host=args.host, allowed_hosts=args.allowed_hosts)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    with server:
        display_host = HOST if server.policy["canonical_bind"] in ANY_ADDR else server.policy["canonical_bind"]
        url = f"http://{display_host}:{server.server_port}/"
        if args.port and args.port != server.server_port:
            print(f"端口 {args.port} 不可用，已自动切换。")
        auth_note = "已启用 Basic Auth 口令保护" if server.policy["credentials"] else "本机回环免口令模式"
        print(f"\n{'=' * 54}\n  {server.library.pack['brand_title']}    {url}\n{'=' * 54}\n"
              f"  用户目录    {server.library.user_dir}\n"
              f"  安全模式    {auth_note}\n"
              f"  保持此窗口打开，按 Ctrl+C 停止服务。\n", flush=True)
        if not args.no_browser and not server.policy["desktop_isolated"]:
            threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n服务已停止。")


if __name__ == "__main__":
    main()

"""Single-file bilingual exports. All mathematical typesetting runs locally at export time."""

import base64
from functools import lru_cache
from html import escape
import re

import bilingual_qa as qa


def uri(data, mime="image/png"):
    return f"data:{mime};base64," + base64.b64encode(data).decode("ascii")


@lru_cache(maxsize=1)
def stylesheet():
    def include(match):
        font = qa.KATEX / "fonts" / match[1]
        return "src:url(" + uri(font.read_bytes(), "font/woff2") + ') format("woff2")'

    raw = (qa.KATEX / "katex.min.css").read_text(encoding="utf-8")
    return (
        re.sub(r"src:url\(fonts/([\w-]+\.woff2)\)[^}]*", include, raw)
        + """
*{box-sizing:border-box}body{background:#f6f5f0;color:#18181b;margin:0;font:16px/1.85 "Microsoft YaHei",sans-serif}
main{max-width:1400px;margin:auto;padding:1rem clamp(1rem,4vw,4rem) 5rem;background:white}
nav{position:sticky;top:0;background:#efece4;z-index:5;text-align:center;padding:10px 0}
label{display:inline-block;cursor:pointer;padding:3px 14px;font-size:14px}
input[type=radio]{position:fixed;left:-60px}
#both:checked~nav [for=both],#chinese:checked~nav [for=chinese],#english:checked~nav [for=english]{
color:white;background:#1e40af;border-radius:5px}
input:focus-visible~nav label{outline:1px dotted #1e40af}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:3%;padding:12px 0;border-bottom:1px solid #ebe9e2}
.pair>*{min-width:0;margin:0;overflow-wrap:anywhere}.en{font-family:Georgia,serif;font-size:1.08em;line-height:1.72}
#english:checked~main .zh,#chinese:checked~main .en{display:none}
#english:checked~main .pair,#chinese:checked~main .pair{display:block}
#english:checked~main,#chinese:checked~main{max-width:900px}
h1,h2,h3,h4{font-family:Georgia,"Microsoft YaHei",serif;line-height:1.4;margin:1.2rem 0 .5rem}
small,summary,nav,a{color:#1e40af}summary{cursor:pointer}img{display:block;max-width:100%;margin:1rem auto}
figure{margin:1rem 0;padding:12px;background:#faf9f5;border:1px solid #e2dfd5}
.math,.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;margin:1em 0}
th,td{border:1px solid #ddd;padding:6px 9px;overflow-wrap:normal}th{background:#f2f2ef}
ol{overflow-wrap:anywhere}li{padding:5px}section,li{scroll-margin-top:80px}
@media(max-width:780px){.pair{display:block}.pair .en{margin-bottom:12px}}
@media print{nav{display:none}figure,.pair{break-inside:avoid}main{padding:0}}
"""
    )


def typeset(d):
    exprs = {(m.group(1), False) for s in qa.strings(d) for m in qa.INLINE.finditer(s)}
    exprs.update(
        (b["latex"], True)
        for s in d["sections"]
        for b in s["blocks"]
        if b["kind"] == "equation" and b.get("render_mode") == "katex"
    )
    ordered = sorted(exprs)
    results = qa.katex(ordered, render=True)
    if any(not r["ok"] for r in results):
        raise ValueError("译本仍有无法渲染的公式。")
    return {key: value["html"] for key, value in zip(ordered, results)}


def export(edition, asset, fmt):
    if edition["status"] != "completed":
        raise ValueError("请在全部章节完成后导出。")
    html = fmt == "html"
    rendered = typeset(edition) if html else {}
    out = []
    add = out.append
    meta = edition["meta"]

    def md(text):
        return escape(str(text), quote=False).replace("](", r"\](")

    def inline(text):
        def plain(value):
            return (
                re.sub(r"\[\^(\d+)\]", r'<sup><a href="#note-\1">\1</a></sup>', escape(value))
                if html
                else md(value)
            )

        pos, parts = 0, []
        for m in qa.INLINE.finditer(text):
            parts.extend([plain(text[pos : m.start()]), rendered[m.group(1), False] if html else m.group()])
            pos = m.end()
        return "".join(parts) + plain(text[pos:])

    def pair(en, zh, tag="p"):
        a, b = inline(en), inline(zh)
        if html:
            add(
                f'<div class="pair"><{tag} class="en" lang="en">{a}</{tag}><{tag} class="zh">{b}</{tag}></div>'
            )
        else:
            prefix = "#" * int(tag[1]) + " " if tag.startswith("h") else ""
            add(prefix + a + "\n\n" + prefix + b)

    def image(b):
        src = uri(asset(b.get("img_url") or b["crop_url"]).read_bytes())
        alt = escape(b.get("label") or ("Eq. " + str(b.get("eq_num", ""))))
        if not html:
            add(f"![{alt}]({src})")
            return
        img = f'<img src="{src}" alt="{alt}">'
        add(
            img
            if b["kind"] == "figure" or b.get("render_mode") == "crop_fallback"
            else "<details><summary>核对原切片</summary>" + img + "</details>"
        )

    def table(b, lang):
        headers = b["headers_" + lang]
        rows = b["rows_" + lang]
        groups = {g["start"]: g[lang] for g in b.get("groups", [])}
        if html:
            add(
                f'<div class="scroll {lang}"><table><thead><tr>'
                + "".join(f"<th>{inline(x)}</th>" for x in headers)
                + "</tr></thead><tbody>"
            )
            for i, row in enumerate(rows):
                if i in groups:
                    add(f'<tr><th colspan="{len(headers)}">{inline(groups[i])}</th></tr>')
                tag = "th" if i in b.get("bold_rows", []) else "td"
                add("<tr>" + "".join(f"<{tag}>{inline(x)}</{tag}>" for x in row) + "</tr>")
            add("</tbody></table></div>")
        else:

            def line(row):
                return "| " + " | ".join(inline(c).replace("|", r"\|") for c in row) + " |"

            content = [line(headers), line(["---"] * len(headers))]
            for i, row in enumerate(rows):
                if i in groups:
                    content.append(line(["**" + groups[i] + "**"] + [""] * (len(headers) - 1)))
                content.append(line(row))
            add("\n".join(content))

    if html:
        add(
            '<!doctype html><html lang="zh-CN"><meta charset="UTF-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
            "style-src 'unsafe-inline'; img-src data:; font-src data:\">"
            "<title>" + escape(meta["title_en"]) + "</title><style>" + stylesheet() + "</style><body>"
            '<input type="radio" name="mode" id="both" checked><input type="radio" name="mode" id="chinese">'
            '<input type="radio" name="mode" id="english"><nav><label for="both">中英对照</label>'
            '<label for="chinese">中文精读</label><label for="english">英文原文</label></nav><main>'
        )
    pair(meta["title_en"], meta.get("title_zh", ""), "h1")
    authors = meta.get("authors", [])
    authors = ", ".join(authors) if isinstance(authors, list) else authors
    citation = " · ".join(
        str(v) for v in [authors, meta.get("venue"), meta.get("year"), meta.get("doi_or_arxiv")] if v
    )
    add(escape(citation) if html else md(citation))
    for field, en, zh in [("abstract", "Abstract", "摘要"), ("index_terms", "Index Terms", "关键词")]:
        if meta.get(field + "_en"):
            pair(en, zh, "h3")
            pair(meta[field + "_en"], meta[field + "_zh"])
    for section in edition["sections"]:
        if html:
            add("<section>")
        num = str(section.get("number", ""))
        prefix = num + " · " if num else ""
        pair(
            prefix + section["title_en"],
            prefix + section["title_zh"],
            "h" + str(min(4, section["level"] + 1)),
        )
        for b in section["blocks"]:
            kind = b["kind"]
            if kind in qa.TEXT:
                bullet = "• " if kind == "list_item" else ""
                pair(bullet + b["en_md"], bullet + b["zh_md"])
                continue
            if html:
                add("<figure>")
            if kind == "equation":
                number = "(" + escape(str(b["eq_num"])) + ")"
                if b["render_mode"] == "katex":
                    if html:
                        add('<div class="math">' + rendered[b["latex"], True] + "</div>")
                    else:
                        add("$$\n" + b["latex"] + "\n$$")
                add(number)
            if kind in ("figure", "table"):
                if kind == "figure":
                    image(b)
                prefix = ("图 " if kind == "figure" else "表 ") + str(b.get("fig_num") or b.get("table_num"))
                pair(b["label"] + ". " + b["caption_en"], prefix + "　" + b["caption_zh"])
                if kind == "table" and b["render_mode"] == "table":
                    table(b, "en")
                    table(b, "zh")
                    if b.get("notes_en"):
                        pair(b["notes_en"], b["notes_zh"])
            if kind == "algorithm":
                pair(b["label"] + " " + b["title_en"], "算法 " + str(b["alg_num"]) + " " + b["title_zh"])
                for line in b["lines"]:
                    code = str(line["line_no"]) + "　" + line["code_md"]
                    pair(code + " " + line.get("comment_en", ""), code + " " + line.get("comment_zh", ""))
            if kind != "figure" and b.get("crop_url"):
                image(b)
            if html:
                add("</figure>")
        if html:
            add("</section>")
    if edition["footnotes"]:
        pair("Footnotes", "脚注", "h2")
        for foot in edition["footnotes"]:
            n = escape(str(foot["num"]))
            if html:
                add(f'<section id="note-{n}"><small>{n} · p.{foot["page"]}</small>')
                pair(foot["en_md"], foot["zh_md"])
                add("</section>")
            else:
                add(f"[^{n}]: " + inline(foot["en_md"]) + "　" + inline(foot["zh_md"]))
    if edition["references"]:
        add("<h2>References</h2><ol>" if html else "## References")
        for ref in edition["references"]:
            n = escape(str(ref["num"]))
            add(
                f'<li id="ref-{n}">' + escape(ref["text_en"]) + "</li>"
                if html
                else f"[{n}] " + md(ref["text_en"])
            )
        if html:
            add("</ol>")
    if html:
        add("</main></body></html>")
    return ("\n\n".join(out) + "\n").encode("utf-8")

"""Build an isolated subject pack or a clean, allowlisted public release."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile

import fitz

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server  # noqa: E402
import figure_gallery as gallery  # noqa: E402
import starter_pack as st  # noqa: E402
import ee_content as ee  # noqa: E402
import ee_presets  # noqa: E402
import bib_ris  # noqa: E402


def save(root, name, obj):
    path = root / (name + ".json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", "utf8")


def clean(value, limit=150):
    return re.sub(r"[\x00-\x1f<>$`\\]+", " ", str(value or "")).strip()[:limit]


def inspect(doc, file):
    if doc.needs_pass or not doc.page_count:
        raise ValueError(f"无法读取加密或空白文档 {file.name}")
    meta = doc.metadata or {}
    lines = []
    anchors = []
    for page in doc:
        for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
            for line in block.get("lines", []):
                s = clean("".join(x["text"] for x in line["spans"]))
                if not s:
                    continue
                size = max(x["size"] for x in line["spans"])
                if not page.number and line["bbox"][1] < page.rect.height * 0.55:
                    lines.append((size, s))
                if len(s) < 90 and re.match(
                    r"^(?:[IVX]+\.|\d+\.?\s+|第.{1,5}[章节]|abstract\b|摘要|introduction\b|references\b|结论)",
                    s,
                    re.I,
                ):
                    anchors.append(dict(title=s, page=page.number + 1, level=1))
    toc = [
        dict(title=clean(t), page=p, level=level)
        for level, t, p in doc.get_toc()
        if 0 < p <= len(doc)
    ]
    title = clean(meta.get("title"))
    if not title or title.lower() in ("untitled", "unknown"):
        title = max(lines, key=lambda x: x[0])[1] if lines else clean(file.stem)
    author = clean(meta.get("author"))
    if not author:
        for _, s in lines:
            if (
                re.fullmatch(r"(?:[A-Z][a-z]+ ){1,3}[A-Z][a-z]+(?:, .*)?", s)
                and s != title
            ):
                author = s.split(",")[0]
                break
    year = re.search(
        r"(?:19|20)\d{2}",
        (meta.get("creationDate") or "") + " " + doc[0].get_text()[:2000],
    )
    return (
        title or "未命名文献",
        author or "作者待核",
        int(year[0]) if year else 0,
        (toc or anchors or [dict(title="首页", page=1, level=1)])[:60],
    )


def diagrams(doc, out, ident):
    """Union adjacent vector paths, raster objects and nearby axis labels on each page."""
    for page in doc:
        if page.rotation:
            continue
        rects = [fitz.Rect(i["bbox"]) for i in page.get_image_info()]
        paths = page.get_drawings()
        if paths and len(paths) < 12000:
            if hasattr(page, "cluster_drawings") and tuple(
                map(int, fitz.VersionBind.split(".")[:2])
            ) >= (1, 26):
                rects.extend(
                    page.cluster_drawings(drawings=paths, x_tolerance=9, y_tolerance=9)
                )
            else:
                rects.extend(d["rect"] for d in paths)
        regions = []
        for box in rects:
            if (
                box.width > 0.99 * page.rect.width
                and box.height > 0.85 * page.rect.height
            ):
                continue
            for old in regions[:]:
                if (box + (-9, -9, 9, 9)).intersects(old):
                    box |= old
                    regions.remove(old)
            regions.append(box)
            if len(regions) > 250:
                break
        texts = page.get_text("blocks")
        for box in sorted(regions, key=lambda r: (r.y0, r.x0)):
            if (
                box.width < 85
                or box.height < 46
                or box.width * box.height > 0.7 * page.rect.width * page.rect.height
            ):
                continue
            clip = (box + (-6, -6, 6, 6)) & page.rect
            if any(
                len(t[4]) > 230 and clip.intersects(fitz.Rect(t[:4])) for t in texts
            ):
                continue
            caption = next(
                (
                    clean(t[4], 300)
                    for t in texts
                    if 0 <= t[1] - box.y1 < 65
                    and box.x0 - 40 < t[0] < box.x1
                    and re.match(r"^(fig(?:ure)?\.?|图)\s*\d", t[4], re.I)
                ),
                "",
            )
            yield page, clip, caption


def extract(root, doc, ident, edition):
    dest = root / "figures" / ident
    dest.mkdir(parents=True)
    rows = []
    if edition:
        figs = [
            b for s in edition["sections"] for b in s["blocks"] if b["kind"] == "figure"
        ]
        candidates = ((doc[0], None, b["caption_en"]) for b in figs)
    else:
        candidates = diagrams(doc, dest, ident)
    for page, clip, caption in candidates:
        i = len(rows) + 1
        name = f"fig{i}"
        path = dest / (name + ".png")
        if edition:
            shutil.copyfile(root / "bilingual" / ident / "crops" / path.name, path)
        else:
            scale = min(240 / 72, 2800 / max(clip.width, clip.height))
            page.get_pixmap(clip=clip, matrix=fitz.Matrix(scale, scale)).save(str(path))
        try:
            info = gallery.measure_pdf_image(path)
        except ValueError:
            path.unlink()
            continue
        cn = (
            figs[i - 1]["caption_zh"]
            if edition
            else caption or f"第 {page.number + 1} 页 · 自动提取图 {i}（请核对原图）"
        )
        rows.append(
            dict(
                fig_id=name,
                fig_num=i,
                page=page.number + 1,
                rel_path=path.relative_to(root).as_posix(),
                caption_en=caption or f"Extracted figure {i}",
                caption_zh=cn,
                dpi=240 if edition else round(scale * 72),
                width_pt=clip.width if clip else info["width"] * 0.3,
                **info,
            )
        )
    return rows


def glossary(root, doc):
    terms = []
    for scope, rows in ee.TERMS.items():
        for zh, en, abbr, symbol, unit, definition in rows:
            ident = f"C{len(terms) + 1:02}"
            cited = bool(doc and ident in st.TERM_IDS)
            terms.append(dict(
                id=ident, scope=scope, zh=zh, en=en, abbr=abbr, symbol_latex=symbol,
                unit=unit, definition=definition, aliases=ee.ALIASES.get(abbr, []),
                forbidden=ee.FORBIDDEN.get(en, []), status="项目约定",
                contrast_ids=[c["id"] for c in ee.CONTRASTS if ident in c["term_ids"]],
                source_text="原创教学算例，第 1 页" if cited else "EE 工作台项目定义",
                external_refs=[], zh_evidence="项目用语",
                sources=[dict(doc_id=doc, page=1, search=abbr or en, role="算例用法")] if cited else [],
            ))
    fields = [server.term_fields(term) for term in terms]
    server.validate_term_fields(fields)
    save(root, "glossary", dict(
        version="1.1", counts={scope: len(rows) for scope, rows in ee.TERMS.items()},
        terms=terms, contrasts=ee.CONTRASTS, sources={}, external_sources={},
    ))
    lines = [
        "# 科研术语与指标定义", "",
        "下表采用本项目的中英对照和符号约定。禁用词仅针对所列专业语境。", "",
        "| 编号 | 范围 | 中文名称 | 英文名称 | 缩写 | 符号 | 统一单位 | 旧称与检索词 | 定义及适用条件 | 依据 | 状态 |",
        "|" + "---|" * 11,
        *("| " + " | ".join(row) + " |" for row in fields),
    ]
    (root / "科研术语与指标定义.md").write_text("\n".join(lines) + "\n", "utf8")


def writing(root, catalog, starter):
    genres = {}
    for key, title in zip(
        "abstract introduction related_work system_model algorithm_complexity simulation_results conclusion".split(),
        "摘要 引言 相关工作 系统模型 算法与复杂度 实验结果 结论".split(),
    ):
        genres[key] = dict(
            title_zh=title,
            word_range=[170, 210] if key == "abstract" else [100, 400],
            target_sentence_words=25,
            required_elements=["研究对象", "成立条件", "证据范围"],
            red_lines=["只报告已核对的结果，避免夸大适用范围"],
            scope="单节",
        )
    demos = []
    phrases = [
        dict(id=f"ee{i:02}", section=section, move_id=f"move{i:02}", move_zh=move,
             intent_zh=intent, template_latex=template, quote_en=example,
             domain="", origin="original", license="MIT")
        for i, (section, move, intent, template, example) in enumerate(ee.PHRASES, 1)
    ]
    if starter:
        from writing_linter import lint

        en = st.NOTES[1][4]
        demos = [
            dict(
                id="drift_example",
                title_zh="窗口跟踪",
                genre="abstract",
                domain=catalog[0]["domain"],
                scenario_zh="练习片段 · 说明随机噪声与跟踪滞后的权衡",
                mode="zh_to_en",
                draft_text=st.NOTES[1][5],
                latex_en=en,
                doc_ids=[],
                cite_keys=[],
                lint_report=lint(en),
                bibtex_bundle="",
                sentence_pairs=[
                    dict(
                        source_zh_or_draft=st.NOTES[1][5],
                        target_en=en,
                        upgrade_note_zh="先定义估计对象，随后说明加长窗口的收益和代价。",
                    )
                ],
            )
        ]
    save(
        root,
        "writing_studio",
        dict(
            phrasebank=phrases,
            genres=genres,
            showcases=demos,
            notation_templates=[
                dict(id=key, title_zh=title, latex=r"\emph{Notations}: " + latex, zh=zh)
                for key, title, latex, zh in ee.NOTATIONS
            ],
        ),
    )


def build(root, papers, name, starter=False, preset="ee_general", bibliography=None):
    root.mkdir(exist_ok=True, parents=True)
    (root / "papers").mkdir()
    editions = {}
    if starter:
        for i in range(2):
            edition = st.note(root, i)
            ident = edition["id"]
            editions[ident] = edition
            save(root, "bilingual/" + ident + "/edition", edition)
        papers = [(root / "papers" / (d + ".pdf"), "统计估计") for d in editions]
    docs = []
    atlas = []
    groups = defaultdict(list)
    domains = {}
    figures = []
    nodes = {}
    used_keys = set()
    for file, subject in papers:
        ident = (
            file.stem
            if starter
            else "paper_" + sha256(file.read_bytes()).hexdigest()[:16]
        )
        if ident in nodes:
            continue
        rel = "papers/" + ident + ".pdf"
        if not starter:
            shutil.copyfile(file, root / rel)
        domain = (
            "estimation"
            if starter
            else "field_" + sha256(subject.encode()).hexdigest()[:10]
        )
        domains[domain] = subject
        groups[domain].append(ident)
        ed = editions.get(ident)
        with fitz.open(root / rel) as pdf:
            title, author, year, anchors = inspect(pdf, file)
            ref = bibliography.match(file, pdf, title) if bibliography else None
            if ref:
                title = clean(ref["title"], 1000)
                author = clean(ref["authors"][0]) if ref["authors"] else author
                year = ref["year"] or year
            pages = len(pdf)
            figs = extract(root, pdf, ident, ed)
        short = f"文献 {len(docs) + 1:02} · " + title[:10]
        cn = title
        if ed:
            year = 2026
            cn = ed["meta"]["title_zh"]
            short = st.NOTES[len(docs)][3]
            anchors = [
                dict(title=s["title_en"], level=1, page=1) for s in ed["sections"]
            ]
        venue = "Signal Processing Notes" if starter else "本地 PDF · 题录待核"
        if ref:
            cn = clean(ref["title_zh"], 1000) or title
            venue = clean(ref["venue"]) or ("arXiv" if ref["arxiv_id"] else venue)
        nodes[ident] = dict(short_title_zh=short)
        doc = dict(
            id=ident,
            domain=domain,
            subtrack=domain,
            group_label=subject,
            group_folder=domain,
            team_label=author,
            title_en=title,
            title_zh=cn,
            title_page=1,
            authors=[author],
            first_author=author,
            year=year,
            venue=venue,
            doi_or_arxiv="",
            document_type="paper",
            pub_status="teaching" if starter else "local",
            raw_rel_path=rel,
            viewer_rel_path=rel,
            alt_versions=[],
            cross_domains=[],
            page_count=pages,
            section_anchors=anchors,
            figures=figs,
            figure_pages=sorted(set(r["page"] for r in figs)),
            table_pages=[1] if starter else [],
        )
        if ref:
            ref = dict(ref, authors=ref["authors"] or [author], year=year)
            doc.update(pub_status="verified_bib", authors=ref["authors"],
                       doi_or_arxiv=ref["doi"] or ("arXiv:" + ref["arxiv_id"] if ref["arxiv_id"] else ""),
                       keywords=ref["keywords"])
        docs.append(doc)
        for f in figs:
            row = dict(
                **f,
                id=ident + "__" + f["fig_id"],
                doc_id=ident,
                img_url="/data/" + f["rel_path"],
                label="Fig. " + str(f["fig_num"]),
                year=year,
                team_label=author,
                domain=domain,
                subtrack=domain,
                venue=venue,
                pub_status=doc["pub_status"],
                venue_tier="local",
            )
            paradigm = (
                ("phy-chain" if f["fig_num"] == 1 else "tracking-drift")
                if ed
                else gallery.infer_paradigm(f["caption_en"])
            )
            figures.append(gallery.layout(row, paradigm))
        pending = "待核对原文"
        intro = (
            ed["meta"]["abstract_zh"]
            if ed
            else f"共 {pages} 页，发现 {len(anchors)} 个阅读锚点和 {len(figs)} 幅候选图。题名、作者、年份与图号须核对。"
        )
        if ref:
            intro = clean(ref["abstract"], 20000) or f"共 {pages} 页，已配对题录。请对照原文补充研究问题和实验条件。"
        model, analysis, result = (
            [s["blocks"][0]["zh_md"] for s in ed["sections"]]
            if ed
            else [
                "请从方法章节记录输入与输出。",
                "请核对各符号定义和适用条件。",
                "请记录比较基线、指标和不利结果。",
            ]
        )
        eqs = (
            [
                dict(
                    label="因果移动平均",
                    latex=st.EQUATION,
                    page=1,
                    meaning="当前及之前共 K 次读数等权相加。",
                )
            ]
            if ed
            else []
        )
        io = dict(
            inputs=["最近 K 个读数"] if ed else [pending],
            architecture="K 抽头等权因果 FIR 滤波器" if ed else pending,
            outputs=["当前电平估计"] if ed else [pending],
            loss_and_training="解析均方误差，无训练" if ed else pending,
        )
        assumptions = dict(
            synchronization="等间隔采样" if ed else pending,
            channel_and_pilots="独立的加性高斯白噪声（AWGN），无导频" if ed else pending,
            snr_and_priors=model,
            compute_and_latency="缓存 K 个样本" if ed else pending,
            fatal_blind_spots=[
                result if ed else "导入初稿未核验实验，不能直接用作结论。"
            ],
        )
        nav = dict(
            must_read=[dict(label=a["title"], page=a["page"]) for a in anchors[:10]],
            skippable_on_first_pass=[],
            key_equations=eqs,
        )
        guide = dict(
            id=ident,
            tier="core",
            difficulty="foundation",
            reading_time_min=pages * 5,
            tags=[subject],
            one_liner=intro,
            core_intuition=analysis,
            io_pipeline=io,
            assumption_radar=assumptions,
            reading_navigation=nav,
            standard_alignment=dict(
                level="theoretical" if ed else "exploratory",
                standards_referenced=[],
                commentary="请单独核对适用规范。",
            ),
            critical_review=dict(
                true_gain_source=analysis,
                hype_vs_reality=result,
                phd_research_hooks=[
                    "若样本相关，加长窗口还能降低多少方差？"
                    if ed
                    else "改变关键假设后结论还成立吗？"
                ],
            ),
            lineage=dict(prerequisites=[], successors=[], competitors=[]),
            glossary_terms=st.TERM_IDS if ed else [],
        )
        save(root, "guides/" + ident, guide)
        images = "\n\n".join(f"![{f['caption_zh']}]({f['rel_path']})" for f in figs)
        overview = [
            intro,
            model,
            ("$$\n" + st.EQUATION + "\n$$\n\n" if ed else "") + analysis,
            images or "未识别可独立裁切的图，请查阅原 PDF。",
            result,
            "请比较两篇示例的误差最小点。"
            if ed
            else "本页为离线索引初稿。请在双语书架发起逐段精译。",
        ]
        md = ["# " + cn]
        for i, (key, body) in enumerate(
            zip(
                [
                    "研究问题",
                    "观测与前提",
                    "方法与推导",
                    "原图",
                    "结果核对",
                    "延伸讨论",
                ],
                overview,
            )
        ):
            pg = (
                figs[0]["page"]
                if i == 3 and figs
                else anchors[min(i, len(anchors) - 1)]["page"]
            )
            md.append(f"## {i + 1}. {key} [p.{pg}]\n\n{body}")
        md.append("\n".join(f"- {a['title']} [p.{a['page']}]" for a in anchors))
        (root / "chinese_editions").mkdir(exist_ok=True)
        (root / "chinese_editions" / (ident + ".md")).write_text(
            "\n\n".join(md), "utf8"
        )
        sim = dict(
            carrier_and_bw="不涉及" if ed else pending,
            antenna_and_orbit="不涉及" if ed else pending,
            channel_and_dataset=model if ed else pending,
            mobility_and_snr="噪声方差为 1" if ed else pending,
            scale_and_hardware=assumptions["compute_and_latency"],
            baselines=["单样本读数"] if ed else [],
        )
        evidence = {k: [1] if k != "baselines" else [[1]] if ed else [] for k in sim}
        sim.update(
            evidence_page=1,
            evidence_label="p.1" if ed else "首页索引 · 待核",
            evidence_pages=evidence,
        )

        def tex(t):
            return re.sub(r"([%#&_])", r"\\\1", re.sub(r"[{}~^]", " ", t))

        bibkey = ident.replace("_", "")
        bib = (
            "@misc{"
            + bibkey
            + ",\n  author = {{"
            + tex(author)
            + "}},\n  title = {{"
            + tex(title)
            + "}},\n  year = {"
            + str(year or "n.d.")
            + "}\n}"
        )
        atlas.append(
            dict(
                id=ident,
                task_category=subject,
                dataset_tags=["解析算例" if ed else "本地导入"],
                sim_setup=sim,
                formulas=[
                    dict(
                        title=e["label"],
                        kind="信号/先验算子",
                        latex=e["latex"],
                        usage_note=e["meaning"],
                        page=1,
                    )
                    for e in eqs
                ],
                citation=bib_ris.citation(ref, bibkey, used_keys) if ref else dict(
                    bibtex_key=bibkey,
                    bibtex=bib,
                    ieee_text=f"{author}, “{title},” {venue}, {year or '年份待核'}.",
                ),
            )
        )
    ids = list(nodes)
    tracks = []
    rows = []
    for idx, (key, group) in enumerate(groups.items()):
        milestones = []
        for j in range(0, len(group), 7):
            entries = []
            for col, d in enumerate(group[j : j + 7]):
                nodes[d].update(row=sum(rows) + j // 7, col=col)
                entries.append(
                    dict(
                        id=d,
                        role="anchor" if col == 0 else "contrast",
                        why_here="从恒定电平到时变电平，比较同一方法的边界。"
                        if starter
                        else "按导入顺序建立阅读索引。",
                        takeaway_target="解释方差与偏差的权衡。"
                        if starter
                        else "核实方法假设、数据和指标。",
                    )
                )
            # One milestone per row of independent sources, no speculative citation edges.
            milestones.append(
                dict(
                    milestone_id=f"m{idx}_{j}",
                    title="窗口平均与估计误差" if starter else f"研读单元 {j // 7 + 1}",
                    goal="对照解析结果与误差曲线。"
                    if starter
                    else "对照 PDF 核验题录，标出方法和主要结论。",
                    checkpoint_question="延长窗口总会改善精度吗？"
                    if starter
                    else "哪项假设决定了结论的适用范围？",
                    concept_card_ids=[],
                    papers=entries,
                )
            )
        rows.append(len(milestones))
        tracks.append(
            dict(
                id=key,
                title=domains[key],
                code=f"Track {idx + 1}",
                color_semantic="indigo",
                positioning="对照阅读，并在专题中汇集证据。",
                estimated_hours=sum(d["page_count"] for d in docs if d["domain"] == key)
                / 12,
                milestones=milestones,
            )
        )
    save(root, "catalog", docs)
    save(root, "atlas", atlas)
    save(
        root, "roadmap", dict(tracks=tracks, concept_cards=[], recommended_schedules=[])
    )
    save(
        root,
        "lineage_map",
        dict(
            layout=dict(
                width=168,
                height=30,
                dx=208,
                dy=40,
                gap=12,
                rows=rows,
                port=4,
                verticalSpread=26,
                horizontalSpread=6,
                radius=5,
                channels={},
            ),
            nodes=nodes,
            bridges=[],
        ),
    )
    save(
        root,
        "compass",
        dict(
            wfm_ai_rx_matrix=[],
            ntn_isac_matrices=dict(ntn=[], isac=[]),
            pitfall_checklist=[],
            phd_topic_sandbox=[],
        ),
    )
    save(root, "radar_sources", ee_presets.radar_config(preset, domains, starter))
    save(root, "playgrounds", [])
    save(
        root,
        "figure_gallery",
        dict(
            schema_version=1,
            figures=figures,
            curated_palettes=[
                dict(
                    id="series",
                    name_zh="窗口与漂移",
                    name_en="Window and drift",
                    applicable_to="误差曲线",
                    design_note="以深蓝标记样本，用青色串联趋势。",
                    colors=["#1945A3", "#047D6B", "#955912", "#6F4B97", "#AE343D"],
                    source_figure_id=figures[0]["id"],
                )
            ]
            if figures
            else [],
        ),
    )
    save(root, "formula_derivations", [st.derivation()] if starter else [])
    glossary(root, ids[0] if starter else "")
    writing(root, docs, starter)
    save(
        root,
        "pack",
        dict(
            brand_title=name,
            subtitle="两篇原创算例，体验从双语对读到公式推导与讨论讲义。"
            if starter
            else "按研究方向整理的个人论文库。导学与题录为自动初稿。",
            is_starter=starter,
            preset=preset,
            default_doc_id=ids[0],
            domains=domains,
            comparison_presets=[
                dict(id="window", title="静态估计与漂移跟踪", doc_ids=ids)
            ]
            if starter
            else [],
        ),
    )
    server.Library(ROOT / "qa" / "pack-load-only", data_dir=root)


def export(root):
    deployment = {
        "Dockerfile": "Dockerfile",
        ".dockerignore": ".dockerignore",
        ".env.example": ".env.example",
        "docker-compose.yml": "docker-compose.yml",
        "scripts/docker_entry.py": "scripts/docker_entry.py",
        ".github/workflows/docker-publish.yml": "scripts/github_docker_workflow.yml",
    }
    for name, src in deployment.items():
        source = server.pack_runtime.owned(ROOT, src if (ROOT / src).is_file() else name)
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(source.read_text(encoding="utf-8-sig").encode("utf-8"))
    files = [
        "server.py",
        "pack_runtime.py",
        "ee_presets.py",
        "bib_ris.py",
        "ee_databases.py",
        "arxiv_ingest.py",
        "bilingual_engine.py",
        "bilingual_export.py",
        "bilingual_pdf.py",
        "bilingual_qa.py",
        "capstone_export.py",
        "dsh_harness.py",
        "figure_gallery.py",
        "formula_deriver.py",
        "radar.py",
        "radar_fetch.py",
        "skill_checks.py",
        "writing_engine.py",
        "writing_linter.py",
        "LICENSE",
        "start.sh",
        "start.bat",
        "requirements.txt",
    ]
    files.extend(
        "scripts/" + name
        for name in (
            "manage_pack.py",
            "starter_pack.py",
            "ee_content.py",
            "launch.py",
            "check_terms.py",
            "cli_verify_edition.py",
            "cli_verify_writing.py",
            "cli_verify_derivation.py",
            "dsh_runner.mjs",
            "dsh_runner_plugin.mjs",
        )
    )
    files.extend(
        "skills/" + name + "/SKILL.md"
        for name in (
            "ieee-bilingual-edition",
            "ieee-comsoc-authoring",
            "ieee-formula-derivation",
        )
    )
    files.extend(
        f.relative_to(ROOT).as_posix()
        for f in (ROOT / "web").iterdir()
        if f.suffix in {".js", ".mjs", ".css", ".html", ".svg", ".webmanifest"}
    )
    files.extend(
        f.relative_to(ROOT).as_posix()
        for f in (ROOT / "web/vendor/katex").rglob("*")
        if f.suffix in {".js", ".css", ".woff2", ".woff", ".ttf"}
        or f.name.startswith("LICENSE")
    )
    for name in files:
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(server.pack_runtime.owned(ROOT, name), dest)
        if name.endswith("SKILL.md"):
            text = (
                dest.read_text("utf8")
                .replace("../../data/", "../../starter_pack/")
                .replace("的 237 条术语", "的术语")
            )
            dest.write_text(
                text.replace(
                    "## 工作边界",
                    "## 工作边界\n\n适用于通信与信号处理、射频集成电路、电力电子与控制、雷达测控等 IEEE 电子电气分会的 IEEEtran 稿件。使用当前学科包的 glossary.json 锁定术语，用 atlas.json 核验文献证据。自建库请将示例路径替换为当前包中的同名文件。",
                ),
                "utf8",
            )
    (root / "start.sh").write_bytes(
        (ROOT / "start.sh").read_bytes().replace(b"\r\n", b"\n")
    )
    (root / "start.sh").chmod(0o755)
    bat = root / "start.bat"
    bat.write_bytes(bat.read_bytes().replace(b"\r\n",b"\n").replace(b"\n",b"\r\n"))
    (root / "papers").mkdir()
    (root / "papers/.gitkeep").touch()
    (root / ".gitignore").write_text(
        "/user_data/\n/data/\n/my_pack/\n/papers/*\n!/papers/.gitkeep\n/.venv/\n/dist/\n/qa/\n__pycache__/\n*.py[cod]\n.env*\n!.env.example\n*.key\n*.pem\n.DS_Store\n",
        "utf8",
    )
    (root / ".gitattributes").write_bytes(
        b"*.sh text eol=lf\n*.bat text eol=crlf\n*.pdf binary\n*.png binary\n"
        b"Dockerfile text eol=lf\n.dockerignore text eol=lf\n.env.example text eol=lf\n"
        b"*.yml text eol=lf\nscripts/docker_entry.py text eol=lf\n"
    )
    info = ROOT / "scripts/github_README.md"
    shutil.copyfile(info if info.exists() else ROOT / "README.md", root / "README.md")
    build(root / "starter_pack", [], "知频研读", True)
    if sum(f.stat().st_size for f in root.rglob("*") if f.is_file()) >= 5 * 1024**2:
        raise ValueError("发行包超出 5 MiB 限额")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    init = sub.add_parser("init")
    init.add_argument("--papers-dir", type=Path, required=True)
    init.add_argument("--bib", type=Path, help="额外的 BibTeX、RIS 或 RefWorks 文件或目录")
    init.add_argument("--preset", choices=ee_presets.PRESETS, default="ee_general")
    init.add_argument("--name", default="我的研读工作台")
    for cmd in [init, sub.add_parser("export-github")]:
        cmd.add_argument("--out", type=Path, required=True)
    opts = parser.parse_args()
    out = opts.out.absolute().resolve()
    if opts.out.absolute() != out:
        parser.error("输出目录不能是软链接或重定向路径")
    if out == ROOT or any(
        out.is_relative_to(p.resolve())
        for p in [ROOT / "data", ROOT / "user_data", Path.home() / ".dsh"]
    ):
        parser.error("请指定独立的输出目录")
    out.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=out.parent, prefix=".build-") as staging:
        tmp = Path(staging) / "package"
        tmp.mkdir()
        if opts.action == "init":
            source = opts.papers_dir.resolve()
            if not source.is_dir():
                parser.error("找不到 PDF 目录")
            if out.exists() and any(out.iterdir()):
                parser.error("目标目录已有内容，请使用新目录以保留已有资料")
            files = [
                (
                    f,
                    (clean(f.relative_to(source).parts[0], 48) or "核心文献")
                    if f.parent != source
                    else "核心文献",
                )
                for f in sorted(source.rglob("*"))
                if f.suffix.lower() == ".pdf" and f.is_file() and f.resolve() == f
            ]
            index = bib_ris.Index(source, opts.bib, (f for f, _ in files)) if files else None
            build(tmp, files, clean(opts.name, 32) or "我的研读工作台", not files, opts.preset, index)
        else:
            export(tmp)
        if out.exists():
            # Never merge private material, a working clone or a symlink into a release.
            for file in out.rglob("*"):
                if file.resolve() != file or not (tmp / file.relative_to(out)).exists():
                    parser.error("目标目录有额外文件，请导出到全新的空目录")
            if any(out.iterdir()) and not (out / "starter_pack/pack.json").is_file():
                parser.error("只允许刷新已生成的发行目录")
            shutil.copytree(tmp, out, dirs_exist_ok=True)
        else:
            server.pack_runtime.publish(tmp, out)
    print(f"{opts.action} OK · {out}")


if __name__ == "__main__":
    main()

"""Original teaching notes for the public starter pack. CC BY 4.0, Zhifreq contributors."""

import hashlib

import fitz

AUTHOR = "Zhifreq Contributors"
TERM_IDS = ["C01", "C02", "C03", "C05", "C11"]
STAMP = "2026-01-01T00:00:00Z"
EQUATION = r"\hat{x}_t=\frac{1}{K}\sum_{j=0}^{K-1}y_{t-j}"
NOTES = [
    (
        "mean",
        "A Quiet Window: Estimating a Constant Level",
        "窗口平均如何抑制独立噪声",
        "静态均值估计",
        "We estimate a constant baseband level in additive white Gaussian noise (AWGN). A causal moving average (MA) improves the output signal-to-noise ratio (SNR) without increasing the sampling rate.",
        "本文研究加性高斯白噪声（AWGN）下的恒定基带电平估计。因果移动平均（MA）无需提高采样率，就能改善输出信噪比（SNR）。",
        "Each ADC sample contains a fixed level and independent zero-mean noise of unit variance. A causal FIR filter averages the last K samples [1].",
        "模数转换器（ADC）的采样值由恒定电平与独立零均值噪声相加得到，噪声方差为 1。因果有限冲激响应（FIR）滤波器对最近 $K$ 个样本取平均 [1]。",
        "The estimate is unbiased. Independence removes all cross terms in the variance of the sum. Scaling the variance by the square of 1/K gives a mean squared error of 1/K.",
        "估计无偏。独立性令求和方差的交叉项为零。将方差除以 $K^2$ 后，均方误差为 $1/K$。",
        "Increasing the window from two to eight samples reduces the error by a factor of four. A shared offset would survive averaging.",
        "窗口从 2 个样本增至 8 个时，误差降至原来的四分之一。若所有读数含有相同偏置，平均无法消除该偏置。",
    ),
    (
        "drift",
        "The Price of Memory: Tracking a Linear Ramp",
        "窗口平均跟踪线性变化的代价",
        "线性漂移跟踪",
        "We track a baseband ramp in additive white Gaussian noise (AWGN). A longer moving average (MA) suppresses noise, but the output signal-to-noise ratio (SNR) alone misses the lag.",
        "本文跟踪加性高斯白噪声（AWGN）下的基带斜坡信号。延长移动平均（MA）窗口能抑制噪声，但仅凭输出信噪比（SNR）无法判断跟踪滞后。",
        "The level rises by 0.2 units per sample. Additive errors are independent with zero mean and unit variance. We reuse the causal averaging rule in [1].",
        "电平每个样本上升 0.2 个单位。加性误差独立、均值为零且方差为 1。沿用文献 [1] 中的因果平均方法。",
        "The mean sample age is (K-1)/2. The bias is therefore -0.1(K-1). Squaring the bias and adding 1/K gives the mean squared error.",
        "窗口内样本的平均年龄为 $(K-1)/2$，偏差为 $-0.1(K-1)$。偏差平方与方差 $1/K$ 之和给出均方误差。",
        "Among the tested integer windows, four samples minimize the error. Eight samples reduce noise variance further but more than double the squared bias.",
        "在所测整数窗口中，取 4 个样本时误差最小。取 8 个样本虽可进一步降低噪声方差，但偏差平方增至两倍以上。",
    ),
]


def note(root, num):
    ident, title, zh, short, abstract, summary, m, mzh, a, azh, r, rzh = NOTES[num]
    ref = (
        "Zhifreq Contributors, A Quiet Window: Estimating a Constant Level, Signal Processing Notes, 2026."
        if num
        else "Zhifreq Contributors, The Price of Memory: Tracking a Linear Ramp, Signal Processing Notes, 2026."
    )
    folder = root / "bilingual" / ident / "crops"
    folder.mkdir(parents=True)
    doc = fitz.open()
    doc.set_metadata(
        dict(title=title, author=AUTHOR, subject="CC BY 4.0 | original teaching note")
    )
    page = doc.new_page(width=612, height=792)
    ink, blue, teal = (0.09, 0.15, 0.24), (0.10, 0.27, 0.64), (0.02, 0.49, 0.42)

    def label(x, y, text, size=10, font="tiro", color=ink):
        page.insert_text((x, y), text, fontsize=size, fontname=font, color=color)

    def para(x, y, text):
        if (
            page.insert_textbox(
                (x, y, x + 249, y + 85),
                text,
                fontsize=10.8,
                fontname="tiro",
                align=3,
                lineheight=1.26,
                color=ink,
            )
            < 0
        ):
            raise ValueError("Text overflow")

    def line(x, y, u, v, color=ink, width=0.75):
        page.draw_line((x, y), (u, v), color=color, width=width)

    def cut(key, rect):
        page.get_pixmap(clip=fitz.Rect(rect), dpi=240).save(
            str(folder / (key + ".png"))
        )
        return f"/data/bilingual/{ident}/crops/{key}.png"

    label(
        47,
        42,
        "ZHIFREQ     /     IEEE-STYLE EE SIGNAL & MEASUREMENT NOTES                  OPEN SERIES      0"
        + str(num + 1),
        9,
        "hebo",
        blue,
    )
    line(47, 52, 565, 52)
    label(47, 89, title, 21, "tibo")
    label(47, 113, AUTHOR + "     /     2026     /     CC BY 4.0", 10, "helv", teal)
    label(47, 148, "Abstract", 12, "tibo")
    para(47, 159, abstract)
    label(47, 238, "Index Terms - Moving average, mean squared error (MSE).", 10, "tiit")
    label(47, 272, "I. Observation model", 13, "tibo")
    para(47, 284, m)
    label(79, 384, "x(t) = (1/K)", 15, "tiit")
    label(81, 375, "^", 10)
    # Typeset the summation sign as strokes to avoid dependence on symbol fonts.
    label(175, 384, "y(t - j)", 15, "tiit")
    page.draw_polyline(
        [(168, 370), (155, 370), (163, 378), (155, 386), (168, 386)],
        color=ink,
        width=1.1,
    )
    label(155, 367, "K-1", 7)
    label(155, 395, "j=0", 7)
    label(273, 384, "(1)")
    eq = cut("eq1", (53, 351, 296, 403))
    for j, word in enumerate(["Sample", "Store K", "Average"]):
        x = 51 + j * 87
        page.draw_rect((x, 460, x + 65, 504), color=blue, fill=(0.92, 0.96, 1))
        label(x + 10, 485, word, 10, "hebo", blue)
        if j < 2:
            line(x + 65, 482, x + 87, 482, teal, 1.6)
            line(x + 80, 478, x + 86, 482, teal, 1.6)
            line(x + 80, 486, x + 86, 482, teal, 1.6)
    fig1 = cut("fig1", (47, 445, 295, 517))
    label(47, 539, "Fig. 1. Causal averaging with a finite buffer.", 10, "tiit")
    label(47, 581, "II. Error analysis", 13, "tibo")
    para(47, 596, a)
    label(316, 148, "III. Numerical example", 13, "tibo")
    para(316, 160, r)
    values = [1 / k + num * 0.01 * (k - 1) ** 2 for k in range(1, 9)]
    label(399, 254, "TABLE I", 10, "tibo")
    label(342, 269, "Error at four representative window lengths", 10)
    for y in (279, 301, 385):
        line(319, y, 559, y, width=1 if y != 301 else 0.5)
    for i, (left, right) in enumerate(
        [("Samples", "Mean squared error")]
        + [(str(k), f"{values[k - 1]:.3f}") for k in (1, 2, 4, 8)]
    ):
        label(339, 294 + i * 21, left)
        label(431, 294 + i * 21, right)
    tab = cut("table1", (313, 244, 565, 392))
    label(335, 425, "Mean squared error", 9, "helv", blue)
    for j in range(6):
        y = 567 - 24 * j
        line(347, y, 551, y, (0.78, 0.83, 0.90))
        label(326, y + 3, f"{j * 0.2:.1f}", 8, "helv")
    line(347, 443, 347, 567)
    line(347, 567, 551, 567)
    pts = []
    for i, v in enumerate(values):
        x = 351 + 28 * i
        pts.append((x, 567 - 120 * v))
        label(x - 2, 580, str(i + 1), 8, "helv")
    page.draw_polyline(pts, color=teal, width=1.6)
    for pt in pts:
        page.draw_circle(pt, 2.6, color=blue, fill=(1, 1, 1), width=1.4)
    label(394, 597, "Window length K", 9, "helv")
    fig2 = cut("fig2", (315, 410, 565, 606))
    label(316, 626, "Fig. 2. Error versus window length.", 10, "tiit")
    label(316, 665, "References", 12, "tibo")
    para(316, 677, "[1] " + ref)
    line(47, 748, 565, 748)
    label(
        47,
        765,
        "Original teaching example     /     Analytical values, no measurement data",
        9,
        "helv",
    )
    label(553, 765, "1")
    doc.save(str(root / "papers" / (ident + ".pdf")), deflate=True, garbage=4)
    doc.close()

    def block(kind, **kw):
        return dict(kind=kind, page=1, **kw)

    def text(en, zh):
        return block("paragraph", en_md=en, zh_md=zh)

    def figure(i, url, en, cn):
        return block(
            "figure",
            img_url=url,
            label=f"Fig. {i}",
            fig_num=str(i),
            caption_en=en,
            caption_zh=cn,
        )

    rows = [[str(k), f"{values[k - 1]:.3f}"] for k in (1, 2, 4, 8)]
    blocks = [
        [
            text(m, mzh),
            block(
                "equation", latex=EQUATION, eq_num="1", crop_url=eq, render_mode="katex"
            ),
            figure(
                1,
                fig1,
                "Causal averaging with a finite buffer.",
                "有限缓存中的因果窗口平均。",
            ),
        ],
        [text(a, azh)],
        [
            text(r, rzh),
            block(
                "table",
                table_num="I",
                label="Table I",
                caption_en="Error at four representative window lengths",
                caption_zh="四种代表性窗口长度下的误差",
                headers_en=["Samples", "Mean squared error"],
                headers_zh=["样本数", "均方误差"],
                rows_en=rows,
                rows_zh=rows,
                crop_url=tab,
                render_mode="table",
            ),
            figure(
                2, fig2, "Error versus window length.", "均方误差随窗口长度的变化。"
            ),
        ],
    ]
    sections = []
    for i, (number, en, cn) in enumerate(
        [
            ("I", "Observation model", "观测模型"),
            ("II", "Error analysis", "误差分析"),
            ("III", "Numerical example", "数值示例"),
        ]
    ):
        for j, b in enumerate(blocks[i]):
            b["block_id"] = f"s{i + 1:02d}b{j + 1:02d}"
        sections.append(
            dict(
                id=f"s{i + 1:02d}",
                number=number,
                title_en=en,
                title_zh=cn,
                level=1,
                page_start=1,
                page_end=1,
                status="completed",
                blocks=blocks[i],
            )
        )
    symbols = [
        dict(symbol_latex=s, meaning_en=e, meaning_zh=c, domain=d)
        for s, e, c, d in [
            ("K", "Window length", "窗口长度", "正整数"),
            ("y_t", "Sample", "读数", "实数"),
            (r"\hat{x}_t", "Level estimate", "电平估计", "实数"),
        ]
    ]
    return dict(
        id=ident,
        catalog_id=ident,
        source_kind="catalog",
        viewer_pdf_url="/papers/" + ident + ".pdf",
        page_count=1,
        status="completed",
        progress=dict(
            total_sections=3,
            completed_sections=3,
            current_sections=[],
            updated_at=STAMP,
            error="",
        ),
        meta=dict(
            title_en=title,
            title_zh=zh,
            authors=[AUTHOR],
            venue="Signal Processing Notes",
            year=2026,
            doi_or_arxiv="",
            abstract_en=abstract,
            abstract_zh=summary,
            index_terms_en="Moving average, mean squared error (MSE).",
            index_terms_zh="移动平均、均方误差（MSE）。",
        ),
        terminology=dict(symbols=symbols, novel_terms=[], matched_term_ids=TERM_IDS),
        sections=sections,
        footnotes=[],
        references=[dict(num="1", ref_id="ref-1", text_en=ref)],
    )


def derivation():
    key = "mean:"
    symbols = [
        dict(symbol_latex=k, shape_latex=s, meaning_zh=m, domain_zh=d)
        for k, s, m, d in [
            (r"\mathbf y", r"K\times 1", "从当前向过去排列的读数", "实向量"),
            (r"\mathbf 1", r"K\times 1", "全一向量", "实向量"),
            ("K", "1", "样本个数", "正整数"),
            (r"\hat{x}_t", "1", "估计电平", "实标量"),
        ]
    ]
    return dict(
        formula_key=key + "bilingual:s01b02",
        source_kind="bilingual",
        doc_id="mean",
        target_label="式 (1)",
        target_latex=EQUATION,
        prior_equations=[],
        question="",
        preset=True,
        updated_at=STAMP,
        aliases=[
            key + "guide:0",
            key + "atlas:0",
            key + "edition:" + hashlib.sha256(EQUATION.encode()).hexdigest()[:16],
        ],
        dimensions=dict(
            symbols=symbols,
            chain_latex=r"\hat x_t=K^{-1}\underbrace{\mathbf 1^\top}_{1\times K}\underbrace{\mathbf y}_{K\times 1}",
            audit_zh="计数没有量纲，估计结果与读数具有相同单位。实数内积可用转置。",
        ),
        steps=[
            dict(step_no=i + 1, title_zh=t, tag=g, latex=tex, note_zh=n)
            for i, (t, g, tex, n) in enumerate(
                [
                    (
                        "固定估计对象",
                        "原文隐含前提",
                        r"\mathbf y=x\mathbf 1+\mathbf n",
                        "窗口内只估计一个电平。",
                    ),
                    (
                        "最小化残差平方和",
                        "恒等变换",
                        r"\frac{\partial}{\partial x}\|\mathbf y-x\mathbf 1\|^2=2Kx-2\mathbf 1^\top\mathbf y",
                        "二阶导数为正，驻点唯一。",
                    ),
                    (
                        "解出均值",
                        "恒等变换",
                        EQUATION,
                        "令一阶导数为零，内积即全部读数之和。",
                    ),
                ]
            )
        ],
        intuition_code=dict(
            intuition_zh="一个方向上的共同成分被保留，独立零均值噪声在平均中减弱。",
            boundary_zh="各次误差若同向相关，方差未必按 $1/K$ 缩小。信号漂移会让窗口平均落后于当前值。",
            code_py="estimate = y.mean(dim=-1)  # [B, K] -> [B]",
        ),
    )

"""Offline manuscript diagnostics. Spans are half-open Python string offsets."""

import re
from functools import lru_cache
from bilingual_qa import katex

AI = (
    (r"delv(?:e[sd]?|ing)", "examine"),
    (r"pivotal", "central"),
    (r"realms?", "setting"),
    (r"tapestr(?:y|ies)", "structure"),
    (r"testaments?", "evidence"),
    (r"underscor(?:e[sd]?|ing)", "show"),
    (r"intricate", "complex"),
    (r"harness(?:es|ed|ing)?", "use"),
    (r"game[- ]chang(?:er|ing)", "improved"),
    (r"shed(?:s|ding)?\s+light\s+on", "explain"),
    (r"paramount", "essential"),
)
REGISTER = (
    (r"(?:rate|SE|spectral[- ]efficiency)\s+scores?", "achievable spectral efficiency (SE)"),
    (
        r"deriv(?:e[sd]?|ing)\s+(?:(?:an?|the)\s+)?(?:[\w-]+\s+){0,5}(?:score|metric)s?",
        "derive a closed-form expression or a pilot-based estimator",
    ),
    (r"(?:state-of-the-art\s*\(SOTA\)\s+)?leaderboards?", "comparison with reference methods"),
    (
        r"(?:flips?\s+the\s+winner|beats?\s+(?:the\s+)?SOTA)",
        "outperforms the specified baseline under these conditions",
    ),
    (r"(?:unseen|sealed)\s+splits?", "held-out test channels"),
    (r"untouched\s+users", "held-out user channels"),
    (r"audit(?:s|ing|ed)?\s+frozen\s+checkpoints?", "evaluate the trained models without further adaptation"),
)
WORDS = re.compile(r"[A-Za-z0-9]+(?:[-’'][A-Za-z0-9]+)*")
PATTERNS = [
    (code, re.compile(r"\b(?:" + pat + r")\b", re.I), suggestion)
    for code, entries in (("ai_filler", AI), ("ml_register", REGISTER))
    for pat, suggestion in entries
]
DISPLAY = r"equation\*?|aligned|align\*?|gather\*?|multline\*?"
TOKENS = re.compile(r"\\\\|\\\$|\$\$?|\\[()\[\]]|\\(?:begin|end)\s*\{(?:" + DISPLAY + r")\}")
REF = re.compile(r"\\(label|eqref|ref|autoref)\s*\{[^{}]*\}")
CITE = re.compile(
    r"\\(?:cite(?:p|t|alp|author|year|online)?|nocite)\*?(?![A-Za-z])(?:\s*\[[^\]]*\]){0,2}\s*", re.I
)
IGNORE = re.compile(
    r"\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?\\end\{\1\}|\\verb\*?([^A-Za-z\s]).*?\2|\\[%\\]|%[^\n]*"
)
SEQUENCE = re.compile(
    r"\bFirst(?:ly)?,?\s+we\b.{0,800}?\bSecond(?:ly)?,?\s+we\b.{0,800}?\b(?:Third(?:ly)?|Then|Finally),?\s+we\b",
    re.I | re.S,
)


def _blank(match):
    return re.sub(r"[^\n]", " ", match.group())


def visible(text):
    return IGNORE.sub(lambda m: m.group() if m.group() in (r"\%", r"\\") else _blank(m), text)


def math_runs(text):
    """Yield (start, end, normalized LaTeX, display, delimiter_error), including malformed spans."""
    opened = None
    for token in TOKENS.finditer(text):
        value = "".join(token.group().split())
        if value in (r"\$", r"\\"):
            continue
        if opened:
            a, begin, left, close, display = opened
            if value != close:
                # Aligned inside equation or \[...\] belongs to the same math run.
                continue
            body = text[begin : token.start()]
            tex = REF.sub(lambda m: "" if m[1] == "label" else r"\text{1}", body).strip()
            if left.startswith(r"\begin") and ("align" in left or "gather" in left or "multline" in left):
                env = "aligned" if "align" in left else "gathered"
                tex = "\\begin{" + env + "}" + tex + "\\end{" + env + "}"
            yield a, token.end(), tex, display, "" if body.strip() and tex else "空公式"
            opened = None
            continue
        close = {"$": "$", "$$": "$$", r"\(": r"\)", r"\[": r"\]"}.get(value)
        if value.startswith(r"\begin"):
            close = value.replace("begin", "end")
        if not close:
            yield token.start(), token.end(), "", True, "公式结束符缺少起始符"
        else:
            opened = (token.start(), token.end(), value, close, value not in ("$", r"\("))
    if opened:
        yield opened[0], len(text), "", opened[4], "公式未闭合，应以 " + opened[3] + " 结束"


@lru_cache(maxsize=48)
def _compile(runs):
    return katex(runs)


def check_math(pairs):
    if len(pairs) > 2000 or any(len(expr) > 24000 for expr, _ in pairs):
        raise ValueError("公式过多或过长，请分节检查。")
    return _compile(tuple(pairs)) if pairs else []


def _citations(text):
    for match in CITE.finditer(text):
        arg = re.compile(r"\{([^{}]*)\}").match(text, match.end())
        if arg:
            for part in re.finditer(r"(?:^|,)([^,]*)", arg[1]):
                key = part[1].strip()
                offset = arg.start(1) + part.start(1) + len(part[1]) - len(part[1].lstrip())
                yield key, offset, offset + len(key), match.start(), arg.end()
        else:
            yield "", match.start(), match.end(), match.start(), match.end()


def term_present(text, term):
    names = [term.get(k) for k in ("en", "abbr")] if isinstance(term, dict) else [term]
    for name in names:
        if not name or name in ("—", "-"):
            continue
        # "to" in ordinary prose cannot satisfy a lock on timing offset (TO).
        flags = 0 if len(name) <= 3 and name.isupper() else re.I
        if re.search(r"(?<![A-Za-z0-9])" + re.escape(name) + r"(?![A-Za-z0-9])", text, flags):
            return True
    return False


def lint(text, genre="", allowed_cite_keys=None, locked_terms=(), pinned_terms=None):
    if not isinstance(text, str) or len(text) > 120000:
        raise ValueError("稿件须为不超过 120000 字符的文本。")
    clean = visible(text)
    issues, keys = [], []

    def flag(code, a, b, msg, suggestion, severity="hard"):
        issues.append(
            dict(code=code, severity=severity, span=[a, b], message_zh=msg, suggestion_en=suggestion)
        )

    allowed = None if allowed_cite_keys is None else set(allowed_cite_keys)
    chars = list(clean)
    for key, a, b, ca, cb in _citations(clean):
        if not key or not re.fullmatch(r"[\w./:+-]+", key) or (allowed is not None and key not in allowed):
            flag(
                "invalid_citation",
                a if key else ca,
                b if key else cb,
                "引用键为空、格式有误或超出允许的文献集合。",
                "Use a verified citation key from the selected references.",
            )
        if key:
            keys.append(key)
        chars[ca:cb] = " " * (cb - ca)
    keys = list(dict.fromkeys(keys))
    runs = list(math_runs(clean))
    results = iter(check_math([(tex, d) for _, _, tex, d, err in runs if not err]))
    for a, b, tex, display, err in runs:
        if not err:
            err = next(results).get("error", "")
        if err:
            flag(
                "math_syntax",
                a,
                b,
                "数学公式无法编译。" + err,
                "Check delimiters, commands, and balanced braces.",
            )
        elif display:
            tail = re.compile(r"\s*(?:\\(?:noindent|par)\s*)?([Ww]here)\b").match(clean, b)
            if tail:
                if tail[1] == "Where" or re.search(r"\n\s*\n|\\par\b", tail.group()):
                    flag(
                        "display_where",
                        *tail.span(1),
                        "接续变量说明用小写 where，公式后不要另起缩进段。",
                        "Continue with lowercase where on the next line.",
                    )
                if not re.search(r",\s*(?:\\end\{(?:aligned|gathered)\}\s*)?$", tex):
                    flag(
                        "display_comma",
                        a,
                        b,
                        "后接 where 的公式末尾须有逗号。",
                        "End the displayed expression with a comma.",
                    )
        else:
            before = clean[:a].rstrip(" \t\r")
            if (
                not before.strip() or re.search(r"(?:[.?!]\s*|\n\s*\n\s*|\\item\s*|\\par\s*)$", before)
            ) and not re.search(r"\b(?:Fig|Figs|Eq|Eqs|Sec|Dr|Mr|Prof|i\.e|e\.g|et al)\.$", before, re.I):
                flag(
                    "math_lead",
                    a,
                    b,
                    "句首先给出物理对象，再引出符号。",
                    r"Introduce a noun, e.g., The channel matrix $\mathbf{H}$ ...",
                )
        chars[a:b] = " " * (b - a)
    prose = "".join(chars)
    prose = re.sub(r"\\[a-zA-Z]+\*?", _blank, prose)
    for code, pattern, suggestion in PATTERNS:
        for m in pattern.finditer(prose):
            flag(
                code,
                *m.span(),
                "用具体的通信动作或物理量替代空泛修饰。"
                if code == "ai_filler"
                else "明确比较对象、指标和测试条件，避免刷榜语气。",
                suggestion,
            )
    for para in re.finditer(r"\S[\s\S]*?(?=\n[ \t]*\n|\Z)", prose):
        p = para.group()
        if re.search(r"\bpredict(?:s|ed|ing|ion|or|ive|ors|ions)?\b", p, re.I) and not re.search(
            r"\b(?:feedback|compression|auto[- ]?encoders?)\b", p, re.I
        ):
            for m in re.finditer(r"\breconstruction\s+(?:error[s]?|fidelity)\b", p, re.I):
                flag(
                    "prediction_metric",
                    para.start() + m.start(),
                    para.start() + m.end(),
                    "预测未来信道时应使用预测误差，重构用于压缩反馈等任务。",
                    "CSI prediction error or normalized mean squared error (NMSE)",
                )
        for m in SEQUENCE.finditer(p):
            flag(
                "chronology",
                para.start() + m.start(),
                para.start() + m.end(),
                "用上一模块的输出说明下一模块的输入。",
                "Using the estimate as input, we ...",
                "soft",
            )
    sentences = list(re.finditer(r"\S[\s\S]*?(?:[.!?](?=\s|\Z)|\n[ \t]*\n|\Z)", prose))
    for m in sentences:
        if len(WORDS.findall(m.group())) > 45:
            flag(
                "long_sentence",
                *m.span(),
                "该句超过 45 词，建议拆开条件、动作与结果。",
                "State the assumption first. Explain the consequence separately.",
                "soft",
            )
    count = len(WORDS.findall(prose))
    if genre == "abstract":
        if count > 240:
            flag(
                "abstract_length",
                0,
                len(text),
                "摘要已超过 240 词，请核对投稿系统的 250 词限制。",
                "Retain the mechanism and the most informative comparison.",
                "soft",
            )
        decimals = list(re.finditer(r"(?<!\w)\d*\.\d{4,}\b", clean))
        if len(decimals) >= 3:
            flag(
                "precision_clutter",
                decimals[0].start(),
                decimals[-1].end(),
                "摘要中四位及以上小数过多，移至实验表。",
                "Report one representative trend.",
                "soft",
            )
    for term in (pinned_terms if pinned_terms is not None else locked_terms) or []:
        if not term_present(prose, term):
            name = term["en"] if isinstance(term, dict) else term
            flag(
                "missing_term",
                0,
                0,
                "未见锁定术语 " + name + " 或其缩写。",
                "Check the intended use of " + name + ".",
                "soft",
            )
    issues.sort(key=lambda i: i["span"][0])
    hard = sum(i["severity"] == "hard" for i in issues)
    return dict(
        issues=issues,
        hard_count=hard,
        soft_count=len(issues) - hard,
        word_count=count,
        sentence_count=len(sentences),
        math_count=len(runs),
        cite_keys=keys,
        passed=hard == 0,
    )

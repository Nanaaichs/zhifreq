"""Public metadata lookup and an offline directory of EE research resources."""
import html
import json
import re
from http.client import HTTPException
from time import monotonic
from urllib.parse import quote, unquote
from urllib.request import Request, build_opener

from arxiv_ingest import parse_arxiv_id
import bib_ris
from ee_presets import PRESETS
from radar_fetch import ENDPOINTS, _NoRedirect, _abstract

TIMEOUT = 6
MAX_BYTES = 2 * 1024 * 1024
IEEE = "https://ieeexplore.ieee.org/document/"


def _fetch(url):
    if not any(url.startswith(ENDPOINTS[k] + "/") for k in ("crossref", "openalex")):
        raise ValueError("题录服务不在允许范围内")
    req = Request(url, headers={"Accept": "application/json", "User-Agent": "Zhifreq/1.0 (interactive DOI lookup)"})
    deadline = monotonic() + TIMEOUT
    with build_opener(_NoRedirect).open(req, timeout=TIMEOUT) as response:
        if response.status != 200 or int(response.headers.get("Content-Length") or 0) > MAX_BYTES:
            raise ValueError("题录响应异常")
        raw = bytearray()
        while monotonic() < deadline:
            chunk = response.read1(65536)
            if not chunk:
                return json.loads(raw)
            raw.extend(chunk)
            if len(raw) > MAX_BYTES:
                raise ValueError("题录响应过大")
        raise TimeoutError


def _text(value):
    if isinstance(value, list):
        value = next(iter(value), "")
    if not isinstance(value, str):
        return ""
    return bib_ris.clean(html.unescape(re.sub(r"<[^<>]{1,512}>", " ", value)))[:24000]


def _preprint(work):
    candidates = [(work.get("ids") or {}).get("arxiv")]
    for loc in work.get("locations") or []:
        if isinstance(loc, dict):
            candidates.extend([loc.get("landing_page_url"), loc.get("pdf_url")])
    for value in candidates:
        if not isinstance(value, str):
            continue
        try:
            return parse_arxiv_id(re.sub(r"^http://arxiv\.org/", "https://arxiv.org/", value.split("?")[0]))
        except ValueError:
            continue
    return ""


def _crossref(row):
    year = None
    for key in ("published", "published-print", "published-online", "issued"):
        parts = (row.get(key) or {}).get("date-parts")
        if parts and parts[0]:
            year = parts[0][0]
            break
    names = [a.get("name") or " ".join(filter(None, (a.get("given"), a.get("family"))))
             for a in row.get("author") or []]
    return dict(title=_text(row.get("title")), authors=[_text(n) for n in names if n],
                venue=_text(row.get("container-title")), year=year, abstract=_text(row.get("abstract")),
                kind={"proceedings-article": "inproceedings", "book": "book", "report": "techreport",
                      "posted-content": "misc"}.get(row.get("type"), "article"),
                volume=_text(row.get("volume")), number=_text(row.get("issue")), pages=_text(row.get("page")))


def _openalex(row):
    names = [(a.get("author") or {}).get("display_name") for a in row.get("authorships") or []]
    return dict(title=_text(row.get("title") or row.get("display_name")),
                authors=[_text(n) for n in names if n],
                venue=_text(((row.get("primary_location") or {}).get("source") or {}).get("display_name")),
                year=row.get("publication_year"), abstract=_text(_abstract(row.get("abstract_inverted_index"))),
                arxiv_id=_preprint(row))


def resolve(payload, fetcher=None):
    query = payload.get("query") if isinstance(payload, dict) else None
    if not isinstance(query, str) or not 1 <= len(query) <= 512 or re.search(r"[\x00-\x1f\\]", query):
        raise ValueError("请输入 DOI、arXiv 编号或官方链接")
    q = query.strip()
    try:
        return dict(kind="arxiv", arxiv_id=parse_arxiv_id(q))
    except ValueError:
        pass
    match = re.fullmatch(re.escape(IEEE) + r"([0-9]{1,16})/?(?:[?#][^\s]*)?", q)
    if match:
        # Xplore document numbers are not DOIs. Do not guess or follow a publisher redirect.
        return dict(kind="ieee", arnumber=match[1], official_url=IEEE + match[1],
                    notice="已识别 IEEE 文献号。可经学校图书馆访问，粘贴 DOI 可进一步查询题录与预印本。")
    doi = bib_ris.normalize_doi(unquote(q)) if not q.lower().startswith("http:") else ""
    if not doi:
        raise ValueError("仅支持 DOI、doi.org、arXiv 和 IEEE Xplore 官方文献链接")
    suffix = quote(doi, safe="")
    result = dict(doi=doi, official_url="https://doi.org/" + doi, arxiv_id="", title="", venue="",
                  authors=[], year=None, abstract="", sources=[])
    for provider, path, parse in (("crossref", "/", _crossref), ("openalex", "/https://doi.org/", _openalex)):
        try:
            row = (fetcher or _fetch)(ENDPOINTS[provider] + path + suffix)
            if provider == "crossref":
                row = row["message"]
            returned = row.get("DOI") or row.get("doi")
            if returned and bib_ris.normalize_doi(returned) != doi:
                continue
            fields = parse(row)
            for k, value in fields.items():
                if value and not result.get(k):
                    result[k] = value
            result["sources"].append(provider)
        except (OSError, HTTPException, KeyError, IndexError, TypeError, ValueError, AttributeError, RecursionError):
            continue
    if result["title"]:
        result.update(bib_ris.citation(result, "doi" + re.sub(r"\W", "", doi)))
    else:
        result["notice"] = "公开接口暂未返回题录。仍可打开 DOI 原页，或粘贴导出的题录。"
    result["kind"] = "doi"
    return result


def binding(payload):
    """Only bibliographic fields may enter the user's writable copy."""
    raw = payload.get("citation_text", payload.get("text"))
    if raw is not None:
        if not isinstance(raw, str) or len(raw) > 262144:
            raise ValueError("请粘贴一条题录")
        records = bib_ris.parse(raw)
        if len(records) != 1:
            raise ValueError("请仅粘贴一条含标题的 BibTeX、RIS 或 RefWorks 题录")
        record = records[0]
    else:
        record = payload.get("citation")
    if not isinstance(record, dict):
        raise ValueError("请先查询或粘贴题录")

    def checked(s, size):
        if not isinstance(s, str) or len(s) > size or re.search(r"[\x00-\x1f<>]", s):
            raise ValueError("题录字段类型、长度或字符无效")
        return s.strip()

    title = checked(record.get("title"), 1024)
    authors = record.get("authors", [])
    if not title or not isinstance(authors, list) or len(authors) > 512:
        raise ValueError("题名或作者列表无效")
    fields = dict(title_en=title, title_zh=checked(record.get("title_zh", ""), 1024),
                  authors=[checked(a, 256) for a in authors], venue=checked(record.get("venue", ""), 512))
    if record.get("year"):
        if not re.fullmatch(r"[12]\d{3}", str(record["year"])):
            raise ValueError("年份无效")
        fields["year"] = int(record["year"])
    if record.get("doi"):
        fields["doi_or_arxiv"] = bib_ris.normalize_doi(record["doi"])
        if not fields["doi_or_arxiv"]:
            raise ValueError("DOI 无效")
    elif record.get("arxiv_id"):
        fields["doi_or_arxiv"] = "arXiv:" + parse_arxiv_id(record["arxiv_id"])
    return {k: v for k, v in fields.items() if v}


# Resource citations identify the actual catalogue or tool. A grouped card can
# contain several independent sources with distinct access and citation terms.
def _resource(key, direction, name, data_type, metrics, usage, access, *sources):
    links, bib, refs = [], [], []
    for i, (label, owner, url) in enumerate(sources, 1):
        links.append(dict(label=label, url=url))
        refs.append(f"{owner}, “{label},” [Online]. Available: {url}")
        bib.append("@misc{ee_" + key + str(i) + ",\n  author = {{" + owner + "}},\n  title = {{"
                   + label + "}},\n  howpublished = {\\url{" + url + "}}\n}")
    return dict(id=key, direction="ee_" + direction, name=name, data_type=data_type, metrics=metrics,
                usage=usage, access=access, links=links, url=links[0]["url"],
                bibtex="\n\n".join(bib), ieee_text="\n".join(refs))


def directory():
    return {"presets": PRESETS, "benchmarks": [
        _resource("deepmimo", "comms", "DeepMIMO", "射线追踪信道", "多径时延、到达角与 MIMO 信道矩阵",
                  "固定场景、阵列和用户划分，比较波束选择与信道估计。", "按场景核对下载与引用要求。",
                  ("DeepMIMO", "DeepMIMO Project", "https://deepmimo.net/")),
        _resource("sionna", "comms", "Sionna RT", "可微射线追踪", "路径增益、时延、覆盖图及参数梯度",
                  "固定材质与反射阶数，比较路径损耗和覆盖误差。", "开源工具，场景素材可能另有许可。",
                  ("Sionna RT", "NVIDIA", "https://github.com/NVlabs/sionna-rt")),
        _resource("radioml", "comms", "RadioML", "合成基带 IQ", "2016.10A 含 11 类调制信号",
                  "按信噪比分层报告识别率与混淆矩阵，注明版本。", "按 DeepSig 各版本的非商业许可使用。",
                  ("RadioML Datasets", "DeepSig", "https://www.deepsig.ai/datasets/")),
        _resource("iq", "comms", "IQEngine / SatNOGS", "频谱与卫星观测", "SigMF 元数据、瀑布图与观测时标",
                  "核对采样率与中心频率，比较频偏跟踪。仅在有原始 IQ 时评估解调。", "浏览工具与观测档案分开授权，部分观测仅含图或音频。",
                  ("IQEngine", "IQEngine Project", "https://iqengine.org/"),
                  ("SatNOGS Network", "Libre Space Foundation", "https://network.satnogs.org/")),
        _resource("channel", "comms", "3GPP TR 38.901 / TR 38.811", "标准统计信道", "地面与非地面传播、时延扩展和多普勒",
                  "记录规范版本、场景与仰角，控制传播条件比较接收机。", "可查阅技术报告，转载须遵守 3GPP 条款。",
                  ("TR 38.901", "3GPP", "https://www.3gpp.org/dynareport/38901.htm"),
                  ("TR 38.811", "3GPP", "https://www.3gpp.org/dynareport/38811.htm")),
        _resource("adc", "ic_rf", "Murmann ADC Performance Survey", "论文实测指标汇编", "ISSCC / VLSI · Walden 与 Schreier FoM",
                  "按采样率与有效位数筛选对标 ADC，统一功耗口径。", "公开表格，引用所用版本与原芯片论文。",
                  ("ADC Performance Survey", "Boris Murmann", "https://github.com/bmurmann/ADC-survey")),
        _resource("sky", "ic_rf", "SkyWater SKY130 Open PDK", "工艺模型", "130 nm · 器件模型与版图规则",
                  "记录器件尺寸与 PVT 工艺角，比较增益和噪声。", "开放 PDK，按版本和单元库核对许可。",
                  ("SKY130 Open PDK", "SkyWater", "https://skywater-pdk.readthedocs.io/")),
        _resource("gf", "ic_rf", "GF180MCU Open PDK", "混合信号工艺", "180 nm · 多电压器件与工艺角",
                  "记录模型版本与温度范围，对比驱动能力和静态功耗。", "公开文档与器件库按各自许可使用。",
                  ("GF180MCU PDK", "GlobalFoundries", "https://gf180mcu-pdk.readthedocs.io/")),
        _resource("rtl", "ic_rf", "OpenROAD-flow-scripts Benchmarks", "数字设计流程", "RTL 至 GDSII · 时序、功耗、面积",
                  "固定工艺库和时钟约束，对比布局布线前后 PPA。", "公开脚本，第三方 RTL 与平台另查授权。",
                  ("OpenROAD-flow-scripts", "OpenROAD Project", "https://github.com/The-OpenROAD-Project/OpenROAD-flow-scripts")),
        _resource("vna", "ic_rf", "scikit-rf / NIST Touchstone (.s2p)", "微波网络与校准工具", "双端口 S 参数、参考阻抗和校准残差",
                  "导入 VNA 的 .s2p 测量文件，在相同参考面核对回波与插入损耗。", "工具和示例公开，实际校准件数据需自行取得。",
                  ("scikit-rf Calibration", "scikit-rf Project", "https://scikit-rf.readthedocs.io/en/latest/tutorials/Calibration.html"),
                  ("On-Wafer Calibration Software", "NIST", "https://www.nist.gov/services-resources/software/wafer-calibration-software")),
        _resource("magnet", "power_ctrl", "MagNet", "磁芯实测波形", "高频 B–H 环、温度与单位体积损耗",
                  "按磁性材料和激励波形留出测试集，报告损耗预测误差。", "按 Princeton 数据门户下载与引用说明使用。",
                  ("MagNet", "Princeton University", "https://mag-net.princeton.edu/")),
        _resource("matpower", "power_ctrl", "MATPOWER / IEEE PES Transmission Test Cases", "输电网稳态算例", "14 / 30 / 39 / 118 / 300 节点",
                  "比较潮流与最优潮流收敛性。暂态研究需另配动态模型。", "公开算例，核实各网络数据来源及使用条件。",
                  ("MATPOWER", "MATPOWER Project", "https://github.com/MATPOWER/matpower")),
        _resource("feeders", "power_ctrl", "IEEE PES Distribution Test Feeders", "不平衡配电网算例", "13 / 34 / 37 / 123 节点",
                  "保留各相负荷与调压器设定，比较电压偏差和网损。", "按 IEEE PES 工作组发布条件使用。",
                  ("Distribution Test Feeders", "IEEE PES", "https://cmte.ieee.org/pes-testfeeders/resources/")),
        _resource("battery", "power_ctrl", "NASA / CALCE Lithium-Ion Battery Aging", "电池老化实测", "充放电循环、容量及部分电芯的 EIS 阻抗谱",
                  "按电芯隔离训练和测试，报告 SOH 估计误差及温度。", "两个来源独立发布，按各自条款下载。",
                  ("Li-ion Battery Aging Datasets", "NASA", "https://data.nasa.gov/dataset/li-ion-battery-aging-datasets"),
                  ("Battery Data", "University of Maryland CALCE", "https://calce.umd.edu/battery-data")),
        _resource("motor", "power_ctrl", "Paderborn / CWRU Motor Bearing & Drive", "轴承故障实测", "电机电流与振动，CWRU 以振动为主",
                  "按轴承编号与工况分组，避免相邻滑窗跨集合泄漏。", "按各校数据使用协议和引用要求下载。",
                  ("Bearing Data Center", "Paderborn University", "https://mb.uni-paderborn.de/kat/forschung/bearing-datacenter"),
                  ("Bearing Data Center", "Case Western Reserve University", "https://engineering.case.edu/bearingdatacenter")),
        _resource("mstar", "radar_sensing", "MSTAR", "实测 SAR 目标切片", "目标类别、方位角与俯角",
                  "按俯角和目标序列号划分，检验跨视角识别能力。", "部分数据有申请或访问限制，以 SDMS 放行范围为准。",
                  ("MSTAR", "AFRL SDMS", "https://www.sdms.afrl.af.mil/index.php?collection=mstar")),
        _resource("ships", "radar_sensing", "OpenSARShip / SSDD", "星载 SAR 舰船影像", "船舶切片、类别或目标框标注",
                  "区分船型识别和目标检测，分别报告分类准确率与 AP。", "依项目注册要求及 SSDD 发布说明取得数据。",
                  ("OpenSARShip", "Shanghai Jiao Tong University", "https://opensar.sjtu.edu.cn/"),
                  ("SSDD Official Release", "Remote Sensing", "https://www.mdpi.com/2072-4292/13/18/3690")),
        _resource("radar", "radar_sensing", "RadarScenes / ColoRadar", "毫米波雷达实测", "汽车雷达点云、级联雷达 ADC 数据与位姿",
                  "分别测试交通目标分割与室内里程计，注明坐标系和标定。", "Zenodo 数据与 ColoRadar 工具分开授权。",
                  ("RadarScenes", "RadarScenes", "https://zenodo.org/records/4559821"),
                  ("ColoRadar Library", "University of Colorado Boulder", "https://github.com/arpg/coloradar-library")),
        _resource("odom", "radar_sensing", "KITTI / EuRoC MAV", "多传感器惯导", "相机、惯性测量与参考轨迹",
                  "按序列评测里程计，注明时钟对齐、尺度和轨迹误差。", "核实各自研究使用限制及榜单规则。",
                  ("KITTI", "Karlsruhe Institute of Technology", "https://www.cvlibs.net/datasets/kitti/"),
                  ("EuRoC MAV", "ETH Zurich", "https://projects.asl.ethz.ch/datasets/euroc-mav/")),
        _resource("ecg", "radar_sensing", "PhysioNet MIT-BIH", "双通道心电实测", "48 段约半小时记录 · 360 Hz",
                  "按受试者划分，验证微弱信号去噪与 R 峰检测。", "开放访问，遵循 PhysioNet 所列许可并引用原库。",
                  ("MIT-BIH Arrhythmia Database", "PhysioNet", "https://physionet.org/content/mitdb/1.0.0/")),
    ]}

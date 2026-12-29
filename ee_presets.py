"""Shared catalog of EE presets for the command line and local setup wizard."""
from urllib.parse import urlencode, quote

# IEEE publication title, print ISSN, electronic ISSN. Keep leading zeroes.
JOURNALS = {
    "TSP": ("Transactions on Signal Processing", "1053-587X", "1941-0476"),
    "TWC": ("Transactions on Wireless Communications", "1536-1276", "1558-2248"),
    "JSSC": ("Journal of Solid-State Circuits", "0018-9200", "1558-173X"),
    "TPEL": ("Transactions on Power Electronics", "0885-8993", "1941-0107"),
    "TAC": ("Transactions on Automatic Control", "0018-9286", "1558-2523"),
    "TAES": ("Transactions on Aerospace and Electronic Systems", "0018-9251", "1557-9603"),
    "JSAC": ("Journal on Selected Areas in Communications", "0733-8716", "1558-0008"),
    "TCOM": ("Transactions on Communications", "0090-6778", "1558-0857"),
    "TVT": ("Transactions on Vehicular Technology", "0018-9545", "1939-9359"),
    "WCL": ("Wireless Communications Letters", "2162-2337", "2162-2345"),
    "TCAS-I": ("Transactions on Circuits and Systems I: Regular Papers", "1549-8328", "1558-0806"),
    "TMTT": ("Transactions on Microwave Theory and Techniques", "0018-9480", "1557-9670"),
    "TAP": ("Transactions on Antennas and Propagation", "0018-926X", "1558-2221"),
    "MWTL": ("Microwave and Wireless Technology Letters", "2771-957X", "2771-9588"),
    "TED": ("Transactions on Electron Devices", "0018-9383", "1557-9646"),
    "TIE": ("Transactions on Industrial Electronics", "0278-0046", "1557-9948"),
    "TPWRS": ("Transactions on Power Systems", "0885-8950", "1558-0679"),
    "TCST": ("Transactions on Control Systems Technology", "1063-6536", "1558-0865"),
    "JESTPE": ("Journal of Emerging and Selected Topics in Power Electronics", "2168-6777", "2168-6785"),
    "TGRS": ("Transactions on Geoscience and Remote Sensing", "0196-2892", "1558-0644"),
    "TIM": ("Transactions on Instrumentation and Measurement", "0018-9456", "1557-9662"),
    "SPL": ("Signal Processing Letters", "1070-9908", "1558-2361"),
}

PRESETS = {
    "ee_general": dict(
        label="通用电子电气 EE", folders=["信号估计与测量", "电路与控制"],
        categories=["eess.SP", "eess.SY", "eess.IV", "cs.IT"],
        journals="TSP TWC JSSC TPEL TAC TAES".split(),
        keywords=["signal estimation", "integrated circuit", "power converter", "state estimation", "channel estimation", "radar tracking"],
        groups=["sps", "ieee802"], tools=["scipy", "ngspice", "control"],
    ),
    "ee_comms": dict(
        label="通信与信号处理", folders=["信道估计与检测", "阵列与信号处理"],
        categories=["eess.SP", "cs.IT", "eess.AS"],
        journals="TWC JSAC TSP TCOM TVT WCL".split(),
        keywords=["channel estimation", "signal detection", "wireless communications", "array processing", "OFDM", "speech enhancement"],
        groups=["3gpp", "ieee802"], tools=["sionna", "gnuradio"],
    ),
    "ee_ic_rf": dict(
        label="射频·模拟与 IC", folders=["模拟与混合信号", "射频前端与天线"],
        categories=["eess.SP", "eess.SY"],
        journals="JSSC TCAS-I TMTT TAP MWTL TED".split(),
        keywords=["integrated circuit", "RF front end", "analog circuits", "power amplifier", "phase noise", "antenna array"],
        groups=["isscc", "ims"], tools=["openroad", "ngspice", "skywater"],
    ),
    "ee_power_ctrl": dict(
        label="电力电子与控制", folders=["功率变换与宽禁带", "并网与状态控制"],
        categories=["eess.SY"],
        journals="TPEL TIE TPWRS TAC TCST JESTPE".split(),
        keywords=["power converter", "state estimation", "model predictive control", "motor drive", "grid forming", "power systems"],
        groups=["pels", "css"], tools=["matpower", "opendss", "control"],
    ),
    "ee_radar_sensing": dict(
        label="雷达·感知与测控", folders=["雷达跟踪与导航", "遥感成像与测量"],
        categories=["eess.SP", "eess.IV", "eess.SY"],
        journals="TAES TGRS TSP TIM SPL".split(),
        keywords=["radar tracking", "remote sensing", "inertial navigation", "precision measurement", "synthetic aperture radar", "sensor fusion"],
        groups=["aess", "grss"], tools=["radar", "stonesoup", "scikitrf"],
    ),
}

RESOURCES = {
    "sps": ("IEEE SPS", "信号处理学会", "https://signalprocessingsociety.org/"),
    "ieee802": ("IEEE 802", "局域网与城域网标准委员会", "https://www.ieee802.org/"),
    "3gpp": ("3GPP", "移动通信标准与会议资料", "https://www.3gpp.org/"),
    "isscc": ("ISSCC", "国际固态电路会议", "https://www.isscc.org/"),
    "ims": ("IMS", "国际微波研讨会", "https://ims-ieee.org/"),
    "pels": ("IEEE PELS", "电力电子学会", "https://www.ieee-pels.org/"),
    "css": ("IEEE CSS", "控制系统学会", "https://ieeecss.org/"),
    "aess": ("IEEE AESS", "航空航天与电子系统学会", "https://ieee-aess.org/"),
    "grss": ("IEEE GRSS", "地球科学与遥感学会", "https://www.grss-ieee.org/"),
    "scipy": ("SciPy", "信号处理与数值计算", "https://scipy.org/"),
    "control": ("Python Control", "反馈系统分析与设计", "https://python-control.readthedocs.io/"),
    "sionna": ("Sionna", "通信链路仿真", "https://github.com/NVlabs/sionna"),
    "gnuradio": ("GNU Radio", "软件无线电开发工具", "https://www.gnuradio.org/"),
    "openroad": ("OpenROAD", "数字芯片物理设计", "https://theopenroadproject.org/"),
    "ngspice": ("Ngspice", "混合信号电路仿真", "https://ngspice.sourceforge.io/"),
    "skywater": ("SkyWater PDK", "开放工艺设计套件", "https://github.com/google/skywater-pdk"),
    "matpower": ("MATPOWER", "潮流与最优潮流计算", "https://matpower.org/"),
    "opendss": ("OpenDSS", "配电系统仿真", "https://opendss.epri.com/"),
    "radar": ("RadarSimPy", "雷达收发与场景仿真", "https://github.com/radarsimx/radarsimpy"),
    "stonesoup": ("Stone Soup", "目标跟踪与多传感器融合", "https://stonesoup.readthedocs.io/"),
    "scikitrf": ("scikit-rf", "矢量网络分析仪校准与 S 参数处理", "https://scikit-rf.org/"),
}


def journal(key):
    publication, *issns = JOURNALS[key]
    title = "IEEE " + publication
    params = dict(action="search", matchBoolean="true",
                  queryText=f'("Publication Title":"{title}")',
                  returnType="SEARCH", sortType="newest", returnFacets="ALL")
    url = "https://ieeexplore.ieee.org/search/searchresult.jsp?" + urlencode(params, quote_via=quote)
    return dict(id="ieee_" + key.lower().replace("-", "_"), name="IEEE " + key,
                title=title, issns=issns, links=[
                    dict(label="最新收录", url=url),
                    dict(label="Early Access", url=url + "&refinements=ContentType%3AEarly%20Access%20Articles"),
                ])


def resource(key, kind):
    name, description, url = RESOURCES[key]
    return dict(id="ee_" + key, name=name, description=description, kind=kind,
                links=[dict(label="访问项目" if kind == "repo" else "访问官网", url=url)])


def radar_config(preset, domains, starter):
    p = PRESETS[preset]
    weights = {word: 12 - i for i, word in enumerate(p["keywords"])}
    if starter:
        weights.update({"moving average": 14, "signal measurement": 13})
    return dict(
        ieee_journals=[journal(k) for k in p["journals"]],
        industry_and_3gpp=[resource(k, "organization") for k in p["groups"]],
        teams_and_repos=[resource(k, "repo") for k in p["tools"]],
        query_profiles={k: dict(label=label, keywords={**weights, label: 10}, local_keywords=[label],
                                authors=[], categories=p["categories"])
                        for k, label in domains.items()},
    )

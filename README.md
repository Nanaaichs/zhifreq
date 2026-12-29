# 知频研读 · Zhifreq — 面向电子电气（EE）专业研究生的本地 IEEE 论文伴读与写作工作台

读一篇双栏论文时，怎样核对公式里少写的一步、量出曲线上的差距，再把结论带到组会？知频研读把 PDF、译文、推导、取点记录和写作证据放在同一个本地工作台。仓库自带两篇原创双栏算例，无需登录或模型密钥。

## 为什么专为 EE 研究生设计

| 研究中常遇到的问题 | 在工作台里的做法 |
| --- | --- |
| PDF 复制后上下标、矩阵共轭转置或电路符号错位 | 分屏对读 PDF 与逐段双语全文。对 arXiv eess.* 论文优先读取 LaTeX 源码，保留 $H(s)$ 等数学表达，并用原版切片复核。缺少源码时回退到 PDF 版面解析。 |
| 看得懂最终公式，却找不到中间假设 | 展开四维推导，核对变量形状与量纲、逐步变换与近似条件、物理边界和张量实现。公式可渲染不代表推导已被证明。 |
| 实验图缺少原始数据 | 在画廊按四个刻度标定两轴，手动取点，导出 CSV、NumPy 或 MATLAB 数组。**等距 dB 刻度选线性轴**，BER 等跨数量级的原始比值选 Log10。取点结果是读图估计值。 |
| 论文中的基线和实验条件难以横比 | 在仿真与公式图鉴生成 IEEEtran Table I，导出 `booktabs`、`threeparttable`、`array` 表格代码和配套 `.bib`。把图、公式、摘录钉入专题，下载自包含的离线 `.html` 组会讲义。 |
| 专业词一换领域就容易错译 | 查 34 条 EE 中英术语与 4 组概念辨析。用 12 条原创句模和 4 套 Notations 写英文，离线检查公式、引用与机器翻译腔。 |

## 一键启动（Windows / macOS / Linux）

安装 Python 3.9+，在项目根目录启动。首次体验请先让 `papers/` 保持为空。

- **Windows** 双击 `start.bat`。
- **macOS / Linux** 在终端运行 `./start.sh`。若从 ZIP 解压后没有执行权限，运行 `sh start.sh`。

启动器会检查 PyMuPDF 1.23+。缺少可用版本时会创建项目内的 `.venv`，通过 pip 安装 `requirements.txt`，首次安装需访问软件源。部分 Linux 发行版需先安装 `python3-venv`。建议安装 **Node.js 18+**，用于本地 KaTeX 校验、推导验收和含公式的离线讲义导出，无需 `npm install`。

浏览器自动访问本机回环地址，默认端口 8765，若占用则顺延。以启动终端显示的地址为准。按 Ctrl+C 停止服务。

## Docker 一键部署与课题组服务器模式

在包含 `docker-compose.yml` 的项目根目录执行以下命令，打开 [本机工作台](http://localhost:8765)。首次构建会下载 Python 3.12 基础镜像、PyMuPDF 和 Node.js。后续浏览和本地公式校验可以离线进行。

```sh
docker compose up -d
```

- 容器以非特权用户 `zhifreq`（UID 1000）运行。Linux 上建议先执行 `mkdir -p papers my_pack user_data`，让 UID 1000 可读 `papers/`、可写 `my_pack/` 与 `user_data/`。不要把整个项目设为全员可写。
- `papers/` 只读挂载。首次启动前可按研究方向放入 PDF 及对应的 `.bib`、`.ris`，在 `.env` 里指定 `ZHIFREQ_PRESET` 和 `ZHIFREQ_NAME`。首次建库后复用 `my_pack/`，不会因重启覆盖资料。没有论文时可直接体验两篇原创算例。指定 `ZHIFREQ_DATA_DIR` 时请使用已挂载的容器内路径。
- 用 `docker compose ps` 检查状态，`docker compose logs --tail=60 zhifreq` 查看启动信息。停止后备份 `my_pack/` 和 `user_data/` 即可恢复自建库与个人记录。原始材料、`.env` 和证书请自行另行保管。
- 容器内可以直连模型 API，也可以导出独立 Agent 任务包。若要调用本机已登录的桌面版 Harness，请使用宿主机原生启动器。无需挂载桌面凭据。

### 实验室共享与 HTTPS 反向代理

同一实例共享论文与译本。管理员可以写入笔记、修改配置和调用模型，请只向信任的成员发放管理员口令。远程登录请使用 HTTPS 反向代理或受保护的隧道，避免直接向公网发布工作台端口。详见 [HTTP Basic 安全注意事项](https://www.rfc-editor.org/rfc/rfc7617#section-4) 和 [Docker 端口映射说明](https://docs.docker.com/engine/network/port-publishing/)。

1. 将 `.env.example` 复制为 `.env`。填写 `ZHIFREQ_USER`（默认 `zhifreq`）和随机长口令 `ZHIFREQ_PASSWORD`（去除首尾空白后至少 8 位）。不要把口令放进命令行、提交记录或截图。`docker compose config` 的完整输出也可能包含敏感值。
2. 同机代理保留 `ZHIFREQ_BIND=127.0.0.1`，设置 `ZHIFREQ_ALLOWED_HOSTS=papers.lab.edu.cn`。异机代理或受控内网可设 `ZHIFREQ_BIND=0.0.0.0` 和 `ZHIFREQ_ALLOWED_HOSTS=192.168.1.50,papers.lab.edu.cn`，并用防火墙限制来源。白名单只填主机名或 IP，不含协议、端口、路径。避免使用 `*`。Host 检查不能代替网络隔离和身份验证。
3. 在已配置 TLS 证书的 Nginx 站点中使用以下片段。保留原始 Host、Origin 和 Authorization，不要用代理重写来源来绕过同源校验。修改 `.env` 后重新执行 `docker compose up -d`。

```nginx
location / {
    proxy_pass http://127.0.0.1:8765;
    proxy_set_header Host $http_host;
    client_max_body_size 48m;
    proxy_read_timeout 600s;
}
```

容器内的 `GET /api/health` 只返回 `{"ok":true}`，可用于探活。宿主机直接运行 `python server.py` 时，使用 `--host` 与 `--allowed-hosts` 或对应的 `ZHIFREQ_HOST`、`ZHIFREQ_ALLOWED_HOSTS` 环境变量。原生启动不自动读取 Compose 的 `.env`。在非回环地址监听前请先配置口令和防火墙。

### 沉浸阅读与快速返回

在双语全文中点「本式符号」查物理含义，点图表上的「悬浮伴读」对照正文。跨节跳转后点「返回刚才位置」或按 `B` 回到原段。用「Aa 排版」调整字号和版心，按 `F` 进入或退出专注模式，按 `?` 查看快捷键。`Ctrl+K` 空搜索显示最近在读，输入 `>` 可快速切换主题或打开矩阵、书架、专业数据库和英文精写台。

### 手机阅读、访客共享与扫码续读

1. 先设管理员口令，再按需设置 `ZHIFREQ_VIEWER_PASSWORD`（至少 8 位且与管理员不同）。访客名 `ZHIFREQ_VIEWER_USER` 默认为 `viewer`。浏览器只填口令即可识别角色。个人设备可选记住登录 30 天，服务重启后需要重新登录。
2. 在伴读台或双语全文点「手机扫码续读」。若电脑使用 `localhost`，请换成手机可达、已加入白名单的服务器地址，例如 `https://papers.lab.edu.cn`。二维码在浏览器内生成，只包含阅读链接。请另行安全传递访客口令，并确保有权共享库内文献。
3. 手机首次打开已完成的译本时默认上英下中。点页码查看原版高清图，轻点放大后可拖动。使用浏览器菜单「添加到主屏幕」创建 PWA 图标，阅读时仍需连接服务器。
4. 访客的已读状态、高亮和笔记仅存当前浏览器，清除站点数据会丢失。同一浏览器下的访客共用这些记录。访客无法读取管理员笔记与写作草稿，也不能调用模型。顶栏可退出网页登录，共用设备用完请同时清除站点数据。

### 发布镜像

GitHub 仓库中的 `.github/workflows/docker-publish.yml` 仅在推送 `v*` 标签或手动运行时构建 `linux/amd64`、`linux/arm64` 并发布到 `ghcr.io/<owner>/<repo>`。工作流以仓库的 `GITHUB_TOKEN` 登录，需允许写入 Packages。镜像只含程序和原创示例，私有学科包与个人记录由宿主机挂载。

## 5 分钟体验内置两篇原创双栏算例

1. **读恒定电平。** 在「分屏伴读 → 双语全文」打开《窗口平均如何抑制独立噪声》。悬停查 AWGN 和信噪比，点式 (1) 的「已存推导」，看独立噪声的输出方差为何降至 $1/K$。
2. **换成斜坡输入。** 打开《窗口平均跟踪线性变化的代价》。在「顶刊配图画廊」查看 Fig. 2，用线性轴量尺比较 $K=4$ 与 $K=8$。用 Table I 核对均方误差中的偏差平方项。
3. **做一页组会材料。** 在「仿真与公式图鉴 → 对比矩阵」切换表格朝向，改写一格并预览 LaTeX。将两篇的图和公式钉入同一专题，导出离线讨论讲义。
4. **把结果写进论文。** 在「IEEE 英文精写台」打开 EE 句模库，选择实验结果，插入 Notations。检查符号、单位、引用键和原始数据后再粘贴到稿件中。

两篇均为解析教学示例。表格与曲线来自给定的噪声模型，不是硬件实测数据，也不是 IEEE 已发表论文。

## 按你的 EE 二级方向一键建库

把自己有权使用的 PDF 放进 `papers/`。一级子文件夹名会成为研究赛道，平放的 PDF 归入核心文献。没有 `my_pack/` 时，直接启动会自动按 `ee_general` 建库。想指定方向或名称，请在首次自动建库前打开「文献与笔记 → 客制化建库」复制命令，或在项目根目录使用下表对应的预设。

| 预设与适用方向 | 期刊雷达（IEEE 简称） | arXiv 分类 | `papers/` 一级子目录示例 |
| --- | --- | --- | --- |
| `ee_general` 通用 EE，含光电与电磁交叉课题 | TSP、TWC、JSSC、TPEL、TAC、TAES | eess.SP、eess.SY、eess.IV、cs.IT | 信号估计与测量 / 电路与控制 |
| `ee_comms` 通信与信号处理 · ComSoc / SPS | TWC、JSAC、TSP、TCOM、TVT、WCL | eess.SP、cs.IT、eess.AS | 信道估计与检测 / 阵列与信号处理 |
| `ee_ic_rf` 射频、模拟与集成电路 · SSCS / MTT-S / CAS | JSSC、TCAS-I、TMTT、TAP、MWTL、TED | eess.SP、eess.SY | 模拟与混合信号 / 射频前端与天线 |
| `ee_power_ctrl` 电力电子、电机与控制 · PELS / PES / CSS | TPEL、TIE、TPWRS、TAC、TCST、JESTPE | eess.SY | 功率变换与宽禁带 / 并网与状态控制 |
| `ee_radar_sensing` 雷达、导航、遥感与测控 · AESS / GRSS / IMS | TAES、TGRS、TSP、TIM、SPL | eess.SP、eess.IV、eess.SY | 雷达跟踪与导航 / 遥感成像与测量 |

例如，先把 PDF 放入 `papers/功率变换与宽禁带/` 和 `papers/并网与状态控制/`，再运行以下命令。其他方向只需替换 `--preset` 和工作台名称。

```sh
python scripts/manage_pack.py init --preset ee_power_ctrl --papers-dir ./papers --out ./my_pack --name "电力电子与控制研读台"
```

命令需使用装有 PyMuPDF 的解释器。若启动器已创建虚拟环境，将 `python` 换为 Windows 下的 `.venv\Scripts\python.exe` 或 macOS / Linux 下的 `.venv/bin/python`。建库完成后重新启动即可。输入目录没有 PDF 时会生成示例包。

- **批量导入**会复制 PDF、提取题录、章节和候选插图，生成导学与引用初稿。请对照原文核查作者、年份、图号和实验条件。它不会自动请求模型或生成全文翻译。
- **新增单篇**可从「双语精译书架」拖入 PDF 或输入 arXiv 编号。更新整批资料请用新的空输出目录，再以 `python server.py --data-dir ./新目录` 打开。建库命令拒绝覆盖已有内容。
- **调整课题**可编辑当前包的 `pack.json` 与 `radar_sources.json`。预设提供期刊、英文检索词和巡检入口。自动生成的子目录名称只参与本地排序。若研究光电、材料或其他交叉方向，可按需调整主题词与期刊 ISSN。

## EE 专业数据库、题录配对与公开基准库

在 **前沿雷达 → 专业数据库与基准集** 选择方向，输入关键词、标准号或器件型号。工作台在本机生成 IEEE Xplore、知网、3GPP、芯片手册和专利检索链接。可调整 IPC 分类，点击链接才会打开外部站点。20 项基准索引涵盖实测数据、仿真工具、工艺模型和标准算例。可复制资源引用与 BibTeX，投稿时请核对具体版本、原始论文及许可。

**批量配对**　将 Zotero、IEEE Xplore 或知网导出的 `.bib`、`.ris` 与 PDF 一起放入 `papers/`。知网 RefWorks 标签文本也可保存为 `.ris`。另存的题录文件或目录可通过 `--bib` 指定。

```bash
python scripts/manage_pack.py init --papers-dir ./papers --bib ./references.bib --out ./my_pack
```

离线建库依次核对附件名、前两页 DOI、文件名与引用键、规范化后的完整题名。匹配成功会更新目录、导学、概览与引用。遇到冲突请核查原文。附件字段只参与比对，程序不会打开其中的路径。

**单篇核对**　在雷达或双语精译书架点击查询，DOI 才会发送给 Crossref 和 OpenAlex。发现 arXiv 版本后，核对题名和作者再主动拉取。仅有 Xplore 文献号时可直达官方原页。学校的 HTTPS 代理模板只保存在当前浏览器，例如 `https://ezproxy.example.edu.cn/login?url={url}`。请使用学校公布的入口，勿填入账号、密码或令牌。个人上传的 PDF 可绑定查询结果或单条题录，内置论文保持只读。

## 接入科研大模型 / 本地 Harness / Agent 任务包

普通阅读、示例推导、术语查询与英文红线检查可以离线使用。需要精译、精写或新推导时，从「科研引擎设置」选择工作方式。

| 方式 | 使用条件 |
| --- | --- |
| 直连模型 API | 配置个人 DeepSeek API Key，按需发起任务。 |
| 本机 DeepSeek Harness（dsh） | 先在本机安装并登录 Harness。检测通过后可复用本机凭证，无需再填网页密钥。模型调用仍可能联网计费。 |
| 独立 Agent 任务包 | 在本地导出规程、输入和验收命令，检查内容后再交给 Codex 或 Claude Code。导出本身不会发送论文。 |

## 数据隔离、隐私与开源许可

服务默认仅绑定本机。主动拉取题录、下载 arXiv、打开外部链接及调用远程模型时会访问对应服务。发送论文或未公开草稿前，请核对授权及课题组的数据管理要求。密钥保存在本机配置文件中，请保护好用户目录。

- 加载优先级从高到低为 `--data-dir`、`ZHIFREQ_DATA_DIR`、`data/`、`my_pack/`、`starter_pack/`。仅读取可信的本地学科包。
- 备份时请同时保留学科包和 `user_data/`。默认忽略个人目录、原始 PDF、`my_pack/` 和虚拟环境。若使用自定义输出目录，请自行加入 `.gitignore` 并在发布前核对暂存清单。
- 代码及原创写作句模按 [MIT](LICENSE) 发布。两篇教学短文、图表和对译由 Zhifreq Contributors 原创，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。复用时请署名、附许可链接并注明修改。
- KaTeX 和字体保留随附许可，见 `web/vendor/katex/`。PyMuPDF 由用户另行安装，适用其自身许可条款。

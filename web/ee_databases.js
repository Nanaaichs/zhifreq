import {ingestArxiv,read} from './bilingual_workshop.js'

const css=document.createElement('link')
css.rel='stylesheet'
css.href=new URL('./ee_databases.css',import.meta.url).href
document.head.append(css)

const proxyExample='https://ezproxy.example.edu.cn/login?url={url}'
const escapeURL=encodeURIComponent
function link(ctx,url,label,tag=''){
  return `<a href="${ctx.esc(url)}" target="_blank" rel="noopener noreferrer" ${tag}>${ctx.esc(label)} <span aria-hidden="true">↗</span></a>`
}

function proxyURL(template,url){
  if(!template||!/^https:\/\/(?:doi\.org\/10\.\d{4,9}\/[-._;()/:a-z0-9+]+|ieeexplore\.ieee\.org\/document\/\d+)$/i.test(url))return ''
  if(!/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?[/?]/i.test(template)||/[\s\\#]/.test(template)||
    template.length>600||template.match(/{(?:raw_)?url}/g)?.length!==1||/[{}]/.test(template.replace(/{(?:raw_)?url}/,'')))return ''
  try{
    const parsed=new URL(template.replace('{url}',escapeURL(url)).replace('{raw_url}',url))
    if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(parsed.hostname)||
      parsed.username||parsed.password||parsed.hostname.length>253)return ''
    return parsed.href
  }catch{return ''}
}

function localTarget(value){
  const ieee=value.match(/^https:\/\/ieeexplore\.ieee\.org\/document\/(\d{1,16})\/?(?:[?#].*)?$/i)
  if(ieee)return 'https://ieeexplore.ieee.org/document/'+ieee[1]
  const doi=value.replace(/^(?:https:\/\/doi\.org\/|doi:\s*)/i,'')
  return /^10\.\d{4,9}\/[-._;()/:a-z0-9+]+$/i.test(doi)?'https://doi.org/'+doi:''
}

function resolver(root,ctx,row,refresh){
  const proxyKey=ctx.role==='viewer'?'zhifreq.v1.viewer.libraryProxy':'zhifreq.v1.libraryProxy'
  const $=s=>root.querySelector(s)
  root.innerHTML=`<div class="ee-line"><h3>查题录与开放预印本</h3>
    <button class="btn" data-proxy-toggle>学校图书馆代理</button></div>
    <form class="ee-proxy" hidden>
      <label>学校提供的 HTTPS 跳转模板 · 仅存此浏览器，留空可清除</label>
      <div class="ee-line"><input aria-label="图书馆代理模板" maxlength="600" placeholder="${proxyExample}"><button class="btn">保存模板</button></div>
      <small>用 {url} 传入编码后的目标链接，或用 {raw_url} 传入原链接。仅使用学校公布的域名。</small></form>
    <form class="ee-lookup ee-line"><input aria-label="题录标识" maxlength="512" placeholder="粘贴 DOI、IEEE Xplore 文献链接或 arXiv 编号" required>
    <button class="btn primary">查询题录</button></form>
    <div class="ee-hint">仅点击查询时向 Crossref 和 OpenAlex 发送 DOI。IEEE 文献号和 arXiv 编号在本地识别。<span data-jump></span></div>
    <div data-resolved></div>
    ${row?`<div class="ee-bind"><b>为「${ctx.esc(row.title_en||row.filename)}」补全题录</b>
      <textarea rows="5" placeholder="粘贴单条 BibTeX、RIS 或 RefWorks 题录，或在上方查询 DOI" maxlength="262144"></textarea>
      <button class="btn primary" data-bind-text>绑定粘贴的题录</button></div>`:''}
    <div role="status"></div>`
  const query=$('.ee-lookup input'), result=$('[data-resolved]'), form=$('.ee-proxy'), template=$('.ee-proxy input')
  const status=msg=>{$('[role=status]').textContent=msg}
  let address='',ticket=0
  template.value=localStorage.getItem(proxyKey)||''
  function jump(){
    const url=proxyURL(localStorage.getItem(proxyKey),address||localTarget(query.value.trim()))
    $('[data-jump]').innerHTML=url?link(ctx,url,'通过本校图书馆代理打开'):''
  }
  $('[data-proxy-toggle]').onclick=()=>{form.hidden=!form.hidden;if(!form.hidden)template.focus()}
  form.onsubmit=e=>{
    e.preventDefault()
    const t=template.value.trim()
    if(t&&!proxyURL(t,'https://doi.org/10.1000/example'))return status('请检查代理域名与占位符，勿填写用户名、密码或登录令牌。')
    if(t)localStorage.setItem(proxyKey,t)
    else localStorage.removeItem(proxyKey)
    form.hidden=true
    status(t?'代理模板已保存至本机浏览器。':'已清除代理。')
    jump()
  }
  query.oninput=()=>{ticket++;address='';result.replaceChildren();status('');jump()}
  async function bind(data){
    try{
      await ctx.post('bilingual/bind-citation',{id:row.id,...data})
      await ctx.refreshShelf()
      if(root.isConnected)ctx.closeModal()
      await refresh()
      ctx.toast('个人副本的题录已更新')
    }catch(err){status(err.message)}
  }
  if(row)$('[data-bind-text]').onclick=()=>bind({citation_text:$('textarea').value})
  $('.ee-lookup').onsubmit=async e=>{
    e.preventDefault()
    const id=++ticket, button=$('.ee-lookup button')
    button.disabled=true
    result.replaceChildren()
    status('正在查询…')
    try{
      const d=await ctx.post('databases/resolve',{query:query.value.trim()})
      if(id!==ticket)return
      address=d.official_url
      jump()
      status('')
      const esc=ctx.esc
      result.innerHTML=`<article><b>${esc(d.title||d.notice||'arXiv · '+d.arxiv_id)}</b>
      ${d.title?`<p>${esc([d.authors.join(', '),d.venue,d.year,d.doi].filter(Boolean).join(' · '))}</p>
      ${d.abstract?`<details><summary>查看摘要</summary><p>${esc(d.abstract)}</p></details>`:''}
      <small>${esc(d.sources.join(' / '))} · ${d.arxiv_id?'发现预印本，请核对版本':'本次未发现关联的 arXiv 版本'}</small>`:''}
      <div class="ee-line">${address?link(ctx,address,'官方原页'):''}
      ${d.bibtex?`<button class="btn" data-bib>复制 BibTeX</button><button class="btn" data-ref>复制 IEEE 引文</button>${row?'<button class="btn primary" data-bind>绑定此题录</button>':''}`:''}
      ${d.arxiv_id?`<button class="btn" data-ingest>拉取 arXiv ${esc(d.arxiv_id)} 源码与 PDF</button>`:''}</div></article>`
      if(d.bibtex){
        $('[data-bib]').onclick=()=>ctx.copy(d.bibtex)
        $('[data-ref]').onclick=()=>ctx.copy(d.ieee_text)
        if(row)$('[data-bind]').onclick=()=>bind({citation:d})
      }
      if(d.arxiv_id)$('[data-ingest]').onclick=async ev=>{
        const b=ev.currentTarget
        b.disabled=true
        status('正在从 arXiv 拉取…')
        try{
          const item=await ingestArxiv(ctx,{arxiv_id:d.arxiv_id})
          if(root.isConnected){if(refresh)ctx.closeModal();read(ctx,item.id)}
        }catch(err){status(err.message)}finally{b.disabled=false}
      }
    }catch(err){if(ticket===id)status(err.message)}finally{button.disabled=false}
  }
}
export function citationDialog(ctx,refresh,row){
  const body=ctx.modal(row?'绑定个人题录':'DOI / Xplore 查题录与 OA 源','<div class="ee-resolver"></div>','ee-dialog')
  resolver(body.firstElementChild,ctx,row,refresh)
}

const classes={
  ee_comms:{H04L:'数字传输',H04B:'无线传输',H04W:'无线网络'},
  ee_ic_rf:{H03F:'放大器',H03M:'ADC / DAC',H03L:'锁相与振荡',H01Q:'天线'},
  ee_power_ctrl:{H02M:'功率变换',H02P:'电机控制',H02J:'供电与并网',G05B:'自动控制'},
  ee_radar_sensing:{G01S:'雷达与导航',G01R:'电磁测量'}
}
const journals={
  TSP:'Signal Processing',TWC:'Wireless Communications',JSSC:'Journal of Solid-State Circuits',
  TPEL:'Power Electronics',TAC:'Automatic Control',TAES:'Aerospace and Electronic Systems',
  JSAC:'Journal on Selected Areas in Communications',TCOM:'Communications',TVT:'Vehicular Technology',
  WCL:'Wireless Communications Letters','TCAS-I':'Circuits and Systems I: Regular Papers',
  TMTT:'Microwave Theory and Techniques',TAP:'Antennas and Propagation',MWTL:'Microwave and Wireless Technology Letters',
  TED:'Electron Devices',TIE:'Industrial Electronics',TPWRS:'Power Systems',TCST:'Control Systems Technology',
  JESTPE:'Journal of Emerging and Selected Topics in Power Electronics',TGRS:'Geoscience and Remote Sensing',
  TIM:'Instrumentation and Measurement',SPL:'Signal Processing Letters'
}
function publication(k){
  const name=journals[k]
  return 'IEEE '+(/^(J|WCL|MWTL|SPL)/.test(k)?'':'Transactions on ')+name
}

function portals(root,ctx,preset,key){
  const ipc=classes[key]||Object.assign({},...Object.values(classes))
  const $=s=>root.querySelector(s)
  root.innerHTML=`<div class="ee-line"><h3>数据库直达</h3>
    <input type="search" aria-label="检索数据库" placeholder="关键词、器件型号或标准号，如 LMX2594、38.211" maxlength="200">
    <label><input type="checkbox" data-limit> Xplore 仅查本方向 ${preset.journals.length} 刊</label></div>
    <div class="ee-portals"></div>
    <div class="ee-ipc"><b>专利分类 IPC</b>${Object.entries(ipc).map(([code,label])=>`<label><input type="checkbox" value="${code}" ${key==='ee_general'?'':'checked'}>${code} · ${label}</label>`).join('')}</div>
    <div class="ee-hint">检索词只在本地拼接。点击后由浏览器打开官方站点，若需登录请使用机构账号。知网可导出 RefWorks 文本，存为 .ris 并与 PDF 放入 papers/。</div>`
  function update(){
    const raw=$('[type=search]').value.trim()
    const q=escapeURL(raw)
    const filter=preset.journals.map(k=>`"Publication Title":"${publication(k)}"`).join(' OR ')
    const xplore=$('[data-limit]').checked?escapeURL((raw?'('+raw+') AND ':'')+'('+filter+')'):q
    const codes=[...root.querySelectorAll('.ee-ipc input:checked')].map(el=>el.value)
    const google=escapeURL([raw,codes.length?'('+codes.map(c=>'IPC='+c).join(' OR ')+')':''].join(' ').trim())
    const epo=escapeURL([raw,codes.length?'('+codes.map(c=>'ipc='+c).join(' OR ')+')':''].filter(Boolean).join(' AND '))
    const arxiv=escapeURL('('+[...new Set([...preset.categories,'eess.SP','eess.SY','eess.IV','cs.IT'])].map(c=>'cat:'+c).join(' OR ')+')'+(raw?' AND all:"'+raw.replaceAll('"','')+'"':''))
    const groups=[
      ['学术与学位论文',[
        ['IEEE Xplore','ieeexplore.ieee.org/search/searchresult.jsp?queryText='+xplore],
        ['arXiv','arxiv.org/search/?searchtype=all&query='+arxiv],
        ['IET Digital Library','ietresearch.onlinelibrary.wiley.com/action/doSearch?AllField='+q],
        ['Semantic Scholar','www.semanticscholar.org/search?q='+q],['OpenAlex','openalex.org/works?search='+q],
        ['中国知网','kns.cnki.net/kns8s/defaultresult/index?kw='+q],['万方数据','s.wanfangdata.com.cn/paper?q='+q]]],
      ['标准与协议',[
        ['3GPP Portal','portal.3gpp.org/desktopmodules/Specifications/SpecificationSearch.aspx?keywords='+q],
        ['IEEE Standards','standards.ieee.org/search/?q='+q],
        ['IETF Datatracker','datatracker.ietf.org/doc/search/?name='+q],
        ['JEDEC','www.jedec.org/search/node/'+q]]],
      ['器件手册与 SPICE',[
        ['TI','www.ti.com/sitesearch/en-us/docs/universalsearch.tsp?searchTerm='+q],
        ['Analog Devices','www.analog.com/en/search.html?q='+q],
        ['Infineon','www.infineon.com/search?query='+q],
        ['Wolfspeed','www.wolfspeed.com/?s='+q],['ROHM','www.rohm.com/search?keyword='+q],
        ['Keysight','www.keysight.com/us/en/search.html?Ntt='+q],
        ['Rohde & Schwarz','www.rohde-schwarz.com/search/search_63238.html?term='+q]]],
      ['专利与交底书',[
        ['Google Patents','patents.google.com/?q='+google],['Espacenet','worldwide.espacenet.com/patent/search?q='+epo]]]
    ]
    $('.ee-portals').innerHTML=groups.map(([name,links],i)=>`<article><b>0${i+1}　${name}</b><div>${links.map(([label,url])=>link(ctx,'https://'+url,label)).join('')}</div>
      <small>${[preset.journals.join(' · '),'示例　802.11 / 1547 / RFC 8200','示例　AD9361 / INA240 / SiC',codes.length?codes.join(' · '):'不限 IPC 分类'][i]}</small></article>`).join('')
  }
  root.oninput=update
  update()
}

export async function databases(root,ctx){
  const {presets,benchmarks}=await ctx.get('/api/databases')
  if(!root.isConnected)return
  let current=Object.hasOwn(presets,ctx.pack.preset)?ctx.pack.preset:ctx.pack.domains?.ai_phy_wfm?'ee_comms':'ee_general'
  const $=s=>root.querySelector(s),esc=ctx.esc
  root.innerHTML=`<div class="ee-switch">${Object.entries(presets).map(([key,p])=>`<button data-field="${key}">${esc(p.label)}</button>`).join('')}</div>
    <section class="ee-resolver"></section><section class="ee-links"></section>
    <section class="ee-wall"><div class="ee-line"><h3>公开数据与基准算例 <span></span></h3>
    <input type="search" aria-label="筛选基准集" placeholder="搜数据集、物理量或实验用途"></div><div class="ee-grid"></div></section>`
  resolver($('.ee-resolver'),ctx)
  function cards(){
    const term=$('.ee-wall input').value.trim().toLowerCase()
    const visible=benchmarks.filter(b=>(current==='ee_general'||b.direction===current)&&
      [b.name,b.data_type,b.metrics,b.usage,presets[b.direction].label].join(' ').toLowerCase().includes(term))
    $('.ee-wall h3 span').textContent=visible.length+' / '+benchmarks.length
    $('.ee-grid').innerHTML=visible.map(b=>`<article data-benchmark="${b.id}">
      <small>${esc(presets[b.direction].label)}　·　${esc(b.data_type)}</small><h4>${esc(b.name)}</h4>
      <strong>${esc(b.metrics)}</strong><p>${esc(b.usage)}</p><small>${esc(b.access)}</small>
      <footer>${b.links.map(x=>link(ctx,x.url,x.label)).join('')}
      <div><button class="btn" data-copy="ieee_text">复制引用</button> <button class="btn" data-copy="bibtex">复制 BibTeX</button></div></footer>
      </article>`).join('')||'<p>当前方向未匹配，试试其他关键词或切换至通用电子电气。</p>'
  }
  function select(key){
    current=key
    for(const el of root.querySelectorAll('[data-field]'))el.setAttribute('aria-pressed',el.dataset.field===key)
    const query=$('.ee-links [type=search]')?.value
    portals($('.ee-links'),ctx,presets[key],key)
    if(query){$('.ee-links [type=search]').value=query;$('.ee-links').oninput()}
    cards()
  }
  $('.ee-wall input').oninput=cards
  root.onclick=e=>{
    const el=e.target.closest('button')
    if(el?.dataset.field)select(el.dataset.field)
    if(el?.dataset.copy)ctx.copy(benchmarks.find(b=>b.id===el.closest('article').dataset.benchmark)[el.dataset.copy])
  }
  select(current)
}

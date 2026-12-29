import {generate,FORMATS,TYPES} from './figure_export.mjs'
import {chooseBoard} from './highlights.js'
import {safeEvidence} from './pinboard.js'
import {ruler} from './figure_ruler.js'

const legacyTiers={ieee_flagship:'IEEE 旗舰顶刊',ieee_journal_mag:'期刊与综述',preprint:'前沿预印本',standard_3gpp:'3GPP 标准',external:'外部译本'}
const families={
  'ieee-blue':['IEEE 科研蓝','#315bb1'],'cyan-teal':['青绿蓝青','#149894'],'amber-coral':['暖橙珊瑚','#de7047'],
  'emerald-olive':['翠绿草绿','#69914d'],'violet-magenta':['紫品靛紫','#9662ac'],
  'multi-spectrum':['多色光谱','conic-gradient(#397aad,#21a6a4,#f0cc56,#d96c59,#865caa,#397aad)'],'mono-slate':['黑白极简线框','#555b66']
}

const specs={single_col:'单栏 3.5″',double_col:'跨双栏 7.16″',multi:'多子图 (a)(b)'}
const orders={rank:'旗舰优先 · 最新',year:'最新年份',doc:'同篇图序',random:'随机顺序'}
const layouts={flow:'瀑布流',grid:'等高网格',wall:'紧凑图墙'}
const sections={hero:'系统模型与架构主图',results:'实验仿真与结果大图'}
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[\s‐‑–—_-]+/gu,'')
const journals={'Wireless Communications':'TWC','Communications':'TCOM','Mobile Computing':'TMC','Aerospace and Electronic Systems':'TAES','Signal Processing':'TSP','Vehicular Technology':'TVT','Microwave Theory and Techniques':'TMTT'}
function journal({venue:v}){
  if(v.startsWith('IEEE Transactions on '))return 'IEEE '+(journals[v.slice(21)]||v.slice(21))
  const a={'IEEE Journal on Selected Areas in Communications':'IEEE JSAC','IEEE Journal of Selected Topics in Signal Processing':'IEEE JSTSP','IEEE Wireless Communications Letters':'IEEE WCL','IEEE Open Journal of the Communications Society':'IEEE OJ-COMS','IEEE Communications Magazine':'IEEE ComMag','IEEE Wireless Communications':'IEEE WCM','IEEE Communications Standards Magazine':'IEEE CSM','National Science Review':'NSR','Journal of Communications and Information Networks':'JCIN'}
  return a[v]||v.match(/\b(?:ICC|GLOBECOM|WCNC|MILCOM|RadarConf25|ICLR|ICMLCN|FNWF|WSA)\b/i)?.[0]||v
}
const buttons=keys=>keys.map(k=>`<button data-code="${k}">${FORMATS[k]}</button>`).join('')
const band=(row,large=false)=>`<div class="fg-band">${row.palette.map(c=>`<button style="--ink:${c}" data-hex="${c}" aria-label="复制 ${c}" title="复制 ${c}">${large?c:''}</button>`).join('')}</div>`
const options=o=>Object.entries(o).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')
const citation=(ctx,r)=>ctx.atlasById[r.doc_id]?.citation
// Keep the searchable index, without retaining the gallery DOM or decoded images.
function searchHit(go,{id,caption_zh,short,label,paradigm,hay}){
  return {type:'配图',title:caption_zh,detail:short+' · '+label+' · '+TYPES[paradigm],hay,
    open:()=>go('library',{tab:'figures',fig:id})}
}
function reference(ctx,r){
  if(citation(ctx,r))return citation(ctx,r).bibtex
  const d=ctx.paper(r.doc_id),safe=s=>String(s||'').replace(/[{}\\\r\n]/g,' ').replace(/([&%#$ _])/g,m=>m===' '?m:'\\'+m)
  return '@misc{'+r.doc_id+',\n'+[['title',d.title_en],['author',d.authors.join(' and ')],['year',d.year],['note','External PDF']].filter(x=>x[1]).map(([k,v])=>'  '+k+' = {'+safe(v)+'}').join(',\n')+'\n}'
}
function exportBoard(ctx,rows){
  const chunks=rows.map(([r,h])=>[
    '## '+r.short+' · '+r.label,'**'+r.caption_zh+'**',r.caption_en,
    [r.title_en,r.venue,r.year,'p.'+r.page,specs[r.column_spec],TYPES[r.paradigm]].join(' · '),
    '[![原图]('+location.origin+r.img_url+')]('+location.origin+'/#/library?tab=figures&fig='+encodeURIComponent(r.id)+')',
    '实测色卡　'+r.palette.join(' / '), h.note&&'我的构图备注　'+h.note,
    ...Object.keys(FORMATS).map((k,i)=>'### '+FORMATS[k]+'\n\n~~~'+['python','matlab','latex','text'][i]+'\n'+generate(r,k)+'\n~~~'),
    '### 参考文献\n\n~~~bibtex\n'+reference(ctx,r)+'\n~~~'
  ].filter(Boolean).join('\n\n'))
  ctx.download('我的论文作图参考图板与全栈色卡代码合集.md','# 我的论文作图参考图板与全栈色卡代码合集\n\n图片及灯箱链接指向本机工作台 '+location.origin+'，查看图片时请保持服务运行。代码中的示例数据仅用于排版。\n\n'+chunks.join('\n\n---\n\n'))
}
export function gallery(root,ctx,data,params){
  const domains={...ctx.pack.domains,external:'外部论文'}
  const tiers=ctx.pack.scope?{local:ctx.pack.is_starter?'原创算例':'本地论文',external:'外部译本'}:legacyTiers
  const {esc:e,icon:i}=ctx,colors=data.curated_palettes
  const byId=new Map(),papers=new Map(),fav=new Map()
  for(const h of ctx.state.saved_figures||[])typeof h==='string'?fav.set(h,{id:h}):fav.set(h.id,h)
  const rows=data.figures.map((r,index)=>{
    const d=ctx.paper(r.doc_id),short=ctx.lineage_map.nodes[r.doc_id]?.short_title_zh||r.title_zh||r.title_en||d.title_zh
    const title_en=r.title_en||d.title_en,venue=journal(r)
    const hay=norm([r.id,r.label,r.caption_zh,r.caption_en,short,d.title_zh,title_en,r.team_label,r.venue,venue,r.year,r.paradigm,TYPES[r.paradigm],'图'+r.fig_num,r.doc_id.split('_').at(-1)+r.label].join(' '))
    const row={...r,index,short,title_en,hay,abbr:venue,bibtex_key:citation(ctx,r)?.bibtex_key,rank:Object.keys(tiers).indexOf(r.venue_tier)}
    byId.set(row.id,row)
    if(!papers.has(row.doc_id))papers.set(row.doc_id,[])
    papers.get(row.doc_id).push(row)
    return row
  })
  const numbers=new Intl.Collator('en',{numeric:true})
  for(const list of papers.values()){
    list.sort((a,b)=>numbers.compare(a.fig_num,b.fig_num))
    list.forEach((r,k)=>{r.docOrder=list[0].index;r.figureOrder=k})
  }
  ctx.galleryHits=rows.map(r=>searchHit(ctx.go,r))
  const defaults={section:rows.some(r=>r.section==='hero')?'hero':'results',tier:'',type:'',spec:'',family:'',domain:'',order:'rank',q:'',layout:'flow'}
  const direct=byId.get(params.fig),s={...defaults,section:direct?.section||'hero'}
  const external=rows.some(r=>r.domain==='external')
  const opt=o=>Object.fromEntries(Object.entries(o).filter(([k])=>external||k!=='external'))
  const $=q=>root.querySelector(q)
  const chips=(name,o)=>Object.entries(o).map(([k,v])=>`<button data-set="${name}" data-value="${k}">${v}</button>`).join('')
  root.innerHTML=`<div class="fg-toolbar">
    <div class="fg-tiers">${chips('tier',Object.fromEntries(Object.entries({'':'全部',...opt(tiers)}).map(([k,v])=>[k,(k==='ieee_flagship'?i('star',14):'')+v+' <b>'+rows.filter(r=>!k||r.venue_tier===k).length+'</b>'])))}</div>
    <button class="btn" data-studio ${colors.length?"":"disabled"}>${i('layers',15)}精选通信色板 <b>${colors.length}</b></button>
    <button class="btn" data-saved>${i('star',15)}作图灵感夹 <b>${fav.size}</b></button>
  </div>
  <section class="fg-filters">
    <div class="fg-head"><div class="fg-sections"></div>
      <div class="fg-actions"><button data-shuffle>${i('rotate',15)}随机灵感洗牌</button><button data-clear>清除筛选</button></div>
    </div>
    <div class="fg-types"></div>
    <div class="fg-tools">
      <label class="col-search">${i('search',16)}<input type="search" placeholder="图注、文献、团队、期刊、图号" aria-label="搜索插图"></label>
      <select aria-label="研究赛道" data-domain>${options({'':'全部赛道',...opt(domains)})}</select>
      <div class="fg-specs">${chips('spec',{'':'全部规格',...specs})}</div>
      <div class="fg-dots">${chips('family',{'':'全部色系'})}${Object.entries(families).map(([k,[name,c]])=>`<button aria-label="${name}" title="${name}" style="--dot:${c}" data-set="family" data-value="${k}"></button>`).join('')}</div>
    </div>
  </section>
  <div class="fg-order"><div aria-live="polite" class="fg-count"></div>
    <select data-order aria-label="插图排序">${options(orders)}</select>
    <div class="col-switch">${chips('layout',Object.fromEntries(Object.entries(layouts).map(([k,v],j)=>[k,i(['columns','grid','layers'][j],14)+v])))}</div>
  </div>
  <div class="fg-cards"></div><div class="fg-more"></div>`
  const gallery=$('.fg-cards'),more=$('.fg-more')
  let filtered=[],shown=0,weights=[],columns=0,desk=null
  const random=()=>rows.map(()=>Math.random())
  function star(r){
    return `<button data-star="${e(r.id)}" aria-label="收藏 ${e(r.label)}" title="收藏或移出灵感夹" aria-pressed="${fav.has(r.id)}">${i('star',17)}</button>`
  }
  function card(r,priority){
    return `<article class="fg-card" data-index="${r.index}">
      <header><strong class="fg-${r.venue_tier}" title="${e(r.venue)}">${e(r.abbr)}</strong> ${e(r.year)}<small>${specs[r.column_spec]}</small>${star(r)}</header>
      <button class="fg-img" data-open="${r.index}"><img loading="${priority?'eager':'lazy'}" decoding="async" fetchpriority="${priority?'high':'auto'}" width="${r.width}" height="${r.height}" src="${e(r.img_url)}" alt="${e(r.caption_zh)}"></button>
      <button class="fg-name" data-open="${r.index}" title="${e(r.caption_zh)}">${e(r.caption_zh)}</button>
      <div class="fg-source"><span>${e(r.short)}</span><b>${e(r.label)}</b></div>
      <footer>${band(r)}<button data-code="python">Py</button><button data-code="matlab">MATLAB</button><button data-code="prompt">Prompt</button></footer>
    </article>`
  }
  let heights=[]
  function batch(){
    const top=shown,end=Math.min(shown+48,filtered.length)
    if(end<=top)return
    const html=heights.map(()=>'')
    for(;shown<end;shown++){
      const r=filtered[shown],col=heights.indexOf(Math.min(...heights))
      heights[col]+=148+Math.min(440,320/r.aspect_ratio)
      html[col]+=card(r,shown<columns*2)
    }
    html.forEach((text,j)=>(s.layout==='flow'?gallery.children[j]:gallery).insertAdjacentHTML('beforeend',text))
    more.hidden=shown>=filtered.length
  }
  function mount(){
    gallery.dataset.layout=s.layout
    heights=Array(s.layout==='flow'?columns:1).fill(0)
    gallery.innerHTML=s.layout==='flow'?'<div class="fg-stack"></div>'.repeat(columns):''
    shown=0;more.hidden=true
    if(!filtered.length)gallery.innerHTML='<div class="fg-empty">没有符合条件的插图。<button class="btn" data-clear>清除筛选</button></div>'
    else batch()
  }
  function update(){
    const tokens=s.q.trim().replace(/(fig\.?|图)\s+(\d)/gi,'$1$2').split(/\s+/).map(norm)
    const base=rows.filter(r=>(!s.tier||s.tier===r.venue_tier)&&(!s.domain||r.domain===s.domain)&&
      (!s.spec||(s.spec==='multi'?r.is_multipanel:r.column_spec===s.spec))&&(!s.family||s.family===r.color_family)&&tokens.every(t=>r.hay.includes(t)))
    const group=base.filter(r=>r.section===s.section)
    $('.fg-sections').innerHTML=chips('section',Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,i(k==='hero'?'layers':'playground',18)+v+' <b>'+base.filter(r=>r.section===k).length+'</b>'])))
    const keys=Object.keys(TYPES).slice(...(s.section==='hero'?[0,5]:[5,10]))
    $('.fg-types').innerHTML=chips('type',{'':'全部图型',...Object.fromEntries(keys.map(k=>[k,TYPES[k]+' <b>'+group.filter(r=>r.paradigm===k).length+'</b>']))})
    filtered=group.filter(r=>!s.type||r.paradigm===s.type)
    filtered.sort((a,b)=>s.order==='random'?weights[a.index]-weights[b.index]:s.order==='doc'?a.docOrder-b.docOrder||a.figureOrder-b.figureOrder:
      (s.order==='rank'?a.rank-b.rank:0)||Number(b.year)-Number(a.year)||a.index-b.index)
    $('.fg-count').innerHTML=`<strong>${filtered.length}</strong> 幅配图 <span>${s.type?TYPES[s.type]:sections[s.section]}${s.family?' · '+families[s.family][0]:''}</span>`
    root.querySelectorAll('[data-set]').forEach(b=>b.setAttribute('aria-pressed',s[b.dataset.set]===b.dataset.value))
    $('[data-order]').value=s.order;$('[data-domain]').value=s.domain
    if($('.col-search input').value!==s.q)$('.col-search input').value=s.q
    mount()
  }
  const count=()=>matchMedia('(min-width:1400px)').matches?4:matchMedia('(min-width:980px)').matches?3:matchMedia('(min-width:640px)').matches?2:1
  const resize=new ResizeObserver(()=>{if(columns!==count()){columns=count();mount()}})
  columns=count();update();resize.observe(root)
  const observer=new IntersectionObserver(entries=>{if(entries.some(a=>a.isIntersecting))batch()},{rootMargin:'720px'})
  observer.observe(more)
  function save(){
    ctx.state.saved_figures=[...fav.values()];ctx.save()
    $('[data-saved] b').textContent=fav.size
    root.querySelectorAll('[data-star]').forEach(b=>{
      const active=fav.has(b.dataset.star)
      b.setAttribute('aria-pressed',active)
      if(b.classList.contains('btn'))b.lastChild.textContent=active?'已收入灵感夹':'收藏入灵感夹'
    })
  }
  function toggle(id){
    if(fav.has(id))fav.delete(id)
    else fav.set(id,{id})
    save()
  }
  function studio(){
    const box=ctx.modal('精选通信色板 · '+colors.length+' 套',`<div class="fg-palettes">${colors.map((p,n)=>{
      const r=byId.get(p.source_figure_id)
      return `<section data-palette="${n}"><h3>${e(p.name_zh)} <span>${e(p.name_en)}</span></h3>
        <strong>${e(p.applicable_to)}</strong>${band(r,true)}
        <p>${e(p.design_note)}</p><footer>${buttons(['python','matlab','tikz'])}<button data-similar>同色系配图 ${i('arrow-right',14)}</button></footer></section>`
    }).join('')}</div>`,'fg-studio')
    box.onclick=ev=>{
      const b=ev.target.closest('button');if(!b)return
      const p=colors[b.closest('section').dataset.palette],r=byId.get(p.source_figure_id)
      if(b.hasAttribute('data-similar')){
        ctx.closeModal();Object.assign(s,defaults,{family:r.color_family,section:r.section,layout:s.layout});update()
      }else copyAction(b,{...r,palette:p.colors})
    }
  }
  function favorites(){
    const pairs=Array.from(fav.values(),v=>[byId.get(v.id),v]).filter(([r])=>r)
    const box=ctx.modal('作图灵感夹 · '+pairs.length,`<div class="fg-board">
      ${pairs.length?`<button class="btn primary" data-board-export>${i('download',15)}导出参考图板与代码合集 .md</button>`:'<p>点击图卡右上角的星标，收藏跨论文配图并记录构图思路。</p>'}
      ${pairs.map(([r,v])=>`<article data-index="${r.index}">
        <button data-open="${r.index}"><img src="${e(r.img_url)}" alt="${e(r.label)}"></button>
        <div><b>${e(r.short)} · ${e(r.label)}</b><p>${e(r.caption_zh)}</p>
        <input aria-label="构图备注" value="${e(v.note||'')}" maxlength="2000" placeholder="记录布局、色彩或标注思路…"></div>
        <button class="icon-btn" title="移出灵感夹" data-remove>${i('x',16)}</button></article>`).join('')}</div>`,'fg-favorites')
    box.oninput=ev=>{
      const b=ev.target,v=pairs.find(([r])=>r.index===Number(b.closest('article').dataset.index))[1]
      b.value=b.value.replace(/[<>\x00-\x1f\x7f]/g,'')
      b.setCustomValidity(safeEvidence(b.value)?'':'请移除脚本、命令或嵌入链接后保存')
      if(!b.reportValidity())return
      v.note=b.value;save()
    }
    box.onclick=ev=>{
      const b=ev.target.closest('button');if(!b)return
      if(b.hasAttribute('data-board-export'))return exportBoard(ctx,pairs)
      if(b.hasAttribute('data-remove')){toggle(rows[b.closest('article').dataset.index].id);favorites()}
      if(b.dataset.open){ctx.closeModal();open(rows[b.dataset.open])}
    }
  }
  function copyAction(b,r){
    const text=b.dataset.hex||(b.dataset.code==='bib'?reference(ctx,r):generate(r,b.dataset.code))
    navigator.clipboard.writeText(text).then(()=>feedback(b,'已复制'),()=>feedback(b,'无法复制'))
  }
  function feedback(el,msg){
    const box=el.closest('dialog')||root
    let t=box.querySelector('.fg-feedback')
    if(!t){t=document.createElement('span');t.className='fg-feedback';t.role='status';box.append(t)}
    clearTimeout(t.timer);t.textContent=msg;t.timer=setTimeout(()=>t.remove(),1600)
  }
  const session=new Map()
  function open(r){
    if(desk?.open)return
    desk=document.createElement('dialog');desk.className='fg-desk'
    desk.setAttribute('aria-label','高清配图灯箱')
    root.append(desk)
    desk.showModal()
    lightbox(desk,r,{ctx,papers,star,toggle,copyAction,feedback,session,similar:row=>{
      Object.assign(s,defaults,{section:row.section,type:row.paradigm,layout:s.layout});update()
      root.scrollIntoView({block:'start'})
    }})
  }
  root.onclick=ev=>{
    const b=ev.target.closest('button');if(!b||b.closest('dialog'))return
    const a=b.dataset
    if('studio'in a)return studio()
    if('saved'in a)return favorites()
    if(a.star)return toggle(a.star)
    if(a.open)return open(rows[a.open])
    if(a.code||a.hex)return copyAction(b,rows[b.closest('article').dataset.index])
    if('clear'in a)Object.assign(s,defaults,{layout:s.layout})
    else if('shuffle'in a){s.order='random';weights=random()}
    else if(a.set){s[a.set]=a.value;if(a.set==='section')s.type=''}
    else return
    update()
  }
  $('.col-search input').oninput=ev=>{s.q=ev.target.value;update()}
  $('[data-order]').onchange=ev=>{s.order=ev.target.value;if(s.order==='random')weights=random();update()}
  $('[data-domain]').onchange=ev=>{s.domain=ev.target.value;update()}
  if(direct)open(direct)
  else if(params.fig)ctx.toast('该图暂未收录，可按题名检索其他插图')
  return ()=>{observer.disconnect();resize.disconnect();desk?.dispose?.();desk?.remove()}
}

function lightbox(box,initial,{ctx,papers,star,toggle,copyAction,feedback,session,similar}){
  const {esc:e,icon:i}=ctx,list=papers.get(initial.doc_id),$=q=>box.querySelector(q)
  let row,idx,measuring=false,release,edition,zoom=false
  const url=r=>history.replaceState(history.state,'', '#/library?tab=figures'+(r?'&fig='+encodeURIComponent(r.id):''))
  box.innerHTML=`<header class="fg-top">
    <button class="icon-btn" data-exit title="关闭 (Esc)">${i('x',21)}</button>
    <strong>${e(initial.short)}</strong><span class="fg-number"></span>
    <button class="btn" data-size title="切换原图像素与适应窗口">原始尺寸</button>
    <button class="btn" data-measure aria-pressed="false">${i('crosshair',16)}坐标取点量尺</button>
    <button class="btn" data-prev aria-label="上一幅">${i('chevron-left',16)}</button>
    <button class="btn" data-next aria-label="下一幅">${i('chevron-right',16)}</button>
  </header>
  <div class="fg-work"><section class="fg-viewer">
    <div class="fg-stage"><div class="fg-sheet"><img class="fg-mainimg" alt=""></div></div>
    <div class="fg-film">${list.map((r,n)=>`<button data-slide="${n}"><img src="${e(r.img_url)}" alt="" loading="lazy"><span>${e(r.label)}</span></button>`).join('')}</div>
  </section><aside class="fg-info"></aside></div>`
  const stage=$('.fg-stage'),sheet=$('.fg-sheet'),image=$('.fg-mainimg'),side=$('.fg-info')
  function fit(){
    const z=zoom?1:Math.min((stage.clientWidth-16)/row.width,(stage.clientHeight-16)/row.height)
    sheet.style.width=row.width*z+'px';sheet.style.height=row.height*z+'px'
  }
  const observer=new ResizeObserver(fit)
  function notes(r){
    side.innerHTML=`<div class="fg-kicker">${e(r.abbr)} · ${e(r.year)} <span>${e(r.label)}</span></div>
      <h2>${e(r.caption_zh)}</h2>
      <p lang="en">${e(r.caption_en)}</p>
      <div class="fg-tags"><button data-alike title="筛选同型对标图">${TYPES[r.paradigm]} ${i('filter',13)}</button>
      <span>${specs[r.column_spec]}</span><span>${r.width} × ${r.height} px</span></div>
      <h3>实测色卡 <small>${families[r.color_family][0]}</small></h3>${band(r,true)}
      <h3>绘图模板与引用 <small>点击复制</small></h3>
      <div class="fg-code">${buttons(Object.keys(FORMATS))}<button data-code="bib">BibTeX</button></div>
      <div class="fg-linkrow">${star(r)}<button class="btn" data-pin-fig>${i('pin',15)}钉入专题剪贴板</button></div>
      <div class="fg-paper"><b>${e(ctx.paper(r.doc_id).title_zh)}</b><div>${e(r.team_label)} · ${e(r.venue)}</div></div>
      <div class="fg-linkrow"><button class="btn primary" data-read>${i('book',15)}伴读原文 p.${r.page}</button>
        <button class="btn" data-translated hidden>定位双语全文 ${i('arrow-up-right',15)}</button></div>`
    const a=$('[data-star]')
    a.append(a.getAttribute('aria-pressed')==='true'?'已收入灵感夹':'收藏入灵感夹');a.className='btn'
    translateLink()
  }
  function translateLink(){
    const block=edition?.sections.flatMap(s=>s.blocks).find(b=>b.kind==='figure'&&String(b.fig_num)===row.fig_num)
    const b=$('[data-translated]')
    if(block&&b){b.hidden=false;b.dataset.translated=block.block_id}
  }
  function show(n){
    release?.();release=null
    idx=(n+list.length)%list.length;row=list[idx];url(row)
    const r=row
    $('.fg-number').textContent=r.label+'  /  '+list.length
    image.src=r.img_url;image.alt=r.caption_zh;fit()
    box.querySelectorAll('[data-slide]').forEach(b=>b.setAttribute('aria-current',+b.dataset.slide===idx))
    $('[aria-current=true]').scrollIntoView({block:'nearest',inline:'nearest'})
    $('[data-measure]').setAttribute('aria-pressed',measuring)
    sheet.classList.toggle('measuring',measuring)
    if(zoom)stage.scrollTo(0,0)
    side.scrollTop=0
    if(measuring){
      if(!session.has(r.id))session.set(r.id,{})
      release=ruler(ctx,r,side,sheet,session.get(r.id),msg=>feedback(side,msg))
    }else notes(r)
  }
  function close(){url(null);box.dispose();box.close();box.remove()}
  box.dispose=()=>{observer.disconnect();release?.()}
  box.oncancel=ev=>{ev.preventDefault();close()}
  box.onkeydown=ev=>{
    if(ev.target.matches('input,select,textarea')||ev.ctrlKey||ev.metaKey||ev.altKey)return
    if(['ArrowLeft','ArrowRight'].includes(ev.key)){ev.preventDefault();show(idx+(ev.key==='ArrowLeft'?-1:1))}
  }
  box.onclick=ev=>{
    const b=ev.target.closest('button');if(!b)return
    const a=b.dataset,r=row
    if('exit'in a)return close()
    if('size'in a){
      zoom=!zoom
      b.textContent=zoom?'适应窗口':'原始尺寸'
      stage.classList.toggle('is-zoomed',zoom)
      fit();stage.scrollTo(0,0);return
    }
    if('next'in a||'prev'in a)return show(idx+('next'in a?1:-1))
    if('slide'in a)return show(+a.slide)
    if('measure'in a){measuring=!measuring;return show(idx)}
    if(a.hex||a.code)return copyAction(b,r)
    if(a.star){toggle(a.star);return}
    if('alike'in a){close();return similar(r)}
    if('pinFig'in a&&!safeEvidence(r.caption_zh))return feedback(side,'图注含不支持的嵌入语法，暂无法钉入专题')
    if('pinFig'in a)return chooseBoard(ctx,{doc_id:r.doc_id,page:r.page,kind:'figure',section:'顶刊配图画廊 · '+r.label,
      block:idx,fig_path:r.img_url,caption:r.caption_zh.slice(0,1999)},r.caption_zh)
    if('read'in a)return ctx.go('reader',{id:r.doc_id,page:r.page,...(r.domain==='external'?{mode:3}:{})})
    if(a.translated)return ctx.go('reader',{id:r.doc_id,mode:'bilingual',bid:a.translated})
  }
  show(list.indexOf(initial));observer.observe(stage)
  ctx.refreshShelf().then(async shelf=>{
    if(!box.open||!shelf.some(d=>d.id===row.doc_id))return
    edition=await ctx.get('/api/bilingual/edition/'+row.doc_id)
    if(box.open)translateLink()
  }).catch(()=>{if(box.open)feedback(side,'暂时无法定位双语版，仍可查看原图')})
}

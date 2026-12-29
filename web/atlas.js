import {chooseBoard} from './highlights.js'
import {mountDerivations} from './derivation.js'
import {compareButton,basketBar,matrixURL,capstoneStyles} from './compare_tools.js'

const modes={sim:'仿真配置与基线',formulas:'核心损失与目标方程',cite:'BibTeX 与 IEEE 引用',matrix:'跨文对比矩阵 (Table I)'}
const shortModes={sim:'仿真与基线',formulas:'损失与方程',cite:'引用库',matrix:'对比矩阵'}
const headers={carrier_and_bw:'载频与带宽',antenna_and_orbit:'阵列与轨道',channel_and_dataset:'信道与数据集',
  mobility_and_snr:'移动性与信噪比',baselines:'对比基线',scale_and_hardware:'规模与硬件'}
const keys=Object.keys(headers)
const norm=s=>String(s).normalize('NFKC').toLowerCase().replace(/[\s‐‑–—_-]+/gu,'')
const text=(ctx,id)=>ctx.byId[id].title_zh
const url=(id,page)=>'#/reader?id='+id+(page?'&page='+page:'')
const label=(ctx,id)=>`<a class="at-title" href="${url(id)}">${ctx.esc(text(ctx,id))}</a>`
const source=(ctx,r,p,title='原文核对')=>`<button data-at-page="${p}" title="${ctx.esc(title)}" data-doc="${r.id}" data-jump="${p}">p.${p}${ctx.icon('arrow-up-right',12)}</button>`
const refs=(ctx,r,pages)=>pages.map(p=>source(ctx,r,p)).join('')

function cell(ctx,r,key){
  const setup=r.sim_setup, pages=setup.evidence_pages[key], value=setup[key]
  if(key==='baselines'){
    return value.map((b,i)=>pages[i].length?
      `<span class="at-chip">${ctx.esc(b)} ${refs(ctx,r,pages[i])}</span>`:
      `<span class="at-missing">${ctx.esc(b)}</span>`).join(' ')
  }
  return pages.length?ctx.esc(value)+' '+refs(ctx,r,pages):`<span class="at-missing">${ctx.esc(value)}</span>`
}

function setupTable(ctx,rows){
  return `<div class="at-scroll" tabindex="0" aria-label="仿真配置横查，表内可横向滚动"><table class="at-table">
    <colgroup>${[18,12,11,16,13,16,14].map(w=>`<col style="width:${w}%">`).join('')}</colgroup>
    <thead><tr><th scope="col">文献与任务</th>${keys.map(k=>`<th scope="col">${headers[k]}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r=>{
      const s=r.sim_setup
      return `<tr data-at-id="${r.id}"><th scope="row"><small>${ctx.esc(r.task_category)}</small>${label(ctx,r.id)}
        <div class="at-proof">${source(ctx,r,s.evidence_page,s.evidence_label)} ${ctx.esc(s.evidence_label.replace(/, p\.\d+$/,''))}</div>${compareButton(ctx,r.id)}</th>
        ${keys.map(k=>`<td>${cell(ctx,r,k)}</td>`).join('')}</tr>`
    }).join('')}</tbody></table></div>`
}

export function quickSetup(ctx,id){
  const r=ctx.atlasById[id],s=r.sim_setup
  const jump=p=>`<button class="rd-page" data-page="${p}" data-ref="${ctx.esc(s.evidence_label)}">p.${p} ${ctx.icon('arrow-up-right',12)}</button>`
  return `<section class="rd-block at-quick"><header><h3>实验配置与对比基线</h3>${jump(s.evidence_page)}</header>
    <dl>${[...keys.slice(0,3),'baselines'].map(k=>`<dt>${headers[k]}</dt><dd>${k==='baselines'?s.baselines.map(b=>`<span>${ctx.esc(b)}</span>`).join(' '):ctx.esc(s[k])}</dd>`).join('')}</dl>
    <a href="#/library?tab=atlas&q=${r.citation.bibtex_key}">查看图鉴与逐项出处 ${ctx.icon('arrow-up-right',13)}</a></section>`
}

function copyBtn(ctx,type,title){
  return `<button type="button" data-at-copy="${type}">${ctx.icon('copy',14)}复制 ${title}</button>`
}
function formulaCard(ctx,r,f,index){
  return `<article class="at-formula" data-at-id="${r.id}" data-at-index="${index}">
    <header><span>${f.kind}</span><h3>${ctx.esc(f.title)}</h3></header>
    <div class="at-display" tabindex="0" aria-label="公式，长式可左右滚动">${ctx.math(f.latex,true)}</div>
    <p>${ctx.rich(f.usage_note)}</p>
    ${label(ctx,r.id)}
    <footer>${copyBtn(ctx,'latex','LaTeX 源码')}<button data-at-pin>${ctx.icon('pin',14)}钉入专题</button>
    <span>原文 ${source(ctx,r,f.page)}</span></footer></article>`
}
function citationCard(ctx,r,modal=false){
  const c=r.citation
  const code=c.bibtex.split('\n').map(line=>{
    const match=line.match(/^(\s+\w+|@\w+)(.*)$/)
    return match?`<b>${ctx.esc(match[1])}</b>${ctx.esc(match[2])}`:ctx.esc(line)
  }).join('\n')
  return `<article class="at-citation" data-at-id="${r.id}">
    <div><small>${ctx.esc(c.bibtex_key)}</small>${modal?'':label(ctx,r.id)}
      <p>${ctx.esc(c.ieee_text)}</p><footer>${copyBtn(ctx,'ieee','IEEE 引用')}${copyBtn(ctx,'bib','BibTeX')}</footer>
    </div><pre tabindex="0"><code>${code}</code></pre></article>`
}

function action(ctx,e){
  const btn=e.target.closest('[data-at-copy],[data-at-pin]')
  if(!btn)return
  const card=btn.closest('[data-at-id]'),r=ctx.atlasById[card.dataset.atId]
  const index=Number(card.dataset.atIndex),f=r.formulas[index]
  switch(btn.dataset.atCopy){
    case 'ieee':return ctx.copy(r.citation.ieee_text)
    case 'bib':return ctx.copy(r.citation.bibtex)
    case 'latex':return ctx.copy(f.latex)
  }
  const anchor=f.guide_index==null?{atlas_index:index}:{guide_index:f.guide_index}
  chooseBoard(ctx,{kind:'equation',doc_id:r.id,label:f.title,latex:f.latex,page:f.page,
    section:'仿真与公式图鉴 · '+f.kind,...anchor},f.title)
}

export function showCitation(ctx,id){
  const body=ctx.modal('引用 / BibTeX · 主版本',citationCard(ctx,ctx.atlasById[id],true),'at-dialog')
  body.onclick=e=>action(ctx,e)
}

function report(ctx,rows){
  const clean=v=>String(v).replace(/\|/g,'\\|').replace(/\n/g,' ')
  const line=values=>'| '+values.map(clean).join(' | ')+' |'
  const cite=(value,pages)=>value+(pages.length?' ('+pages.map(p=>'p.'+p).join(', ')+')':'')
  const titles=['文献','任务','数据源',...Object.values(headers),'设置出处']
  return ['# 仿真配置与对比基线','',`共 ${rows.length} 份文献，页码按本地原文件从 1 起算。`,'',
    line(titles),line(titles.map(()=>'---')),...rows.map(r=>{
      const s=r.sim_setup
      return line([text(ctx,r.id)+' ['+r.citation.bibtex_key+']',r.task_category,r.dataset_tags.join('、'),
        ...keys.map(k=>k==='baselines'?s.baselines.map((b,i)=>cite(b,s.evidence_pages[k][i])).join('、'):cite(s[k],s.evidence_pages[k])),
        s.evidence_label])
    }),'','## 引用文献','',...rows.map(r=>'['+r.citation.bibtex_key+'] '+r.citation.ieee_text+'\n')].join('\n')
}

export function atlasView(root,ctx,params,domains){
  const {atlas,icon,esc,byId}=ctx
  const tags=[...new Set(atlas.flatMap(r=>r.dataset_tags))]
  const tasks=[...new Set(atlas.map(r=>r.task_category))]
  let mode=Object.hasOwn(modes,params.mode)?params.mode:'sim',rows=[]
  const select=(id,label,values)=>`<select aria-label="${label}" data-at-filter="${id}"><option value="">${label}</option>
    ${values.map(v=>`<option value="${esc(v)}">${esc(domains[v]||v)}</option>`).join('')}</select>`
  root.innerHTML=`<section class="atlas">
    <div class="at-tools">
      <label>${icon('search',16)}<input type="search" data-at-query aria-label="图鉴检索" placeholder="检索载频、基线、公式、引用键…"></label>
      ${select('domain','全部领域',Object.keys(domains))}${select('task','全部细分任务',tasks)}${select('tag','全部信道与数据集',tags)}
      <button data-at-clear>重置</button>
    </div>
    <div class="at-bar"><div class="at-modes">${Object.entries(modes).map(([k,label])=>`<button data-at-mode="${k}" aria-label="${label}" data-short="${shortModes[k]}">${label}</button>`).join('')}</div>
      <span aria-live="polite" class="at-count"></span>
      <div class="at-exports"><button class="btn" data-at-export="bib">${icon('download',15)}导出 BibTeX (.bib)</button>
      <button class="btn" data-at-export="md">${icon('download',15)}导出仿真表 (.md)</button></div>
    </div><div class="mx-basket" aria-live="polite">${basketBar(ctx)}</div><div class="at-results"></div></section>`
  const el=root.querySelector('.atlas'),result=el.querySelector('.at-results')
  const query=el.querySelector('[data-at-query]'),filters=[...el.querySelectorAll('select')]
  const index=new Map(atlas.map(r=>[r,norm([text(ctx,r.id),byId[r.id].title_en,r.task_category,...r.dataset_tags,
    ...keys.map(k=>r.sim_setup[k]),r.citation.bibtex_key,r.citation.ieee_text,...r.formulas.map(f=>f.title)])]))
  query.value=params.q||''
  for(const f of filters)f.value=params[f.dataset.atFilter]||''
  function draw(){
    const matrix=mode==='matrix'
    el.classList.toggle('at-matrix',matrix)
    for(const b of el.querySelectorAll('[data-at-mode]'))b.setAttribute('aria-pressed',String(b.dataset.atMode===mode))
    if(matrix){
      result.innerHTML='<p class="boot">正在载入对比矩阵…</p>'
      Promise.all([import('./comparison_matrix.js'),capstoneStyles(),ctx.get('/api/comparison/presets')])
        .then(([mod,,meta])=>{if(el.isConnected)mod.comparisonMatrix(ctx,el,meta,params)})
        .catch(e=>{result.textContent=e.message})
      return
    }
    const [domain,task,tag]=filters.map(f=>f.value),q=norm(query.value)
    rows=atlas.filter(r=>(!domain||byId[r.id].domain===domain)&&(!task||r.task_category===task)&&
      (!tag||r.dataset_tags.includes(tag))&&index.get(r).includes(q))
    const items=rows.flatMap(r=>r.formulas.map((f,i)=>({r,f,i})))
    el.querySelector('.at-count').textContent=rows.length+' 份文献'+(mode==='formulas'?' · '+items.length+' 式':'')
    for(const b of el.querySelectorAll('[data-at-export]'))b.disabled=!rows.length
    if(!rows.length)result.innerHTML='<p class="at-empty">未找到符合这些条件的文献。<button data-at-clear>清除筛选</button></p>'
    else if(mode==='sim')result.innerHTML=setupTable(ctx,rows)
    else if(mode==='formulas')result.innerHTML=`<div class="at-grid">${items.map(({r,f,i})=>formulaCard(ctx,r,f,i)).join('')}</div>`
    else result.innerHTML=rows.map(r=>citationCard(ctx,r)).join('')
    if(mode==='formulas')mountDerivations(ctx,result,'atlas')
    const args=new URLSearchParams({tab:'atlas'})
    if(mode!=='sim')args.set('mode',mode)
    if(query.value)args.set('q',query.value)
    for(const f of filters)if(f.value)args.set(f.dataset.atFilter,f.value)
    history.replaceState(null,'','#/library?'+args)
  }
  query.oninput=draw
  for(const f of filters)f.onchange=draw
  el.onclick=e=>{
    const btn=e.target.closest('button')
    if(!btn)return
    const d=btn.dataset
    if(d.atMode==='matrix'){if(mode!=='matrix')location.hash=matrixURL}
    else if(d.atMode && mode==='matrix')ctx.go('library',{tab:'atlas',mode:d.atMode})
    else if(d.atMode){mode=d.atMode;draw()}
    else if('atClear' in d){query.value='';for(const f of filters)f.value='';draw()}
    else if(d.atExport==='bib')ctx.download('references-'+rows.length+'.bib',rows.map(r=>r.citation.bibtex).join('\n\n')+'\n')
    else if(d.atExport==='md')ctx.download('仿真对照表-'+rows.length+'.md',report(ctx,rows))
    else action(ctx,e)
  }
  draw()
}

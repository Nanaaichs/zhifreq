import {basket,setBasket,boardDocs,matrixURL} from './compare_tools.js'

const initial=['positioning','signal_io','architecture_scale','sync_impairments','pilots_snr','blind_spots']
const labels={positioning:'研究定位',signal_io:'信号表征',architecture_scale:'架构与规模',radio_channel:'载频与信道',
  sync_impairments:'同步假设',pilots_snr:'导频与信噪比',baselines_metrics:'基线与损失',blind_spots:'核心盲区'}
const segments=['WFM 与接收机','NTN 同步接入','ISAC 感知']
const paperName=(ctx,id)=>ctx.lineage_map.nodes[id].short_title_zh
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i])

function pickPapers(ctx,ids,limit,apply){
  const {esc,icon}=ctx
  const selected=new Set(ids)
  const body=ctx.modal('增删对比文献',`<label class="mx-search">${icon('search',16)}
    <input type="search" aria-label="筛选文献" placeholder="检索题名、简称、团队或引用键"></label>
    <div class="mx-options"></div>
    <footer><span role="status"></span><button class="btn" data-clear>清空选择</button>
    <button class="btn primary" data-apply>确认选文</button></footer>`,'mx-picker')
  const list=body.querySelector('.mx-options'),query=body.querySelector('input'),ok=body.querySelector('[data-apply]')
  const entries=ctx.catalog.map(d=>({d,haystack:[paperName(ctx,d.id),d.title_zh,d.title_en,d.team_label,ctx.atlasById[d.id].citation.bibtex_key].join(' ').toLowerCase()}))
  function show(){
    list.innerHTML=entries.filter(r=>r.haystack.includes(query.value.toLowerCase().trim())).map(({d})=>
      `<label><input type="checkbox" value="${d.id}" ${selected.has(d.id)?'checked':''}>
      <span>${esc(d.title_zh)}<small>${esc(d.team_label)} · ${d.year}　${esc(d.title_en)}</small></span></label>`).join('')||'<p>没有匹配文献</p>'
    count()
  }
  function count(){
    ok.disabled=selected.size<2||selected.size>limit
    body.querySelector('[role=status]').textContent=`已选 ${selected.size} / ${limit} 篇 · 至少选 2 篇`
    for(const c of list.querySelectorAll('input'))c.disabled=selected.size>=limit&&!c.checked
  }
  list.onchange=e=>{const c=e.target;c.checked?selected.add(c.value):selected.delete(c.value);count()}
  query.oninput=show
  body.querySelector('[data-clear]').onclick=()=>{selected.clear();show()}
  ok.onclick=()=>{ctx.closeModal();apply([...selected])}
  show();query.focus()
}

function preview(ctx,out){
  const {esc,icon}=ctx
  const body=ctx.modal('IEEE Table I · 出版源码',`<div class="mx-codebar">
      <div>${out.rows.length} 篇文献　/　${out.dimensions.length} 个维度　/　XeLaTeX + BibTeX</div>
      <button class="btn" data-dl="latex">${icon('download',14)}下载 .tex</button>
      <button class="btn primary" data-clip="latex">${icon('copy',14)}一键复制 Table I LaTeX</button></div>
    <details open><summary>导言区宏包与中英文字体 <button data-clip="preamble">复制导言区</button></summary>
      <pre data-pre>${esc(out.preamble)}</pre></details>
    <div class="mx-sources">
      <section><header><strong>双栏跨栏表</strong><small>按宽度与行高自动分表</small></header><pre data-source="latex" tabindex="0">${esc(out.latex)}</pre></section>
      <section><header><strong>配套 BibTeX</strong><button data-clip="bibtex">${icon('copy',13)}复制 .bib</button>
        <button data-dl="bibtex">${icon('download',13)}下载 .bib</button></header><pre data-source="bibtex" tabindex="0">${esc(out.bibtex)}</pre></section>
    </div>`,'mx-code')
  body.onclick=async e=>{
    const b=e.target.closest('button')
    if(!b)return
    e.preventDefault()
    if(b.dataset.dl)return ctx.download(b.dataset.dl==='latex'?'table-i.tex':'references.bib',out[b.dataset.dl])
    const key=b.dataset.clip,html=b.innerHTML
    try{await navigator.clipboard.writeText(out[key]);b.textContent='已复制'}
    catch{b.textContent='请选中源码复制'}
    setTimeout(()=>{b.innerHTML=html},1400)
  }
}

function table(ctx,out){
  const {esc,rich,icon}=ctx
  const {rows,dimensions:dims}=out,papers=out.orientation==='papers_rows'
  const paper=r=>{
    const doc=ctx.byId[r.doc_id]
    return `<a href="#/reader?id=${r.doc_id}" title="${esc(r.title)}">${esc(r.short_title)}</a>
      <small>${esc(doc.first_author)} · ${r.year}</small>`
  }
  const cell=(r,d)=>{
    const c=r.cells[d.key],key=r.doc_id+':'+d.key
    const refs=c.pages.map(p=>`<button title="${esc(c.sources.filter(s=>s.page===p).map(s=>s.label).join(' · '))}"
      data-doc="${r.doc_id}" data-jump="${p}">p.${p}${icon('arrow-up-right',11)}</button>`).join('')
    return `<td data-cell="${key}" class="${c.overridden?'mx-changed':''}">
      <div class="mx-value">${rich(c.text)}</div>
      <footer>${c.overridden?'<b>已精简</b>':''}${refs}<button data-rewrite>${icon('pen',12)}精简/改写</button>
      ${c.overridden?'<button data-revert>恢复原文聚合</button>':''}</footer></td>`
  }
  const cols=papers?dims:rows,lines=papers?rows:dims
  return `<table class="mx-grid" style="min-width:${176+cols.length*214}px">
    <colgroup><col style="width:176px">${cols.map(()=>'<col>').join('')}</colgroup>
    <thead><tr><th scope="col">${papers?'对比文献':'研究维度'}</th>${cols.map(v=>`<th scope="col">${papers?v.label:paper(v)}</th>`).join('')}</tr></thead>
    <tbody>${lines.map((r,i)=>`<tr><th scope="row"><em>${String(i+1).padStart(2,'0')}</em>${papers?paper(r):r.label}</th>
      ${cols.map(c=>papers?cell(r,c):cell(c,r)).join('')}</tr>`).join('')}</tbody></table>`
}

export function comparisonMatrix(ctx,atlas,{presets,dimensions,limits},params){
  const {icon,esc,cache,state}=ctx
  const root=atlas.querySelector('.at-results'),bar=atlas.querySelector('.at-bar')
  if(ctx.catalog.length<2){
    root.innerHTML='<div class="boot">至少入库 2 篇文献即可开启横向对比矩阵</div>'
    return
  }
  const original=state.boards.find(b=>b.id===params.board)
  const requested=original?boardDocs(ctx,original):basket(ctx)
  const max=limits.max_papers
  let ids=requested.length>=2?requested.slice(0,max):presets[0].doc_ids.slice()
  let source=original?.id||'',custom='',keys=initial.slice(),orientation='papers_rows'
  let output=null,version=0,editing=null
  const drafts=cache.get('comparisonEdits')
  let overrides=drafts&&typeof drafts==='object'&&!Array.isArray(drafts)?drafts:{}
  const byKey=new Map(dimensions.map(d=>[d.key,d.label]))
  bar.insertAdjacentHTML('beforeend',`<div class="mx-actions">
    <button data-mx-write class="btn">${icon('pen',14)}送入精写台 · Related Work</button>
    <button data-mx-md class="btn">${icon('download',14)}下载 Markdown</button>
    <button data-mx-tex class="btn primary">${icon('file',14)}预览 / 复制 IEEE Table I</button></div>`)
  root.innerHTML=`<section class="mx-setup">
    <div class="mx-top">
      <div class="mx-presets">${presets.map((p,i)=>`<button data-preset="${esc(p.id)}" title="${esc(p.title)}">${ctx.pack.scope?esc(p.title):segments[i]} <b>${p.doc_ids.length}</b></button>`).join('')}</div>
      <label class="mx-caption">表题<input data-mx-title maxlength="160" aria-label="自定义表题"></label>
      <select data-mx-board aria-label="从专题导入"><option value="">从专题导入</option>
        ${state.boards.map(b=>{const n=boardDocs(ctx,b).length;return `<option value="${esc(b.id)}" ${n<2?'disabled':''}>${esc(b.title)}（${n} 篇）</option>`}).join('')}
      </select><button class="btn" data-mx-pick>${icon('plus',15)}增删文献</button>
    </div>
    <div class="mx-chips" aria-label="已选论文"></div>
    <div class="mx-controls">
      <div class="mx-dims">${dimensions.map(d=>`<label title="${esc(d.label)}"><input type="checkbox" data-col="${d.key}">${labels[d.key]}</label>`).join('')}
        <button data-mx-all>全选 8 项</button></div>
      <div class="mx-turn"><button data-orient="papers_rows" title="文献为行 × 维度为列">文献为行</button>
        <button data-orient="dims_rows" title="维度为行 × 文献为列">维度为行</button></div>
    </div></section>
    <div class="mx-info"><span></span><small>页码可回查原文，改写仅保存在此浏览器</small></div>
    <div class="mx-scroll" tabindex="0" aria-label="跨文对比矩阵"></div>`
  const $=s=>root.querySelector(s),grid=$('.mx-scroll'),title=$('[data-mx-title]'),board=$('[data-mx-board]')
  function buttons(){
    for(const b of bar.querySelectorAll('.mx-actions button'))b.disabled=!output||!!editing
  }
  function controls(){
    const selected=presets.find(p=>same(p.doc_ids,ids))
    title.value=custom||(source?state.boards.find(b=>b.id===source)?.title:null)||selected?.title||'跨论文横向对比'
    board.value=source
    for(const b of root.querySelectorAll('[data-preset]'))b.setAttribute('aria-pressed',String(b.dataset.preset===selected?.id))
    for(const b of root.querySelectorAll('[data-orient]'))b.setAttribute('aria-pressed',String(b.dataset.orient===orientation))
    for(const b of root.querySelectorAll('[data-col]'))b.checked=keys.includes(b.dataset.col)
    $('[data-mx-all]').disabled=keys.length===dimensions.length
    $('.mx-chips').innerHTML=ids.map((id,i)=>{
      const name=esc(paperName(ctx,id))
      return `<span class="mx-chip" data-paper="${id}" title="${esc(ctx.byId[id].title_zh)}">
        <em>${String(i+1).padStart(2,'0')}</em>${name}
        <span><button data-shift="-1" aria-label="左移 ${name}" ${i?'':'disabled'}>${icon('chevron-left',14)}</button>
        <button data-shift="1" aria-label="右移 ${name}" ${i===ids.length-1?'disabled':''}>${icon('chevron-right',14)}</button>
        <button data-shift="0" aria-label="移除 ${name}" ${ids.length<=2?'disabled':''}>${icon('x',13)}</button></span></span>`
    }).join('')
    $('.mx-info span').innerHTML=`<b>${ids.length}</b> 篇文献　×　<b>${keys.length}</b> 个维度`
  }
  function payload(edits=overrides){
    const active=Object.fromEntries(Object.entries(edits).filter(([k,v])=>{
      const [doc,col]=k.split(':')
      return ids.includes(doc)&&keys.includes(col)&&k===doc+':'+col&&typeof v==='string'
    }))
    return {doc_ids:ids,columns:keys,orientation,title:title.value.trim()||'跨论文横向对比',cell_overrides:active,format:'bundle'}
  }

  async function update(next=overrides,reset=false){
    const turn=++version,old=output
    output=null
    buttons()
    grid.setAttribute('aria-busy','true')
    const req=payload(next)
    try{
      const data=await ctx.post('comparison/export',req)
      if(turn!==version||!root.isConnected)return
      output=data
      if(next!==overrides){
        overrides=next
        if(!cache.set('comparisonEdits',next))ctx.toast('浏览器存储空间不足，改写仅在当前矩阵中有效')
      }
      const {scrollTop,scrollLeft}=grid
      grid.innerHTML=table(ctx,data)
      grid.scrollTop=reset?0:scrollTop;grid.scrollLeft=reset?0:scrollLeft
      editing=null
    }catch(e){
      if(turn!==version)return
      if(editing){
        output=old
        editing.querySelector('[role=alert]').textContent=e.message
        editing.querySelector('[type=submit]').disabled=false
      }else{
        grid.innerHTML=`<div class="mx-failure">${esc(e.message)} <button data-retry>重试</button></div>`
      }
    }finally{
      if(turn===version){grid.removeAttribute('aria-busy');buttons()}
    }
  }
  function refresh(reset=false){
    controls()
    update(overrides,reset)
  }
  function setPapers(next,b){
    ids=next.slice(0,max)
    source=b?.id||''
    custom=''
    setBasket(ctx,ids)
    history.replaceState(null,'',matrixURL+(source?'&board='+encodeURIComponent(source):''))
    refresh(true)
    if(next.length>max)ctx.toast(`专题共有 ${next.length} 篇库内文献，已按顺序选入前 ${max} 篇，可在增删文献中调整`)
  }
  function change(td,text){
    const next={...overrides}
    if(text)next[td.dataset.cell]=text
    else delete next[td.dataset.cell]
    update(next)
  }
  function edit(td){
    if(!output||editing)return
    const [id,k]=td.dataset.cell.split(':')
    const value=output.rows.find(r=>r.doc_id===id).cells[k].text
    editing=document.createElement('form')
    editing.className='mx-edit'
    editing.innerHTML=`<label>${esc(paperName(ctx,id))} · ${byKey.get(k)}
        <textarea rows="5" maxlength="${limits.cell}" required>${esc(value)}</textarea></label>
        <div class="mx-live"></div><small role="alert"></small>
        <footer><span></span><button type="button">取消</button><button type="submit" class="btn primary">保存改写</button></footer>`
    td.append(editing)
    const field=editing.querySelector('textarea'),save=editing.querySelector('[type=submit]')
    const close=()=>{editing.remove();editing=null;buttons();td.querySelector('[data-rewrite]').focus()}
    editing.oninput=()=>{
      const s=field.value
      editing.querySelector('footer span').textContent=s.length+'/'+limits.cell
      editing.querySelector('.mx-live').innerHTML=ctx.rich(s)
      const bad=/[\x00-\x1f\x7f]/.test(s)
      editing.querySelector('[role=alert]').textContent=bad?'请使用单行文字，数学式用 $…$ 包围。':''
      save.disabled=bad||!s.trim()||s.length>limits.cell
    }
    editing.oninput()
    editing.onsubmit=e=>{e.preventDefault();if(!save.disabled){save.disabled=true;change(td,field.value.trim())}}
    editing.querySelector('[type=button]').onclick=()=>{if(output)close()}
    field.onkeydown=e=>{if(e.key==='Escape'&&output)close()}
    buttons()
    field.focus();field.select()
  }
  function blocked(){
    if(!editing)return false
    editing.querySelector('textarea').focus()
    ctx.toast('请先保存或取消当前改写')
    return true
  }
  title.oninput=()=>{custom=title.value}
  board.onchange=()=>{
    const b=state.boards.find(t=>t.id===board.value)
    if(!b||blocked()){board.value=source;return}
    setPapers(boardDocs(ctx,b),b)
  }
  $('.mx-dims').onchange=e=>{
    if(blocked()){e.target.checked=!e.target.checked;return}
    const cols=[...root.querySelectorAll('[data-col]:checked')].map(b=>b.dataset.col)
    if(!cols.length){e.target.checked=true;return ctx.toast('至少保留一个对比维度')}
    keys=cols;refresh()
  }
  bar.querySelector('.mx-actions').onclick=async e=>{
    const b=e.target.closest('button')
    if(!b||!output)return
    if(output.title!==payload().title){await update();if(!output||!root.isConnected)return}
    if('mxTex' in b.dataset)preview(ctx,output)
    if('mxMd' in b.dataset)ctx.download('文献横向对比-'+ids.length+'篇.md',output.markdown)
    if('mxWrite' in b.dataset)ctx.go('library',{tab:'writing',mode:'related_work',docs:ids.join(',')})
  }
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.closest('.mx-edit'))return
    const d=b.dataset
    if(blocked())return
    if(d.preset)setPapers(presets.find(p=>p.id===d.preset).doc_ids)
    if('mxPick' in d)pickPapers(ctx,ids,max,setPapers)
    if('mxAll' in d){keys=dimensions.map(v=>v.key);refresh()}
    if(d.orient){orientation=d.orient;refresh(true)}
    if('shift' in d){
      const next=ids.slice(),pos=ids.indexOf(b.closest('.mx-chip').dataset.paper)
      const [id]=next.splice(pos,1)
      if(+d.shift)next.splice(pos+Number(d.shift),0,id)
      ids=next;setBasket(ctx,ids);source=''
      history.replaceState(null,'',matrixURL)
      refresh()
    }
    if('rewrite' in d)edit(b.closest('td'))
    if('revert' in d)change(b.closest('td'))
    if('retry' in d)refresh()
  }
  if(original&&requested.length>=2)setPapers(requested,original)
  else{
    source=''
    refresh()
    if(params.board)ctx.toast('该专题可用的库内文献不足两篇，已打开默认对比')
  }
}

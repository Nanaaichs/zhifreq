import {derivationBody,ensureDerivationStyles} from './derivation.js'

const kinds={text:'正文摘录',figure:'论文原图',equation:'核心公式'}
const serial=n=>String(n).padStart(2,'0')

function evidence(ctx,c,i,ref){
  const {esc,icon,math,rich}=ctx
  let content
  if(c.kind==='figure'){
    content=`<button data-enlarge title="点击查看原尺寸"><img src="${esc(c.fig_path)}" alt="${esc(c.caption)}"></button>`
  }else if(c.kind==='equation'){
    const d=c.derivation
    content=`<div class="mt-equation">${math(c.latex,true)}</div>`
    if(d){
      const alias=c.latex!==d.target_latex
      content+=`<details class="dv-panel mt-derivation" open><summary>推导与量纲验算 · ${esc(d.target_label)}
        <small>${d.preset?'预置标杆':'本地推导'}</small></summary>
        ${alias?`<div class="dv-alias">对应推导目标 ${math(d.target_latex)}</div>`:''}
        ${derivationBody(d)}</details>`
    }
  }else{
    const paragraphs=[['en_md','英文原段'],['zh_md','中文精译']].filter(([key])=>c[key])
    content=`<blockquote class="mt-${c.color}">${rich(c.quote)}</blockquote>
      <div class="mt-pair">${paragraphs.map(([key,label])=>`<div><h4>${label}</h4><p lang="${key.slice(0,2)}">${rich(c[key])}</p></div>`).join('')}</div>`
  }
  const note=(title,text)=>text?`<div><h4>${title}</h4><p>${rich(text)}</p></div>`:''
  return `<article class="mt-sheet" data-evidence="${c.kind}">
    <div class="mt-main"><span class="mt-kicker">${serial(i+1)}　/　${kinds[c.kind]}</span>
      <h2>${rich(c.caption||c.label||c.color_label)}</h2>${content}</div>
    <aside><header><span>来源 [${c.ref}]</span>
      <button data-doc="${esc(c.doc_id)}" data-jump="${c.page}">原文 p.${c.page} ${icon('arrow-up-right',14)}</button></header>
      <h3>${esc(ref.title)}</h3><small>${esc([ref.team,ref.year,c.section].filter(Boolean).join(' · '))}</small>
      <div class="mt-remark"><h4>${icon('pen',14)} 跨文眉批</h4><p>${rich(c.remark||'尚未填写眉批')}</p></div>
      ${note('行内批注',c.comment)}${note('同步假设',c.synchronization)}${note('信道与导频条件',c.channel_and_pilots)}
    </aside></article>`
}

function summary(ctx,matrix){
  const {esc,rich}=ctx
  return `<section class="mt-appendix" data-appendix="matrix"><span class="mt-kicker">附录　/　${matrix.rows.length} 篇库内文献</span>
    <h2>横向对比简表</h2><div class="mt-scroll"><table class="mx-grid"><thead><tr><th>文献</th>
    ${matrix.dimensions.map(d=>`<th>${esc(d.label)}</th>`).join('')}</tr></thead>
    <tbody>${matrix.rows.map(r=>`<tr><th scope="row">${esc(r.short_title)}</th>
      ${matrix.dimensions.map(d=>`<td>${rich(r.cells[d.key].text)}<footer>${r.cells[d.key].pages.map(p=>
        `<button data-doc="${r.doc_id}" data-jump="${p}">p.${p} ↗</button>`).join('')}</footer></td>`).join('')}</tr>`).join('')}
    </tbody></table></div></section>`
}

function references(ctx,refs){
  return `<section class="mt-appendix" data-appendix="refs"><span class="mt-kicker">附录　/　按首次引用排序</span>
    <h2>IEEE 参考文献</h2>${refs.map((r,i)=>`<p><b>[${i+1}]</b> ${ctx.esc(r.ieee_text)}</p>`).join('')}</section>`
}

export async function discuss(ctx,board,format){
  const {esc,icon}=ctx
  const opts={include_matrix:true,include_derivations:true}
  async function request(kind){
    // Highlighted quotes are resolved against the last committed reading state.
    await ctx.flushNotes()
    const body={board_id:board.id,board,format:kind,...opts}
    if(kind==='preview')return ctx.post('pinboard/export',body)
    const res=await ctx.request('/api/pinboard/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    const file=board.title.replace(/[<>:"/\\|?*\n\r]/g,'_')
    ctx.download(kind==='html'?'组会讨论包-'+file+'.html':'专题汇报底稿-'+file+'.md',await res.blob())
  }
  if(format!=='preview')return request(format)
  const win=ctx.modal('组会讨论　/　'+board.title,`<div class="mt-tools">
    <div class="mt-switch"><button data-layout="stage" aria-pressed="true">逐卡大屏讨论</button>
      <button data-layout="all" aria-pressed="false">长卷讲义总览</button></div>
    <label><input data-include="include_derivations" type="checkbox" checked>自动内嵌四维公式推导</label>
    <label><input data-include="include_matrix" type="checkbox" checked>附跨文对比简表</label>
    <button class="btn" data-save-as="md">${icon('file',15)}下载 Markdown 底稿</button>
    <button class="btn primary" data-save-as="html">${icon('download',15)}下载离线 HTML 讲义</button>
    </div><div role="alert" hidden></div><div class="mt-scrollarea" tabindex="0"><p class="boot">正在整理专题证据…</p></div>
    <footer class="mt-nav"><button data-prev>${icon('arrow-left',16)} 上一张</button><span></span>
    <select aria-label="跳转证据卡"></select><button data-next>下一张 ${icon('arrow-right',16)}</button></footer>`,'mt-dialog')
  let data,index=0,version=0,all=false
  const $=s=>win.querySelector(s)
  const dest=$('.mt-scrollarea'),select=$('.mt-nav select'),error=$('[role=alert]')
  const total=()=>data.cards.length+1+Number(!!data.matrix)
  function show(next=index){
    if(!data)return
    index=Math.max(0,Math.min(next,total()-1))
    const cards=data.cards.map((c,i)=>()=>evidence(ctx,c,i,data.references[c.ref-1]))
    if(data.matrix)cards.push(()=>summary(ctx,data.matrix))
    cards.push(()=>references(ctx,data.references))
    $('.mt-nav').hidden=all
    $('[data-prev]').disabled=index===0
    $('[data-next]').disabled=index===cards.length-1
    $('.mt-nav span').textContent=serial(index+1)+' / '+serial(cards.length)
    select.value=index
    dest.classList.toggle('mt-all',all)
    dest.innerHTML=all?`<p class="mt-intro">${ctx.rich(data.intro)}</p>`+cards.map(fn=>fn()).join(''):cards[index]()
    dest.scrollTop=0
    for(const b of win.querySelectorAll('[data-layout]'))b.setAttribute('aria-pressed',String((b.dataset.layout==='all')===all))
  }
  async function load(){
    const turn=++version
    error.hidden=true
    try{
      const next=await request('preview')
      if(turn!==version||!win.isConnected)return
      data=next
      if(data.cards.some(c=>c.derivation))ensureDerivationStyles()
      const labels=data.cards.map((c,i)=>serial(i+1)+' · '+kinds[c.kind]+' · '+(c.caption||c.label||c.color_label))
      if(data.matrix)labels.push('附录 · 横向对比简表')
      labels.push('附录 · IEEE 题录')
      select.innerHTML=labels.map((label,i)=>`<option value="${i}">${esc(label)}</option>`).join('')
      show()
    }catch(e){
      if(turn!==version)return
      error.textContent=e.message;error.hidden=false
      if(!data)dest.innerHTML='<button class="btn" data-retry>重新加载</button>'
    }
  }
  win.onchange=e=>{
    const key=e.target.dataset.include
    if(key){opts[key]=e.target.checked;load()}
    if(e.target===select){show(+select.value);dest.focus()}
  }
  win.onclick=async e=>{
    const b=e.target.closest('button')
    if(!b)return
    const d=b.dataset
    if('prev' in d)show(index-1)
    if('next' in d)show(index+1)
    if('retry' in d)load()
    if(d.layout){all=d.layout==='all';show()}
    if('enlarge' in d){
      const zoom=document.createElement('dialog')
      zoom.className='mt-zoom'
      zoom.append(b.querySelector('img').cloneNode())
      zoom.onclick=()=>zoom.close()
      zoom.onclose=()=>zoom.remove()
      win.append(zoom);zoom.showModal()
    }
    if(d.dv==='copy'){
      const article=b.closest('[data-evidence]')
      const i=all?[...dest.querySelectorAll('article')].indexOf(article):index
      await ctx.copy(data.cards[i].derivation.intuition_code.code_py)
    }
    if(d.saveAs){
      b.disabled=true;error.hidden=true
      try{await request(d.saveAs)}catch(e){error.textContent=e.message;error.hidden=false}
      finally{b.disabled=false}
    }
  }
  const modal=win.parentElement
  const arrows=e=>{
    if(all||!data||e.altKey||e.metaKey||e.ctrlKey||e.target.closest('select,.mt-zoom'))return
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();show(index+(e.key==='ArrowRight'?1:-1))
      dest.focus({preventScroll:true})
    }
  }
  modal.addEventListener('keydown',arrows)
  modal.addEventListener('close',()=>modal.removeEventListener('keydown',arrows),{once:true})
  await load()
}

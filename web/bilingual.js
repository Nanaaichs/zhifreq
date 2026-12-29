import {esc,math,dictionary,sheetBar} from './article.js'
import {symbolStrip,typography,readingControls,floatingFigure} from './reading_tools.js'
import {icon} from './icons.js'
import {highlights,chooseBoard} from './highlights.js'
import {address,available,action,config,runAction,call,withKey,enginePill,harnessProgress,read,terminology,exportsHTML,sourceTag} from './bilingual_workshop.js'
import {mountDerivations} from './derivation.js'
import {handoffButton,handoff,pageViewer,touchPDF} from './mobile_reader.js'

const modes=[['1','沉浸中文','book'],['2','中英对照','columns'],['bilingual','双语全文','glossary'],['3','原版深啃','file'],['4','双文对比','compare']]
const formats={side:'左英右中',stack:'上英下中',zh:'纯享中文'}
const kinds={figure:'图',table:'表',equation:'式',algorithm:'算法'}
const title=s=>[s.number,s.title_zh||s.title_en].filter(Boolean).join('　')
const preview=d=>['uploaded','prepared'].includes(d?.status)&&!!d.sections?.length
const finished=s=>s.status==='completed'||s.preview
const byKey=(el,k)=>el.querySelector('[data-key="'+CSS.escape(k)+'"]')
const button=(act,text,symbol='')=>`<button data-bi="${act}">${symbol?icon(symbol,14):''}${text}</button>`
const mediaNumber=b=>b.eq_num||b.table_num||b.fig_num||b.alg_num
const mediaName=b=>kinds[b.kind]+' '+mediaNumber(b)
const openPage=n=>`<button class="bi-page" data-pdf="${n}" title="核对原文第 ${n} 页">p.${n} ${icon('arrow-up-right',11)}</button>`
export function modeBar(ctx,id,active='',ready=false){
  const external=!ctx.byId[id]
  return `<div class="rd-modes" aria-label="阅读模式">${modes.filter(([k])=>!external||k==='3'||k==='bilingual').map(([k,label,symbol])=>
    `<button data-mode-btn="${k}" class="${k==='bilingual'&&ready?'bi-ready':''}" aria-pressed="${active===k}" title="${label} · Alt + ${k==='bilingual'?'5':k}" aria-keyshortcuts="Alt+${k==='bilingual'?'5':k}">${icon(symbol,15)}${label}</button>`).join('')}</div>`
}

// Match text before escaping. Never scan the generated KaTeX DOM, or interpret
// arbitrary Markdown/HTML from a model as an action.
const token=/\$(?!\$)((?:\\.|[^$\\])+?)\$|\[\^(\d+)\]|\[(\d+)\](?:\s*[-–—]\s*\[(\d+)\])?|(?:Fig(?:ure)?s?\.?|图)\s*(\d+[a-z]?)|(?:Table|表)\s*([IVXLCDM]+|\d+)(?![a-z])|(?:Eq(?:uation)?\.?\s*|式\s*)?[（(](\d+[a-z]?)[）)]/gi
function renderText(text,mark=esc){
  text=String(text??'')
  let out='',pos=0
  for(const m of text.matchAll(token)){
    out+=mark(text.slice(pos,m.index))
    const [raw,tex,foot,ref,end,fig,table,eq]=m
    if(tex)out+=math(tex)
    else if(foot)out+=`<sup><button class="bi-ref" data-ref="foot:${foot}" aria-label="脚注 ${foot}">${foot}</button></sup>`
    else{
      const target=ref?'ref:'+ref+(end?'-'+end:''):fig?'figure:'+parseInt(fig):table?'table:'+table.toUpperCase():'equation:'+eq
      out+=`<button class="bi-ref" data-ref="${esc(target)}">${esc(raw)}</button>`
    }
    pos=m.index+raw.length
  }
  return out+mark(text.slice(pos))
}
const pair=(en,zh,attrs='',cls='',mark=esc)=>`<div class="bi-pair ${cls}">
  <p class="bi-en" lang="en">${renderText(en)}</p><p class="bi-zh" lang="zh" ${attrs}>${renderText(zh,mark)}</p>
  <button class="bi-reveal" data-bi="reveal" aria-expanded="false">原文</button></div>`

function tableMarkup(b,lang){
  if(b.render_mode==='crop_fallback')return ''
  const html=(en,zh,tag)=>`<${tag}>${lang!=='zh'?`<span lang="en">${renderText(en)}</span>`:''}${lang!=='en'&&(lang!=='both'||zh!==en)?`<span lang="zh">${renderText(zh)}</span>`:''}</${tag}>`
  const row=(en,zh,tag)=>en.map((c,i)=>html(c,zh?.[i],tag)).join('')
  return `<div class="bi-wide"><table class="bi-booktabs" data-language="${lang}"><thead><tr>${row(b.headers_en,b.headers_zh,'th')}</tr></thead><tbody>${b.rows_en.map((en,i)=>{
    const group=b.groups?.find(g=>g.start===i)
    return (group?`<tr class="bi-group"><td colspan="${en.length}">${esc(lang==='both'?group.en+' · '+group.zh:group[lang])}</td></tr>`:'')+
      `<tr class="${b.bold_rows?.includes(i)?'bi-bold':''}">${row(en,b.rows_zh?.[i],'td')}</tr>`
  }).join('')}</tbody></table></div>`
}

function mediaMarkup(b){
  const {kind,crop_url:crop,render_mode:mode}=b
  const fallback=mode==='crop_fallback'
  const image=(url,alt)=>`<button class="art-zoom"><img src="${esc(url)}" alt="${esc(alt)}"><span>${icon('zoom-in',15)}</span></button>`
  const label=mediaName(b)
  let out=''
  if(kind==='figure')return (b.img_url?image(b.img_url,label+' · '+(b.caption_zh||b.caption_en)):'')+pair(b.caption_en,b.caption_zh,'','bi-caption')
  if(kind==='equation'){
    if(!fallback)out=`<div class="bi-equation"><div>${math(b.latex,true)}</div><span>${b.numbered===false?'':'('+esc(b.eq_num)+')'}</span></div>`
  }else if(kind==='table'){
    out=pair(b.caption_en,b.caption_zh,'','bi-caption')
    if(!fallback)out+=`<div class="bi-table-body">${tableMarkup(b,b.headers_zh?.length?'zh':'en')}</div>`
    if(b.notes_en)out+=pair(b.notes_en,b.notes_zh,'','bi-caption')
  }else{
    out=pair(b.title_en,b.title_zh,'','bi-caption')
    if(!fallback)out+=`<ol class="bi-code">${b.lines.map(l=>`<li><b>${esc(l.line_no)}</b><div>${renderText(l.code_md)}
      ${l.comment_en?pair(l.comment_en,l.comment_zh,'','bi-caption'):''}</div></li>`).join('')}</ol>`
  }
  if(!crop)return out
  const img=image(crop,label+' · 原版切片')
  return out+(fallback?img:`<div class="bi-crop" hidden>${img}</div>`)
}

function blockHTML(b,s,num,mark,symbols){
  const media=Object.hasOwn(kinds,b.kind),id=esc(b.block_id)
  const editable=b.edited_manually||b.retranslated_thinking
  const tools=`<div class="bi-tools">
     ${editable?'<small>已修订</small>':''}
     <div class="bi-refine">${button('think','Thinking 精修','bulb')}${button('edit','手动微调','edit')}</div>
     ${b.crop_url&&b.render_mode!=='crop_fallback'?button('crop','核对原切片','eye'):''}
     ${b.kind==='figure'&&b.img_url?button('gallery','画廊灯箱','grid'):''}
     ${['figure','table'].includes(b.kind)?'<button data-bi="pip" aria-pressed="false">悬浮伴读</button>':''}
     ${b.latex?button('copy','复制 LaTeX','copy'):''}
     ${b.img_url||b.latex||b.render_mode==='crop_fallback'&&b.crop_url?button('pin','钉入专题','pin'):''}
     ${openPage(b.page)}</div>`
  const common=`class="bi-block ${media?'bi-media':'bi-prose'} bi-${b.kind}" data-key="${id}" data-kind="${b.kind}" data-num="${num}"`
  if(!media){
    const attrs=`data-bid="${id}" data-source-page="${b.page}" data-block="${num}" data-chapter="${esc(title(s))}"`
    return `<div ${common}>${tools}${pair(b.en_md,b.zh_md,attrs,'bi-body-pair',mark())}</div>`
  }
  const toggles=b.kind==='table'&&b.render_mode==='table'?`<div class="bi-seg">${['中文表','双语对照','英文原表'].map((n,i)=>`<button data-table="${['zh','both','en'][i]}" aria-pressed="${!i}">${n}</button>`).join('')}</div>`:''
  const strip=b.kind==='equation'&&b.latex?symbolStrip(b.latex,symbols):''
  return `<figure ${common}><header><b>${esc(b.label||'Equation '+b.eq_num)}</b>${toggles}${tools}</header>${mediaMarkup(b)}${strip}</figure>`
}
function frontMatter(d,terms){
  const m=d.meta
  return `<div class="bi-front">
    <div class="bi-kicker">${esc([m.venue,m.year].filter(Boolean).join('　 /　 ')||'IEEE · PDF')} ${openPage(1)}</div>
    <h1>${esc(m.title_zh||m.title_en)}</h1><div class="bi-english-title" lang="en">${esc(m.title_en)}</div>
    <div class="bi-authors">${esc([m.authors?.join(' · '),m.doi_or_arxiv].filter(Boolean).join('　 /　 '))}</div>
    ${m.abstract_en?`<h3>摘要 <small>Abstract</small></h3>${pair(m.abstract_en,m.abstract_zh,'','',terms?.())}`:''}
    ${m.index_terms_en?`<h3>关键词 <small>Index Terms</small></h3>${pair(m.index_terms_en,m.index_terms_zh,'','bi-caption',terms?.())}`:''}</div>`
}
function backMatter(d){
  return (d.footnotes.length?`<h2 data-key="footnotes">脚注 <small>Footnotes</small></h2>
    ${d.footnotes.map(f=>`<div data-key="foot:${esc(f.num)}"><b>${esc(f.num)}</b> ${openPage(f.page)}${pair(f.en_md,f.zh_md,'','bi-caption')}</div>`).join('')}`:'')+
  (d.references.length?`<h2 data-key="refs">参考文献 <small>References</small></h2>
    <ol class="bi-refs">${d.references.map(r=>`<li data-key="ref:${esc(r.num)}"><b>[${esc(r.num)}]</b> ${esc(r.text_en)}</li>`).join('')}</ol>`:'')
}
function navigation(d){
  const link=(k,t,level=1,off=false)=>`<button data-jump-to="${esc(k)}" data-depth="${level}" ${off?'disabled':''}>${esc(t)}</button>`
  const items=d.sections.flatMap(s=>s.blocks.map(b=>[s,b]))
  const group=(kind,name)=>items.some(([,b])=>b.kind===kind)?`<details><summary>${name} <small>${items.filter(([,b])=>b.kind===kind).length}</small></summary>
    ${items.filter(([,b])=>b.kind===kind).map(([s,b])=>link(b.block_id,mediaName(b)+'　·　p.'+b.page,1,!finished(s))).join('')}</details>`:''
  return `<div class="bi-kicker">全文章节与图表</div>
    ${link('front','题录与摘要')}${d.sections.map(s=>link(s.id,title(s),s.level,!finished(s))).join('')}
    ${d.footnotes.length?link('footnotes','脚注',1,!available(d)&&!preview(d)):''}${d.references.length?link('refs','参考文献',1,!available(d)&&!preview(d)):''}
    ${group('figure','插图')}${group('table','表格')}${group('equation','公式')}${group('algorithm','算法')}`
}

function referenceEvents(ctx,article,scroll,getEdition,go,on){
  const pop=document.createElement('aside')
  pop.className='bi-preview';pop.hidden=true
  document.body.append(pop)
  let timer,target
  function hide(){pop.hidden=true;target=null;clearTimeout(timer)}
  const delay=()=>{if(innerWidth<=760)return;clearTimeout(timer);timer=setTimeout(hide,230)}
  function resolve(key){
    const [type,n]=key.split(':'),d=getEdition()
    if(type==='ref'){
      const [first,last]=n.split('-').map(Number)
      const refs=d.references.filter(r=>+r.num>=first&&+r.num<=(last||first))
      if(refs.length)return {jump:'ref:'+first,html:`<b>参考文献</b>${refs.map(r=>`<p lang="en">[${esc(r.num)}] ${esc(r.text_en)}</p>`).join('')}`}
    }else if(type==='foot'){
      const f=d.footnotes.find(r=>r.num===n)
      if(f)return {jump:key,html:`<b>脚注 ${esc(n)}　·　p.${f.page}</b><p lang="en">${ctx.rich(f.en_md)}</p><p>${ctx.rich(f.zh_md)}</p>`}
    }else{
      const b=d.sections.filter(finished).flatMap(s=>s.blocks).find(r=>r.kind===type&&String(mediaNumber(r))===n)
      if(b)return {jump:b.block_id,html:`<b>${esc(mediaName(b))}　·　p.${b.page}</b>${b.latex?math(b.latex,true):b.img_url||b.crop_url?`<img alt="原图预览" src="${esc(b.img_url||b.crop_url)}">`:''}<p>${ctx.rich(b.caption_zh||b.caption_en||'')}</p>`}
    }
  }
  function show(btn){
    if(!btn||!getSelection().isCollapsed)return
    clearTimeout(timer)
    const sym=getEdition().terminology?.symbols?.[btn.dataset.eqSym]
    const info=sym?{html:`<div class="bi-symbol-name">${math(sym.symbol_latex)}</div>
      <b>${esc(sym.meaning_zh)}</b><p lang="en">${esc(sym.meaning_en)}</p>
      <p>数域 / 维度　${ctx.rich(sym.domain||'未注明')}</p>`}:resolve(btn.dataset.ref)
    if(!info)return
    ctx.hideTerm();target=btn;pop.hidden=false
    pop.classList.toggle('bi-symbol-card',!!sym)
    pop.innerHTML=sheetBar+info.html+(sym?'<button data-copy-symbol>复制符号 LaTeX</button>':`<button data-preview-jump>定位原处 ${icon('arrow-right',14)}</button>`)
    pop.scrollTop=0
    pop.onclick=e=>{
      if(e.target.closest('[data-copy-symbol]'))return ctx.copy(sym.symbol_latex)
      if(e.target.closest('button'))hide()
      if(e.target.closest('[data-preview-jump]'))go(info.jump)
    }
    const place=()=>{
      if(target!==btn)return
      const r=btn.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight
      const strip=btn.closest('.bi-eq-syms')
      if(strip&&btn===strip.querySelector('button')&&r.left>w+24){
        pop.style.left=r.left-w-8+'px'
        pop.style.top=Math.max(8,Math.min(innerHeight-h-8,r.top-8))+'px'
        return
      }
      pop.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left-(sym?w/2:30)))+'px'
      pop.style.top=Math.max(8,Math.min(innerHeight-h-8,r.bottom+h+16<innerHeight?r.bottom+8:r.top-h-8))+'px'
    }
    place()
    const img=pop.querySelector('img')
    if(img)img.onload=place
  }
  const selector='.bi-ref,[data-eq-sym]'
  on(article,'pointerover',e=>{if(!e.buttons&&e.pointerType!=='touch')show(e.target.closest(selector))})
  on(article,'focusin',e=>show(e.target.closest(selector)))
  on(article,'pointerout',e=>{if(e.target.closest(selector))delay()})
  on(article,'click',e=>{
    const btn=e.target.closest(selector)
    if(!btn||e.target.closest('[data-hl]')||!getSelection().isCollapsed)return
    if(innerWidth<=760||btn.hasAttribute('data-eq-sym'))show(btn)
    else{const info=resolve(btn.dataset.ref);if(info){hide();go(info.jump)}}
  })
  on(pop,'pointerenter',()=>clearTimeout(timer));on(pop,'pointerleave',delay)
  on(document,'pointerdown',e=>{if(!pop.contains(e.target))hide()})
  on(scroll,'scroll',hide)
  on(document,'keydown',e=>{if(e.key==='Escape'||e.ctrlKey||e.metaKey)hide()})
  return ()=>{hide();pop.remove()}
}

function editBlock(ctx,id,b,auto,apply,instruction=''){
  const key=b.kind==='equation'?'latex':b.kind==='algorithm'?'title_zh':b.caption_en?'caption_zh':'zh_md'
  const body=ctx.modal(auto?'Thinking 精修':'手动微调',`<form class="bi-form">
    <div class="bi-kicker">p.${b.page} · ${esc(b.label||b.block_id)}</div>
    ${auto?'<div class="bi-engine-actions"><span data-engine-pill></span><button type="button" class="btn" data-switch>切换引擎</button></div>':''}
    <div class="bi-original">${b.latex?math(b.latex,true):ctx.rich(b.en_md||b.caption_en||b.title_en||'核对原切片后输入 LaTeX。')}</div>
    <label>${auto?'精修要求（可选）':key==='latex'?'独立公式 LaTeX，不含美元符号':'中文译文 · 行内数学使用 $…$'}
    <textarea rows="${auto?3:7}" ${auto?'placeholder="例如，明确该段矩阵的维度对应关系"':'required'}>${auto?'':esc(b[key])}</textarea></label>
    ${auto?'<p class="muted">仅向模型发送当前块、相关切片与锁定词表。校验失败时保留原稿。</p>':'<div class="bi-edit-preview"></div>'}
    <output role="status"></output><footer><button class="btn" type="button" data-dismiss>取消</button>
      <button class="btn primary" data-submit>${auto?'提交精修':'校验并保存'}</button></footer></form>`,'bi-edit')
  const input=body.querySelector('textarea'),btn=body.querySelector('[data-submit]')
  if(auto){
    input.value=instruction
    enginePill(ctx,body)
    body.querySelector('[data-switch]').onclick=()=>config(ctx,()=>{
      withKey(ctx,()=>editBlock(ctx,id,b,true,apply,input.value)).catch(e=>ctx.toast(e.message))
    })
  }else{
    input.oninput=()=>{body.querySelector('.bi-edit-preview').innerHTML=key==='latex'?math(input.value,true):ctx.rich(input.value)}
    input.oninput()
  }
  input.focus()
  body.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    btn.disabled=true
    try{
      const value=input.value.trim()
      const patch=auto?{instruction:value}:{patch:{[key]:value}}
      const changed=await call(ctx,auto?'retranslate-block':'edit-block',{id,block_id:b.block_id,...patch})
      if(body.isConnected)ctx.closeModal()
      apply(changed)
      ctx.toast('已保存至个人修订版')
    }catch(err){body.querySelector('output').textContent=err.message;btn.disabled=false}
  }
}

export function bilingualReader(root,ctx,params){
  const {id}=params,external=!ctx.byId[id],original=external&&params.mode==='3'
  ctx.readerResume={id,mode:original?'3':'bilingual'}
  const cfg=ctx.state.prefs.bilingual??={}
  const control=new AbortController(),{signal}=control
  const on=(node,event,fn,opts={})=>node.addEventListener(event,fn,{...opts,signal})
  let timer,highlighter,closePreview,edition,doc,src,frame,saveTimer,lastSpot
  const mounted=new Set(),blocks=new Map()
  const $=q=>root.querySelector(q)
  const mark=dictionary(ctx,id)
  const record=ctx.state.docs[id]||{status:'unread',tags:[],note:'',favorite:false}
  const layout=Object.hasOwn(formats,cfg.layout)?cfg.layout:innerWidth<=760?'stack':'side'
  let sourcePage=Number(params.page)||1
  root.innerHTML=`<div class="bi-reader" data-layout="${layout}">
    <header class="bi-head"><div class="bi-identity"><button data-bi="shelf" title="返回双语精译书架">${icon('library',18)}</button>
    <strong>${esc(ctx.paper(id).title_zh)}</strong></div>
    ${modeBar(ctx,id,original?'3':'bilingual')}
    <div class="bi-utilities">${button('shelf','精译书架','library')}${button('settings','引擎设置','settings')}</div></header>
    <div class="bi-reader-controls" hidden><div>${button('toc','目录','panel-left')}<button data-bi="terms" aria-label="本篇符号与术语表">${icon('glossary',14)}<span>本篇符号与</span>术语表</button>
      <button data-mark-read aria-pressed="${record.status==='done'}">${record.status==='done'?'已精读':'标为已读'}</button></div>
      <div class="bi-seg">${Object.entries(formats).map(([k,label])=>`<button data-layout-choice="${k}" aria-pressed="${k===layout}">${icon(k==='side'?'columns':k==='stack'?'layers':'book',14)}${label}</button>`).join('')}</div>
      <div>${typography}${handoffButton}<button data-bi="notes" aria-label="高亮与笔记">${icon('pen',14)}<span>高亮与</span>笔记</button><details class="bi-export"><summary>${icon('download',15)} 导出 ${icon('chevron-down',12)}</summary>
      <div>${exportsHTML(id)}${button('print','打印 / 导出 PDF','file')}</div></details></div></div>
    <div class="bi-progress" hidden></div><div class="bi-stage">
      <div class="bi-reading-bar" aria-hidden="true"></div>
      <button class="bi-exit-focus" data-bi="focus-exit">退出专注 (F)</button>
      <div class="bi-back" hidden><button class="bi-back-pill" title="返回刚才位置 (B)"></button><button aria-label="清除回跳记录">×</button></div>
      <nav class="bi-toc" aria-label="全文章节与图表" hidden></nav>
      <div class="bi-scroll"><article class="bi-article"><div class="boot">正在打开译本…</div></article></div>
      <aside class="bi-notebook" hidden><header><b>研读笔记</b>${button('notes','关闭','x')}</header><div class="hl-overview"></div>
      <textarea aria-label="论文笔记" placeholder="记录推导或复现计划…"></textarea><small>Markdown · 自动保存至本机</small></aside>
    </div></div>`
  const el=$('.bi-reader'),article=$('.bi-article'),scroll=$('.bi-scroll'),toc=$('.bi-toc'),notes=$('.bi-notebook')
  const progress=$('.bi-progress'),tools=$('.bi-reader-controls')
  const attach=()=>{ctx.state.docs[id]=record;ctx.save()}
  const bar=$('.bi-reading-bar'),backBox=$('.bi-back'),backPill=$('.bi-back-pill'),history=[]
  let dirty=false,passiveTop=0
  function heading(node){
    const name=node?.closest('.bi-section')?.querySelector('.bi-heading span')?.firstChild?.textContent.trim()
    if(name)return name
    const key=node?.dataset.key||''
    return key.startsWith('ref')?'参考文献':key.startsWith('foot')?'脚注':'题录与摘要'
  }
  function showHistory(){
    backBox.hidden=!history.length
    if(history.length)backPill.textContent='↩ 返回刚才位置 · '+history.at(-1).label.slice(0,18)
  }
  function back(){
    const spot=history.pop()
    if(spot)scroll.scrollTo({top:spot.scrollTop,behavior:'smooth'})
    showHistory()
  }
  on(backPill,'click',back)
  on(backBox.lastElementChild,'click',()=>{history.length=0;showHistory()})
  const go=(key,behavior='smooth')=>{
    const node=byKey(article,key)
    if(!node)return ctx.toast('当前章节尚未译完')
    if(innerWidth<950)toc.hidden=true
    const prev=scroll.scrollTop
    const top=Math.max(0,Math.min(scroll.scrollHeight-scroll.clientHeight,prev+node.getBoundingClientRect().top-scroll.getBoundingClientRect().top-22))
    if(behavior==='smooth'&&Math.abs(top-prev)>scroll.clientHeight*.45){
      if(history.length>=20)history.shift()
      history.push({scrollTop:prev,label:heading(topNode())})
      showHistory()
    }
    scroll.scrollTo({top,behavior})
  }
  const pip=floatingFigure(el,on,go)
  readingControls(ctx,el,cfg,on,preserve,go,back)
  function topNode(){
    const y=scroll.getBoundingClientRect().top+30
    return [...article.querySelectorAll('[data-key]')].findLast(n=>n.getBoundingClientRect().top<y)
  }
  function remember(){
    if(!edition||original)return
    const ratio=Math.min(1,Math.max(0,scroll.scrollTop/Math.max(1,scroll.scrollHeight-scroll.clientHeight)))
    bar.style.transform=`scaleX(${ratio})`
    const node=topNode()
    if(!node)return
    const offset=scroll.getBoundingClientRect().top-node.getBoundingClientRect().top
    lastSpot={key:node.dataset.key,offset:Math.round(offset),heading:heading(node),pct:Math.round(100*ratio)}
    const key=node.closest('.bi-section')?.dataset.key||node.dataset.key.replace(/^ref:.*$/,'refs').replace(/^foot:.*$/,'footnotes')
    for(const item of toc.querySelectorAll('[data-jump-to]'))item.classList.toggle('bi-current',item.dataset.jumpTo===key)
  }
  function preserve(fn,initial=false){
    // Empty placeholders have no useful position to preserve on first paint.
    const node=initial?null:topNode(),y=node?.getBoundingClientRect().top
    fn()
    if(node?.isConnected)scroll.scrollTop+=node.getBoundingClientRect().top-y
    passiveTop=scroll.scrollTop
    if(!frame)frame=requestAnimationFrame(()=>{frame=null;remember()})
  }
  function saveSpot(){
    if(!dirty||!lastSpot)return
    dirty=false
    const pos=record.position??={}
    if(pos.bilingual?.key!==lastSpot.key||pos.bilingual?.offset!==lastSpot.offset){
      pos.bilingual={...lastSpot,ts:Date.now()};attach()
    }
  }
  function pdf(page=1){
    if(!src)return
    if(touchPDF()){
      const host=ctx.modal('核对原版 PDF','','bi-pdf bi-page-modal')
      return pageViewer(host,{id,page,total:edition.page_count,url:src})
    }
    const body=ctx.modal('原版 PDF · 第 '+page+' 页',`<iframe title="原文第 ${page} 页" src="${esc(src)}?view=${page}#page=${page}&view=FitH"></iframe>`,'bi-pdf')
    body.querySelector('iframe').focus()
  }
  function renderProgress(row){
    progress.hidden=available(row)||!row
    if(progress.hidden)return
    if(preview(row)&&!original){
      progress.innerHTML=`<span>免费原版结构化速览　·　0 Token 消耗</span><button class="btn" data-bi="run">${row.status==='prepared'?'审校符号与术语':'准备符号与术语'}，开启中英双语精译 →</button>`
      return
    }
    const p=row.progress
    progress.innerHTML=`${harnessProgress(row)}<span>${p?'已完成 '+p.completed_sections+' / '+p.total_sections+' 节':'PDF 已保存在本机'} ${row.status==='running'?'· 正在精译':row.status==='prepared'?'· 待审术语':row.status==='failed'?'· 精译失败':row.status==='paused'?'· 已暂停':''}</span>
      ${p?`<progress value="${p.completed_sections}" max="${p.total_sections}"></progress>`:''}
      ${p?.error?`<span class="bi-danger">${esc(p.error)}</span>`:''}<button class="btn" data-bi="run">${action(row)}</button>`
  }
  function renderBlank(){
    const isPDF=external||ctx.byId[id].viewer_rel_path.endsWith('.pdf')
    article.innerHTML=`<section class="bi-empty">${icon('book',32)}<h2>${esc(doc.title_zh)}</h2>
      <p>${isPDF?'此文尚无双语全文。先提取符号与增量术语，审校并锁定后即可逐节精译。':'这份标准的原件为 Word 压缩包。精译工坊支持有文字层的 PDF。'}</p>
      ${isPDF?'<button class="btn primary" data-bi="run">准备符号与术语</button>':''}
      <button class="btn" data-bi="shelf">打开双语精译书架</button></section>`
  }
  function statusOf(row){
    $('.bi-export').hidden=!available(row)
    $('[data-mode-btn=bilingual]').classList.toggle('bi-ready',available(row))
    renderProgress(row)
  }
  function mount(d,initial){
    edition=d
    el.classList.toggle('bi-english-only',preview(d))
    el.dataset.layout=preview(d)?'side':cfg.layout||layout
    if(preview(d))for(const s of d.sections)s.preview=true
    tools.hidden=false
    tools.classList.remove('bi-source-controls')
    if(initial){
      article.classList.remove('bi-source-wrap')
      notes.hidden=params.tab!=='notes'
      toc.hidden=cfg.hideToc??(innerWidth<950)
      article.innerHTML=`<div data-key="front"></div>${d.sections.map(s=>`<section class="bi-section" data-key="${esc(s.id)}"><p class="bi-pending">${esc(title(s))}　·　等待精译</p></section>`).join('')}<div class="bi-end"></div>`
      toc.innerHTML=navigation(d)
      ctx.state.docs[id]=record
      record.highlights??=[]
      highlighter=highlights(ctx,{el,article,body:notes,text:scroll,record,doc,listen:on,showArticle:()=>{if(innerWidth<950)notes.hidden=true}})
      closePreview=referenceEvents(ctx,article,scroll,()=>edition,go,on)
      const field=notes.querySelector('textarea')
      field.value=record.note||''
      field.oninput=()=>{record.note=field.value;attach()}
      on(scroll,'scroll',()=>{
        if(!frame)frame=requestAnimationFrame(()=>{frame=null;remember()})
        if(scroll.scrollTop===passiveTop)return
        passiveTop=scroll.scrollTop
        dirty=true
        clearTimeout(saveTimer);saveTimer=setTimeout(saveSpot,650)
      },{passive:true})
      on(window,'resize',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=null;remember()})})
    }
    let changed=false
    preserve(()=>{
      statusOf(d)
      let index=0
      for(const [i,s] of d.sections.entries()){
        if(!finished(s)||mounted.has(s.id)){index+=s.blocks.length;continue}
        changed=true
        if(i===0)byKey(article,'front').innerHTML=frontMatter(d,ctx.pack.preset?dictionary(ctx,id):null)
        const tag='h'+(Math.min(s.level,3)+1)
        const parts=s.blocks.map(b=>{
          const order=index++
          blocks.set(b.block_id,{b,s,order})
          return blockHTML(b,s,order,mark,d.terminology?.symbols)
        })
        byKey(article,s.id).innerHTML=`<${tag} class="bi-heading"><span>${esc(title(s))} ${openPage(s.page_start)}</span><small lang="en">${esc(s.title_en)}</small></${tag}>`+parts.join('')
        mounted.add(s.id)
      }
      if((available(d)||preview(d))&&!article.querySelector('.bi-end').hasChildNodes())article.querySelector('.bi-end').innerHTML=backMatter(d)
      if(changed||initial){
        mountDerivations(ctx,article,'bilingual',id,d)
        for(const btn of toc.querySelectorAll('[data-jump-to]')){
          const key=btn.dataset.jumpTo
          const s=d.sections.find(s=>s.id===key)
          btn.disabled=s?!finished(s):!byKey(article,key)
          if(s)btn.textContent=title(s)
        }
        if(changed&&!initial&&available(d)){
          const opened=[...toc.querySelectorAll('details')].map(t=>t.open)
          toc.innerHTML=navigation(d)
          toc.querySelectorAll('details').forEach((t,i)=>t.open=!!opened[i])
        }
        highlighter.paint()
        remember()
      }
    },initial)
    if(initial){
      const pos=record.position?.bilingual
      Promise.all([document.fonts.ready,...[...article.querySelectorAll('img')].map(im=>im.decode().catch(()=>{}))]).then(()=>{
        if(signal.aborted)return
        if(params.hl)highlighter.locate({hl:params.hl})
        else if(params.bid||params.section)go(params.bid||params.section,'instant')
        else if(params.page){
          const block=d.sections.flatMap(s=>s.blocks).find(b=>b.page>=Number(params.page))
          if(block&&+params.page>1)go(block.block_id,'instant')
        }
        else if(pos&&byKey(article,pos.key)&&scroll.scrollTop===0){
          scroll.scrollTop=byKey(article,pos.key).getBoundingClientRect().top-scroll.getBoundingClientRect().top+pos.offset
          if(pos.pct>5)ctx.toast(`已续读至 ${pos.heading||'上次位置'} · ${pos.pct}%`)
        }
        passiveTop=scroll.scrollTop
        remember()
      })
    }
  }
  function planPoll(){
    clearTimeout(timer)
    if(!signal.aborted&&edition?.status==='running')timer=setTimeout(async()=>{
      try{
        const d=await ctx.get(address(id))
        if(signal.aborted)return
        if(original){edition=d;renderProgress(d)}
        else{
          // Decode only newly completed pages. A late image above the current
          // paragraph would otherwise shift both columns after anchoring.
          const images=d.sections.filter(s=>finished(s)&&!mounted.has(s.id))
            .flatMap(s=>s.blocks.map(b=>b.img_url||b.crop_url)).filter(Boolean)
          await Promise.all(images.map(url=>{
            const img=new Image();img.src=url;return img.decode().catch(()=>{})
          }))
          if(!signal.aborted)mount(d,false)
        }
      }catch(err){if(!signal.aborted)ctx.toast(err.message)}
      planPoll()
    },1800)
  }
  async function load(){
    clearTimeout(timer)
    const rows=Array.isArray(params.mobileShelf)?params.mobileShelf:await ctx.refreshShelf()
    delete params.mobileShelf
    const row=rows.find(r=>r.id===id)
    if(signal.aborted)return
    doc=ctx.paper(id)
    $('.bi-identity strong').textContent=doc.title_zh
    document.title=doc.title_zh+' · '+ctx.pack.brand_title
    if(!row){
      if(external){article.innerHTML='<p class="boot">外部文件不存在或已删除，请返回精译书架。</p>';return}
      if(doc.viewer_rel_path.endsWith('.pdf'))timer=setTimeout(()=>{
        if(!signal.aborted)load().catch(e=>ctx.toast(e.message))
      },10000)
      if(!article.querySelector('.bi-empty'))renderBlank()
      return
    }
    src=row.viewer_pdf_url
    $('.bi-identity .bi-origin')?.remove()
    $('.bi-identity').insertAdjacentHTML('beforeend',sourceTag(row))
    if(original||row.status==='uploaded'&&!row.progress){
      edition=row;renderProgress(row)
      if(touchPDF())pageViewer(article,{id,page:sourcePage,total:row.page_count,url:src,change:p=>{sourcePage=p}})
      else article.innerHTML=`<iframe class="bi-source" title="外部原文" src="${esc(src)}#page=${Math.max(1,parseInt(params.page)||1)}"></iframe>`
      tools.hidden=false
      tools.classList.add('bi-source-controls')
      article.classList.add('bi-source-wrap')
    }else{
      const d=await ctx.get(address(id))
      if(signal.aborted)return
      mount(d,true)
    }
    planPoll()
  }
  function focusMode(k){
    if(external&&k!=='3'&&k!=='bilingual')return
    if(k===(original?'3':'bilingual'))return
    read(ctx,id,k)
  }
  on(window,'keydown',e=>{
    if(!e.altKey||e.ctrlKey||e.metaKey||document.querySelector('dialog[open]'))return
    if(/^[1-5]$/.test(e.key)){e.preventDefault();focusMode(e.key==='5'?'bilingual':e.key)}
  })
  on(document,'click',e=>{if(!e.target.closest('.bi-export'))$('.bi-export').open=false})
  on(el,'click',async e=>{
    const btn=e.target.closest('button')
    if(!btn||e.defaultPrevented)return
    const a=btn.dataset,act=a.bi
    if('markRead' in a){
      const done=record.status!=='done'
      record.status=done?'done':'reading'
      btn.setAttribute('aria-pressed',done)
      btn.textContent=done?'已精读':'标为已读'
      attach()
      return
    }
    if('mobileHandoff' in a){
      const node=topNode(),bid=node?.dataset.key||'front'
      const page=Number(node?.querySelector('[data-pdf]')?.dataset.pdf)||sourcePage
      return handoff(ctx,{id,mode:original?'3':'bilingual',page,...(node?{bid}:{})})
    }
    if(a.modeBtn)return focusMode(a.modeBtn)
    if(a.pdf)return pdf(+a.pdf)
    if(a.jumpTo)return go(a.jumpTo)
    if(a.layoutChoice){
      preserve(()=>{
        cfg.layout=el.dataset.layout=a.layoutChoice
        el.querySelectorAll('[data-layout-choice]').forEach(b=>b.setAttribute('aria-pressed',b===btn))
      });ctx.save();return
    }
    if(act==='shelf')return ctx.go('library',{tab:'bilingual'})
    if(act==='settings')return config(ctx)
    if(act==='run'){
      btn.disabled=true
      try{
        await runAction(ctx,edition||{id},()=>{
          if(signal.aborted||edition?.status==='running')return
          if(preview(edition)){edition.status='prepared';renderProgress(edition)}
          else load().catch(e=>ctx.toast(e.message))
        },snapshot=>{
          if(signal.aborted)return
          if(original)return read(ctx,id)
          mount(snapshot,false);planPoll()
        })
      }finally{btn.disabled=false}
      return
    }
    if(act==='terms')return terminology(ctx,edition)
    if(act==='toc'){preserve(()=>{toc.hidden=!toc.hidden;cfg.hideToc=toc.hidden});ctx.save();return}
    if(act==='notes'){preserve(()=>{notes.hidden=!notes.hidden});return}
    if(act==='print'){$('.bi-export').open=false;window.print();return}
    if(act==='reveal'){
      const open=btn.parentElement.classList.toggle('bi-show')
      btn.setAttribute('aria-expanded',open);btn.textContent=open?'收起':'原文';return
    }
    const node=btn.closest('.bi-block')
    if(!node)return
    const entry=blocks.get(node.dataset.key)
    const {b,s,order}=entry
    if(act==='pip')return pip(btn,b,node.querySelector('.bi-table-body'))
    if(a.table){
      node.querySelectorAll('[data-table]').forEach(t=>t.setAttribute('aria-pressed',t===btn))
      node.querySelector('.bi-table-body').innerHTML=tableMarkup(b,a.table);return
    }
    if(act==='crop'){
      const crop=node.querySelector('.bi-crop')
      crop.hidden=!crop.hidden;btn.setAttribute('aria-expanded',!crop.hidden)
      btn.innerHTML=icon('eye',14)+(crop.hidden?'核对原切片':'收起原切片')
    }
    if(act==='gallery')return ctx.go('library',{tab:'figures',fig:id+'__'+b.img_url.split('/').pop().slice(0,-4)})
    if(act==='copy')ctx.copy(b.latex)
    if(act==='pin'){
      const item={doc_id:id,page:b.page,section:title(s),block_id:b.block_id}
      if(b.latex)Object.assign(item,{kind:'equation',label:mediaName(b)+' · '+title(s),latex:b.latex})
      else Object.assign(item,{kind:'figure',block:order,caption:b.caption_zh||mediaName(b),fig_path:b.img_url||b.crop_url})
      chooseBoard(ctx,item,item.label||item.caption)
    }
    if(act==='edit'||act==='think'){
      if(edition.status==='running')return ctx.toast('请先暂停精译，再修订已完成的章节。')
      const edit=()=>editBlock(ctx,id,b,act==='think',changed=>{
        if(b.latex&&changed.latex!==b.latex){
          for(const board of ctx.state.boards)for(const pin of board.items)
            if(pin.doc_id===id&&pin.block_id===b.block_id&&pin.kind==='equation'){pin.latex=changed.latex;ctx.save()}
        }
        if(signal.aborted)return
        Object.assign(b,changed)
        node.outerHTML=blockHTML(b,s,order,dictionary(ctx,id),edition.terminology?.symbols)
        mountDerivations(ctx,article,'bilingual',id,edition)
        highlighter.paint()
      })
      if(act==='edit')edit()
      else try{await withKey(ctx,edit)}catch(err){ctx.toast(err.message)}
    }
  })
  load().catch(e=>{if(!signal.aborted)article.innerHTML=`<div class="boot">${esc(e.message)}</div>`})
  return ()=>{
    control.abort();clearTimeout(timer);clearTimeout(saveTimer);cancelAnimationFrame(frame)
    document.body.classList.remove('is-focus-reading')
    saveSpot();highlighter?.dispose();closePreview?.()
  }
}

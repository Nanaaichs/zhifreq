import {skillsDrawer} from './skills_drawer.js'
import {esc,math} from './article.js'
import {icon} from './icons.js'

export const address=id=>'/api/bilingual/edition/'+encodeURIComponent(id)
export const call=(ctx,action,data={})=>ctx.post('bilingual/'+action,data)
export const available=d=>d?.status==='completed'
export const read=(ctx,id,mode='bilingual')=>ctx.go('reader',{id,mode})
export const sourceTag=row=>row.source_mode==='arxiv_tex'
  ?'<span class="bi-origin tex">TeX 无损源码</span>':'<span class="bi-origin">PDF 视觉版面</span>'
export async function ingestArxiv(ctx,payload){
  const d=await call(ctx,'ingest-arxiv',payload)
  await ctx.refreshShelf()
  const figures=d.sections.some(s=>s.blocks.some(b=>b.kind==='figure'&&b.img_url))
  const message=d.meta.source_mode==='arxiv_tex'
    ?'已拉取 arXiv 源码与 PDF，原版公式已就绪':'已拉取原版 PDF 并完成版面拆包'
  ctx.toast(message+(figures&&!d.catalog_id?'，配图已汇入画廊':''))
  return d
}
export function exportsHTML(id){
  return ['html','md'].map(fmt=>`<a class="btn" download href="/api/bilingual/export/${encodeURIComponent(id)}.${fmt}">${icon('download',14)}${fmt==='html'?'离线 HTML':'双语 .md'}</a>`).join('')
}
const stateNames={uploaded:'待准备',prepared:'待审术语',running:'精译中',paused:'已暂停',failed:'失败',completed:'已完成'}
export const stateText=row=>stateNames[row.status]+(row.progress&&!available(row)?' · '+row.progress.completed_sections+'/'+row.progress.total_sections+' 节':'')
export function action(row){
  if(row?.status==='running')return '暂停'
  if(row?.status==='prepared')return '继续审校'
  if(['paused','failed'].includes(row?.status))return '断点续译'
  return '准备符号与术语'
}
const showError=(box,error)=>{
  const out=box.querySelector('[role=status]')
  if(out){out.textContent=error.message;out.classList.add('bi-danger')}
}
const agentMode=cfg=>cfg.engine_mode==='dsh_agent'
const localReady=s=>!!(s?.available&&s.has_credentials)
const ready=cfg=>agentMode(cfg)?localReady(cfg.dsh_status):cfg.has_key
const guidance=s=>!s?.available?'请先安装或启动 DeepSeek Harness Desktop，再重新检测。':'请在 DeepSeek Harness Desktop 登录后重新检测。'
function indicate(el,cfg){
  el.textContent=(agentMode(cfg)?'Harness 智能体':'直连 API')+(ready(cfg)?'':' · 待配置')
  el.classList.toggle('is-ready',!!ready(cfg))
  el.title=agentMode(cfg)?cfg.dsh_model:cfg.model
}
export async function enginePill(ctx,root){
  const el=root.querySelector('[data-engine-pill]')
  if(!el)return
  try{
    const cfg=await ctx.get('/api/bilingual/config')
    if(el.isConnected)indicate(el,cfg)
  }catch{el.textContent='引擎状态未知'}
}
export function harnessProgress({status,progress:p}){
  if(p?.engine_mode!=='dsh_agent'||!['running','paused','failed'].includes(status))return ''
  return `<div class="bi-agent-progress" role="status">
    <b>Harness 智能体精译</b><span>${esc(p.dsh_step_text||'等待工具响应')}</span>
    <small>累计 ${Number(p.dsh_tools_count)||0} 步${p.dsh_session_id?'　会话 '+esc(p.dsh_session_id.slice(-8)):''}</small></div>`
}
function detection(s){
  return `<div class="bi-detection ${localReady(s)?'is-ready':''}">
    ${icon(localReady(s)?'check':'info',18)}<div><b>${s?.available?'已检测到 DeepSeek Harness'+(/Desktop/i.test(s.runtime_label)?' Desktop':''):'未检测到本机 Harness'}</b>
    <p>${localReady(s)?'本机登录凭证就绪，免填 API Key。':guidance(s)}</p></div></div>`
}
export async function config(ctx,after,preferred){
  const body=ctx.modal('科研引擎设置','<p>读取本地配置…</p>','bi-settings')
  try{
    const cfg=await ctx.get('/api/bilingual/config')
    if(!body.isConnected)return
    let mode=preferred||cfg.engine_mode
    body.innerHTML=`<form class="bi-form">
      <div class="bi-engine-tabs" aria-label="引擎模式">
        <button type="button" data-engine="direct_api">直连模型 API</button>
        <button type="button" data-engine="dsh_agent">本机 DeepSeek Harness 智能体</button>
      </div>
      <fieldset data-fields="direct_api">
        <label>服务地址<input name="base_url" required value="${esc(cfg.base_url)}"></label>
        <div class="bi-config-row"><label>模型名称<input name="model" required value="${esc(cfg.model)}"></label>
        <label>并发章节数<input name="concurrency" type="number" min="1" max="4" required value="${cfg.concurrency}"></label></div>
        <label>API Key　<span class="muted" data-key-source></span>
        <input name="api_key" type="password" autocomplete="new-password" placeholder="${cfg.has_key?'留空保留已有密钥':'输入密钥，或配置环境变量 DEEPSEEK_API_KEY'}"></label>
        <p class="bi-note">密钥保存在本机，界面只显示掩码。测试会先保存直连参数，再向所选模型发送一次测试请求。</p>
      </fieldset>
      <fieldset data-fields="dsh_agent">
        <div data-detection>${detection(cfg.dsh_status)}</div>
        <div class="bi-config-row"><label>模型名称<input name="dsh_model" list="bi-models" required value="${esc(cfg.dsh_model)}"></label>
          <datalist id="bi-models"><option>deepseek-chat</option><option>deepseek-reasoner</option><option>deepseek-flash</option></datalist>
          <label>推理强度<select name="dsh_reasoning"><option value="high">高强度精校</option><option value="medium">均衡</option><option value="low">快速</option></select></label></div>
        <label>模型提供方<input name="dsh_provider" required value="${esc(cfg.dsh_provider)}"></label>
        <section class="bi-steps"><b>智能体如何校勘</b>
          <ol><li>读取原稿与术语</li><li>核查 PDF 切片</li><li>生成结构化结果</li><li>本地自检与续修</li></ol>
          <p class="bi-note">检测只核对运行时与凭证文件状态，不调用模型。正式任务会通过本机智能体把相关材料发送给所选模型，可能消耗额度。</p>
        </section>
      </fieldset>
      <output role="status"></output>
      <footer><button type="button" class="btn" data-skills>内置 Skills 与任务包</button>
        <button type="button" class="btn" data-ping></button>
        <button class="btn primary">保存设置</button></footer></form>`
    const form=body.querySelector('form'),out=form.querySelector('output'),ping=form.querySelector('[data-ping]')
    form.elements.dsh_reasoning.value=cfg.dsh_reasoning
    const mask=s=>{
      form.elements.api_key.value=''
      form.querySelector('[data-key-source]').textContent=({file:'本地配置',environment:'环境变量',none:'尚未配置'})[s.key_source]+' '+s.key_masked
    }
    mask(cfg)
    function choose(next){
      mode=next
      for(const b of form.querySelectorAll('[data-engine]'))b.setAttribute('aria-pressed',b.dataset.engine===mode)
      for(const f of form.querySelectorAll('fieldset'))f.disabled=f.hidden=f.dataset.fields!==mode
      ping.textContent=mode==='dsh_agent'?'检测 Harness 内核':'测试 API 连通性'
      out.textContent=''
    }
    form.querySelectorAll('[data-engine]').forEach(b=>b.onclick=()=>choose(b.dataset.engine))
    choose(mode)
    form.querySelector('[data-skills]').onclick=()=>skillsDrawer(ctx,{onBack:()=>config(ctx,after,mode)})
    async function save(test){
      const probe=test&&mode==='dsh_agent'
      if(!probe&&!form.reportValidity())return
      const data=Object.fromEntries(new FormData(form))
      if(mode==='direct_api')data.concurrency=Number(data.concurrency)
      if(!data.api_key)delete data.api_key
      form.querySelectorAll('button').forEach(b=>b.disabled=true)
      out.textContent=probe?'正在检测本机运行时…':test?'保存参数并测试连接…':'正在保存…'
      out.classList.remove('bi-danger')
      try{
        if(!probe){
          const saved=await call(ctx,'config',{...data,engine_mode:test?cfg.engine_mode:mode})
          mask(saved)
          document.querySelectorAll('[data-engine-pill]').forEach(el=>indicate(el,saved))
          if(!test&&body.isConnected){
            ctx.closeModal();ctx.toast('引擎设置已保存')
            after?.(saved)
          }
        }
        if(test){
          const result=await call(ctx,'test-connection',{mode})
          if(probe){
            form.querySelector('[data-detection]').innerHTML=detection(result.dsh_status)
            out.textContent=result.ok?'本机检测通过，未调用模型。':'请按上方提示完成配置。'
            out.classList.toggle('bi-danger',!result.ok)
          }else out.textContent='模型服务连接成功。'
        }
      }catch(e){showError(body,e)}
      finally{form.querySelectorAll('button').forEach(b=>b.disabled=false)}
    }
    ping.onclick=()=>save(true)
    form.onsubmit=e=>{e.preventDefault();save(false)}
  }catch(e){body.textContent=e.message}
}

export async function withKey(ctx,next){
  const page=location.hash
  const cfg=await ctx.get('/api/bilingual/config')
  if(page!==location.hash)return
  if(ready(cfg))return next(cfg)
  const other=agentMode(cfg)?'direct_api':'dsh_agent'
  const alt=ready({...cfg,engine_mode:other})
  const body=ctx.modal('当前引擎尚未就绪',`<p>${agentMode(cfg)?guidance(cfg.dsh_status):'直连模式需要先配置 API Key。'}离线阅读、验算样板和本地体检不受影响。</p>
    ${alt?`<p>${agentMode(cfg)?'直连 API 已配置':'本机 Harness 已就绪，可免填密钥'}，可在设置中切换。</p>`:''}
    <footer class="bi-actions"><button class="btn ${alt?'':'primary'}" data-config data-setup>${alt?'配置当前引擎':'立即配置 DeepSeek 引擎'}</button>
      ${alt?`<button class="btn primary" data-switch-ready>切换至${agentMode(cfg)?'直连 API':'本机 Harness'}</button>`:''}</footer>`)
  body.querySelector('[data-config]').onclick=()=>config(ctx)
  if(alt)body.querySelector('[data-switch-ready]').onclick=()=>config(ctx,null,other)
}

function termMatches(ctx,terms){
  const ids=new Set(terms.matched_term_ids)
  return `<details class="bi-matches"><summary>已自动匹配库内规范术语 ${ids.size} 条</summary>
    ${ctx.terms.filter(t=>ids.has(t.id)).map(t=>`<button type="button" class="chip" data-term="${esc(t.id)}">${esc(t.zh)} · ${esc(t.abbr||t.id)}</button>`).join('')}</details>`
}
export function terminology(ctx,edition,edit=false){
  const terms=structuredClone(edition.terminology)
  const {symbols,novel_terms:novel}=terms
  const field=(k,v,label)=>edit?`<input aria-label="${label}" data-field="${k}" value="${esc(v)}" ${k==='abbr'?'':'required'}>`:esc(v)
  const body=ctx.modal(edit?'本篇专属符号与增量术语把关':'本篇符号与术语表',`<form class="bi-review">
    <div class="bi-review-head"><span class="bi-kicker">${edit?'阶段 1 / 2　·　译前审校':'全文速查'}</span>
    <h3>${esc(edition.meta.title_en)}</h3>
    ${edit?'<p>校准符号与物理含义，确认新增术语。锁定后，各章节将使用同一份词表。</p>':''}</div>
    <h3>核心数学符号 <small>${symbols.length}</small></h3>
    <div class="bi-symbols">${symbols.map((s,i)=>`<div data-symbol="${i}">
      <span class="bi-live">${math(s.symbol_latex)}</span>
      <div>${edit?field('symbol_latex',s.symbol_latex,'LaTeX 符号'):''}<small>${esc(s.meaning_en)} · ${esc(s.domain)}</small></div>
      <div>${field('meaning_zh',s.meaning_zh,'中文物理含义')}</div></div>`).join('')||'<p>本篇未提取到独立符号。</p>'}</div>
    <h3>增量术语与歧义词 <small>${novel.length}</small></h3>
    <div class="bi-novel">${novel.map((t,i)=>`<div data-novel="${i}">
      <div>${field('en',t.en,'英文全称')}${field('zh',t.zh,'中文名称')}${field('abbr',t.abbr,'缩写')}</div>
      ${field('definition',t.definition,'定义')}
      ${edit?`<footer><label><input data-field="keep_abbr" type="checkbox" ${t.keep_abbr?'checked':''}> 保留英文缩写</label>
      <label><input data-field="add_to_glossary" type="checkbox"> 同步收录进全局术语库</label></footer>`:''}</div>`).join('')||'<p>暂无新增术语。</p>'}</div>
    ${termMatches(ctx,terms)}
    ${edit?`<footer><output role="status">确认后将分节提交原文和切片。</output><button class="btn primary" data-start>确认锁定术语 · 开始全文双语精译 ${icon('arrow-right',16)}</button></footer>`:''}</form>`,'bi-review-dialog')
  if(!edit)return
  body.oninput=e=>{
    const input=e.target,k=input.dataset.field
    if(!k)return
    const row=input.closest('[data-symbol],[data-novel]')
    const item=row.hasAttribute('data-symbol')?symbols[row.dataset.symbol]:novel[row.dataset.novel]
    item[k]=input.type==='checkbox'?input.checked:input.value
    if(k==='symbol_latex')row.querySelector('.bi-live').innerHTML=math(input.value)
  }
  body.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    const button=body.querySelector('[data-start]')
    if(body.querySelector('.invalid-math'))return showError(body,new Error('请修正标红的数学符号。'))
    button.disabled=true
    try{
      const result=await call(ctx,'start',{id:edition.id,terminology:terms})
      if(result.term_merge?.added?.length)await ctx.refreshTerms()
      if(body.isConnected){
        ctx.closeModal()
        read(ctx,edition.id)
        if(result.term_merge?.skipped?.length)ctx.toast('跳过重复或格式不符的词条 · '+result.term_merge.skipped.join('、'))
      }
    }catch(err){showError(body,err);button.disabled=false}
  }
}

export async function runAction(ctx,row,refresh,resume){
  const id=row.id
  try{
    if(row.status==='running'){
      await call(ctx,'cancel',{id});ctx.toast('已请求暂停，等待当前请求结束')
      return refresh?.()
    }
    await withKey(ctx,async cfg=>{
      if(row.status==='prepared')return terminology(ctx,await ctx.get(address(id)),true)
      if(['failed','paused'].includes(row.status)){
        const snapshot=await call(ctx,'start',{id})
        if(resume)resume(snapshot)
        else read(ctx,id)
        return
      }
      const body=ctx.modal('准备精译',`<div class="bi-prepare"><div class="bi-kicker">阶段 1 / 2　·　符号与术语</div>
        <p>当前使用${agentMode(cfg)?'本机 Harness 智能体':'直连 API'}。将把本篇论文的文本、数学公式及表格等切片提交给已配置的模型服务。请确认文稿可发送至该服务。</p>
        <output role="status"></output><footer><button class="btn" data-dismiss>取消</button>
        <button class="btn primary" data-prepare>提取符号与术语</button></footer></div>`)
      const btn=body.querySelector('[data-prepare]')
      btn.onclick=async()=>{
        btn.disabled=true;btn.textContent='正在拆包并提取…'
        try{
          const draft=await call(ctx,'prepare',{id})
          if(body.isConnected)terminology(ctx,draft,true)
          refresh?.()
        }catch(e){showError(body,e);btn.disabled=false;btn.textContent='重试提取'}
      }
    })
  }catch(e){ctx.toast(e.message)}
}
const shelfCard=(ctx,row)=>{
  const {id,preset,customized,counts:c,progress:p}=row
  const title=row.title_zh||row.title_en||row.filename||id
  return `<article class="bi-shelf-card ${row.batch?'bi-batch':preset?'bi-preset':''}" data-work="${esc(id)}">
    <div class="bi-spine">${icon(preset?'book':'file',27)}<span>${row.page_count} P</span></div>
    <div class="bi-card-text"><div class="bi-tags">${row.batch?'库内译本':preset?'<span>精选译本</span>':row.catalog_id?'库内论文':id.startsWith('arxiv_')?'arXiv':'外部 PDF'}${sourceTag(row)}
    <span class="bi-status ${available(row)?'is-ready':''}">${available(row)?icon('check',14):''}${preset&&!customized?'已精校就绪':esc(stateText(row))}</span>
    ${customized&&preset?'<span>个人修订版</span>':''}</div>
    <h3>${esc(title)}</h3>${row.title_zh?`<p lang="en">${esc(row.title_en)}</p>`:''}
    <div class="bi-facts">${[ctx.byId[id]?[ctx.byId[id].team_label,ctx.byId[id].venue,ctx.byId[id].year].filter(Boolean).join(' · '):row.doi_or_arxiv||row.venue,'全 '+row.page_count+' 页',p?p.total_sections+' 节':'',
      c?c.figure+' 图　'+c.table+' 表　'+c.equation+' 公式':''].filter(Boolean).map(s=>`<span>${esc(s)}</span>`).join('')}</div>
    ${p&&!available(row)?`<progress value="${p.completed_sections}" max="${p.total_sections}"></progress>`:''}
    ${harnessProgress(row)}
    ${p?.error?`<p class="bi-danger">${esc(p.error)}</p>`:''}</div>
    <div class="bi-shelf-ops"><div>${!available(row)?`<button class="btn" data-open>${p&&['prepared','uploaded'].includes(row.status)?'免费速览原版':'打开阅读'}</button><button class="btn primary" data-run>${action(row)}</button>`:`<button class="btn primary" data-open>${icon('book',16)} 阅读双语全文 ${icon('arrow-right',14)}</button>`}</div>
      <div>${row.source_kind==='external'||customized?'<button class="btn" data-bind-citation>绑定题录</button>':''}<button class="btn" data-pack>任务包</button>${available(row)?exportsHTML(id):''}${!preset||customized?`<button class="btn" data-delete>${preset?'重置修订':'删除'}</button>`:''}</div>
    </div></article>`
}

export function shelf(root,ctx){
  root.innerHTML=`<div class="bi-shelf">
    <header><div><h2>双语精译书架</h2><p>逐段对照阅读，随时回看原版图表与公式。</p></div>
      <div class="bi-engine-actions"><span data-engine-pill></span><button class="btn" data-lookup>DOI / Xplore 查题录与 OA 源</button><button class="btn" data-skills>内置 Skills</button>
      <button class="btn" data-settings>${icon('settings',16)} 翻译引擎设置</button></div></header>
    <section class="bi-sources">
      <label class="bi-drop" tabindex="0">${icon('upload',23)}<span><b>拖入或上传外部 IEEE PDF</b><small>单份最大 48 MiB · 上传仅保存至本机</small></span>
       <input type="file" accept="application/pdf,.pdf" hidden></label>
      <form class="bi-ingest"><label for="bi-arxiv">arXiv 源码 + PDF 无损直拉</label>
        <div><input id="bi-arxiv" required maxlength="300" placeholder="arXiv 编号或链接" autocomplete="off">
        <button class="btn primary">一键入库</button></div></form>
      <div class="bi-select"><label for="bi-picker">从文献库发起精译</label>
        <div>${icon('search',17)}<input id="bi-picker" type="search" placeholder="输入中英文题名、作者或关键词" autocomplete="off"></div><div class="bi-results" hidden></div></div>
    </section><p role="status"></p>
    <div class="bi-shelf-title">我的译本 <b>…</b></div><div class="bi-list"></div>
    <aside class="bi-flow">${icon('info',16)}<div><b>精译流程</b>　准备符号与术语　→　人工审校并锁定　→　逐节精译与核对<p>只有主动发起提取、精译、精修或测试连接时才会联系模型服务。预置译本可离线阅读。</p></div></aside>
    </div>`
  const $=q=>root.querySelector(q),list=$('.bi-list'),drop=$('.bi-drop'),file=$('[type=file]'),picker=$('#bi-picker'),results=$('.bi-results')
  let rows=[],timer,active=true,version=0
  const lookup=row=>import('./ee_databases.js').then(m=>m.citationDialog(ctx,refresh,row)).catch(err=>ctx.toast(err.message))
  $('[data-lookup]').onclick=()=>lookup()
  async function refresh(){
    const ticket=++version
    clearTimeout(timer)
    try{
      const response=await ctx.refreshShelf()
      if(!active||ticket!==version)return
      const rank=r=>r.id===ctx.defaultDoc?0:r.batch?2:1
      response.sort((a,b)=>rank(a)-rank(b))
      if(JSON.stringify(rows)!==JSON.stringify(response)||!list.children.length){
        rows=response
        $('.bi-shelf-title b').textContent=rows.length
        list.innerHTML=rows.map(row=>shelfCard(ctx,row)).join('')||'<p>选择一篇 PDF，开始准备精译。</p>'
        if(!results.hidden)find()
      }
    }catch(e){if(active)showError(root,e)}
    if(active)timer=setTimeout(refresh,rows.some(r=>r.status==='running')?1800:6500)
  }
  async function pull(payload){
    const button=$('.bi-ingest button'),status=$('[role=status]')
    if(button.disabled)return
    results.hidden=true
    button.disabled=true
    status.classList.remove('bi-danger')
    status.textContent='正在获取 arXiv 原稿并解析图表与公式…'
    try{
      const d=await ingestArxiv(ctx,payload)
      if(!active)return
      await refresh()
      if(!active)return
      status.textContent='已入库，可免费速览英文原版或准备精译。'
      list.querySelector(`[data-work="${CSS.escape(d.id)}"]`)?.scrollIntoView({block:'nearest'})
    }catch(e){if(active)showError(root,e)}
    finally{button.disabled=false}
  }
  $('.bi-ingest').onsubmit=e=>{
    e.preventDefault()
    const raw=$('#bi-arxiv').value.trim()
    if(raw)pull({arxiv_id:raw})
  }
  async function upload(pdf){
    if(!pdf)return
    if(pdf.size>48*1024*1024||!pdf.name.toLowerCase().endsWith('.pdf'))return ctx.toast('请选择不超过 48 MiB 的 PDF 文件。')
    const status=$('[role=status]')
    status.textContent='正在校验 PDF…'
    try{
      const response=await ctx.request('/api/bilingual/upload',{method:'POST',body:pdf,headers:{'Content-Type':'application/pdf','X-Filename':encodeURIComponent(pdf.name)}})
      const row=await response.json()
      if(!active)return
      await refresh()
      status.textContent='已保存至本机 · '+pdf.name
      list.querySelector('[data-work="'+row.id+'"]')?.scrollIntoView({block:'nearest'})
    }catch(e){showError(root,e)}
    finally{file.value=''}
  }
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('is-over')}
  drop.ondragleave=()=>drop.classList.remove('is-over')
  drop.ondrop=e=>{e.preventDefault();drop.ondragleave();upload(e.dataTransfer.files[0])}
  drop.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();file.click()}}
  file.onchange=()=>upload(file.files[0])
  enginePill(ctx,root)
  $('[data-skills]').onclick=()=>skillsDrawer(ctx)
  $('[data-settings]').onclick=()=>config(ctx)
  function find(){
    const q=picker.value.trim().toLowerCase()
    const candidates=ctx.catalog.filter(d=>d.viewer_rel_path.endsWith('.pdf')&&[d.id,d.title_en,d.title_zh,d.team_label,d.doi_or_arxiv,...d.authors].join(' ').toLowerCase().includes(q))
    results.hidden=false
    results.innerHTML=candidates.map(d=>{
      const exists=rows.some(r=>r.id===d.id)
      const tex=!exists&&/arxiv:/i.test(d.doi_or_arxiv)
      return `<button data-pick="${d.id}"><span>${esc(d.title_zh)}</span><small>${exists?'打开译本':'发起精译'}</small></button>${tex?`<button data-tex-id="${d.id}">优先拉取 arXiv .tex 官方源码 <small>${esc(d.doi_or_arxiv)}</small></button>`:''}`
    }).join('')||'<p>无匹配的 PDF 文献</p>'
  }
  picker.onfocus=picker.oninput=find
  picker.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();results.hidden=true;picker.blur()}
    if(e.key==='Enter'&&!e.isComposing&&!results.hidden)results.querySelector('button')?.click()
  }
  $('.bi-select').addEventListener('focusout',e=>{
    if(!e.currentTarget.contains(e.relatedTarget))results.hidden=true
  })
  results.onclick=e=>{
    const source=e.target.closest('[data-tex-id]')
    if(source){results.hidden=true;return pull({catalog_id:source.dataset.texId})}
    const id=e.target.closest('[data-pick]')?.dataset.pick
    if(!id)return
    results.hidden=true
    if(rows.some(r=>r.id===id))read(ctx,id)
    else runAction(ctx,{id},refresh)
  }
  list.onclick=async e=>{
    const row=rows.find(r=>r.id===e.target.closest('[data-work]')?.dataset.work)
    if(!row)return
    if(e.target.closest('[data-bind-citation]'))return lookup(row)
    if(e.target.closest('[data-pack]'))return skillsDrawer(ctx,{kind:'edition',doc_id:row.id})
    if(e.target.closest('[data-open]'))return read(ctx,row.id)
    if(e.target.closest('[data-run]'))return runAction(ctx,row,refresh)
    if(!e.target.closest('[data-delete]'))return
    const {docs,boards,prefs}=ctx.state,entry=docs[row.id]
    const external=!row.catalog_id
    const pins=boards.flatMap(b=>b.items).filter(i=>i.doc_id===row.id)
    if(!row.preset&&(pins.some(i=>external||i.block_id)||entry?.highlights?.some(h=>external||h.block_id)))
      return ctx.toast('请先移除关联的双语高亮与专题证据。')
    if(external&&(entry?.note?.trim()||entry?.favorite||entry?.tags?.length||entry?.status&&entry.status!=='unread'))
      return ctx.toast('请先备份并移除此文的个人笔记和研读记录。')
    const name=row.preset?'重置个人修订，恢复内置译本':row.catalog_id?'删除本机生成的译本':'删除外部原件及本机译本'
    if(!confirm(name+'？此操作无法撤销。'))return
    let removed=false
    try{
      if(external&&entry){delete docs[row.id];ctx.save()}
      await ctx.flushNotes()
      await call(ctx,'delete',{id:row.id})
      removed=true
      if(external&&prefs.lastDoc===row.id){delete prefs.lastDoc;ctx.save()}
      if(row.preset&&pins.some(i=>i.block_id&&i.kind==='equation')){
        const restored=await ctx.get(address(row.id))
        const blocks=new Map(restored.sections.flatMap(s=>s.blocks.map(b=>[b.block_id,b])))
        for(const pin of pins)if(pin.block_id&&pin.kind==='equation')pin.latex=blocks.get(pin.block_id).latex
        ctx.save()
      }
      await refresh()
      ctx.toast('已'+name)
    }catch(e){
      if(!removed&&external&&entry){docs[row.id]=entry;ctx.save()}
      showError(root,e)
    }
  }
  refresh()
  return ()=>{active=false;clearTimeout(timer)}
}

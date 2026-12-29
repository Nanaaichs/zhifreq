import {esc,rich,math} from './article.js'
import {mathSource} from './anchors.js'
import {chooseBoard} from './highlights.js'
import {skillsDrawer} from './skills_drawer.js'
import {withKey,enginePill} from './bilingual_workshop.js'
import {icon} from './icons.js'

const selectors={bilingual:'.bi-media[data-kind="equation"]',guide:'.rd-equation',edition:'.math-block[data-block]',atlas:'.at-formula'}
const norm=tex=>tex.trim().replace(/\s+/g,' ')
const digest=async tex=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(norm(tex)))
  return [...new Uint8Array(bytes,0,8)].map(n=>n.toString(16).padStart(2,'0')).join('')
}
let request,index=new Map()
function hydrate(data){
  const next=new Map(data.derivations.map(d=>[d.formula_key,d]))
  for(const [key,target] of Object.entries(data.aliases))next.set(key,next.get(target))
  index=next
  for(const button of document.querySelectorAll('[data-dv-open]'))button.syncRecord?.()
}
function fetchIndex(ctx){
  if(!request)request=ctx.get('/api/derivations').then(hydrate).catch(e=>{request=null;throw e})
  return request
}

export function ensureDerivationStyles(){
  if(!document.getElementById('dv-css')){
    const link=document.createElement('link')
    link.id='dv-css';link.rel='stylesheet';link.href=new URL('./derivation.css',import.meta.url)
    document.head.append(link)
  }
}

// Bind anchors from the original document, never from math in an open derivation.
export function mountDerivations(ctx,root,kind,id,edition){
  const nodes=[...root.querySelectorAll(selectors[kind])]
  if(!nodes.length)return
  ensureDerivationStyles()
  const equations=kind==='bilingual'?edition.sections.flatMap(s=>s.blocks.filter(b=>b.kind==='equation'&&b.latex).map(b=>({
    ...b,label:'式 ('+b.eq_num+')',section:s.title_zh||s.title_en||'双语全文'
  }))):kind==='guide'?ctx.guides[id].reading_navigation.key_equations:
    kind==='edition'?nodes.map((n,i)=>({label:'正文第 '+(i+1)+' 式',page:+n.dataset.sourcePage,latex:mathSource(n),section:n.dataset.chapter})):null
  const ready=fetchIndex(ctx)
  Promise.all(nodes.map(async(node,i)=>{
    if(node.querySelector('[data-dv-open]'))return
    const doc=node.dataset.atId||id
    const rows=equations||ctx.atlasById[doc].formulas
    const pos=kind==='atlas'?+node.dataset.atIndex:kind==='bilingual'?rows.findIndex(b=>b.block_id===node.dataset.key):i
    const eq=rows[pos]
    if(!eq?.latex)return
    const token=kind==='edition'?await digest(eq.latex):eq.block_id||pos
    const key=[doc,kind,token].join(':')
    const anchor=kind==='bilingual'?{block_id:eq.block_id}:{[kind+'_index']:pos}
    const target={doc_id:doc,source_kind:kind,latex:eq.latex,...anchor}
    if(kind==='edition')target.formula_hash=token
    const pin={kind:'equation',doc_id:doc,page:eq.page,latex:eq.latex,label:eq.label||eq.title,
      section:eq.section||(kind==='guide'?'导学速览 · 关键公式':'仿真与公式图鉴'),
      ...(kind==='edition'?{block:+node.dataset.block}:anchor)}
    await ready
    if(node.isConnected&&!node.querySelector('[data-dv-open]'))bind(ctx,node,key,target,pin,rows.slice(0,pos))
  })).catch(e=>ctx.toast('推导索引读取失败 · '+e.message))
}

const action=(name,label,glyph='')=>`<button type="button" data-dv="${name}">${glyph?icon(glyph,14):''}${label}</button>`
const chain=d=>[...d.prior_equations.map(v=>v.label),d.target_label].join(' → ')
const head=(n,title)=>`<div class="dv-title"><span>${n}</span>${title}</div>`
function content(d,alias){
  return `<div class="dv-head"><div><span class="dv-badge">${d.preset?'预置标杆':d.engine_mode==='dsh_agent'?'Harness 闭环验算':'Thinking 验算'}</span><strong>${esc(chain(d))}</strong></div>
    <div class="dv-actions">${action('ask','跨式搭桥 / 追问重推','layers')}${action('note','记入本文笔记','pen')}${action('pin','钉入专题','pin')}${d.preset?'':action('delete','重置 / 删除缓存')}${action('close','收起')}</div></div>
    ${alias?`<div class="dv-alias">关联推导 · 对应原式 ${math(d.target_latex)}</div>`:''}
    ${d.question?`<div class="dv-question">${esc(d.question)}</div>`:''}
    ${derivationBody(d)}`
}

export function derivationBody({dimensions:m,steps,intuition_code:c}){
  return `<div class="dv-main">
    ${head('01','矩阵与张量维度配平')}
    <div class="dv-dims"><div class="dv-scroll"><table class="dv-table"><thead><tr><th>符号</th><th>维度形状</th><th>数域</th><th>物理含义</th></tr></thead><tbody>
      ${m.symbols.map(s=>`<tr><td>${math(s.symbol_latex)}</td><td>${math(s.shape_latex)}</td><td>${rich(s.domain_zh)}</td><td>${rich(s.meaning_zh)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="dv-audit"><div class="dv-chain">${math(m.chain_latex,true)}</div><div><b>量纲审计</b>　${rich(m.audit_zh)}</div></div></div>
    ${head('02','逐行跳步代数推导')}
    <div class="dv-steps">${steps.map(s=>`<div class="dv-step">
      <div><span class="dv-num">${String(s.step_no).padStart(2,'0')}</span><b>${rich(s.title_zh)}</b><div><span class="dv-tag" data-tag="${esc(s.tag)}">${esc(s.tag)}</span></div></div>
      <div class="dv-eq">${math(s.latex,true)}</div><div class="dv-explain">${rich(s.note_zh)}</div></div>`).join('')}</div>
    ${head('03','物理直觉 · 失效边界 · 代码张量映射')}
    <div class="dv-notes"><div><b>物理直觉</b>　${rich(c.intuition_zh)}</div><div><b>失效边界与极性暗坑</b>　${rich(c.boundary_zh)}</div></div>
    <div class="dv-code">${action('copy','复制代码','copy')}<code>${esc(c.code_py)}</code></div></div>`
}

function picker(prior,d){
  return `<div class="dv-head"><strong>跨式搭桥与量纲验算</strong><div class="dv-actions">${d?action('back','返回已存推导'):''}${action('close','收起')}</div></div>
    <form class="dv-pick"><b>${prior.length?'勾选同篇前序公式':'当前为首式，可直接推导'}</b>
    <div class="dv-priors">${prior.map((p,i)=>`<label title="${esc(p.latex)}"><input type="checkbox" value="${i}" ${d?.prior_equations.some(v=>norm(v.latex)===norm(p.latex))?'checked':''}>${esc(p.label||p.title)}</label>`).join('')}</div>
    <textarea rows="2" maxlength="1600" placeholder="可选追问，例如为什么这里矩阵逆可以化为标量除法？">${esc(d?.question||'')}</textarea>
    <div class="dv-send"><span role="status">只发送原式、所选前序式与相关上下文至已配置的模型。</span><button class="btn primary">开始 Thinking 推导演算</button></div>
    <div class="dv-engine"><span data-engine-pill></span><button type="button" class="btn" data-dv="pack">导出 Agent 任务包</button></div></form>`
}

function markdown(d){
  const m=d.dimensions,c=d.intuition_code
  return [`### ${chain(d)} · ${d.preset?'预置推导':'Thinking 验算'}`,d.question,'$$\n'+d.target_latex+'\n$$',
    m.symbols.map(s=>`- $${s.symbol_latex}$　$${s.shape_latex}$　${s.domain_zh}，${s.meaning_zh}`).join('\n'),
    '$$\n'+m.chain_latex+'\n$$',m.audit_zh,...d.steps.map(s=>`**${s.step_no}. ${s.title_zh}（${s.tag}）**\n\n$$\n${s.latex}\n$$\n\n${s.note_zh}`),
    c.intuition_zh,c.boundary_zh,'```python\n'+c.code_py+'\n```'].filter(Boolean).join('\n\n')
}
function bind(ctx,node,key,target,pin,prior){
  const button=document.createElement('button')
  button.type='button'
  button.dataset.dvOpen=key
  const tools=node.querySelector('.bi-tools,footer')||node
  tools.append(button)
  let panel,row
  function label(){
    button.setAttribute('aria-expanded',String(!!panel))
    button.textContent=panel?'收起推导':row?'✓ 已存推导 · 展开':'推导与量纲验算'
  }
  const close=()=>{
    panel?.remove();panel=null
    label()
    if(target.source_kind==='atlas')button.scrollIntoView({block:'nearest',container:'nearest'})
  }
  button.syncRecord=()=>{
    const next=index.get(key)
    // A manually edited source may keep its ID but no longer match the saved expression.
    row=next?.formula_key===key&&norm(next.target_latex)!==norm(target.latex)?null:next
    button.classList.toggle('dv-saved',!!row)
    label()
    if(panel&&!panel.querySelector('form'))show()
  }
  button.syncRecord()
  button.onclick=()=>panel?close():show()
  function show(ask=false){
    if(!panel){
      panel=document.createElement('div');panel.className='dv-panel'
      node.append(panel)
      label()
      panel.onclick=click
      panel.onsubmit=submit
    }
    panel.innerHTML=ask||!row?picker(prior,row):content(row,row.formula_key!==key)
    enginePill(ctx,panel)
    if(ask)panel.querySelector('textarea').focus({preventScroll:true})
    const top=panel.getBoundingClientRect().top
    if(top>innerHeight*.65||top<80){
      // Keep the global navigation fixed, even when a two-column card expands to full width.
      const viewport=node.closest('.bi-scroll,.rd-text,.rd-guide-body,#workspace')
      const offset=top-viewport.getBoundingClientRect().top-12
      viewport.scrollBy({top:offset,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    }
  }
  async function click(e){
    const act=e.target.closest('[data-dv]')?.dataset.dv
    if(!act)return
    if(act==='close'){close();button.focus({preventScroll:true});return}
    if(act==='ask'||act==='back')return show(act==='ask')
    if(act==='pack'){
      try{await skillsDrawer(ctx,{kind:'derivation',formula:formula(panel.querySelector('form'))})}
      catch(err){ctx.toast(err.message)}
      return
    }
    if(!row)return
    const c=row.intuition_code
    if(act==='copy')return ctx.copy(c.code_py)
    if(act==='note'){
      const doc=ctx.docState(target.doc_id)
      doc.note=[doc.note.trimEnd(),markdown(row)].filter(Boolean).join('\n\n')+'\n'
      const field=document.querySelector('#rd-note,.bi-notebook textarea')
      if(field){field.value=doc.note;field.dispatchEvent(new Event('input',{bubbles:true}))}
      ctx.save();ctx.toast('已追加到本文研读笔记')
    }
    if(act==='pin'){
      const remark=[chain(row),row.dimensions.audit_zh,...row.steps.map(s=>s.tag+' · '+s.title_zh+'　$'+s.latex+'$'),c.boundary_zh].join('\n')
      chooseBoard(ctx,{...pin,remark:remark.length<=3000?remark:c.boundary_zh.slice(0,3000)},pin.label)
    }
    if(act==='delete'&&confirm('删除这条个人推导？如有预置版本，将自动恢复。')){
      try{hydrate(await ctx.post('derivations/delete',{formula_key:row.formula_key}))}
      catch(err){ctx.toast(err.message)}
    }
  }
  function formula(form){
    const selected=[...form.querySelectorAll(':checked')].map(n=>prior[+n.value])
    if(selected.length>12)throw new Error('最多选择 12 个前序式')
    const prior_equations=selected.map(p=>p.block_id?{block_id:p.block_id}:{latex:p.latex})
    const question=form.querySelector('textarea').value.trim()
    return {...target,prior_equations,question}
  }
  async function submit(e){
    e.preventDefault()
    const form=e.target,submit=form.querySelector('.primary'),status=form.querySelector('[role=status]')
    submit.disabled=true
    try{
      const input=formula(form)
      await withKey(ctx,async cfg=>{
        status.textContent=cfg.engine_mode==='dsh_agent'?'本机 Harness 正在推导并验算…':'正在推导并校验公式…'
        await ctx.post('derivations/derive',{...input,engine_mode:cfg.engine_mode})
        request=null
        await fetchIndex(ctx)
        if(form.isConnected)show()
      })
    }catch(err){status.textContent=err.message;status.classList.add('bi-danger')}
    finally{submit.disabled=false}
  }
}

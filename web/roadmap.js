const codes=['3GPP 工业标尺','物理层 AI 接收机','无线基础与世界模型','NTN 同步与接入','ISAC 与终端感知']
const colors=['slate','indigo','indigo','teal','amber']
const shortPlans=['WFM 与 AI 接收机','NTN × 学习型接收机','世界模型 × ISAC']
const role={anchor:'锚点',core:'核心',contrast:'对照',bridge:'桥梁'}
const status={unread:'未读',reading:'在读',done:'已精读'}
const pad=n=>String(n).padStart(2,'0')
export function roadModes(icon,graph=false){
  return `<div class="road-modes" role="group" aria-label="路线图视图">
    <a href="#/roadmap" data-road-mode="list" ${!graph?'aria-current="page"':''}>${icon('list',15)}闯关列表</a>
    <a href="#/roadmap?view=graph" data-road-mode="graph" ${graph?'aria-current="page"':''}>${icon('map',15)}血脉演化图谱</a>
  </div>`
}
export function concept(ctx,id){
  const {icon,esc,rich,math,terms,byId}=ctx
  const c=ctx.roadmap.concept_cards.find(x=>x.id===id)
  if(!c)return
  ctx.modal('高阶概念卡　/　'+c.id.toUpperCase(),`<div class="concept-sheet">
    <h2>${esc(c.title_zh)}</h2><p class="concept-en">${esc(c.title_en)}</p>
    <p>${rich(c.why_needed)}</p><div class="card-equation">${math(c.core_math_latex,true)}</div>
    ${ctx.labLinks('cards',id)}
    <h3>物理直觉与误用辨析</h3>${c.intuition_and_pitfalls.split(/\n+/).map(s=>'<p>'+rich(s)+'</p>').join('')}
    <h3>关联术语</h3>${c.related_terms.map(key=>`<button class="chip" data-term="${key}">${esc(terms.find(t=>t.id===key).zh)}</button>`).join('')}
    <h3>回到文献</h3>${c.related_papers.map(key=>`<button data-doc="${key}">${esc(byId[key].title_zh)} ${icon('arrow-up-right')}</button>`).join('')}</div>`,'sheet')
}
export function roadmap(root,ctx,params){
  const {tracks,concept_cards:cards,recommended_schedules:plans}=ctx.roadmap
  const {icon,rich,esc,byId,guides,state}=ctx
  const custom=!!ctx.pack.scope
  const codesHere=custom?tracks.map(t=>t.title):codes
  const all=tracks.map(t=>t.milestones.flatMap(m=>m.papers.map(p=>p.id)))
  const previous=ctx.routeMemory
  let track=tracks.findIndex(t=>t.id===params.track), plan=-1, week=-1
  if(previous&&!params.track)({track,plan,week}=previous)
  const done=ids=>ids.filter(id=>state.docs[id]?.status==='done').length
  const last=()=>byId[state.prefs.lastDoc]
  function docRow(p){
    const d=byId[p.id],g=guides[p.id],u=state.docs[p.id]||{},s=u.status||'unread'
    return `<article class="map-doc">
      <button class="paper-open" data-doc="${p.id}">
        <span class="paper-glyph">${icon(s==='done'?'check':'file',20)}</span>
        <span class="map-copy">
          <span class="map-name"><b>${esc(d.title_zh)}</b><small class="map-role" title="${p.role}">${role[p.role]}</small></span>
          <span class="map-en" lang="en">${esc(d.title_en)}</span>
          <span class="map-meta">${esc([...new Set([d.team_label,d.year,d.venue])].filter(Boolean).join('　·　'))}<i></i>${icon('clock',13)} ${g.reading_time_min} 分钟</span>
        </span>
        <span class="paper-status ${s}"><i></i>${status[s]}</span>${icon('chevron-right',16)}
      </button>
      <button data-fav="${p.id}" class="icon-btn mark-fav" aria-pressed="${!!u.favorite}" title="重点收藏" aria-label="重点收藏">${icon('star',16)}</button>
      <details class="purpose"><summary>研读目的与掌握目标 ${icon('chevron-down',14)}</summary>
        <p><b>选读理由</b>${rich(p.why_here)}</p><p><b>掌握目标</b>${rich(p.takeaway_target)}</p></details>
    </article>`
  }
  function unit(t,m,midx,papers){
    const ids=papers.map(p=>p.id),n=done(ids)
    return `<section class="milestone" id="${m.milestone_id}">
      <div class="unit-head">
        <span class="unit-num">${pad(midx+1)}</span>
        <div><h3>${esc(m.title)}</h3><p>${rich(m.goal)}</p></div>
        <span class="unit-count">${n===ids.length?icon('check'):'已读'} ${n} / ${ids.length}</span>
      </div>
      ${papers.map(docRow).join('')}
      <footer>
        <div class="unit-extras" ${m.concept_card_ids.length?"":"hidden"}>
          <span>${icon('layers',16)} 概念卡</span>
          ${m.concept_card_ids.map(id=>{const c=cards.find(x=>x.id===id);return `<button data-card-id="${id}" title="${esc(c.title_zh)}">${esc(c.title_zh.split(/[，、与]/)[0])} ${icon('arrow-up-right',13)}</button>`}).join('')}
        </div>
        <details class="challenge"><summary>${icon('help',16)} 通关自测 ${icon('chevron-down',14)}</summary><p>${rich(m.checkpoint_question)}</p>
          ${ids.map(id=>`<button data-doc="${id}">${esc(byId[id].title_zh)} ${icon('arrow-up-right',13)}</button>`).join('')}</details>
      </footer>
    </section>`
  }
  function draw(){
    const w=plans[plan]?.weeks
    const selected=w&&new Set((week<0?w:[w[week]]).flatMap(x=>x.doc_ids))
    const show=id=>!selected||selected.has(id)
    const nav=tracks.map((t,i)=>{
      const ids=all[i].filter(show)
      return `<button class="route-link ${colors[i%colors.length]}" data-track="${i}" aria-pressed="${track===i}" ${ids.length?'':'disabled'}>
        <span class="route-dot"></span>
        <span><small>${t.code.toUpperCase()}</small>${esc(codesHere[i])}</span><span>${done(ids)}/${ids.length}</span>
      </button>`
    }).join('')
    const flow=tracks.map((t,i)=>{
      if((track>=0&&i!==track)||!all[i].some(show))return ''
      const ids=all[i].filter(show)
      const hours=ids.reduce((s,id)=>s+guides[id].reading_time_min,0)/60
      return `<div class="track-block ${colors[i%colors.length]}">
        <div class="track-heading">
          <span class="stage-code">${t.code.toUpperCase()}</span>
          <h2>${esc(t.title.split('｜').pop())}</h2>
          <span class="track-size">${ids.length} 篇 <i>·</i> 约 ${+hours.toFixed(1)} 小时</span>
        </div>
        ${track===i?'<p class="route-aim">'+rich(t.positioning)+'</p>':''}
        ${t.milestones.map((m,j)=>{const papers=m.papers.filter(p=>show(p.id));return papers.length?unit(t,m,j,papers):''}).join('')}
      </div>`
    }).join('')
    root.innerHTML=`<div class="page route-page">
      <div class="road-mode-bar">${roadModes(icon)}</div>
      <div class="route-banner">
        <div class="banner-copy"><div class="eyebrow"><i></i> READING ROADMAP</div>
          <h1>研读路线图</h1>
          <p>${custom?esc(ctx.pack.subtitle):'从 3GPP 标准出发，主攻 AI 接收机与无线基础模型，连接 NTN 同步接入和 ISAC 终端感知。'}</p>
        </div><img src="/web/orbit.svg" alt="" class="orbit">
      </div>
      <div class="curriculum">
        ${plans.length?'':`<div class="pack-start"><strong>${ctx.pack.is_starter?'原创示例 · CC BY 4.0':'我的学科包'}</strong><a class="btn" href="#/library?wizard=1">客制化建库</a>
          ${ctx.pack.is_starter?`<a class="btn primary" href="#/reader?id=${ctx.defaultDoc}&mode=bilingual">打开双语对读 →</a>`:'<a class="btn primary" href="#/library?tab=bilingual">打开精译书架 →</a>'}</div>`}
        <div class="plans" ${plans.length?'':'hidden'}><strong>${icon('calendar',18)} 研读课表</strong>
          <button data-plan="-1" aria-pressed="${plan<0}">自主研读</button>
          ${plans.map((p,i)=>`<button data-plan="${i}" aria-pressed="${plan===i}"><b>${'ABC'[i]}</b>${shortPlans[i]}<small>${p.weeks.length} 周 · ${p.weeks.flatMap(w=>w.doc_ids).length} 篇</small></button>`).join('')}
        </div>
        ${w?`<div class="week-panel"><h3>${esc(plans[plan].title)}</h3>
          <button data-week="-1" aria-pressed="${week<0}">全部周次</button>
          ${w.map((v,j)=>`<button data-week="${j}" aria-pressed="${week===j}">第 ${v.week} 周 · ${v.doc_ids.length} 篇</button>`).join('')}
          ${w.map((v,j)=>week>=0&&j!==week?'':`<section><p><b>第 ${v.week} 周　</b>${rich(v.deliverable)}</p>
          <div>${v.doc_ids.map((id,k)=>`<button title="${esc(byId[id].title_zh)}" class="chip" data-doc="${id}">${k+1}. ${esc(byId[id].title_zh.split(/[：　]/)[0].slice(0,19))}</button>`).join('')}</div></section>`).join('')}</div>`:''}
      </div>
      <div class="route-body">
        <aside class="route-nav"><div class="nav-label">学习路线 <span>${tracks.reduce((n,t)=>n+t.milestones.length,0)} 个关卡</span></div>
          <button data-track="-1" class="route-all" aria-pressed="${track<0}">${icon('layers',17)}全部路线<span>${all.flat().filter(show).length} 篇</span></button>${nav}
          <button class="supply-all" data-supply ${cards.length?'':'hidden'}>${icon('bulb',17)} 高阶概念卡 <span>${cards.length} ${icon('chevron-right',14)}</span></button>
          ${last()?`<button class="resume-link" data-doc="${last().id}"><b>${icon('book',16)} 继续研读 ${icon('arrow-right',15)}</b>${esc(last().title_zh)}</button>`:''}
        </aside>
        <div class="route-flow">${flow}</div>
      </div>
    </div>`
  }
  function click(e){
    const el=e.target.closest('[data-track],[data-plan],[data-week],[data-fav],[data-supply]')
    if(!el)return
    const d=el.dataset
    if(d.fav){
      const u=ctx.docState(d.fav)
      u.favorite=!u.favorite;el.setAttribute('aria-pressed',u.favorite);ctx.save();return
    }
    if('supply' in d)return ctx.modal('高阶概念卡',`<div class="supply-index">${cards.map((c,i)=>`<button data-card-id="${c.id}"><b>${pad(i+1)}</b>${esc(c.title_zh)}${icon('chevron-right')}</button>`).join('')}</div>`,'sheet')
    if(d.track){track=Number(d.track);draw();root.scrollTop=Math.min(root.scrollTop,root.querySelector('.route-body').offsetTop-root.offsetTop-24)}
    if(d.plan){plan=plan===Number(d.plan)?-1:Number(d.plan);week=track=-1;draw();root.scrollTop=0}
    if(d.week){week=Number(d.week);track=-1;draw()}
  }
  draw()
  if(previous&&!params.track){
    for(const key of previous.expanded){
      const details=root.querySelectorAll('.milestone details')[key]
      if(details)details.open=true
    }
    root.scrollTop=previous.scroll
  }
  root.addEventListener('click',click)
  return ()=>{
    const expanded=Array.from(root.querySelectorAll('.milestone details')).flatMap((d,i)=>d.open?[i]:[])
    ctx.routeMemory={track,plan,week,scroll:root.scrollTop,expanded}
    root.removeEventListener('click',click)
  }
}

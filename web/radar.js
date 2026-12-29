import {ingestArxiv,read} from './bilingual_workshop.js'
// Remote queries require an explicit refresh or DOI lookup.
const tabs = {feed:'增量雷达', watch:'顶刊·工业界·团队巡检墙', pool:'候选池与双向桥接', databases:'专业数据库与基准集'}
const sources = {arxiv:'arXiv', openalex:'OpenAlex IEEE', crossref:'Crossref'}
const tracks = {wfm_ai_rx:'WFM / AI 接收机', ntn_sync_prach:'NTN 同步接入', isac_bistatic:'ISAC 双基地感知'}
const actions = {saved:['star','候选'], intake:['download','待入库'], skipped:['minus','跳过降权']}
const pad = n=>String(n).padStart(2,'0')
const stamp = (d=new Date())=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${d.toTimeString().slice(0,8)}`
const dateText = s=>s?.slice(0,16).replace('T',' ')||''
function age(s){
  const t=Date.parse(s)
  return Number.isFinite(t)?Math.max(0,Math.floor((Date.now()-t)/86400000)):Infinity
}
function keywords(s){
  return [...new Set(s.split(/[,，;；、\n]/).map(x=>x.trim()).filter(Boolean))]
}
function external(url){
  try{
    const u=new URL(url)
    return u.protocol==='https:'&&!u.username&&!u.password?u.href:''
  }catch{return ''}
}
async function request(path,body){
  const res=await fetch('/api/'+path,body?{
    method:'POST',headers:{'Content-Type':'application/json'},body,
    keepalive:path==='radar-state'&&new Blob([body]).size<60000
  }:{})
  if(!res.ok)throw new Error((await res.json().catch(()=>null))?.error||'雷达请求失败 · '+res.status)
  return res.json()
}
// Finish outstanding local changes even when the reader changes views.
let writes=Promise.resolve()
function commit(path,body){
  const task=writes.then(()=>request(path,body))
  writes=task.catch(()=>{})
  return task
}

export function radar(root,ctx,params={}){
  const {esc,icon,radar_sources:config}=ctx
  const journalCount=config.ieee_journals.length
  const groups=[
    [`IEEE 期刊 · Early Access · ${journalCount} 本`,config.ieee_journals],
    [ctx.pack.preset?'学会、会议与标准':'3GPP RAN1 与工业界研发',config.industry_and_3gpp],
    [ctx.pack.preset?'开源工具与实验平台':'核心学者团队与开源基线',config.teams_and_repos]
  ]
  let tab=Object.hasOwn(tabs,params.tab)?params.tab:'feed'
  let state, full=false, overdue=false, refreshing=false, disposed=false
  let redrawPool=false, changes={}, revision=0, sent=0, saving, delay, refreshError=''
  const draftKey=ctx.role==='viewer'?'zhifreq.v1.viewer.radarDraft':'zhifreq.v1.radarDraft'
  const container=document.createElement('section')
  container.className='page collection radar'
  container.innerHTML=`<header class="col-header">
    <h1>前沿雷达</h1>
    <div class="rad-exports" hidden>
      <a class="btn" download href="/api/export/profile.json">${icon('download',15)}导出 PaperFlow 画像 JSON</a>
      <a class="btn" download href="/api/export/profile.md">${icon('file',15)}导出学者画像 Markdown</a>
      <a class="btn primary" download href="/api/export/intake.md">${icon('download',15)}导出待入库精读任务单</a>
    </div></header>
    <div class="col-tabbar"><div class="col-tabs" aria-label="雷达功能">${Object.entries(tabs).map(([key,label])=>
      `<button data-radar-tab="${key}" aria-pressed="${key===tab}">${label}</button>`).join('')}</div>
      <span data-radar-save="idle" role="status"></span></div>
    <div class="rad-error" role="alert" hidden></div>
    <div class="rad-main"><p class="boot">正在读取本地雷达记录…</p></div>`
  root.replaceChildren(container)
  const $=s=>container.querySelector(s)
  const main=$('.rad-main'), indicator=$('[data-radar-save]')
  function link(url,label){
    const href=external(url)
    return href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}${icon('arrow-up-right',13)}</a>`:''
  }
  const due=s=>age(state.checked_sources[s.id])>14
  const notice=(message,kind='idle')=>{
    indicator.dataset.radarSave=kind
    indicator.textContent=message
  }
  function issue(message=''){
    const err=$('.rad-error')
    err.hidden=!message
    err.innerHTML=message?`${icon('alert',15)}<span>${esc(message)}</span> <button data-radar-retry>重试保存</button>`:''
  }
  function controls(){
    const p=state.prefs
    const options=(numbers,label,value)=>numbers.map(n=>`<option value="${n}" ${value===n?'selected':''}>${label(n)}</option>`).join('')
    return `<div class="rad-panel">
      <fieldset class="rad-controls" ${refreshing?'disabled':''}>
        <select data-radar-days aria-label="检索时间窗">${options([7,14,30],n=>'近 '+n+' 天',p.days)}</select>
        <div class="rad-tracks" role="group" aria-label="检索方向">${Object.keys(config.query_profiles).map(k=>
          `<button data-radar-track="${esc(k)}" aria-pressed="${p.tracks.includes(k)}">${icon('check',13)}${esc(tracks[k]||config.query_profiles[k].label||ctx.pack.domains[k]||k)}</button>`).join('')}</div>
        <label class="rad-words">${icon('plus',15)}<input data-radar-keywords aria-label="增补关键词" placeholder="增补关键词，用逗号分隔" title="最多 10 个，每个不超过 60 字" value="${esc(p.custom_keywords.join(', '))}"></label>
        <select data-radar-budget aria-label="展示预算">${options([12,20,0],n=>n?'Top '+n:'全部',p.budget)}</select>
        <button class="btn primary" data-radar-refresh>${icon('rotate',16)}${refreshing?'拉取中…':'拉取最新增量'}</button>
      </fieldset>
      <div class="rad-line"><div class="rad-status" aria-live="polite"></div>
      <span class="rad-private">仅主动拉取时向题录接口发送检索条件，个人笔记留在本机。</span></div>
    </div><div class="rad-results"></div>`
  }
  function sourceStatus(feed){
    return Object.entries(sources).map(([key,label])=>{
      const s=feed.statuses?.[key]
      const status=refreshing?'pending':s?.status
      const result={pending:'拉取中',ok:(s?.count||0)+' 条',error:'出错',timeout:'超时'}[status]||'未拉取'
      return `<span data-status="${esc(status)}" title="${esc(s?.message)}"><i></i>${label}　${result}</span>`
    }).join('')
  }
  function paper(item,index,compact=false){
    const id=esc(item.id), fb=state.feedback[item.id]
    const catalog=ctx.byId[item.in_catalog_id]
    const doi=item.doi?'https://doi.org/'+item.doi.split('/').map(encodeURIComponent).join('/'):''
    const key=(item.arxiv_id||item.url?.match(/^https:\/\/arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i)?.[1]||'').replace(/^arxiv:\s*|\.pdf$/gi,'')
    const preprint=key?'https://arxiv.org/abs/'+key:''
    const local=key&&ctx.shelf?.find(r=>{
      const ref=r.doi_or_arxiv?.replace(/^arxiv:\s*/i,'')
      return ref===key||(!/v\d+$/.test(key)&&ref?.replace(/v\d+$/,'')===key)
    })
    const titleZh=item.title_zh||catalog?.title_zh
    const tags=(item.reasons||[]).map(s=>`<span>${esc(s)}</span>`).join('')
    const tools=Object.entries(actions).map(([action,[glyph,label]])=>{
      const picked=fb?.action===action
      return `<button data-feedback="${action}" aria-pressed="${picked}" title="${picked?'取消':''}${label}">${icon(glyph,15)}${label}</button>`
    }).join('')
    return `<article class="rad-item" data-item-id="${id}">
      ${compact?'':`<span class="rad-index">${pad(index+1)}</span>`}
      <div class="rad-copy">
        <div class="rad-meta">
          <span class="rad-venue" data-track-color="${esc(item.tracks?.[0])}">${esc(item.venue||sources[item.source])}</span>
          <time>${esc(item.published)}</time>
          ${item.sources?.length>1?`<span>${item.sources.map(k=>esc(sources[k]||k)).join(' · ')}</span>`:''}
          ${catalog?`<button class="col-link" data-doc="${esc(catalog.id)}">已收录 · 查看中文读本 ${icon('book',14)}</button>`:''}
          ${item.archived?'<span>历史候选</span>':''}
          ${fb?.action==='skipped'?'<span>已跳过</span>':''}
          ${!item.eligible&&!compact&&!catalog&&!fb?'<span>当前筛选范围外</span>':''}
          ${!compact?`<span class="rad-score">推荐分 <b>${esc(item.score)}</b></span>`:''}
        </div>
        ${titleZh&&titleZh!==item.title?`<h3>${esc(titleZh)}</h3>`:''}
        <h3 lang="en">${esc(item.title)}</h3>
        <p class="rad-authors">${esc(item.authors.join(', '))}</p>
        ${!compact&&tags?`<div class="rad-reasons">${tags}</div>`:''}
        <div class="rad-foot">
          ${item.abstract?`<details><summary>摘要 ${icon('chevron-down',13)}</summary><p>${esc(item.abstract)}</p></details>`:''}
          ${doi?link(doi,'DOI 原文'):''}${preprint?link(preprint,'arXiv'):''}
          ${!doi&&!preprint?link(item.url,'查看原文'):''}
          ${!catalog&&key?`<button class="btn rad-ingest" data-arxiv="${esc(key)}" data-on-shelf="${esc(local?.id||'')}">${local?'打开无损原版 / 双语版 ↗':'拉取源码+PDF 入库'}</button>`:''}
          ${!catalog?`<div class="rad-actions">${tools}</div>`:''}</div>
        ${compact?`<label class="rad-note">${fb.action==='saved'?'候选备注':'入库理由'}
          <textarea data-radar-note="${id}" rows="2" maxlength="500" placeholder="写下要复核的假设、对标基线或入库理由">${esc(fb.note)}</textarea></label>`:''}
      </div></article>`
  }
  function emptyFeed(){
    const attempted=state.cached_feed.attempted_at||refreshError
    return `<section class="rad-empty" data-radar-empty>
      <svg class="rad-orbit" width="112" height="112" viewBox="0 0 112 112" fill="none" stroke="currentColor" aria-hidden="true">
        <g opacity=".38"><circle cx="56" cy="56" r="47"/><circle cx="56" cy="56" r="32"/><circle cx="56" cy="56" r="16"/>
          <path d="M56 4v104M4 56h104" stroke-dasharray="2 4"/></g>
        <path d="M56 56 89 23A47 47 0 0 0 56 9Z" fill="currentColor" fill-opacity=".07" stroke="none"/>
        <path d="m56 56 33-33" stroke-width="1.5"/>
        <circle cx="56" cy="56" r="3" fill="currentColor"/><circle cx="78" cy="34" r="3.5" fill="var(--paper)" stroke-width="1.5"/>
        <circle cx="36" cy="81" r="3" fill="var(--teal)" stroke="none"/><circle cx="42" cy="48" r="2.5" fill="var(--amber)" stroke="none"/>
      </svg><div><h2>${refreshing?'正在检索开放题录':attempted?'未能取得题录，请稍后重试':'离线待命，尚未拉取题录'}</h2>
      <p>${refreshing?'三个来源独立返回结果。各来源的拉取状态将显示在上方。':`点击「拉取最新增量」，检索 arXiv 预印本和${journalCount?journalCount+' 本 IEEE 期刊的':'公开期刊'}题录。`}</p>
      <p>下次打开时直接读取本地缓存。已收录文献和已跳过条目不占推荐名额。</p>
      <button class="col-link" data-watch-link>浏览巡检墙 ${icon('arrow-right',15)}</button></div></section>`
  }
  function results(){
    const feed=state.cached_feed
    $('.rad-status').innerHTML=sourceStatus(feed)
    const current=(feed.items||[]).filter(x=>!x.archived)
    const candidates=current.filter(x=>x.eligible)
    const ids=new Set(feed.recommended_ids||[])
    const rows=full?current:candidates.filter(x=>ids.has(x.id))
    const errors=Object.entries(feed.statuses||{}).filter(([,s])=>s.status!=='ok')
    const warnings=errors.map(([k,s])=>esc(sources[k])+' · '+esc(s.message||(s.status==='timeout'?'请求超时':'请求失败')))
    const info=refreshError||(!refreshing&&warnings.join('　'))
    const message=info?`<p class="rad-warning">${icon('alert',15)} ${info}
      ${feed.refreshed_at&&errors.length===3?'　保留上次成功缓存。':''}</p>`:''
    const fresh=feed.refreshed_at
    $('.rad-results').innerHTML=message+(!fresh&&!current.length?emptyFeed():`
      <div class="rad-heading"><h2>${full?'完整池':'推荐新文'} <small>${rows.length}${full?'':' / '+candidates.length}</small></h2>
        <span>${fresh?'缓存于 '+esc(dateText(fresh)):''}</span>
        <button class="col-link" data-radar-full aria-pressed="${full}">${full?'返回推荐':'展开完整池 · '+current.length} ${icon(full?'arrow-left':'layers',15)}</button></div>
      ${full?'<p class="rad-subtle">包括已收录、已跳过和未命中当前筛选条件的题录。</p>':''}
      <div class="rad-list">${rows.map((x,i)=>paper(x,i)).join('')||
        '<p class="rad-blank">当前条件下暂无新文。可查看完整池、调整方向或扩大时间窗后重新拉取。</p>'}</div>`)
  }

  function watch(){
    const all=groups.flatMap(([,list])=>list)
    const pending=all.filter(due).length
    function sourceCard(s){
      const last=state.checked_sources[s.id], days=age(last)
      const time=last?days?days+' 天前':'今天':'尚未巡检'
      return `<article class="rad-source">
        <div><h3>${esc(s.name)}</h3>${due(s)?'<span class="rad-due">待巡检</span>':''}</div>
        <p title="${esc(s.issns?.join(' · '))}">${esc(s.title||s.description)}</p>
        <nav aria-label="${esc(s.name)}">${s.links.map(x=>link(x.url,x.label)).join('')}</nav>
        <footer><span title="${esc(dateText(last))}">${last?'上次巡检 · ':''}${time}</span>
          <button data-check-source="${esc(s.id)}" ${last?'class="rad-done"':''}>${icon('check',14)}记录巡检</button>
        </footer></article>`
    }
    return `<div class="rad-watchbar">
      ${groups.map(([,list],i)=>`<button data-radar-group="${i}">${['IEEE 顶刊','标准与工业界','团队与开源'][i]} <span>${list.length}</span></button>`).join('')}
      <button data-radar-due aria-pressed="${overdue}" title="从未巡检或距上次巡检超过 14 天">${icon('filter',14)} 只看待巡检 · ${pending}</button>
    </div>
    ${groups.map(([name,list],i)=>{
      const show=overdue?list.filter(due):list
      return `<section class="rad-group" id="rad-group-${i}"><div class="rad-heading">
        <h2>${name}</h2><span>${show.length} 个入口</span></div>
        <div class="rad-sources">${show.map(sourceCard).join('')||'<p class="muted">本组已完成巡检。</p>'}</div></section>`
    }).join('')}`
  }
  function summary(){
    const {anchors,teams,positive,negative}=state.summary
    return `<strong>本地学者画像</strong><span>精读锚点 <b>${anchors}</b> 篇</span><span>关注团队 <b>${teams}</b> 个</span>
      <span>正向反馈词 <b>${positive}</b> 个</span><span>降权词 <b>${negative}</b> 个</span>`
  }
  function pool(){
    return `<div class="rad-profile"><div data-radar-summary>${summary()}</div>
      <p>画像包含选题笔记，外发前请核对。可将 JSON 中的 <code>natural_language</code> 用作 PaperFlow 的自然语言输入。</p></div>
      <div class="rad-columns">${['saved','intake'].map(action=>{
        const rows=state.cached_feed.items.filter(x=>state.feedback[x.id]?.action===action)
        return `<section data-pool="${action}"><div class="rad-heading"><h2>${icon(actions[action][0],17)} ${action==='saved'?'已收藏候选':'待精读入库'} <small>${rows.length}</small></h2></div>
          <div class="rad-list">${rows.map((x,i)=>paper(x,i,true)).join('')||`<p class="rad-blank">在增量雷达中标记「${actions[action][1]}」后，文献将列在这里。</p>`}</div></section>`
      }).join('')}</div>`
  }
  function draw(){
    if(disposed)return
    $('.rad-exports').hidden=tab!=='pool'
    for(const b of container.querySelectorAll('[data-radar-tab]'))b.setAttribute('aria-pressed',b.dataset.radarTab===tab)
    if(tab==='databases'){
      const view=document.createElement('div')
      view.className='ee-db'
      main.replaceChildren(view)
      import('./ee_databases.js').then(m=>m.databases(view,ctx)).catch(err=>{view.textContent=err.message})
      return
    }
    main.innerHTML=tab==='watch'?watch():tab==='pool'?pool():controls()
    if(tab==='feed')results()
  }
  function select(view){
    save()
    tab=view
    history.replaceState(null,'','#/radar?tab='+tab)
    draw()
    root.scrollTo(0,0)
  }
  function stage(key,values,debounce=false){
    Object.assign(changes[key]??={},values)
    Object.assign(state[key],values)
    revision++
    try{localStorage.setItem(draftKey,JSON.stringify(changes))}catch{}
    notice('正在保存…','saving')
    clearTimeout(delay)
    if(debounce)delay=setTimeout(save,350)
    else save()
  }
  function save(){
    clearTimeout(delay)
    if(ctx.role==='viewer'){
      if(revision!==sent)notice('访客只读 · 记录仅存本机')
      sent=revision
      return Promise.resolve(true)
    }
    if(revision===sent)return saving??Promise.resolve(true)
    const version=sent=revision, data=JSON.stringify(changes)
    saving=commit('radar-state',data).then(next=>{
      if(version!==revision)return true
      try{localStorage.removeItem(draftKey)}catch{}
      state=next
      const needsDraw=tab==='watch'&&changes.checked_sources||tab==='pool'&&redrawPool
      changes={}
      redrawPool=false
      if(disposed)return true
      issue()
      notice('已保存至本地磁盘 '+stamp().slice(11))
      if(needsDraw)draw()
      else if(tab==='feed')results()
      else if(tab==='pool')$('[data-radar-summary]').innerHTML=summary()
      return true
    }).catch(e=>{
      if(version===revision){
        sent=-1
        issue('雷达记录尚未落盘。'+e.message)
        notice('待保存','error')
      }
      return false
    })
    return saving
  }
  async function refresh(){
    if(ctx.role==='viewer')return ctx.toast('访客可查看已收录的雷达快照，刷新需管理员登录。')
    if(refreshing||disposed)return
    const input=$('[data-radar-keywords]')
    if(!input.reportValidity())return
    refreshing=true
    refreshError=''
    draw()
    try{
      if(!await save())return
      if(ctx.flushNotes)await ctx.flushNotes()
      if(disposed)return
      state=await commit('radar/refresh',JSON.stringify({prefs:state.prefs}))
      for(const key of Object.keys(changes))Object.assign(state[key],changes[key])
      full=false
    }catch(e){
      refreshError='无法拉取题录，已保留本地记录。'+esc(e.message)
    }finally{
      refreshing=false
      draw()
    }
  }
  function feedback(id,action,note){
    if(note===undefined)redrawPool=true
    const previous=state.feedback[id]
    const value=action===previous?.action&&note===undefined?null:
      {action,note:note??previous?.note??'',updated_at:stamp()}
    stage('feedback',{[id]:value},note!==undefined)
  }
  function updateWords(el){
    const words=keywords(el.value)
    const error=words.length>10||words.some(w=>w.length>60)?'最多 10 个关键词，每个不超过 60 字。':''
    el.setCustomValidity(error)
    if(error){el.reportValidity();return}
    stage('prefs',{custom_keywords:words},true)
  }
  container.addEventListener('input',e=>{
    const el=e.target
    if(!state||e.isComposing)return
    if(el.hasAttribute('data-radar-keywords'))updateWords(el)
    if(el.dataset.radarNote){
      const id=el.dataset.radarNote
      if(state.feedback[id])feedback(id,state.feedback[id].action,el.value)
    }
  })
  container.addEventListener('change',e=>{
    if(!state)return
    const el=e.target
    if(el.hasAttribute('data-radar-days'))stage('prefs',{days:+el.value})
    if(el.hasAttribute('data-radar-budget')){full=false;stage('prefs',{budget:+el.value})}
  })
  container.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.target.hasAttribute('data-radar-keywords'))save()
  })
  container.addEventListener('click',async e=>{
    const el=e.target.closest('button,a[download]')
    if(!el)return
    const d=el.dataset
    if('radarReload' in d){load();return}
    if(!state)return
    if(d.arxiv){
      if(d.onShelf)return read(ctx,d.onShelf)
      el.disabled=true;el.textContent='正在入库…'
      try{
        await ingestArxiv(ctx,{arxiv_id:d.arxiv})
        if(!disposed)draw()
      }catch(err){el.disabled=false;el.textContent='重试拉取源码+PDF';ctx.toast(err.message)}
      return
    }
    if(el.hasAttribute('download')){
      if(revision!==sent||indicator.dataset.radarSave!=='idle'){
        e.preventDefault()
        if(await save()&&!disposed)el.click()
      }
      return
    }
    if('radarRetry' in d)save()
    if(d.radarTab)select(d.radarTab)
    if('watchLink' in d)select('watch')
    if('radarRefresh' in d)refresh()
    if('radarFull' in d){full=!full;results()}
    if(d.radarTrack){
      const set=new Set(state.prefs.tracks),id=d.radarTrack
      if(set.has(id)&&set.size===1){ctx.toast('请至少保留一个研究方向');return}
      if(set.has(id))set.delete(id)
      else set.add(id)
      el.setAttribute('aria-pressed',set.has(id))
      stage('prefs',{tracks:[...set]})
    }
    if(d.feedback)feedback(el.closest('[data-item-id]').dataset.itemId,d.feedback)
    if('radarDue' in d){overdue=!overdue;draw()}
    if(d.radarGroup)$('#rad-group-'+d.radarGroup).scrollIntoView({block:'start'})
    if(d.checkSource)stage('checked_sources',{[d.checkSource]:stamp()})
  })
  async function load(){
    try{
      await writes
      await ctx.flushNotes?.()
      if(disposed)return
      const [snapshot]=await Promise.all([request('radar-state'),ctx.refreshShelf()])
      state=snapshot
      if(disposed)return
      let draft
      try{draft=JSON.parse(localStorage.getItem(draftKey))}catch{}
      if(draft){
        changes=draft
        for(const key of ['prefs','feedback','checked_sources'])Object.assign(state[key],draft[key])
        revision++
        notice('正在保存…','saving')
        save()
      }
      draw()
      container.setAttribute('data-radar-ready','')
    }catch(e){
      main.innerHTML=`<p class="boot">无法读取雷达记录。${esc(e.message)} <button class="btn" data-radar-reload>重新读取</button></p>`
    }
  }
  window.addEventListener('pagehide',save)
  load()
  return ()=>{
    disposed=true
    window.removeEventListener('pagehide',save)
    save()
  }
}

import {esc,math,rich,markdown,articleEvents} from './article.js'
import {icon} from './icons.js'
import {roadmap,concept} from './roadmap.js'
import {setupSearch} from './search.js'

const main=document.querySelector('#workspace'), bar=document.querySelector('#bar')
const dialog=document.querySelector('#dialog')
const views={roadmap,playground}
const collections=()=>import('./collections.js')
const loaders={reader:()=>import('./reader.js'),radar:()=>import('./radar.js'),lineage:()=>import('./lineage.js'),
  glossary:collections,compass:collections,library:collections}
const names={roadmap:'闯关路线图',reader:'分屏伴读',glossary:'术语库',compass:'方向把控台',playground:'机理沙盒',library:'文献与笔记',radar:'前沿雷达'}
const compact={roadmap:'路线',reader:'伴读',glossary:'术语',compass:'方向',playground:'沙盒',library:'文献',radar:'雷达'}
// Lab metadata travels in /api/corpus. Do not request chart code or styles on the home page.
let labModule
function playground(root,ctx,params){
  let live=true,release
  if(!labModule){
    const css=document.createElement('link')
    css.rel='stylesheet';css.href='/web/playground.css'
    const styles=new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=reject})
    document.head.append(css)
    labModule=Promise.all([import('./playground.js'),styles])
  }
  labModule.then(([m])=>{if(live)release=m.playground(root,ctx,params)}).catch(error=>{
    if(live)root.textContent='无法启动实验，刷新后重试。'+(error.message||'')
    console.error(error)
  })
  return ()=>{live=false;release?.()}
}
function labLinks(field,key){
  const fromCard=field==='cards'
  return ctx.playgrounds.filter(l=>l[field].includes(key)).map(l=>
    `<a class="lab-entry" data-open-lab="${l.id}" href="${esc(route('playground',{lab:l.id,from:fromCard?null:key}))}">${icon('playground',16)}${fromCard?'打开交互机理沙盒实测':'交互机理沙盒'} · ${esc(l.short)} ${icon('arrow-right',14)}</a>`
  ).join('')
}
let ctx,cleanup,closePop,toastTimer,saveTimer,retryTimer,dirty=false,writing=false
let cacheKey='zhifreq.v1.'
const cache={
  set(key,x){try{localStorage.setItem(cacheKey+key,JSON.stringify(x))}catch{return false}return true},
  get(key){try{return JSON.parse(localStorage.getItem(cacheKey+key))}catch{return null}}
}
const viewerMessage='访客只读 · 记录仅存本机'
const guestPosts=new Set(['comparison/export','pinboard/export','writing/lint','writing/match-terms','auth/logout'])
async function request(url,opts){
  if(ctx?.role==='viewer'&&opts?.method==='POST'&&!guestPosts.has(url.replace(/^\/api\//,''))){
    throw Object.assign(new Error('访客可在本机做笔记。修改共享资料或调用模型需要管理员登录。'),{status:403})
  }
  const response=await fetch(url,opts)
  if(!response.ok){
    const e=new Error((await response.json().catch(()=>null))?.error||'读取失败 '+response.status)
    e.status=response.status;throw e
  }
  return response
}
const get=async url=>(await request(url)).json()
const post=async (key,obj,keepalive=false)=>(await request('/api/'+key,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj),keepalive
})).json()
const editions=new Map()
function edition(id){
  if(!editions.has(id))editions.set(id,request('/api/edition/'+encodeURIComponent(id))
    .then(r=>r.text()).catch(e=>{editions.delete(id);throw e}))
  return editions.get(id)
}
function toast(msg){
  const h=document.querySelector('#hint')
  h.textContent=msg; h.classList.add('shown'); clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>h.classList.remove('shown'),2700)
}
function closeModal(){dialog.close();dialog.replaceChildren();dialog.className=''}
function modal(title,html,kind=''){
  closeModal();closePop?.()
  dialog.className=kind
  dialog.innerHTML=`<header class="modal-title"><span>${esc(title)}</span><button aria-label="关闭" class="icon-btn" data-dismiss>${icon('x',19)}</button></header><div class="modal-content">${html}</div>`
  dialog.showModal()
  return dialog.lastElementChild
}
dialog.addEventListener('click',e=>{
  if(e.target.closest('[data-dismiss]'))return closeModal()
  if(e.target!==dialog)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()
})
dialog.addEventListener('cancel',e=>{e.preventDefault();closeModal()})
async function copy(text){
  try{await navigator.clipboard.writeText(text);toast('已复制到剪贴板')}
  catch{toast('请允许浏览器访问剪贴板')}
}
function download(filename,text){
  const a=document.createElement('a')
  const type=filename.endsWith('.json')?'application/json':filename.endsWith('.bib')?'application/x-bibtex;charset=utf-8':'text/markdown;charset=utf-8'
  a.href=URL.createObjectURL(text instanceof Blob?text:new Blob([text],{type:filename.endsWith('.tex')?'application/x-tex;charset=utf-8':type}))
  a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function docState(id){
  const docs=ctx.state.docs
  return docs[id]??={status:'unread',tags:[],note:'',favorite:false}
}
// External papers have no roadmap node or guide. Keep their metadata separate
// from the immutable catalog, including during backup restoration.
function paper(id){
  if(Object.hasOwn(ctx.byId,id))return ctx.byId[id]
  const d=ctx.shelf?.find(row=>row.id===id)
  return {id,title_zh:d?.title_zh||d?.title_en||d?.filename||'外部论文',title_en:d?.title_en||d?.filename||'',
    team_label:'外部论文',authors:d?.authors||[],venue:d?.venue||'PDF',year:d?.year||'',doi_or_arxiv:d?.doi_or_arxiv||''}
}
async function refreshShelf(){
  const rows=await get('/api/bilingual/list')
  ctx.shelf=rows
  return rows
}
function normalize(data){
  const s={docs:{},topics:{},prefs:{},boards:[],...data}
  for(const [id,entry] of Object.entries(s.docs)){
    s.docs[id]={status:'unread',tags:[],note:'',favorite:false,...entry}
  }
  return s
}
function progress(){
  const n=ctx.catalog.filter(d=>ctx.state.docs[d.id]?.status==='done').length
  document.querySelector('#finished').textContent=n
  document.querySelector('#progress').value=n
}
function saveMessage(msg,warn=false){
  const b=document.getElementById('save-state')
  b.classList.toggle('stored',msg.startsWith('已自动保存至本地磁盘'))
  b.dataset.compact=b.classList.contains('stored')?'已保存 '+msg.slice(-8):msg
  b.textContent=msg;b.title=msg;b.classList.toggle('warning',warn)
}
function save(){
  progress()
  if(ctx.role==='viewer'){
    const ok=cache.set('stored',ctx.state)
    saveMessage(ok?viewerMessage:'本机存储已满，记录未保存',!ok)
    return
  }
  dirty=true
  const local=cache.set('draft',ctx.state)
  saveMessage(local?'正在保存…':'本机缓存空间不足，正在写入磁盘…')
  clearTimeout(saveTimer);saveTimer=setTimeout(flush,370)
}
async function flush(){
  if(ctx.role==='viewer'||!dirty||writing)return
  clearTimeout(saveTimer);clearTimeout(retryTimer)
  writing=true;dirty=false
  try{
    const stored=await post('user-state',ctx.state)
    if(!dirty){
      cache.set('stored',stored);cache.set('draft',null)
      saveMessage('已自动保存至本地磁盘 '+new Date().toTimeString().slice(0,8))
    }
  }catch(e){
    dirty=true
    saveMessage(e.status?e.message:'磁盘未写入，等待重试',true)
    if(!e.status)retryTimer=setTimeout(flush,4000)
    return
  }finally{writing=false}
  if(dirty)return flush()
}
function mergeTerms(data){
  ctx.custom=data;ctx.terms=ctx.glossary.terms.concat(data)
}
async function flushNotes(){
  while(writing)await new Promise(resolve=>setTimeout(resolve,25))
  if(dirty)await flush()
  if(dirty)throw new Error('最新笔记尚未写入磁盘，请检查保存状态后重试。')
}
async function setCustom(rows){
  let custom
  try{
    custom=await post('custom-glossary',rows)
    cache.set('custom',custom);cache.set('termDraft',null)
  }catch(e){
    if(e.status||!cache.set('termDraft',rows))throw e
    custom=rows;saveMessage('术语暂存浏览器，等待重试',true)
  }
  mergeTerms(custom)
}
async function restore({state,custom}){
  if(writing||dirty)throw new Error('本机记录尚未写入磁盘，请稍后重试。')
  const rows=await post('custom-glossary',custom)
  try{
    await post('user-state',state)
  }catch(e){await post('custom-glossary',ctx.custom);throw e}
  cache.set('draft',null);cache.set('termDraft',null)
  cache.set('stored',state);cache.set('custom',rows)
  mergeTerms(rows);ctx.state=normalize(state);theme();progress();render()
}
function theme(){
  const dark=ctx.state.prefs.theme==='dark'
  document.documentElement.dataset.theme=dark?'dark':'light'
  const t=document.querySelector('#theme')
  t.innerHTML=icon(dark?'sun':'moon',19)
  t.title=dark?'切换至日间暖纸':'切换至夜间深墨'
  t.setAttribute('aria-label',t.title)
}
function route(view,params){
  const suffix=new URLSearchParams(Object.entries(params).filter(([,v])=>v!=null)).toString()
  return '#/'+view+(suffix?'?'+suffix:'')
}
function go(view,params={}){
  const path=route(view,params)
  if(path!==location.hash)history.pushState(null,'',path)
  render()
}
// The roadmap needs neither the reader nor the research workspace styles.
// Install the shared cascade in order before the first non-roadmap render.
let deskStyles
function loadDeskStyles(){
  if(!deskStyles){
    const fragment=document.querySelector('#desk-styles').content.cloneNode(true)
    deskStyles=Promise.all([...fragment.querySelectorAll('link')].map(link=>
      new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject})))
    document.head.append(fragment)
  }
  return deskStyles
}
let navigation=0
async function render(){
  const ticket=++navigation
  const [path,q]=location.hash.slice(2).split('?')
  const name=Object.hasOwn(names,path)?path:'roadmap'
  const params=Object.fromEntries(new URLSearchParams(q))
  closeModal();closePop()
  const view=name==='roadmap'&&params.view==='graph'?'lineage':name
  if(name!=='roadmap'||!views[view]){
    try{
      const [,module]=await Promise.all([name==='roadmap'?null:loadDeskStyles(),views[view]?null:loaders[view]()])
      if(module)views[view]=module[view]
    }catch(error){
      if(ticket===navigation)toast('无法载入页面，请刷新后重试。')
      console.error(error)
      return
    }
    if(ticket!==navigation)return
  }
  document.querySelector('#hint').classList.remove('shown')
  cleanup?.();cleanup=null
  if(name==='reader'){
    const valid=id=>Object.hasOwn(ctx.byId,id)||/^(?:ext_[a-f0-9]{12}|arxiv_[a-z0-9_]{6,55})$/.test(id)
    if(!valid(params.id))params.id=valid(ctx.state.prefs.lastDoc)?ctx.state.prefs.lastDoc:ctx.defaultDoc
    if(params.hl&&ctx.state.docs[params.id]?.highlights?.some(h=>h.id===params.hl&&h.block_id))params.mode='bilingual'
    if(params.compare&&!Object.hasOwn(ctx.byId,params.compare))delete params.compare
    if(innerWidth<=760&&!['mode','page','tab','compare','hl','section','pin','block'].some(k=>Object.hasOwn(params,k))){
      const rows=await refreshShelf().catch(()=>[])
      if(ticket!==navigation)return
      if(rows.some(r=>r.id===params.id&&r.status==='completed')){
        params.mode='bilingual'
        params.mobileShelf=rows
      }
    }
    if(ctx.state.prefs.lastDoc!==params.id){ctx.state.prefs.lastDoc=params.id;save()}
  }
  main.replaceChildren();main.scrollTo(0,0);main.className='screen-'+name
  bar.querySelectorAll('[data-nav]').forEach(el=>el.toggleAttribute('aria-current',el.dataset.nav===name))
  bar.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  document.title=(name==='reader'?paper(params.id).title_zh:names[name])+' · '+ctx.pack.brand_title
  const release=views[view](main,ctx,params)
  if(typeof release==='function')cleanup=release
  progress()
}
async function start(){
  // Resolve the account and pack together before touching any cached notes.
  const offline=async key=>{
    try{return await request('/api/'+key)}
    catch(e){if(e.status)throw e;return null}
  }
  const [corpus,notes,terms]=await Promise.all([
    get('/api/corpus?pack=1'),offline('user-state'),offline('custom-glossary')
  ])
  if(corpus.pack.scope)cacheKey+=corpus.pack.scope+'.'
  const role=(notes||terms)?.headers.get('X-Zhifreq-Role')||cache.get('lastRole')||'local'
  cache.set('lastRole',role)
  if(role==='viewer')cacheKey+='viewer.'
  const state=notes&&role!=='viewer'?await notes.json():cache.get('stored')||{}
  const custom=terms?await terms.json():cache.get('custom')||[]
  if(role!=='viewer'&&notes)cache.set('stored',state)
  if(terms)cache.set('custom',custom)
  const pending=cache.get('draft'), termDraft=cache.get('termDraft')
  ctx={...corpus,role,byId:Object.fromEntries(corpus.catalog.map(d=>[d.id,d])),
    atlasById:Object.fromEntries(corpus.atlas.map(r=>[r.id,r])),
    state:normalize(pending||state),docState,save,flushNotes,setCustom,restore,go,esc,icon,math,rich,labLinks,hideTerm:()=>closePop?.(),
    get,post,request,paper,refreshShelf,refreshTerms:async()=>{const rows=await get('/api/custom-glossary');mergeTerms(rows);cache.set('custom',rows)},
    markdown:(...args)=>markdown(ctx,...args),edition,download,toast,modal,closeModal,copy,cache,
    concept:id=>concept(ctx,id),tags:['主攻精读','理论基石','套壳避坑','待跑代码']}
  ctx.defaultDoc=Object.hasOwn(ctx.byId,ctx.pack.default_doc_id)?ctx.pack.default_doc_id:ctx.catalog[0]?.id
  mergeTerms(termDraft||custom)
  const glyph={roadmap:'map',reader:'book',glossary:'glossary',compass:'compass',playground:'playground',library:'library',radar:'radar'}
  bar.innerHTML=`<a class="brand" href="#/roadmap"><img src="/web/mark.svg" width="34" height="34" alt=""><span>${esc(ctx.pack.brand_title)}</span></a>
    <nav aria-label="主导航">${Object.keys(names).map(n=>`<button data-nav="${n}" data-compact="${compact[n]}" aria-label="${names[n]}">${icon(glyph[n],18)}${names[n]}</button>`).join('')}</nav>
    <div class="bar-tools"><span id="save-state" role="status"></span>
    <div class="global-progress"><progress id="progress" max="${ctx.catalog.length}"></progress><span>已读 <b id="finished">0</b> / ${ctx.catalog.length}</span></div>
    <button id="find" aria-label="全局搜索">${icon('search',16)}<span>搜索</span><kbd>Ctrl K</kbd></button>
    <button class="icon-btn" id="theme"></button>
    ${role==='viewer'?'<button class="role-viewer" title="访客只读 · 记录仅存本机">只读访客</button>':''}
    ${role!=='local'?`<button class="icon-btn" id="logout" aria-label="退出登录" title="退出登录"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3H4v18h6M9 12h12m-5-5 5 5-5 5"/></svg></button>`:''}</div>`
  document.body.dataset.role=role
  if(role==='viewer')saveMessage(viewerMessage)
  bar.querySelector('.role-viewer')?.addEventListener('click',()=>toast(viewerMessage))
  bar.querySelector('#logout')?.addEventListener('click',async function(){
    this.disabled=true
    try{
      await flushNotes()
      await post('auth/logout',{})
      location.reload()
    }catch(e){this.disabled=false;toast(e.message)}
  })
  theme();closePop=articleEvents(ctx)
  const search=setupSearch(ctx,get)
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search()}
  })
  document.addEventListener('click',e=>{
    if(e.target.closest('a[data-open-lab]')?.hash===location.hash)closeModal()
    const el=e.target.closest('[data-doc],[data-term],[data-card-id],[data-nav],#theme,#find')
    if(!el||e.defaultPrevented)return
    const a=el.dataset
    if(a.doc)return go('reader',{id:a.doc,page:a.jump})
    if(a.term)return go('glossary',{id:a.term})
    if(a.cardId)return concept(ctx,a.cardId)
    // Returning via the tab resumes the same tool. A fresh paper link still
    // selects its own default, even if this session has visited other papers.
    if(a.nav==='reader'&&innerWidth<=760&&ctx.readerResume)return go('reader',ctx.readerResume)
    if(a.nav)return go(a.nav)
    if(el.id==='find')return search()
    if(el.id==='theme'){
      ctx.state.prefs.theme=document.documentElement.dataset.theme==='dark'?'light':'dark'
      theme();save()
    }
  })
  window.addEventListener('hashchange',render)
  window.addEventListener('online',()=>{flush();if(cache.get('termDraft'))setCustom(ctx.custom).catch(e=>toast(e.message))})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()})
  window.addEventListener('pagehide',()=>{
    if(role!=='viewer'&&dirty&&!writing){
      const payload=JSON.stringify(ctx.state)
      if(new Blob([payload]).size<62000)post('user-state',ctx.state,true).catch(()=>{})
    }
  })
  if(Object.keys(ctx.state.docs).some(id=>!ctx.byId[id])||ctx.state.boards.some(b=>b.items.some(i=>!ctx.byId[i.doc_id])))
    await refreshShelf()
  await render()
  if(pending)save()
  if(termDraft)setCustom(termDraft).catch(e=>toast(e.message))
  performance.mark('portal-ready')
}
start().catch(e=>{
  main.innerHTML=`<div class="boot">工作台加载失败。${esc(e.message)} <button class="btn">重新载入</button></div>`
  main.querySelector('button').onclick=()=>location.reload()
  console.error(e)
})

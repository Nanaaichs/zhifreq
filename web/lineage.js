import {roadModes} from './roadmap.js'
import {buildGraph,layoutPaths,roundedPath,bridgeEdges,recommend} from './lineage_model.mjs'

const lanes=['工业标尺','AI 接收机','无线大模型','NTN 接入','ISAC 感知']
const colors=['slate','indigo','indigo','teal','amber']
const statuses={unread:'未读',reading:'粗读中',done:'已精读'}
const other=(edge,id)=>edge.from===id?edge.to:edge.from
const relations=n=>[...new Set([...n.upstream,...n.downstream,...n.contrasts])]
const count=n=>`前驱 ${n.upstream.length}　演进 ${n.downstream.length}　对照 ${n.contrasts.length}`

function drawEdges(graph,edges,id) {
  const marker=['main','up','down'].map(c=>`<marker id="lg-${c}" viewBox="0 0 6 8" refX="6" refY="4" markerWidth="6" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
    <path class="lg-${c}" d="M0,0.7 6,4 0,7.3Z"/></marker>`).join('')
  return '<defs>'+marker+'</defs>'+layoutPaths(graph,edges).map(p=>{
    const {from,to,directed,points,cross}=p
    const type=!directed?'contrast':id?(from===id?'down':'up'):cross?'down':'main'
    const dual=directed&&p.comments.length&&(id||cross)
    const end=id===from?points.length-1:0
    const [x,y]=points[end],dx=Math.sign(points[end?end-1:1][0]-x)
    return `<path class="lg-edge lg-${type} ${cross&&directed?'is-cross':''}" data-from="${from}" data-to="${to}"
      d="${roundedPath(points,graph.layout.radius)}" ${directed?'marker-end="url(#lg-'+type+')"':''}/>${dual?`<circle class="lg-dual" cx="${x+dx*9}" cy="${y}" r="3"/>`:''}`
  }).join('')
}

export function lineage(root,ctx,params) {
  const {icon,esc,rich,byId,state,guides}=ctx
  const graph=buildGraph(ctx.lineage_map,ctx.roadmap,guides)
  const {nodes,list,layout:l,bridges}=graph
  const memory=ctx.graphMemory??={trail:[],x:0,y:0,zoom:1}
  const go=p=>ctx.go('roadmap',{view:'graph',...p})
  const next=()=>recommend(graph,new Set(list.filter(n=>state.docs[n.id]?.status==='done').map(n=>n.id)))
  const bridge=bridges.find(b=>b.id===params.bridge)
  const mobile=matchMedia('(max-width: 720px)').matches
  const id=nodes[params.focus]?.id || (mobile&&!bridge&&!params.overview ? next()?.id||list[0].id : null)
  const tname=n=>ctx.roadmap.tracks[n.lane].code
  const status=k=>state.docs[k]?.status||'unread'
  const title=k=>esc(nodes[k].short_title_zh)
  const meta=k=>esc([byId[k].team_label,byId[k].year].filter(Boolean).join(' · '))
  const visit=(k,extra='')=>`<button class="lg-visit" data-visit="${k}" title="${esc(byId[k].title_zh)}">
      <i class="lg-state ${status(k)}"></i><span>${title(k)}</span>${extra}${icon('chevron-right',14)}</button>`
  const events=new AbortController()
  const listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal})
  let scroll,map,spot,drag
  root.classList.add('lg-workspace')
  document.title=(id?nodes[id].short_title_zh+' · ':'')+'血脉演化图谱 · '+ctx.pack.brand_title

  function suggestion() {
    const r=next()
    if(!r)return '<span class="lg-complete">全库已精读</span>'
    return `<button data-next="${r.id}" data-count="${r.unlocks.length}" aria-expanded="false">
      ${icon('bulb',15)}<span>下一篇</span><b>${title(r.id)}</b><span>前置已就绪 · 读完立即解锁 ${r.unlocks.length} 篇</span>${icon('chevron-down',14)}</button>
      <section hidden class="lg-popup"><h3>下一篇推荐</h3>${visit(r.id)}
      <p>${r.unlocks.length?'读完后，下列文献的前置条件将全部满足。':'前置已就绪，可继续沿当前研究方向精读。'}</p>
      ${r.unlocks.map(k=>visit(k)).join('')}</section>`
  }
  function toolbar() {
    return `<div class="lg-tools">${roadModes(icon,true)}
      ${id?`<button class="btn lg-return" data-overview>${icon('chevron-left',15)}返回路线全景</button>`:
      `<div class="lg-filters"><button aria-pressed="${!bridge}" data-overview>全景主干</button>${bridges.map(b=>`<button data-bridge="${b.id}" aria-pressed="${b===bridge}">${esc(b.title)}</button>`).join('')}</div>`}
      <div class="lg-options">
        <div class="lg-find"><button class="icon-btn" data-search-map title="搜索图谱" aria-label="搜索图谱" aria-expanded="false">${icon('search')}</button>
          <section class="lg-popup" hidden><input type="search" aria-label="定位文献" placeholder="查简称、题名或团队"><div class="lg-hits"></div></section></div>
        ${id?'':`<button class="icon-btn" data-scale="-1" aria-label="缩小至原始尺寸">−</button>
        <small class="lg-zoom">${Math.round(memory.zoom*100)}%</small>
        <button class="icon-btn" data-scale="1" aria-label="放大">${icon('plus',15)}</button>
        <button class="icon-btn" data-reset title="重置视角" aria-label="重置视角">${icon('rotate',16)}</button>`}
      </div></div>`
  }
  function crumbs() {
    return `<div class="lg-crumbs">${memory.trail.map((k,i)=>`<button data-visit="${k}" ${i===memory.trail.length-1?'aria-current="page"':''}>${title(k)}</button>`).join(icon('chevron-right',13))}</div>`
  }
  function subbar() {
    return `<div class="lg-subbar">${id?crumbs():`<div class="lg-legend">
      ${Object.entries(statuses).map(([s,text])=>`<span><i class="lg-state ${s}"></i>${text}</span>`).join('')}
      <span><i class="lg-entry"></i>跨线入口</span><span>${icon('star',13)}收藏</span>
      <span><i class="lg-need"></i>必读</span></div>`}
      <div class="lg-next">${suggestion()}</div></div>`
  }
  function tile(n) {
    const k=n.id,d=byId[k],s=status(k),mark=state.docs[k]?.favorite
    const alt=[d.title_zh,statuses[s],n.entry?'跨线入口':'',mark?'已收藏':'',n.tier==='must_read'?'必读':''].filter(Boolean).join('，')
    return `<div class="lg-slot ${colors[n.lane%colors.length]}" style="left:${n.x}px;top:${n.y}px">
      <button data-node="${k}" class="lg-node ${s}" aria-label="${esc(alt)}">
        ${n.entry?'<i class="lg-entry"></i>':''}<i class="lg-state ${s}"></i>
        <span class="lg-label">${title(k)}</span>${mark?icon('star',12):n.tier==='must_read'?'<i class="lg-need"></i>':''}</button>
      <button class="lg-open" data-doc="${k}" tabindex="-1" title="进入中文精读" aria-label="精读 ${title(k)}">${icon('book',13)}</button></div>`
  }
  function summary(n) {
    if(n)return `<strong>${esc(byId[n.id].title_zh)}</strong><span>${meta(n.id)}</span><b>${count(n)}</b>`
    return `<strong>${bridge?esc(bridge.title)+' · '+bridgeEdges(graph,bridge).length+' 条跨线演进':list.length+' 篇文献 · '+graph.backbone.length+' 条主干'}</strong>
      <span>各泳道从左向右表示研读依赖　·　悬停看关联，点击进入单篇</span>
      <b class="lg-key"><i></i>前驱<i></i>演进<i></i>跨线<i></i>对照</b>`
  }
  function panorama() {
    const width=6*l.dx+l.width,height=l.rows.reduce((s,r)=>s+r*l.dy,0)+l.gap*(l.rows.length-1)
    const bands=l.rows.map((rows,i)=>{
      const group=list.filter(n=>n.lane===i),done=group.filter(n=>status(n.id)==='done').length
      const top=l.rows.slice(0,i).reduce((s,r)=>s+r*l.dy+l.gap,0)
      return `<div class="lg-band ${colors[i%colors.length]}" style="top:${top}px;height:${rows*l.dy}px">
          <div><small>${tname(group[0]).toUpperCase()}</small><b>${ctx.pack.scope?esc(ctx.roadmap.tracks[i].title):lanes[i]}</b><span>${done} / ${group.length} 已读</span></div></div>`
    }).join('')
    root.innerHTML=`<div class="lg-shell">${toolbar()}${subbar()}
      <div class="lg-scroll" aria-label="研读路线，可拖动画布">
        <div class="lg-board" style="--map-w:${width}px;--map-h:${height}px;--tile-w:${l.width}px;--tile-h:${l.height}px;zoom:${memory.zoom}">${bands}
          <div class="lg-map"><svg class="lg-wires" width="${width}" height="${height}" aria-hidden="true"></svg>${list.map(tile).join('')}</div>
        </div></div><div class="lg-strip"></div></div>`
    scroll=root.querySelector('.lg-scroll')
    map=root.querySelector('.lg-map')
    scroll.scrollTo(memory.x,memory.y)
    const wires=map.querySelector('.lg-wires'),strip=root.querySelector('.lg-strip')
    const buttons=Array.from(map.querySelectorAll('.lg-node'))
    const base=bridge?bridgeEdges(graph,bridge):graph.backbone
    const baseSvg=drawEdges(graph,base)
    function illuminate(k) {
      if(k===spot)return
      spot=k
      const n=nodes[k],edges=n?relations(n):base
      const active=new Set(edges.flatMap(p=>[p.from,p.to]))
      wires.innerHTML=n?drawEdges(graph,edges,k):baseSvg
      map.classList.toggle('lg-lit',!!n||!!bridge)
      for(const button of buttons){
        const key=button.dataset.node
        const dim=(!!n||!!bridge)&&!active.has(key)
        button.classList.toggle('is-dim',dim)
        button.classList.toggle('is-source',key===k)
        button.parentElement.classList.toggle('is-dim',dim)
      }
      strip.innerHTML=summary(n)
    }
    const keyFor=el=>el?.closest?.('.lg-slot')?.querySelector('.lg-node')?.dataset.node||null
    illuminate(null)
    // A newly mounted node can appear underneath a stationary cursor on navigation.
    listen(map,'pointermove',e=>{if(!drag&&e.pointerType!=='touch')illuminate(keyFor(e.target))})
    listen(map,'pointerleave',()=>{if(!drag)illuminate(keyFor(document.activeElement))})
    listen(map,'focusin',e=>illuminate(keyFor(e.target)))
    listen(map,'focusout',e=>illuminate(keyFor(e.relatedTarget)))
    listen(scroll,'pointerdown',e=>{
      if(e.pointerType==='touch'||e.button!==0||e.target.closest('button'))return
      drag=[e.clientX,e.clientY,scroll.scrollLeft,scroll.scrollTop]
      scroll.setPointerCapture(e.pointerId);scroll.classList.add('panning')
    })
    listen(scroll,'pointermove',e=>{
      if(drag)scroll.scrollTo(drag[2]+drag[0]-e.clientX,drag[3]+drag[1]-e.clientY)
    })
    listen(scroll,'lostpointercapture',()=>{drag=null;scroll.classList.remove('panning')})
  }
  function focusView() {
    const n=nodes[id],d=byId[id],g=guides[id],review=g.assumption_radar
    const prev=memory.trail.indexOf(id)
    memory.trail=prev>=0?memory.trail.slice(0,prev+1):[...memory.trail,id].slice(-8)
    const heading=(text,total)=>`<h3>${text}<small>${total}</small></h3>`
    function branch(edges,label,up) {
      const rows=edges.map(p=>{
        const k=other(p,id),m=nodes[k]
        const type=up?n.required.includes(k):m.required.includes(id)
        return `<button class="lg-relative ${colors[m.lane]}" data-visit="${k}">
          <small><i class="lg-state ${status(k)}"></i>${tname(m)} · ${byId[k].year}${p.cross?' · 跨线':''} ${icon('arrow-right',14)}</small>
          <strong>${title(k)}</strong>
          <span>${esc(byId[k].title_zh)}</span>
          <em>${type?(up?'显式前置':'列本文为前置'):'推荐演进'}${p.comments.length?'　·　兼有对照':''}</em>
        </button>`
      }).join('')
      return `<section class="lg-branch ${up?'before':'after'}">${heading(label,edges.length)}
        ${rows||`<p class="lg-empty">${up?'本篇是研读起点，无直接前驱。':'本库暂未收录直接后继。'}</p>`}</section>`
    }
    const rivals=n.contrasts.map(p=>{
      const k=other(p,id),note=p.comments.find(c=>c.author===id)||p.comments[0]
      return `<article class="lg-rival">${visit(k)}
        <p>${esc(note.text)}</p>
        <footer><small>${title(note.author)} 视角</small>
        ${p.comments.length>1?`<button data-perspective="${k}" data-author="${note.author}">切换视角</button>`:''}
        <button data-compare="${k}">⇄ 双文并排对比</button></footer>
      </article>`
    }).join('')
    root.innerHTML=`<div class="lg-shell">${toolbar()}${subbar()}
      <div class="lg-focus" data-focus="${id}">
        ${branch(n.upstream,'上游前驱',true)}
        <section class="lg-center"><div class="lg-feature ${colors[n.lane%colors.length]}">
          <small>${tname(n).toUpperCase()}　 /　当前焦点</small>
          <h2>${esc(d.title_zh)}</h2><p lang="en">${esc(d.title_en)}</p>
          <div>${meta(id)} · ${esc(d.venue)}</div>
          <footer>${g.tags.slice(0,4).map(t=>`<span>${esc(t)}</span>`).join('')}</footer>
        </div>${heading('同赛道竞争与互补',n.contrasts.length)}
        ${rivals||'<p class="lg-empty">暂未收录对照文献。</p>'}</section>
        ${branch(n.downstream,'下游演进',false)}
        <section class="lg-review"><h3>研读要点</h3>
          <div class="lg-reading">
            <div class="lg-status">${Object.entries(statuses).map(([s,text])=>`<button data-status="${s}" aria-pressed="${status(id)===s}">${text}</button>`).join('')}</div>
            <button class="btn primary" data-doc="${id}">${icon('book',16)}进入中文精读</button>
          </div>
          <h4>一句话定位</h4><p>${rich(g.one_liner)}</p>
          <h4 class="lg-warn">${icon('alert',15)} 关键盲区</h4>
          ${review.fatal_blind_spots.map(v=>`<p class="lg-risk">${rich(v)}</p>`).join('')}
          <h4>真实增益来源</h4><p>${rich(g.critical_review.true_gain_source)}</p>
        </section>
      </div></div>`
    const crumbs=root.querySelector('.lg-crumbs')
    crumbs.scrollLeft=crumbs.scrollWidth
  }

  if(id)focusView()
  else {memory.trail=[];panorama()}
  const find=root.querySelector('.lg-find input')
  function search(){
    const q=find.value.toLowerCase().trim()
    const hits=list.filter(n=>{
      const d=byId[n.id]
      return [n.short_title_zh,n.id,d.title_zh,d.title_en,d.team_label].join(' ').toLowerCase().includes(q)
    })
    root.querySelector('.lg-hits').innerHTML=hits.map(n=>visit(n.id)).join('')||'<p>没有匹配的文献</p>'
  }
  function closePopups(except=null) {
    for(const panel of root.querySelectorAll('.lg-popup:not([hidden])')) if(panel!==except){
      panel.hidden=true;panel.previousElementSibling.setAttribute('aria-expanded','false')
    }
  }
  listen(find,'input',search)
  listen(document,'pointerdown',e=>{
    if(!e.target.closest('.lg-next,.lg-find'))closePopups()
  })
  listen(root,'keydown',e=>{
    if(e.key==='Escape'){
      root.querySelector('.lg-popup:not([hidden])')?.previousElementSibling.focus()
      closePopups()
    }
    if(e.target===find&&e.key==='Enter')root.querySelector('.lg-hits button')?.click()
  })
  listen(root,'click',e=>{
    const button=e.target.closest('button')
    if(!button)return
    const a=button.dataset
    if (a.visit||a.node) return go({focus:a.visit||a.node})
    if ('overview' in a) return go(mobile?{overview:1}:{})
    if (a.bridge) return go({bridge:a.bridge})
    if (a.compare) return ctx.go('reader',{id,compare:a.compare})
    if (a.perspective) {
      const p=nodes[id].contrasts.find(edge=>other(edge,id)===a.perspective)
      const c=p.comments.find(v=>v.author!==a.author)
      button.closest('article').querySelector('p').textContent=c.text
      button.previousElementSibling.textContent=nodes[c.author].short_title_zh+' 视角'
      a.author=c.author
    }
    if (a.status) {
      ctx.docState(id).status=a.status;ctx.save()
      for(const el of root.querySelectorAll('[data-status]'))el.setAttribute('aria-pressed',String(el===button))
      root.querySelector('.lg-next').innerHTML=suggestion()
    }
    if (a.next||'searchMap' in a) {
      const panel=button.nextElementSibling
      closePopups(panel)
      panel.hidden=!panel.hidden
      button.setAttribute('aria-expanded',String(!panel.hidden))
      if(!panel.hidden&&!a.next){search();find.focus();find.select()}
    }
    if(a.scale){
      const z=memory.zoom
      memory.zoom=Math.max(1,Math.min(1.75,z+Number(a.scale)*.25))
      const x=(scroll.scrollLeft+scroll.clientWidth/2)*memory.zoom/z
      const y=(scroll.scrollTop+scroll.clientHeight/2)*memory.zoom/z
      map.parentElement.style.zoom=memory.zoom
      root.querySelector('.lg-zoom').textContent=Math.round(memory.zoom*100)+'%'
      scroll.scrollTo(x-scroll.clientWidth/2,y-scroll.clientHeight/2)
    }
    if('reset' in a){
      memory.zoom=1
      scroll.scrollTo(0,0)
      go(mobile?{overview:1}:{})
    }
  })
  return ()=>{
    if(scroll){memory.x=scroll.scrollLeft;memory.y=scroll.scrollTop}
    root.classList.remove('lg-workspace')
    events.abort()
  }
}

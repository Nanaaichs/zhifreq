import {readRange,paintHighlights,mathSource} from './anchors.js'
import {safeEvidence,quoteHTML} from './pinboard.js'

const colors={amber:'重点核心',rose:'存疑排雷',teal:'方法借鉴'}
const uuid=()=>crypto.randomUUID()
const clip=(text,n)=>text.length>n?text.slice(0,n)+'…':text
const fromBlock=block=>({block:+block.dataset.block,section:block.dataset.chapter,page:+block.dataset.sourcePage})
const same=(a,b)=>a.doc_id===b.doc_id&&a.kind===b.kind&&a.highlight_id===b.highlight_id&&
  (a.kind==='figure'?a.fig_path===b.fig_path:
   a.block===b.block&&a.block_id===b.block_id&&a.guide_index===b.guide_index&&a.atlas_index===b.atlas_index)

export function chooseBoard(ctx,item,summary,commit){
  const {esc,icon,state:{boards}}=ctx
  const pinned=b=>b.items.some(i=>same(i,item))
  const body=ctx.modal('钉入专题',`<div class="hl-source">${esc(ctx.paper(item.doc_id).title_zh)} · p.${item.page}</div>
    <div class="hl-sample">${item.kind==='text'?quoteHTML(ctx,summary,130):esc(clip(summary,130))}</div>
    <div class="hl-dest">${boards.map(b=>`<button data-pin-to="${esc(b.id)}" ${pinned(b)?'disabled':''}>
      ${icon(pinned(b)?'check':'layers',16)} <strong>${esc(b.title)}</strong><span>${pinned(b)?'已钉入':b.items.length+' 条'}</span></button>`).join('')}</div>
    <form class="hl-new"><input aria-label="新专题名称" data-board-name placeholder="输入新专题名称" maxlength="80" required>
      <button class="btn primary" data-board-create>${icon('plus',14)}新建并钉入</button></form>
    <div class="hl-error" role="alert"></div>`,'hl-chooser')
  const fail=s=>{body.querySelector('.hl-error').textContent=s}
  function pin(board,create=false){
    if(board.items.length>=4096)return fail('该专题已达 4096 条，请换一个专题。')
    if(create)boards.push(board)
    commit?.()
    board.items.push({id:uuid(),remark:'',...item})
    ctx.save()
    ctx.closeModal()
    ctx.toast('已钉入「'+clip(board.title,32)+'」')
  }
  body.querySelectorAll('[data-pin-to]').forEach(btn=>{
    btn.onclick=()=>pin(boards.find(b=>b.id===btn.dataset.pinTo))
  })
  const input=body.querySelector('input')
  body.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    const title=input.value.trim()
    if(!title||!safeEvidence(title))return fail('请填写有效的专题名称。')
    if(boards.some(b=>b.title===title))return fail('已有同名专题，请直接从上方选择。')
    if(boards.length>=512)return fail('专题数已达上限，请选择已有专题。')
    pin({id:uuid(),title,intro:'',items:[]},true)
  }
  if(!boards.length)input.focus()
}

function reveal(pane,node,smooth){
  const area=pane.getBoundingClientRect(),rect=node.getBoundingClientRect()
  const offset=Math.max(16,(pane.clientHeight-rect.height)*.36)
  pane.scrollTo({top:pane.scrollTop+rect.top-area.top-offset,
    behavior:smooth&&!matchMedia('(prefers-reduced-motion:reduce)').matches?'smooth':'instant'})
  node.classList.remove('hl-arrival')
  requestAnimationFrame(()=>node.classList.add('hl-arrival'))
}

export function highlights(ctx,{el,article,body,text,record,doc,listen,showArticle}){
  const {esc,icon}=ctx
  const rows=record.highlights??[]
  const pop=document.createElement('aside')
  pop.className='hl-pop'
  pop.setAttribute('aria-label','高亮与批注')
  pop.hidden=true
  document.body.append(pop)
  let anchored=new Map(),timer,pointer=false
  const markOf=id=>article.querySelector('mark[data-hl="'+CSS.escape(id)+'"]')
  const matches=(i,row)=>i.kind==='text'&&i.doc_id===doc.id&&i.highlight_id===row.id
  function dismiss(clear=false){
    clearTimeout(timer)
    pop.hidden=true
    if(clear&&article.contains(getSelection().anchorNode))getSelection().removeAllRanges()
  }
  function overview(){
    const box=body.querySelector('.hl-overview')
    if(!box)return
    const sorted=rows.slice().sort((a,b)=>a.block-b.block||a.start-b.start)
    const open=box.querySelector('details')?.open??true
    const top=box.querySelector('.hl-list')?.scrollTop||0
    box.innerHTML=`<details ${open?'open':''}><summary>本篇高亮与批注 (${rows.length})</summary>
      <div class="hl-list">${sorted.map(row=>`<div class="hl-row hl-${row.color}">
        <button data-locate-hl="${esc(row.id)}"><small>${anchored.has(row.id)?'p.'+anchored.get(row.id).page:'待定位'} · ${colors[row.color]}</small>
        <span>${quoteHTML(ctx,row.quote,120)}</span>${row.comment?`<em>${esc(clip(row.comment,96))}</em>`:''}</button>
        <button class="icon-btn" data-edit-hl="${esc(row.id)}" title="编辑高亮与批注">${icon('edit',14)}</button>
      </div>`).join('')||'<p>在中文正文中划选文字，即可标色、批注或钉入专题。</p>'}</div>
      </details><button class="hl-board-link" data-go-board>${icon('layers',14)}专题剪贴板</button>`
    box.querySelector('.hl-list').scrollTop=top
  }
  function paint(){
    anchored=paintHighlights(article,rows,icon)
    overview()
  }
  function locate({hl=null,block=null,eq=null},smooth=false){
    const row=rows.find(r=>r.id===hl)
    if(row&&!!row.block_id!==article.classList.contains('bi-article'))
      return ctx.go('reader',{id:doc.id,hl,mode:row.block_id?'bilingual':null})
    if(eq!=null){
      const node=body.querySelector('[data-pin-guide="'+CSS.escape(String(eq))+'"]')?.closest('.rd-equation')
      if(node)reveal(body,node,smooth)
      else ctx.toast('未找到对应的导学公式。')
      return
    }
    const node=hl?markOf(hl):article.querySelector('[data-block="'+CSS.escape(String(block))+'"]')
    if(!node)return ctx.toast('原文已变化，无法唯一定位。摘录和批注仍保留在研读笔记中。')
    showArticle()
    reveal(text,node,smooth)
  }
  function place(rect,editor){
    pop.hidden=false
    const {width,height}=pop.getBoundingClientRect()
    const above=rect.top-height-10
    const edge=article.getBoundingClientRect().right+16
    const beside=editor&&edge+width+8<=innerWidth
    const top=beside?rect.top+(rect.height-height)/2:above>8?above:rect.bottom+10
    pop.style.left=(beside?edge:Math.max(8,Math.min(innerWidth-width-8,rect.left+(rect.width-width)/2)))+'px'
    pop.style.top=Math.max(8,Math.min(innerHeight-height-8,top))+'px'
  }
  function commit(row){
    if(!rows.includes(row)){
      rows.push(row)
      record.highlights=rows
      paint()
    }
    ctx.save()
  }
  function remove(row){
    const boards=ctx.state.boards.filter(b=>b.items.some(i=>matches(i,row)))
    if(boards.length&&!confirm('此高亮已钉入 '+boards.length+' 个专题。删除会同时移除对应证据和眉批，确认删除？'))return
    for(const b of boards)b.items=b.items.filter(i=>!matches(i,row))
    rows.splice(rows.indexOf(row),1)
    dismiss(true)
    paint()
    ctx.save()
  }
  function show(row,rect,focus=false){
    ctx.hideTerm()
    const exists=rows.includes(row)
    pop.classList.toggle('hl-editing',exists)
    pop.innerHTML=`<div class="hl-tools">
      ${Object.entries(colors).map(([key,label])=>`<button data-color="${key}" class="hl-swatch hl-${key}" title="${label}"
        aria-label="${label}" aria-pressed="${exists&&key===row.color}"><i>${icon('check',13)}</i></button>`).join('')}
      <i></i>${exists?'':`<button data-hl-action="comment">${icon('comment',15)}加批注</button>`}
      <button data-hl-action="pin">${icon('pin',15)}钉入专题</button>
      ${exists?`<button data-hl-action="delete" title="删除高亮" aria-label="删除高亮">${icon('trash',15)}</button>
        <button data-hl-action="close" title="完成" aria-label="完成">${icon('x',15)}</button>`:''}</div>
      ${exists?`<textarea data-comment maxlength="3000" aria-label="行内批注" placeholder="写下对这段证据的判断…"></textarea>
        <div class="hl-foot"><span>${icon('comment',13)} 行内批注 · 自动保存</span><button data-hl-action="close">完成</button></div>`:''}`
    const field=pop.querySelector('textarea')
    if(field){
      field.value=row.comment
      field.oninput=()=>{
        if(!safeEvidence(field.value)){
          field.value=row.comment
          return ctx.toast('批注中不能包含脚本或不安全的链接。')
        }
        const old=!!row.comment
        row.comment=field.value
        if(old!==!!row.comment)paint()
        else{
          const badge=article.querySelector('.hl-badge[data-hl="'+CSS.escape(row.id)+'"]')
          if(badge)badge.title=row.comment
          overview()
        }
        ctx.save()
      }
    }
    place(rect,exists)
    if(focus)field?.focus({preventScroll:true})
    pop.onclick=e=>{
      if(!(e.target instanceof Element))return
      const b=e.target.closest('button')
      if(!b)return
      const {color,hlAction:act}=b.dataset
      if(color){
        row.color=color
        if(!exists){commit(row);dismiss(true);return}
        for(const part of article.querySelectorAll('[data-hl="'+CSS.escape(row.id)+'"]')){
          for(const key of Object.keys(colors))part.classList.toggle('hl-'+key,key===color)
        }
        pop.querySelectorAll('[data-color]').forEach(sw=>sw.setAttribute('aria-pressed',String(sw===b)))
        overview();ctx.save()
      }else if(act==='comment'){
        dismiss(true)
        commit(row)
        show(row,rect,true)
      }else if(act==='pin'){
        dismiss(true)
        const {section,page}=anchored.get(row.id)||row
        chooseBoard(ctx,{kind:'text',doc_id:doc.id,highlight_id:row.id,section,page},row.quote,()=>commit(row))
      }else if(act==='delete')remove(row)
      else dismiss(true)
    }
  }
  function selection(){
    const sel=getSelection()
    if(!article.isConnected||document.querySelector('dialog[open]')||pointer||sel.isCollapsed||!sel.rangeCount)return
    const chosen=readRange(article,sel.getRangeAt(0))
    if(!chosen)return
    const {anchor,range}=chosen
    const rect=range.getBoundingClientRect()
    const view=text.getBoundingClientRect()
    if(!rect.height||rect.bottom<=view.top||rect.top>=view.bottom)return
    if(anchor.quote.length>6000)return ctx.toast('请将单条摘录缩短到 6000 个字符以内。')
    if(![anchor.quote,anchor.suffix,anchor.prefix].every(safeEvidence))return ctx.toast('这段选区含不支持的标记。')
    const prior=rows.find(h=>{
      const a=anchored.get(h.id)
      return a&&a.block===anchor.block&&a.start===anchor.start&&a.end===anchor.end
    })
    if(!prior&&rows.length>=4096)return ctx.toast('本篇高亮已达上限。')
    if(!sel.getRangeAt(0).isPointInRange(range.startContainer,range.startOffset)||
       !sel.getRangeAt(0).isPointInRange(range.endContainer,range.endOffset)){
      sel.removeAllRanges();sel.addRange(range)
    }
    show(prior||{id:uuid(),...anchor,color:'amber',comment:''},rect)
  }
  function schedule(delay=0){
    clearTimeout(timer)
    timer=setTimeout(selection,delay)
  }
  listen(document,'pointerdown',e=>{
    if(pop.contains(e.target))return
    pointer=article.contains(e.target)
    if(pointer)ctx.hideTerm()
    dismiss()
  })
  listen(document,'pointerup',()=>{
    if(pointer){pointer=false;schedule()}
  })
  listen(document,'pointercancel',()=>{pointer=false})
  listen(document,'selectionchange',()=>{
    const sel=getSelection()
    if(!pointer&&article.contains(sel.anchorNode)&&!sel.isCollapsed&&!pop.contains(document.activeElement))schedule(100)
  })
  listen(pop,'pointerdown',e=>{if(e.target.closest('button'))e.preventDefault()})
  listen(document,'keydown',e=>{
    if(e.key==='Escape'&&!pop.hidden)dismiss(true)
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')dismiss()
    if(['Enter',' '].includes(e.key)&&e.target.matches('.hl-badge')){e.preventDefault();e.target.click()}
  })
  listen(text,'scroll',()=>{if(!pop.hidden)dismiss()},{passive:true})
  listen(window,'resize',()=>{if(!pop.hidden)dismiss()})
  listen(el,'click',e=>{
    const btn=e.target.closest('[data-hl],[data-edit-hl],[data-locate-hl],[data-go-board],[data-pin-figure],[data-pin-guide],[data-pin-math]')
    if(!btn)return
    const d=btn.dataset
    if(d.hl||d.editHl){
      if(d.hl&&!getSelection().isCollapsed)return
      const row=rows.find(r=>r.id===(d.hl||d.editHl))
      if(row){
        e.preventDefault()
        show(row,btn.getBoundingClientRect(),!!d.editHl)
      }
    }else if(d.locateHl)locate({hl:d.locateHl},true)
    else if('goBoard' in d)ctx.go('library',{tab:'pinboard'})
    else if('pinGuide' in d){
      const guide_index=+d.pinGuide
      const {label,latex,page}=ctx.guides[doc.id].reading_navigation.key_equations[guide_index]
      chooseBoard(ctx,{doc_id:doc.id,kind:'equation',section:'导学速览 · 关键公式',label,latex,page,guide_index},label)
    }else{
      const block=btn.closest('[data-block]')
      const common={doc_id:doc.id,...fromBlock(block)}
      if('pinFigure' in d){
        const image=block.querySelector('img')
        chooseBoard(ctx,{...common,kind:'figure',caption:image.alt,fig_path:image.getAttribute('src')},image.alt)
      }else{
        const order=[...article.querySelectorAll('.math-block')].indexOf(block)+1
        const label='读本公式 '+order+' · '+common.section
        chooseBoard(ctx,{...common,kind:'equation',label,latex:mathSource(block)},label)
      }
    }
  })
  return {overview,paint,locate,dismiss,dispose(){clearTimeout(timer);pop.remove()}}
}

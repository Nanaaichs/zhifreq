const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\s‐‑–—_-]+/gu,'')
function recent(ctx){
  const last=ctx.state.prefs.lastDoc
  return Object.entries(ctx.state.docs).flatMap(([id,d])=>{
    const p=d.position||{},b=p.bilingual
    if(!Object.keys(p).length&&!['reading','done'].includes(d.status))return []
    const ts=Math.max(+p.ts||0,+b?.ts||0)
    const row=ctx.shelf?.find(r=>r.id===id)
    if(!ctx.byId[id]&&!row)return []
    const at=b?.key&&(!p.ts||b.ts>=p.ts)?[b.heading||'双语全文',b.pct!=null?b.pct+'%':'']:
      [p.heading,p.page?'p.'+p.page:'']
    const detail=[...at,d.status==='done'?'已精读':'阅读中'].filter(Boolean).join(' · ')
    return [{type:'最近在读',title:ctx.paper(id).title_zh,detail,ts,last:id===last,open:async()=>{
      const shelf=ctx.shelf||await ctx.refreshShelf().catch(()=>[])
      const translated=shelf.some(s=>s.id===id&&s.status==='completed')
      const mode=translated||b?.key||!ctx.byId[id]?'bilingual':undefined
      ctx.go('reader',{id,...(mode?{mode}:{}),...(mode&&!b&&p.page?{page:p.page}:{})})
    }}]
  }).sort((a,b)=>b.ts-a.ts||Number(b.last)-Number(a.last)).slice(0,5)
}
function commands(ctx,q){
  const theme=dark=>()=>{
    ctx.closeModal()
    if((document.documentElement.dataset.theme==='dark')!==dark)document.querySelector('#theme').click()
  }
  return [
    ['夜间深墨','深色主题',theme(true)],
    ['日间暖纸','浅色主题',theme(false)],
    ['跨论文对比矩阵','Table I',()=>ctx.go('library',{tab:'atlas',mode:'matrix'})],
    ['双语精译书架','文献与笔记',()=>ctx.go('library',{tab:'bilingual'})],
    ['EE 专业数据库与基准集','前沿雷达',()=>ctx.go('radar',{tab:'databases'})],
    ['IEEE 英文精写台','英文写作',()=>ctx.go('library',{tab:'writing'})]
  ].filter(([title,detail])=>norm(title+detail).includes(q.slice(1)))
    .map(([title,detail,open])=>({type:'快捷指令',title,detail,open}))
}
export function setupSearch(ctx,get){
  const {icon,esc,catalog,guides,roadmap}=ctx
  let sections=[],refresh
  const papers=catalog.map(d=>({
    type:'文献',title:d.title_zh,detail:d.title_en,hay:norm([d.id,d.title_zh,d.title_en,d.team_label,...guides[d.id].tags,guides[d.id].one_liner].join(' ')),
    open:()=>ctx.go('reader',{id:d.id})
  }))
  const overview={type:'图谱',title:'血脉演化图谱',detail:'五泳道全景 · 跨方向桥梁',rank:0,
    open:()=>ctx.go('roadmap',{view:'graph'})}
  const nodes=catalog.map(d=>{
    const title=ctx.lineage_map.nodes[d.id].short_title_zh
    return {type:'图谱',title,detail:'聚焦本文 · '+d.title_zh,hay:norm([d.id,title,d.title_zh,d.title_en]),
      open:()=>ctx.go('roadmap',{view:'graph',focus:d.id})}
  })
  function graphHits(q){
    const key=q.replace(/(?:学术)?血脉(?:演化)?(?:图谱)?|演化图谱|图谱|lineage/gu,'').replace(/^:|:$/g,'')
    if(!key||key==='全景')return [overview]
    return nodes.filter(n=>n.hay.includes(key)).map(n=>({...n,
      rank:norm(n.title)===key?0:norm(n.title).startsWith(key)?1:2
    })).sort((a,b)=>a.rank-b.rank)
  }
  const cards=roadmap.concept_cards.map(c=>({
    type:'概念卡',title:c.title_zh,detail:c.title_en,hay:norm([c.id,c.title_en,c.title_zh,c.why_needed,c.intuition_and_pitfalls]),
    open:()=>ctx.concept(c.id)
  }))
  const atlas=ctx.atlas.map(({id,sim_setup:s,dataset_tags:tags,task_category:task,formulas,citation:c})=>({
    type:'图鉴',title:ctx.byId[id].title_zh,detail:c.bibtex_key+' · '+task+' · '+tags.join(' / '),
    hay:norm([c.bibtex_key,task,...tags,...s.baselines,s.carrier_and_bw,s.channel_and_dataset,...formulas.map(f=>f.title)]),
    open:query=>{
      const q=norm(query)
      const mode=q===norm(c.bibtex_key)?'cite':formulas.some(f=>norm(f.title).includes(q))?'formulas':'sim'
      ctx.go('library',{tab:'atlas',mode,q:c.bibtex_key})
    }
  }))
  const labs=ctx.playgrounds.flatMap(lab=>[{
    type:'沙盒',title:lab.title,detail:lab.short+' · 交互机理实验',
    hay:norm(['机理沙盒',lab.id,lab.title,lab.short,...lab.keywords,...lab.controls.map(c=>c.label)]),
    open:()=>ctx.go('playground',{lab:lab.id})
  },...lab.presets.map(p=>({
    type:'沙盒',title:p.label,detail:lab.short+' · 预设现场',hay:norm(p.label),
    open:()=>ctx.go('playground',{lab:lab.id,preset:p.id})
  }))])
  const index=()=>get('/api/search-index').then(data=>{
    sections=Object.entries(data).flatMap(([id,list])=>list.map(({title,text},i)=>({
      type:'章节',title:ctx.byId[id].title_zh,detail:title,hay:norm(title+' '+text),
      open:()=>ctx.go('reader',{id,section:i+1})
    })))
    refresh?.()
  }).catch(()=>{})
  setTimeout(index,80)
  return function show(){
    const modal=ctx.modal('全局搜索',`<label class="search-line">${icon('search',20)}<input autofocus autocomplete="off" id="query" placeholder="搜索文献、图谱、术语、概念卡、沙盒和笔记"></label>
      <div id="hits" role="listbox"></div><div class="find-foot"><span>↑ ↓ 选择　 Enter 打开　 Esc 返回</span><span id="result-count"></span></div>`,'finder')
    const input=modal.querySelector('input'),box=modal.querySelector('#hits')
    const terms=ctx.terms.map(t=>({type:'术语',title:t.zh,detail:[t.abbr,t.en].filter(v=>v&&v!=='—').join(' · '),
      hay:norm([t.id,t.zh,t.en,t.abbr,...t.aliases,...t.forbidden,t.definition]),
      open:()=>ctx.go('glossary',{id:t.id})}))
    const notes=Object.entries(ctx.state.docs).filter(([,d])=>d.note).map(([id,d])=>({
      type:'笔记',title:ctx.paper(id).title_zh,detail:d.note.slice(0,120),hay:norm(d.note+' '+ctx.paper(id).title_zh),
      open:()=>ctx.go('reader',{id,tab:'notes'})
    }))
    const evidence=[]
    for(const [id,doc] of Object.entries(ctx.state.docs)){
      for(const h of doc.highlights||[])evidence.push({
        type:'高亮',title:h.comment||h.quote,detail:ctx.paper(id).title_zh+' · '+h.quote,
        hay:norm([h.quote,h.comment]),open:()=>ctx.go('reader',{id,hl:h.id})
      })
    }
    for(const b of ctx.state.boards){
      evidence.push({type:'专题',title:b.title,detail:b.intro||b.items.length+' 条证据',
        hay:norm([b.title,b.intro]),open:()=>ctx.go('library',{tab:'pinboard',board:b.id})})
      for(const item of b.items)if(item.remark)evidence.push({
        type:'眉批',title:item.remark,detail:b.title+' · '+ctx.paper(item.doc_id).title_zh,
        hay:norm(item.remark),open:()=>ctx.go('library',{tab:'pinboard',board:b.id,pin:item.id})
      })
    }
    for(const t of ctx.compass.phd_topic_sandbox){
      const id=t.topic_id,note=ctx.state.topics[id]
      if(note)notes.push({type:'灵感',title:t.title,detail:note.slice(0,120),hay:norm(note+' '+t.title),
        open:()=>ctx.go('compass',{tab:'topics',id})})
    }
    let rows=[],selected=0
    const bilingual=[{type:'书架',title:'双语精译书架',detail:'上传 PDF · 翻译引擎设置',
      hay:norm('双语精译书架 全文翻译 PDF 翻译引擎设置'),open:()=>ctx.go('library',{tab:'bilingual'})}]
    get('/api/bilingual/search').then(list=>{
      if(!input.isConnected)return
      bilingual.push(...list.map(s=>({type:'双语',title:s.title,detail:'双语全文 · '+s.heading,
        hay:norm('双语全文'+s.title+s.text+' '+s.id+' 双语 '+s.text),
        open:()=>ctx.go('reader',{id:s.id,mode:'bilingual',section:s.section})})))
      const previous=selected;draw();if(previous)select(previous)
    }).catch(()=>ctx.toast('暂时无法检索双语全文'))
    const select=i=>{
      if(!rows.length)return
      box.children[selected]?.removeAttribute('aria-selected')
      selected=(i+rows.length)%rows.length
      const target=box.children[selected]
      target.setAttribute('aria-selected','true')
      target.scrollIntoView({block:'nearest'})
    }
    const draw=refresh=()=>{
      if(!input.isConnected)return
      const q=norm(input.value)
      const gallery=[{type:'画廊',title:'顶刊配图画廊',detail:'原图 · 通信色板 · 曲线取点量尺',
        hay:norm('顶刊配图画廊 IEEE 原图 通信色板 灵感夹 配色 曲线取点量尺'),open:()=>ctx.go('library',{tab:'figures'})},
        ...(q&&ctx.galleryHits||[])]
      const write=(title,detail,params={})=>({type:'精写',title,detail,hay:norm([title,detail]),
        open:()=>ctx.go('library',{tab:'writing',...params})})
      const writing=[
        write('IEEE 英文精写台','英文精写 · 中译英 / 论文润色 · 审稿红线体检'),
        write('Related Work','绑定专题与真实引用',{mode:'related_work'}),
        write('Notations','插入标准符号约定',{notation:'1'}),
        write('真文句模库','IEEE 句模 · 学术修辞',{phrases:'1'}),
        ...(ctx.writingMoves||['摘要立题与瓶颈','摘要方法与作用路径','摘要证据与结论','背景切入','痛点转折','物理直觉与设计动机','贡献项与技术增量','篇章组织与符号约定','传统路线归纳','学习路线归纳','句尾收束与本质差异','信号模型与处理链','信道与可用信息假设','变量首现与口径','模块间因果衔接','引理、定理与证明过渡','计算复杂度与资源开销','基线隔离与公平对照','曲线观测与物理归因','工程启示与结论收束'].map(title=>({title})))
          .map(m=>write(m.title,'真文句模 · '+(m.intent||'修辞动作'),{phrases:m.title}))
      ]
      const groups=[writing,papers,terms,labs,cards,atlas,evidence,notes,sections,bilingual,gallery].map(group=>group.filter(row=>row.hay.includes(q))
        .map(row=>({...row,rank:norm(row.detail.split(' · ')[0])===q||norm(row.title)===q?0:norm(row.title).includes(q)||norm(row.detail).includes(q)?1:2})).sort((a,b)=>a.rank-b.rank))
      if(q)groups.push(graphHits(q))
      if(q.startsWith('>'))rows=commands(ctx,q)
      else if(!q)rows=[...recent(ctx),...papers.slice(0,3),overview,...cards.slice(0,3)]
      else rows=[...groups.flatMap(g=>g.slice(0,2)).sort((a,b)=>a.rank-b.rank),...groups.flatMap(g=>g.slice(2))]
      box.innerHTML=rows.map((r,i)=>`<button data-hit="${i}" role="option"><small>${r.type}</small><span><strong>${esc(r.title)}</strong><span>${esc(r.detail)}</span></span>${icon('arrow-up-right',15)}</button>`).join('')||'<p>未找到匹配项，试试缩写或中文关键词。</p>'
      modal.querySelector('#result-count').textContent=q?rows.length+' 项匹配':'推荐研读'
      select(0)
    }
    box.onclick=e=>{const el=e.target.closest('[data-hit]');if(el)rows[el.dataset.hit].open(input.value)}
    input.oninput=draw
    input.onkeydown=e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();select(selected+(e.key==='ArrowUp'?-1:1))}
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();rows[selected]?.open(input.value)}
    }
    input.focus();draw()
    if(!sections.length)index()
  }
}

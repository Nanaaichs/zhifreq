import {esc,math} from './article.js'
import {skillsDrawer} from './skills_drawer.js'
import {config,withKey,enginePill} from './bilingual_workshop.js'

const modes={zh_to_en:'中 → 英顶刊精写',polish_en:'英文去 AI / 去 ML 腔精修',related_work:'Related Work 起草'}
const genres={abstract:'Abstract',introduction:'Introduction',related_work:'Related Work',system_model:'System Model',
  algorithm_complexity:'Algorithm & Complexity',simulation_results:'Simulation Results',conclusion:'Conclusion'}
const sections={...genres,method_algorithm:'Method & Algorithm'}
delete sections.algorithm_complexity
delete sections.conclusion
const options=(obj,picked)=>Object.entries(obj).map(([k,v])=>`<option value="${esc(k)}"${k===picked?' selected':''}>${esc(v)}</option>`).join('')
const pressed=(x,y)=>String(x===y)
const sourceLink=(a,ctx)=>a.origin==='original'?'<span class="wr-muted">知频研读 · 原创写作示例 · MIT</span>':
  `<a class="wr-link" href="#/reader?id=${a.doc_id}&page=${a.page}" title="${esc(ctx.byId[a.doc_id].title_en)}">${esc(ctx.lineage_map.nodes[a.doc_id].short_title_zh)} · 原论文 p.${a.page} ${ctx.icon('arrow-up-right',13)}</a>`
const normalize=s=>String(s).toLowerCase().replace(/[\s‐‑–—_-]/g,'')
const unique=a=>[...new Set(a)]
const num=i=>String(i).padStart(2,'0')

// Render a small manuscript dialect. Text outside math is always escaped, never evaluated.
function manuscript(text,keys,ctx){
  const tokens=/\\begin\{(equation\*?|aligned|align\*?)\}([\s\S]*?)\\end\{\1\}|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$(?!\$)((?:\\.|[^$\\])+)\$|\\cite\w*\*?(?:\s*\[[^\]]*\]){0,2}\s*\{([^{}]*)\}|\\IEEEPARstart\{([^{}]*)\}\{([^{}]*)\}|\\(emph|textit|textbf|section|subsection)\*?\{([^{}]*)\}|\\(eqref|ref)\{([^{}]*)\}|\\[%$&#_]/g
  const clean=text.replace(/(^|[^\\])%[^\n]*/gm,'$1')
  const labels=new Map()
  let count=0
  for(const m of clean.matchAll(tokens)){
    if(m[1]&&!m[1].endsWith('*')&&m[1]!=='aligned'){
      count++
      for(const label of m[2].matchAll(/\\label\{([^{}]+)\}/g))labels.set(label[1],count)
    }
  }
  const ref=k=>labels.get(k)??k
  const plain=s=>esc(s.replace(/~/g,'\u00a0').replace(/\n\s*\n/g,'\n\n')).replace(/\n\n/g,'<br><br>')
  const ids=Object.fromEntries(Object.entries(ctx.atlasById).map(([id,r])=>[r.citation.bibtex_key,id]))
  let out='',pos=0,n=0
  for(const m of clean.matchAll(tokens)){
    out+=plain(clean.slice(pos,m.index));pos=m.index+m[0].length
    const [,env,body,dd,sq,par,dollar,cites,cap,tail,command,word,kind,label]=m
    if(cites!==undefined){
      out+=cites.split(',').map(c=>{
        const key=c.trim(),i=keys.indexOf(key)
        return i>=0&&Object.hasOwn(ids,key)?`<a class="wr-ref" title="${esc(key)}" href="#/reader?id=${ids[key]}">[${i+1}]</a>`:`<span class="wr-unknown">[${esc(key)}]</span>`
      }).join(', ')
    }else if(cap!==undefined)out+=`<span class="wr-cap">${esc(cap)}</span>${esc(tail)}`
    else if(command){
      const tag=command==='textbf'?'b':command.endsWith('section')?'h3':'i'
      out+=`<${tag}>${esc(word)}</${tag}>`
    }else if(kind)out+=esc(kind==='eqref'?'('+ref(label)+')':ref(label))
    else if(m[0].length===2&&m[0][0]==='\\')out+=esc(m[0][1])
    else{
      const display=!!env||dd!=null||sq!=null
      let tex=(body??dd??sq??par??dollar).replace(/\\label\{[^{}]*\}/g,'').replace(/\\(?:eq)?ref\{([^{}]+)\}/g,(_,k)=>String(ref(k)))
      if(env?.startsWith('align'))tex='\\begin{aligned}'+tex+'\\end{aligned}'
      const number=env&&!env.endsWith('*')&&env!=='aligned'?'('+(++n)+')':''
      out+=display?`<span class="wr-equation"><span>${math(tex,true)}</span><span>${number}</span></span>`:math(tex)
    }
  }
  return out+plain(clean.slice(pos))
}

function phraseDrawer(ctx,studio,insert,move){
  const bank=studio.phrasebank
  const chosen=bank.find(r=>r.move_zh===move)
  const original=bank.every(a=>a.origin==='original')
  const body=ctx.modal((original?'EE 原创句模库 · ':'IEEE 真文句模库 · ')+bank.length,`
    <div class="wr-find"><input type="search" placeholder="搜中文意图、英文原句或论文" aria-label="检索句模">
      <select aria-label="章节分区">${options({'':'全部章节',...sections},chosen?.section)}</select>
      <select aria-label="修辞动作"></select></div><div class="wr-found"></div><div class="wr-quotes"></div>`,'wr-drawer')
  const [section,action]=body.querySelectorAll('select'),query=body.querySelector('input')
  const items=body.querySelector('.wr-quotes')
  function filterMoves(){
    action.innerHTML=options({'':'全部修辞动作',...Object.fromEntries(bank.filter(a=>!section.value||a.section===section.value).map(a=>[a.move_id,a.move_zh]))})
  }
  function show(){
    const q=normalize(query.value)
    const list=bank.filter(a=>(!section.value||a.section===section.value)&&(!action.value||a.move_id===action.value)&&
      normalize([a.intent_zh,a.move_zh,a.quote_en,a.template_latex,a.doc_id,ctx.byId[a.doc_id]?.title_zh]).includes(q))
    body.querySelector('.wr-found').textContent=`${list.length} / ${bank.length} 条　·　方括号为待替换槽位，${original?'请用自己的数据和真实引用键填充。':'原句中的编号沿用原论文。'}`
    items.innerHTML=list.map(a=>`<article>
      <div class="wr-line"><strong>${esc(a.move_zh)}</strong><span>${sections[a.section]}</span>
        <button class="btn" data-insert-phrase="${a.id}">${ctx.icon('plus',14)}插入句模</button></div>
      <p class="wr-muted">${esc(a.intent_zh)}</p><pre>${esc(a.template_latex)}</pre>
      <p class="wr-original" lang="en">${ctx.rich(a.quote_en)}</p>${sourceLink(a,ctx)}
    </article>`).join('')||'<p class="wr-muted">未找到匹配句模，请调整筛选。</p>'
    items.scrollTop=0
  }
  filterMoves()
  if(chosen)action.value=chosen.move_id
  section.onchange=()=>{filterMoves();show()}
  action.onchange=query.oninput=show
  items.onclick=e=>{
    const id=e.target.closest('button')?.dataset.insertPhrase
    if(id){ctx.closeModal();insert(bank.find(a=>a.id===id).template_latex)}
  }
  show()
}

function notationDialog(ctx,studio,insert){
  const body=ctx.modal('插入标准 Notations',studio.notation_templates.map(n=>`<article>
    <div class="wr-line"><strong>${esc(n.title_zh)}</strong><button class="btn" data-notation="${n.id}">插入模板</button></div>
    <p class="wr-original" lang="en">${manuscript(n.latex,[],ctx)}</p><p class="wr-muted">${esc(n.zh)}</p></article>`).join(''),'wr-notations')
  body.onclick=e=>{
    const id=e.target.closest('button')?.dataset.notation
    if(id){ctx.closeModal();insert(studio.notation_templates.find(n=>n.id===id).latex)}
  }
}

export function writing(root,ctx,studio,params,drafts,domains){
  const {icon,byId,atlasById}=ctx
  const $=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)]
  const api=(key,data)=>ctx.post('writing/'+key,data)
  const cite=studio.cite_keys,docByKey=new Map(Object.entries(cite).map(([id,k])=>[k,id]))
  const boards=ctx.state.boards
  ctx.writingMoves=unique(studio.phrasebank.map(r=>r.move_zh)).map(title=>({title,
    intent:unique(studio.phrasebank.filter(a=>a.move_zh===title).map(a=>a.intent_zh.split(' · ')[0])).join(' ')}))
  let mode,example,ids,pins,currentId,title,lastOutput='',pairs=[],pairText='',matches=[],anchors=[],review,outputReport
  let tab='pairs',view='preview',edited=false,busy=false,revision=0,lookupEpoch=0,lintEpoch=0,reviewEpoch=0,lookupTimer,lintTimer
  let activeTopic='',generation='',variant='standard'
  const original=studio.phrasebank.every(a=>a.origin==='original')
  const actions={pack:['file','Skill 任务包'],phrases:['book',(original?'EE 句模库':'真文句模库')+' ('+studio.phrasebank.length+')'],notation:['plus','Notations'],settings:['settings','引擎设置'],
    drafts:['library','本地草稿箱'],save:['bookmark','保存草稿'],generate:['pen','生成 IEEE 顶刊英文'],check:['search','纯离线红线体检'],
    copy:['copy','复制 LaTeX'],tex:['download','.tex'],bibcopy:['copy','复制 .bib'],bibfile:['download','refs.bib'],papers:['plus','选文献']}
  const button=(key,style='btn')=>`<button class="${style}" data-wr="${key}">${icon(actions[key][0],15)}${actions[key][1]}${key==='drafts'?'<span id="wr-drafts"></span>':''}</button>`
  root.innerHTML=`<div class="wr-bar">
    <div class="wr-modes">${Object.entries(modes).map(([k,label],i)=>`<button data-wmode="${k}"><small>${num(i+1)}</small>${label}</button>`).join('')}</div>
    <div class="wr-actions"><span data-engine-pill></span><select id="wr-demo" aria-label="预置标杆样板">${options({'':'预置标杆样板',...Object.fromEntries(studio.showcases.map((s,i)=>[s.id,ctx.pack.scope?(s.title_zh||'样板 · 窗口估计'):['样板 · WFM 摘要','样板 · 相关工作','样板 · 结果归因'][i]]))})}</select>
      ${button('drafts')}${button('save')}${button('pack')}${button('settings')}</div>
  </div>
  <div class="wr-columns">
    <section class="wr-panel wr-left">
      <header class="wr-line"><h2>${icon('edit',17)} 构思与草稿</h2><span id="wr-origin"></span><button class="wr-link" data-wr="new">＋ 新建空稿</button></header>
      <div class="wr-selectors">
        <select aria-label="章节体裁" id="wr-genre">${options(genres)}</select>
        <select aria-label="研究赛道" id="wr-domain">${options({'':'全部赛道',...domains})}</select>
        <label><input type="checkbox" id="wr-compact"> 紧凑版 <small>−15%～20%</small></label>
      </div>
      <p id="wr-contract"></p>
      <details id="wr-evidence"><summary>文献与专题证据 <span id="wr-evidence-count"></span></summary>
        <div class="wr-line"><select aria-label="绑定专题" id="wr-board">${options({'':'选择专题剪贴板',...Object.fromEntries(boards.map(b=>[b.id,b.title]))})}</select>${button('papers')}</div>
        <div id="wr-citations"></div><p id="wr-warning" hidden></p><details id="wr-extracts"><summary>查看已选证据</summary><div></div></details>
      </details>
      <div class="wr-line wr-tool">${button('phrases','wr-link')}${button('notation','wr-link')}<span id="wr-size"></span></div>
      <textarea id="wr-input" maxlength="60000" spellcheck="false" aria-label="中文或英文草稿" placeholder="写下研究问题、关键机制、对照条件和结论，或粘贴待润色的 IEEEtran 段落…"></textarea>
      <div class="wr-line wr-submit">${button('check')}${button('generate','btn primary')}</div>
      <div id="wr-message" role="status" hidden></div>
      <div class="wr-line wr-term-title"><h3>逆向锁词 <span id="wr-count"></span></h3>
        <form id="wr-pin-form"><input id="wr-pin" aria-label="额外锁定英文词组" placeholder="额外锁定英文词组" maxlength="150"><button aria-label="添加锁词">${icon('plus',15)}</button></form></div>
      <div id="wr-pins"></div><div id="wr-matches"></div>
      <details class="wr-instruction"><summary>补充写作要求</summary><textarea id="wr-extra" aria-label="补充写作要求" maxlength="3000" placeholder="如，保留现有符号，强调反馈时延…" rows="3"></textarea></details>
      <p class="wr-muted wr-safety">体检与句模检索在本地完成。仅点击生成时，将草稿、已选证据和锁词提交给配置的模型服务。</p>
    </section>
    <section class="wr-panel wr-right">
      <header class="wr-line"><h2>IEEEtran</h2><div id="wr-metrics"></div>
        <div class="wr-switch"><button data-wview="preview">学术预览</button><button data-wview="source">LaTeX 源码</button></div></header>
      <div class="wr-line wr-output-tools">
        <div id="wr-variant" class="wr-switch"><button data-variant="standard">标准版</button><button data-variant="compact">紧凑版</button></div>
        <span id="wr-status"></span><button class="wr-link" data-wr="check-out">体检英文稿</button>${button('copy','wr-link')}${button('tex','wr-link')}
      </div>
      <div id="wr-audit-copy"></div><article id="wr-preview" lang="en"></article>
      <textarea id="wr-source" aria-label="IEEEtran LaTeX 源码" spellcheck="false" maxlength="120000" hidden></textarea>
      <div class="wr-tabs"><button data-wtab="pairs">逐句升级 <span></span></button><button data-wtab="report">审稿体检 <span></span></button><button data-wtab="bib">BibTeX 与${original?'写作示例':'真文标尺'} <span></span></button></div>
      <div id="wr-detail"></div>
    </section>
  </div>`
  enginePill(ctx,root)
  const draft=$('#wr-input'),source=$('#wr-source'),genre=$('#wr-genre'),domain=$('#wr-domain'),board=$('#wr-board'),compact=$('#wr-compact')
  const detail=$('#wr-detail'),demo=$('#wr-demo')
  const topic=ctx.compass.phd_topic_sandbox.find(t=>t.topic_id===params.topic)
  const currentBoard=()=>boards.find(b=>b.id===board.value)
  const boardRows=()=>currentBoard()?.items||[]
  const bound=()=>unique([...ids,...boardRows().map(i=>i.doc_id)]).filter(id=>Object.hasOwn(cite,id))
  const external=()=>boardRows().filter(i=>!Object.hasOwn(cite,i.doc_id))
  const snapshot=()=>({mode,genre:genre.value,domain:domain.value,board_id:board.value,doc_ids:ids.slice(),pinned_terms:pins.slice(),
    draft_text:draft.value,custom_instruction:$('#wr-extra').value,compact:compact.checked})
  const terms=()=>[...matches,...pins.map(en=>({en}))]
  function message(s='',warn=false){
    const el=$('#wr-message');el.textContent=s;el.hidden=!s;el.classList.toggle('warning',warn)
  }
  function contract(){
    const g=studio.genres[genre.value]
    $('#wr-contract').textContent=`${genre.value==='abstract'?'7–8 句 · ':''}${g.word_range.join('–')} 词 · ${g.red_lines[0]}`
    $('#wr-contract').title=[...g.required_elements,...g.red_lines].join(' · ')
  }
  const displayTitle=(id,name)=>id?.startsWith('dsh_')&&name.startsWith('IEEE '+genre.value+' · ')
    ?name.replace(/(\d{4}-\d\d-\d\d)T(\d\d:\d\d):\d\d(?:Z|[+-]\d\d:\d\d)$/, '$1 $2'):name
  function drawMode(){
    all('[data-wmode]').forEach(b=>b.setAttribute('aria-pressed',pressed(b.dataset.wmode,mode)))
    $('#wr-drafts').textContent='('+drafts.length+')'
    const name=title||activeTopic||example?.title_zh||'未命名草稿'
    $('#wr-origin').textContent=displayTitle(currentId,name)
    $('#wr-origin').title=name
    contract()
  }
  function entryText(i){
    const mark=ctx.state.docs[i.doc_id]?.highlights?.find(x=>x.id===i.highlight_id)
    return [i.section,mark?.quote||i.caption||i.latex,i.remark].filter(Boolean).join(' · ')
  }
  function evidence(){
    const docs=bound(),skip=external()
    $('#wr-evidence-count').textContent=docs.length+' 篇'+(board.value?' · '+(boardRows().length-skip.length)+' 条证据':'')
    $('#wr-citations').innerHTML=docs.map(id=>{
      const g=ctx.guides[id]
      return `<span><button data-wcite="${id}" title="${esc([byId[id].title_zh,g.one_liner,...g.assumption_radar.fatal_blind_spots].join('\n'))}">\\cite{${esc(cite[id])}}</button>${boardRows().some(i=>i.doc_id===id)?'':`<button aria-label="移除 ${esc(cite[id])}" data-unbind="${id}">×</button>`}</span>`
    }).join('')
    const warning=$('#wr-warning')
    warning.hidden=!skip.length
    warning.textContent=`已排除 ${skip.length} 条外部译本证据（${unique(skip.map(i=>ctx.paper(i.doc_id).title_zh)).join('、')}）。仅发送库内证据，外部文献请手工补充引用键。`
    $('#wr-extracts').hidden=!board.value
    $('#wr-extracts div').innerHTML=boardRows().filter(i=>Object.hasOwn(cite,i.doc_id)).map(i=>`<p>${esc(cite[i.doc_id])} · p.${i.page}　${esc(entryText(i))}</p>`).join('')
  }
  function papers(){
    const picked=new Set(ids),fromBoard=new Set(boardRows().map(i=>i.doc_id))
    const box=ctx.modal('绑定库内文献',`<input type="search" placeholder="按标题、文献编号或引用键检索" aria-label="检索文献"><div class="wr-docs"></div>
      <button class="btn primary" data-bind>确认绑定</button>`,'wr-picker')
    const list=box.querySelector('.wr-docs')
    box.querySelector('input').oninput=e=>{
      const q=normalize(e.target.value)
      for(const label of list.children)label.hidden=!label.dataset.hay.includes(q)
    }
    list.innerHTML=ctx.catalog.map(d=>`<label data-hay="${esc(normalize([d.id,d.title_zh,d.title_en,cite[d.id]]))}"><input type="checkbox" value="${d.id}" ${picked.has(d.id)||fromBoard.has(d.id)?'checked':''} ${fromBoard.has(d.id)?'disabled':''}><span>${esc(d.title_zh)}<small>${esc(cite[d.id])}</small></span></label>`).join('')
    list.onchange=e=>e.target.checked?picked.add(e.target.value):picked.delete(e.target.value)
    box.querySelector('[data-bind]').onclick=()=>{ids=[...picked];ctx.closeModal();evidence();changed()}
  }
  function drawMatches(){
    $('#wr-count').textContent=terms().length
    $('#wr-pins').innerHTML=pins.map((p,i)=>`<button data-unpin="${i}" class="chip">${esc(p)} ×</button>`).join('')
    $('#wr-matches').innerHTML=matches.map(t=>`<div class="wr-term${t.forbidden_hit?' warn':''}">
      <strong>${t.forbidden_hit?esc(unique(t.corrections.map(x=>x.source)).join('、'))+' → ':''}${esc(t.zh)}</strong>
      <span>${esc(t.en)}${t.abbr&&t.abbr!=='—'?' ('+esc(t.abbr)+')':''}</span>
      <span>${t.symbol_latex&&t.symbol_latex!=='—'?math(t.symbol_latex):''}</span></div>`).join('')||'<p class="wr-muted">输入中英文术语后，在此核对英文全称与符号。</p>'
  }
  function lookup(delay=240){
    clearTimeout(lookupTimer)
    const epoch=++lookupEpoch
    $('#wr-size').textContent=Array.from(draft.value).length+' 字符'
    lookupTimer=setTimeout(async()=>{
      try{
        const data=await api('match-terms',{text:draft.value,genre:genre.value,domain:domain.value,pinned_terms:pins})
        if(epoch!==lookupEpoch||!root.isConnected)return
        matches=data.matched_terms;anchors=data.style_anchors
        drawMatches()
        if(tab!=='pairs')drawDetail()
      }catch(e){if(epoch===lookupEpoch)message(e.message,true)}
    },delay)
  }
  function changed(){
    revision++;edited=true;demo.value=''
    if(review?.input){review=null;tab='pairs';drawDetail()}
    if(example){message();example=null;drawMode();preview()}
    if(source.value)$('#wr-status').textContent='输入已变更 · 保留上次输出'
    lookup()
    if(tab==='report')drawDetail()
  }
  function insert(text){
    const start=draft.selectionStart,end=draft.selectionEnd
    draft.setRangeText(text,start,end,'end');draft.focus();changed()
  }

  function usedKeys(){
    return unique((outputReport?.cite_keys||[]).filter(k=>docByKey.has(k)))
  }
  function bib(){
    return usedKeys().map(k=>atlasById[docByKey.get(k)].citation.bibtex.trim()).join('\n\n')
  }
  function preview(){
    const r=outputReport
    const preview=$('#wr-preview')
    preview.hidden=view==='source';source.hidden=!preview.hidden
    all('[data-wview]').forEach(b=>b.setAttribute('aria-pressed',pressed(b.dataset.wview,view)))
    all('[data-variant]').forEach(b=>b.setAttribute('aria-pressed',pressed(b.dataset.variant,variant)))
    $('#wr-variant').hidden=!example?.compact_latex_en
    for(const b of all('[data-wr="check-out"],[data-wr="copy"],[data-wr="tex"]'))b.disabled=!source.value.trim()
    if(!preview.hidden)preview.innerHTML=source.value?
      `<span class="wr-lede">${genres[genre.value]}—</span>${manuscript(source.value,usedKeys(),ctx)}`:
      '<div class="wr-empty">英文稿将在此显示。切换到 LaTeX 源码，可直接粘贴英文稿进行离线体检。</div>'
    metrics(r)
    if(lastOutput===source.value)$('#wr-status').textContent=generation
    else $('#wr-status').textContent='手动修订'
  }
  function metrics(r){
    $('#wr-metrics').innerHTML=r?`<span>${r.word_count} 词 · ${r.sentence_count} 句</span>
      <button data-wtab="report" class="wr-grade ${r.hard_count?'err':''}">${icon(r.hard_count?'alert':'check',13)} ${r.hard_count} 硬红线 · ${r.soft_count} 提醒</button>`:''
  }
  function highlightIssues(chars,issues){
    let end=0,html=''
    for(const {span:[a,b],severity} of issues){
      if(severity!=='hard'||a<end||b<=a)continue
      html+=esc(chars.slice(end,a).join(''))+'<mark>'+esc(chars.slice(a,b).join(''))+'</mark>'
      end=b
    }
    return html+esc(chars.slice(end).join(''))
  }
  function drawDetail(){
    const reviewInput=tab==='report'&&review?.input
    const r=reviewInput?review.report:outputReport
    const text=reviewInput?draft.value:source.value
    const chars=tab==='report'?Array.from(text):[]
    root.classList.toggle('wr-auditing',!!reviewInput)
    $('.wr-right header h2').textContent=reviewInput?'草稿体检':'IEEEtran'
    metrics(r)
    $('#wr-audit-copy').innerHTML=reviewInput?`<div class="wr-line"><strong>输入草稿</strong><button class="wr-link" data-wr="return-output">返回英文稿 ${icon('arrow-right',14)}</button></div><p>${highlightIssues(chars,r.issues)}</p>`:''
    const keys=usedKeys()
    all('.wr-tabs button').forEach((b,i)=>{
      b.setAttribute('aria-pressed',pressed(b.dataset.wtab,tab))
      b.querySelector('span').textContent=[pairs.length,r?.issues.length??'–',keys.length][i]
    })
    if(tab==='pairs'){
      detail.innerHTML=(example?.steps_zh?.length===3?`<div class="wr-steps">${example.steps_zh.map(esc).join('　→　')}</div>`:'')+
        (pairs.length&&source.value!==pairText?'<p class="wr-muted">以下点拨对应上次生成的标准稿。</p>':'')+
        (pairs.map((p,i)=>`<article class="wr-pair"><b>${num(i+1)}</b><div><p>${esc(p.source_zh_or_draft)}</p>
          <p class="wr-original" lang="en">${manuscript(p.target_en,keys,ctx)}</p><div class="wr-tip">${icon('comment',13)} ${esc(p.upgrade_note_zh)}</div></div></article>`).join('')||'<p class="wr-muted">生成英文稿或选择标杆样板后，可逐句核对改写理由。</p>')
    }else if(tab==='report'){
      const hit=t=>[t.en,t.abbr].some(k=>k&&k!=='—'&&new RegExp('(?:^|[^a-zA-Z0-9])'+k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![a-zA-Z0-9])',k.length<=3?'':'i').test(text))
      const issues=r?.issues||[]
      detail.innerHTML=!r?'<p class="wr-muted">请先对草稿或英文稿进行体检。</p>':`
        <div class="wr-line wr-review-head"><strong>${reviewInput?'输入草稿':'输出英文稿'} · 本地体检</strong><span>${r.hard_count} 硬红线　${r.soft_count} 文风提醒</span></div>
        ${issues.length?[...issues.keys()].sort((a,b)=>issues[a].severity.localeCompare(issues[b].severity)).map(i=>{
          const issue=issues[i],hard=issue.severity==='hard'
          const excerpt=chars.slice(issue.span[0],Math.min(issue.span[1],issue.span[0]+85)).join('')
          return `<button class="wr-issue ${hard?'err':'warn'}" data-issue="${i}" data-code="${issue.code}"><span>${hard?'硬红线':'提醒'}</span>
            <span><code>${esc(excerpt)}</code> ${esc(issue.message_zh)}<em>${esc(issue.suggestion_en)}</em></span></button>`
        }).join(''):`<p class="wr-pass">${icon('check',15)} 措辞、公式与引用键均通过本地规则检查。</p>`}
        <h3>锁词核对</h3><div class="wr-hits">${terms().map(t=>`<span class="chip ${hit(t)?'ok':''}">${hit(t)?'✓':'未见'} ${esc(t.en)}</span>`).join('')||'尚未匹配术语'}</div>`
    }else{
      detail.innerHTML=`<div class="wr-line wr-bibbar"><strong>正文引用 · ${keys.length} 篇</strong>${keys.length?button('bibcopy','wr-link')+button('bibfile','wr-link'):''}</div>
        ${keys.length?`<pre id="wr-bib">${esc(bib())}</pre>`:'<p class="wr-muted">英文稿尚未引用库内文献，插入核准引用键后将自动汇总。</p>'}
        <h3>${original?'EE 原创例句':'同赛道真文标尺'}</h3>${anchors.map(a=>`<article class="wr-anchor"><p class="wr-original" lang="en">${ctx.rich(a.quote_en)}</p>${sourceLink(a,ctx)}</article>`).join('')}`
    }
  }
  function chooseTab(next){
    tab=next;drawDetail();detail.scrollTop=0
  }
  function setOutput(text,status,report){
    lintEpoch++;reviewEpoch++;clearTimeout(lintTimer)
    generation=status;source.value=lastOutput=text;outputReport=report;review=null
    preview();drawDetail()
    if(text&&!report)inspect(false,false)
  }
  async function inspect(input,open=true){
    const epoch=++reviewEpoch
    const text=input?draft.value:source.value
    const outputID=input?null:++lintEpoch
    if(!input)clearTimeout(lintTimer)
    if(!text.trim()){if(open)message('请先填入要检查的稿件。',true);return}
    try{
      const docs=bound()
      const report=await api('lint',{text,genre:genre.value,catalog_only:true,pinned_terms:pins,
        ...(mode==='related_work'&&docs.length?{doc_ids:docs}:{})})
      if(!root.isConnected||text!==(input?draft.value:source.value))return
      if(!input&&outputID===lintEpoch){outputReport=report;preview()}
      if(epoch!==reviewEpoch)return
      if(open){
        review={report,input}
        chooseTab('report')
        $('.wr-right').scrollTop=0
        if(innerWidth<930)detail.scrollIntoView({block:'start'})
      }else drawDetail()
    }catch(e){if(epoch===reviewEpoch)message(e.message,true)}
  }
  function load(data={},sample=false){
    revision++;edited=false;review=null;activeTopic=data.topicTitle||''
    currentId=sample?'':data.id||'';title=sample?'':data.title||''
    example=sample?data:null;demo.value=example?.id||''
    mode=Object.hasOwn(modes,data.mode)?data.mode:'zh_to_en'
    genre.value=Object.hasOwn(genres,data.genre)?data.genre:mode==='related_work'?'related_work':'abstract'
    domain.value=data.domain??Object.keys(domains)[0]
    ids=[...(data.doc_ids||[])];pins=[...(data.pinned_terms||[])]
    board.value=boards.some(b=>b.id===data.board_id)?data.board_id:''
    $('#wr-evidence').open=mode==='related_work'||!!board.value||!!activeTopic
    compact.checked=!!data.compact
    $('#wr-extra').value=data.custom_instruction||''
    draft.value=data.draft_text||'';draft.setSelectionRange(draft.value.length,draft.value.length)
    draft.scrollTop=0
    matches=[];anchors=[];drawMatches();lookup(0)
    pairs=data.sentence_pairs||[];pairText=data.latex_en||''
    tab=mode==='related_work'?'bib':'pairs';view='preview';variant='standard'
    root.classList.remove('wr-auditing')
    drawMode();evidence()
    message(data.scenario_zh||data.notes_zh)
    setOutput(pairText,sample?'预置样板':currentId?'本地草稿':'',data.lint_report)
    for(const el of all('.wr-panel,#wr-detail,#wr-preview'))el.scrollTop=0
  }
  function saveDialog(){
    const value=title||activeTopic||draft.value.slice(0,42).trim()||'未命名草稿'
    const box=ctx.modal('保存本地草稿',`<form class="wr-save"><label>标题<input required maxlength="160" value="${esc(value)}"></label>
      <div class="wr-line">${currentId?'<button class="btn" value="copy">另存一份</button>':''}<button class="btn primary">保存到草稿箱</button></div></form>`)
    box.querySelector('form').onsubmit=async e=>{
      e.preventDefault()
      const name=box.querySelector('input').value.trim()
      if(!name)return
      const id=e.submitter?.value==='copy'||!currentId?crypto.randomUUID():currentId
      try{
        const payload={...snapshot(),id,title:name,latex_en:source.value,notes_zh:$('#wr-message').textContent}
        if(!payload.draft_text.trim()&&!source.value.trim())return ctx.toast('请先撰写草稿')
        if(!payload.draft_text.trim())payload.draft_text=source.value.slice(0,60000)
        if(pairs.length&&source.value===pairText)payload.sentence_pairs=pairs
        drafts=(await api('drafts',payload)).drafts
        currentId=id;title=name;edited=false;drawMode()
        if(box.isConnected)ctx.closeModal()
        ctx.toast('已保存至本地草稿箱')
      }catch(err){ctx.toast(err.message)}
    }
  }
  function draftDialog(){
    const box=ctx.modal('本地草稿箱 · '+drafts.length,drafts.map((d,i)=>`<article class="wr-line">
      <button class="wr-pick" data-open-draft="${i}">${esc(d.title)}<small>${genres[d.genre]||'草稿'} · ${esc(d.updated_at?.slice(0,16).replace('T',' '))}</small></button>
      <button class="btn" data-delete-draft="${i}">删除</button></article>`).join('')||'还没有已保存的草稿。','wr-picker')
    box.onclick=async e=>{
      const b=e.target.closest('button')
      if(!b)return
      if(b.dataset.openDraft!=null){
        const chosen=drafts[b.dataset.openDraft]
        ctx.closeModal();replace(()=>load(chosen))
      }else if(b.dataset.deleteDraft!=null){
        if(!b.dataset.confirm){b.dataset.confirm='yes';b.textContent='确认删除';return}
        const id=drafts[b.dataset.deleteDraft].id
        try{
          drafts=(await api('drafts',{action:'delete',id})).drafts
          if(id===currentId){currentId='';title='';edited=true}
          drawMode();if(box.isConnected)draftDialog()
        }catch(err){ctx.toast(err.message)}
      }
    }
  }
  function replace(next){
    if(!edited)return next()
    demo.value=''
    const box=ctx.modal('当前草稿尚未保存',`<p>切换后将替换当前编辑内容。</p><div class="wr-line wr-confirm"><button data-dismiss class="btn">返回编辑</button><button class="btn primary" data-replace>放弃修改并切换</button></div>`)
    box.querySelector('[data-replace]').onclick=()=>{ctx.closeModal();next()}
  }
  async function submission(){
    const payload=snapshot()
    payload.doc_ids=bound()
    if(external().length){
      // No unsupported external ids, quotes or remarks are sent to the engine.
      delete payload.board_id
      const rows=boardRows().filter(i=>Object.hasOwn(cite,i.doc_id))
      payload.draft_text+='\n'+rows.map(i=>cite[i.doc_id]+' p.'+i.page+' '+entryText(i)).join('\n')
    }else if(board.value)await ctx.flushNotes()
    return payload
  }
  function invalidDraft(){
    if(mode==='related_work'&&!bound().length){
      $('#wr-evidence').open=true;message('请先绑定至少一篇具有核准引用键的库内论文。',true);return true
    }
    if(!draft.value.trim()&&mode!=='related_work'){message('请先填写草稿。',true);return true}
  }
  async function pack(){
    if(invalidDraft())return
    try{await skillsDrawer(ctx,{kind:'writing',...await submission()})}
    catch(err){message(err.message,true)}
  }
  async function generate(){
    if(busy||invalidDraft())return
    const job=revision,submit=$('[data-wr="generate"]')
    busy=true;submit.disabled=true
    try{
      await withKey(ctx,async cfg=>{
        const payload=await submission()
        if(!root.isConnected||job!==revision)return
        message(cfg.engine_mode==='dsh_agent'?'本机 DeepSeek Harness 智能体闭环撰写与红线自检…':'直连模型生成并执行本地体检…')
        const res=await api('generate',{...payload,engine_mode:cfg.engine_mode})
        if(!root.isConnected)return
        const agent=res.engine_mode==='dsh_agent'
        let syncError=false
        if(agent){
          try{drafts=(await ctx.get('/api/writing/drafts')).drafts;drawMode()}
          catch{syncError=true}
        }
        if(!root.isConnected)return
        if(job!==revision)return message('编辑内容已变化，未覆盖当前稿件。'+(agent?'成稿已存入草稿箱。':''),true)
        revision++;edited=!agent;example=null;demo.value=''
        if(agent){
          currentId=res.draft_id
          title=drafts.find(d=>d.id===currentId)?.title||'Harness 精校稿'
        }
        anchors=res.style_anchors;pairs=res.sentence_pairs;pairText=res.latex_en
        root.classList.remove('wr-auditing')
        view='preview';tab=mode==='related_work'?'bib':'pairs'
        const tag=agent?'Harness 精校'+(res.retried?' · 经自动续修通过':''):(res.retried?'已自动回炉 1 次':'生成完成')
        setOutput(res.latex_en,tag,res.lint_report)
        message(syncError?'成稿已保存，重新打开精写台可同步草稿箱。':res.notes_zh,syncError);drawMode()
      })
    }catch(err){if(job===revision)message(err.message,true)}
    finally{busy=false;submit.disabled=false}
  }

  function setVariant(key){
    if(!example?.compact_latex_en)return
    variant=key;compact.checked=key==='compact'
    root.classList.remove('wr-auditing')
    setOutput(compact.checked?example.compact_latex_en:example.latex_en,
      compact.checked?'精简 '+Math.round((1-example.compact_latex_en.split(/\s+/).length/example.lint_report.word_count)*1000)/10+'%':'预置样板',
      compact.checked?null:example.lint_report)
  }
  function showReportIssue(index){
    const issue=(review?.report||outputReport)?.issues[index]
    if(!issue)return
    const area=review?.input?draft:source
    if(area===source){view='source';preview()}
    const chars=Array.from(area.value)
    const [a,b]=issue.span.map(n=>chars.slice(0,n).join('').length)
    area.focus();area.setSelectionRange(a,b)
    const mirror=document.createElement('div'),style=getComputedStyle(area)
    Object.assign(mirror.style,{position:'absolute',visibility:'hidden',whiteSpace:'pre-wrap',overflowWrap:'break-word',
      width:area.clientWidth+'px',font:style.font,lineHeight:style.lineHeight,padding:style.padding})
    mirror.textContent=area.value.slice(0,a)+'\u200b';document.body.append(mirror)
    area.scrollTop=mirror.offsetHeight-area.clientHeight/2;mirror.remove()
  }
  const commands={
    settings:()=>config(ctx),save:saveDialog,drafts:draftDialog,generate,pack,
    new:()=>replace(()=>load({mode,genre:genre.value,domain:domain.value})),
    check:()=>inspect(true),'check-out':()=>inspect(false),'return-output':()=>{review=null;chooseTab('pairs')},
    phrases:()=>phraseDrawer(ctx,studio,insert),notation:()=>notationDialog(ctx,studio,insert),
    copy:()=>ctx.copy(source.value),tex:()=>ctx.download(genre.value+'.tex',source.value),
    bibcopy:()=>ctx.copy(bib()),bibfile:()=>ctx.download('refs.bib',bib()),papers
  }
  root.onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    const d=b.dataset
    if(d.wr)commands[d.wr]()
    if(d.wmode&&d.wmode!==mode){
      mode=d.wmode
      if(mode==='related_work'){genre.value='related_work';$('#wr-evidence').open=true}
      else if(genre.value==='related_work')genre.value='introduction'
      drawMode();changed()
    }
    if(d.wview){view=d.wview;preview()}
    if(d.variant)setVariant(d.variant)
    if(d.wtab){
      if(d.wtab!=='report')review=null
      chooseTab(d.wtab)
    }
    if(d.issue!=null)showReportIssue(+d.issue)
    if(d.wcite)insert('\\cite{'+cite[d.wcite]+'}')
    if(d.unbind){ids=ids.filter(id=>id!==d.unbind);evidence();changed()}
    if(d.unpin!=null){pins.splice(+d.unpin,1);drawMatches();changed()}
  }
  demo.onchange=()=>{
    const s=studio.showcases.find(s=>s.id===demo.value)
    if(s)replace(()=>load(s,true))
  }
  $('#wr-pin-form').onsubmit=e=>{
    e.preventDefault()
    const input=$('#wr-pin'),term=input.value.trim()
    if(!/^[A-Za-z][A-Za-z0-9 /+()._-]*$/.test(term)||pins.length>=100)return message('请输入英文术语，可含数字、空格和 / + ( ) . _ -，最多锁定 100 个词组。',true)
    pins=unique([...pins,term]);input.value='';drawMatches();changed()
  }
  draft.oninput=changed;$('#wr-extra').oninput=changed
  genre.onchange=()=>{contract();changed();preview()}
  domain.onchange=changed
  board.onchange=()=>{if(example&&board.value)ids=[];evidence();changed()}
  compact.onchange=()=>{
    if(example?.compact_latex_en&&!edited)setVariant(compact.checked?'compact':'standard')
    else changed()
  }
  source.oninput=()=>{
    revision++;edited=true;example=null;demo.value='';review=null;outputReport=null;reviewEpoch++;lintEpoch++
    preview();drawDetail()
    clearTimeout(lintTimer)
    if(source.value.trim())lintTimer=setTimeout(()=>inspect(false,false),320)
  }
  if(topic){
    load({mode:'zh_to_en',genre:params.genre||'abstract',topicTitle:topic.title,doc_ids:topic.anchor_papers,
      draft_text:[topic.title,topic.pain_point_and_gap,topic.core_formulation_idea,ctx.state.topics[topic.topic_id]].filter(Boolean).join('\n\n'),
      custom_instruction:'这是拟开展的研究，采用研究计划口吻，不能把假设或预期效果写成已取得的实验结果。'})
  }else if(params.board||params.mode){
    const b=boards.find(b=>b.id===params.board)
    const papers=unique((params.docs||'').split(',')).filter(id=>Object.hasOwn(cite,id)).slice(0,15)
    load({mode:params.mode||'related_work',genre:params.genre,board_id:b?.id,doc_ids:papers,
      domain:byId[papers[0]]?.domain,draft_text:b?[b.title,b.intro].filter(Boolean).join('\n'):''})
    if(params.board&&!b)message('该专题已不存在，请重新绑定证据。',true)
  }else if(ctx.writingSession){
    load(ctx.writingSession);edited=true
  }else load(studio.showcases[0],!!studio.showcases.length)
  if(params.phrases)phraseDrawer(ctx,studio,insert,params.phrases)
  if(params.notation)notationDialog(ctx,studio,insert)
  return ()=>{
    if(edited)ctx.writingSession={...snapshot(),id:currentId,title,latex_en:source.value,sentence_pairs:source.value===pairText?pairs:[]}
    else delete ctx.writingSession
    clearTimeout(lookupTimer);clearTimeout(lintTimer)
    root.classList.remove('wr-auditing')
  }
}

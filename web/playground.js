import {parameters,simulate} from './phy_sim.js'
import {figures,palette,surface,drawCharts} from './phy_charts.js'

function quantity(control,v){
  if(control.options)return control.options.find(([key])=>key===v)[1]
  return v+(control.unit?(control.unit==='°'||control.unit==='%'?'':' ')+control.unit:'')
}

function snapshot(lab,p,scene,r){
  const stamp=new Date().toLocaleString('zh-CN',{hour12:false})
  const rows=lab.controls.map(c=>c.label+' '+quantity(c,p[c.key]))
  if(p.seed!=null)rows.push('随机种子 '+p.seed)
  return [
    '## 机理沙盒 · '+lab.title,
    stamp+' · '+scene+' · 本地数值仿真',
    '**参数**　'+rows.join('，'),
    r.metrics.map(([label,value,hint])=>'- **'+label+'**　'+value+'（'+hint+'）').join('\n'),
    '**观察**　'+r.diagnosis
  ].join('\n\n')
}

export function playground(root,ctx,params){
  const {playgrounds:labs,byId,esc,icon}=ctx
  if(!labs.length){
    root.innerHTML=`<div class="page subject-page"><div class="eyebrow">PLAYGROUND</div><h1>自定义交互机理沙盒扩展指南</h1>
      <section><h2>从一个可复算的问题开始</h2><p>当前学科包暂未配置实验。先选取一篇论文，明确输入、单位、数值算子与预期趋势。</p>
      <p>在学科包的 <code>playgrounds.json</code> 声明参数范围、预设与关联条目。在 <code>web/phy_sim.js</code> 接入数值计算，并在绘图模块中注册对应图表。</p>
      <a class="btn primary" href="#/library?tab=atlas">查阅公式与基线 →</a></section></div>`
    return
  }
  const lab=labs.find(l=>l.id===params.lab)||labs[0]
  const id=lab.id
  const memory=ctx.labMemory??={}
  const selected=lab.papers.includes(params.from)?params.from:memory[id]?.doc||lab.papers[0]
  const preset=lab.presets.find(s=>s.id===params.preset)
  let scene=preset?.label||memory[id]?.scene||'默认参数'
  let p=preset||!memory[id]?parameters(lab,preset?.id):memory[id].p
  let surfaces,colors,result

  function control(c){
    const key=c.key
    if(c.options)return `<label class="pg-choice"><span>${esc(c.label)}</span><select data-param="${key}">
      ${c.options.map(([v,text])=>`<option value="${v}">${esc(text)}</option>`).join('')}</select></label>`
    return `<label class="pg-slider"><span>${esc(c.label)}</span><output for="pg-${key}"></output>
      <input id="pg-${key}" type="range" data-param="${key}" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="${esc(c.label)}"></label>`
  }
  root.innerHTML=`<div class="page pg-lab" data-lab="${id}">
    <div class="pg-head"><h1>机理沙盒</h1>
      <div class="pg-notes"><select aria-label="笔记归属论文" id="pg-paper">${lab.papers.map(k=>`<option value="${k}">${esc(byId[k].title_zh)}</option>`).join('')}</select>
        <button class="btn primary" id="pg-write">${icon('edit',15)}记入论文笔记</button>
        <button class="btn" title="查看该篇笔记" aria-label="查看该篇笔记" id="pg-read">${icon('book',16)}</button></div>
    </div>
    <div class="pg-tabs" role="group" aria-label="选择实验室">${labs.map((l,i)=>`<button data-switch="${l.id}" aria-pressed="${l.id===id}"><b>0${i+1}</b>${esc(l.short)}</button>`).join('')}</div>
    <div class="pg-scenarios"><h2>${esc(lab.title)}</h2>
      <div><span>预设</span>${lab.presets.map(s=>`<button data-preset="${s.id}">${esc(s.label)}</button>`).join('')}</div>
    </div>
    <div class="pg-layout">
      <aside class="pg-controls"><header><h3>实验参数</h3><button id="pg-reset">${icon('rotate',14)}重置默认</button></header>
        <div class="pg-inputs">${lab.controls.map(control).join('')}</div>
        ${lab.seed!=null?`<footer><span id="pg-seed"></span><button id="pg-random">换一组随机种子</button></footer>`:''}
      </aside>
      <div class="pg-output">
        <div class="pg-plots">${figures(id)}</div>
        <div class="pg-metrics">${'<div><span></span><strong></strong><small></small></div>'.repeat(4)}</div>
        <section class="pg-findings"><h3>${icon('bulb',17)}当前观察</h3><p></p></section>
      </div>
    </div>
    <div class="pg-more">
      <section class="pg-theory"><h2>控制方程与适用边界</h2>
        <div class="pg-eqs">${lab.equations.map(eq=>`<div>${ctx.math(eq,true)}</div>`).join('')}</div>
        <p>${esc(lab.explanation)}</p>
        <div class="pg-links">${lab.terms.map(k=>`<button class="chip" data-term="${k}">${esc(ctx.terms.find(t=>t.id===k).zh)}</button>`).join('')}</div>
      </section>
      <section class="pg-related"><h2>概念补给</h2>
        ${lab.cards.map(k=>`<button data-card-id="${k}"><b>${k.toUpperCase()}</b>${esc(ctx.roadmap.concept_cards.find(c=>c.id===k).title_zh)}</button>`).join('')}
        <h2>关联论文与标准</h2>
        ${lab.papers.map(k=>`<button data-paper="${k}">${icon('book',15)}${esc(byId[k].title_zh)}</button>`).join('')}
      </section>
    </div>
  </div>`
  const el=root.querySelector('.pg-lab')
  const $=q=>el.querySelector(q),all=q=>Array.from(el.querySelectorAll(q))
  const paper=$('#pg-paper'),save=$('#pg-write')
  const cells=all('.pg-metrics > div').map(d=>Array.from(d.children))
  const info=$('.pg-findings p'),inputs=all('[data-param]'),scenes=all('[data-preset]')
  const canvases=all('canvas'),keys=all('.pg-panel:first-child .pg-legend span')
  const remember=()=>memory[id]={doc:paper.value,p,scene}
  paper.value=selected
  paper.onchange=remember
  $('#pg-read').onclick=()=>ctx.go('reader',{id:paper.value,tab:'notes'})
  save.onclick=async()=>{
    const entry=ctx.docState(paper.value)
    entry.note=(entry.note?entry.note+'\n\n':'')+snapshot(lab,p,scene,result)
    save.disabled=true
    ctx.save()
    try{
      await ctx.flushNotes()
      ctx.toast('已将参数、读数与观察追加到论文笔记')
    }catch{ctx.toast('已暂存本机，磁盘写入尚未完成，请检查本地服务')}
    finally{save.disabled=false}
  }
  all('[data-paper]').forEach(b=>b.onclick=()=>ctx.go('reader',{id:b.dataset.paper,tab:'overview'}))
  all('[data-switch]').forEach(b=>b.onclick=()=>{
    if(b.dataset.switch!==id)ctx.go('playground',{lab:b.dataset.switch})
  })

  function plot(){
    drawCharts[id](surfaces[0],surfaces[1],colors,p,result)
  }
  function resize(){
    surfaces=canvases.map(surface)
    colors=palette(el)
    plot()
  }
  function refresh(){
    const start=performance.now()
    result=simulate(id,p)
    if(surfaces)plot()
    else resize()
    result.metrics.forEach((m,i)=>m.forEach((text,j)=>{cells[i][j].textContent=text}))
    info.textContent=result.diagnosis
    el.classList.toggle('pg-alert',id==='orbit'&&p.spread>Math.min(result.margin,result.cp))
    if(id==='zc')keys.forEach((key,i)=>key.classList.toggle('pg-dim',![[0,1,2,3],[0],[1,2],[3]][p.mode].includes(i)))
    remember()
    el.dataset.frameMs=(performance.now()-start).toFixed(2)
  }
  function sync(input,i){
    const c=lab.controls[i],v=p[c.key]
    if(+input.value!==v)input.value=v
    if(!c.options){
      input.previousElementSibling.value=quantity(c,v)
      input.style.setProperty('--fill',(v-c.min)/(c.max-c.min)*100+'%')
    }
  }
  function mark(label){
    scene=label
    scenes.forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===scene)))
    // A custom edit invalidates the preset URL without resetting scroll or reloading the module.
    const q=new URLSearchParams({lab:id})
    if(params.from&&lab.papers.includes(params.from))q.set('from',params.from)
    const match=lab.presets.find(s=>s.label===scene)
    if(match)q.set('preset',match.id)
    const hash='#/playground?'+q
    if(location.hash!==hash)history.replaceState(null,'',hash)
  }
  function apply(){
    inputs.forEach(sync)
    if(p.seed!=null)$('#pg-seed').textContent='种子 '+p.seed
    scenes.forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===scene)))
    refresh()
  }
  inputs.forEach((input,i)=>input.oninput=()=>{
    if(scene!=='自定义参数')mark('自定义参数')
    p[input.dataset.param]=+input.value
    sync(input,i)
    refresh()
  })
  scenes.forEach(b=>b.onclick=()=>{
    mark(b.textContent)
    p=parameters(lab,b.dataset.preset)
    apply()
  })
  $('#pg-reset').onclick=()=>{mark('默认参数');p=parameters(lab);apply()}
  if(p.seed!=null)$('#pg-random').onclick=()=>{
    mark('自定义参数')
    p.seed=p.seed%999999+1
    apply()
  }
  canvases.forEach((canvas,i)=>{
    const tip=canvas.nextElementSibling
    canvas.onpointermove=e=>{
      const s=surfaces[i],xy=s.hit(e.offsetX,e.offsetY)
      tip.hidden=!xy
      if(xy)tip.textContent=s.describe(...xy)
    }
    canvas.onpointerleave=()=>{tip.hidden=true}
  })
  if(id==='pilot'){
    const canvas=canvases[0]
    canvas.title='单击网格选择目标资源元素'
    canvas.onclick=e=>{
      const xy=surfaces[0].hit(e.offsetX,e.offsetY)
      if(!xy)return
      mark('自定义参数')
      p.symbol=Math.max(1,Math.min(14,Math.round(xy[0])))
      p.carrier=Math.max(1,Math.min(24,Math.round(xy[1])))
      apply()
    }
  }
  apply()
  const ro=new ResizeObserver(resize)
  canvases.forEach(c=>ro.observe(c,{box:'device-pixel-content-box'}))
  const mo=new MutationObserver(()=>{colors=palette(el);plot()})
  mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
  window.addEventListener('resize',resize)
  return ()=>{ro.disconnect();mo.disconnect();window.removeEventListener('resize',resize)}
}

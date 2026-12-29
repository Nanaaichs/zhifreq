import {calibrate,exportPoints,delta} from './plot_digitizer.mjs'

const ticks=['X1','X2','Y1','Y2'],titles=['Proposed','LMMSE Baseline','Reference']
const formats={numpy:'NumPy',matlab:'MATLAB',csv:'CSV'}
const inks=['#01695e','#bd4c07','#6156c0']
const num=n=>Number(n.toPrecision(5)).toString()
const sign=n=>(n>0?'+':'')+num(n)
export function ruler(ctx,row,side,sheet,state,notify){
  const {icon:i,esc:e}=ctx,water=row.paradigm==='waterfall-bound'
  if(!state.series)Object.assign(state,{
    anchors:[],ticks:['0','15',water?'1e-4':'0','1'],logs:[false,water],edit:-1,
    series:[{name:titles[0],points:[]}],current:0,format:'numpy'
  })
  const s=state,$=q=>side.querySelector(q),img=sheet.querySelector('img')
  const axis=(name,j)=>`<div class="fg-axis">
    <label>${name} <select data-axis="${j}" aria-label="${name} 轴模式"><option value="linear">线性</option>
      <option value="log" ${s.logs[j]?'selected':''}>Log10</option></select></label>
    ${[2*j,2*j+1].map(k=>`<div><button data-anchor="${k}" title="重新标定 ${ticks[k]}">${ticks[k]}</button>
      <input aria-label="${ticks[k]}" data-tick="${k}" value="${e(s.ticks[k])}"></div>`).join('')}</div>`
  side.innerHTML=`<div class="fg-ruler">
    <div class="fg-subhead"><strong>01　四点标定</strong><button data-restart>重新标定</button></div>
    ${axis('X',0)}${axis('Y',1)}
    <p class="fg-hint" role="status"></p>
    <output class="fg-read"></output>
    <div class="fg-subhead"><strong>02　曲线采样</strong><button data-add>＋ 新曲线</button></div>
    <div class="fg-curves"></div>
    <div class="fg-editline"><input maxlength="45" aria-label="曲线名称" data-series-name>
      <button data-undo>撤销</button><button data-erase>清空本条</button></div>
    <div class="fg-delta"></div>
    <div class="fg-subhead"><strong>03　导出数据</strong>
      <div>${Object.entries(formats).map(([k,label])=>`<button data-format="${k}">${label}</button>`).join('')}</div></div>
    <pre class="fg-data"></pre>
    <footer><button class="btn" data-clipboard>${i('copy',14)}复制</button>
      <button class="btn" data-file>${i('download',14)}下载</button>
      <button class="btn primary" data-note>${i('pen',14)}记入本文笔记</button></footer>
    <p class="fg-caveat">从图上估读，精度受像素与线宽限制。增益按后一采样点减前一点计算，Y 的分贝差仅适用于正值功率比。</p>
  </div>`
  const layer=document.createElementNS('http://www.w3.org/2000/svg','svg')
  layer.setAttribute('viewBox',`0 0 ${row.width} ${row.height}`);layer.classList.add('fg-overlay')
  const glass=document.createElement('canvas');glass.className='fg-glass';glass.width=glass.height=240;glass.hidden=true
  const pen=glass.getContext('2d')
  sheet.append(layer,glass)
  const curve=()=>s.series[s.current]
  let map,physical,code
  function draw(){
    const z=row.width/Math.max(1,sheet.getBoundingClientRect().width)
    const circ=(p,t,c)=>`<circle cx="${p.x}" cy="${p.y}" r="${z*(t?5:4)}" fill="${c}" stroke="white" stroke-width="${1.5*z}"/>
      ${t?`<text text-anchor="middle" x="${Math.max(10*z,Math.min(row.width-z*10,t[0]==='X'?p.x:p.x+z*15))}" y="${t[0]==='X'&&p.y<row.height-z*36?p.y+z*32:p.y<z*24?p.y+z*20:p.y-z*9}" fill="${c}" stroke="white" paint-order="stroke" stroke-width="${3*z}" font-size="${12*z}" font-weight="bold">${t}</text>`:''}`
    layer.innerHTML=s.anchors.map((p,k)=>circ(p,ticks[k],k<2?'#aa420c':'#4338aa')).join('')+
      s.series.map(({points},k)=>`<polyline fill="none" stroke="${inks[k]}" stroke-width="${z*2}" points="${points.map(p=>p.x+','+p.y).join(' ')}"/>`+
        points.map(p=>circ(p,'',inks[k])).join('')).join('')
  }
  function read(p){
    $('.fg-read').textContent=p?'X  '+num(p.x)+'    ·    Y  '+num(p.y):'X  —    ·    Y  —'
  }
  function refresh(){
    map=null;physical=null;code=''
    const next=s.edit>=0?s.edit:s.anchors.length
    let hint=next<4?'请点选 '+ticks[next]+' = '+s.ticks[next]+' 的刻度线（同一子图）':'标定完成，点击曲线采样。点刻度标签可重标。'
    try{
      if(s.anchors.length===4){
        map=calibrate(s.anchors,s.ticks,...s.logs)
        physical=s.series.map(({name,points})=>({name,points:points.map(map.read)}))
        code=exportPoints(physical,s.format)
      }
    }catch(err){hint=err.message;map=null}
    $('.fg-hint').textContent=hint
    side.querySelectorAll('[data-anchor]').forEach((b,k)=>{b.disabled=k>s.anchors.length;b.setAttribute('aria-pressed',k===next)})
    $('[data-add]').disabled=s.series.length===3
    $('.fg-curves').innerHTML=s.series.map((v,k)=>`<button style="--ink:${inks[k]}" data-curve="${k}" aria-pressed="${s.current===k}">${e(v.name||titles[k])} · ${v.points.length}</button>`).join('')
    if(document.activeElement!==$('[data-series-name]'))$('[data-series-name]').value=curve().name
    const pts=physical?.[s.current].points||[]
    const d=pts.length>=2&&delta(pts.at(-2),pts.at(-1))
    read(pts.at(-1))
    $('.fg-delta').innerHTML=d?`<strong>ΔX ${sign(d.dx)}${water?' dB':''}</strong><span>${d.ratio!==null?'Y × '+num(d.ratio)+'　'+sign(d.db)+' dB':'ΔY '+sign(d.dy)}</span>`:'同一曲线采集两点后，显示 ΔX 和 Y 变化'
    $('.fg-data').textContent=code||'完成四点标定后显示数据'
    side.querySelectorAll('footer button').forEach(b=>b.disabled=!physical?.some(v=>v.points.length))
    side.querySelectorAll('[data-format]').forEach(b=>b.setAttribute('aria-pressed',s.format===b.dataset.format))
    draw()
  }
  function at(ev){
    const rect=img.getBoundingClientRect()
    return {x:(ev.clientX-rect.left)*row.width/rect.width,y:(ev.clientY-rect.top)*row.height/rect.height}
  }
  sheet.onpointermove=ev=>{
    const p=at(ev)
    if(!img.naturalWidth)return
    const rect=sheet.getBoundingClientRect(),x=ev.clientX-rect.left,y=ev.clientY-rect.top
    glass.hidden=false;glass.style.left=(x+(x>rect.width-145?-136:18))+'px'
    glass.style.top=(y+(y>rect.height/2?-136:18))+'px'
    pen.fillStyle='#fff';pen.fillRect(0,0,240,240);pen.imageSmoothingEnabled=false
    const size=Math.min(68,30*row.width/rect.width)
    pen.drawImage(img,p.x-size/2,p.y-size/2,size,size,0,0,240,240)
    pen.beginPath();pen.moveTo(0,120);pen.lineTo(240,120);pen.moveTo(120,0);pen.lineTo(120,240)
    pen.strokeStyle='#122463';pen.lineWidth=1.8;pen.stroke()
    if(map)try{read(map.read(p))}catch{read()}
  }
  sheet.onpointerleave=()=>{glass.hidden=true}
  sheet.onclick=ev=>{
    const p=at(ev)
    if(s.edit>=0){s.anchors[s.edit]=p;s.edit=-1}
    else if(s.anchors.length<4)s.anchors.push(p)
    else if(map){
      try{map.read(p)}catch(err){return notify(err.message)}
      curve().points.push(p)
    }
    refresh()
  }
  side.oninput=ev=>{
    const a=ev.target.dataset,v=ev.target.value
    if('axis'in a)s.logs[a.axis]=v==='log'
    if('tick'in a)s.ticks[a.tick]=v
    if('seriesName'in a)curve().name=v
    refresh()
  }
  side.onclick=ev=>{
    const b=ev.target.closest('button');if(!b)return
    const a=b.dataset
    if('anchor'in a)s.edit=s.edit===+a.anchor?-1:+a.anchor
    else if('restart'in a){s.anchors=[];s.edit=-1}
    else if('curve'in a)s.current=+a.curve
    else if('add'in a&&s.series.length<3){
      s.current=s.series.length;s.series.push({name:titles[s.current],points:[]})
    }else if('undo'in a)curve().points.pop()
    else if('erase'in a)curve().points=[]
    else if(a.format)s.format=a.format
    else if('clipboard'in a)return navigator.clipboard.writeText(code).then(()=>notify('已复制 '+formats[s.format]),()=>notify('请允许剪贴板访问'))
    else if('file'in a)return ctx.download(row.id+{numpy:'.py',csv:'.csv',matlab:'.m'}[s.format],code)
    else if('note'in a){
      const d=ctx.docState(row.doc_id)
      const axes=['X','Y'].map((name,j)=>name+' '+(s.logs[j]?'Log10':'线性')+' '+s.ticks.slice(j*2,j*2+2).join(' → ')).join('，')
      d.note=(d.note||'')+'\n\n### '+row.label+' · p.'+row.page+' 曲线估读\n\n'+row.caption_zh+'\n\n'+axes+'。由图片取点估算。\n\n~~~csv\n'+exportPoints(physical,'csv')+'~~~\n'
      ctx.save();return notify('已追加至本文研读笔记')
    }
    refresh()
  }
  const observer=new ResizeObserver(draw);observer.observe(sheet);refresh()
  return ()=>{
    observer.disconnect();glass.remove();layer.remove()
    sheet.onpointermove=sheet.onpointerleave=sheet.onclick=side.onclick=side.oninput=null
  }
}

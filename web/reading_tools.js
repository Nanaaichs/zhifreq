import {esc,math} from './article.js'
import {icon} from './icons.js'

// A styled/accented nucleus is one atom. Looking inside it would mistake
// \mathcal{K}, \mathrm{KL} or \hat{x} for an unrelated plain variable.
const modifiers=/^\\(?:math(?:rm|bf|it|sf|scr|bb|cal|frak|tt|normal)|text\w*|operatorname|boldsymbol|bm|hat|widehat|bar|tilde|widetilde|vec|dot|ddot|overline|underline|overrightarrow)$/
function atoms(tex){
  const tokens=String(tex).match(/\\[a-zA-Z]+|\\.|[a-zA-Z]+|\d+|[^\s]/gu)||[]
  const out=[]
  for(let i=0;i<tokens.length;i++){
    let token=tokens[i]
    if((modifiers.test(token)||token==='_')&&tokens[i+1]){
      const start=++i
      if(tokens[i]==='{'){
        let depth=1
        while(depth&&i+1<tokens.length){
          const t=tokens[++i]
          if(t==='{')depth++
          if(t==='}')depth--
        }
      }
      const arg=tokens.slice(start,i+1)
      if(arg[0]==='{'&&arg.at(-1)==='}'){arg.shift();arg.pop()}
      token+='{'+arg.join('')+'}'
    }
    out.push(token)
  }
  return out
}

export function matchSymbols(latex,symbols=[]){
  const eq=atoms(latex),matches=[]
  for(const [index,s] of symbols.entries()){
    if(!s.symbol_latex)continue
    const parts=atoms(s.symbol_latex)
    if(!parts.length)continue
    const exact=eq.findIndex((v,i)=>v===parts[0]&&parts.every((p,j)=>eq[i+j]===p))
    // y_{t-j} is a delayed sample of y_t, but y_k is a different index.
    const shifted=exact<0&&parts.length===2&&parts[1]==='_{t}'?
      eq.findIndex((v,i)=>v===parts[0]&&/^_\{t[+-].+\}$/.test(eq[i+1])):-1
    if(exact>=0||shifted>=0)matches.push({index,at:exact<0?shifted:exact,rank:exact<0?2:parts.length===1&&eq[exact+1]?.startsWith('_')?1:0})
  }
  return matches.sort((a,b)=>a.rank-b.rank||a.at-b.at).slice(0,8).map(m=>m.index)
}

export function symbolStrip(latex,symbols){
  const found=matchSymbols(latex,symbols)
  if(!found.length)return ''
  return `<div class="bi-eq-syms"><span>本式符号</span>${found.map(i=>{
    const s=symbols[i],meaning=s.meaning_zh||''
    return `<button data-eq-sym="${i}" aria-label="${esc(meaning)}">${math(s.symbol_latex)}${meaning.length<=9?esc(meaning):''}</button>`
  }).join('')}</div>`
}

export const typography=`<details class="bi-typo"><summary aria-label="排版设置">Aa<span> 排版</span></summary>
  <div><b>正文字号</b><div><button data-bi-font="compact">紧凑</button><button data-bi-font="standard">标准</button><button data-bi-font="large">大字</button></div>
  <b>版心宽度</b><div><button data-bi-wide="false">标准版心</button><button data-bi-wide="true">宽屏展开</button></div>
  <button data-bi="shortcuts">键盘快捷键 (?)</button></div></details>
  <button data-bi="focus" title="专注阅读 (F)">专注</button>`

export function readingControls(ctx,el,cfg,on,preserve,go,back){
  const menu=el.querySelector('.bi-typo'),toc=el.querySelector('.bi-toc')
  const notes=el.querySelector('.bi-notebook')
  let hideToc,hideNotes
  const apply=()=>{
    el.dataset.font=cfg.font||'standard'
    el.dataset.wide=!!cfg.wide
    for(const b of menu.querySelectorAll('[data-bi-font],[data-bi-wide]')){
      b.setAttribute('aria-pressed',b.dataset.biFont===el.dataset.font||b.dataset.biWide===el.dataset.wide)
    }
  }
  apply()
  function focus(){
    preserve(()=>{
      const active=document.body.classList.toggle('is-focus-reading')
      if(active){hideToc=toc.hidden;hideNotes=notes.hidden}
      toc.hidden=active||hideToc
      notes.hidden=active||hideNotes
    })
  }
  const help=()=>{
    menu.open=false
    const rows=[['[','上一章'],[']','下一章'],['1','左英右中'],['2','上英下中'],['3','纯享中文'],['F','开关专注模式'],['B','返回刚才位置'],['?','快捷键速查']]
    ctx.modal('阅读键盘快捷键',rows.map(([k,v])=>`<p><kbd>${k}</kbd>${v}</p>`).join(''),'bi-shortcuts')
  }
  on(document,'click',e=>{if(!menu.contains(e.target))menu.open=false})
  on(el,'click',e=>{
    const a=e.target.closest('button')?.dataset
    if(!a)return
    if(a.bi==='focus'||a.bi==='focus-exit')focus()
    if(a.bi==='shortcuts')help()
    if(a.biFont||a.biWide){
      if(a.biFont)cfg.font=a.biFont
      if(a.biWide)cfg.wide=a.biWide==='true'
      preserve(apply);ctx.save()
    }
  })
  on(document,'keydown',e=>{
    if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||
      e.target.closest('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]')||
      menu.closest('.bi-reader-controls').hidden||menu.closest('.bi-source-controls'))return
    const k=e.key.toLowerCase()
    if(k==='escape'){menu.open=false;return}
    if(k==='f'&&!e.repeat){menu.open=false;focus()}
    else if(k==='?')help()
    else if(k==='b')back()
    else if(k==='['||k===']'){
      const sections=[...el.querySelectorAll('.bi-section:not(:has(.bi-pending))')]
      const y=el.querySelector('.bi-scroll').getBoundingClientRect().top+30
      const i=sections.findLastIndex(s=>s.getBoundingClientRect().top<=y)
      const dest=sections[i+(k==='['?-1:1)]
      if(dest)go(dest.dataset.key)
      else if(k==='[')go('front')
    }else if(/^[123]$/.test(k)&&!el.classList.contains('bi-english-only')){
      el.querySelectorAll('[data-layout-choice]')[Number(k)-1].click()
    }else return
    e.preventDefault()
  })
}

export function floatingFigure(el,on,go){
  const box=document.createElement('aside')
  box.className='bi-pip';box.hidden=true
  box.setAttribute('aria-label','悬浮伴读')
  box.innerHTML=`<header><strong></strong>
    <button data-fold aria-expanded="true">收起</button><button data-size>放大</button>
    <button data-return>跳回原处</button><button aria-label="关闭悬浮伴读" data-dismiss-pip>${icon('x',16)}</button></header>
    <div class="bi-pip-body"></div>`
  el.append(box)
  let key,drag
  const header=box.querySelector('header'),body=box.querySelector('.bi-pip-body')
  const fold=box.querySelector('[data-fold]'),size=box.querySelector('[data-size]')
  function place(x,y){
    const limit=(n,max)=>Math.max(6,Math.min(n,max-6))+'px'
    box.style.bottom=box.style.right='auto'
    box.style.left=limit(x,innerWidth-box.offsetWidth)
    box.style.top=limit(y,innerHeight-box.offsetHeight)
  }
  function fit(){
    if(innerWidth<=760){box.style.inset='';return}
    if(body.hidden)collapse(false)
    if(box.hidden||!box.style.left)return
    const {left,top}=box.getBoundingClientRect()
    place(left,top)
  }
  on(header,'pointerdown',e=>{
    if(innerWidth<=760||e.button||e.target.closest('button'))return
    // Moving the panel can put an image under the original press point.
    // Keep the browser's native image drag from cancelling this capture.
    e.preventDefault()
    const r=box.getBoundingClientRect()
    drag={id:e.pointerId,x:e.clientX-r.left,y:e.clientY-r.top}
    header.setPointerCapture(e.pointerId)
  })
  function move(e){
    if(drag?.id===e.pointerId)place(e.clientX-drag.x,e.clientY-drag.y)
  }
  on(header,'pointermove',move)
  on(header,'pointerup',move)
  on(header,'lostpointercapture',()=>{drag=null})
  on(window,'resize',fit)
  function collapse(v){
    body.hidden=v;fold.textContent=v?'展开':'收起';fold.setAttribute('aria-expanded',!v)
  }
  function close(){
    box.hidden=true;key=null;body.replaceChildren()
    el.querySelector('[data-bi=pip][aria-pressed=true]')?.setAttribute('aria-pressed',false)
  }
  on(header,'click',e=>{
    const btn=e.target.closest('button')
    if(btn===size)size.textContent=box.classList.toggle('bi-pip-wide')?'紧凑':'放大'
    else if(btn?.hasAttribute('data-dismiss-pip'))return close()
    else if(btn?.hasAttribute('data-return')){go(key);if(innerWidth<=760)collapse(true)}
    else if(innerWidth<=760)collapse(!body.hidden)
    fit()
  })
  return (btn,b,table)=>{
    if(key===b.block_id)return close()
    close();key=b.block_id
    btn.setAttribute('aria-pressed',true)
    const url=b.img_url||b.crop_url,label=b.label||((b.kind==='figure'?'图 ':'表 ')+(b.fig_num||b.table_num))
    header.querySelector('strong').textContent=label+'　·　p.'+b.page
    const caption=b.caption_zh||b.caption_en||''
    body.innerHTML=(url?`<img alt="${esc(label)}" src="${esc(url)}">`:table?.innerHTML||'')+`<p>${esc(caption)}</p>`
    const img=body.querySelector('img')
    if(img)img.onload=fit
    collapse(false);box.hidden=false;fit()
  }
}

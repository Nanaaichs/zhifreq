import katex from './vendor/katex/katex.js'
import {icon} from './icons.js'

export const esc = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function math(src,display=false){
  if(!src||src==='—') return '—'
  try {
    return katex.renderToString(String(src),{displayMode:display,output:'htmlAndMathml',trust:false,strict:'ignore',maxSize:20})
  }catch(e){
    return `<code class="invalid-math" title="${esc(e.message)}">${esc(src)}</code>`
  }
}
const jump = n=>`<button type="button" class="page-link" data-page="${n}">${icon('arrow-up-right',13)}原文 p.${n}</button>`
// Parse only the corpus dialect. User notes cannot inject raw HTML, styles or remote images.
function inline(text, plain=esc, links=false) {
  const re=/\$(?!\$)([^$\n]+)\$|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|原\s*PDF\s*p\.\s*(\d+)/gi
  let out='', start=0
  for(const m of String(text).matchAll(re)){
    out+=plain(text.slice(start,m.index))
    const [,eq,code,label,url,bold,em,page]=m
    if(eq)out+=math(eq)
    else if(code)out+=' <code>'+esc(code)+'</code> '
    else if(label)out+=`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`
    else if(bold)out+='<strong>'+inline(bold,plain,links)+'</strong>'
    else if(em)out+='<em>'+inline(em,plain,links)+'</em>'
    else out+=links?jump(page):esc(m[0])
    start=m.index+m[0].length
  }
  return out+plain(text.slice(start))
}
export function rich(text){return inline(String(text??''))}
const regexEscape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
export function dictionary(ctx,id){
  const preferred=new Set(ctx.guides[id]?.glossary_terms||[])
  const words=new Map()
  for(const term of ctx.terms){
    if(term.zh.length>=2 && (!words.has(term.zh)||preferred.has(term.id)||term.id.startsWith('U')))words.set(term.zh,term.id)
  }
  const pattern=new RegExp([...words.keys()].sort((a,b)=>b.length-a.length).map(regexEscape).join('|'),'gu')
  const seen=new Set()
  return ()=>{
    let left=3
    return text=>{
      let start=0,out=''
      for(const m of text.matchAll(pattern)){
        if(!left)break
        const term=words.get(m[0])
        if(seen.has(term))continue
        seen.add(term);left--
        out+=esc(text.slice(start,m.index))+`<button class="term-mark" data-pop="${esc(term)}">${esc(m[0])}</button>`
        start=m.index+m[0].length
      }
      return out+esc(text.slice(start))
    }
  }
}
export function markdown(ctx,text,{id,highlight=false,edition=!!id}={}){
  const mark=highlight?dictionary(ctx,id):()=>esc
  const lines=String(text).replace(/\r/g,'').split('\n')
  const html=[]
  let section=0,i=0,block=0,page=1,chapter='题录与摘要'
  // Navigation controls, highlighting and formula internals never consume a block index.
  const anchor=(sourcePage=page)=>edition?
    ` data-block="${block++}" data-source-page="${sourcePage}" data-chapter="${esc(chapter)}"`:''
  const pin=kind=>edition?`<button type="button" class="hl-pin" data-pin-${kind} title="钉入专题" aria-label="钉入专题">${icon('pin',15)}<span>钉入专题</span></button>`:''
  const columns=row=>row.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(c=>rich(c.trim().replace(/\\\|/g,'|')))
  while(i<lines.length){
    let s=lines[i++].trim()
    if(!s)continue
    if(s.startsWith('```')){
      const block=[]
      while(i<lines.length&&!lines[i].startsWith('```'))block.push(lines[i++])
      i++;html.push('<pre><code>'+esc(block.join('\n'))+'</code></pre>');continue
    }
    if(s.startsWith('$$')){
      s=s.slice(2)
      while(i<lines.length&&!s.trimEnd().endsWith('$$'))s+='\n'+lines[i++]
      html.push('<div class="math-block"'+anchor()+'>'+math(s.trim().replace(/\$\$$/,''),true)+pin('math')+'</div>');continue
    }
    const h=s.match(/^(#{1,5})\s+(.+?)(?:\s*\[p\.(\d+)\])?$/)
    if(h){
      const k=h[1].length
      if(k===2||k===3){
        chapter=h[2].replace(/\*\*/g,'')
        if(h[3])page=Number(h[3])
      }
      html.push(`<h${k}${k===2&&id?' id="sec-'+(++section)+'"':''}${k===2||k===3?anchor():''}>${rich(h[2])}${h[3]&&id?jump(h[3]):''}</h${k}>`)
      continue
    }
    const fig=s.match(/^!\[(.+)\]\((figures\/([a-z0-9_]+)\/fig[\w.-]+\.png)\)$/i)
    if(fig&&id&&fig[3]===id){
      const info=ctx.byId?.[id]??ctx.catalog?.find(d=>d.id===id)
      const fp=info?.figures.find(f=>f.rel_path.endsWith('/'+fig[2]))?.page
      const lamp=`<a href="#/library?tab=figures&amp;fig=${id}__${fig[2].split('/').pop().slice(0,-4)}">${icon('grid',13)} 画廊灯箱</a>`
      html.push(`<figure${anchor(fp)}><button class="art-zoom" title="放大查看原图"><img src="/data/${fig[2]}" alt="${esc(fig[1])}"><span>${icon('zoom-in')}</span></button>${pin('figure')}<figcaption>${rich(fig[1])}　${lamp}</figcaption></figure>`);continue
    }
    if(s.startsWith('>')){
      const sourcePage=s.match(/原\s*PDF\s*p\.\s*(\d+)/i)?.[1]
      html.push('<blockquote'+anchor(sourcePage)+'>'+inline(s.replace(/^>\s*/,''),esc,!!id)+'</blockquote>');continue
    }
    if(s.startsWith('|')&&/^\s*\|\s*:?-/.test(lines[i])){
      const row=(line,cell)=>'<tr>'+columns(line).map(v=>'<'+cell+'>'+v+'</'+cell+'>').join('')+'</tr>'
      let t='<div class="table-wrap"><table><thead>'+row(s,'th')+'</thead><tbody>';i++
      while(i<lines.length&&lines[i].trim().startsWith('|'))t+=row(lines[i++],'td')
      html.push(t+'</tbody></table></div>');continue
    }
    const list=/^(?:[-*+]|\d+\.)\s+/
    if(list.test(s)){
      const k=/^\d/.test(s)?'ol':'ul';let listHTML='<'+k+'>'
      i--
      while(i<lines.length&&list.test(lines[i]))listHTML+='<li'+anchor()+'>'+inline(lines[i++].replace(list,''),mark(),!!id)+'</li>'
      html.push(listHTML+'</'+k+'>');continue
    }
    html.push('<p'+anchor()+'>'+inline(s,mark(),!!id)+'</p>')
  }
  return html.join('\n')
}
export const sheetBar='<div class="reading-sheet-top"><button data-sheet-close aria-label="关闭预览">关闭 ×</button></div>'
export function articleEvents(ctx){
  const pop=document.getElementById('term-pop')
  let hideTimer,anchor
  function close(){pop.hidden=true;anchor=null}
  function later(){if(innerWidth<=760)return;clearTimeout(hideTimer);hideTimer=setTimeout(close,230)}
  function show(el){
    if(document.querySelector('.hl-pop:not([hidden])')||!window.getSelection().isCollapsed)return
    clearTimeout(hideTimer)
    if(el===anchor)return
    const t=ctx.terms.find(t=>t.id===el.dataset.pop)
    if(!t)return
    anchor=el
    const full=t.en+(t.abbr&&t.abbr!=='—'?' ('+t.abbr+')':'')
    pop.innerHTML=sheetBar+`<div class="pop-head"><strong>${esc(t.zh)}</strong><code>${t.id}</code></div>
      <div class="pop-en">${esc(full)}</div><div class="pop-sym">符号　${math(t.symbol_latex)}　 ·　单位　${esc(t.unit||'—')}</div>
      <div>${rich(t.definition)}</div>
      ${t.forbidden?.length?'<div class="pop-warn">禁用译法　'+esc(t.forbidden.join('、'))+'</div>':''}
      <div class="pop-src">依据　${(t.sources||[]).map(s=>`<button data-doc="${esc(s.doc_id)}" data-jump="${Number(s.page)}">${esc(s.doc_id)} p.${Number(s.page)}</button>`).join(' ')||esc(t.source_text||'项目约定')}</div>
      <div class="pop-end"><button class="btn" id="copy-word">${icon('copy',14)}复制英文全称</button><button class="btn" data-term="${esc(t.id)}">在术语库查看辨析${icon('arrow-right',13)}</button></div>`
    pop.querySelector('#copy-word').onclick=()=>ctx.copy(full)
    pop.querySelector('[data-sheet-close]').onclick=close
    pop.hidden=false
    const r=el.getBoundingClientRect(), b=pop.getBoundingClientRect()
    pop.style.left=Math.max(8,Math.min(innerWidth-b.width-10,r.left-24))+'px'
    pop.style.top=Math.max(8,Math.min(innerHeight-b.height-8,r.bottom+b.height+8<innerHeight?r.bottom+6:r.top-b.height-6))+'px'
  }
  document.addEventListener('pointerover',e=>{
    const a=e.target.closest('.term-mark')
    if(a&&!e.buttons&&e.pointerType!=='touch')show(a)
    else if(pop.contains(e.target))clearTimeout(hideTimer)
  })
  document.addEventListener('pointerout',e=>{if(e.target.closest('.term-mark,#term-pop'))later()})
  document.addEventListener('focusin',e=>{if(e.target.matches('.term-mark'))show(e.target);else if(!pop.contains(e.target))close()})
  document.addEventListener('click',e=>{
    const a=e.target.closest('.term-mark')
    if(a&&!e.target.closest('[data-hl]'))return show(a)
    if(!pop.contains(e.target))close()
    const img=e.target.closest('.art-zoom')?.querySelector('img')
    if(img){
      const body=ctx.modal(img.alt,`<div class="light-image"><img src="${esc(img.src)}" alt="${esc(img.alt)}"></div>`,'lightbox')
      body.querySelector('img').onclick=e=>e.target.classList.toggle('full-size')
    }
  })
  document.addEventListener('scroll',e=>{
    if(pop.hidden||pop.contains(e.target))return
    if(anchor?.matches(':hover')){
      const el=anchor
      anchor=null
      show(el)
    }else close()
  },true)
  document.addEventListener('keydown',e=>{if(e.key==='Escape')close()})
  return close
}

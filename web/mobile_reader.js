// Loaded with the reader only. The encoder is deferred until the first handoff.
export const touchPDF=()=>innerWidth<=760||matchMedia('(pointer: coarse)').matches

export const handoffButton=`<button type="button" data-mobile-handoff title="手机扫码续读" aria-label="手机扫码续读">
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
  <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM14 14h3v3h4M14 18v3h3M21 21h-2M21 12v2"/></svg>
  <span>手机扫码续读</span></button>`

function serverBase(value){
  const url=new URL(value)
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'){
    throw new Error('请输入完整的服务器地址，不含账号、路径或参数。')
  }
  return url.origin
}

export async function handoff(ctx,params){
  const local=['127.0.0.1','localhost','[::1]'].includes(location.hostname)
  const body=ctx.modal('手机扫码接力阅读',`<div class="handoff-doc">${ctx.esc(ctx.paper(params.id).title_zh)}</div>
    <div class="handoff-meta">${params.mode==='bilingual'?'双语全文':'伴读台'} · 原文第 ${params.page||1} 页</div>
    <div class="handoff-code" aria-live="polite"></div>
    ${local?`<label>服务器 / 局域网外部地址前缀<input type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://papers.lab.edu.cn"></label>`:''}
    <p data-handoff-note></p><div class="handoff-link"><textarea readonly aria-label="续读链接" rows="2"></textarea>
      <button class="btn primary" data-copy-link>复制链接</button></div>
    <p>配置访客口令（ZHIFREQ_VIEWER_PASSWORD）后，可分享给同门或导师只读查阅。手机浏览器菜单中选「添加到主屏幕」即可快捷打开。</p>`,'handoff-dialog')
  const base=body.querySelector('input'),code=body.querySelector('.handoff-code'),note=body.querySelector('[data-handoff-note]')
  const link=body.querySelector('textarea'),copy=body.querySelector('[data-copy-link]')
  if(base)base.value=ctx.cache.get('handoffServer')||location.origin
  const tail='/#/reader?'+new URLSearchParams(params)
  try{
    const {qrSVG}=await import('./qr.js')
    function draw(){
      code.replaceChildren()
      link.value='';copy.disabled=true
      note.textContent=''
      try{
        const prefix=serverBase(base?base.value.trim():location.origin)
        if(base)ctx.cache.set('handoffServer',prefix)
        if(['127.0.0.1','localhost','[::1]'].includes(new URL(prefix).hostname)){
          note.textContent='这是本机地址。请换成手机能访问的局域网或 HTTPS 地址后再扫码。'
        }
        link.value=prefix+tail
        link.style.height='auto'
        link.style.height=(link.scrollHeight+2)+'px'
        copy.disabled=false
        code.innerHTML=qrSVG(link.value)
      }catch(e){note.textContent=e instanceof TypeError?'请输入 http:// 或 https:// 开头的有效地址。':e.message}
    }
    draw()
    base?.addEventListener('input',draw)
    copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(link.value)
      }catch{
        link.focus();link.select()
        if(!document.execCommand('copy')){note.textContent='请长按已选中的链接复制。';return}
      }
      copy.textContent='已复制'
      setTimeout(()=>{copy.textContent='复制链接'},1600)
    }
  }catch{note.textContent='二维码组件载入失败，请刷新后重试。'}
}

// Keep pan and zoom inside this pane. Only the requested page is mounted.
export function pageViewer(host,{id,page,total,url,change}){
  host.innerHTML=`<div class="mobile-pdf">
    <div class="pdf-turn"><button type="button" data-prev>上一页</button>
    <label>第 <input type="number" inputmode="numeric" min="1" aria-label="跳转页码"> / <span></span> 页</label>
    <button type="button" data-next>下一页</button></div>
    <div class="pdf-pan"><img tabindex="0" role="button" aria-pressed="false" aria-label="切换原尺寸" draggable="false"></div>
    <footer><button type="button" data-zoom>原尺寸放大</button><a target="_blank" rel="noopener noreferrer">打开原 PDF ↗</a></footer></div>`
  const $=s=>host.querySelector(s)
  const pane=$('.pdf-pan'),img=$('img'),box=$('input'),zoom=$('[data-zoom]')
  const count=Math.min(800,Number(total)||1)
  box.max=count
  $('.pdf-turn span').textContent=count
  function scale(large,x=.5,y=.5){
    pane.classList.toggle('is-large',large)
    img.setAttribute('aria-pressed',large)
    zoom.textContent=large?'适应宽度':'原尺寸放大'
    pane.scrollLeft=large?x*img.width-pane.clientWidth/2:0
    pane.scrollTop=large?y*img.height-pane.clientHeight/2:0
  }
  function show(n,notify=true){
    page=Math.max(1,Math.min(count,Math.trunc(Number(n))||1))
    box.value=page
    $('[data-prev]').disabled=page===1
    $('[data-next]').disabled=page===count
    scale(false)
    img.alt=`原文第 ${page} 页`
    img.src=`/api/pdf-page/${encodeURIComponent(id)}/${page}.png`
    $('a').href=url+'#page='+page
    if(notify)change?.(page)
  }
  $('[data-prev]').onclick=()=>show(page-1)
  $('[data-next]').onclick=()=>show(page+1)
  box.onchange=()=>show(box.value)
  box.onkeydown=e=>{if(e.key==='Enter')box.blur()}
  img.onerror=()=>{img.alt='原页加载失败，请打开原 PDF 查看'}
  zoom.onclick=()=>scale(!pane.classList.contains('is-large'))
  img.onclick=e=>scale(!pane.classList.contains('is-large'),e.offsetX/img.width,e.offsetY/img.height)
  img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();zoom.click()}}
  show(page,false)
}

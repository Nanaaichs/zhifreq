// Small controls shared by the catalog and atlas. The workbenches themselves load on demand.
export const matrixURL='#/library?tab=atlas&mode=matrix'
export const inCatalog=(ctx,ids)=>[...new Set(ids.filter(id=>Object.hasOwn(ctx.atlasById,id)))]
export const boardDocs=(ctx,board)=>inCatalog(ctx,board.items.map(i=>i.doc_id))
export function basket(ctx){
  if(!ctx.basket){
    const ids=ctx.cache.get('compareBasket')
    ctx.basket=Array.isArray(ids)?inCatalog(ctx,ids).slice(0,15):[]
  }
  return ctx.basket
}
export function setBasket(ctx,ids){
  ctx.basket=ids.slice()
  if(!ctx.cache.set('compareBasket',ids))ctx.toast('浏览器存储空间不足，对比篮仅在本次打开期间有效')
}
export function compareButton(ctx,id){
  const active=basket(ctx).includes(id)
  return `<button class="mx-toggle" data-basket="${id}" aria-pressed="${active}">${active?'✓ 已入对比':'+ 对比'}</button>`
}
export function basketBar(ctx){
  const count=basket(ctx).length
  return count?`<span>${ctx.icon('compare',16)} 对比篮已选 <b>${count}</b> 篇</span>
    <a href="${matrixURL}">打开对比矩阵 ${ctx.icon('arrow-up-right',13)}</a><button data-clear-basket>清空</button>`:''
}
export function toggleBasket(ctx,root,id){
  const prev=basket(ctx)
  if(id&&!prev.includes(id)&&prev.length>=15)return ctx.toast('对比篮最多可选 15 篇，请先移除一篇')
  const ids=!id?[]:prev.includes(id)?prev.filter(k=>k!==id):[...prev,id]
  setBasket(ctx,ids)
  root.querySelector('.mx-basket').innerHTML=basketBar(ctx)
  for(const btn of root.querySelectorAll('[data-basket]')){
    const active=ids.includes(btn.dataset.basket)
    btn.setAttribute('aria-pressed',String(active))
    btn.textContent=active?'✓ 已入对比':'+ 对比'
  }
}

let styles
export function capstoneStyles(){
  if(!styles)styles=new Promise((ok,fail)=>{
    const link=document.createElement('link')
    link.rel='stylesheet'
    link.href='/web/capstone.css'
    link.onload=ok
    link.onerror=()=>{link.remove();styles=null;fail(new Error('无法加载对比与讨论视图样式'))}
    document.head.append(link)
  })
  return styles
}

// One canonical UTF-16 stream per editable paragraph. A formula contributes its
// source exactly once, independently of KaTeX's parallel MathML and HTML trees.
const blocks='p[data-block],li[data-block],blockquote[data-block]'
const selector=node=>node.nodeType===Node.TEXT_NODE?node.parentElement:node
const selectors=block=>({block:+block.dataset.block,page:+block.dataset.sourcePage,section:block.dataset.chapter,
  ...(block.dataset.bid?{block_id:block.dataset.bid,lang:block.lang}:{})})
export const mathSource=el=>el.querySelector('annotation[encoding="application/x-tex"]')?.textContent||''

function project(block){
  const units=[]
  let text=''
  function visit(node){
    let value
    if(node.nodeType===Node.TEXT_NODE)value=node.data
    else if(node.nodeType!==Node.ELEMENT_NODE||node.matches('.hl-badge,.page-link,.hl-pin'))return
    else if(node.matches('.katex'))value='$'+mathSource(node)+'$'
    else{
      for(const child of node.childNodes)visit(child)
      return
    }
    if(value)units.push({node,start:text.length,end:text.length+value.length})
    text+=value
  }
  visit(block)
  return {block,text,units}
}

function anchorAt({block,text},start,end){
  return {...selectors(block),start,end,quote:text.slice(start,end),
    prefix:text.slice(Math.max(0,start-64),start).replace(/^[\uDC00-\uDFFF]/,''),
    suffix:text.slice(end,end+64).replace(/[\uD800-\uDBFF]$/,'')}
}

export function readRange(article,range){
  const block=selector(range.startContainer)?.closest(blocks)
  if(!block||!article.contains(block)||range.collapsed)return
  const other=selector(range.endContainer)?.closest(blocks)
  if(block!==other)return
  const map=project(block)
  const selected=map.units.filter(u=>range.intersectsNode(u.node))
  if(!selected.length)return
  const first=selected[0],last=selected.at(-1)
  const snapped=range.cloneRange()
  let start=first.start,end=last.end
  if(first.node.nodeType===Node.ELEMENT_NODE)snapped.setStartBefore(first.node)
  else if(range.startContainer===first.node)start+=range.startOffset
  if(last.node.nodeType===Node.ELEMENT_NODE)snapped.setEndAfter(last.node)
  else if(range.endContainer===last.node)end=last.start+range.endOffset
  const raw=map.text.slice(start,end)
  const quote=raw.trim()
  if(quote.length<2)return
  start+=raw.length-raw.trimStart().length
  return {anchor:anchorAt(map,start,start+quote.length),range:snapped}
}

// A changed paragraph may have moved. Locate every exact quote and break ties
// with the longest matching suffix of the prefix and prefix of the suffix.
// Leave unresolved excerpts in the notes list instead of guessing on a tie.
function locate(row,index){
  if(row.block_id){
    // Never attach a quote to a different paragraph or the other language.
    index=new Map([...index].filter(([,m])=>m.block.dataset.bid===row.block_id&&m.block.lang===row.lang))
  }else if(index.values().next().value?.block.dataset.bid)return
  const original=index.get(row.block)
  if(original?.text.slice(row.start,row.end)===row.quote)return {map:original,start:row.start,end:row.end}
  let best=-1,hit=null
  for(const map of index.values()){
    for(let start=map.text.indexOf(row.quote);start!==-1;start=map.text.indexOf(row.quote,start+1)){
      let a=0,b=0
      const end=start+row.quote.length
      while(a<row.prefix.length&&row.prefix.at(-1-a)===map.text[start-a-1])a++
      while(b<row.suffix.length&&row.suffix[b]===map.text[end+b])b++
      const score=2*(a+b)+(map===original?1:0)
      if(score>best){hit={map,start,end};best=score}
      else if(score===best)hit=null
    }
  }
  return hit
}

function wrap(node,entries,ends){
  for(const {row} of entries){
    const before=node.previousSibling
    if(entries.length===1&&before?.nodeName==='MARK'&&before.dataset.hl===row.id){
      before.append(node)
      node=before
    }else{
      const mark=document.createElement('mark')
      mark.className='hl-mark hl-'+row.color
      mark.dataset.hl=row.id
      node.replaceWith(mark)
      mark.append(node)
      node=mark
    }
    ends.set(row,node)
  }
}

// Cut text nodes only at the union of annotation boundaries. Keeping formula
// elements intact also preserves selection metrics, SVG accents and baselines.
function paint(map,entries,ends){
  for(const u of map.units){
    const hits=entries.filter(h=>h.start<u.end&&u.start<h.end)
    if(!hits.length)continue
    if(u.node.nodeType===Node.ELEMENT_NODE){wrap(u.node,hits,ends);continue}
    let node=u.node,pos=u.start
    const cuts=hits.flatMap(h=>[h.start,h.end]).filter(n=>n>u.start&&n<u.end)
    for(const stop of new Set([...cuts,u.end].sort((a,b)=>a-b))){
      const next=stop<u.end?node.splitText(stop-pos):null
      wrap(node,hits.filter(h=>h.start<=pos&&h.end>=stop),ends)
      node=next
      pos=stop
    }
  }
}

export function paintHighlights(article,rows,icon){
  article.querySelectorAll('.hl-badge').forEach(el=>el.remove())
  for(const mark of article.querySelectorAll('mark.hl-mark'))mark.replaceWith(...mark.childNodes)
  const anchored=new Map()
  if(!rows.length)return anchored
  const index=new Map([...article.querySelectorAll(blocks)].map(block=>[+block.dataset.block,project(block)]))
  const groups=new Map(),ends=new Map()
  for(const row of rows){
    const hit=locate(row,index)
    if(!hit)continue
    const {map,start,end}=hit
    if(!groups.has(map))groups.set(map,[])
    groups.get(map).push({start,end,row})
    anchored.set(row.id,anchorAt(map,start,end))
  }
  for(const [map,entries] of groups)paint(map,entries,ends)
  for(const [row,mark] of ends){
    if(!row.comment)continue
    const badge=document.createElement('span')
    badge.className='hl-badge hl-'+row.color
    badge.dataset.hl=row.id
    badge.tabIndex=0
    badge.role='button'
    badge.setAttribute('aria-label','查看批注')
    badge.title=row.comment
    badge.innerHTML=icon('comment',13)
    mark.after(badge)
  }
  return anchored
}

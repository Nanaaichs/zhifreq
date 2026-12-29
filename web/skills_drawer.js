import {esc} from './article.js'
import {icon} from './icons.js'

const labels={edition:'IEEE 逐段双语精译',writing:'IEEE ComSoc 英文精写',derivation:'物理层推导与量纲验算'}
// Keep the original Markdown for copying. Render the local manuals as inert text.
function manual(markdown){
  return markdown.replace(/^---[\s\S]*?\n---\s*/,'').split(/\n+/).filter(Boolean).map(line=>{
    const tag=line.startsWith('# ')?'strong':line.startsWith('## ')?'h4':'p'
    const text=esc(line.replace(/^#+ /,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1'))
    return `<${tag}>${text.replace(/`([^`]+)`/g,'<code>$1</code>')}</${tag}>`
  }).join('')
}
export async function skillsDrawer(ctx,{onBack,...task}={}){
  const body=ctx.modal('内置科研 Skills 与任务包','<p>读取本机规程…</p>','bi-skills')
  try{
    const {skills}=await ctx.get('/api/skills')
    if(!body.isConnected)return
    const docs=ctx.catalog.filter(d=>d.viewer_rel_path.endsWith('.pdf'))
    const selected=task.doc_id||ctx.defaultDoc
    const external=ctx.shelf?.find(d=>d.id===selected)
    if(!docs.some(d=>d.id===selected))docs.unshift({id:selected,title_zh:external?.title_zh||external?.title_en||external?.filename||selected})
    let current=task.kind||'edition',docId=selected
    const packs=new Map()
    body.innerHTML=`<div class="sk-tabs">${skills.map((s,i)=>`<button data-skill="${s.kind}"><small>0${i+1}</small> ${esc(labels[s.kind])}</button>`).join('')}</div>
      <div class="sk-main"><section class="sk-guide"><article></article>
      <footer><button class="btn" data-copy="markdown">复制 Skill 规程全文</button><button class="btn" data-copy="cli">复制 CLI 验收命令</button></footer></section>
      <section class="sk-work"></section></div>
      ${onBack?'<button class="btn sk-back" data-return>返回引擎设置</button>':''}`
    const $=q=>body.querySelector(q),work=$('.sk-work')
    const skill=()=>skills.find(s=>s.kind===current)
    const key=()=>current==='edition'?docId:current
    function render(){
      for(const btn of body.querySelectorAll('[data-skill]'))btn.setAttribute('aria-pressed',btn.dataset.skill===current)
      const guide=$('.sk-guide article'),s=skill()
      guide.innerHTML=manual(s.markdown)+`<h4>本地验收命令</h4><code>${esc(s.commands[0])}</code>`
      guide.scrollTop=0
      const edition=current==='edition',canBuild=edition||current===task.kind
      const source=edition?`<select aria-label="选择 PDF 论文">${docs.map(d=>`<option value="${esc(d.id)}" ${d.id===docId?'selected':''}>${esc(d.title_zh||d.title_en)}</option>`).join('')}</select>`:
        canBuild?(current==='writing'?'已带入当前草稿、体裁、术语及引用证据。':'已带入目标公式、前序式与追问。'):
          '请从'+(current==='writing'?'英文精写台的「Skill 任务包」':'公式推导面板的「导出 Agent 任务包」')+'带入当前内容。'
      work.innerHTML=`<div class="sk-start"><h3>独立 Agent 任务包</h3>
        <p>${source}</p>${canBuild?'<button class="btn" data-build>生成独立任务包</button>':''}</div>
        <div class="sk-output"></div>`
      if(edition)$('select').onchange=e=>{docId=e.target.value;display()}
      display()
    }
    function display(){
      const data=packs.get(key()),btn=$('[data-build]')
      if(btn){
        btn.disabled=data===true
        btn.textContent=data===true?'正在准备…':data?.cwd?'重新生成':'生成独立任务包'
      }
      const output=$('.sk-output')
      if(!data||data===true){
        output.innerHTML=`<p class="bi-note">${data?'正在创建独立工作目录…':'任务包在本机生成。手动运行前，请确认目标智能体可访问工作目录及所选材料。'}</p>`
        return
      }
      if(data.error){output.textContent=data.error;return}
      output.innerHTML=`<div class="sk-ready">${icon('check',16)} 已在本机生成</div>
        <dl>${[['cwd','工作目录'],['target','结果文件'],['command','验收命令']].map(([k,name])=>`<dt>${name}</dt><dd data-path="${k}">${esc(data[k])}</dd>`).join('')}</dl>
        <b>交给 DeepSeek Harness Desktop、Codex 或 Claude Code</b>
        <pre>${esc(data.prompt)}</pre>
        <footer><button class="btn primary" data-copy="prompt">${icon('copy',14)} 一键复制完整 Agent 指令</button>
        <button class="btn" data-copy="cwd">复制工作目录路径</button></footer>`
    }
    async function build(){
      const id=key()
      if(packs.get(id)===true)return
      packs.set(id,true);display()
      try{packs.set(id,await ctx.post('skills/task-pack',current==='edition'?{kind:'edition',doc_id:docId}:task))}
      catch(e){packs.set(id,{error:e.message})}
      if(body.isConnected&&key()===id)display()
    }
    body.onclick=e=>{
      const b=e.target.closest('button')
      if(!b)return
      if(b.dataset.skill){current=b.dataset.skill;render()}
      else if(b.hasAttribute('data-return'))onBack()
      else if(b.hasAttribute('data-build'))build()
      else if(b.dataset.copy){
        const k=b.dataset.copy
        ctx.copy(k==='markdown'?skill().markdown:k==='cli'?skill().commands[0]:packs.get(key())[k])
      }
    }
    render()
    if(task.kind)await build()
  }catch(e){body.textContent=e.message}
}

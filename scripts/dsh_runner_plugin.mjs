// Cordis extension for the installed DSH runtime. No shell command is supplied by the model.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

export const name = 'portal-runner'
export const inject = ['agents','agentDefaultModel','sessions','sessionQuery','tools']
const arg = JSON.parse(process.env.DSH_PORTAL)
const moduleOf = pkg => import(pathToFileURL(path.join(arg.modules,'dsh-'+pkg,'lib/index.js')).href)
const emit = data => process.stdout.write('PORTAL:'+JSON.stringify(data)+'\n')
const safeName = s => /^[a-z0-9_-]{1,96}$/i.test(s||'') ? s : 'unknown'
const sessionId = arg.session || 'session-'+randomUUID()
const events = []
let count = 0
function progress(event,name) {
  const row = {sessionId,event,name,count}
  events.push(row)
  emit(row)
}
function taskFile(file) {
  if (!/^(?:task\.json|result\.json|previous\.json|SKILL\.md|glossary\.json|source\.pdf|image\d+\.png)$/.test(file)) throw Error('File not in task')
  const full = path.join(arg.cwd,file)
  const st = fs.lstatSync(full,{throwIfNoEntry:false})
  if (st && (!st.isFile() || st.nlink!==1 || fs.realpathSync(full)!==full)) throw Error('Invalid task file')
  return full
}
function python(args) {
  const r = spawnSync(process.env.PORTAL_PYTHON||'python',['-B','-I','-X','utf8',...args],
    {cwd:arg.cwd,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4194304})
  return (r.stdout || 'Verification unavailable').slice(0,30000)
}
async function installTools(ctx) {
  const {defineTool} = await moduleOf('tools')
  const names = []
  function offer(name,description,parameters,execute) {
    names.push(name)
    ctx.get('tools').register(defineTool({name,host:'independent',description,parameters,
      output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
      execute:async params=>{
        count++
        progress('tool/start',name)
        try { return await execute(params) }
        finally { progress('tool/end',name) }
      }}))
  }
  const str = {type:'string',required:true}
  offer('portal_read','Read task.json, SKILL.md, glossary.json, previous.json or result.json. Optional zero-based character offset.',
    {file:str, offset:{type:'integer'}},({file,offset=0})=>{
      if (!file.endsWith('.json') && file!=='SKILL.md') throw Error()
      return fs.readFileSync(taskFile(file),'utf8').slice(offset,offset+24000)
    })
  offer('portal_edit','Replace result.json with the complete requested JSON string. No Markdown.',
    {content:str},({content})=>{
      if (Buffer.byteLength(content)>2097152) throw Error('Result too large')
      JSON.parse(content)
      fs.writeFileSync(taskFile('result.json'),content)
      return 'Saved result.json'
    })
  offer('portal_pdf','Read numbered PDF page as positioned text blocks with PyMuPDF.',{page:{type:'integer',required:true}},
    ({page})=>python(['-c','import fitz,sys,json; doc=fitz.open(sys.argv[1]); print(json.dumps(doc[int(sys.argv[2])-1].get_text("blocks"),ensure_ascii=False))', taskFile('source.pdf'),String(page)]))
  offer('portal_verify','Run the offline Python CLI for the active task and read JSON diagnostics.',{},()=>{
    const {kind} = JSON.parse(fs.readFileSync(taskFile('task.json'),'utf8'))
    if (!['edition','writing','derivation'].includes(kind)) throw Error()
    return python([path.join(import.meta.dirname,'cli_verify_'+kind+'.py'),taskFile('result.json'),'--task',taskFile('task.json')])
  })
  return names
}
async function run(ctx) {
  const query = ctx.get('sessionQuery')
  if (arg.action==='list') {
    const rows = await query.listSessions()
    return {ok:true,status:'ready',sessions:rows.slice(0,arg.limit).map(s=>({
      sessionId:safeName(s.header.id ?? s.header.sessionId),live:s.live,persisted:s.persisted}))}
  }
  if (arg.action==='read') {
    const observed = await query.observeSession(arg.session)
    try {
      const names = new Map(), tools = []
      for (const e of observed.events) {
        if (e.type==='tool/call') {
          names.set(e.data.callId,safeName(e.data.name))
          tools.push({event:'tool/start',name:safeName(e.data.name)})
        } else if (e.type==='tool/result') {
          tools.push({event:'tool/end',name:names.get(e.data.message.toolCallId)||'unknown'})
        }
      }
      return {ok:true,sessionId:arg.session,tools}
    } finally {observed[Symbol.dispose]()}
  }
  const {installModelSelection} = await moduleOf('agent')
  const {createUserMessage} = await moduleOf('llm')
  const allow = await installTools(ctx)
  const agents = ctx.get('agents')
  const agentOptions = {...ctx.get('agentDefaultModel').currentSelection(),provider:arg.provider,
    model:arg.model,reasoningEffort:arg.reasoning}
  const setup = (scope,agent) => {
    scope.get('tools').restrict({allow})
    if (arg.session) agent.model.select(agentOptions)
    installModelSelection(scope)
  }
  const {agent} = arg.session ? await agents.resume({resumeSessionId:sessionId,agentOptions,setup})
    : await agents.create({sessionId,meta:{cwd:arg.cwd},agentOptions,setup})
  await agent.whenIdle()
  const tools = ctx.get('tools').getAll(agent).map(t=>t.name)
  if (agent.session.header.cwd!==arg.cwd || tools.length!==allow.length || tools.some(t=>!allow.includes(t))) throw Error('Unexpected tool scope')
  if (arg.action==='check') {
    // Exercise the real scoped tool registry without submitting a model turn.
    let gate
    if (fs.existsSync(taskFile('result.json')) && fs.existsSync(taskFile('task.json'))) {
      const output = await ctx.get('tools').get('portal_verify',agent).execute({},{agent})
      gate = JSON.parse(output).ok
    }
    await ctx.get('sessions').flush(agent.session)
    return {ok:true,sessionId,status:'restricted',tools,gate}
  }
  let assistantText='', status='incomplete'
  agent.ctx.on('session/event',(s,e)=>{
    if (s!==agent.session) return
    if (e.type==='assistant/message') {
      assistantText=e.data.message.content.filter(c=>c.type==='text').map(c=>c.text).join('').slice(0,4000)
    } else if (e.type==='turn/end') status=e.data.reason.kind
  })
  const content = [{type:'text',text:fs.readFileSync(arg.prompt,'utf8')}]
  const attachments = ctx.get('attachments')
  const spec = fs.existsSync(taskFile('task.json')) ? JSON.parse(fs.readFileSync(taskFile('task.json'),'utf8')) : {}
  for (const [file,name] of Object.entries(spec.images||{})) {
    if (!attachments || !/^image\d+\.png$/.test(file)) continue
    const attachment = await attachments.saveImage({data:fs.readFileSync(taskFile(file)),mediaType:'image/png',name:file})
    content.push({type:'text',text:name},{type:'image',attachment})
  }
  agent.followup(createUserMessage({content,source:{kind:'user'}}))
  await agent.whenIdle()
  await ctx.get('sessions').flush(agent.session)
  return {sessionId,ok:status==='completed',status,assistantText,tools:events}
}
export function apply(ctx) {
  const exit = ctx.get('appExit')
  run(ctx).then(result=>{emit(result);exit(result.ok?0:1)}).catch(err=>{
    if (arg.action!=='send' && process.env.PORTAL_KERNEL_DEBUG==='1') console.error(err)
    exit(1)
  })
}

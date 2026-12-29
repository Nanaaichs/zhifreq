// Thin launcher. The public probe never boots Cordis or opens a credential file.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const print = value => console.log(JSON.stringify(value))
const home = path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
const credential = path.join(home, '.credentials.yaml')
function nonempty(file) {
  const st = fs.statSync(file, {throwIfNoEntry:false})
  return !!st?.isFile() && st.size > 0
}
function locate() {
  const {DSH_DESKTOP_DIR, LOCALAPPDATA, PROGRAMFILES} = process.env
  for (const dir of [DSH_DESKTOP_DIR, 'C:/Tools/deepseekharness',
    LOCALAPPDATA && path.join(LOCALAPPDATA,'Programs','DeepSeek Harness'),
    PROGRAMFILES && path.join(PROGRAMFILES,'DeepSeek Harness')].filter(Boolean)) {
    const exe = path.join(dir, 'DeepSeek Harness.exe')
    const archive = path.join(dir,'resources','app.asar')
    if (nonempty(exe) && nonempty(archive)) return {exe, desktop:true,
      modules:path.join(archive,'dsh','node_modules','@deepseek-ai')}
  }
  const modules = path.join(home,'profiles','node_modules','@deepseek-ai')
  if (nonempty(path.join(modules,'dsh/lib/bin.js'))) return {exe:process.execPath, modules}
}
const fields = 'cwd prompt-file provider model session reasoning timeout limit'.split(' ')
const {values:v,positionals:[action]} = parseArgs({allowPositionals:true,
  options:Object.fromEntries(fields.map(k=>[k,{type:'string'}]))})
const runtime = locate()
const probe = {ok:!!runtime, available:!!runtime,has_credentials:nonempty(credential),
  runtime_label:runtime ? (runtime.desktop?'DeepSeek Harness Desktop':'dsh CLI') : '未检测到 Harness',
  provider:'deepseek-official', model:'deepseek-chat'}
const timeout = Number(v.timeout || (action==='send'?900:35))

async function main() {
  if (action==='probe') return print(probe)
  if (!runtime || !['list','read','send','check'].includes(action) || !Number.isFinite(timeout)
      || timeout<1 || timeout>3600) throw Error()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'portal-dsh-'))
  try {
    const cwd = fs.realpathSync(v.cwd || tmp)
    if ((action==='send' && (!v.cwd || !v['prompt-file'] || !probe.has_credentials)) ||
        (action==='read' && !v.session)) throw Error()
    // Separate each job's session store from the desktop profile. Only a real send
    // grants the built-in credential provider its usual credential file.
    const privateHome = path.join(cwd,'.harness')
    if (fs.existsSync(privateHome) && fs.realpathSync(privateHome)!==privateHome) throw Error()
    const args = {action,cwd,session:v.session,limit:Math.max(1,Math.min(100,Number(v.limit||10))),
      provider:v.provider||probe.provider,model:v.model||probe.model,reasoning:v.reasoning||'high',
      prompt:v['prompt-file'] && path.resolve(v['prompt-file']),modules:runtime.modules}
    const patch = path.join(tmp,'portal.yml')
    const settings = [
      {id:'headless-runner',disabled:true},
      {id:'credentials',disabled:false,...(action==='send'?{config:{path:credential}}:{})},
      {id:'authorization',disabled:false},
      {insert:[{id:'portal-runner',name:pathToFileURL(path.join(import.meta.dirname,'dsh_runner_plugin.mjs')).href}]}
    ]
    // JSON is a YAML flow document, including on Windows paths with spaces.
    fs.writeFileSync(patch,JSON.stringify(settings))
    const env = {...process.env, DSH_HOME:privateHome, DSH_PORTAL:JSON.stringify(args),
      DSH_TELEMETRY_DISABLED:'1',ELECTRON_RUN_AS_NODE:'1',DSH_PERMISSION_MODE:'workspace-write'}
    for (const key of Object.keys(env)) if (/^(DEEPSEEK_|OPENAI_|NODE_OPTIONS|NODE_PATH)/i.test(key)) delete env[key]
    const cli = path.join(runtime.modules,runtime.desktop?'dsh-desktop-host/lib/cli.js':'dsh/lib/bin.js')
    const flags = ['--expose-internals']
    if (action!=='send') {
      const offline = path.join(tmp,'offline.cjs')
      fs.writeFileSync(offline,`const net = require('node:net')
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof opts==='number' || opts?.port) throw Error('Offline kernel check')
  return connect.apply(this,args)
}
globalThis.fetch = async () => { throw Error('Offline kernel check') }`)
      flags.push('--require',offline)
    }
    const proc = spawn(runtime.exe,[...flags,cli,'--profile','headless','--patch',patch,'bridge'],
      {cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']})
    const terminate = () => {
      if (!proc.pid || proc.exitCode!==null) return
      if (process.platform==='win32') spawnSync('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true})
      else proc.kill('SIGKILL')
    }
    const timer = setTimeout(terminate, timeout*1000)
    process.once('SIGTERM',terminate)
    let final
    proc.stderr.on('data',b=>{
      if (action!=='send' && process.env.PORTAL_KERNEL_DEBUG==='1') process.stderr.write(b)
    })
    const lines = createInterface({input:proc.stdout})
    lines.on('line',line=>{
      if (!line.startsWith('PORTAL:')) return
      const value = JSON.parse(line.slice(7))
      if (value.event) print(value)
      else final = value
    })
    const code = await new Promise(resolve=>{
      proc.once('error',()=>resolve(-1))
      proc.once('close', resolve)
    })
    clearTimeout(timer)
    if (!final || code!==0 || !final.ok) throw Error()
    print(final)
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}
main().catch(()=>{print({ok:false,status:'kernel_error'});process.exitCode=1})

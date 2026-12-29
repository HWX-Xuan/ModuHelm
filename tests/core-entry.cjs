// Exercise the actual developer launcher and bundled CLI with empty, disposable profiles.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')
const cwd = path.resolve('artifacts/cloud-dev')
const exe = path.join(cwd, 'ModuHelm-core.exe')
const port = 19892
const base = 'http://127.0.0.1:' + port
const profile = 'ModuHelm-CloudDev-Core'
async function exercise(gui) {
  await require('./ports.cjs')(1, port)
  const root = fs.mkdtempSync(path.resolve('.smoke-launch-'))
  const env = { ...process.env, LOCALAPPDATA: root }
  delete env.MODUHELM_HOME
  delete env.MODUHELM_PORT
  const options = { cwd, env, windowsHide: true, timeout: 30000, encoding: 'utf8' }
  const cli = () => JSON.parse(cp.execFileSync(process.execPath, ['agent.cjs', 'providers'], options))
  const headers = { 'Content-Type': 'application/json' }
  const file = path.join(root, profile, 'token')
  let owned = false
  try {
    if (gui) {
      const child = cp.spawn(process.env.ComSpec, ['/d','/c','Start-ModuHelm.cmd'], {...options, stdio:'ignore'})
      assert.equal(await new Promise((resolve,reject) => child.once('error',reject).once('exit',resolve)),0)
    } else assert.deepEqual(cli().providers, [])
    for (let i=0; i<150; i++) {
      if (fs.existsSync(file)) {
        headers.Authorization = 'Bearer ' + fs.readFileSync(file,'utf8').trim()
        const res = await fetch(base+'/api/status',{headers,redirect:'error',signal:AbortSignal.timeout(1000)}).catch(()=>null)
        if (res?.ok) {
          owned = true
          if (!gui || (await res.json()).ui === true) break
        }
      }
      await pause(150)
    }
    assert(owned)
    if (gui) assert.equal((await (await fetch(base+'/api/status',{headers})).json()).ui,true)
    const binary = cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      '(Get-Process -Id (Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort 19892).OwningProcess).Path'],options).trim()
    assert.equal(binary.toLowerCase(), exe.toLowerCase())
    assert.deepEqual(cli().providers, [])
    const input = JSON.stringify({session:'checked-cli',action:'meta',op:'pin',title:'cli'})
    const res = await fetch(base+'/api/conversations',{method:'POST',headers,body:input,redirect:'error'})
    assert.equal(res.status,403)
    const updated = JSON.parse(cp.execFileSync(process.execPath,['agent.cjs','request','/api/conversations','-'],{...options,input}))
    assert(updated.pinnedAt)
    assert(!fs.existsSync(path.join(root,'ModuHelm','token')))
  } finally {
    if (owned) {
      const exit = await fetch(base+'/api/exit',{method:'POST',headers,body:'{}',redirect:'error'})
      assert(exit.ok)
      for(let i=0;i<100;i++) {
        try { await require('./ports.cjs')(1,port); owned=false; break } catch { await pause(100) }
      }
      assert(!owned, 'owned listener did not exit')
    }
  }
}
;(async()=>{
  assert(fs.existsSync(exe))
  const script = fs.readFileSync(path.join(cwd,'Start-ModuHelm.cmd'),'ascii')
  assert(script.includes('MODUHELM_HOME=%LOCALAPPDATA%\\'+profile+'"'))
  assert(script.includes('MODUHELM_PORT='+port+'"'))
  assert(script.includes('"%~dp0ModuHelm-core.exe"'))
  await exercise(true)
  await exercise(false)
  console.log('PASS isolated launcher and CLI, owner, port, UI, providers and shutdown')
})().catch(e=>{console.error(e);process.exitCode=1})

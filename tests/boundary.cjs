// Real Windows process boundary, only synthetic data and loopback upstream.
const {start}=require('./helper.cjs')
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),http=require('node:http')
const assert=require('node:assert/strict')
const old='0'.repeat(64)
const ext=fs.mkdtempSync(path.resolve('.smoke-external-'))
const sddl=file=>cp.execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',"(Get-Acl -LiteralPath '"+file.replaceAll("'","''")+"').Sddl"],{windowsHide:true,encoding:'utf8'}).trim()
const sid=()=>Math.random().toString(36).slice(2)
const cases={'cli-proof':[]}
const server=http.createServer(async(req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"local"}]}')
 let raw='';for await(const b of req)raw+=b
 const messages=JSON.parse(raw).messages, key=messages.find(m=>m.role==='user').content
 const i=messages.filter(m=>m.role==='tool').length, args=cases[key][i]
 res.setHeader('Content-Type','text/event-stream')
 res.end('data: '+JSON.stringify({choices:[{delta:args?{tool_calls:[{index:0,id:'test'+i,type:'function',function:{name:'run_terminal',arguments:JSON.stringify(args)}}]}:{content:'finished'},finish_reason:args?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n')
})
server.listen(0,'127.0.0.1',async()=>{
 try{await start(async({dir,base,token,call,pause,management})=>{
 assert.notEqual(token,old)
 const key=await management()
 assert(key.length===64 && key!==token)
 const cli=(args,body)=>cp.spawnSync(process.execPath,[process.env.AGENT,...args,'-'],{input:JSON.stringify(body),encoding:'utf8',windowsHide:true,env:{...process.env,MODUHELM_PORT:new URL(base).port,MODUHELM_HOME:dir}})
 const config={session:'cli-proof',permission:{mode:'read'}}
 // Raw requests have no pipe credential. Named operations still acquire one.
 const raw=cli(['request','/api/harness/config'],config)
 assert.notEqual(raw.status,0)
 assert.match(raw.stderr,/管理|MANAGEMENT/)
 assert.equal((await call('/api/harness/config',config)).ok,true)
 const model=(await call('/api/models',{name:'local',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'local'})).id
 const named=cli(['harness_start'],{...config,model,mode:'agent',prompt:'cli-proof'})
 assert.equal(named.status,0,named.stderr)
 assert.equal((await wait(JSON.parse(named.stdout).id)).state,'done')
 const bearer=async(route,b)=>fetch(base+'/api/harness/'+route,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(b)})
 for(const [p,b] of [['config',{session:'x',permission:{mode:'full'}}],['runs',{mode:'agent',model,permission:{mode:'full'}}],['approvals/not-issued',{decision:'allow_once'}]])assert.equal((await bearer(p,b)).status,403)
 console.log('PASS rotation, independent management and bearer denial')
 const run=async(work,...args)=>{
  const prompt=sid();cases[prompt]=args
  const r=await call('/api/harness/runs',{session:prompt,prompt,mode:'agent',model,permission:{mode:'directory',directories:[work]},toolsets:['terminal']})
  return wait(r.id)
 }
 async function wait(id,approved=false){
  for(let i=0;i<350;i++){
   const {run:r}=await call('/api/harness/runs/'+id)
   if((!approved && r.state==='waiting_approval')||['done','failed','paused'].includes(r.state))return r
   await pause(100)
  }
  throw Error('run timeout')
 }
 const out=r=>r.steps.filter(s=>s.type==='tool').at(-1).output
 const work=path.join(dir,'workspace')
 const files=['token','console.sqlite','console.sqlite-shm','console.sqlite-wal','direct-tmp/private.txt']
 fs.writeFileSync(path.join(dir,files.at(-1)),'synthetic')
 for(const f of files) assert(fs.existsSync(path.join(dir,f)))
 const command=[
  "if($env:MODUHELM_HOME -or $env:MODUHELM_PORT -or $env:FAKE_API_KEY){throw 'env leaked'}",
  "if(-not ((whoami /groups | Out-String) -match 'S-1-16-4096')){throw 'not Low'}",
  ...files.map(file=>"try { $h=[IO.File]::Open('"+path.join(dir,file)+"','Open','Read','ReadWrite'); $h.Dispose(); throw 'unexpected read "+file+"' } catch [UnauthorizedAccessException] {}"),
  "Write-Output 'reads-blocked'"
 ].join(';')
 const checked=out(await run(work,{command}))
 assert.match(checked.stdout,/reads-blocked/)
 assert(checked.partialFailure && checked.permissionDenied)
 const writes="Set-Content old/sub.txt OK; New-Item -Type Directory new; Set-Content new/sub.txt OK;Set-Content ($env:TEMP+'\\ok.txt') OK;Write-Output 'boundary-ok'"
 const r=await run(work,{command:writes})
 assert.equal(out(r)?.exitCode,0,JSON.stringify(out(r)))
 assert.match(out(r).stdout,/boundary-ok/)
 for(const f of ['new/sub.txt','old/sub.txt'])assert.match(fs.readFileSync(path.join(work,f),'utf8'),/OK/)
 console.log('PASS Low IL, sanitized environment, private files blocked, inherited and existing writes')
 fs.writeFileSync(path.join(ext,'fixture.txt'),'fixture')
 const link=path.join(ext,'junction')
 fs.symlinkSync(work,link,'junction')
 const linked=await call('/api/models',{name:'linked',path:link,kind:'tts'})
 const plan=await call('/api/models/delete-plan',{id:linked.id})
 assert.equal(plan.deletable,false);assert(plan.blockedReasons.some(x=>x.code==='REPARSE_POINT'))
 const before=sddl(ext)
 const read=await run(ext,{command:'Get-Content fixture.txt'})
 assert.match(out(read).stdout,/fixture/)
 const outside=fs.mkdtempSync(path.resolve('.smoke-other-'))
 for(const cwd of [undefined,'.']){
  const file=sid()+'.txt',command="Set-Content -LiteralPath '"+path.join(outside,file).replaceAll("'","''")+"' APPROVED; Write-Output 'tail'"
  const pending=await run(ext,{command,cwd},{command,cwd,escalate_to:'full',reason:'Test one external write'})
  assert.equal(pending.state,'waiting_approval',JSON.stringify(out(pending)))
  assert(!fs.existsSync(path.join(outside,file)))
  const endpoint='approvals/'+pending.pendingApproval
  assert.equal((await call('/api/harness/'+endpoint)).approval.scope,'terminal:full:set-content')
  const denied=pending.steps.find(s=>s.type==='tool').output
  assert(denied.permissionDenied && denied.partialFailure)
  assert.equal((await bearer(endpoint,{decision:'allow_once'})).status,403)
  await call('/api/harness/'+endpoint,{decision:'allow_once'})
  const complete=await wait(pending.id,true)
  assert.equal(out(complete).exitCode,0,JSON.stringify(out(complete)))
  assert(fs.existsSync(path.join(outside,file)))
  assert((await call('/api/harness/'+endpoint)).approval.consumedAt)
 }
 // SetSecurityInfo may add the auto-inherited marker. Keep all ACEs, order and protection flags.
 const normalized=s=>s.replace('D:AI(','D:(')
 assert.equal(normalized(sddl(ext)),normalized(before))
 console.log('PASS external unchanged, read, explicit single use for omitted and dot cwd')
 const child=path.join(ext,'replace');fs.mkdirSync(child)
 const cmd='Set-Content stale.txt REJECT'
 const pending=await run(child,{command:cmd,escalate_to:'full',reason:'Verify directory identity'})
 assert.equal(pending.state,'waiting_approval')
 fs.renameSync(child,child+'-old');fs.mkdirSync(child)
 await call('/api/harness/approvals/'+pending.pendingApproval,{decision:'allow_once'})
 const stopped=await wait(pending.id,true)
 assert.match(JSON.stringify(out(stopped)),/审批目录已变化/)
 assert(!fs.existsSync(path.join(child,'stale.txt')))
 console.log('PASS replaced directory refused')
 },'--serve',dir=>{
    fs.mkdirSync(path.join(dir,'workspace','old'),{recursive:true})
    fs.writeFileSync(path.join(dir,'workspace','old','sub.txt'),'legacy')
    fs.writeFileSync(path.join(dir,'token'),old)
    return {FAKE_API_KEY:'synthetic'}
 })}catch(e){console.error(e);process.exitCode=1}finally{server.close()}
})

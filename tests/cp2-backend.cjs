// Windows, Node >=22.13. Only temporary data, loopback inference fixtures and our own child Core.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const assert = require('node:assert/strict'), http = require('node:http'), net = require('node:net')
const {once} = require('node:events'), {spawn} = require('node:child_process')
const {setTimeout: pause} = require('node:timers/promises')
const {DatabaseSync} = require('node:sqlite')
const home = fs.mkdtempSync(path.join(os.tmpdir(),'mh-cp2-'))
const seen = [], pending = new Map()
const mock = http.createServer(async (req,res) => {
  if (req.url.endsWith('/models')) return res.end('{"data":[{"id":"local"}]}')
  let raw = ''
  for await (const chunk of req) raw += chunk
  const {messages} = JSON.parse(raw)
  seen.push(messages)
  const prompt = messages.findLast(m=>m.role==='user')?.content
  if (prompt==='fail' && seen.filter(ms=>ms.at(-1).content==='fail').length===1) {
    res.writeHead(400)
    return res.end('{"error":{"message":"fixture"}}')
  }
  const approval=prompt==='approval'
  const tool = (approval||String(prompt).startsWith('fast')) && !messages.some(m=>m.role==='tool')
  const delta = tool ? {tool_calls:[{index:0,id:'call',type:'function',function:{name:approval?'plugin_stats':'load_toolset',arguments:JSON.stringify(approval?{text:'sample'}:{name:'moduhelm'})}}]} : {content:'ok'}
  const reply = () => {
    res.setHeader('Content-Type','text/event-stream')
    res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:tool?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n')
  }
  if (String(prompt).startsWith('hold') || (blockSummary && messages[0]?.content?.includes('上下文压缩器'))) {
    pending.set(prompt,reply)
    res.once('close',()=>pending.delete(prompt))
  } else reply()
})
let child, exited, api, model, db, blockSummary=false
async function until(check, limit=12000) {
  const deadline=Date.now()+limit
  do {
    assert(child && child.exitCode===null,'Core exited')
    const r=await check()
    if(r) return r
    await pause(20)
  } while(Date.now()<deadline)
  throw Error('Timed out: '+check)
}
async function stop(){
  db?.close()
  db=null
  if(child) { child.kill(); await exited; child=null }
}
async function start(safe=false) {
  const server=net.createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  await new Promise(ok=>server.close(ok))
  child=spawn(fs.realpathSync(process.env.BIN),['--serve',...(safe?['--safe-mode']:[])],{stdio:'ignore',windowsHide:true,
    env:{...process.env,MODUHELM_HOME:home,MODUHELM_PORT:String(port)}})
  exited=once(child,'exit')
  const admin=await until(()=>fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8').catch(()=>null))
  const token=fs.readFileSync(path.join(home,'token'),'utf8')
  api=async (route,body,status=200)=>{
    const r=await fetch('http://127.0.0.1:'+port+'/api/'+route,{method:body?'POST':'GET',signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+token,'X-ModuHelm-Management':admin,'Content-Type':'application/json'},body:JSON.stringify(body)})
    const v=await r.json()
    assert([status].flat().includes(r.status),route+' '+r.status+' '+JSON.stringify(v).slice(0,350))
    return v
  }
  db=new DatabaseSync(path.join(home,'console.sqlite'))
  db.exec('PRAGMA busy_timeout=3000')
  assert.equal((await api('state')).safeMode,safe)
}
const get=(b,id)=>JSON.parse(db.prepare('SELECT value FROM records WHERE bucket=? AND id=?').get(b,id)?.value||'null')
const put=(b,v)=>db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)').run(b,v.id,JSON.stringify(v))
const view=async sid=>(await api('conversations')).sessions.find(m=>m.id===sid)
const chat=(session,text,expected='',status=200)=>api('jobs',{model,session,kind:'chat',conversation:{expected},messages:[{role:'user',content:text}]},status)
const job=id=>api('jobs/'+id)
const terminal=id=>until(async()=>{const j=await job(id);return ['done','cancelled','failed'].includes(j.state)&&j})
const agent=(session,prompt)=>api('harness/runs',{model,mode:'agent',session,prompt,messages:[{role:"user",content:prompt}],conversation:{expected:''},permission:{mode:'read'}})
const run=id=>get('harness_runs',id)
async function test(){
  mock.listen(0,'127.0.0.1')
  await once(mock,'listening')
  await start()
  model=(await api('models',{name:'local',base:'http://127.0.0.1:'+mock.address().port+'/v1',remote:'local'})).id
  const session='retry'
  const a=await chat(session,'first')
  assert.equal((await terminal(a.id)).state,'done')
  const f=await chat(session,'fail','jobs/'+a.id)
  assert.equal((await terminal(f.id)).state,'failed')
  const retry='jobs/'+f.id+'/retry'
  const again=await api(retry,{})
  assert.equal(again.id,f.id)
  assert.equal(again.attempt,2)
  assert.equal((await terminal(f.id)).state,'done')
  assert.deepEqual(seen.at(-1).map(m=>m.content),['first','ok','fail'])
  const tip='jobs/'+f.id
  const c=await chat(session,'hold-cancel',tip)
  await until(()=>pending.has('hold-cancel'))
  await api('jobs/'+c.id+'/cancel',{})
  assert.equal((await terminal(c.id)).state,'cancelled')
  const cr='jobs/'+c.id+'/retry'
  const both=await Promise.all([api(cr,{expectedAttempt:1},[200,409]),api(cr,{expectedAttempt:1},[200,409])])
  assert.equal(both.filter(x=>x.error?.code==='CONVERSATION_CHANGED').length,1)
  await api('jobs/'+c.id+'/cancel',{})
  assert.equal((await terminal(c.id)).state,'cancelled')
  const moved=await chat(session,'moved','jobs/'+c.id)
  await terminal(moved.id)
  assert.equal((await api(cr,{},409)).error.code,'CONVERSATION_CHANGED')
  console.log('PASS retry, original history, concurrent and stale window 409')

  for(const safe of [false,true]){
    const sid='crash-'+safe, other='agent-'+safe
    const j=await chat(sid,'hold-'+sid)
    const r=await agent(other,'hold-'+other)
    await until(()=>pending.has('hold-'+sid)&&pending.has('hold-'+other)&&run(r.id).activeJob)
    await stop()
    await start(safe)
    for(const [session,id,bucket] of [[sid,j.id,'jobs'],[other,r.id,'harness_runs']]){
      const {tip,reviewRequired}=await view(session)
      const source=bucket+'/'+id
      assert.equal(reviewRequired[0].source,source)
      await chat(session,'blocked',tip,400)
      const ack={action:'acknowledge',session,expected:tip,source,state:'interrupted',confirmUnknown:true}
      await api('conversations',{...ack,confirmUnknown:false},400)
      await api('conversations',{...ack,expected:'stale'},409)
      await api('conversations',{...ack,source:'jobs/other'},409)
      const out=await api('conversations',ack)
      assert(out.path.at(-1).acknowledgedAt)
      assert.equal(out.reviewRequired.length,0)
      assert.equal(get(bucket,id).state,'interrupted')
      if(bucket==='harness_runs') await api('harness/runs/'+id+'/resume',{confirm_unknown:true},400)
      else await api('jobs/'+id+'/retry',{},409)
      const next=await chat(session,'verified',tip)
      assert.equal((await terminal(next.id)).state,'done')
      assert.deepEqual(seen.at(-1).map(m=>m.content),['verified'])
      const expected='jobs/'+next.id
      await api('conversations',{session,action:'fork',node:expected,expected})
      await api('conversations',{session,action:'delete',expected,confirm:true})
      assert(!get(bucket,id))
    }
    console.log('PASS forced restart, archive, continue, fork, delete, safe='+safe)
  }
  await stop(); await start()
  const blockers=[]
  for(let i=0;i<8;i++) blockers.push(await chat('block'+i,'hold-block'+i))
  await until(()=>pending.size===8)
  const fast=[]
  for(let i=0;i<12;i++) fast.push((await agent('fast'+i,'fast'+i)).id)
  await until(()=>fast.every(id=>run(id).state==='waiting_resource'))
  for(const release of pending.values()) release()
  for(const id of fast) {
    const r=await until(()=>['cancelled','failed','paused','done'].includes(run(id).state)&&run(id))
    assert.equal(r.state,'done',JSON.stringify(r.error))
    assert(r.events.some(e=>e.type==='run_waiting_resource'))
    assert(r.steps.some(st=>st.name==='load_toolset'&&st.status==='done'),JSON.stringify(r.steps[1]).slice(0,900))
  }
  console.log('PASS 12/12 waiting_resource -> fast tool -> done')
  for(const entry of ['instances','recovery']) {
    const sid='external-'+entry
    const {id}=await agent(sid,'hold-'+sid)
    await until(()=>pending.has('hold-'+sid)&&run(id).activeJob)
    const jobId=run(id).activeJob
    if(entry==='instances') await api(entry,{action:'cancel',id:model})
    else await api(entry,{action:'stop',kind:'job',id:jobId})
    const r=await until(()=>run(id).state==='cancelled'&&run(id))
    assert.equal((await terminal(jobId)).state,'cancelled')
    assert.equal(r.events.filter(e=>e.type==='run_cancelled').length,1)
    assert(!r.pendingApproval&&!r.activeJob&&!r.steps.some(x=>x.status==='running'))
    assert(!get('cancel',jobId))
    await api('jobs/'+jobId+'/retry',{},400)
  }
  console.log('PASS instances/recovery bound job cancellation')
  const result=await api('context/summarize',{session,model})
  const summary=get('jobs',result.jobId)
  assert.equal(summary.input.ownerSession,session)
  await api('jobs/'+result.jobId+'/retry',{},400)
  delete summary.input.ownerSession
  put('jobs',summary)
  put('cancel',{id:summary.id})
  put('harness_bindings',{id:session})
  blockSummary=true
  const slow=api('context/summarize',{session,model},400)
  await until(()=>pending.size>0)
  const live=(await api('jobs')).find(j=>j.input.ownerSession===session)
  assert(live)
  await api('conversations',{session,action:'delete',expected:'jobs/'+moved.id,confirm:true})
  await slow
  for(const id of [live.id,summary.id,a.id,f.id,c.id,moved.id]){
    assert(!get('jobs',id)&&!get('cancel',id))
  }
  assert(!get('context_versions',result.version.id)&&!get('harness_bindings',session))
  await api('context/versions',{action:'save',session,text:'late'},400)
  assert(!(await view(session)))
  console.log('PASS summary owner, legacy lookup, live cancellation, tombstone')
  const unknown=await chat('uncertain','old')
  await terminal(unknown.id)
  const source='jobs/'+unknown.id
  const ack={action:'acknowledge',session:'uncertain',expected:source,source,state:'unknown',confirmUnknown:true}
  db.exec("BEGIN IMMEDIATE")
  put('jobs',{...get('jobs',unknown.id),state:'unknown'})
  db.prepare("UPDATE conversation_nodes SET value=json_set(value,'$.state','unknown') WHERE source=?").run(source)
  db.exec("COMMIT")
  await api('jobs',{kind:'chat',model,session:'uncertain',messages:[{role:'user',content:'legacy'}]},400)
  put('jobs',{id:'busy',input:{session:'uncertain',kind:'load'},state:'running'})
  await api('conversations',ack,400)
  put('jobs',{id:'busy',input:{session:'uncertain',kind:'load'},state:'cancelled'})
  assert.equal((await api('conversations',ack)).path.at(-1).originalState,'unknown')
  await api('conversations',ack,409)
  console.log('PASS unknown state, legacy write and active executor guards')
  const toolDir=path.resolve(__dirname,'../SDK/examples/local-tool')
  const manifest=JSON.parse(fs.readFileSync(path.join(toolDir,'plugin.json')))
  const script=fs.readFileSync(path.join(toolDir,'tool.ps1'),'utf8')
    .replace('$stats = Measure-InputText','Start-Sleep -Milliseconds 900\n            $stats = Measure-InputText')
  const bundle={manifest,files:{'tool.ps1':script}}
  const plugin=(action,extra={},status=200)=>api('plugins',{id:manifest.id,action,...extra},status)
  const {digest}=await plugin('preview',{bundle})
  await plugin('install',{bundle,digest})
  await plugin('enable')
  await plugin('grant',{digest,permissions:['tools.execute']})
  const initial=await plugin('trust',{digest,trusted:true})
  const prompt='approval'
  const {id}=await api('harness/runs',{session:'approval',model,mode:'agent',prompt,
    toolsets:['plugins'],permission:{mode:'directory',directories:[path.join(home,'workspace')]}})
  const ap=await until(()=>run(id).pendingApproval)
  assert.equal((await api('instances',{action:'cancel',id:model})).approvals,1)
  const closed=await until(()=>run(id).state==='cancelled'&&run(id))
  assert(!closed.pendingApproval&&!closed.pendingTools.length&&!closed.steps.some(s=>['waiting_approval','running'].includes(s.status)))
  assert.equal(closed.messages.at(-1).tool_call_id,'call')
  assert.equal(get('harness_approvals',ap).state,'cancelled')
  await api('harness/approvals/'+ap,{decision:'allow_once'},400)
  console.log('PASS instances closes actual pending approval and tool batch')
  const audits=()=>db.prepare("SELECT count(*) AS n FROM records WHERE bucket='service_audit' AND json_extract(value,'$.scope')='tools.execute'").get().n
  const before=audits()
  const call=plugin('tool.call',{digest,arguments:{text:'hello'}})
  await until(()=>audits()>before)
  const saved=await plugin('trust',{digest,trusted:true})
  assert.equal(saved.epoch,initial.epoch)
  assert.notEqual(saved.revision,initial.revision)
  const reply=await call
  assert.equal(JSON.parse(reply.result.content[0].text).characters,5)
  const next=audits()
  const revoked=plugin('tool.call',{digest,arguments:{text:'blocked'}},400)
  await until(()=>audits()>next)
  assert.notEqual((await plugin('revoke',{digest,permissions:['tools.execute']})).epoch,saved.epoch)
  await revoked
  console.log('PASS concurrent metadata save preserves real plugin RPC, revocation invalidates')
  const collision='harness-'+id
  put('jobs',{id:'asrOld',state:'done',input:{kind:'asr',session:collision,title:'Harness 转写 · test'}})
  put('jobs',{id:'asrNew',state:'done',input:{kind:'asr',session:collision,ownerSession:'approval',agentRun:id}})
  put('jobs',{id:'unrelated',state:'done',input:{kind:'asr',session:collision,title:'user'}})
  await api('conversations',{action:'delete',session:'approval',expected:'harness_runs/'+id,confirm:true})
  assert(!get('jobs','asrOld')&&!get('jobs','asrNew')&&get('jobs','unrelated'))
  assert(!get('harness_approvals',ap))
  const old=get('models',model)
  await api('models/order',{ids:[model,model,'missing']},400)
  assert.deepEqual(get('models',model),old)
  const count=b=>db.prepare('SELECT count(*) AS n FROM records WHERE bucket=?').get(b).n
  function fault(bucket,op='INSERT'){
    db.exec("CREATE TRIGGER fail_cp2 BEFORE "+op+" ON records WHEN "+(op==='DELETE'?'old':'new')+".bucket='"+bucket+"' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END")
  }
  const restore=()=>db.exec('DROP TRIGGER fail_cp2')
  const engine={id:'cp2-engine',name:'test engine',adapter:'fixture'}
  put('engines',engine)
  put('models',{...old,engineId:engine.id})
  fault('engines','DELETE')
  await api('engines/forget',{id:engine.id},400)
  restore()
  assert.equal(get('models',model).engineId,engine.id)
  assert(get('engines',engine.id))
  await api('engines/forget',{id:engine.id})
  assert.equal(get('models',model).engineId,'')
  put('models',old)
  const base=await chat('rule','早期历史'.repeat(350))
  assert.equal((await terminal(base.id)).state,'done')
  await api('context/policy',{scope:'session',session:'rule',policy:'smart',limit:500})
  const input={kind:'chat',session:'rule',model,max_tokens:32,messages:[{role:'user',content:'last'}],conversation:{expected:'jobs/'+base.id}}
  fault('context_versions')
  await api('jobs',input,400)
  restore()
  assert.equal((await view('rule')).tip,input.conversation.expected)
  const trimmed=await api('jobs',input)
  assert.equal(get('context_versions',trimmed.context.versionId).branch,input.conversation.expected)
  await terminal(trimmed.id)
  console.log('PASS rule summary branch and atomic admission')
  const adapter={id:'cp2',name:'cp2',kind:'chat',version:'1'}
  await api('adapters',{action:'register',adapter})
  await api('adapters',{action:'update',adapter:{...adapter,version:'2'}})
  const n=count('adapter_history')
  fault('adapter_history','DELETE')
  await api('adapters',{action:'rollback',id:adapter.id},400)
  restore()
  assert.equal(count('adapter_history'),n)
  assert.equal(get('adapters',adapter.id).version,'2')
  assert.equal((await api('adapters',{action:'rollback',id:adapter.id})).adapter.version,'1')
  const asset=await api('templates',{action:'export',asset:{kind:'layout',preset:'dual'}})
  const preview=await api('templates',{action:'preview',asset})
  fault('templates')
  await api('templates',{action:'import',asset,...preview},400)
  restore()
  assert.equal(count('template_bindings'),0)
  await api('templates',{action:'import',asset,...preview})
  const backup=path.join(home,'cloud.last-good.json')
  fs.unlinkSync(backup);fs.mkdirSync(backup)
  const savedCloud=await api('providers',{action:'save',id:'cp2',name:'test',base:'http://127.0.0.1:'+mock.address().port+'/v1',apiKey:'fixture-only',models:[{remote:'local'}]})
  assert.equal(savedCloud.backupWarning,'CLOUD_BACKUP_FAILED')
  assert.equal((await api('providers')).providers[0].id,'cp2')
  assert(!fs.readdirSync(home).some(f=>f.endsWith('.tmp')))
  fs.rmdirSync(backup)
  await api('providers',{action:'reload'})
  put('artifacts',{id:'invalid',meta:{artifactId:'invalid'}})
  await api('recovery',{action:'export'},400)
  assert(!fs.readdirSync(home).some(f=>f.startsWith('recovery-')))
  console.log('PASS rollback fault injection, backup warning and failure cleanup')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  await stop()
  mock.closeAllConnections(); mock.close()
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
})

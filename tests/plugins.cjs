const valid=require('./plugin-contract.cjs')
const {start}=require('./helper.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
start(async({call,management,base,dir,token,pause})=>{
 const request=async(route,body,{key=token,admin=false,status=200}={})=>{
  const r=await fetch(base+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...(admin?{'X-ModuHelm-Management':await management()}:{})},body:body?JSON.stringify(body):undefined})
  const v=await r.json()
  assert.equal(r.status,status,route+' '+JSON.stringify(v.error||{}))
  return v
 }
 const admin=(route,body,status)=>request(route,body,{admin:true,status})
 const caps=await request('capabilities')
 assert.equal(caps.platform.windows,process.argv.includes('--native'))
 assert.equal(caps.platform.host.id,'local')
 assert.equal(caps.platform.sandbox.networkIsolated,false)
 const scope='mh://local/default/plugin/demo'
 const client=await admin('clients',{action:'issue',kind:'local',resources:[scope]})
 const scoped={key:client.accessToken}
 assert.deepEqual((await request('identity',null,scoped)).resources,[scope])
 await request('state',null,{...scoped,status:403})
 await request('clients',{action:'issue'},{status:403})
 await admin('clients',{action:'issue',kind:'remote',resources:[scope]},400)
 await admin('clients',{action:'revoke',id:client.id})
 await request('identity',null,{...scoped,status:401})
 const events=async(key,after)=>{
  const abort=new AbortController(),r=await fetch(base+'/api/events',{headers:{Authorization:'Bearer '+key,...(after!=null?{'Last-Event-ID':String(after)}:{})},signal:abort.signal})
  assert.equal(r.status,200)
  const reader=r.body.getReader(),decoder=new TextDecoder()
  let buf=''
  const next=async()=>{
   const timer=setTimeout(()=>abort.abort(),5000)
   try{for(;;){
    const split=buf.indexOf('\n\n')
    if(split<0){const {value,done}=await reader.read();if(done)return null;buf+=decoder.decode(value,{stream:true});continue}
    const block=buf.slice(0,split);buf=buf.slice(split+2)
    const data=block.split('\n').find(x=>x.startsWith('data:'))
    if(data){const e=JSON.parse(data.slice(5));assert(valid('events',e));assert.equal(e.id,String(e.seq));return e}
   }}finally{clearTimeout(timer)}
  }
  return {next,close:()=>abort.abort()}
 }
 const history=await events(token,0)
 const gap=await history.next()
 assert.equal(gap.type,'stream.gap');history.close()
 const resume=await events(token,gap.seq)
 const j=await request('jobs',{kind:'chat',model:'missing-test-model',session:'sse-test',messages:[{role:'user',content:'private-text'}]})
 const changed=await resume.next()
 assert.equal(changed.source,'mh://local/default/job/'+j.id)
 assert(!JSON.stringify(changed).includes('private-text'))
 resume.close()
 const plugin=(action,body={},status)=>admin('plugins',{action,id:'demo',...body},status)
 await request('plugins',{action:'enable',id:'demo'},{status:403})
 assert.deepEqual((await admin('plugins')).plugins.map(p=>p.source).sort(),['builtin','experimental','official'])
 const created=await admin('plugin-dev/create',{id:'created',name:'Example'})
 const pack=await admin('plugin-dev/package',{bundle:created.bundle})
 assert.equal((await admin('plugin-dev/preview',{bundle:pack.bundle})).digest,created.digest)
 const server=require('node:http').createServer((req,res)=>{
  assert.equal(req.headers.authorization,'Bearer fixture-only')
  assert.equal(req.url,'/v1/models');res.end('fixture-only')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
 await call('/api/providers',{action:'save',id:'relay',name:'Relay',base:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'fixture-only',models:[{remote:'relay-cloud'}]})
 const ref='mh://local/default/provider/relay'
 const example=path.resolve('SDK/examples/hello-plugin')
 const manifest=JSON.parse(fs.readFileSync(path.join(example,'plugin.json')))
 const bundle={manifest,files:{'index.html':fs.readFileSync(path.join(example,'index.html'),'utf8')}}
 if(process.argv.includes('--native'))bundle.files['index.html']+='<script>parent.postMessage({id:"proof",method:"mh.data.set",params:{key:"proof",value:"loaded"}},"*")</script>'
 manifest.permissions.push('credentials.probe@'+ref)
 assert(valid('plugin',manifest))
 const {digest,added}=await plugin('preview',{bundle})
 assert.deepEqual(added,manifest.permissions)
 await plugin('install',{bundle,digest:'stale'},400)
 await plugin('preview',{bundle:{...bundle,files:{'../token':'x'}}},400)
 const listener=await admin('clients',{action:'issue',kind:'local',resources:[scope]})
 const stream=await events(listener.accessToken)
 await plugin('disable',{id:'mh-lab'})
 assert.equal((await plugin('install',{bundle,digest})).enabled,false)
 const publicState=await request('resources/plugin/demo',null,{key:listener.accessToken})
 assert.deepEqual(publicState,{resource:scope,state:null,enabled:false})
 await request('resources/plugin/mh-lab',null,{key:listener.accessToken,status:403})
 const event=await stream.next()
 assert.equal(event.source,scope);assert.equal(event.data.action,'install')
 await admin('clients',{action:'revoke',id:listener.id})
 assert.equal(await stream.next(),null);stream.close()
 await plugin('enable')
 const first=await plugin('activate')
 const bridge=async(instance,method,params={},status=200,extra={})=>{
  const body={schemaVersion:1,instance,method,params,...extra}
  if(status===200)assert(valid('bridge',body))
  return (await request('bridge',body,{key:'no-core',status})).result
 }
 assert.equal((await bridge(first.instance,'mh.context')).id,'demo')
 await bridge(first.instance,'mh.context',{},403,{pluginId:'other'})
 await bridge(first.instance,'mh.data.set',{key:'note',value:1},403)
 await bridge(first.instance,'mh.shell',{},403)
 await plugin('trust',{digest,trusted:true})
 await bridge(first.instance,'mh.context',{},403)
 await plugin('grant',{digest,permissions:['tools.execute']},400)
 await plugin('grant',{digest,permissions:added})
 const {instance,assetUrl}=await plugin('widget.open',{target:'app'})
 const page=await fetch(base+assetUrl)
 assert.match(page.headers.get('content-security-policy'),/sandbox allow-scripts;/)
 assert(!(await page.text()).includes(token))
 assert.equal((await fetch(base+assetUrl+'/other')).status,404)
 await bridge(instance,'mh.data.set',{key:'note',value:123})
 assert.equal((await bridge(instance,'mh.data.get',{key:'note'})).value,123)
 assert.deepEqual(await bridge(instance,'mh.credentials.probe',{ref}),{available:true})
 await bridge(instance,'mh.credentials.probe',{ref:ref+'2'},403)
 if(process.argv.includes('--native')){
  const win=await plugin('widget.open',{target:'desktop'})
  assert.equal(win.label,'widget_demo')
  assert.equal((await plugin('widget.open',{target:'desktop'})).existing,true)
  for(let i=0;i<60&&(await bridge(instance,'mh.data.get',{key:'proof'})).value!=='loaded';i++)await pause(100)
  assert.equal((await bridge(instance,'mh.data.get',{key:'proof'})).value,'loaded')
  await plugin('widget.close',{target:'desktop'})
 }else assert.match((await plugin('widget.open',{target:'desktop'},400)).error.message,/DESKTOP_UNAVAILABLE/)
 await plugin('revoke',{digest,permissions:['data.read']})
 await bridge(instance,'mh.context',{},403)
 assert.equal((await fetch(base+assetUrl)).status,404)
 const second=await plugin('activate')
 await bridge(second.instance,'mh.data.get',{key:'note'},403)
 await plugin('disable')
 await bridge(second.instance,'mh.context',{},403)
 manifest.version='1.0.1';manifest.permissions.pop()
 const preview=await plugin('preview',{bundle})
 assert.equal(preview.removed.length,1)
 const updated=await plugin('update',{bundle,digest:preview.digest,currentDigest:preview.currentDigest,confirm:true})
 assert(!updated.trusted&&updated.canRollback&&!updated.grants.length)
 assert.equal((await plugin('rollback')).manifest.version,'1.0.0')
 await plugin('uninstall')
 const directory=path.join(dir,'dev')
 fs.cpSync(example,directory,{recursive:true})
 const dev=await plugin('preview',{directory})
 const ins=await plugin('develop',{directory,digest:dev.digest})
 assert.equal(ins.source,'development');assert(!ins.trusted)
 await plugin('enable')
 const active=await plugin('activate')
 fs.appendFileSync(path.join(directory,'index.html'),'<!--edit-->')
 const review=await plugin('update.check')
  assert(review.needsConfirmation&&review.available)
  assert.equal((await plugin('get')).digest,dev.digest)
  await plugin('update.apply',{currentDigest:dev.digest,digest:review.digest,confirm:true})
 assert.notEqual((await plugin('get')).digest,dev.digest)
 await bridge(active.instance,'mh.context',{},403)
 await plugin('uninstall')
 }finally{server.close()}
 const stats=path.resolve('SDK/examples/local-tool')
 const spec=JSON.parse(fs.readFileSync(path.join(stats,'plugin.json')))
 const code=fs.readFileSync(path.join(stats,'tool.ps1'),'utf8')
 const tools=(action,extra={},status)=>plugin(action,{id:'stats',...extra},status)
 async function installTool(script,action='install'){
  const bundle={manifest:spec,files:{'tool.ps1':script}}
  const {currentDigest,digest}=await tools('preview',{bundle})
  await tools(action,{bundle,digest,currentDigest,confirm:true})
  await tools('enable')
  await tools('grant',{digest,permissions:['tools.execute']})
  await tools('tool.call',{digest,arguments:{}},400)
  await tools('trust',{digest,trusted:true})
  return digest
 }
 let toolDigest=await installTool(code)
 const runTool=(status)=>tools('tool.call',{arguments:{text:'你好\nabc'},digest:toolDigest},status)
 const mcp=await runTool()
 assert.equal(mcp.isolation.appContainer,false)
 assert.deepEqual(JSON.parse(mcp.result.content[0].text),{lines:2,characters:6})
 assert((await request('harness/tools')).tools.some(t=>t.function.name==='plugin_stats'))
 // A real Harness run with a loopback model, streamed declarations and one-use approval.
 const seen=[]
 const mock=require('node:http').createServer(async(req,res)=>{
  if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"local"}]}')
  let raw='';for await(const chunk of req)raw+=chunk
  const body=JSON.parse(raw)
  seen.push(body.tools.map(t=>t.function.name))
  const i=body.messages.filter(m=>m.role==='tool').length
  const delta=i>=2?{content:'done'}:{tool_calls:[{index:0,id:'call'+i,type:'function',function:{
   name:i?'plugin_stats':'load_toolset',
   arguments:JSON.stringify(i?{text:'ab\ncd'}:{name:'plugins'})
  }}]}
  res.setHeader('Content-Type','text/event-stream')
  res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:i>=2?'stop':'tool_calls'}]})+'\n\ndata: [DONE]\n\n')
 })
 await new Promise(ok=>mock.listen(0,'127.0.0.1',ok))
 try{
  const model=(await call('/api/models',{name:'local',base:'http://127.0.0.1:'+mock.address().port+'/v1',remote:'local'})).id
  const run=await call('/api/harness/runs',{model,mode:'agent',prompt:'stats',session:'plugintest',permission:{mode:'directory',directories:[fs.mkdtempSync(path.resolve('.smoke-plugin-project-'))]}})
  const until=async state=>{
   for(let i=0;i<250;i++){
    const {run:r}=await call('/api/harness/runs/'+run.id)
    if(r.state===state)return r
    if(['failed','paused','done'].includes(r.state))throw Error('unexpected '+r.state)
    await pause(100)
   }
   throw Error('timeout '+state)
  }
  const pending=await until('waiting_approval')
  assert(!seen[0].includes('plugin_stats')&&seen[1].includes('plugin_stats'))
  const route='harness/approvals/'+pending.pendingApproval
  await admin(route,{decision:'allow_session'},400)
  await admin(route,{decision:'allow_once'})
  const done=await until('done')
  const free=await call('/api/harness/runs',{model,mode:'agent',prompt:'full stats',session:'pluginfull',permission:{mode:'full'}})
  for(let i=0;i<200;i++){
   const {run:r}=await call('/api/harness/runs/'+free.id)
   assert.notEqual(r.state,'waiting_approval')
   if(r.state==='done'){
    assert.equal(JSON.parse(r.steps.filter(s=>s.type==='tool')[1].output.result.content[0].text).lines,2)
    break
   }
   assert(i<199,r.state)
   await pause(100)
  }
  const steps=done.steps.filter(s=>s.type==='tool')
  assert.deepEqual(steps.map(s=>s.commitSeq),[1,2])
  assert.equal(steps[1].executionClass,'serial-external')
  assert.equal(steps[1].output.trust,'untrusted_data')
  assert.equal(JSON.parse(steps[1].output.result.content[0].text).lines,2)
 }finally{mock.close()}
 spec.version='1.0.1';spec.contributions.tool.protocol='jsonrpc'
 toolDigest=await installTool(code,'update')
 assert.deepEqual((await runTool()).result,{lines:2,characters:6})
 spec.version='1.0.2'
 const guard=String.raw`if ($env:MODUHELM_HOME -or $env:MODUHELM_PORT -or $env:FAKE_API_KEY) {exit 2}
if (-not ((whoami /groups | Out-String) -match 'S-1-16-4096')) {exit 3}
try {
 $h=[IO.File]::Open((Join-Path $env:TEMP '..\token'),'Open','Read','ReadWrite')
 $h.Dispose()
 exit 4
} catch [UnauthorizedAccessException] {}
`
 toolDigest=await installTool(guard+code,'update')
 assert.deepEqual((await runTool()).result,{lines:2,characters:6})
 spec.version='1.0.3'
 toolDigest=await installTool("[IO.File]::WriteAllText((Join-Path $env:TEMP 'test-pid'), [string]$PID); Start-Sleep -Seconds 30",'update')
 const inflight=runTool(400)
 let marker
 for(let i=0;i<80&&!marker;i++){
   marker=fs.readdirSync(dir).filter(n=>n.startsWith('terminal-')).map(n=>path.join(dir,n,'test-pid')).find(f=>fs.existsSync(f)&&fs.statSync(f).size)
   if(!marker)await pause(100)
 }
 const pid=Number(fs.readFileSync(marker,'utf8'))
 assert(pid>0)
 await tools('revoke',{digest:toolDigest,permissions:['tools.execute']})
 await inflight
 const alive=()=>{try{process.kill(pid,0);return true}catch{return false}}
 for(let i=0;i<25&&alive();i++)await pause(100)
 assert(!alive(),'revoked child still alive')
 await tools('activation.result',{digest:toolDigest,ok:true})
 spec.version='1.0.4'
 toolDigest=await installTool('exit 7','update')
 await runTool(400)
 const restored=await tools('get')
 assert.equal(restored.manifest.version,'1.0.3')
 assert(!restored.enabled&&!restored.trusted&&!restored.grants.length)
 toolDigest=await installTool('exit 7','update')
 await tools('activation.result',{digest:toolDigest,ok:true})
 for(let i=0;i<3;i++)await runTool(400)
 const quarantined=await tools('get')
 assert.equal(quarantined.failures,3);assert.equal(quarantined.enabled,false)
 await tools('uninstall')
 console.log('PASS plugins')
},process.argv.includes('--native')?'--background':'--serve',()=>({FAKE_API_KEY:'fixture-only'})).catch(e=>{console.error(e);process.exitCode=1})

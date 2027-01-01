const {start}=require('./helper.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
start(async({base,dir,token,management,call,pause})=>{
 const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 const admin=async(action,args={},status=200)=>{
  const res=await fetch(base+'/api/plugins',{headers,method:'POST',body:JSON.stringify({action,...args})})
  const v=await res.json();assert.equal(res.status,status,JSON.stringify(v.error));return v
 }
 const project=fs.mkdtempSync(path.resolve('.smoke-creator-'))
 const work=path.join(project,'test'),outside=path.join(project,'other'),file=path.join(outside,'one.txt')
 fs.mkdirSync(work);fs.mkdirSync(outside);fs.writeFileSync(file,'ONLY_ONCE')
 const preset='builtin-plugin-creator'
 assert.equal((await call('/api/harness/presets')).presets[0].id,preset)
 const commands={},declarations={},receipts={}
 const server=require('node:http').createServer(async(req,res)=>{
  if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"fixture"}]}')
  let text='';for await(const buf of req)text+=buf
  assert(!text.includes(token)&&!text.includes(headers['X-ModuHelm-Management']))
  const {messages,tools}=JSON.parse(text),key=messages.find(x=>x.role==='user').content
  declarations[key]=tools.map(t=>t.function.name)
  const done=messages.some(x=>x.role==='tool')
  const delta=done?{content:'done'}:{tool_calls:commands[key].map(([name,args],index)=>({index,id:'call'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))}
  res.setHeader('Content-Type','text/event-stream')
  res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:done?'stop':'tool_calls'}]})+'\n\ndata: [DONE]\n\n')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
 const model=(await call('/api/models',{name:'Fixture',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
 const run=async(prompt,steps,decisions=[],mode='directory',session=prompt,extra={})=>{
  commands[prompt]=steps
  const {id}=await call('/api/harness/runs',{model,session,prompt,mode:'preset',preset,permission:{mode,directories:[work]},...extra})
  let last
  for(let i=0;i<250;i++){
   const {run:r}=await call('/api/harness/runs/'+id)
   if(r.state==='waiting_approval'&&last!==r.pendingApproval){
    last=r.pendingApproval
    const decision=decisions.shift()
    assert(decision,'unexpected approval '+prompt)
    await call('/api/harness/approvals/'+last,{decision})
   }
   if(r.state==='done'){
    receipts[prompt]=r.steps.filter(s=>s.type==='tool');assert.equal(decisions.length,0)
    return r.steps.filter(s=>s.type==='tool').map(s=>s.output)
   }
   assert(!['failed','paused'].includes(r.state),JSON.stringify(r.error))
   await pause(80)
  }
  throw Error('timeout '+prompt)
 }
 const [created]=await run('create-parent',[['write_file',{path:'my-panel/index.html',content:'<p>Hello</p>',create_dirs:true}]])
 assert(created.verified && fs.readFileSync(path.join(work,'my-panel','index.html'),'utf8')==='<p>Hello</p>')
 const read=['read_file',{path:file}]
 const out=await run('once',[read,read,read],['allow_once','deny','allow_session'])
 assert.match(JSON.stringify(out[0]),/ONLY_ONCE/)
 assert.equal(out[1].error.code,'DENIED')
 assert.match(JSON.stringify(out[2]),/ONLY_ONCE/)
 assert.match(JSON.stringify(await run('again',[read],[],'directory','once')),/ONLY_ONCE/)
 const bundle={manifest:{schemaVersion:2,id:'generated',name:'Demo',version:'1.0.0',permissions:[],contributions:{web:'index.html'}},files:{'index.html':'hello'}}
 const typo=structuredClone(bundle)
 typo.manifest.contributions.widgets=true
 const [bad]=await run('typo',[['plugin_validate',{bundle:typo}]])
 assert(bad.errors.some(e=>e.hint.includes('将 widgets 改为 widget')))
 const [schema,check,preview]=await run('preview',[['plugin_get_schema',{}],['plugin_validate',{bundle}],['plugin_install_preview',{bundle}]])
 assert(schema['plugin.v2.json'])
 assert(check.ok)
 assert(!declarations.preview.includes('plugin_install'))
 const {proposalId,digest}=preview
 await admin('get',{id:'generated'},400)
 assert.equal((await admin('proposal.get',{proposalId})).digest,digest)
 await admin('proposal.confirm',{proposalId,digest})
 await admin('proposal.confirm',{proposalId,digest},400)
 const id='generated';await admin('enable',{id})
 const {instance}=await admin('activate',{id})
 await admin('report',{id,instance,level:'error',message:'fault token=private'})
 const [errors]=await run('errors',[['plugin_get_errors',{id}]])
 assert.equal(errors.entries.length,1);assert(!JSON.stringify(errors).includes('private'))
 bundle.manifest.id='direct'
 const [installed]=await run('direct',[['plugin_install',{bundle}]],[],'full')
 assert.equal(installed.id,'direct')
 assert.equal((await admin('get',{id:'direct'})).enabled,false)
 const history={toolsets:['history']}
 const directory=path.join(work,'development')
 fs.mkdirSync(directory)
 fs.writeFileSync(path.join(directory,'plugin.json'),JSON.stringify({...bundle.manifest,id:'development'}))
 fs.writeFileSync(path.join(directory,'index.html'),'old')
 const [dev]=await run('dev',[['plugin_install',{directory,develop:true}]],[],'full')
 fs.writeFileSync(path.join(directory,'index.html'),'changed')
 const [fresh]=await run('reload',[['plugin_dev_reload',{id:'development'}]],['allow_once'])
 assert.equal(fresh.id,'development')
 assert.notEqual(fresh.digest,dev.digest)
 assert.equal(fresh.origin.kind,'local-dev')
 assert(fresh.needsConfirmation)
 assert.equal((await admin('get',{id:'development'})).digest,dev.digest)
 const applied=await admin('update.apply',{id:'development',currentDigest:dev.digest,digest:fresh.digest,confirm:true})
 assert.equal(applied.digest,fresh.digest)
 const marker='极其猫_src/package.rs'
 await run(marker,[['list_dir',{path:'.'}]],[],'directory','private',{permission:{mode:'directory',directories:[outside]}})
 const find=(q,scope)=>['session_search',{query:q,scope}]
 for(const [i,limit] of [-1,'2',1.5,101,0,null].entries()){
   const [invalid]=await run('limit'+i,[['session_search',{query:'check',limit}]],[],'directory','limit'+i,history)
   assert.equal(invalid.error.code,'INVALID_ARGS')
   assert.match(invalid.error.message,/limit.*1.*100/)
 }
 const [local,approved]=await run('local',[find('猫'),find('极其','all')],['allow_once'],'directory','local',history)
 assert.equal(local.results.length,0)
 assert(approved.results.some(r=>r.sessionId==='private'&&r.nodeId))
 const [global]=await run('global',[find('src/package.rs')],[],'full','global',history)
 assert.equal(global.results[0].sessionId,'private')
 const [off]=await run('custom',[find('猫','all')],[],'custom','custom',{...history,permission:{mode:'custom',directories:[work],custom:{sessionSearch:'off'}}})
 assert.equal(off.error.code,'PERMISSION_DENIED')
 const adminSearch=async()=>await (await fetch(base+'/api/sessions/search',{headers,method:'POST',body:JSON.stringify({query:'极其猫'})})).json()
 const result=await adminSearch()
 assert.equal(result.results[0].sessionId,'private')
 const tree=(await call('/api/conversations')).sessions.find(t=>t.id==='private')
 await call('/api/conversations',{action:'delete',session:'private',expected:tree.tip,confirm:true})
 assert.equal((await adminSearch()).results.length,0)
 const first=path.join(dir,'workspace','first'),second=path.join(dir,'workspace','second')
 for(const root of [first,second])fs.mkdirSync(root,{recursive:true})
 const write=['write_file',{path:path.join(second,'two.txt'),content:'second-root'}]
 const [written,term]=await run('roots',[write,['run_terminal',{cwd:second,command:"Set-Content -LiteralPath '"+path.join(first,'one.txt')+"' -Value roots; Set-Content -LiteralPath two.txt -Value two; Get-Location"}]],[],'directory','multi',{toolsets:['terminal'],permission:{mode:'directory'},workspaces:[first,second]})
 assert(written.verified)
 assert.equal(term.sandboxEnforced,true)
 assert.equal(term.exitCode,0,term.stderr)
 assert.equal(fs.readFileSync(path.join(first,'one.txt'),'utf8').trim(),'roots')
 assert.equal(fs.readFileSync(path.join(second,'two.txt'),'utf8').trim(),'two')
 await call('/api/harness/config',{session:'multi',workspaces:[second]})
 const [next]=await run('next',[['read_file',{path:'two.txt'}],['read_file',{path:path.join(first,'one.txt')}]],['deny'],'directory','multi',{permission:{mode:'directory'}})
 assert.match(JSON.stringify(next),/two/)
 const localRead=['read_file',{path:'batch.txt'}]
 fs.writeFileSync(path.join(work,'batch.txt'),'OLD-BATCH')
 const values=await run('barrier',[localRead,localRead,['write_file',{path:'batch.txt',content:'NEW-BATCH'}],localRead,localRead])
 const steps=receipts.barrier
 assert.deepEqual(steps.map(s=>s.commitSeq),[1,2,3,4,5])
 assert.equal(steps[0].poolGroup,steps[1].poolGroup)
 assert.notEqual(steps[1].poolGroup,steps[2].poolGroup)
 assert.notEqual(steps[2].poolGroup,steps[3].poolGroup)
 assert.equal(steps[3].poolGroup,steps[4].poolGroup)
 assert.match(JSON.stringify(values[1]),/OLD-BATCH/)
 assert.match(JSON.stringify(values[3]),/NEW-BATCH/)
 await run('limit',[localRead,localRead,localRead],[],'directory','limit',{toolConcurrency:2})
 const pool=receipts.limit
 assert.equal(pool[0].poolGroup,pool[1].poolGroup)
 assert.notEqual(pool[1].poolGroup,pool[2].poolGroup)
 const cancelled=path.join(work,'must-not-exist.txt')
 commands.cancel=[['write_file',{path:cancelled,content:'no'}],read,localRead]
 const pending=await call('/api/harness/runs',{model,session:'cancel',prompt:'cancel',mode:'preset',preset,permission:{mode:'directory',directories:[work]}})
 for(let i=0;i<200;i++){
  const {run:r}=await call('/api/harness/runs/'+pending.id)
  assert(!fs.existsSync(cancelled))
  if(r.state==='waiting_approval')await call('/api/harness/runs/'+pending.id+'/cancel',{})
  if(r.state==='cancelled'){
   assert.deepEqual(r.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content).error.code),['CANCELLED','CANCELLED','CANCELLED'])
   assert.equal(r.pendingTools.length,0)
   break
  }
  assert(i<199,'cancel timeout')
  await pause(80)
 }
 // Wait for the actual PowerShell process, not only the scheduled tool step.
 const started=path.join(first,'started.txt'),tail=path.join(first,'must-not-exist.txt')
 commands.running=[['run_terminal',{cwd:first,command:"Set-Content started.txt ready; Start-Sleep -Seconds 6"}],['write_file',{path:tail,content:'no'}]]
 const running=await call('/api/harness/runs',{model,session:'live-cancel',prompt:'running',mode:'preset',preset,toolsets:['terminal'],permission:{mode:'directory',directories:[first]}})
 const route='/api/harness/runs/'+running.id
 for(let i=0;i<150&&!fs.existsSync(started);i++)await pause(50)
 assert(fs.existsSync(started))
 const t0=Date.now()
 await call(route+'/cancel',{})
 let live
 do{await pause(35);live=(await call(route)).run}while(live.state!=='cancelled'&&Date.now()-t0<2000)
 assert.equal(live.state,'cancelled')
 assert.equal(live.steps.find(x=>x.name==='run_terminal').status,'cancelled')
 assert(!fs.existsSync(tail))
 console.log('PASS in-flight cancel ms',Date.now()-t0)
 const [partial]=await run('partial',[['run_terminal',{cwd:work,command:"Set-Content -LiteralPath '"+path.join(outside,'protected.txt')+"' -Value test; Write-Output tail"}]],[],'directory','partial',{toolsets:['terminal']})
 assert(partial.partialFailure && partial.permissionDenied && partial.ok===false)
 assert(!fs.existsSync(path.join(outside,'protected.txt')))
 const dest=path.join(outside,'outside-once.txt')
 const [retry]=await run('retry',[['run_terminal',{command:"Set-Content -LiteralPath '"+dest+"' -Value approved",escalate_to:'full',reason:'Write isolated fixture'}]],['allow_once'],'directory','retry',{toolsets:['terminal']})
 assert.equal(retry.sandboxEnforced,false)
 assert.equal(fs.readFileSync(dest,'utf8').trim(),'approved')
 console.log('PASS batch cancel and explicit terminal retry')
 console.log('PASS bounded pool, write barrier and ordered commit')
 console.log('PASS multi-root tools and restricted Windows writes')
 console.log('PASS FTS, scoped approvals and delete')
 console.log('PASS creator proposals, diagnostics, full install, path approvals')
 }finally{server.close()}
}).catch(e=>{console.error(e);process.exitCode=1})

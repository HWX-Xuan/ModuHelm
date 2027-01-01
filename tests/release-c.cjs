// The controller stages a source-free client. All Agent subprocesses run inside that copy.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const cwd=fs.mkdtempSync(path.resolve('.smoke-c-client-'))
for(const entry of ['SDK','agent.cjs','AGENT-API.md','AGENT-API.en.md','README.md','README.en.md','docs/ui'])fs.cpSync(entry,path.join(cwd,entry),{recursive:true})
process.env.BIN=path.join(cwd,'moduhelm.exe')
fs.copyFileSync(path.resolve('target/release/moduhelm.exe'),process.env.BIN)
assert(!fs.existsSync(path.join(cwd,'src')))
const {start}=require('./helper.cjs')
start(async h=>{
 const env={...process.env,MODUHELM_HOME:h.dir,MODUHELM_PORT:new URL(h.base).port,MODUHELM_BASE:h.base}
 delete env.MODUHELM_TOKEN
 const file=path.join(h.dir,'request.json')
 function cli(args,stdin,fail=false){
  const r=cp.spawnSync(process.execPath,args,{cwd,env,encoding:'utf8',input:stdin,windowsHide:true,timeout:20000})
  assert(!String(r.stdout+r.stderr).includes(h.token))
  if(fail){assert.notEqual(r.status,0);return r.stderr}
  assert.equal(r.status,0,r.stderr)
  return JSON.parse(r.stdout)
 }
 function action(op,body={},sdk=false,fail=false){
  fs.writeFileSync(file,JSON.stringify(body))
  return cli([sdk?'SDK/moduhelm.mjs':'agent.cjs',op,file],undefined,fail)
 }
 const info=cli(['agent.cjs','request','/api/capabilities'])
 assert(info.agent.capabilityActions.find(x=>x.name==='capability_invoke'))
 const example='SDK/examples/proofread-bert/'
 const plan=cli([example+'register.cjs'])
 const bundle=JSON.parse(fs.readFileSync(path.join(cwd,example+'companion.json')))
 const {digest}=action('plugin_preview',{bundle})
 const {proposalId}=action('plugin_propose',{bundle,digest})
 // Simulated user's trusted confirmation path, separate from the Agent commands.
 const manage=async(action,extra={})=>{
  const r=await fetch(h.base+'/api/plugins',{method:'POST',headers:{Authorization:'Bearer '+h.token,'X-ModuHelm-Management':await h.management()},body:JSON.stringify({action,id:bundle.manifest.id,digest,...extra})})
  const v=await r.json();assert(r.ok,JSON.stringify(v.error));return v
 }
 await manage('proposal.confirm',{proposalId})
 await manage('enable')
 await manage('trust',{trusted:true})
 plan.pluginId=bundle.manifest.id
 const missing=action('capability_register',{...plan,engine:{...plan.engine,script:path.join(cwd,'missing.cjs')}})
 assert(!missing.runnable&&missing.missing.includes('script'))
 plan.previous=missing.revision
 const a=action('capability_register',plan,true)
 assert.equal(action('capability_register',plan).generation,a.generation)
 const b=action('capability_register',{...plan,model:{...plan.model,id:'bert-other'}})
 assert.equal(a.model.name,b.model.name);assert.notEqual(a.id,b.id)
 const list=()=>action('capability_list').capabilities
 assert(list().some(p=>p.id===a.id&&p.declared&&p.authorized&&p.runnable&&!p.verified))
 const text='🌏é 错別字 因该 小明',revision='r1'
 const req={id:a.id,generation:a.generation,text,revision,userPreset:{threshold:.85},sessionOverride:{threshold:.8},requestOverride:{threshold:.7,protectNames:false}}
 const resolve=action('capability_resolve',req,true)
 const threshold=resolve.params.find(x=>x.key==='threshold')
 assert.equal(threshold.effective,.7);assert.equal(threshold.source,'requestOverride');assert.equal(threshold.overridden.length,3)
 assert.match(action('capability_invoke',{...req,revision:''},false,true),/修订/)
 function mcp(name,body){
  const v=cli(['agent.cjs','mcp'],JSON.stringify({jsonrpc:'2.0',id:9,method:'tools/call',params:{name,arguments:{body}}})+'\n')
  assert(!v.result.isError,JSON.stringify(v.result))
  return JSON.parse(v.result.content[0].text)
 }
 const display={display:'follow',actions:[{action:'create_session',session:'crelease'}]}
 assert(info.agent.capabilityActions.some(x=>x.name==='workbench'&&x.mcp))
 for(const v of [action('workbench',display),action('workbench',display,true),mcp('workbench',display)])assert.equal(v.status,'no_ui')
 console.log('PASS source-free workbench CLI SDK MCP no_ui')
 async function wait(id){
  for(let n=0;n<35;n++){
   const j=action('capability_job',{id},true)
   if(j.state==='done')return j
   assert(!['failed','cancelled'].includes(j.state),JSON.stringify(j.error))
   await h.pause(50)
  }
  throw Error('timeout')
 }
 const first=await wait(mcp('capability_invoke',req).id)
 assert(first.parameters.params.every(d=>d.status==='verified'))
 const hash=data=>crypto.createHash('sha256').update(data).digest('hex')
 assert.equal(first.input.snapshot.sha256,hash(text))
 const out=first.result.output
 assert.equal(out.sourceRevision,revision)
 assert.equal(out.edits.length,4)
 const read=meta=>Buffer.from(action('capability_read',{...meta,length:meta.bytes}).base64,'base64')
 assert.equal(hash(read(first.result.artifact)),first.result.artifact.sha256)
 assert.deepEqual(JSON.parse(read(first.result.artifact)),out)
 const {byteToIndex}=await import(require('node:url').pathToFileURL(path.join(cwd,'SDK/edits.mjs')))
 for(const e of out.edits)assert(['错別字','別','因该','小明'].includes(text.slice(byteToIndex(text,e.start),byteToIndex(text,e.end))))
 const second=await wait(action('capability_invoke',{id:a.id,generation:a.generation,artifactId:first.input.snapshot.artifactId,revision,requestOverride:{threshold:.95}}).id)
 assert.equal(second.result.output.edits.length,1)
 assert.equal(second.result.output.edits[0].confidence,.97)
 const upgrade={...plan,previous:a.revision,engine:{...plan.engine,revision:'2'}}
 fs.appendFileSync(plan.engine.script,'\n// fixture revision 2\n')
 assert(list().find(p=>p.id===a.id).changed==='script')
 const upgraded=action('capability_register',upgrade)
 assert.equal(upgraded.id,a.id);assert.notEqual(upgraded.generation,a.generation)
 assert.match(action('capability_invoke',req,false,true),/变更/)
 const third=await wait(action('capability_invoke',{...req,generation:upgraded.generation}).id)
 assert.deepEqual(third.result.output,out)
 assert.equal(third.binding.engineRevision,'2')
 assert.equal(action('capability_job',{id:first.id}).binding.engineRevision,'1')
 await manage('disable')
 assert(list().filter(x=>[a.id,b.id].includes(x.id)).every(x=>!x.authorized&&x.view==='default'))
 assert.match(action('capability_invoke',{...req,generation:upgraded.generation},false,true),/停用/)
 assert.equal(read(first.input.snapshot).toString(),text)
 assert.deepEqual(action('capability_job',{id:first.id}).result.output,out)
 console.log('PASS source-free CLI SDK MCP',JSON.stringify({model:a.model.id,id:a.id,job:first.id,input:hash(text),output:first.result.artifact.sha256,edits:[4,1],client:path.basename(cwd)}))
}).catch(e=>{console.error(e);process.exitCode=1})

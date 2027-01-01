const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
const {pack,bundles}=require('../SDK/examples/services/chain.cjs')
function manager(h){
 return async(route,body,code=200)=>{
  const r=await fetch(h.base+'/api/'+route,{method:'POST',headers:{Authorization:'Bearer '+h.token,'X-ModuHelm-Management':await h.management()},body:JSON.stringify(body)})
  const v=await r.json()
  assert.equal(r.status,code,JSON.stringify(v.error));return v
 }
}
module.exports=manager
if(require.main===module)start(async h=>{
 const api=manager(h),service=(action,opts={},code)=>api('services',{action,pluginId:'document',...opts},code)
 const plugin=(id,action,opts={})=>api('plugins',{action,id,...opts})
 const install=async bundle=>{
  const {id}=bundle.manifest,{digest}=await plugin(id,'preview',{bundle})
  await plugin(id,'install',{bundle,digest});await plugin(id,'trust',{digest,trusted:true})
  await plugin(id,'grant',{permissions:['tools.execute'],digest});await plugin(id,'enable')
  await service('bind',{pluginId:id})
  return digest
 }
 for(const b of bundles.slice(0,3))await install(b)
 const p=await api('capability/register',require('../SDK/examples/proofread-bert/register.cjs')())
 await service('bind',{pluginId:'',id:p.id,generation:p.generation,allowLocalProcessing:true})
 const info=await service('inspect')
 assert(!info.enabled&&info.reason.includes('ocr@1'),JSON.stringify(info))
 await install(bundles[3])
 const asset=await api('templates',{action:'export',asset:{kind:'workflow',steps:[{service:'document@1',pause:true}]}})
 assert(asset.requirements.some(x=>x.service==='example.proofread@1'&&x.model==='capability-provider'))
 const preview=await api('templates',{action:'preview',asset})
 assert.deepEqual(preview.missing,[])
 await api('templates',{action:'import',asset,...preview})
 const text='[document][scan]'
 const first=await service('invoke',{text})
 assert.equal(first.output,'建议 2 项')
 const {events}=await service('trace',{traceId:first.traceId})
 assert(events.length>=10&&events.every(x=>x.scope==='local.text'&&x.caller&&x.serviceId&&Number.isInteger(x.depth)))
 const digest=await install(bundles[4])
 const {instance}=await plugin('document','activate')
 const bridge=(params,code)=>api('bridge',{schemaVersion:1,instance,method:'mh.service.invoke',params},code)
 assert.equal((await bridge({text})).result.output,'建议 1 项')
 await bridge({text,ref:'private'},403)
 // Pause the downstream local adapter after submission and revoke an upstream grant.
 const slow=require('../SDK/examples/proofread-bert/register.cjs')()
 const fixture=require('node:path').join(h.dir,'wait.cjs')
 require('node:fs').writeFileSync(fixture,"setTimeout(()=>require("+JSON.stringify(slow.engine.script)+"),3500)")
 slow.declaration={...slow.declaration,provider:'fixture-delayed'}
 slow.engine={...slow.engine,id:'bert-delayed',script:fixture}
 const delayed=await api('capability/register',slow)
 await service('bind',{pluginId:'',id:delayed.id,generation:delayed.generation,allowLocalProcessing:true})
 const pending=service('invoke',{text},400)
 let live
 for(let i=0;i<60&&!live;i++){
  await h.pause(40)
  live=(await api('capability/job',{})).jobs.find(x=>x.binding.id===delayed.id&&x.state==='running')
 }
 assert(live,'expected a running downstream job')
 await plugin('ocr-b','revoke',{permissions:['tools.execute'],digest})
 await pending
 const stopped=await require('./capabilities.cjs')(h).wait(live.id)
 assert(['failed','cancelled'].includes(stopped.state)&&!stopped.result?.artifact)
 console.log('PASS in-flight upstream revoke stopped downstream',stopped.state)
 assert(!(await service('inspect')).enabled)
 await bridge({text},403)
 await plugin('ocr-b','grant',{permissions:['tools.execute'],digest})
 assert(!(await service('inspect')).enabled,'stale epoch')
 const old=await api('capability/job',{id:first.jobs[0]})
 assert((await api('capability/read',old.result.artifact)).base64)
 await install(pack('loop','loop','pipeline',{steps:['loop@1']}))
 assert.match((await service('inspect',{pluginId:'loop'})).reason,/循环/)
 console.log('PASS missing OCR, A/B replacement, service trace, bridge, revoke, generation, preserved results and cycle')
}).catch(e=>{console.error(e);process.exitCode=1})

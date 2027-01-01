const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
function client(h){
 const call=async(op,body={})=>{
  const r=await fetch(h.base+'/api/capability/'+op,{method:'POST',headers:{Authorization:'Bearer '+h.token,'X-ModuHelm-Management':await h.management()},body:JSON.stringify(body)})
  const v=await r.json()
  if(!r.ok)throw Error(JSON.stringify(v))
  return v
 }
 const wait=async(id,states=['done','cancelled','failed'])=>{
  for(let i=0;i<300;i++){
   const j=await call('job',{id})
   if(states.includes(j.state))return j
   await h.pause(60)
  }
  throw Error('timeout')
 }
 return {call,wait}
}
module.exports=client
if(require.main===module)start(async h=>{
 const {call,wait}=client(h),script=path.join(h.dir,'echo.cjs')
 fs.writeFileSync(script,"const {text}=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify({output:{text}}))")
 const declaration={contract:'example.echo',major:1,provider:'echo',operation:'copy',input:{type:'text/plain',revisionRequired:true},output:{type:'application/json'},parameters:[],execution:{placement:'local',cancel:'process'},views:[]}
 const r={declaration,engine:{id:'local',revision:'1',executable:process.execPath,script},trustNative:true}
 const p=await call('register',r)
 assert.equal((await call('register',r)).generation,p.generation)
 assert(!p.verified&&p.authorized&&p.runnable)
 const binding={id:p.id,generation:p.generation,text:'样例🌏',revision:'1'}
 await assert.rejects(call('invoke',{...binding,generation:'obsolete'}))
 const j=await wait((await call('invoke',binding)).id)
 assert.equal(j.state,'done',JSON.stringify(j.error))
 assert.equal(j.result.output.text,binding.text)
 assert((await call('list')).capabilities.find(x=>x.id===p.id).verified)
 assert(!(await h.call('/api/jobs')).some(x=>x.id===j.id))
 for(const op of ['list','invoke','read','job','delete','register']){
  const res=await fetch(h.base+'/api/capability/'+op,{method:'POST',headers:{Authorization:'Bearer '+h.token},body:JSON.stringify(j.result.artifact)})
  assert.equal(res.status,403);assert(!/echo|样例/.test(await res.text()))
 }
 const meta=j.input.snapshot
 assert.equal(Buffer.from((await call('read',{...meta,offset:3,length:3})).base64,'base64').toString(),'例')
 await call('delete',meta);await assert.rejects(call('read',meta))
 await call('disable',p);await assert.rejects(call('invoke',binding))
 console.log('PASS authority, binding, jobs, references and cleanup')
}).catch(e=>{console.error(e);process.exitCode=1})

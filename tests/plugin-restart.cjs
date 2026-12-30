// A single synthetic home, three separately owned Core processes.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict')
const {setTimeout:pause}=require('node:timers/promises')
const home=fs.mkdtempSync(path.resolve('.smoke-restart-'))
async function boot(safe,fn){
 const [port]=await require('./ports.cjs')(1)
 const child=cp.spawn(path.resolve(process.env.BIN||'target/release/moduhelm.exe'),['--serve',...(safe?['--safe-mode']:[])],{
   windowsHide:true,env:{...process.env,MODUHELM_HOME:home,MODUHELM_PORT:String(port),USERPROFILE:home}
 })
 const api=async(body,code=200,route='plugins')=>{
  const token=fs.readFileSync(path.join(home,'token'),'utf8')
  const r=await fetch('http://127.0.0.1:'+port+'/api/'+route,{method:body?'POST':'GET',headers:{
   Authorization:'Bearer '+token,'X-ModuHelm-Management':await fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8'),
   'Content-Type':'application/json'
  },body:JSON.stringify(body)})
  assert.equal(r.status,code)
  return r.json()
 }
 try{
  let state
  for(let i=0;i<100&&child.exitCode===null;i++){
   try{state=await api();break}catch{await pause(100)}
  }
  assert.equal(state?.safeMode,safe)
  await fn(api,state)
 }finally{
  if(child.exitCode===null){
   await api({},200,'exit').catch(()=>{})
   for(let i=0;i<30&&child.exitCode===null;i++)await pause(100)
   if(child.exitCode===null)child.kill()
  }
 }
}
;(async()=>{
 let stale
 const id='persist'
 await boot(false,async api=>{
  const {bundle}=await api({id,name:'Persist'},200,'plugin-dev/create')
  bundle.manifest.permissions=['data.read','data.write']
  const {digest}=await api({action:'preview',bundle})
  await api({action:'install',bundle,digest})
  await api({action:'grant',id,digest,permissions:['data.read']})
  await api({action:'grant',id,digest,permissions:['data.write']})
  await api({action:'trust',id,digest,trusted:true})
  await api({action:'enable',id})
  stale=(await api({action:'activate',id})).instance
  await api({schemaVersion:1,instance:stale,method:'mh.data.set',params:{key:'hello',value:42}},200,'bridge')
 })
 await boot(true,async(api,state)=>{
  const p=state.plugins.find(p=>p.id===id)
  assert(p.enabled&&!p.available&&!p.active)
  await api({action:'activate',id},400)
 })
 await boot(false,async(api,state)=>{
  const p=state.plugins.find(p=>p.id===id)
  assert(p.trusted&&p.available&&!p.active)
  assert.deepEqual(p.grants,['data.read','data.write'])
  const bridge={schemaVersion:1,instance:stale,method:'mh.data.get',params:{key:'hello'}}
  await api(bridge,403,'bridge')
  bridge.instance=(await api({action:'activate',id})).instance
  assert.equal((await api(bridge,200,'bridge')).result.value,42)
 })
 console.log('PASS persistent grants, safe mode, instance expiry and data')
})().catch(e=>{console.error(e);process.exitCode=1})

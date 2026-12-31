// Exercise native attachment and supervisor recovery without an external provider.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {spawn}=require('node:child_process'),assert=require('node:assert/strict')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn){
 for(let i=0;i<150;i++){if(await fn())return;await sleep(100)}
 throw Error('timeout waiting for '+fn.name)
}
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mh-safe-'))
 const [port]=await require('./ports.cjs')(1)
 const env={...process.env,MODUHELM_HOME:dir,MODUHELM_PORT:String(port)}
 const launch=(...args)=>spawn(process.env.BIN,args,{env,windowsHide:true,stdio:'ignore'})
 const file=name=>path.join(dir,name)
 const base='http://127.0.0.1:'+port+'/api/'
 const request=async(route,body,status=200,auth=true)=>{
   const headers=auth?{authorization:'Bearer '+fs.readFileSync(file('token'),'utf8')}:{}
   if(body&&auth)headers['X-ModuHelm-Management']=await fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8')
   const r=await fetch(base+route,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(2000)})
   assert.equal(r.headers.get('cache-control'),'no-store')
   assert.equal(r.status,status)
   const v=await r.json()
   if(status>=400)assert(!Object.values(headers).some(h=>JSON.stringify(v).includes(h)))
   return v
 }
 const up=async()=>{try{return !!await request('status')}catch{return false}}
 let core=launch('--serve'),gui
 try{
   await until(up)
   assert.equal((await request('status')).safeMode,false)
   await request('status',null,401,false)
   await request('plugin-dev/validate',{bundle:{}})
   await request('plugins',{action:'preview',bundle:{}},400)
   const id='safe-probe',bundle={manifest:{schemaVersion:2,id,name:'Probe',version:'1.0.0',permissions:[],contributions:{web:'index.html'}},files:{'index.html':'probe'}}
   const plugin=(action,data={},status)=>request('plugins',{action,id,...data},status)
   const {digest}=await plugin('preview',{bundle})
   await plugin('install',{bundle,digest})
   await plugin('enable')
   gui=launch('--test-window','--safe-mode')
   await until(()=>gui.exitCode!==null)
   assert(fs.readFileSync(file('startup.log'),'utf8').includes('普通模式'))
   assert.equal((await request('status')).safeMode,false)
   await request('exit',{})
   await until(()=>core.exitCode!==null)
   core=launch('--serve','--safe-mode')
   await until(up)
   const verify=async()=>{
     assert.equal((await request('status')).safeMode,true)
     assert.equal((await request('state')).safeMode,true)
     assert.equal((await plugin('list')).safeMode,true)
     const p=await plugin('get')
     assert(p.enabled&&!p.active&&!p.available)
     await plugin('activate',{},400)
   }
   await verify()
   gui=launch('--test-window')
   await until(()=>fs.existsSync(file('viewer-window.json')))
   await until(async()=>(await request('status')).ui)
   await verify()
   core.kill()
   await until(()=>fs.existsSync(file('core-recovery.log'))&&fs.readFileSync(file('core-recovery.log'),'utf8').includes('started replacement'))
   await until(up)
   await verify()
   await request('exit',{})
   await until(()=>gui.exitCode!==null)
   for(const flag of ['--background','--test-window']){
     core=launch(flag,'--safe-mode')
     await until(up)
     await verify()
     await request('exit',{})
     await until(()=>core.exitCode!==null)
   }
   console.log('PASS safe mode cold desktop/background/headless, mismatch, attachment, recovery, activation blocked and no-store')
 }finally{
   try{await request('exit',{})}catch{}
   if(gui?.exitCode===null)gui.kill()
   if(core.exitCode===null)core.kill()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})

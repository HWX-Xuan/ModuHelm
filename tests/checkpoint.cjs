const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict')
const pause=require('node:timers/promises').setTimeout
async function until(fn,timeout=14000){
 const due=Date.now()+timeout
 do{const value=await fn();if(value)return value;await pause(90)}while(Date.now()<due)
 throw Error('checkpoint timeout')
}
const home=()=>fs.mkdtempSync(path.resolve('.smoke-checkpoint-'))
async function boot(dir,fn,args=['--serve']){
 const [port]=await require('./ports.cjs')(1),base='http://127.0.0.1:'+port
 const env={...process.env,MODUHELM_HOME:dir,MODUHELM_PORT:String(port),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0'}
 const proc=cp.spawn(process.env.BIN,args,{windowsHide:true,env})
 let admin
 const management=()=>admin||fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8')
 let browser
 async function api(route,body,code=200){
  const token=fs.readFileSync(path.join(dir,'token'),'utf8')
  const r=await fetch(base+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'X-ModuHelm-Management':await management(),'Content-Type':'application/json'},body:JSON.stringify(body)})
  const v=await r.json()
  assert.equal(r.status,code,route+' '+JSON.stringify(v.error))
  return v
 }
 async function native(){
  const file=path.join(dir,'webview','EBWebView','DevToolsActivePort')
  const p=await until(async()=>{try{
   browser??=await require('playwright').chromium.connectOverCDP('http://127.0.0.1:'+Number(fs.readFileSync(file,'utf8').split('\n')[0]))
   return browser.contexts()[0].pages().find(p=>p.url().startsWith(base+'/'))
  }catch{}})
  p.setDefaultTimeout(10000)
  await (await p.context().newCDPSession(p)).send('Emulation.setDeviceMetricsOverride',{width:1740,height:970,deviceScaleFactor:1,mobile:false})
  fs.mkdirSync('artifacts',{recursive:true})
  return p
 }
 try{
  await until(()=>api('plugins').catch(()=>false))
  admin=await until(()=>management().catch(()=>false))
  await fn({api,native,proc,base,env})
 }finally{
  if(browser)await browser.close().catch(()=>{})
  if(proc.exitCode===null&&!proc.killed)await api('exit',{}).catch(()=>{})
  if(proc.exitCode===null)await Promise.race([new Promise(ok=>proc.once('exit',ok)),pause(1600)])
  if(proc.exitCode===null){proc.kill();await until(()=>proc.exitCode!==null||proc.signalCode)}
 }
}
module.exports={until,home,boot,pause}

const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
const request={actions:[{action:'create_session',session:'csemantic'}]}
async function main(){
 await start(async h=>assert.equal((await require('./services.cjs')(h)('workbench',request)).status,'no_ui'))
 process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0'
 await start(async h=>{
  const api=require('./services.cjs')(h),{call,wait}=require('./capabilities.cjs')(h)
  const [model,second]=await require('./scoped.cjs')(h)
  const cap=await call('register',require('../SDK/examples/proofread-bert/register.cjs')())
  const job=await wait((await call('invoke',{id:cap.id,generation:cap.generation,revision:'demo',text:'错別字'})).id)
  const pf=path.join(h.dir,'webview','EBWebView','DevToolsActivePort')
  for(let i=0;i<120&&!fs.existsSync(pf);i++)await h.pause(100)
  const browser=await require('playwright').chromium.connectOverCDP('http://127.0.0.1:'+Number(fs.readFileSync(pf,'utf8').split('\n')[0]))
  const p=browser.contexts()[0].pages().find(p=>p.url().startsWith(h.base+'/'))
  p.setDefaultTimeout(8000)
  const cdp=await p.context().newCDPSession(p)
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:1500,height:950,deviceScaleFactor:1,mobile:false})
  const desk=r=>api('workbench',r)
  async function until(fn){
   for(let i=0;i<100;i++){const r=await fn();if(r)return r;await h.pause(125)}
   throw Error('timeout')
  }
  const receipt=async id=>until(async()=>{const v=await desk({receipt:id});return v.status!=='accepted'&&v})
  try{
   await p.locator('#foot [data-a=settings]').click()
  await p.locator('#deskFollow').waitFor()
   await until(async()=>(await desk({...request,display:'follow'})).status==='denied')
   const background=await desk(request)
   assert.equal(background.status,'accepted');assert(!background.presented)
   await p.locator('#deskFollow').selectOption('observe')
   const timeout=await until(async()=>{const r=await desk({...request,display:'observe',timeoutMs:500});return r.status==='accepted'&&r})
   assert.equal((await receipt(timeout.id)).status,'timeout')
   await p.locator('#deskFollow').selectOption('follow')
  await p.locator('[data-win=settings] [data-a=winX]').click()
   const session='csemantic',open={action:'open_artifact',jobId:job.id,artifactId:job.result.artifact.artifactId}
   const body={display:'follow',actions:[...request.actions,{action:'bind_model',session,model:model.id},
     {action:'bind_model',session,capability:cap.id,generation:cap.generation},{action:'apply_layout_preset',session,preset:'dual'},open]}
   const invoke=()=>JSON.parse(cp.execFileSync(process.execPath,[process.env.AGENT,'workbench','-'],{encoding:'utf8',input:JSON.stringify(body),windowsHide:true,env:{...process.env,MODUHELM_HOME:h.dir,MODUHELM_PORT:new URL(h.base).port}}))
   const r=await until(()=>{const res=invoke();return res.status==='accepted'&&res})
   const v=await receipt(r.id)
   assert.equal(v.status,'applied',v.reason)
   await p.locator('.dock7 .capEdit').first().waitFor()
   await p.locator('.dock7 [data-a=winX]').click()
   assert.equal((await call('job',{id:job.id})).state,'done')
   // A deterministic one-turn local model emits the same semantic batch through Harness.
   const server=require('node:http').createServer(async(req,res)=>{
    if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"fixture"}]}')
    let text='';for await(const b of req)text+=b
    const done=JSON.parse(text).messages.some(m=>m.role==='tool')
    const delta=done?{content:'done'}:{tool_calls:[{index:0,id:'show',type:'function',function:{name:'workbench',arguments:JSON.stringify({body})}}]}
    res.setHeader('Content-Type','text/event-stream')
    res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:done?'stop':'tool_calls'}]})+'\n\ndata: [DONE]\n\n')
   })
   await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
   try{
    const agent=(await h.call('/api/models',{name:'Controller',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
    const run=await h.call('/api/harness/runs',{model:agent,session:'control',mode:'agent',prompt:'请并排打开校对建议和聊天复核。',permission:{mode:'full'},toolsets:['capabilities']})
    const result=await until(async()=>{const v=(await h.call('/api/harness/runs/'+run.id)).run;return v.steps.find(s=>s.type==='tool')?.output})
    assert(result.id,JSON.stringify(result))
    assert.equal((await receipt(result.id)).status,'applied')
   }finally{server.close()}
   assert.equal(await p.locator('.capText').inputValue(),'错別字')
   await p.screenshot({path:'artifacts/workbench-control.png'})
   console.log('PASS no_ui, denied, accepted, timeout, follow, artifact close and restore')
   if(process.argv.includes('--engines'))await require('./engine-ui.cjs')({p,h,desk,receipt,model,second})
  }finally{await browser.close()}
 },'--test-window')
}
main().catch(e=>{console.error(e);process.exitCode=1})

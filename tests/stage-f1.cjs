// Live WebView2, two independent viewers and a held local SSE response.
const {boot,home,until}=require('./checkpoint.cjs')
const {spawn}=require('node:child_process'), assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path'), {chromium}=require('playwright')
const ports=require('./ports.cjs')
let release,requests=0
const gate=new Promise(resolve=>{release=resolve})
const fixture=require('node:http').createServer(async(req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"hold"}]}')
 if(!req.url.endsWith('/chat/completions'))return res.writeHead(404).end()
 for await(const _ of req){}
 requests++
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 res.write('data: {"choices":[{"delta":{"content":"后台任务"}}]}\n\n')
 await gate
 res.end('data: {"choices":[{"delta":{"content":"已完成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
})
const dir=home()
const headers=()=>({authorization:'Bearer '+fs.readFileSync(path.join(dir,'token'),'utf8')})
async function replay(base,cursor,id){
 const abort=new AbortController()
 const timeout=setTimeout(()=>abort.abort(),7000)
 try {
  const r=await fetch(base+'/api/events?after='+cursor,{headers:headers(),signal:abort.signal})
  assert.equal(r.status,200)
  let text=''
  for await (const chunk of r.body) {
   text+=Buffer.from(chunk).toString()
   const records=text.split(/\r?\n/)
   text=records.pop()
   for(const line of records){
    if(!line.startsWith('data:'))continue
    const e=JSON.parse(line.slice(5))
    if(e.type==='job.state'&&e.source.endsWith('/'+id)&&e.data.state==='done'){
     assert(e.seq>Number(cursor))
     return
    }
   }
  }
  assert.fail('missing completion event')
 }finally{clearTimeout(timeout);abort.abort()}
}
const launch=(env,args=[])=>spawn(process.env.BIN,args,{windowsHide:true,env,stdio:'ignore'})
const stopped=p=>p.exitCode!==null||p.signalCode!==null
async function run(){
 await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve))
 let job,instance
 await boot(dir,async({api,env,base,proc})=>{
  instance=(await api('status')).instance
  assert(instance)
  for(const scheme of ['Basic ', 'Bearer  ', 'bearer ', 'Bearer']){
   const r=await fetch(base+'/api/status',{headers:{authorization:scheme+headers().authorization.slice(7)}})
   assert.equal(r.status,401)
  }
  const command={actions:[{action:'create_session',session:'cattach'}]}
  const desk=()=>api('workbench',command)
  const offline=async()=>{
   assert.equal((await desk()).status,'no_ui')
   assert.deepEqual(await api('show',{}),{ok:false,status:'no_ui'})
   const c=(await api('capabilities')).platform
   assert(!c.windows&&!c.notifications&&!c.picker&&!c.extensions.desktopWidgets)
   assert.equal(c.clipboard,'unavailable')
   assert.equal((await api('window',{action:'state'},400)).error.code,'no_ui')
   assert.equal((await api('status')).ui,false)
  }
  await offline()
  const model=await api('models',{name:'后台附着验证',base:'http://127.0.0.1:'+fixture.address().port+'/v1',remote:'hold'})
  job=await api('jobs',{kind:'chat',model:model.id,session:'cf1check',title:'后台任务会话',messages:[{role:'user',content:'验证桌面重新连接'}]})
  const current=()=>api('jobs/'+job.id)
  await until(()=>requests===1)
  const [other]=await ports(1)
  const duplicate=launch({...env,MODUHELM_PORT:String(other)},['--serve'])
  try{
   await until(()=>stopped(duplicate),9000)
   assert.match(fs.readFileSync(path.join(dir,'startup.log'),'utf8'),/已有运行中的 Core/)
   assert.equal((await current()).state,'running')
  }finally{if(!stopped(duplicate))duplicate.kill()}
  console.log('PASS single writer across ports and no_ui')
  async function attach(phase){
   const [debug]=await ports(1)
   const gui=launch({...env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+debug})
   let browser
   try{
    const endpoint='http://127.0.0.1:'+debug
    await until(()=>fetch(endpoint+'/json/version').then(r=>r.ok).catch(()=>false),25000)
    browser=await chromium.connectOverCDP(endpoint)
    const p=await until(()=>browser.contexts()[0]?.pages().find(p=>p.url().startsWith(base+'/')))
    await p.locator('.module.session').first().waitFor({timeout:18000})
    await until(async()=>(await api('status')).ui)
    const caps=(await api('capabilities')).platform
    assert(caps.attached&&caps.windows&&caps.notifications&&caps.picker&&!caps.extensions.desktopWidgets)
    assert.equal((await api('window',{action:'state'})).pid,gui.pid)
    const forbidden=await fetch(base+'/api/window',{method:'POST',headers:headers(),body:JSON.stringify({action:'detach'})})
    assert.equal(forbidden.status,403)
    assert.equal((await api('show',{})).pid,gui.pid)
    const receipt=await until(async()=>{const r=await desk();return r.status==='accepted'&&r})
    assert(!receipt.presented)
    const snap=await api('jobs?snapshot=1')
    assert.equal(snap.instance,instance)
    assert.equal(snap.jobs.find(j=>j.id===job.id).state,'running')
    await api('workbench-ui',{instance:'stale',client:'old',preference:'follow'},400)
    assert.equal((await current()).state,'running')
    await p.locator('[data-a="record:cf1check"]').first().click({timeout:10000})
    if(phase===2){
     release()
     await until(async()=>(await current()).state==='done')
     await p.waitForFunction(()=>document.body.innerText.includes('后台任务已完成'),null,{timeout:16000})
     await replay(base,snap.cursor,job.id)
     assert.equal(requests,1)
     assert.equal((await current()).result.text,'后台任务已完成')
    }
    await p.screenshot({path:'artifacts/f1-attached-'+phase+'.png'})
    const ack=await api('window',{action:'detach'})
    assert.equal(ack.pid,gui.pid)
    await until(()=>stopped(gui))
    await offline()
    assert.equal((await api('workbench',{receipt:receipt.id})).status,'no_ui')
    assert(!stopped(proc))
    assert.equal((await api('status')).instance,instance)
   }finally{
    await browser?.close().catch(()=>{})
    if(!stopped(gui))gui.kill()
   }
  }
  await attach(1)
  assert.equal((await current()).state,'running')
  console.log('PASS desktop detach while streaming, Core still running and no_ui')
  await attach(2)
  console.log('PASS reattach, visible completion, one upstream request')
 })
 await boot(dir,async({api})=>{
  const snap=await api('jobs?snapshot=1')
  assert.notEqual(snap.instance,instance)
  assert.equal(snap.jobs.find(j=>j.id===job.id).state,'done')
  assert.equal(requests,1)
  console.log('PASS durable job and fresh Core instance after restart')
 })
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{release();fixture.closeAllConnections();fixture.close()})

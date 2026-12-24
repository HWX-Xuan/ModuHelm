// Requires an already configured local GGUF. Never attach to an existing service.
const { start }=require('./helper.cjs')
const { chromium }=require('playwright')
const assert=require('node:assert/strict')
start(async({call,base,token,pause,wait})=>{
 if(process.env.TEST_LLAMA_SERVER)await call('/api/settings',{server:process.env.TEST_LLAMA_SERVER})
 const model=(await call('/api/state')).models.find(m=>m.id==='qwen9')
 assert(model&&!model.online,'Qwen 9B is missing or already in use')
 let free
 for(let i=0;i<20&&!free;i++){
  free=(await call('/api/hardware')).system?.free
  if(!free)await pause(500)
 }
 assert(free>model.need+4096,'Not enough spare RAM for this optional test')
 const blocked=await call('/api/jobs',{kind:'load',model:model.id,policy:'queue',layers:0,ramReserve:10000000})
 for(let n=0;n<40&&(await call('/api/jobs/'+blocked.id)).state==='queued';n++)await pause(120)
 assert.equal((await call('/api/jobs/'+blocked.id)).state,'waiting')
 await assert.rejects(call('/api/unload',{id:model.id}),/任务/)
 await call('/api/jobs/'+blocked.id+'/cancel',{})
 assert.equal((await wait(blocked.id)).state,'cancelled')
 console.log('PASS: RAM queue, busy rejection and cancellation')
 const b=await chromium.launch()
 try{
  const p=await b.newPage({viewport:{width:1600,height:1000}})
  p.on('pageerror',e=>console.error(e))
  p.setDefaultTimeout(7500)
  await p.goto(base+'/#'+token)
  const act=a=>p.locator('[data-a="'+a+'"]:visible').first().click()
  await act('views');await act('preset:1')
  await act('load:0');await act('setprofile:2')
  await act('proceed')
  const latest=async kind=>{
   for(let i=0;i<45;i++){
    const job=(await call('/api/jobs')).find(x=>x.input.kind===kind&&x.id!==blocked.id)
    if(job)return wait(job.id)
    await pause(250)
   }
   throw Error('missing job '+kind+' '+await p.locator('body').innerText())
  }
  let original
  for(let i=0;i<30&&!original;i++){
   original=(await call('/api/jobs')).find(x=>x.input.kind==='load'&&x.id!==blocked.id)
   if(!original)await pause(100)
  }
  assert(original,'UI load not submitted')
  const peer=await call('/api/jobs',original.input)
  const load=await latest('load')
  const other=(await call('/api/jobs')).find(x=>x.input.kind==='load'&&x.id!==peer.id&&x.id!==blocked.id)
  assert(other,'missing UI load')
  for(const id of [peer.id,other.id]){
   const job=await wait(id)
   assert.equal(job.state,'done',JSON.stringify(job.error))
  }
  console.log('PASS: two overlapping CPU loads shared the instance')
  assert.equal(load.input.layers,0);assert.equal(load.state,'done',JSON.stringify(load.error))
  await p.locator('[data-a="off:0"]').first().waitFor({timeout:12000})
  const t=p.locator('.session textarea').first()
  await t.fill('只回复一个字 好。');await t.press('Enter')
  const j=await latest('chat')
  assert.equal(j.state,'done',JSON.stringify(j.error))
  assert(j.result.text?.length)
  console.log('Qwen9 CPU inference:',j.result.text.slice(0,30),j.result.tokens_s)
  await p.locator('.prose').first().waitFor()
  await act('off:0')
  for(let i=0;i<15;i++){
   if(!(await call('/api/state')).models.find(m=>m.id==='qwen9').online){console.log('Unloaded');return}
   await pause(400)
  }
  throw Error('model still running')
 }finally{await b.close()}
})

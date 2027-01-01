const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
start(async h=>{
 const {call,wait}=require('./capabilities.cjs')(h)
 const {id,generation}=await call('register',require('../SDK/examples/proofread-bert/register.cjs')())
 let exposed={}
 const server=require('node:http').createServer(async(req,res)=>{
  if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"fixture"}]}')
  let text='';for await(const b of req)text+=b
  const {messages,tools}=JSON.parse(text),key=messages.find(m=>m.role==='user').content
  exposed[key]=tools.some(t=>t.function.name==='capability_invoke')
  const done=messages.some(m=>m.role==='tool')
  const args={body:{id,generation,revision:'h1',text:'错別字',requestOverride:{threshold:.9}}}
  const delta=done?{content:'done'}:{tool_calls:[{index:0,id:'test',type:'function',function:{name:'capability_invoke',arguments:JSON.stringify(args)}}]}
  res.setHeader('Content-Type','text/event-stream')
  res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:done?'stop':'tool_calls'}]})+'\n\ndata: [DONE]\n\n')
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 try{
  const model=(await h.call('/api/models',{name:'Harness',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
  for(const mode of ['read','full']){
   const r=await h.call('/api/harness/runs',{model,prompt:mode,session:'cap-'+mode,mode:'agent',toolsets:['capabilities'],permission:{mode}})
   let run
   for(let i=0;i<180;i++){
    run=(await h.call('/api/harness/runs/'+r.id)).run
    if(['done','failed','paused'].includes(run.state))break
    await h.pause(80)
   }
   assert.equal(run.state,'done')
   const output=run.steps.find(s=>s.type==='tool').output
   assert.equal(exposed[mode],mode==='full')
   if(mode==='read'){assert.equal(output.error.code,'PERMISSION_DENIED');continue}
   const job=await wait(output.id)
   assert.equal(job.binding.id,id)
   assert.equal(job.result.output.edits.length,1)
  }
  assert.equal((await call('job')).jobs.length,1)
  console.log('PASS internal Harness read denied, full runs one managed job')
 }finally{server.close()}
}).catch(e=>{console.error(e);process.exitCode=1})

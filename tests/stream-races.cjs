// Holds an isolated OpenAI-compatible HTTP stream open across management operations.
const assert = require('node:assert/strict')
const http = require('node:http')
const {start} = require('./helper.cjs')
let pending
const server=http.createServer((req,res)=>{
 if(req.url==='/v1/models')return res.end('{"data":[{"id":"mock"}]}')
 req.resume()
 res.setHeader('Content-Type','text/event-stream')
 res.write('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n')
 pending=res
})
server.listen(0,'127.0.0.1',async()=>{
 try{
  await start(async({call,token,base,pause})=>{
   const {id}=await call('/api/models',{name:'Mock',remote:'mock',base:'http://127.0.0.1:'+server.address().port+'/v1'})
   const busy=async()=>(await call('/api/state')).models.find(m=>m.id===id).apiBusy
   const res=await fetch(base+'/v1/chat/completions',{
    method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({model:id,messages:[{role:'user',content:'test'}],stream:true})
   })
   assert(res.ok)
   assert(await busy())
   assert.equal((await call('/api/jobs?snapshot=1')).jobs.length,0,'direct proxy must not create a managed job')
   await assert.rejects(call('/api/exit',{}),/任务执行中/)
   await assert.rejects(call('/api/forget',{id}),/等待任务结束/)
   await assert.rejects(call('/api/unload',{id}))
   pending.end('data: [DONE]\n\n')
   assert.match(await res.text(),/DONE/)
   for(let n=0;n<15&&await busy();n++)await pause(100)
   assert.equal(await busy(),false)
   assert.equal((await call('/api/jobs')).length,0)
   await call('/api/forget',{id})
   console.log('PASS: stream protects the model until final chunk and releases afterwards')
  })
 }finally{server.close();server.closeAllConnections()}
})

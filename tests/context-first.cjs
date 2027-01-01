// Measure local submission through the provider's first SSE write, without inference or network.
const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
const {setup,question}=require('./engines-de.cjs')
start(async h=>{
 let t,sample
 const server=require('node:http').createServer(async(req,res)=>{
  if(req.method==='GET')return res.end('{"data":[{"id":"context-loopback"}]}')
  let raw=''
  for await(const part of req)raw+=part
  const messages=JSON.stringify(JSON.parse(raw).messages)
  const answer=messages.includes(question)?(messages.includes('青石')?'青石':'未知'):'已记录'
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  res.write('data: '+JSON.stringify({choices:[{delta:{content:answer}}]})+'\n\n')
  sample={ms:performance.now()-t,answer,foreign:messages.includes('其他会话干扰')}
  res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
  const model=(await h.call('/api/models',{name:'Context loopback',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'context-loopback'})).id
  const api=require('./services.cjs')(h)
  await setup(h,model,'csource',40)
  await require('./folds.cjs')(h,model,'cforeign','北港项目其他会话干扰')
  const {tip}= (await h.call('/api/conversations')).sessions.find(s=>s.id==='csource')
  const data={'official-default':[],'official-folded':[]}
  for(let i=0;i<16;i++){
   const engine=Object.keys(data)[i%2]
   const {id:session}=await api('conversations',{action:'fork',session:'csource',node:tip,expected:tip})
   await h.call('/api/context/policy',{scope:'session',session,limit:2048,reserveOutput:256,policy:'basic'})
   await api('context/folds',{session,action:'grant',confirm:true})
   await api('context/engine',{session,action:'bind',engine})
   sample=null;t=performance.now()
   const {id}=await h.call('/api/jobs',{session,kind:'chat',model,conversation:{},messages:[{role:'user',content:question}]})
   let j
   for(let k=0;k<200;k++){
    j=await h.call('/api/jobs/'+id)
    if(j.state==='done'||j.state==='failed')break
    await h.pause(20)
   }
   assert.equal(j.state,'done',JSON.stringify(j.error))
   assert(!sample.foreign)
   assert.equal(j.result.text,sample.answer)
   if(engine==='official-folded')assert.equal(sample.answer,'青石')
   if(i>=2)data[engine].push({...sample,tokens:j.context.afterTokens})
  }
  const medians=[]
  for(const [id,results] of Object.entries(data)){
   const median=results.sort((a,b)=>a.ms-b.ms)[3]
   medians.push(median.ms)
   console.log(id,'first SSE write median',median.ms.toFixed(2),'ms, estimated',median.tokens,'tokens, fact hits',results.filter(x=>x.answer==='青石').length,'/7')
  }
  assert(medians[1]<medians[0]+50)
 }finally{server.close()}
}).catch(e=>{console.error(e);process.exitCode=1})

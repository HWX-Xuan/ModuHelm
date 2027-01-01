// No browser, clipboard mutation, shell launch or real provider.
const {start}=require('./helper.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path')
const received=[]
const server=http.createServer(async(req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"local"},{"id":"gpt-2"}]}')
 let body='';for await (const chunk of req)body+=chunk
 received.push(JSON.parse(body))
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 for(const choice of [{delta:{content:'ok'}},{delta:{},finish_reason:'stop'}]) res.write('data: '+JSON.stringify({choices:[choice]})+'\n\n')
 res.end('data: [DONE]\n\n')
})
server.listen(0,'127.0.0.1',async()=>{
try{await start(async({base,call,wait,dir,management,token,pause})=>{
 async function post(route,body,expected=200,admin=true){
  const r=await fetch(base+'/api/'+route,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(admin?{'X-ModuHelm-Management':await management()}:{})},body:JSON.stringify(body)})
  const value=await r.json()
  assert.equal(r.status,expected,JSON.stringify(value).slice(0,400))
  return value
 }
 const work=path.join(dir,'workspace'),txt=path.join(work,'样例 1.md'),bin=path.join(work,'b.pdf'),video=path.join(work,'v.mkv'),png=path.join(work,'x.png')
 fs.writeFileSync(txt,'文本 snapshot')
 fs.writeFileSync(bin,Buffer.from([65,0,65]))
 fs.writeFileSync(video,'');fs.truncateSync(video,512*1024+1)
 fs.writeFileSync(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
 const session='relay',prepare=(paths,mode='agent',status)=>post('attachments',{session,mode,paths},status)
 const notification={title:'ModuHelm',summary:'完成',sessionId:session}
 await post('notify',notification,403,false)
 await post('notify',{...notification,sessionId:''},400)
 const unavailable=(await post('notify',notification,400)).error
 assert.match(unavailable.message,/窗口/)
 assert.equal(unavailable.code,'no_ui')
 await post('window',{action:'nativeNotification',payload:notification},400,false)
 await post('attachments',{},403,false)
 await post('local-file',{action:'open',path:txt},403,false)
 for(const p of ['',txt+'.missing','//remote/dir/a',path.join(dir,'token'),work,txt+':test'])await post('local-file',{action:'open',path:p},400)
 await post('local-file',{action:'run',path:txt},400)
 for(const bad of ['','C:relative','//host/share/a',path.join(dir,'token'),txt+':stream',txt+'missing'])await prepare([bad],'chat',400)
 for(const p of [bin,video])assert.match((await prepare([p],'chat',400)).error.message,/Agent/)
 const edge=path.join(work,'edge.py')
 fs.writeFileSync(edge,'x'.repeat(512*1024))
 assert((await prepare([edge],'chat')).items[0].part.text.endsWith('x'.repeat(512*1024)))
 fs.writeFileSync(edge,Buffer.from([0xff,0xfe,0x41]))
 await prepare([edge],'chat',400)
 const {items}=await prepare([video,bin,txt,png])
 assert.equal(items[0].bytes,524289)
 assert.equal(items[0].part.localFile.path,video)
 assert.equal(items[0].ext,'mkv')
 assert.equal(items[3].part.image_url.url,'mh-image:'+items[3].image.id)
 assert.match((await call('/api/images',{session,action:'get',id:items[3].image.id})).data,/^data:image\/png/)
 const {id:model}=await call('/api/models',{name:'Local',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'local'})
 const chat=(await prepare([txt],'chat')).items[0]
 fs.writeFileSync(txt,'changed')
 const done=await wait((await call('/api/jobs',{session,model,kind:'chat',messages:[{role:'user',content:[chat.part]}]})).id)
 assert.equal(done.state,'done',JSON.stringify(done.error))
 assert.equal(received[0].messages[0].role,'user')
 assert.match(received[0].messages.at(-1).content[0].text,/文本 snapshot/)
 assert(!JSON.stringify(received[0]).includes('localFile'))
 const run=await call('/api/harness/runs',{session:'relay-agent',mode:'agent',model,permission:{mode:'directory',directories:[work]},messages:[{role:'user',content:items.slice(0,3).map(i=>i.part)}]})
 let r
 for(let i=0;i<120;i++){r=(await call('/api/harness/runs/'+run.id)).run;if(['failed','done'].includes(r.state))break;await pause(100)}
 assert.equal(r.state,'done',JSON.stringify(r.error))
 assert.match(received.at(-1).messages[0].content,/filename\.ext\]\(C:\/path\//)
 const last=received.at(-1).messages.at(-1).content
 assert.match(last[0].text,/system-reminder.*524289.*v\.mkv/)
 assert(!JSON.stringify(last).includes('localFile'))
 assert(r.events.some(e=>JSON.stringify(e).includes('attachments_ready')&&JSON.stringify(e).includes('b.pdf')))
 // A legacy GPT-2 Agent must not inherit the new file link instruction.
 const legacy=await call('/api/models',{name:'GPT-2',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'gpt-2'})
 const runOnce=async (model,session,options={})=>{
   const start=await call('/api/harness/runs',{session,model,mode:'agent',prompt:'test',permission:{mode:'read'},...options})
   for(let i=0;i<120;i++){
     const {run}=await call('/api/harness/runs/'+start.id)
     if(run.state==='done')return received.at(-1)
     assert.notEqual(run.state,'failed',JSON.stringify(run.error))
     await pause(100)
   }
   assert.fail('run timeout')
 }
 assert(!(await runOnce(legacy.id,'relay-legacy')).messages.some(m=>m.role==='system'))
 const profile={field:'reasoning_effort',levels:[{id:'second',label:'自定义',value:'high'},{id:'first',label:'低',value:'low'}],fast:{field:'fast_mode',value:true}}
 await call('/api/providers',{action:'save',id:'relay',name:'Relay',base:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'fixture-only',models:[{remote:'relay-cloud',reasoningProfile:profile}]})
 const cloud=(await call('/api/state')).models.find(m=>m.remote==='relay-cloud')
 assert.deepEqual(cloud.reasoningProfile,profile)
 const fast=await runOnce(cloud.id,'relay-cloud',{reasoningLevel:'second',fast:true})
 assert.equal(fast.reasoning_effort,'high')
 assert.equal(fast.fast_mode,true)
 assert(!('fast' in fast))
 const standard=await runOnce(cloud.id,'relay-standard',{reasoningLevel:'first',fast:false})
 assert.equal(standard.reasoning_effort,'low')
 assert(!('fast_mode' in standard))
 // Medium #6: preview_write must not be exposed in read mode; it belongs to write toolset.
 const readTools=(standard.tools||[]).map(t=>t.function?.name)
 assert(!readTools.includes('preview_write'),'preview_write must not be in read-mode tools: '+readTools.join(','))
 const toolsMeta=await call('/api/harness/tools')
 assert(!toolsMeta.baseTools.includes('preview_write'),'preview_write not in baseTools')
 assert(toolsMeta.toolsets.find(t=>t.id==='write').tools.includes('preview_write'),'preview_write in write toolset')
 console.log('PASS GPT-2, ordered profiles, read-mode preview_write isolation and explicit Agent Fast mapping')
 console.log('PASS managed attachments, binary/size boundary, image storage, chat snapshot, Agent metadata and wire messages')
})}catch(e){console.error(e);process.exitCode=1}finally{server.close()}
})

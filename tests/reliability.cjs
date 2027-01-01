const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const {start}=require('./helper.cjs')
const tool=(id,name,args)=>({index:+id,id:'tc'+id,type:'function',function:{name,arguments:JSON.stringify(args)}})
const list=i=>tool(i,'list_dir',{path:'.'})
let seen={},cases={}
const server=http.createServer(async(req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"fixture"}]}')
 let text='';for await(const buf of req)text+=buf
 const body=JSON.parse(text),key=body.messages.find(x=>x.role==='user').content,log=(seen[key]??=[])
 log.push(body)
 const n=log.length
 res.setHeader('Content-Type','text/event-stream')
 let calls=cases[key]?.[n-1]
 if(key==='batch'&&n===1)calls=[list(0),list(1)]
 if(key==='failure'&&n===1)calls=[0,1,2,3].map(i=>i===3?list(i):tool(i,'read_file',{path:'missing.txt'}))
 if(key==='frozen'&&n===1)calls=[tool(0,'load_toolset',{name:'write'}),tool(1,'write_file',{path:'no.txt',content:'blocked'})]
 if(key==='long'&&n<=13)calls=[0,1].map(i=>tool(i,'read_file',{path:'fixture.txt',offset:2*n+i,limit:1}))
 if(key==='repeat')calls=[list(0)]
 if(key==='changes'&&n<8){fs.writeFileSync(path.join(work,'fixture.txt'),String(n));calls=[tool(0,'read_file',{path:'fixture.txt'})]}
 if(key==='cancel'){await new Promise(r=>setTimeout(r,350));return res.write('data: {"choices":[{"delta":{"content":"stream"}}]}\n\n')
 }
 const data=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n'
 if(key==='think')return res.end(data({content:'<think>only</think>'})+data({},'stop')+'data: [DONE]')
 if(key==='eof')return res.end(data({content:'end'})+data({},'stop').trimEnd())
 if(key==='huge')return res.end(data({tool_calls:[list(500)]})+data({},'tool_calls'))
 if(key==='timing'){res.write(data({reasoning_content:'思考'}));await new Promise(r=>setTimeout(r,200));res.write(data({content:'answer'}));await new Promise(r=>setTimeout(r,500));return res.end(data({},'stop'))}
 res.end(data(calls?{tool_calls:calls}:{content:'finished'})+data({},calls?'tool_calls':'stop')+'data: [DONE]\n\n')
})
let work
server.listen(0,'127.0.0.1',async()=>{
try{await start(async({dir,call,wait,pause})=>{
 work=path.join(dir,'workspace','test');fs.mkdirSync(work,{recursive:true})
 fs.writeFileSync(path.join(work,'fixture.txt'),Array.from({length:40},(_,i)=>String(i)).join('\n'))
 const model=(await call('/api/models',{name:'Fixture',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
 const runs='/api/harness/runs',send=(prompt,extra={})=>call(runs,{session:prompt,prompt,model,mode:'agent',permission:{mode:'directory',directories:[work]},...extra})
 const get=async id=>(await call(runs+'/'+id)).run
 const until=async(id,check)=>{for(let i=0;i<250;i++){const r=await get(id);if(check(r))return r;await pause(60)}throw Error('timeout '+id)}
 const end=r=>until(r.id,x=>['failed','done','paused','cancelled'].includes(x.state))
 const result=async p=>wait((await call('/api/jobs',{kind:'chat',model,messages:[{role:'user',content:p}]})).id)
 if(process.argv.includes('security')){
  const terminal=args=>[tool(0,'run_terminal',args)]
  const run=(name,steps,full=false)=>{cases[name]=steps;return send(name,{toolsets:['write','terminal'],...(full?{permission:{mode:'full',directories:[work]}}:{})})}
  const tools=r=>r.steps.filter(s=>s.type==='tool')
  const big=path.join(work,'big.txt'),content='验证写入'
  fs.writeFileSync(big,'x'.repeat(2097161))
  const output=tools(await end(await run('diff',[[tool(0,'preview_write',{path:'big.txt',content}),tool(1,'write_file',{path:'big.txt',content})]])))
  assert.equal(output.length,2)
  for(const {output:o} of output){assert.equal(o.oldBytes,2097161);assert.equal(o.diffTruncated,true)}
  assert.equal(output[1].output.sha256,require('node:crypto').createHash('sha256').update(content).digest('hex'))
  assert.equal(output[1].output.verifiedBytes,Buffer.byteLength(content));assert(output[1].output.verified)
  for(const exit of [0,1]){
    const cmd="Write-Output 'PermissionDenied Access is denied 无法连接 connection refused'; exit "+exit
    const r=await end(await run('stdout'+exit,[terminal({command:cmd})]))
    assert.equal(tools(r)[0].output.exitCode,exit);assert(!r.sandboxDenials?.length)
  }
  fs.mkdirSync(path.join(work,'sub'))
  const command="Set-Content -LiteralPath '"+path.join(dir,'denied.txt')+"' -Value blocked; Write-Output 'tail'"
  const escalation={command,escalate_to:'full',reason:'验证目录'}
  const check=await run('cwd',[terminal({command,cwd:'sub'}),terminal(escalation),terminal({...escalation,cwd:'./sub/.'})])
  const retry=await until(check.id,r=>r.state==='waiting_approval')
  const ap=(await call('/api/harness/approvals/'+retry.pendingApproval)).approval
  assert.equal(ap.scope,'terminal:full:set-content')
  assert.equal(tools(retry)[0].output.partialFailure,true)
  assert.equal(tools(retry)[0].output.permissionDenied,true)
  await call('/api/harness/approvals/'+retry.pendingApproval,{decision:'deny'})
  const pending=await until(check.id,r=>(r.state==='waiting_approval'&&r.pendingApproval!==retry.pendingApproval)||r.state==='paused')
  assert.equal(tools(pending)[1].status,'denied')
  assert.equal(pending.state,'waiting_approval')
  await call(runs+'/'+check.id+'/cancel',{});await end(check)
  const direct=await end(await run('direct',[terminal({command:"Write-Output '中文直跑'"})],true))
  assert.match(tools(direct)[0].output.stdout,/中文直跑/)
  for(const cancel of [true,false]){
    const p=path.join(work,'pid'+cancel)
    const job=await run('tree'+cancel,[terminal({command:"$p=Start-Process powershell.exe -ArgumentList '-NoProfile -Command Start-Sleep 60' -WindowStyle Hidden -PassThru; Set-Content -Path '"+p+"' -Value $p.Id; Start-Sleep 50",timeout_ms:cancel?15000:3500})],true)
    let pid
    await until(job.id,()=>{
      try{pid=Number(fs.readFileSync(p,'utf8'));return pid>0}
      catch(e){if(['ENOENT','EBUSY'].includes(e.code))return false;throw e}
    })
    process.kill(pid,0)
    if(cancel)await call(runs+'/'+job.id+'/cancel',{})
    const stopped=await end(job)
    if(cancel)assert.equal(stopped.state,'cancelled');else assert(tools(stopped)[0].output.timedOut)
    await until(job.id,()=>{try{process.kill(pid,0);return false}catch(e){return e.code==='ESRCH'}})
  }
  for(const p of [work,path.join(dir,'sandbox-tmp'),path.join(dir,'direct-tmp')])assert(!fs.readdirSync(p).some(x=>x.endsWith('.ps1')))
  console.log('PASS A1–A5 typed errors, cwd, direct UTF-8, timeout/cancel child cleanup, diff and digest')
  return
 }
 if(process.argv.includes('baseline')){
  await end(await send('fixed',{id:'existing'}))
  await send('fixed',{mode:'preset',id:'ghost'}).catch(()=>{})
  console.log('ghost', (await get('ghost').catch(()=>({}))).state)
  console.log('duplicate',await send('again',{id:'existing'}).then(()=>true,()=>false))
  console.log('builtin',await call('/api/harness/presets',{id:'builtin-general',name:'test'}).then(()=>true,()=>false))
  for(const key of ['failure','frozen','long','batch']){
   let r=await end(await send(key,key==='batch'?{max_tool_calls:1}:{}))
   console.log(key,r.state,r.steps.filter(s=>s.type==='tool').length,r.error?.code)
   if(key==='batch'){await call(runs+'/'+r.id+'/resume',{});r=await end(r);console.log('paired',seen.batch.at(-1).messages.filter(m=>m.role==='tool').length)}
  }
  for(const p of ['think','eof','timing']){const j=await result(p);console.log(p,j.state,j.result?.reasoningMs)}
  return
 }
 const attempts=await Promise.allSettled([send('fixed',{id:'existing'}),send('another',{id:'existing'})])
 assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1)
 const existing=await end({id:'existing'})
 await assert.rejects(send('conflict',{id:'existing'}),/ID/)
 await assert.rejects(send(existing.session,{mode:'preset',id:'ghost'}),/固定/)
 assert(!(await call(runs)).runs.some(r=>r.id==='ghost'))
 assert.deepEqual(await get('existing'),existing)
 await assert.rejects(call('/api/harness/presets',{id:'builtin-general',name:'test'}),/内置/)
 console.log('PASS concurrent creation, fixed mode rollback, immutable builtins')
 if(process.argv.includes('creation'))return
 for(const key of ['batch','failure']){
  let r=await end(await send(key,key==='batch'?{max_tool_calls:1}:{}))
  assert.equal(r.state,'paused')
  assert.equal(r.steps.filter(s=>s.type==='tool').length,key==='batch'?1:3)
  const resumed=await Promise.allSettled([1,2].map(()=>call(runs+'/'+r.id+'/resume',{max_tool_calls:5})))
  assert.equal(resumed.filter(a=>a.status==='fulfilled').length,1)
  r=await end(r);assert.equal(r.state,'done',JSON.stringify(r.error))
  assert.equal(seen[key].length,2)
  const msgs=seen[key][1].messages
  assert.deepEqual(msgs.filter(m=>m.role==='tool').map(m=>m.tool_call_id),msgs.find(m=>m.tool_calls).tool_calls.map(c=>c.id))
 }
 const frozen=await end(await send('frozen'))
 assert.equal(frozen.steps.filter(s=>s.type==='tool')[0].status,'done')
 assert.equal(frozen.steps.filter(s=>s.type==='tool')[1].status,'denied')
 assert(!fs.existsSync(path.join(work,'no.txt')))
 const long=await end(await send('long'));assert.equal(long.state,'done');assert.equal(long.toolCalls,26)
 assert.equal((await end(await send('changes'))).state,'done')
 assert.equal((await end(await send('repeat'))).error.code,'REPEATED_CALLS')
 const run=await send('cancel'),active=await until(run.id,r=>r.activeJob&&r.state==="running")
 await until(run.id,()=>seen.cancel?.length);await call(runs+'/'+run.id+'/cancel',{});assert.equal((await end(run)).state,'cancelled')
 assert.equal((await wait(active.activeJob)).state,'cancelled')
 console.log('PASS batches, parallel resume, permissions, 14 steps / 26 tools, polling, loop detection and cancel')
 if(process.argv.includes('batch'))return
 assert.equal((await result('think')).result.reasoning,'only')
 assert.equal((await result('eof')).state,'done')
 assert.equal((await result('huge')).state,'failed')
 const timed=await result('timing')
 assert(timed.result.reasoningMs>=100&&timed.result.reasoningMs<500)
 assert.equal(timed.result.reasoningEnded-timed.result.reasoningStarted,timed.result.reasoningMs)
 console.log('PASS SSE EOF, thoughts, delta bounds and timing',timed.result.reasoningMs)
})}catch(e){console.error(e);process.exitCode=1}finally{server.close()}})

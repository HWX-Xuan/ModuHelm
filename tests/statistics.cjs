// Synthetic history. Agent jobs refer to the same request as their model step.
const {DatabaseSync}=require('node:sqlite'),path=require('node:path'),assert=require('node:assert/strict')
const {start}=require('./helper.cjs')
function seed(dir){
 const db=new DatabaseSync(path.join(dir,'console.sqlite'))
 db.exec('CREATE TABLE records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id))')
 const add=db.prepare('INSERT INTO records VALUES(?,?,?)')
 const now=Date.now()-2000
 const usage={prompt_tokens:100,completion_tokens:25,cached_tokens:30}
 const conversation={workspace:dir}
 const messages=[{role:'user',content:'NEVER_FORWARD'}]
 const input={kind:'chat',session:'first',messages,title:'论文校对',conversation}
 const row={input,created:now,started:now,ended:now+100,state:'done',context:{capacity:500,reportedInput:100,reserveOutput:50,after:{tools:30}},result:{usage,text:'NEVER_FORWARD'}}
 function insert(bucket,id,data){add.run(bucket,id,JSON.stringify({id,...data}))}
 insert('jobs','chat',row)
 insert('jobs','child',{...row,input:{...input,agentRun:'run'},context:{capacity:500,reportedInput:120,reserveOutput:50}})
 insert('harness_runs','run',{session:'first',mode:'agent',title:'论文校对',conversation,messages,state:'done',created:now+105,started:now+110,ended:now+230,steps:[
  {type:'model',jobId:'child',usage,started:now+110,ended:now+210},
  {type:'tool',name:'NEVER_FORWARD',status:'done',durationMs:70},
  {type:'tool',name:'read_file',status:'denied',durationMs:50}
 ]})
 insert('jobs','foreign',{...row,input:{...input,session:'second',conversation:{workspace:dir+'-other'}}})
 db.close()
}
start(async({base,management,token,dir})=>{
 const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 const id='stats-fixture',sessionId='first'
 async function post(route,req,status=200){
  const res=await fetch(base+'/api/'+route,{headers,method:'POST',body:JSON.stringify(req)})
  const json=await res.json()
  assert.equal(res.status,status,JSON.stringify(json.error))
  assert(!JSON.stringify(json).includes('NEVER_FORWARD'))
  return json
 }
 const api=(action,extra)=>post('plugins',{id,action,...extra})
 const permissions=['statistics.workspace.read','sessions.metadata.read']
 const bundle={manifest:{id,name:'Statistics',version:'1.0.0',schemaVersion:2,permissions,contributions:{web:'index.html'}},files:{'index.html':'ok'}}
 const {digest}=await api('preview',{bundle})
 await api('install',{bundle,digest})
 await api('enable')
 for(const permission of permissions)await api('workspace.grant',{permission,digest,sessionId,workspace:dir})
 const {instance}=await api('activate',{sessionId})
 const stats=async(view,scope='session',status=200)=>(await post('bridge',{schemaVersion:1,method:'mh.statistics.get',instance,params:{scope,view}},status)).result?.data
 const ctx=await stats('session')
 assert.equal(ctx.tokens.total,250)
 assert.equal(ctx.tokens.cacheRate,30)
 assert.equal(ctx.timing.toolMs,120)
 assert.equal(ctx.timing.elapsedMs,220)
 assert.equal(ctx.used,170)
 assert.deepEqual((await stats('timeline')).map(x=>x.delta),[null,20])
 const usage=await stats('usage','workspace')
 assert.equal(usage.reduce((n,x)=>n+(x.tokens||0),0),250)
 const sessions=await stats('sessions','workspace')
 assert.equal(sessions.length,1)
 assert.equal(sessions[0].totalTokens,250)
 await api('binding.set',{instance,sessionId:'second'})
 await stats('sessions','workspace',403)
 await api('workspace.revoke',{permission:permissions[0],sessionId,digest,workspace:dir})
 await stats('session','session',403)
 console.log('PASS mixed chat/agent, timeline, consumption, workspace and stale bridge')
},'--serve',seed)

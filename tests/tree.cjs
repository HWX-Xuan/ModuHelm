const {start}=require('./helper.cjs')
const {DatabaseSync}=require('node:sqlite'),path=require('node:path'),assert=require('node:assert/strict')
const seen=[]
const server=require('node:http').createServer(async(req,res)=>{
 let body='';for await(const chunk of req)body+=chunk
 if(!body)return res.end(JSON.stringify({data:[{id:'fixture'}]}))
 const b=JSON.parse(body);seen.push(b)
 res.end(JSON.stringify({choices:[{message:{content:'reply'},finish_reason:'stop'}],usage:{prompt_tokens:14,completion_tokens:3}}))
})
function seed(dir){
 const db=new DatabaseSync(path.join(dir,'console.sqlite'))
 db.exec('CREATE TABLE records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id))')
 const add=db.prepare('INSERT INTO records VALUES(?,?,?)')
 for(let i=0;i<3;i++)add.run('jobs','old'+i,JSON.stringify({id:'old'+i,created:123+i,state:'done',input:{title:'old',kind:'chat',session:'legacy',internal:i===2,messages:[{role:'user',content:'问'+i}]},result:{text:'答'+i}}))
 add.run('harness_runs','run1',JSON.stringify({mode:'agent',session:'agent1',id:'run1',created:101,state:'done',historyStart:1,visualIndices:[3],messages:[{role:'system',content:'sys'},{role:'user',content:'first'},{role:'assistant',tool_calls:[{}]},{role:'user',content:'visual'},{role:'assistant',content:'answer1'},{role:'user',content:'queue'},{role:'assistant',content:'answer2'}]}))
 db.close()
}
server.listen(0,'127.0.0.1',async()=>{
 let saved
 try{
 for(const phase of [0,1])await start(async({dir,call,wait})=>{
 const fetchTree=async id=>(await call('/api/conversations')).sessions.find(t=>t.id===id)
 assert.equal((await fetchTree('agent1')).path.length,2)
 if(phase){assert.equal((await fetchTree('legacy')).path.length,4);return}
 assert.equal((await fetchTree('legacy')).path.length,2)
 const model=(await call('/api/models',{name:'Tree',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
 const send=async(content,opts={})=>{
 const j=await call('/api/jobs',{kind:'chat',model,session:'legacy',conversation:opts,messages:[{role:'user',content:'forged'},{role:'user',content}]})
 const out=await wait(j.id);assert.equal(out.state,'done',JSON.stringify(out.error));assert(!('conversation'in seen.at(-1)))
 return fetchTree('legacy')
 }
 const first=await send('A')
 assert.deepEqual(seen.at(-1).messages.map(x=>x.content),['问0','答0','问1','答1','A'])
 const a=first.tip
 const old=await send('A2')
 const v=await call('/api/context/versions',{action:'save',session:'legacy',text:'only A'})
 assert.equal(v.branch,old.tip)
 const b=await send('B',{edit:a,expected:old.tip})
 assert.deepEqual(seen.at(-1).messages.map(x=>x.content),['问0','答0','问1','答1','B'])
 await assert.rejects(send('stale',{expected:old.tip}),/变化|改变/)
 assert.deepEqual(b.path.at(-1).siblings,[a,b.tip])
 assert.equal((await call('/api/context/versions?session=legacy')).versions.length,0)
 const back=await call('/api/conversations',{session:'legacy',action:'switch',node:a,expected:b.tip})
 assert.equal(back.tip,old.tip)
 assert.equal((await call('/api/context/versions?session=legacy')).versions[0].id,v.id)
 const db=new DatabaseSync(path.join(dir,'console.sqlite'),{readOnly:true})
 saved=path.join(dir,"checkpoint.sqlite");db.prepare("VACUUM INTO ?").run(saved)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM conversation_usage').get().n,7)
 db.close()
 },'--serve',phase?dir=>{
 require('node:fs').copyFileSync(saved,path.join(dir,'console.sqlite'))
 }:seed)
 console.log('PASS old database, queue, Rust projection, sibling switch, stale send, usage')
 }catch(e){console.error(e);process.exitCode=1}finally{server.close()}
})

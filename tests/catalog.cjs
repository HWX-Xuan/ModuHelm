const {start}=require('./helper.cjs')
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const received=[]
const mock=http.createServer(async(req,res)=>{
 if(!req.url.endsWith('/chat/completions'))return res.writeHead(404).end()
 let b='';for await(const c of req)b+=c
 received.push(JSON.parse(b))
 res.setHeader('Content-Type','application/json')
 res.end(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}]}))
})
mock.listen(0,'127.0.0.1',async()=>{
try{await start(async({call,wait,dir})=>{
 const file=path.join(dir,'cloud.json')
 const list=async()=> (await call('/api/providers')).providers
 const state=async()=> (await call('/api/state')).models.filter(m=>m.cloud)
 const legacy=(await list())[0]
 assert.equal(legacy.preset,'bailian')
 assert.equal((await state())[0].id,'stable')
 const catalog=(await call('/api/providers')).catalog
 for(const p of catalog.filter(x=>x.available)){
   await assert.rejects(call('/api/providers',{action:'save',id:p.id,preset:p.id,base:'https://example.com/v1',useEnv:true}),/环境密钥/)
 }
 const base='http://127.0.0.1:'+mock.address().port+'/v1'
 const saved=await call('/api/providers',{action:'save',id:'sample',name:'Sample',base,apiKey:'fixture-only',models:[{remote:'test',effort:'off',reasoningProfile:{field:'enable_thinking',levels:{off:false,on:true}}}]})
 const m=(await state()).find(x=>x.remote==='test')
 const request=async reasoningLevel=>wait((await call('/api/jobs',{model:m.id,kind:'chat',messages:[{role:'user',content:'test'}],reasoningLevel})).id)
 assert.equal((await request('on')).state,'done')
 assert.equal(received[0].enable_thinking,true)
 assert.equal((await request('off')).state,'done')
 assert.equal(received[1].enable_thinking,false)
 assert.equal((await request('invalid')).state,'failed');assert.equal(received.length,2)
 assert.deepEqual(m.reasoningProfile.levels.map(x=>x.id),['off','on'])
 assert.equal((await wait((await call('/api/jobs',{model:m.id,kind:'chat',messages:[{role:'user',content:'test'}],fast:true})).id)).state,'failed')
 assert.equal(received.length,2)
 const raw=fs.readFileSync(file,'utf8')
 assert(!raw.includes('fixture-only')&&!raw.includes('secret'))
 const reload=()=>call('/api/providers',{action:'reload'})
 fs.writeFileSync(file,'{\n"test":\n}')
 await assert.rejects(reload(),/行.*列/)
 assert.deepEqual((await list()).find(x=>x.id==='sample'),saved)
 await assert.rejects(call('/api/providers',{...saved,action:'save'}),/重新载入/)
 const cfg=JSON.parse(raw), sample=cfg.providers.find(x=>x.id==='sample')
 sample.apiKey='invalid';fs.writeFileSync(file,JSON.stringify(cfg))
 await assert.rejects(reload(),/禁止包含密钥/)
 delete sample.apiKey;sample.name='Edited';fs.writeFileSync(file,JSON.stringify(cfg))
 await reload()
 assert.equal((await state()).find(x=>x.id===m.id).provider,'Edited')
 sample.models[0].reasoningProfile={field:'reasoning_effort',levels:{high:'high',low:'low',medium:'medium'},fast:{field:'service_tier',value:'priority'}}
 sample.models[0].effort='medium'
 fs.writeFileSync(file,JSON.stringify(cfg));await reload()
 assert.deepEqual((await state()).find(x=>x.id===m.id).reasoningProfile.levels.map(x=>x.id),['low','medium','high'])
 assert.equal((await wait((await call('/api/jobs',{model:m.id,kind:'chat',messages:[{role:'user',content:'test'}],fast:true})).id)).state,'done')
 assert.equal(received.at(-1).service_tier,'priority')
 assert.equal(received.at(-1).reasoning_effort,'medium')
 assert(!('fast' in received.at(-1)))
 sample.base=base+'/changed';fs.writeFileSync(file,JSON.stringify(cfg))
 await reload();assert.equal((await list()).find(x=>x.id==='sample').hasKey,false)
 console.log('PASS declarative config, legacy IDs, environment binding, boolean reasoning, validation, atomic reload, changed address')
},'--serve',dir=>{
 const db=new DatabaseSync(path.join(dir,'console.sqlite'))
 db.exec('CREATE TABLE records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id))')
 const add=db.prepare('INSERT INTO records VALUES(?,?,?)')
 add.run('settings','legacy-v023','{"id":"legacy-v023"}')
 add.run('cloud_providers','legacy',JSON.stringify({id:'legacy',name:'Existing',preset:'bailian',base:'https://dashscope.aliyuncs.com/compatible-mode/v1',protocol:'openai-completions',revision:'1',useEnv:true,models:[{remote:'old',effort:'high'}]}))
 add.run('models','stable',JSON.stringify({cloud:true,id:'stable',providerId:'legacy',remote:'old'}))
 db.close()
})}catch(e){console.error(e);process.exitCode=1}finally{mock.close()}
})

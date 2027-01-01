process.env.MODUHELM_PLUGIN_TEST_LOOPBACK='1'
const {start}=require('./helper.cjs')
const assert=require('node:assert/strict')
start(async({base,token,management})=>{
 const id='configurable', headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 const api=async(action,params={},status=200)=>{
  const res=await fetch(base+'/api/plugins',{headers,method:'POST',body:JSON.stringify({id,action,...params})})
  const v=await res.json(); assert.equal(res.status,status,JSON.stringify(v.error));return v
 }
 const fields=[{key:'theme',scope:'instance',title:'Theme',type:'color',default:'#ffffff'},{key:'n',title:'N',type:'slider',min:0,max:10,default:5}]
 const manifest={schemaVersion:2,id,name:'test',version:'1.0.9',permissions:[],settingsSchema:{groups:[{title:'General',fields}]},contributions:{web:'index.html'}}
 const bundle={manifest,files:{'index.html':'Hi'}}
 fields[1].default=100
 await api('preview',{bundle},400)
 fields[1].default=5
 const {digest}=await api('preview',{bundle})
 await api('install',{bundle,digest})
 await api('enable')
 const {instance}=await api('activate',{instanceId:'a'})
 const bridge=async(method,params={})=>(await (await fetch(base+'/api/bridge',{method:'POST',body:JSON.stringify({schemaVersion:1,instance,method,params})})).json()).result
 const abort=new AbortController()
 const stream=await fetch(base+'/api/events',{headers,signal:abort.signal})
 const reader=stream.body.getReader(),decoder=new TextDecoder()
 assert.equal((await bridge('mh.settings.set',{values:{theme:'#abc123',n:9}})).values.n,9)
 const timeout=setTimeout(()=>abort.abort(),5000)
 try{
  let raw=''
  while(!raw.includes('plugin.settings.changed'))raw+=decoder.decode((await reader.read()).value)
  assert(!raw.includes('#abc123'))
 }finally{clearTimeout(timeout);abort.abort()}
 assert.deepEqual((await api('settings.get',{instanceId:'b'})).values,{theme:'#ffffff',n:9})
 await api('settings.set',{values:{theme:'#000000',n:11},instanceId:'a'},400)
 assert.equal((await bridge('mh.settings.get')).values.theme,'#abc123')
 await api('settings.reset',{instanceId:'a',scope:'instance'})
 assert.equal((await bridge('mh.settings.get')).values.theme,'#ffffff')
 let calls=0
 const server=require('node:http').createServer((req,res)=>{
  assert.equal(req.headers.authorization,undefined);assert.equal(req.url,'/update');calls++
  res.end(JSON.stringify({bundle,notes:'new'}))
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
 await api('source.set',{kind:'url',url:'http://127.0.0.1:'+server.address().port+'/update',trusted:true})
 assert.equal(calls,0)
 manifest.version='1.0.10'
 let check=await api('update.check')
 assert(check.available&&check.needsConfirmation)
 const apply=confirm=>api('update.apply',{downloadSha256:check.downloadSha256,digest:check.digest,currentDigest:check.currentDigest,confirm})
 assert((await apply()).needsConfirmation)
 assert.equal((await api('get')).digest,digest)
 await api('trust',{digest,trusted:true})
 let updated=await apply(true)
 assert.equal(updated.manifest.version,'1.0.10')
 assert(!updated.enabled&&!updated.trusted&&!updated.grants.length)
 assert.equal((await api('settings.get')).values.n,9)
 await api('activation.result',{ok:true,digest:check.digest})
 manifest.version='2.0.0';manifest.permissions.push('data.read')
 check=await api('update.check')
 assert.deepEqual((await apply()).added,['data.read'])
 assert.equal((await api('get')).manifest.version,'1.0.10')
 bundle.files['index.html']='changed'
 await api('update.apply',{downloadSha256:check.downloadSha256,digest:check.digest,currentDigest:check.currentDigest,confirm:true},400)
 check=await api('update.check')
 const newer=await apply(true)
 assert.deepEqual(newer.grants,[])
 assert(!newer.trusted&&!newer.enabled)
 assert.equal((await api('activation.result',{ok:false,digest:check.digest})).manifest.version,'1.0.10')
 assert.equal((await api('settings.get')).values.n,9)
 const old=await api('get')
 await api('trust',{digest:old.digest,trusted:true})
 const direct=await api('preview',{bundle})
 assert.deepEqual(direct.added,['data.read'])
 const update={bundle,digest:direct.digest,currentDigest:old.digest}
 await api('update',{...update,confirm:false},400)
 assert.equal((await api('get')).digest,old.digest)
 const result=await api('update',{...update,confirm:true})
 assert(!result.enabled&&!result.trusted&&!result.grants.length)
 await api('grant',{digest:result.digest,permissions:['data.read']})
 await api('trust',{digest:result.digest,trusted:true})
 await api('activation.result',{digest:result.digest,ok:true})
 manifest.version='2.1.0'
 check=await api('update.check')
 await apply(true)
 await api('grant',{digest:check.digest,permissions:['data.read']})
 await api('revoke',{digest:check.digest,permissions:['data.read']})
 const rolled=await api('activation.result',{ok:false,digest:check.digest})
 assert(!rolled.enabled&&!rolled.trusted&&!rolled.grants.length)
 assert.equal(rolled.digest,result.digest)
 await apply(true)
 const manual=await api('rollback')
 assert(!manual.enabled&&!manual.trusted&&!manual.grants.length)
 console.log('PASS settings, privacy, update confirmation, rollback')
 }finally{server.close()}
}).catch(e=>{console.error(e);process.exitCode=1})

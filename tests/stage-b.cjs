// Offline publisher, catalog, feed, directory and restart matrix.
const {boot,home,until}=require('./checkpoint.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {sign,verify}=require('../SDK/publisher.cjs')
const dir=home(),id='signed-review',sessionId='audit-session'
const key=crypto.generateKeyPairSync('ed25519').privateKey
const other=crypto.generateKeyPairSync('ed25519').privateKey
const permissions=['data.read','data.write','sessions.metadata.read','statistics.workspace.read']
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
function build(n,k=key,extra=[],schema={version:'1',rollbackSafe:true},name=id){
 const b={manifest:{schemaVersion:2,id:name,name:'离线校对工具',version:'1.0.'+n,permissions:[...permissions,...extra],dataSchema:schema,contributions:{web:'index.html'}},
 files:{'index.html':'<p>Offline '+n+'</p>','资源.png':{base64:'AAEC'}}}
 return k?sign(b,k):b
}
let artifact
let current=build(0),url,suffix='',stable
const fp=verify(current)
const server=require('node:http').createServer((req,res)=>{
 const body=JSON.stringify(current)
 if(req.url==='/index')return res.end(JSON.stringify({schemaVersion:1,plugins:[{id,name:'Offline',version:current.manifest.version,bundleUrl:url+'/bundle',updateUrl:url+'/feed',sha256:sha(body)}]}))
 res.end((req.url==='/feed'?JSON.stringify({bundle:current,notes:'离线受控源'}):body)+suffix)
})
const pin=v=>({digest:v.digest,fingerprint:fp,trusted:true,confirm:true})
const apply=v=>({digest:v.digest,currentDigest:v.currentDigest,downloadSha256:v.downloadSha256})
const call=(api,name=id)=>(action,params={},status=200)=>api('plugins',{id:action==='remote.install'?undefined:name,action,...params},status)
async function main(){
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 url='http://127.0.0.1:'+server.address().port
 process.env.MODUHELM_PLUGIN_TEST_LOOPBACK='1'
 process.env.MODUHELM_PLUGIN_REGISTRY=url+'/index'
 process.env.MODUHELM_PLUGIN_MIRROR=url+'/index'
 await boot(dir,async({api,base,proc})=>{
  const act=call(api)
  await api('conversations',{action:'meta',op:'read',session:sessionId,workspace:dir,title:'Fixture'})
  const bad=build(0);bad.files['index.html']='modified'
  await act('preview',{bundle:bad},400)
  await act('install',{bundle:bad,digest:'bad'},400)
  await act('get',{},400)
  await act('preview',{bundleText:'{"files":{},"files":{}}'},400)
  const grid=await api('capability/register',require('../SDK/examples/mesh/register.cjs')())
  const job=await api('capability/invoke',{id:grid.id,generation:grid.generation,text:'offline'})
  artifact=await until(async()=>(await api('capability/job',{id:job.id})).result?.artifact)
  const first=await act('remote.preview',{input:id})
  assert.equal(first.publisher.fingerprint,fp)
  const row=await act('remote.install',{previewId:first.previewId,digest:first.digest,confirm:true})
  assert(!row.publisherTrusted&&!row.trusted)
  assert.equal(row.origin.registryUrl,url+'/index')
  const {digest}=row
  await act('publisher.trust',{...pin(row),fingerprint:'0'.repeat(64)},400)
  await act('publisher.trust',pin(row))
  assert(!(await act('get')).trusted)
  await act('enable')
  await act('trust',{digest,trusted:true})
  await act('grant',{digest,permissions:permissions.slice(0,2)})
  for(const permission of permissions.slice(2))await act('workspace.grant',{permission,sessionId,workspace:dir,digest})
  const {instance}=await act('activate')
  const bridge=await fetch(base+'/api/bridge',{method:'POST',body:JSON.stringify({schemaVersion:1,instance,method:'mh.data.set',params:{key:'proof',value:'original'}})})
  assert(bridge.ok)
  await act('revoke',{digest,permissions:['data.write']})
  await act('workspace.revoke',{digest,permission:permissions[2],sessionId,workspace:dir})
  current=build(1)
  const next=await act('update.check')
  assert.equal(next.needsConfirmation,false)
  assert.deepEqual(next.granted,['data.read',permissions[3]])
  suffix=' '
  await act('update.apply',apply(next),400)
  suffix=''
  const direct=await act('update.apply',apply(next))
  assert(direct.trusted&&direct.enabled&&direct.publisherTrusted&&direct.pendingActivation)
  const later=build(2),blocked=await act('preview',{bundle:later})
  await act('update',{bundle:later,...apply(blocked),confirm:true},400)
  assert.deepEqual(direct.grants,['data.read'])
  assert.deepEqual((await act('workspace.permissions',{sessionId})).permissions,[permissions[3]])
  await act('activation.result',{digest:direct.digest,ok:true})
  stable=await act('get')
  console.log('PASS fingerprint, catalog, changed transport bytes, direct, workspace and grant intersection')
  const local=(b,extra={},code)=>act('update',{bundle:b,currentDigest:stable.digest,...extra},code)
  current=build(2,key,['widget.desktop'])
  const v=await act('preview',{bundle:current})
  assert.deepEqual(v.added,['widget.desktop'])
  await local(current,{digest:v.digest},400)
  await local(current,{digest:v.digest,confirm:false},400)
  await local(build(3),{digest:v.digest,confirm:true},400)
  const corrupt=structuredClone(current);corrupt.signature.value='AA=='
  await local(corrupt,{digest:v.digest,confirm:true},400)
  const unsafe=build(2,key,[],{version:'2',rollbackSafe:false})
  const block=await act('preview',{bundle:unsafe})
  assert(block.data.changed&&!block.data.rollbackSafe)
  await local(unsafe,{digest:block.digest,confirm:true},400)
  assert.deepEqual(await act('get'),stable)
  const staged=await local(current,{digest:v.digest,confirm:true})
  assert(!staged.grants.includes('widget.desktop'))
  const back=await act('activation.result',{digest:v.digest,ok:false})
  assert.equal(back.digest,stable.digest)
  assert(!back.trusted&&!back.enabled&&!back.grants.length)
  assert((await act('preview',{bundle:current})).replay)
  await local(current,{digest:v.digest,confirm:true},400)
  console.log('PASS added permission refusal and confirmation, changed snapshot, signature rejection, unsafe migration, activation rollback and replay')
  const devdir=path.join(dir,'development'),dev=call(api,'dev-review')
  fs.mkdirSync(devdir)
  function files(n){
   const b=build(n,key,[],{version:'1',rollbackSafe:true},'dev-review')
   fs.writeFileSync(path.join(devdir,'plugin.json'),JSON.stringify(b.manifest))
   fs.writeFileSync(path.join(devdir,'index.html'),b.files['index.html'])
   const text='text'
   b.files['资源.png']=text
   fs.writeFileSync(path.join(devdir,'资源.png'),text)
   delete b.signature
   fs.writeFileSync(path.join(devdir,'plugin.signature.json'),JSON.stringify(sign(b,key).signature))
  }
  files(0)
  const init=await dev('preview',{directory:devdir})
  await dev('develop',{directory:devdir,digest:init.digest})
  await dev('publisher.trust',pin(init))
  files(1)
  const draft=await dev('reload')
  files(2)
  await dev('update.apply',apply(draft),400)
  const fresh=await dev('update.check')
  assert.equal((await dev('update.apply',apply(fresh))).digest,fresh.digest)
  await dev('activation.result',{digest:fresh.digest,ok:true})
  console.log('PASS signed directory re-read and confirmation binding')
  await act('enable')
  await act('trust',{digest:back.digest,trusted:true})
  await act('grant',{digest:back.digest,permissions:['data.read']})
  current=build(3)
  const ready=await act('remote.preview',{input:id})
  suffix='\n'
  await act('remote.install',{previewId:ready.previewId,digest:ready.digest,confirm:true},400)
  suffix=''
  const commit=await act('remote.preview',{input:id})
  const pending=await act('remote.install',{previewId:commit.previewId,digest:commit.digest,confirm:true})
  assert(pending.pendingActivation&&pending.trusted)
  await act('revoke',{digest:pending.digest,permissions:['data.read']})
  proc.kill()
 })
 await boot(dir,async({api,base})=>{
  const act=call(api)
  assert.equal(sha(fs.readFileSync(path.join(dir,'artifacts',artifact.artifactId))),artifact.sha256)
  const recovered=await act('get')
  assert.equal(recovered.updateState,'recovered')
  assert.equal(recovered.digest,stable.digest)
  assert(!recovered.enabled&&!recovered.trusted&&!recovered.grants.length)
  assert.deepEqual((await act('workspace.permissions',{sessionId})).permissions,[])
  await act('enable')
  await act('grant',{digest:stable.digest,permissions:['data.read']})
  await act('trust',{digest:stable.digest,trusted:true})
  const {instance}=await act('activate')
  const res=await fetch(base+'/api/bridge',{method:'POST',body:JSON.stringify({schemaVersion:1,instance,method:'mh.data.get',params:{key:'proof'}})})
  assert.equal((await res.json()).result.value,'original')
  console.log('PASS interrupted pending activation, restart, preserved plugin data, revoked grants stay absent')
  for(const [n,k] of [[4,other],[5,null]]){
   const old=await act('get')
   current=build(n,k)
   const v=await act('update.check')
   assert(v.needsConfirmation&&v.resetsAuthorization)
   assert((await act('update.apply',apply(v))).needsConfirmation)
   assert.deepEqual(await act('get'),old)
   const row=await act('update.apply',{...apply(v),confirm:true})
   assert(!row.enabled&&!row.trusted&&!row.publisherTrusted&&!row.grants.length)
   await act('activation.result',{digest:row.digest,ok:true})
   if(k){
    await act('publisher.trust',{...pin(row),fingerprint:verify(current)})
    await act('enable')
    await act('trust',{digest:row.digest,trusted:true})
   }
  }
  await act('rollback')
 })
 await boot(dir,async({api})=>{
  assert.equal(sha(fs.readFileSync(path.join(dir,'artifacts',artifact.artifactId))),artifact.sha256)
  const row=await call(api)('get')
  assert.equal(row.manifest.version,'1.0.4')
  assert(!row.trusted&&!row.enabled&&!row.publisherTrusted&&!row.grants.length)
  console.log('PASS changed signer, unsigned manual replacement, restart after rollback')
 })
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close())

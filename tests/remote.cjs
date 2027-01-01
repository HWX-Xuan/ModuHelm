process.env.MODUHELM_PLUGIN_TEST_LOOPBACK='1'
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path')
const manifest={id:'network',name:'Network',version:'1.0.0',permissions:[],schemaVersion:2,contributions:{web:'index.html'}}
const bundle={manifest,files:{'index.html':'one'}}
const hash=()=>crypto.createHash('sha256').update(JSON.stringify(bundle)).digest('hex')
let calls=0,broken=false,url
const server=http.createServer((req,res)=>{
 calls++
 if(['/main','/mirror','/custom'].includes(req.url)){
  return res.end(JSON.stringify({schemaVersion:1,plugins:[{id:manifest.id,name:manifest.name,version:manifest.version,bundleUrl:url+'/bundle',updateUrl:url+'/feed',official:true,sha256:broken?'f'.repeat(64):hash()}]}))
 }
 if(req.url==='/missing'){res.writeHead(404);return res.end()}
 if(req.url==='/redirect'){res.writeHead(302,{location:'/bundle'});return res.end()}
 if(req.url==='/feed')return res.end(JSON.stringify({bundle,notes:'Updated'}))
 res.end(JSON.stringify(bundle))
})
server.listen(0,'127.0.0.1',async()=>{
 url='http://127.0.0.1:'+server.address().port
 process.env.MODUHELM_PLUGIN_REGISTRY=url+'/main'
 process.env.MODUHELM_PLUGIN_MIRROR=url+'/mirror'
 try{await require('./helper.cjs').start(async({token,management,base,dir})=>{
 const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 async function api(action,params={},status=200){
  const res=await fetch(base+'/api/plugins',{method:'POST',headers,body:JSON.stringify({action,...params})})
  const out=await res.json()
  assert.equal(res.status,status,JSON.stringify(out.error));return out
 }
 const input=url+'/bundle'
 await api('remote.preview',{input:url+'/redirect'},400)
 await api('remote.preview',{input,sha256:'0'.repeat(64)},400)
 const {previewId,digest}=await api('remote.preview',{input,sha256:hash()})
 assert.match(digest,/^[a-f0-9]{64}$/)
 const install={previewId,digest,confirm:true}
 const before=calls
 manifest.version='1.0.1'
 await api('remote.install',{...install,input},400)
 const row=await api('remote.install',install)
 assert.equal(calls,before)
 assert.equal(row.manifest.version,'1.0.0')
 assert(!row.enabled&&!row.trusted)
 await api('remote.install',install,400)
 const id=manifest.id
 const check=await api('update.check',{id})
 const update=await api('update.apply',{id,downloadSha256:check.downloadSha256,digest:check.digest,currentDigest:check.currentDigest,confirm:true})
 assert.equal(update.manifest.version,'1.0.1')
 assert.equal((await api('rollback',{id})).manifest.version,'1.0.0')
 await api('uninstall',{id})
 const folder=path.join(dir,'source')
 fs.mkdirSync(folder)
 fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify(manifest))
 fs.writeFileSync(path.join(folder,'index.html'),'hey')
 const local=await api('remote.preview',{input:folder})
 fs.writeFileSync(path.join(folder,'index.html'),'other')
 await api('remote.install',{previewId:local.previewId,digest:local.digest,confirm:true},400)
 const config=await api('catalog.sources')
 assert.equal(config.selected,'official')
 const list=await api('catalog.list')
 assert.equal(list.plugins[0].official,true)
 await api('catalog.set',{sourceId:'mirror'})
 assert.equal((await api('catalog.list')).registryUrl,url+'/mirror')
 const mirrored=await api('remote.preview',{input:id})
 assert(mirrored.verified)
 assert.equal(mirrored.origin.sourceId,'mirror')
 assert.equal(mirrored.origin.bundleUrl,url+'/bundle')
 broken=true
 assert.match((await api('remote.preview',{input:id},400)).error.message,/SHA-256/)
 broken=false
 await api('catalog.set',{sourceId:'third',url:url+'/custom'})
 assert.equal((await api('catalog.list')).plugins[0].official,false)
 await api('catalog.set',{sourceId:'offline',url:url+'/missing'})
 assert.equal((await api('catalog.list')).code,'CATALOG_OFFLINE')
 await api('catalog.set',{sourceId:'official',url:url+'/custom'},400)
 await api('catalog.set',{sourceId:'official'})
 const entry=await api('remote.preview',{input:id,sha256:hash()})
 assert(entry.verified)
 const installed=await api('remote.install',{previewId:entry.previewId,digest:entry.digest,confirm:true})
 assert.equal(installed.origin.updateUrl,url+'/feed')
 assert.equal(installed.origin.sourceId,'official')
 assert(!installed.trusted)
 manifest.version='1.1.0'
 const next=await api('update.check',{id})
 assert(next.available)
 await api('update.apply',{id,currentDigest:next.currentDigest,downloadSha256:next.downloadSha256,digest:next.digest,confirm:true})
 assert.equal((await api('rollback',{id})).manifest.version,'1.0.1')
 console.log('PASS remote, catalog, mirror, offline, origin and rollback')
 })}finally{server.close()}
})

const {boot,home,until}=require('./checkpoint.cjs')
const {sign,verify}=require('../SDK/publisher.cjs')
const assert=require('node:assert/strict'),crypto=require('node:crypto')
const key=crypto.generateKeyPairSync('ed25519').privateKey,id='offline-proof'
const fixture=(version,permissions)=>sign({manifest:{schemaVersion:2,id,name:'离线文稿校对',version,permissions,contributions:{web:'index.html'}},files:{'index.html':'<p>Offline</p>'}},key)
let bundle=fixture('1.0.0',['data.read']),url
const server=require('node:http').createServer((req,res)=>{
 const raw=JSON.stringify(bundle)
 if(req.url==='/index')return res.end(JSON.stringify({schemaVersion:1,plugins:[{id,name:bundle.manifest.name,version:bundle.manifest.version,bundleUrl:url+'/bundle',sha256:crypto.createHash('sha256').update(raw).digest('hex')}]}))
 res.end(raw)
})
async function main(){
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 url='http://127.0.0.1:'+server.address().port
 process.env.MODUHELM_PLUGIN_TEST_LOOPBACK='1'
 process.env.MODUHELM_PLUGIN_REGISTRY=url+'/index'
 process.env.MODUHELM_PLUGIN_MIRROR=url+'/index'
 await boot(home(),async({api,native})=>{
  const act=(action,extra)=>api('plugins',{action,id,...extra})
  const {digest,previewId}=await act('remote.preview',{input:id})
  await api('plugins',{action:'remote.install',digest,previewId,confirm:true})
  await act('grant',{digest,permissions:['data.read']})
  await act('trust',{digest,trusted:true})
  await act('enable')
  const p=await native(),w=p.locator('[data-win=plugins]')
  const click=a=>w.locator('[data-a="'+a+'"]').click()
  const shot=(name,el=w)=>el.screenshot({animations:'disabled',scale:'css',path:'artifacts/bf-'+name+'.png'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  try{
   await p.locator('#top [data-a="tool:plugins"]').click()
   await click('extSelect:'+id)
   await click('extDetailTab:updates')
   await w.locator('#extFingerprint').waitFor()
   await w.locator('#extFingerprint').evaluate(el=>el.scrollIntoView({block:'center'}))
   await shot('verify')
   await w.locator('#extFingerprint').fill('f'.repeat(64))
   await click('extPublisher:'+id)
   assert(!(await act('get')).publisherTrusted)
   await w.locator('#extFingerprint').fill(verify(bundle))
   await click('extPublisher:'+id)
   await until(async()=>(await act('get')).publisherTrusted)
   await w.locator('#extFingerprint').waitFor({state:'detached'})
   bundle=fixture('1.1.0',['data.read','data.write'])
   await click('extCheckUpdate:'+id)
   await w.locator('.extReview').waitFor()
   await w.locator('[data-a^="extApplyUpdate"]').scrollIntoViewIfNeeded()
   assert.match(await w.locator('.extReview').innerText(),/data.write/)
   await shot('confirm')
   await w.locator('.extReview').evaluate(el=>el.scrollIntoView({block:'start'}))
   await shot('added')
   await click('extRejectUpdate:'+id)
   assert.equal((await act('get')).digest,digest)
   await click('extCheckUpdate:'+id)
   await click('extApplyUpdate:'+id)
   const changed=await until(async()=>{const v=await act('get');return v.digest!==digest&&v})
   assert.deepEqual(changed.grants,['data.read'])
   assert(changed.trusted&&changed.enabled&&changed.pendingActivation)
   await click('extDetailTab:updates')
   await w.getByText(/待激活验证/).first().waitFor()
   await click('extOpenDock:'+id)
   await until(async()=>(await act('get')).updateState==='active')
   const broken=fixture('1.2.0',['data.read','data.write'])
   delete broken.signature
   broken.files['index.html']='<script>throw Error("test initialization failure")</script>'
   bundle=sign(broken,key)
   const next=await act('update.check')
   await act('update.apply',{currentDigest:next.currentDigest,digest:next.digest,downloadSha256:next.downloadSha256})
   const back=await until(async()=>{const v=await act('get');return v.updateState==='rolledBack'&&v})
   assert.equal(back.digest,changed.digest)
   assert(!back.enabled&&!back.trusted&&!back.grants.length)
   assert.deepEqual(errors.filter(e=>!e.includes('test initialization failure')),[])
   console.log('PASS WebView2 fingerprint, refusal, confirmation without auto-grant, activation success and script failure rollback')
  }catch(e){await shot('verify-failure',p);console.error(errors);throw e}
 },['--test-window'])
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close())

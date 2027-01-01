// Native registration, cancellation and independent management surface.
const {boot,home,until}=require('./checkpoint.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs')
const binary=fs.readFileSync(process.env.BIN)
for(const file of ['desk','index']){
 const page=fs.readFileSync('dist/'+file+'.html')
 assert(binary.indexOf(page)>=0 && binary.indexOf(page)===binary.lastIndexOf(page))
}
boot(home(),async({api,native,base})=>{
 const p=await native()
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 const classic=await (await fetch(base+'/classic')).text()
 assert.match(classic,/<title>ModuHelm<\/title>/)
 const shot=(name,element)=>element.screenshot({animations:'disabled',path:'artifacts/prep-'+name+'.png'})
 const cap=require('../SDK/examples/mesh/register.cjs')()
 const harness={provider:require('../SDK/examples/harness/provider.v1.json'),script:require.resolve('../SDK/examples/harness/adapter.cjs'),executable:process.execPath,trustNative:true}
 const state=async()=>(await api('recovery',{action:'state'})).bindings
 await p.locator('#foot [data-a=settings]').click()
 const {version}=require('../package.json')
 assert.equal((await api('state')).version,version)
 assert.equal((await api('sdk')).appVersion,version)
 assert.equal((await api('capabilities')).version,3)
 await p.locator('[data-a="settingTab:7"]').click()
 assert((await p.locator('.about6').innerText()).includes('v'+version))
 await shot('version',p.locator('.about6'))
 await p.locator('[data-a="settingTab:0"]').click()
 const mask=p.locator('[data-win=settings] .paneConfirm')
 async function review(spec){
  const choose=p.waitForEvent('filechooser')
  await p.locator('[data-a=nativeRegister]').click()
  await (await choose).setFiles({name:'registration.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(spec))})
  await mask.waitFor()
  assert.match(await mask.innerText(),/无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）/)
  assert.equal(await mask.locator('button:focus').innerText(),'取消')
 }
 for(const [type,spec] of [['capabilities',cap],['harness',harness]]){
  await review(spec)
  await mask.locator('section').screenshot({animations:'disabled',maskColor:'#384250',mask:[mask.locator('.verifyList p:nth-child(n+4)')],path:'artifacts/prep-trust-'+type+'.png'})
  await p.keyboard.press('Escape')
  await mask.waitFor({state:'hidden'})
  assert.equal((await state())[type].length,0)
  await review(spec)
  await mask.locator('.danger').click()
  await until(async()=>(await state())[type][0]?.active)
 }
 const {id,generation}=(await state()).harness[0]
 await api('harness/providers',{action:'bind',id,generation,session:'demo'})
 await p.locator('[data-a=hostRecovery]').click()
 await p.locator('#bindings').getByText('会话 demo').waitFor()
 assert.match(await p.locator('#overview').innerText(),/local-grid/)
 await shot('bindings',p.locator('#overview'))
 const keep=p.locator('section:has(#export)')
 assert.match(await keep.innerText(),/明文会话全文与产物副本/)
 await shot('export',keep)
 p.on('dialog',d=>d.accept())
 await p.locator('#bindings').getByText('恢复官方').click()
 await until(async()=>!(await state()).harness[0].sessions.length)
 await p.locator('#bindings').getByText('会话 demo').waitFor({state:'hidden'})
 for(const type of ['harness','capabilities']){
  await p.locator('#bindings').getByText('停用').last().click()
  await until(async()=>!(await state())[type].length)
  await p.locator('#bindings').getByText('停用').nth(type==='harness'?1:0).waitFor({state:'hidden'})
 }
 assert.deepEqual(errors,[])
 console.log('PASS single assets, classic, native registration, cancel, bindings, default, disable, plaintext export')
},['--test-window']).catch(e=>{console.error(e);process.exitCode=1})

// Run with NATIVE_TEST=1 to exercise a hidden WebView2, isolated from user data.
const { start }=require('./helper.cjs')
const { chromium }=require('playwright')
const path=require('node:path')
const assert=require('node:assert/strict')
const native=!!process.env.NATIVE_TEST
const port=23000+Math.floor(Math.random()*5000)
if(native)process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-address=127.0.0.1 --remote-debugging-port='+port
start(async({base,call,dir,token,pause,management})=>{
 if(native)for(let i=0;i<60&&!(await call('/api/status')).ui;i++)await pause(250)
 const b=native?await chromium.connectOverCDP('http://127.0.0.1:'+port):await chromium.launch()
 try{
 const p=native?b.contexts()[0].pages().find(t=>t.url().startsWith(base)):await b.newPage({viewport:{width:1550,height:925}})
 const errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 p.setDefaultTimeout(4000)
 if(!native)await p.addInitScript(k=>window.__mhAdmin=Promise.resolve(k),await management())
 if(!native)await p.goto(base+'/#'+token)
 const el=(a,root=p)=>root.locator('[data-a="'+a+'"]:visible').first()
 const act=async(a,root)=>el(a,root).click()
 const win=k=>p.locator('[data-win="'+k+'"]')
 const dismiss=k=>act('winX',win(k))
 const shot=f=>p.screenshot({path:path.join(dir,f+'.png'),animations:'disabled'})
 try{
 await p.waitForSelector('.module.session')
 if(native)await el('native:hide').locator('svg').waitFor()
 assert.equal(await p.locator('.module.params').count(),0)
 const draft=p.locator('.session #draft').first()
 await draft.fill('保留草稿')
 await el('newpane').click({modifiers:['Control']})
 await pause(160)
 assert.equal(await p.locator('.dv-tab').filter({hasText:/^新建聊天会话/}).count(),2)
 await p.keyboard.press('Control+w')
 await pause(270)
 assert.equal(await draft.innerText(),'保留草稿')
 console.log('PASS: default, Ctrl+click and Ctrl+W')
 const sid=await draft.evaluate(e=>e.closest('.module.session').dataset.panel)
 await act('harnessInfo:context|'+sid)
 const inspector=p.locator('.module.context')
 await inspector.locator('.ctxUsageHead').waitFor()
 assert.equal(await inspector.locator('[data-binding]').inputValue(),sid)
 assert.equal(await inspector.locator('.ctxMeter').count(),0,'no fake capacity before a request')
 if(native){
  const childPromise=p.context().waitForEvent('page',{timeout:10000})
  await inspector.locator('[data-a^="out:"]').click()
  const child=await childPromise
  child.on('pageerror',e=>errors.push(e.message))
  const detached=child.locator('#childpanel .module.context')
  await detached.locator('.ctxUsageHead').waitFor({timeout:10000})
  assert.equal(await detached.locator('[data-binding]').inputValue(),sid)
  const closed=child.waitForEvent('close',{timeout:8000})
  await child.locator('#childhost .titlebar [data-a^="back:"]').first().click()
  await closed
  await inspector.waitFor()
  assert.equal(await inspector.locator('[data-binding]').inputValue(),sid)
  console.log('PASS: native context pop-out and reattachment')
 }
 await inspector.locator('[data-a^="closeInspector:"]').click()
 await inspector.waitFor({state:'detached'})
 assert.equal(await draft.innerText(),'保留草稿')
 await act('settings')
 await el('winX',win('settings')).locator('svg').waitFor()
 const header=win('settings').locator('.titlebar').first(), r=await header.boundingBox()
 await p.mouse.move(r.x+100,r.y+14);await p.mouse.down()
 await p.mouse.move(r.x+162,r.y+48,{steps:12});await p.mouse.up()
 assert((await header.boundingBox()).x>r.x+45,'floating window did not move')
 await act('tool:settings')
 await win('settings').getByText('保存设置').waitFor()
 await shot('paths')
 const before=await call('/api/state')
 if(before.localServers.length){
  await win('settings').getByRole('button',{name:'扫描本机候选'}).click()
  const pick=win('settings').getByRole('button',{name:'选用并保存'}).first()
  await pick.waitFor()
  const n0=before.engines.length
  await pick.click()
  for(let n=0;n<30&&(await call('/api/state')).engines.length<=n0;n++)await pause(100)
  const after=await call('/api/state')
  assert.equal(after.engines.length,n0+1)
  assert.equal(after.engines.some(e=>e.available),true)
  assert.equal(after.config.server,undefined,'legacy config.server is gone')
 }
 await dismiss('settings')
 await act('tool:dock')
 await win('dock').getByText('添加模型').waitFor()
 await shot('hub')
 const m=(await call('/api/state')).models.find(m=>m.id==='qwen9')
 if(m&&!m.online){
  assert(m.quant.includes('Q6_K')||m.quant==='未知')
  await win('dock').locator('[data-model="0"]').click({button:'right'})
  assert(await el('off:0').isDisabled())
  await p.keyboard.press('Escape')
 }
 if(m&&!m.online){
  await act('load:0',win('dock'))
  await win('load-0').waitFor()
  await dismiss('load-0')
 }
 await dismiss('dock')
 await draft.evaluate(async el=>{
  const dt=new DataTransfer()
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=12
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
  dt.items.add(new File([png],'image.png',{type:'image/png'}))
  el.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}))
 })
 const pill=draft.locator('.inlineAttachPill.isImage')
 await pill.hover()
 await p.waitForFunction(()=>document.querySelector('.pillFloatPreview img')?.naturalWidth===12)
 await pill.locator('.pillRemove').click()
 await pill.waitFor({state:'detached'})
 for(const k of ['bench','voices','synth','asr','jobs']){
  if(k==='bench'){await act('right');await p.locator('.module.params .paramsPerf [data-a="tool:bench"]:visible').click()}
  else if(k==='jobs'){await act('tasks');await act('tool:jobs')}
  else{
   await act('newpane');await act('newmode:'+({voices:3,synth:1,asr:2}[k]))
   await act('tool:'+k)
  }
  await win(k).locator('.workTool .box,.workTool .tabs').first().waitFor()
  assert.equal(new URL(p.url()).pathname,'/')
  if(k==='voices')await shot('voices')
  await dismiss(k)
  if(k==='bench'){await act('right');await pause(150)}
 }
 console.log('PASS: draggable window, new tools and model menu')
 await act('views');await act('preset:0');await pause(350)
 await act('right')
  await p.locator('.module.params [data-a^="duplicate:"]').first().click()
 // In a narrow window copies are extra tabs in the same group instead of squeezed columns.
 assert.equal(await p.locator('.dv-tab').filter({hasText:/^参数/}).count(),2)
 await act('duplicate:library')
 assert.equal(await p.locator('.dv-tab').filter({hasText:/^会话记录/}).count(),2)
 await act('views');await act('preset:0');await pause(300)
 if(m&&!m.online){
  await act('load:0')
  await p.getByText('加载模型　Ctrl + Enter').first().waitFor()
  await p.locator('#advanced').check()
  await p.locator('[data-opt=cacheK]').waitFor()
  await shot('load')
  await p.locator('.sheet7 [data-a=winX]').click()
 }
 const tab=p.locator('.dv-tab').filter({hasText:'会话记录'}).first()
 const from=await tab.boundingBox(),to=await p.locator('.module.session').boundingBox()
 await p.mouse.move(from.x+24,from.y+15);await p.mouse.down()
 await p.mouse.move(to.x+to.width-25,to.y+to.height/2,{steps:22})
 await p.mouse.move(to.x+to.width-23,to.y+to.height/2)
 await pause(180);await p.mouse.up();await pause(300)
 assert((await p.locator('.module.library').boundingBox()).x>to.x,'Dockview tab drag failed')
 console.log('PASS: multiple bound tools and Dockview drag')
 await act('views');await act('preset:3');await pause(800)
 await shot('monitor')
 assert.equal(await draft.count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS:',native?'WebView2':'Chromium',path.basename(dir))
 }catch(e){await shot('error');console.log(dir);throw e}
 }finally{await b.close()}
},native?'--background':'--serve')

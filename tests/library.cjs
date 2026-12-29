const {start}=require('./helper.cjs')
const {chromium}=require('playwright')
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs')
const evidence='artifacts/core-upgrade/'+(process.argv.includes('--native')?'native':'chrome')
fs.mkdirSync(evidence,{recursive:true})
const native=process.argv.includes('--native')
const path=require('node:path')
const cp=require('node:child_process')
const key='fixture-only-'+Date.now(),seen=[],errors=[]

const server=http.createServer(async(req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"library"}]}')
 let raw='';for await(const x of req)raw+=x
 const b=JSON.parse(raw);seen.push(b)
 const content='下面是本轮记录。\n\n'+Array.from({length:8},(_,i)=>'- 第 '+(i+1)+' 项，检查会话中的记录与窗口显示是否一致。').join('\n')
 res.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:300,completion_tokens:200}}))
})
server.listen(0,'127.0.0.1',async()=>{
 if(native)process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0'
 try{await start(async({call,wait,base,token, management,pause,dir})=>{
 const url='http://127.0.0.1:'+server.address().port+'/v1'
 let browser,p
 if(native){
  const portFile=path.join(dir,'webview','EBWebView','DevToolsActivePort')
  for(let i=0;i<150&&!fs.existsSync(portFile);i++)await pause(100)
  const dbg=Number(fs.readFileSync(portFile,'utf8').split('\n')[0])
  browser=await chromium.connectOverCDP('http://127.0.0.1:'+dbg)
  for(let i=0;i<100&&!p;i++){p=browser.contexts()[0]?.pages().find(x=>x.url().startsWith(base+'/'));if(!p)await pause(100)}
  assert(p,'native viewer')
 }else{
  browser=await chromium.launch()
  p=await browser.newPage({viewport:{width:1450,height:925}})
 }
 p.setDefaultTimeout(9000)
 p.on('pageerror',e=>errors.push(e.message))
 p.on('dialog',d=>{errors.push('unexpected dialog '+d.type());d.dismiss()})

 try{
 const session='library-fixture'
 const model=(await call('/api/models',{name:'演示模型',base:url,remote:'library'})).id
 for(let i=1;i<=5;i++){
  const j=await wait((await call('/api/jobs',{kind:'chat',session,model,title:'长对话定位验证',messages:[{role:'user',content:'这是第 '+i+' 轮测试。'}],conversation:{}})).id)
  assert.equal(j.state,'done')
 }
 assert.equal(seen.at(-1).messages.length,9)
 if(!native)await p.addInitScript(k=>{window.__mhAdmin=Promise.resolve(k)},await management())
 await p.goto(base+'/#'+token)
 const row=p.locator('.record[data-id="library-fixture"]').first(),filter=p.locator('[data-a=filterRows]').first()
 const shot=async n=>{await pause(300);await p.screenshot({path:evidence+'/'+n+'.png'})}
 await row.locator('button').first().click()
 const sess=p.locator('.module.session[data-panel="library-fixture"]')
 const rail=sess.locator('.turnRail')
 await rail.waitFor()
 await sess.locator('.modelbtn').filter({hasText:'演示模型'}).waitFor()
 assert.equal(await rail.locator('button').count(),5)
 await rail.locator('button').nth(1).click()
 assert(await sess.locator('.scroll').evaluate(el=>el.scrollTop>0&&el.scrollTop<el.scrollHeight-el.clientHeight))
 await row.hover();await shot('rail-hover')
 await row.locator('[data-a^="meta:pin"]').click()
 await p.locator('.record.pinned').first().waitFor()
 const menu=async()=>{await row.hover();await row.locator('[data-a^=rowmenu]').click();await p.locator('.quickBox.row').waitFor()}
 await menu()
 await p.getByText('打开方式',{exact:true}).click()
 await p.getByText('在应用中打开',{exact:true}).click()
 await shot('library-more')
 await p.locator('.quickBox [data-a^="meta:unread"]').click()
 await p.locator('.record.unread').first().waitFor()
 await row.locator('button').first().click()
 await p.locator('.record.unread').waitFor({state:'hidden'})
 await row.hover();await row.locator('[data-a^="meta:archive"]').click()
 await row.waitFor({state:'hidden'})
 await filter.click();await shot('filters')
 await p.locator('[data-a^="sortRows:filter|archive"]').click()
 await row.waitFor()
 await menu()
 await p.locator('[data-a^=removeConversation]').click()
 const confirm=p.locator('.paneConfirm')
 await confirm.waitFor();assert.equal(await confirm.locator(':focus').innerText(),'取消')
 await shot('confirm-delete')
 await confirm.locator('button').first().click()
 await row.hover();await row.locator('[data-a^="meta:restore"]').click()
 await row.waitFor({state:'hidden'});await filter.click()
 await p.locator('[data-a^="sortRows:filter|active"]').click()
 await row.waitFor()
 await p.locator('#top [data-a=newpane]').first().click()
 await p.locator('[data-a="place:right"]').first().click()
 await p.locator('[data-a="newmode:0"]').first().click()
 await p.waitForFunction(()=>document.querySelectorAll('.module.session').length>=2)
 await pause(500)
 if(await sess.evaluate(el=>el.clientWidth>=640)){
 const cdp=await p.context().newCDPSession(p)
 await cdp.send('Emulation.setDeviceMetricsOverride',{width:1100,height:760,deviceScaleFactor:1,mobile:false})
 }
 await rail.waitFor({state:'hidden'})
 assert(await row.isVisible())
 assert(await sess.evaluate(el=>el.clientWidth<640))
 await shot('narrow-dock')
 const tree=(await call('/api/conversations')).sessions.find(t=>t.id===session)
 assert(tree.pinnedAt&&!tree.archivedAt&&!tree.manualUnread)
 await assert.rejects(call('/api/conversations',{action:'open',session,app:'invalid'}))
 await assert.rejects(call('/api/conversations',{action:'delete',session}))
 await call('/api/conversations',{action:'delete',session,expected:tree.tip,confirm:true})
 assert.equal((await call('/api/jobs')).filter(j=>j.input.session===session).length,0)
 await row.waitFor({state:'hidden'})
 assert.deepEqual(errors,[])
 console.log(native?'WebView2':'Chromium','PASS library, five turns, rail, metadata, filters, menu, deletion, narrow Dockview')
 }catch(e){console.log(errors,(await p.locator('body').innerText()).slice(-400));await p.screenshot({path:evidence+'/failure-lib.png'});throw e}
 finally{await browser.close()}
 },native?'--test-window':'--serve')}catch(e){console.error(e);process.exitCode=1}finally{server.close()}
})

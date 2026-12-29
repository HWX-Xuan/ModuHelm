const {chromium}=require('playwright'),assert=require('node:assert')
;(async()=>{
const b=await chromium.launch({headless:true})
try{
const p=await b.newPage({viewport:{width:1480,height:1030}})
p.setDefaultTimeout(3500)
let errors=[]
p.on('pageerror',e=>{console.log(e);errors.push(e.message)})
p.on('console',m=>{if(m.type()==='error')console.log(m.text())})
p.on('request',req=>{if(req.url().startsWith('http'))errors.push(req.url())})
await p.goto(require('url').pathToFileURL(require('path').resolve('index.html')).href)
const shot=(name)=>p.screenshot({path:name+'.png'})
const click=s=>p.locator(s).first().click(),act=a=>click('[data-do="'+a+'"]'),go=async id=>{await p.evaluate(id=>{location.hash=id;render()},id)}
assert(!/beforeItems|compareGrid|修改前后对比|Compare-|#review/.test(await p.content()))
await shot('preview')
console.log(await p.evaluate(()=>[pages.length,all.length,all.map(e=>e.id)]))
for(const w of [1480,1040,780,390,340]){
await p.setViewportSize({width:w,height:920})
for(const id of await p.evaluate(()=>pages.map(p=>p.id))){
await go(id)
let result=await p.evaluate(()=>[...document.querySelectorAll('body,.stage,.preview,.box,button:not([hidden]),.sheet,.notes,.stack,.row,.pair')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2&&!e.classList.contains('center')).map(e=>[e.className,e.scrollWidth-e.clientWidth,e.textContent.slice(0,25)]))
assert.deepStrictEqual(result,[],w+' '+id+' '+JSON.stringify(result))
assert.equal(await p.locator('.example').count(),await p.evaluate(()=>current.items.length))
}
}
await p.setViewportSize({width:1370,height:950})
await go('contexts');await shot('contexts')
await p.selectOption('#themes select','云白');await go('forms');await p.locator('#themes select').first().evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.finish()));await shot('light')
await act('switch');assert(await p.locator('#Choice input').first().isDisabled())
await p.selectOption('#themes select','深灰');await go('buttons');await act('delete');await p.keyboard.press('Escape')
await act('source');await click('#dlg [data-do=src]:nth-child(2)');assert((await p.locator('#dlg pre').innerText()).includes('.mh'));await p.keyboard.press('Escape')
await act('settings');await act('apply');await p.waitForSelector('#dlg',{state:'hidden'})
await p.fill('#query','上下文管理');await click('#nav a[href="#ContextPanel"]');await p.waitForSelector('#ContextPanel')
await act('dock');await act('budget');await p.fill('#budgetval','4096');await act('setbudget');assert((await p.locator('[data-limit]').innerText()).includes('4,096'))
await go('windows');await act('float');await p.fill('#dlg input[type=number]','1.2');await p.keyboard.press('Escape');await p.waitForSelector('#Panel input[type=number]');assert.equal(await p.inputValue('#Panel input[type=number]'),'1.2')
await go('chat');await act('stretch');await shot('chat');await act('stretch');await p.fill('textarea','示例草稿');await p.keyboard.press('Enter');assert.equal(await p.innerText('[data-sent]'),'示例草稿')
await act('model');await p.fill('#mf','tiny');await click('#bubble [data-do=choose]:visible');assert((await p.locator('.center').innerText()).includes('Tiny'))
assert(!await p.locator('#SessionBar .label').count())
await act('latest');await p.waitForFunction(()=>document.querySelector('.miniFeed').scrollTop>0)
await go('agent');await act('permission')
assert(await p.isVisible('#bubble [data-choice="2"] svg.lucide-shield-alert'))
await p.keyboard.press('ArrowUp');await p.keyboard.press('Enter')
assert.match(await p.innerText('[data-do=permission]'),/工作区内修改/)
await p.fill('[data-trace]','目录');assert.equal(await p.locator('.traceRow:visible').count(),2)
await act('tool');await act('approve')
await go('audio');await act('clip');await p.waitForFunction(()=>+document.querySelector('#AudioResult input').value>8);await act('clip')
await p.press('#AudioResult input','Home');assert.match(await p.innerText('#AudioResult [data-position]'),/^00:00/)
await act('start');assert((await p.locator('#Timeline [data-position]').innerText()).startsWith('00:00.00'))
await go('type')
const dev=await p.context().newCDPSession(p);await dev.send('DOM.enable');await dev.send('CSS.enable')
const {root}=await dev.send('DOM.getDocument')
for(const [selector,name] of [['#Prose p.type','Noto Sans SC'],['#Prose pre','Cascadia Mono']]){
 const {nodeId}=await dev.send('DOM.querySelector',{nodeId:root.nodeId,selector})
 const fonts=(await dev.send('CSS.getPlatformFontsForNode',{nodeId})).fonts
 console.log(selector,fonts.map(f=>f.familyName));assert(fonts.some(f=>f.familyName===name))
}
await act('settings');await p.fill('#ui','MiSans');await act('apply');await p.waitForSelector('#dlg',{state:'hidden'});assert.equal(await p.getAttribute('body','data-ui'),'MiSans')
await p.setViewportSize({width:390,height:840});await click('#drawer');await click('#nav a[href="#buttons"]');await p.waitForSelector('#Button')
assert.deepStrictEqual(errors,[]);console.log('interaction checks passed')
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

const { start } = require('./helper.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const server=http.createServer((req,res)=>{
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"test"}]}')
 res.setHeader('Content-Type','text/event-stream')
 res.write('data: '+JSON.stringify({choices:[{delta:{content:'**已收到测试请求**'}}]})+'\n\n')
 res.end('data: [DONE]\n\n')
})
server.listen(0,'127.0.0.1',async()=>{
 try{
 await start(async({base,call,token,pause,dir,job,management})=>{
  assert.equal((await fetch(base+'/api/timeline')).status,401)
  await assert.rejects(call('/api/timeline',{timeline:{clips:[],marks:[-1],lanes:[1]}}))
  const model=await call('/api/models',{name:'Local Test',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'test'})
  await call('/api/metadata',{id:model.id,alias:'本机测试',types:[0]})
  const b=await chromium.launch()
  try{
   const p=await b.newPage({viewport:{width:1500,height:940}}),errors=[]
   p.on('pageerror',e=>{console.error(e);errors.push(e)})
   p.on('console',m=>{if(m.type()==='error')console.error(m.text())})
   p.setDefaultTimeout(5500)
   const act=a=>p.locator('[data-a="'+a+'"]:visible').first().click()
   const preset=async n=>{await act('views');await act('preset:'+n);await pause(280)}
   await p.addInitScript(k=>window.__mhAdmin=Promise.resolve(k),await management())
   await p.goto(base+'/#'+token)
   assert(await p.evaluate(async()=> (await document.fonts.load('16px KaTeX_Main')).length>0),'embedded formula font loads under desktop CSP')
   await preset(1)
   for(const [width,height] of [[1280,720],[2560,1440],[3840,2160],[1500,940]]){
    await p.setViewportSize({width,height});await pause(200)
    const boxes=await p.locator('.module.session,.module.library').evaluateAll(all=>all.map(el=>({x:el.getBoundingClientRect().x,w:el.offsetWidth,lib:el.classList.contains('library')})).sort((a,b)=>a.x-b.x))
    assert.equal(boxes.length,3);assert(boxes[0].lib);assert(Math.abs(boxes[1].w-boxes[2].w)<4,JSON.stringify(boxes))
   }
   await p.screenshot({path:path.join(dir,'compare.png')})
   const sessions=p.locator('.module.session')
   const target=await sessions.first().getAttribute('data-panel')
   const primary=p.locator('[data-panel="'+target+'"].session')
   const secondary=p.locator('.module.session:not([data-panel="'+target+'"])')
   await primary.locator('.modelbtn').click()
   await p.locator('.choice').filter({hasText:'本机测试'}).click()
   await primary.locator('.modelbtn:has-text("本机测试")').waitFor()
   await secondary.locator('#draft').fill('独立草稿')
   await primary.locator('#draft').fill('测试消息')
   await primary.locator('#draft').press('Enter')
   await p.locator('.prose strong').filter({hasText:'已收到测试请求'}).waitFor().catch(async error=>{
    console.log(await sessions.evaluateAll(arr=>arr.map(e=>[e.innerText,e.querySelector('#draft')?.innerText])))
    throw error
   })
   assert.equal((await primary.locator('#draft').innerText()).trim(),'','accepted chat clears the composer')
   assert.equal(await secondary.locator('#draft').innerText(),'独立草稿')
   await p.reload();await p.getByText('已收到测试请求',{exact:true}).waitFor()
   await preset(4);await p.waitForSelector('.monitor[data-style=compact]')
   await p.screenshot({path:path.join(dir,'tv.png')})
   await preset(2);await act('tlAdd:1')
   const grid=await p.locator('.trackGrid').boundingBox()
   await p.mouse.click(grid.x+grid.width/3,grid.y+9)
   await p.keyboard.press('m')
   await p.waitForSelector('.cue7')
   const piece=await p.locator('.piece').first().boundingBox()
   const mid=piece.x+piece.width/2,y=piece.y+piece.height/2
   await p.mouse.move(mid,y);await p.mouse.down()
   await p.mouse.move(mid+grid.width/3+6,y,{steps:8});await p.mouse.up()
   await pause(380)
   const {timeline:t}=await call('/api/timeline')
   assert.deepEqual(t.marks,[10]);assert.equal(t.clips[0].start,10)
   await p.screenshot({path:path.join(dir,'timeline.png')})
   const near=grid.x+grid.width/3-7
   const seek=async()=>{await p.mouse.click(near,grid.y+9);return p.locator('.timeRead').textContent()}
   assert.equal(await seek(),'00:10.0')
   await p.keyboard.down('Shift');assert.notEqual(await seek(),'00:10.0');await p.keyboard.up('Shift')
   await act('snapTime');assert.notEqual(await seek(),'00:10.0')
   await act('snapTime');assert.equal(await seek(),'00:10.0')
   await p.reload();await p.waitForSelector('.cue7')
   await p.waitForSelector('.piece')
   await act('renderTime')
   await pause(1300)
   let exportJob=(await call('/api/jobs')).find(v=>v.input.kind==='timeline')
   assert(exportJob, 'no export')
   if(process.env.CHECK_AUDIO){
    assert.equal(exportJob.state,'done',JSON.stringify(exportJob.error))
    assert.match(fs.readFileSync(path.join(dir,'jobs',exportJob.id,'captions.srt'),'utf8'),/00:00:10,000/)
    const src=path.resolve(dir,'tone.wav')
    require('node:child_process').execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=1',src],{windowsHide:true})
    const ref=await job({kind:'reference',file:src,name:'测试',text:'tone'})
    assert.equal(ref.result.duration_s,1)
    const file=await job({kind:'audio',file:src,title:'测试背景'})
    assert.equal(file.result.duration_s,1)
    const result=await job({kind:'timeline',timeline:{...t,clips:[...t.clips,{job:ref.id,lane:0,start:0.5,len:0.5,rate:2}]}})
    assert(result.result.files.includes('mix.wav'))
    await p.route('**/api/picker',route=>route.fulfill({json:{path:src}}))
    await act('tlAdd:2')
    await p.waitForSelector('.lane6[data-type="2"] .piece')
    await p.evaluate(()=>{
     const AudioClass=window.Audio
     window.Audio=class extends AudioClass {
      constructor(){super();this.muted=true;this.addEventListener('playing',()=>window.heard=true)}
     }
    })
    await act('playline')
    await p.waitForFunction(()=>window.heard)
    await act('playline')
    await act('renderTime')
    await pause(1400)
    const rendered=(await call('/api/jobs')).find(v=>v.input.kind==='timeline')
    assert(rendered.result?.files.includes('track-3.wav'),JSON.stringify(rendered.error))

   }
   await act('tool:dock')
   await p.waitForSelector('.modelCard')
   await p.locator('[data-win="dock"] [data-a="winX"]').click()
   assert.equal(new URL(p.url()).pathname,'/')
   await p.waitForSelector('.cue7')
   assert.deepEqual(errors,[])
   console.log('PASS: authenticated desktop, streamed chat, saved history, left sidebar, equal columns, mini monitor, M snapping + SQLite')
  }finally{await b.close()}
 })
 }finally{server.close()}
})

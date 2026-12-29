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
 if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"local"}]}')
 let raw='';for await(const c of req)raw+=c
 const b=JSON.parse(raw);seen.push(b)
 const results=b.messages.filter(m=>m.role==='tool')
 const args=[
  ['search_files',{path:'.',query:'^Project [0-9]+$',regex:true,context:1}],
  ['edit_file',{path:'fixture.txt',old_string:'repeat',new_string:'xx'}],
  ['edit_file',{path:'fixture.txt',old_string:'Project 99',new_string:'Project 100'}],
  ['read_file',{path:'fixture.txt'}],
  ['read_file',{path:'../token'}],
  ['run_terminal',{command:"if (-not ((whoami /groups | Out-String) -match 'S-1-16-4096')) {throw 'not low'}; Write-Output 'Low IL verified (S-1-16-4096)'; if($env:MODUHELM_HOME){throw 'leaked'}; try { $s=[IO.File]::OpenRead('..\\token'); $s.Dispose();throw 'unprotected' } catch [UnauthorizedAccessException] {Write-Output 'Private token read denied'}"}]
 ][results.length]
 const output=results.at(-1)?.content
 const delta=args?{tool_calls:[{index:0,id:'step-'+results.length,type:'function',function:{name:args[0],arguments:JSON.stringify(args[1])}}]}:{content:output.includes('Private token read denied')?'终端返回 **Low IL verified (S-1-16-4096)**。读取隔离目录的 token 已被系统拒绝。':'验证未完成'}
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:args?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:60}})+'\n\ndata: [DONE]\n\n')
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

 const work=path.join(dir,'workspace'),target=path.join(work,'fixture.txt')
 fs.writeFileSync(target,'repeat\r\nProject 99\r\nrepeat')
 const model=(await call('/api/models',{name:'本机验证',base:url,remote:'local'})).id
 const run=await call('/api/harness/runs',{model,prompt:'核对受限终端和工作区读写',title:'工作区安全验证',mode:'agent',session:'test-security',permission:{mode:'directory',directories:[work]},toolsets:['write','terminal'],max_turns:7})
 let done
 for(let i=0;i<200;i++){
  done=(await call('/api/harness/runs/'+run.id)).run
  if(!['running','queued','waiting_resource'].includes(done.state))break
  await pause(100)
 }
 assert.equal(done.state,'done',JSON.stringify(done.error))
 const outputs=done.steps.filter(x=>x.type==='tool').map(x=>x.output)
 assert.deepEqual(outputs[0].matches[0].before,['repeat'])
 assert.deepEqual(outputs[0].matches[0].after,['repeat'])
 assert.equal(outputs[1].ok,false)
 assert.equal(outputs[2].replacements,1)
 assert.equal(fs.readFileSync(target,'utf8'),'repeat\r\nProject 100\r\nrepeat')
 assert.equal(outputs[3].trust,'untrusted_data')
 assert.equal(outputs[4].error.code,'PATH_DENIED')
 assert.equal(outputs[4].authorizedRoots.length,1)
 assert.equal(outputs[5].ok,true,JSON.stringify(outputs[5]))
 assert.match(outputs[5].stdout,/Low IL verified/)
 assert.match(outputs[5].stdout,/Private token read denied/)
 assert.match(seen[0].messages[0].content,/desktop assistant/)
 assert.match(seen[0].messages[0].content,/Effective permission/)
 assert.match(seen.at(-1).messages[0].content,/Budget warning/)
 assert(!JSON.stringify(seen).includes(token))
 if(!native)await p.addInitScript(k=>{window.__mhAdmin=Promise.resolve(k)},await management())
 await p.goto(base+'/#'+token)
 await p.locator('[data-a="record:test-security"]').first().click()
 const el=p.locator('[data-run="'+run.id+'"]')
 await el.locator('.harnessFinal').waitFor()
 await el.locator('.harnessProcess > summary').click()
 const terminal=el.locator('.agentTool').last()
 await terminal.locator('summary').click()
 await terminal.locator('.agentToolBody').waitFor()
 await terminal.locator('.agentToolBody pre').last().evaluate(el=>{el.scrollTop=el.scrollHeight;el.scrollIntoView({block:'center'})})
 await pause(350);await p.screenshot({path:evidence+'/security.png'})
 assert.deepEqual(errors,[])
 console.log('PASS real Low IL, denied read, permissions, regex and exact replacement, warning',native?'WebView2':'Chromium')
 }catch(e){console.log(errors,(await p.locator('body').innerText()).slice(-400));await p.screenshot({path:evidence+'/failure-obs.png'});throw e}
 finally{await browser.close()}
 },native?'--test-window':'--serve')}catch(e){console.error(e);process.exitCode=1}finally{server.close()}
})

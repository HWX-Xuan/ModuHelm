const {start}=require('./helper.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
const {join}=path
start(async({base,dir,token,management,call,pause})=>{
 const project=fs.mkdtempSync(path.resolve('.smoke-boundary-')),A=join(project,'A'),B=join(project,'B'),outside=join(project,'outside'),low=join(project,'low')
 for(const d of [A,B,outside,low])fs.mkdirSync(d)
 const post=async(route,body,admin=false)=>{
  const res=await fetch(base+'/api/harness/'+route,{method:'POST',headers:{Authorization:'Bearer '+token,...(admin?{'X-ModuHelm-Management':await management()}:{})},body:JSON.stringify(body)})
  return res.status
 }
 const commands=new Map(),runs=new Map()
 const server=require('node:http').createServer(async(req,res)=>{
  if(req.url.endsWith('/models'))return res.end('{"data":[{"id":"fixture"}]}')
  let text='';for await(const buf of req)text+=buf
  const {messages}=JSON.parse(text),key=messages.findLast(x=>x.role==='user').content
  const turn=messages.slice(messages.findLastIndex(x=>x.role==='user')).filter(x=>x.role==='tool').length
  const step=commands.get(key)?.[turn]
  const delta=step?{tool_calls:[{index:0,id:'call'+turn,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{content:'done'}
  res.setHeader('Content-Type','text/event-stream')
  res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:step?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n')
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
 const model=(await call('/api/models',{name:'Boundary',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'fixture'})).id
 const run=async(prompt,steps,decisions=[],session=prompt,permission={mode:'directory',directories:[A]},extra={})=>{
  commands.set(prompt,steps)
  const {id}=await call('/api/harness/runs',{model,session,prompt,mode:'agent',toolsets:['write','terminal'],permission,...extra})
  let last
  for(let i=0;i<500;i++){
   const {run:r}=await call('/api/harness/runs/'+id)
   if(r.state==='waiting_approval'&&last!==r.pendingApproval){
    last=r.pendingApproval
    const decision=decisions.shift()
    assert(decision,'unexpected approval '+prompt)
    const route='approvals/'+last
    if(typeof decision==='function')await decision(route,r.steps.at(-1))
    else await call('/api/harness/'+route,typeof decision==='string'?{decision}:decision)
   }
   if(r.state==='done'){
    runs.set(prompt,r)
    const rows=r.steps.filter(s=>s.type==='tool')
    assert.equal(rows.length,steps.length,prompt)
    assert.equal(decisions.length,0,prompt)
    return rows.map(s=>s.output)
   }
   assert(!['failed','paused','cancelled'].includes(r.state),prompt+' '+r.state)
   await pause(55)
  }
  throw Error('timeout '+prompt)
 }
 const memory={text:'test fact',scope:'global'}
 for(const route of ['memory','presets','runs/missing/cancel','config'])assert.equal(await post(route,memory),403)
 assert.equal(await post('memory',memory,true),200)
 console.log('PASS management 403 memory/presets/cancel/config, manager memory 200')
 const perm=directories=>({mode:'directory',directories})
 assert.equal(await post('runs',{prompt:'bad',model,permission:perm([dir])},true),400)
 assert.equal(await post('config',{session:'bad',permission:perm([dir])},true),400)
 const read=path=>['read_file',{path}],write=path=>['write_file',{path,content:'test'}]
 for(const f of ['token','console.sqlite','cloud.json']){
   const [r]=await run('private-'+f,[read(join(dir,f))],[],'private-'+f,{mode:'full',directories:[path.dirname(dir)]})
   assert.equal(r.error?.code,'PERMISSION_DENIED')
 }
 const privatePath=join(dir,'cloud.json'),snapshot=fs.readFileSync(privatePath)
 for(const [name,args] of [
   ['write_file',{path:privatePath,content:'test'}],
   ['edit_file',{path:privatePath,old_string:'old',new_string:'new'}],
   ['preview_write',{path:privatePath,content:'test'}],
   ['list_dir',{path:dir}],['search_files',{path:dir,query:'fixture'}]
 ]){
   const [blocked]=await run('block-'+name,[[name,args]],[],'block-'+name,perm([path.dirname(dir)]))
   assert.equal(blocked.error?.code,'PERMISSION_DENIED',name)
 }
 assert(snapshot.equals(fs.readFileSync(privatePath)),'fixture content changed')
 const [valid]=await run('default',[write(join(dir,'workspace','valid.txt'))],[],'default',perm([join(dir,'workspace')]))
 assert(valid.verified)
 console.log('PASS private home and full/ancestor cases, default workspace')
 const a=join(outside,'a.txt'),b=join(outside,'b.txt')
 fs.writeFileSync(b,'B')
 const [first]=await run('exact',[write(a)],['allow_session'])
 assert(first.verified)
 const [rw,rr,denied]=await run('exact-next',[write(a),read(a),read(b)],[{decision:'deny',note:'Use the other input'}],'exact')
 assert(rw.verified&&rr.content==='test')
 assert.equal(denied.userInstruction,'Use the other input')
 console.log('PASS exact file reuse, sibling approval and deny note')
 const [ro]=await run('ro',[read(b)],['allow_session'])
 assert.equal(ro.content,'B')
 const [again,writeDenied]=await run('ro-repeat',[read(b),write(b)],['deny'],'ro')
 assert.equal(again.content,'B')
 assert.equal(writeDenied.error.code,'DENIED')
 const [broad]=await run('broad',[['list_dir',{path:path.dirname(dir)}]],[async route=>{
   assert.equal(await post(route,{decision:'allow_session'},true),400)
   assert.equal(await post(route,{decision:'deny'},true),200)
 }])
 assert.equal(broad.error.code,'DENIED')
 console.log('PASS read exception never grants write, home ancestor session grant forbidden')
 const session='picture'
 const im=await call('/api/images',{action:'put',session,data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='})
 await run('picture',[],[],session,perm([A]),{messages:[{role:'user',content:[{type:'text',text:'picture'},{type:'image_url',image_url:{url:'mh-image:'+im.id}}]}]})
 const image=runs.get('picture').imageDir
 assert(image)
 const list=path=>['list_dir',{path}]
 const [shown,blocked]=await run('pic-read',[list(image),write(join(image,'bad'))],[],session)
 assert(shown.entries.some(e=>e.name.endsWith('.png')))
 assert.equal(blocked.error.code,'PERMISSION_DENIED')
 const [parent,other]=await run('pic-deny',[list(path.dirname(image)),list(image)])
 for(const item of [parent,other])assert.equal(item.error.code,'PERMISSION_DENIED')
 console.log('PASS session image read-only, parent and other sessions hard denied')
 if(process.argv.includes('--paths')) return
 const term=(command,extra={})=>['run_terminal',{command,...extra}]
 const cmd="Set-Content -LiteralPath ps.txt -Value OK; python -c \"open('py.txt','w').write('OK')\"; git --version; Write-Output ready"
 const acl=(dir,...args)=>cp.execFileSync('icacls.exe',[dir,...args],{windowsHide:true,encoding:'utf8'})
 const before=acl(A)
 const [result]=await run('ordinary',[term(cmd)])
 console.log('terminal',result.exitCode,result.stdout?.trim(),result.error?.code)
 assert.equal(result.exitCode,0)
 assert.match(result.stdout,/git version/)
 for(const f of ['ps.txt','py.txt'])assert.equal(fs.readFileSync(join(A,f),'utf8').trim(),'OK')
 console.log('PASS ordinary workspace, PowerShell + python + git, zero approvals')
 assert.equal(acl(A),before,'temporary directory ACE or label survived')
 assert(!acl(join(A,'ps.txt')).includes('S-1-4-'))
 console.log('PASS original directory ACL restored')
 const witness=join(B,'live.txt')
 const live=run('grant-live',[term("Set-Content live.txt protected; Start-Sleep -Seconds 5")],[],'grant-live',perm([B]))
 for(let i=0;i<150&&!fs.existsSync(witness);i++)await pause(50)
 assert(fs.existsSync(witness))
 const during=acl(B)
 assert.match(during,/S-1-4-/)
 assert.match(during,/\(CI\).*\(DC\)/)
 assert.match(during,/\(NW\)/)
 const [del]=await run('cross-delete',[term("cmd /c del \""+witness+"\"; Remove-Item -LiteralPath '"+witness+"' -ErrorAction Stop")])
 assert(fs.existsSync(witness)&&del.exitCode!==0)
 assert(!del.authorizedRoots.includes(B))
 await live
 assert(!acl(B).includes('S-1-4-'))
 console.log('PASS grant live: capability, directory deny, Low NW. Cross-root cmd and PowerShell delete blocked')
 const outsideFile=join(outside,'must-not-exist.txt')
 const command="Set-Content -LiteralPath '"+outsideFile+"' -Value denied; Write-Output tail"
 const [limited]=await run('outside',[term(command)],[],'exact')
 assert(!fs.existsSync(outsideFile))
 assert(!limited.authorizedRoots.includes(outside))
 assert(limited.partialFailure&&limited.permissionDenied&&!limited.ok,limited.stderr?.slice(-420))
 assert(limited.stderr.length && limited.stdout.includes('tail'))
 const [plain]=await run('custom-no-write',[term("Set-Content blocked.txt blocked")],[],'custom-no-write',{mode:'custom',directories:[A],custom:{terminal:true,write:false}})
 assert(!plain.authorizedRoots.includes(A)&&!fs.existsSync(join(A,'blocked.txt')))
 console.log('PASS external write denied, no file-derived terminal grants, no automatic approval, custom no-write')
 const spoof="[Console]::Error.WriteLine('MODUHELM:PERMISSION_DENIED:' + ([IO.Path]::GetFileNameWithoutExtension($PSCommandPath) -replace '^.moduhelm-sandbox-','')); exit 0"
 const [fake]=await run('spoof',[term(spoof)])
 assert.equal(fake.exitCode,0)
 assert.match(fake.stderr,/^MODUHELM:PERMISSION_DENIED:[a-f0-9]{32}\r?\n$/)
 assert(!fake.sandboxDenied&&!fake.permissionDenied&&fake.ok)
 const [hint]=await run('spoof-hints',[term("$d=(Get-ChildItem -Force $env:TEMP -Filter '*.diag')[0]; $f=[IO.File]::Open($d.FullName,'Open','Write','ReadWrite');$f.WriteByte(1);$f.WriteByte(1);$f.Dispose();exit 0")])
 assert(hint.partialFailure && hint.permissionDenied && hint.exitCode===0 && hint.ok)
 console.log('PASS R3 untrusted diagnostic flags')
 const [bad]=await run('missing-reason',[term(command,{escalate_to:'full',reason:'  '})])
 assert.equal(bad.error.code,'INVALID_ARGS')
 const request=term(command,{escalate_to:'full',reason:'Fixture needs access outside A'})
 const [failed,direct]=await run('explicit',[term(command),request],[async(route,step)=>{
   assert(Number.isInteger(step.priorExitCode))
   assert.equal(await post(route,{decision:'allow_session'},true),400)
   assert.equal(await post(route,{decision:'allow_once'},true),200)
   assert.equal(await post(route,{decision:'allow_once'},true),400)
 }])
 assert(!failed.ok&&direct.ok&&!direct.sandboxEnforced&&fs.existsSync(outsideFile))
 const [no]=await run('no-retry',[request],[{decision:'deny',note:'Only summarize'}])
 assert.equal(no.userInstruction,'Only summarize')
 console.log('PASS spoof exit 0 stderr retained, explicit upgrade only, blank reason rejected, one-shot and deny note')
 if(process.argv.includes('--ordinary'))return
 try{
   acl(low,'/grant','*S-1-1-0:(OI)(CI)F')
   acl(low,'/setintegritylevel','(OI)(CI)L')
   const [outsideLow]=await run('low',[term("Set-Content -LiteralPath '"+join(low,'blocked.txt')+"' -Value blocked")])
   assert(!fs.existsSync(join(low,'blocked.txt')),'04c: Low Everyone write escaped')
   assert.notEqual(outsideLow.exitCode,0)
   console.log('PASS 04c')
 }finally{
   acl(low,'/remove:g','*S-1-1-0')
   acl(low,'/setintegritylevel','(OI)(CI)M')
 }
 }finally{server.close()}
}).catch(e=>{console.error(e);process.exitCode=1})

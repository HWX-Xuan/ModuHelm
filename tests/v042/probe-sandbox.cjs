const { start } = require('../helper.cjs');
const http=require('node:http'), assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs');
let currentCommand=''; let escalated=false;
const server=http.createServer((req,res)=>{ if(req.method==='GET'&&req.url.endsWith('/models'))return res.end(JSON.stringify({object:'list',data:[{id:'sbx-mock'}]})); if(req.method!=='POST'||!req.url.endsWith('/chat/completions'))return res.writeHead(404).end(); let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{const b=JSON.parse(raw||'{}');const msgs=b.messages||[];const last=msgs.at(-1);res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'});const send=(d,f=null,u=null)=>res.write('data: '+JSON.stringify({choices:[{delta:d,finish_reason:f}],...(u?{usage:u}:{})})+'\n\n');const usage={prompt_tokens:10,completion_tokens:5,total_tokens:15};const lastStr=String(last?.content||'');if(last?.role==='tool'&&/"permissionDenied"\s*:\s*true/.test(lastStr)){const args=JSON.stringify({command:currentCommand,escalate_to:'full',reason:'需要在工作区之外保存用户要求的验收文件'});send({tool_calls:[{index:0,id:'esc1',type:'function',function:{name:'run_terminal',arguments:args}}]},'tool_calls',usage);res.end('data: [DONE]\n\n');return;}if(!msgs.some(m=>m.role==='tool')){const args=JSON.stringify({command:currentCommand,timeout_ms:15000});send({tool_calls:[{index:0,id:'call1',type:'function',function:{name:'run_terminal',arguments:args}}]},'tool_calls',usage);res.end('data: [DONE]\n\n');return;}send({content:'验收完成'});send({},'stop',usage);res.end('data: [DONE]\n\n');});});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function tool(r){return (r.steps||[]).find(s=>s.type==='tool')}
async function waitState(call,id,want,timeout=40000){const t=Date.now();let r;while(Date.now()-t<timeout){r=(await call('/api/harness/runs/'+id)).run;if(want.includes(r.state))return r;await sleep(150);}throw Error('timeout waiting '+want+'; got '+r?.state+' err '+JSON.stringify(r?.error)+' steps '+JSON.stringify((r?.steps||[]).map(s=>[s.type,s.name,s.status,s.output?JSON.stringify(s.output).slice(0,500):null])));}
server.listen(0,'127.0.0.1',async()=>{try{await start(async({call,dir})=>{const work=path.join(dir,'workspace');fs.mkdirSync(work,{recursive:true});const model=await call('/api/models',{name:'Sandbox Probe',source:'http',base:'http://127.0.0.1:'+server.address().port+'/v1',remote:'sbx-mock'});const session='sbx1';const perm={mode:'directory',directories:[work]};
async function startRun(session,prompt,cmd){currentCommand=cmd;const r=await call('/api/harness/runs',{session,mode:'agent',model:model.id,permission:perm,prompt,messages:[{role:'user',content:prompt}],toolsets:['terminal']});return r.id;}
 // 1) inside write succeeds with sandbox, no approval
 let id=await startRun(session,'inside','Set-Content -Path inside.txt -Value HELLO -Encoding utf8; Get-Content inside.txt');let r=await waitState(call,id,['done','waiting_approval','failed']);console.log('inside',r.state,'err',JSON.stringify(r.error),'steps',JSON.stringify((r.steps||[]).map(s=>({type:s.type,name:s.name,status:s.status,out:s.output}))).slice(0,2500));assert.equal(r.state,'done');assert.ok(fs.readFileSync(path.join(work,'inside.txt'),'utf8').includes('HELLO'));assert.equal(tool(r).output.sandbox,'restricted-token-write-acl');assert.equal(tool(r).output.network,'not-isolated');
 const status=await call('/api/status')
 assert.equal(tool(r).output.elevationGuard,status.elevationGuard)
 const checkTemp = out => {
  const temp=out.authorizedRoots[1]
  assert.deepEqual(out.authorizedRoots,[work,temp])
  assert.equal(path.dirname(temp),dir)
  assert.match(path.basename(temp),/^terminal-[0-9a-f]{32}$/)
  return temp
 }
 const firstTemp=checkTemp(tool(r).output)
 id=await startRun('compat','compat',String.raw`
  Write-Output $env:USERPROFILE
  git --version
  python -I -c "print(6*7)"
  New-Item -Type Directory -Path nested | Out-Null
  Set-Content nested/test.txt -Value test
  foreach ($p in @('.', 'nested','nested/test.txt')) {
    (Get-Acl $p).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) |
      Where-Object { $_.AccessControlType -eq 'Deny' -and $_.IdentityReference.Value -eq 'S-1-1-0' -and ([int]$_.FileSystemRights -band 64) } |
      ForEach-Object { Write-Output "DENY $p $($_.InheritanceFlags)" }
  }
 `)
 const compat=tool(await waitState(call,id,['done','failed'])).output
 console.log('host policy',status.elevationGuard,'compat',compat.stdout,compat.stderr)
 const secondTemp=checkTemp(compat)
 assert.notEqual(firstTemp,secondTemp)
 assert.ok(compat.stdout.includes(secondTemp))
 assert.match(compat.stdout,/git version /)
 assert.match(compat.stdout,/^42\r?$/m)
 assert.deepEqual(compat.stdout.split(/\r?\n/).filter(v=>v.startsWith('DENY ')),['DENY . ContainerInherit','DENY nested ContainerInherit'])
 // 2) outside write: should be denied by sandbox; model escalates and waits approval; approve once => direct write succeeds
 const outside=path.join(dir,'outside.txt');id=await startRun('sbx2','outside',`Set-Content -Path '${outside}' -Value BAD -Encoding utf8`);r=await waitState(call,id,['waiting_approval','done','failed']);console.log('outside state',r.state,'error',r.error?.code,'step0',(JSON.stringify(tool(r)?.output)||'').slice(0,500));assert.equal(r.state,'waiting_approval');assert.equal(tool(r).output.permissionDenied,true);assert.ok(!fs.existsSync(outside));assert.ok(r.pendingApproval);await call('/api/harness/approvals/'+r.pendingApproval,{decision:'allow_once'});r=await waitState(call,id,['done','failed']);console.log('escalated',r.state,'file?',fs.existsSync(outside),'steps',r.steps.map(s=>s.status));assert.equal(r.state,'done');assert.ok(fs.existsSync(outside));
 // 3) network metadata must honestly say not-isolated (WRITE_RESTRICTED is a write boundary)
 id=await startRun('sbx3','network',`Write-Output 'NET_CHECK'`);r=await waitState(call,id,['done','waiting_approval','failed']);const o=tool(r)?.output;console.log('network metadata',r.state,o?.network);assert.equal(o.network,'not-isolated');assert.ok(o.stdout.includes('NET_CHECK'));
 fs.writeFileSync(path.resolve('artifacts/reliability/probe-sandbox.json'),JSON.stringify({ok:true,inside:true,outsideApproved:true,networkIsolated:false},null,2));console.log('PASS probe-sandbox');
 }, '--serve');}catch(e){console.error(e);process.exitCode=1}finally{server.close()}});

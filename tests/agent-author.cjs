const {start}=require('./helper.cjs')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process')
start(async({base,dir,token,management,call})=>{
 const cwd=path.dirname(process.env.AGENT)
 const env={...process.env,MODUHELM_HOME:dir,MODUHELM_PORT:new URL(base).port,MODUHELM_BASE:base}
 delete env.MODUHELM_TOKEN
 const key=await management()
 function cli(argv,fail=false){
   const r=cp.spawnSync(process.execPath,argv,{cwd,env,encoding:'utf8',windowsHide:true})
   for(const value of [key,token])assert(!(r.stdout+r.stderr).includes(value))
   if(fail){assert(r.status!==0&&/FORBIDDEN|MANAGEMENT_REQUIRED|PLUGIN_ERROR|需要/.test(r.stderr));return}
   assert.equal(r.status,0,r.stderr)
   return JSON.parse(r.stdout)
 }
 const file=path.join(dir,'body.json')
 const agent='agent.cjs',sdk='SDK/moduhelm.mjs'
 const caps=await call('/api/capabilities')
 assert.deepEqual(caps.agent.modes,['agent','preset'])
 assert.equal(caps.agent.actions.length,17)
 const bundle={manifest:{schemaVersion:2,id:'small-note',name:'Note',version:'1.0.0',permissions:[],contributions:{web:'index.html'}},files:{'index.html':'<p>Offline note</p>'}}
 const save=v=>fs.writeFileSync(file,JSON.stringify(v))
 assert(cli([agent,'plugin_schema'])['plugin.v2.json'])
 save({bundle})
 for(const op of ['plugin-dev/validate','plugin-dev/propose','plugins','harness/config'])
   cli([agent,'request','/api/'+op,file],true)
 assert(cli([sdk,'plugin_validate',file]).ok)
 const {digest}=cli([agent,'plugin_preview',file])
 save({bundle,digest:'bad'})
 cli([agent,'plugin_propose',file],true)
 save({directory:dir})
 cli([agent,'plugin_validate',file],true)
 save({bundle,digest})
 const decision=async(action,proposalId,status=200)=>{
   const res=await fetch(base+'/api/plugins',{method:'POST',headers:{Authorization:'Bearer '+token,'X-ModuHelm-Management':key},body:JSON.stringify({action,proposalId,digest})})
   assert.equal(res.status,status)
   return res.json()
 }
 for(const script of [agent,sdk]){
   const {proposalId}=cli([script,'plugin_propose',file])
   assert(proposalId)
   const row=await decision(script===agent?'proposal.reject':'proposal.confirm',proposalId)
   if(script===sdk)assert(row.digest===digest&&!row.enabled&&!row.trusted)
   await decision('proposal.confirm',proposalId,400)
 }
 console.log('PASS release CLI/SDK authoring, generic requests denied, digest mismatch, reject, approve, no replay')
}).catch(e=>{console.error(e);process.exitCode=1})

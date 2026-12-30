// Run sequentially. Do not persist response bodies, arguments or tokens.
const cp = require('node:child_process'), fs=require('node:fs'), path=require('node:path')
const suites = ['boundary','reliability security','security-v042','harness','reliability','v043-backend','agent-sdk','context','context-v041','basalt-v042','catalog','tree','migration','backend-relay']
const root=fs.mkdtempSync(path.resolve('.smoke-plugins-'))
const env={...process.env,BIN:path.resolve(process.env.BIN||'target/release/moduhelm.exe'),AGENT:path.resolve('agent.cjs'),USERPROFILE:root,MODUHELM_HOME:root}
fs.accessSync(env.BIN)
for(const suite of process.argv.length>2?process.argv.slice(2):suites){
 const [name,...args]=suite.split(' ')
 const r=cp.spawnSync(process.execPath,['tests/'+name+'.cjs',...args],{env,windowsHide:true,encoding:'utf8',timeout:180000})
 console.log(suite,r.status===0?'PASS':'FAIL')
 if(r.status!==0){
   console.error((r.stderr||String(r.error)).split('\n').filter(x=>/Error|at .*\.cjs/.test(x)).slice(0,4).map(x=>x.replace(/[\w-]{24,}/g,'***')).join('\n'))
   process.exitCode=1
 }
}

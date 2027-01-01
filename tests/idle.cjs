const {start}=require('./helper.cjs'),{DatabaseSync}=require('node:sqlite')
const assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path')
function io(pid){
 const script = "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class IO { [DllImport(\"kernel32.dll\")] public static extern bool GetProcessIoCounters(System.IntPtr h,[Out] ulong[] c); }'; $c=[UInt64[]]::new(6); if (![IO]::GetProcessIoCounters((Get-Process -Id "+pid+").Handle,$c)){throw 'counter'}; $c[3]; $c[4]"
 return cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,encoding:'utf8'}).trim().split(/\s+/).map(Number)
}
start(async({dir,proc,call,pause,base,token,management})=>{
 const db=new DatabaseSync(path.join(dir,'console.sqlite'))
 db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
 const ins=db.prepare('INSERT INTO records VALUES(?,?,?)')
 ins.run('plugins','large',JSON.stringify({id:'large',source:'thirdParty',enabled:true,files:{a:'a'.repeat(3<<20)},previous:{files:{a:'b'.repeat(2<<20)}}}))
 for(let i=0;i<256;i++)ins.run('jobs','past'+i,JSON.stringify({id:'past'+i,state:'done',result:'z'.repeat(96000)}))
 db.exec('COMMIT')
 const sql="SELECT value FROM records WHERE bucket='jobs' AND json_extract(value, '$.state') IN ('queued','waiting','running') ORDER BY rowid DESC"
 const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(x=>x.detail)
 console.log(plan)
 for(const state of ['queued','waiting','running']) ins.run('jobs',state,JSON.stringify({id:state,state}))
 assert.equal(db.prepare(sql).all().length,3)
 db.exec("DELETE FROM records WHERE bucket='jobs' AND id IN ('queued','waiting','running')")
 assert.equal(db.prepare(sql).all().length,0)
 db.close()
 await call('/api/state')
 const before=io(proc.pid),start=Date.now()
 const seconds=Number(process.env.IDLE_SECONDS||60)
 for(let i=0;i<seconds;i++){await pause(1000);if(i%7===6)await call('/api/state')}
 const after=io(proc.pid),rate=after.map((v,i)=>Math.round((v-before[i])*1000/(Date.now()-start)))
 console.log({seconds,readBytesPerSecond:rate[0],writeBytesPerSecond:rate[1]})
 if(!process.env.MEASURE_BASELINE){
  assert.match(plan.join(),/idx_active_jobs/)
  assert(rate[0]<512*1024 && rate[1]<512*1024)
  const fs=require('node:fs'),directory=path.join(dir,'dev-source'),id='quiet'
  fs.mkdirSync(directory)
  fs.writeFileSync(path.join(directory,'plugin.json'),JSON.stringify({id,name:'Quiet',version:'1.0.0',schemaVersion:2,permissions:[],contributions:{web:'index.html'}}))
  const page=path.join(directory,'index.html')
  fs.writeFileSync(page,'x'.repeat(2<<20))
  const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
  async function plugin(action,options={}){
   const r=await fetch(base+'/api/plugins',{method:'POST',headers,body:JSON.stringify({action,id,...options})})
   const out=await r.json()
   assert.equal(r.status,200,JSON.stringify(out.error))
   return out
  }
  const {digest}=await plugin('preview',{directory})
  await plugin('develop',{directory,digest})
  await plugin('enable')
  await pause(2200)
  const stable=io(proc.pid)
  await pause(3200)
  const bytes=io(proc.pid)[0]-stable[0]
  console.log({unchangedDevReadBytes:bytes})
  assert(bytes<512*1024,'unchanged dev source should not be read')
  fs.appendFileSync(page,'changed')
  const noticed=async()=>(await plugin('logs')).entries.some(v=>v.message.includes('开发目录已变化'))
  for(let i=0;i<45&&!await noticed();i++)await pause(100)
  assert(await noticed(),'watcher must report changes without applying unreviewed code')
  const review=await plugin('update.check')
  assert(review.needsConfirmation&&review.available)
  assert.equal((await plugin('get')).digest,digest)
  await plugin('update.apply',{currentDigest:digest,digest:review.digest,confirm:true})
  assert.notEqual((await plugin('get')).digest,digest)
  await plugin('disable')
  const disabled=io(proc.pid)
  fs.appendFileSync(page,'disabled')
  await pause(1800)
  assert(io(proc.pid)[0]-disabled[0]<512*1024)
  console.log('PASS dev idle, reload and disabled watcher')
 }
})

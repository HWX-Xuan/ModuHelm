const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs')
start(async h=>{
 const manifest=require('../SDK/examples/reader/plugin.json'),id=manifest.id
 const bundle={manifest,files:{'index.html':fs.readFileSync('SDK/examples/reader/index.html','utf8')}}
 const manage=async(action,extras={})=>{
  const r=await fetch(h.base+'/api/plugins',{method:'POST',headers:{Authorization:'Bearer '+h.token,'X-ModuHelm-Management':await h.management()},body:JSON.stringify({action,id,...extras})})
  const v=await r.json();assert(r.ok,JSON.stringify(v.error));return v
 }
 const {digest,added}=await manage('preview',{bundle})
 assert.deepEqual(added,[])
 await manage('install',{bundle,digest})
 const row=async()=>(await manage('list')).plugins.find(p=>p.id===id)
 assert(!(await row()).enabled)
 await manage('enable')
 assert((await manage('activate')).instance)
 assert.deepEqual((await row()).grants,[])
 await manage('disable')
 assert(!(await row()).active)
 await manage('enable');assert((await manage('activate')).instance)
 await manage('uninstall');assert(!await row())
 console.log('PASS zero-permission reader lifecycle')
}).catch(e=>{console.error(e);process.exitCode=1})

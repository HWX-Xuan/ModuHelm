const {start}=require('./helper.cjs')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
start(async({token,management,dir,base})=>{
 const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 async function api(body,status=200,route='plugins'){
  const res=await fetch(base+'/api/'+route,{headers,method:'POST',body:JSON.stringify(body)})
  const v=await res.json()
  assert.equal(res.status,status,JSON.stringify(v.error))
  return v
 }
 const id='assets', manifest={id,name:'Demo',version:'1.0.0',schemaVersion:2,permissions:[],contributions:{web:'index.html'}}
 const broken={manifest:{...manifest,contributions:{widgets:true}},files:[]}
 const {errors}=await api({bundle:broken},200,'plugin-dev/validate')
 assert(errors.find(x=>x.path==='$.manifest.contributions.widgets').allowed.includes('widget'))
 assert.equal(errors.find(x=>x.path==='$.files').actual,'array')
 assert.deepEqual((await api({action:'preview',bundle:broken},400)).error.errors,errors)
 const files={'index.html':'<script src="js/a.js"></script>','js/a.js':'let ok=true','README.md':'# Hello','locale/zh.json':'{"meta":{"detail":"doc.md"}}','doc.md':'\ufeff---\r\nk: v\r\n---\r\n中文','assets/猫.svg':'<svg/>','x.png':{base64:'/wA='}}
 const bundle={manifest,files}
 for(const name of ['../evil.js','D:/a.js','bin.exe','bin.ps1','a\\b.png','a//b.jpg','x.PNG']){
  await api({action:'preview',bundle:{manifest,files:{...files,[name]:'!'}}},400)
 }
 const big='x'.repeat(4<<20)
 await api({action:'preview',bundle:{manifest,files:{...files,'one.js':big,'two.js':big}}},400)
 const {digest}=await api({action:'preview',bundle})
 await api({action:'install',bundle,digest})
 assert.equal((await api({action:'detail',id,lang:'zh-CN'})).markdown,'中文')
 assert.equal((await api({action:'detail',id,lang:'fr'})).markdown,'# Hello')
 const image=await fetch(base+'/api/plugin-dev/image/assets/assets/猫.svg',{headers})
 assert.equal(image.headers.get('x-content-type-options'),'nosniff')
 assert.match(image.headers.get('content-security-policy'),/sandbox/)
 assert.equal((await fetch(base+'/api/plugin-dev/image/assets/js/a.js',{headers})).status,400)
 await api({action:'enable',id})
 const {assetUrl}=await api({action:'activate',id})
 const url=base+assetUrl
 assert.equal(await (await fetch(url+'js/a.js')).text(),files['js/a.js'])
 assert.deepEqual([...new Uint8Array(await (await fetch(url+'x.png')).arrayBuffer())],[255,0])
 assert.equal((await fetch(url+'%2e%2e%2ftoken')).status,404)
 await api({action:'disable',id})
 assert.equal((await fetch(url+'x.png')).status,404)
 const directory=path.join(dir,'demo')
 fs.mkdirSync(path.join(directory,'js'),{recursive:true})
 for(const [k,v] of Object.entries({'plugin.json':JSON.stringify(manifest),'index.html':'hi','js/a.js':'ok'})) fs.writeFileSync(path.join(directory,k),v)
 await api({action:'preview',directory})
 fs.symlinkSync(dir,path.join(directory,'loop'),'junction')
 try{await api({action:'preview',directory},400)}finally{fs.unlinkSync(path.join(directory,'loop'))}
 console.log('PASS plugin v2')
}).catch(e=>{console.error(e);process.exitCode=1})

#!/usr/bin/env node
// Offline publisher tool. No host token, network access or package execution.
'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const check=require('./check-schema.cjs')
const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const ordered=obj=>Object.keys(obj).sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)))
const write=(file,data)=>fs.writeFileSync(file,data,{mode:0o600,flag:'wx'})
const save=(file,data)=>write(file,JSON.stringify(data,null,2)+'\n')
function read(file){
 const text=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
 const data=JSON.parse(text)
 const stack=[]
 for(const match of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?[ \t]*|[{}]/g)){
  const token=match[0].trim()
  if(token==='{')stack.push(new Set())
  else if(token==='}')stack.pop()
  else if(token.endsWith(':')){
   const key=JSON.parse(token.slice(0,-1))
   assert(!stack.at(-1).has(key),'duplicate property')
   stack.at(-1).add(key)
  }
 }
 return data
}
function bytes(v){
 if(typeof v==='string')return Buffer.from(v)
 const b=Buffer.from(v.base64,'base64')
 assert(b.toString('base64')===v.base64,'noncanonical base64')
 return b
}
function payload(b,fp){
 const parts=[Buffer.from('ModuHelm/plugin/Ed25519/v1\0')]
 function count(n){const x=Buffer.alloc(4);x.writeUInt32BE(n);parts.push(x)}
 function emit(v){
  function tag(t){parts.push(Buffer.from(t))}
  if(v===null)return tag('n')
  if(typeof v==='boolean')return tag(v?'t':'f')
  if(typeof v==='string'){
   assert(v.isWellFormed(),'invalid Unicode')
   tag('s');count(Buffer.byteLength(v));parts.push(Buffer.from(v));return
  }
  if(typeof v==='number'){
   // Matches Rust publisher::canonical for standard JSON.stringify output (integers & non-integral floats use tag 'd';
   // Rust reserves tag 'r' for explicit integral floats like 1.0 or -0.0, which JSON.stringify never emits).
   assert(Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER,'SIGNATURE_NUMBER_RANGE')
   const n=Buffer.alloc(8);n.writeDoubleBE(v||0);tag('d');parts.push(n);return
  }
  if(Array.isArray(v)){tag('a');count(v.length);v.forEach(emit);return}
  const keys=ordered(v);tag('o');count(keys.length)
  for(const k of keys){emit(k);emit(v[k])}
 }
 emit([fp,b.manifest,ordered(b.files).map(name=>{
  const v=b.files[name],raw=bytes(v)
  return [name,typeof v==='string'?'utf8':'base64',raw.length,hash(raw)]
 })])
 return Buffer.concat(parts)
}
function validate(b){
 const version=b?.manifest?.version
 assert(typeof version==='string'&&version.length<=32&&/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version),'INVALID_PLUGIN_VERSION: expected three decimal components, <=32 characters')
 assert(check('bundle.v2.json',b),'bundle or manifest schema mismatch')
 const {manifest:m,files}=b,c=m.contributions
 assert(Buffer.byteLength(JSON.stringify(m))<=131072&&Object.keys(files).length<=256,'manifest or table too large')
 assert(c.panel||c.web||c.tool,'missing contribution')
 if(c.web)assert(typeof files['index.html']==='string'&&files['index.html'],'missing index.html')
 if(c.tool)assert(typeof files['tool.ps1']==='string'&&files['tool.ps1']&&m.permissions.includes('tools.execute'),'invalid tool')
 const seen=new Set()
 let total=0
 for(const [name,value] of Object.entries(files)){
  const key=name.toLowerCase(),parts=name.split('/')
  assert(!seen.has(key)&&!key.startsWith('__host/')&&Buffer.byteLength(name)<=240&&parts.length<=12&&
   parts.every(s=>/^(?!\.)[\p{L}\p{N}._ -]+(?<![ .])$/u.test(s))&&
   (name==='index.html'||(name==='tool.ps1'&&c.tool)||/\.(css|m?js|json|md|png|jpe?g|gif|webp|svg|mp3|wav|ogg|m4a)$/i.test(name)),'invalid asset '+name)
  seen.add(key)
  const raw=bytes(value)
  total+=raw.length
  assert(raw.length<=(name==='tool.ps1'?10000:name.endsWith('.md')?262144:4<<20)&&total<=8<<20,'asset size limit')
  assert(!/-----BEGIN [^-\r\n]*PRIVATE KEY-----/.test(raw.toString('utf8')),'private key in assets')
 }
 return b
}
function pack(dir){
 const files=Object.create(null)
 function walk(rel){
  const stat=fs.lstatSync(path.join(dir,rel))
  assert(!stat.isSymbolicLink(),'links are forbidden')
  if(stat.isDirectory()){
   for(const name of fs.readdirSync(path.join(dir,rel)))walk(rel?rel+'/'+name:name)
   return
  }
  assert(stat.isFile()&&stat.size<=4<<20,'invalid file')
  if(rel==='plugin.json'||rel==='plugin.signature.json')return
  const raw=fs.readFileSync(path.join(dir,rel)),text=raw.toString('utf8')
  files[rel]=Buffer.from(text).equals(raw)?text:{base64:raw.toString('base64')}
 }
 walk('')
 return validate({manifest:read(path.join(dir,'plugin.json')),files})
}
function rawKey(key){
 assert(key.asymmetricKeyType==='ed25519','Ed25519 required')
 return Buffer.from(key.export({format:'jwk'}).x,'base64url')
}
function sign(b,key){
 validate(b);assert(!b.signature,'pack unsigned input first')
 const raw=rawKey(crypto.createPublicKey(key))
 const value=crypto.sign(null,payload(b,hash(raw)),key).toString('base64')
 return {...b,signature:{format:'ed25519-v1',publicKey:raw.toString('base64'),value}}
}
function verify(b,expected){
 validate(b);assert(b.signature,'unsigned')
 const raw=bytes({base64:b.signature.publicKey}),fp=hash(raw)
 const key=crypto.createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:raw.toString('base64url')}})
 assert(crypto.verify(null,payload(b,fp),key,bytes({base64:b.signature.value})),'invalid signature')
 assert(!expected||expected===fp,'fingerprint mismatch')
 return fp
}
module.exports={verify,validate,pack,sign}
if(require.main===module)try{
 const [cmd,a,b,c,d]=process.argv.slice(2)
 switch(cmd){
  case 'keygen':{
   const pair=crypto.generateKeyPairSync('ed25519')
   write(a,pair.privateKey.export({format:'pem',type:'pkcs8'}))
   write(b,pair.publicKey.export({format:'pem',type:'spki'}))
   console.log(hash(rawKey(pair.publicKey)));break
  }
  case 'pack':save(b,pack(a));break
  case 'validate':{const v=validate(read(a));if(v.signature)verify(v);console.log('OK',v.manifest.id);break}
  case 'sign':{
   const v=sign(read(a),crypto.createPrivateKey(fs.readFileSync(b)))
   console.log(verify(v));save(c,v);if(d)save(d,v.signature);break
  }
  case 'verify':console.log(verify(read(a),b));break
  default:throw Error('keygen PRIVATE PUBLIC | pack DIR OUT | validate BUNDLE | sign BUNDLE PRIVATE OUT [SIDECAR] | verify SIGNED [FINGERPRINT]')
 }
}catch(e){console.error(e instanceof SyntaxError?'Invalid JSON':e.message);process.exitCode=1}

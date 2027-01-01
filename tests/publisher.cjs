// Exercise the CLI using throwaway test keys outside the repository.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict')
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'mh-sign-'))
const script=path.resolve('SDK/publisher.cjs')
const run=(...args)=>cp.execFileSync(process.execPath,[script,...args],{cwd,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim()
try{
 const fingerprint=run('keygen','test.key','public.pem')
 assert.match(fingerprint,/^[a-f0-9]{64}$/)
 assert.throws(()=>run('keygen','test.key','other.pem'))
 run('pack',path.resolve('SDK/examples/hello-plugin'),'plain.json')
 run('validate','plain.json')
 assert.throws(()=>run('verify','plain.json'))
 assert.equal(run('sign','plain.json','test.key','signed.json','plugin.signature.json'),fingerprint)
 assert.equal(run('verify','signed.json',fingerprint),fingerprint)
 assert.throws(()=>run('verify','signed.json','0'.repeat(64)))
 run('validate','signed.json')
 const b=JSON.parse(fs.readFileSync(path.join(cwd,'signed.json')))
 for(const version of ['1.0.0-beta.1','+1.0.0','1.2','1.2.3.4']){
  assert.throws(()=>require(script).validate({...b,manifest:{...b.manifest,version}}),/INVALID_PLUGIN_VERSION/)
 }
 b.manifest.name+='!'
 fs.writeFileSync(path.join(cwd,'bad.json'),JSON.stringify(b))
 assert.throws(()=>run('verify','bad.json'))
 console.log('PASS offline keygen, pack, validate, sign, verify, wrong fingerprint, tamper')
}finally{fs.rmSync(cwd,{recursive:true,force:true})}

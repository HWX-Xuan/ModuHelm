const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
async function register({call,dir}){
 const models=[]
 for(const max of [1,100]){
  const manifest={id:'scope-'+max,name:'Scope',version:'1',kind:'chat',hosting:'partial',protocol:'exec',
   command:[process.execPath,'-e',"const r=JSON.parse(require('fs').readFileSync(0)).request;console.log(JSON.stringify({text:'review '+r.threshold}))"],
   parameters:[{key:'threshold',type:'number',scope:'generation',min:0,max,default:max/2}]}
  const {engine}=await call('/api/engines',{name:manifest.id,adapter:'declarative',manifest})
  const file=path.join(dir,manifest.id+'.onnx')
  fs.writeFileSync(file,'fixture')
  models.push(await call('/api/models',{name:'Scope',path:file,kind:'chat',engineId:engine.id,parameterDefaults:{threshold:max*.8}}))
 }
 return models
}
module.exports=register
if(require.main===module)start(async h=>{
 const [a,b]=await register(h)
 assert.notEqual(a.id,b.id)
 const resolve=(m,v)=>h.call('/api/params/resolve',{model:m.id,sessionOverride:v})
 await assert.rejects(resolve(a,{threshold:50}))
 assert.equal((await resolve(b,{threshold:50})).values.threshold,50)
 assert.equal((await resolve(a,{})).values.threshold,.8)
 const run=async(m,n,session)=>{
  const j=await h.wait((await h.call('/api/jobs',{kind:'chat',session,model:m.id,messages:[{role:'user',content:'check'}],parameterLayers:{userPreset:{threshold:.4},sessionOverride:{threshold:n}}})).id)
  assert.equal(j.result?.text,'review '+n,JSON.stringify(j.error))
  assert.equal(j.parameters.params.find(d=>d.key==='threshold').source,'sessionOverride')
 }
 await run(a,0,'one');await run(b,90,'one')
 await Promise.all([run(a,.4,'one'),run(b,99,'two')])
 console.log('PASS scoped targets and exec requests')
}).catch(e=>{console.error(e);process.exitCode=1})

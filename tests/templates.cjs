const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
const {bundles}=require('../SDK/examples/services/chain.cjs')
start(async h=>{
 const api=require('./services.cjs')(h)
 const request=(action,asset,opts={},code)=>api('templates',{action,asset,...opts},code)
 const privateData={apiKey:'sk-private',permissions:['tools.execute'],weights:__filename,path:h.dir}
 const [model]=await require('./scoped.cjs')(h)
 const bundle=bundles[3],id=bundle.manifest.id
 const plugin=(action,opts)=>api('plugins',{action,id,...opts})
 const {digest}=await plugin('preview',{bundle})
 await plugin('install',{bundle,digest});await plugin('trust',{digest,trusted:true})
 await plugin('grant',{permissions:['tools.execute'],digest});await plugin('enable')
 await api('services',{action:'bind',pluginId:id})
 for(const raw of [{kind:'layout',preset:'dual'},{kind:'agent',mode:'plan',display:'observe'},
  {kind:'workflow',steps:[{service:'ocr@1',pause:true,...privateData}],fileInput:true}]){
  const asset=await request('export',{...raw,...privateData})
  assert.doesNotMatch(JSON.stringify(asset),/sk-private|tools.execute|weights|templates.cjs|[\\]/)
  const missing=await request('preview',asset)
  assert.equal(missing.missing.length,raw.kind==='layout'?0:1)
  const bindings={model:model.id,source:__filename}
  const check=await request('preview',asset,{bindings})
  assert.deepEqual(check.missing,[])
  await request('preview',{...asset,...privateData},{bindings},400)
  await request('import',asset,{bindings,...check,confirm:check.confirm.slice(1)},400)
  const saved=await request('import',asset,{...check,bindings})
  assert.deepEqual(saved.asset,asset)
  if(raw.kind==='workflow'){
   assert.deepEqual(asset.steps,[{service:'ocr@1',input:'source',output:'out1',pause:true}])
   assert.equal(asset.requirements[0].plugin,id)
   await plugin('revoke',{permissions:['tools.execute'],digest})
   assert((await request('preview',asset,{bindings})).missing.length)
   await request('import',asset,{...check,bindings},400)
  }
 }
 const all=await request('list')
 assert.equal(all.length,3);assert(!JSON.stringify(all).includes('templates.cjs'))
 console.log('PASS three portable assets, sanitization, binding, preview and revoke')
}).catch(e=>{console.error(e);process.exitCode=1})

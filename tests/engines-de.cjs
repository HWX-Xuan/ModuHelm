const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {cases,question}=require('./context-bench.cjs'),submit=require('./folds.cjs')
const create=async h=>{
 const script="const m=JSON.parse(require('fs').readFileSync(0)).request.messages;setTimeout(()=>console.log(JSON.stringify({text:m.at(-1).content.includes('代号是什么')?(JSON.stringify(m).includes('青石')?'青石':'未知')+' · '+m.length:'已记录'})),m.at(-1).content.includes('代号是什么')?700:0)"
 const manifest={id:'test-folded',name:'Context fixture',version:'1',kind:'chat',hosting:'partial',protocol:'exec',command:[process.execPath,'-e',script]}
 const {engine}=await h.call('/api/engines',{name:manifest.name,adapter:'declarative',manifest})
 const file=path.join(h.dir,'context.onnx');fs.writeFileSync(file,'fixture')
 return (await h.call('/api/models',{name:'Context fixture',path:file,kind:'chat',engineId:engine.id})).id
}
async function setup(h,model,session,count){
 for(let i=0;i<count;i++){
  const text=cases.long[i*2].content
  const {id}=await h.call('/api/jobs',{kind:'chat',session,model,conversation:{},messages:[{role:'user',content:text}]})
  let j
  for(let tries=0;tries<100;tries++){
   j=await h.call('/api/jobs/'+id)
   if(j.state==='done')break
   await h.pause(40)
  }
  assert.equal(j.state,'done',JSON.stringify(j.error))
 }
}
module.exports={create,setup,question}
if(require.main===module)start(async h=>{
 const model=await create(h),session='clong',api=require('./services.cjs')(h)
 const bind=(engine,code)=>api('context/engine',{session,action:'bind',engine},code)
 await setup(h,model,session,40)
 const opts={session,model,kind:'chat',messages:cases.long,scopedContext:{context_limit:2048,reserve_output:256,context_policy:'basic'}}
 const measure=async()=>{
  const times=[];let v
  for(let i=0;i<15;i++){
   const t=performance.now();v=await h.call('/api/context/plan',opts);times.push(performance.now()-t)
  }
  times.sort((a,b)=>a-b)
  console.log(v.engine.id,v.afterTokens,'median',times[7].toFixed(2),'ms','recall',v.engine.recall.length)
  return {v,median:times[7]}
 }
 const base=await measure()
 await bind('official-folded',400)
 const folds=(action,extra={})=>api('context/folds',{session,action,confirm:true,...extra})
 await folds('grant')
 await bind('official-folded')
 const disabled=await h.call('/api/context/plan',{...opts,scopedContext:{context_policy:'off'}})
 assert.equal(disabled.engine.folds.length,0)
 const exp=await measure()
 assert(exp.v.afterTokens<base.v.afterTokens)
 assert(exp.v.engine.recall.length===1&&exp.v.fragments.some(x=>x.kind==='recall'&&x.decision==='kept'))
 assert(exp.median<base.median+50)
 const job=await h.call('/api/jobs',{...opts,conversation:{}})
 await bind('official-default',400)
 const j=await h.wait(job.id)
 assert.equal(j.state,'done',JSON.stringify(j.error))
 assert.match(j.result.text,/青石/)
 assert.equal(j.input.messages.length,81)
 assert.equal(j.result.text,'青石 · '+j.input.context.messages.length)
 console.log('adapter',j.result.text,'raw',j.input.messages.length,'projected',j.context.afterTokens)
 const fold=j.context.engine.folds[0]
 await folds('restore',{id:fold.id})
 const tree=async()=>(await h.call('/api/conversations')).sessions.find(s=>s.id===session).path
 const old=await tree()
 await bind('official-default')
 assert.deepEqual(await tree(),old)
 const bundle=require('../SDK/examples/services/chain.cjs').bundles[1]
 bundle.files['context-engine.v1.json']=JSON.stringify({major:1,recent:1,recallLimit:128})
 const id=bundle.manifest.id,plugin=(action,v)=>api('plugins',{id,action,...v})
 const {digest}=await plugin('preview',{bundle})
 await plugin('install',{bundle,digest});await plugin('trust',{digest,trusted:true});await plugin('grant',{permissions:['tools.execute'],digest});await plugin('enable')
 const registered=await api('context/engine',{action:'register',pluginId:id})
 await bind(registered.id)
 const custom=await submit(h,model,session,'北港项目')
 assert.equal(custom.context.engine.id,registered.id)
 assert(!custom.context.engine.folds.some(f=>f.sourceNodeIds.some(id=>fold.sourceNodeIds.includes(id))))
 await plugin('disable',{digest})
 assert.equal((await h.call('/api/context/plan',opts)).error.code,'CONTEXT_UNAVAILABLE')
 await bind('official-default')
 console.log('PASS scoped contract, lock, source restoration, registered policy, disable')
}).catch(e=>{console.error(e);process.exitCode=1})

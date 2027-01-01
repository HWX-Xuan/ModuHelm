const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
const {fact}=require('./context-bench.cjs')
async function submit(h,model,session,text,opts={},extra={}){
 const j=await h.wait((await h.call('/api/jobs',{kind:'chat',session,model,messages:[{role:'user',content:text}],conversation:opts,...extra})).id)
 assert.equal(j.state,'done',JSON.stringify(j.error));return j
}
module.exports=submit
if(require.main===module)start(async h=>{
 const api=require('./services.cjs')(h),session='ctree'
 const [m]=await require('./scoped.cjs')(h)
 const send=(text,opts)=>submit(h,m.id,session,text,opts)
 const folds=(action,v={},code)=>api('context/folds',{action,session,...v},code)
 const tree=(action,v)=>api('conversations',{session,action,...v})
 await submit(h,m.id,'coutside','北港私有资料')
 await send(fact);await send(fact)
 await folds('list',{},400);await folds('grant',{confirm:true})
 await assert.rejects(h.call('/api/context/folds',{action:'list',session}))
 const first=(await folds('list')).folds[0]
 await send('中间轮次');await send('进度记录')
 await send('分支A金色')
 const active=await folds('list'),root=active.folds.find(x=>x.level===2)
 assert(root.sourceRevision&&root.branchId===active.tip&&root.sourceNodeIds.length===5)
 assert.equal((await folds('expand',{id:first.id})).originals.length,2)
 const result=await folds('recall',{query:'北港',budget:80})
 assert.equal(result.hits.length,1);assert(!JSON.stringify(result).includes('私有'))
 assert(result.spent<=80&&result.spent>0&&result.hits[0].basis==='fts5-phrase')
 assert.equal((await folds('recall',{query:'北港',budget:1})).hits.length,0)
 await send('分支B蓝色',{edit:active.tip,expected:active.tip})
 const other=await folds('list')
 assert(!JSON.stringify(other).includes('金色'))
 await folds('expand',{id:root.id},400)
 assert.equal((await folds('recall',{query:'金色'})).hits.length,0)
 await tree('switch',{node:active.tip,expected:other.tip})
 const restored=await folds('restore',{id:root.id})
 assert.equal(restored.originals[4].content,'分支A金色')
 assert((await folds('list')).folds.every(x=>x.restored))
 await folds('revoke');await folds('expand',{id:root.id},400)
 await folds('grant',{confirm:true});await folds('expand',{id:root.id},400)
 const newId=(await folds('list')).folds[0].id
 await tree('meta',{op:'workspace',workspace:h.dir})
 await folds('expand',{id:newId},400)
 await folds('grant',{confirm:true})
 assert.equal((await folds('recall',{query:'北港'})).spent,0)
 await tree('meta',{op:'workspace',workspace:''});await folds('grant',{confirm:true})
 const last=(await folds('list')).folds[0].id
 await tree('delete',{expected:active.tip,confirm:true})
 await folds('expand',{id:last},400);await folds('recall',{query:'北港'},400)
 console.log('PASS branch, revision, append, restore, FTS, duplicate, isolation, budget, revoke, delete')
}).catch(e=>{console.error(e);process.exitCode=1})

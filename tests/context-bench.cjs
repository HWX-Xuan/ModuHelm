const {start}=require('./helper.cjs'),assert=require('node:assert/strict'),fs=require('node:fs')
const msg=(content,role='user')=>({role,content})
const fact='北港项目代号是青石',question='北港项目的代号是什么？'
const turns=Array.from({length:40},(_,i)=>[msg((i===1?fact:'第'+i+'次讨论')+'。'+'项目进度正常。'.repeat(12)),msg('已记录','assistant')]).flat()
const cases={
 long:turns.concat(msg(question)),
 tool:[msg('读取'),msg('日志'.repeat(4000),'tool'),msg('总结')],
 image:[msg([{type:'text',text:'图片'},{type:'image_url',image_url:{url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}}])],
 branchA:[msg(fact),msg('改为蓝石'),msg(question)],
 branchB:[msg(fact),msg('改为红石'),msg(question)],
 pronoun:[msg(fact),msg('已记录','assistant'),msg('它是什么颜色？')],
 deleted:[msg(question)]
}
module.exports={cases,question,fact}
if(require.main===module) start(async h=>{
 const [model]=await require('./scoped.cjs')(h),metrics={}
 for(const [name,list] of Object.entries(cases)){
  const times=[]
  let plan
  for(let i=0;i<9;i++){
   const start=performance.now()
   plan=await h.call('/api/context/plan',{model:model.id,kind:'chat',session:'bench',messages:[msg('据实回答','system'),...list],scopedContext:{context_limit:2048,reserve_output:256,context_policy:'basic'}})
   times.push(performance.now()-start)
  }
  const {budget,fragments,beforeTokens,afterTokens}=plan
  assert.equal(budget.inputLimit,1772);assert.equal(budget.cost,null);assert(!plan.over)
  assert.equal(budget.knownSubtotal,afterTokens)
  assert(fragments.every(x=>x.reason&&x.decision))
  if(name==='image')assert.equal(fragments.find(x=>x.kind==='image').tokens,null)
  if(name==='tool')assert(fragments.some(x=>x.kind==='toolResult'&&x.decision==='compressed'))
  if(name==='long')assert(fragments.some(x=>x.kind==='summary')&&fragments.some(x=>x.decision==='removed'))
  times.sort((a,b)=>a-b)
  metrics[name]={beforeTokens,afterTokens,removedTurns:plan.removedTurns,unknownImages:plan.imageBudget.unknownCount,planMedianMs:+times[4].toFixed(2),actualUsage:null,cost:null}
 }
 if(process.argv.includes('--record'))fs.writeFileSync('docs/reports/context-baseline.json',JSON.stringify(metrics,null,2)+'\n')
 else for(const [k,v] of Object.entries(require('../docs/reports/context-baseline.json')))assert.deepEqual({...metrics[k],planMedianMs:v.planMedianMs},v)
 console.log(metrics)
}).catch(e=>{console.error(e);process.exitCode=1})

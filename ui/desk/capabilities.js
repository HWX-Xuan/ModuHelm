// One host-owned view for versioned contracts. No provider HTML or code is loaded.
function mountCapabilities(w){
 const host=w.querySelector('.workTool')
 host.classList.add('capDesk')
 host.innerHTML=`
  <div class="row wrap"><select aria-label="能力提供者" class="grow capTarget"></select>
   <button class="box capRefresh">刷新</button><select aria-label="作业历史" class="capHistory"></select></div>
  <strong class="nativeRisk" hidden></strong><div class="row wrap"><span class="capIdentity"></span><p class="muted capInfo"></p></div>
  <div class="capFields"></div>
  <textarea class="capText" aria-label="原文" placeholder="输入原文"></textarea>
  <div class="row wrap"><button class="primary capRun">运行</button><button class="box capStop" disabled>取消</button>
    <button class="box capCompare" disabled>用当前聊天模型复核</button><span class="capState muted" role="status"></span></div>
  <div class="capColumns"><section class="capResult"></section><section class="capReview" hidden></section></div>`
 const $=s=>host.querySelector(s), target=$('.capTarget'),history=$('.capHistory'),input=$('.capText'),fields=$('.capFields'),state=$('.capState')
 const result=$('.capResult'),review=$('.capReview'),run=$('.capRun'),stop=$('.capStop'),compare=$('.capCompare')
 const action=(op,r={})=>api('capability/'+op,r)
 const guard=fn=>async(...args)=>{try{await fn(...args)}catch(e){state.textContent=e.message}}
 const raw=(label,v)=>'<details><summary>'+esc(label)+'</summary><pre>'+esc(JSON.stringify(v,null,2))+'</pre></details>'
 let providers=[],selected,active,busy=false,selectSeq=0,refreshSeq=0,historySeq=0,openJobSeq=0,revision=makeId(),job,source='',rows=[],decisions=[],cut=0,format='diff'
 const session=cur()?.id||'workbench'
 function options(el,items){el.replaceChildren(...items.map(([v,t])=>new Option(t,v)))}
 function setBusyUI(locked){
  target.disabled=history.disabled=$('.capRefresh').disabled=locked
  run.disabled=locked||!selected?.authorized||!selected?.runnable
 }
 async function refreshHistory(){
  const seq=++historySeq
  const jobs=(await action('job')).jobs.sort((a,b)=>b.created-a.created)
  if(seq!==historySeq||!w.isConnected)return
  options(history,[['','作业历史'],...jobs.map(j=>[j.id,new Date(j.created).toLocaleTimeString()+' · '+j.binding.declaration.operation+' · '+j.state+' · '+j.id.slice(0,6)])])
 }
 async function select(){
  const seq=++selectSeq
  const p=selected=providers.find(p=>p.id===target.value)
  fields.replaceChildren()
  run.disabled=true
  $('.nativeRisk').hidden=!p?.nativeWarning
  $('.nativeRisk').textContent=p?.nativeWarning||''
  const idSlot=$('.capIdentity')
  if(idSlot&&typeof trustBadgeHTML==='function')idSlot.innerHTML=p?.identity?trustBadgeHTML({identity:p.identity}):''
  $('.capInfo').textContent=!p?'暂无已登记能力。可从 SDK 登记本机适配器。':
   [p.declaration.contract+' @'+p.declaration.major,p.engineId+' · '+p.engineRevision,p.authorized?'已授权':'已停用或需重新授权',
    p.runnable?'可运行':p.changed?'运行文件已变化，需要重绑':'缺少依赖 '+p.missing.join(', '),p.verified?'已运行验证':'尚未验证'].join(' · ')
  if(!p?.authorized||!p.runnable)return
  const resolved=await action('resolve',{id:p.id,generation:p.generation})
  if(seq!==selectSeq||p!==selected||!w.isConnected)return
  p.key=pcKey(session,resolved.target)
  const vals=S.scopedParams?.[p.key]||{}
  const current=await action('resolve',{id:p.id,generation:p.generation,sessionOverride:vals})
  if(seq!==selectSeq||selected!==p||!w.isConnected)return
  fields.innerHTML=current.params.map(d=>pcRow(d,vals)).join('')
  for(const el of fields.querySelectorAll('[data-pc-key]')){
   el.oninput=()=>el.dataset.set='1'
   el.parentNode.querySelector('[data-reset]').onclick=()=>{el.value='';delete el.dataset.set;el.focus()}
  }
  run.disabled=busy||!!active
 }
 async function refresh(){
  const seq=++refreshSeq
  const old=target.value
  const list=(await action('list')).capabilities.filter(p=>!p.legacy)
  if(seq!==refreshSeq||!w.isConnected)return
  providers=list
  options(target,providers.map(p=>[p.id,(p.model?.name||p.declaration.provider)+' · '+p.declaration.operation+' · '+p.id.slice(0,8)]))
  if(providers.some(p=>p.id===old))target.value=old
  await select()
  if(seq!==refreshSeq||!w.isConnected)return
  if(job)draw()
  await refreshHistory()
 }
 function draw(){
  if(!job?.result)return
  const out=job.result.output,d=job.binding.declaration
  result.innerHTML='<h3>'+esc(d.operation)+' · '+esc(job.binding.engineId)+'</h3>'+
    raw('原始结果',out)+raw('有效参数与来源',job.parameters)+raw('产物信息',job.result.artifact)
  if(!providers.some(p=>p.id===job.binding.id&&p.authorized&&p.generation===job.binding.generation)){
   result.insertAdjacentHTML('afterbegin','<p class="warn">提供者已变更或停用，已恢复默认视图</p>')
   artifactView(result,job.result.artifact,action)
   return
  }
  if(d.output.schema!=='edits-v1.json'||!d.views.includes('diff')){
   if(Array.isArray(out)&&d.views.includes('table'))result.innerHTML+='<table>'+out.map(o=>'<tr>'+Object.values(o).map(v=>'<td>'+esc(String(v))+'</td>').join('')+'</tr>').join('')+'</table>'
   else artifactView(result,job.result.artifact,action)
   return
  }
  if(revision!==out.sourceRevision||input.value!==source){
   result.insertAdjacentHTML('afterbegin','<p class="warn">原文已变更，请重新校对</p>')
   return
  }
  const accepted=rows.filter((_,i)=>decisions[i]==='accept')
  result.innerHTML+=`<div class="row wrap"><label>置信度 <output>${cut}%</output>
   <input type="range" aria-label="最低置信度" min="0" max="100" value="${cut}"></label>
   <button class="box" data-format>${format==='diff'?'表格':'差异'}</button></div>
   <div class="capEdits"></div><h4>采纳后预览</h4><pre class="capPreview"></pre>`
  $('.capPreview').textContent=editKit.applyEdits(source,revision,{...out,edits:accepted})
  result.querySelector('[data-format]').onclick=()=>{format=format==='diff'?'table':'diff';draw()}
  function filter(){
   result.querySelector('output').textContent=cut+'%'
   const table=format==='table'
   const ignored=[]
   const html=rows.map((e,i)=>{
    if(e.confidence*100<cut)return ''
    const conflict=rows.some((x,k)=>k!==i&&editKit.overlaps(e,x))
    const blocked=accepted.some(x=>editKit.overlaps(e,x))
    const label=decisions[i]==='accept'?'已采纳':decisions[i]==='reject'?'已拒绝':''
    const cells=['['+e.start+', '+e.end+')','<del>'+esc(source.slice(e.from,e.to))+'</del> → <ins>'+esc(e.replacement)+'</ins>',
     Math.round(e.confidence*100)+'% · '+esc(e.reason),conflict?'<span class="warn">重叠冲突</span>':'',
     label?label+' <button class="box" data-do="undo">撤销</button>':'<button class="box" data-do="accept" '+(blocked?'disabled':'')+'>采纳</button> <button class="box" data-do="reject">拒绝</button>']
    cells[4]='<div class="capActions">'+cells[4]+'</div>'
    const tag=table?'tr':'div',cell=table?'td':'span'
    const row='<'+tag+' class="capEdit" data-index="'+i+'">'+cells.map(c=>'<'+cell+'>'+c+'</'+cell+'>').join('')+'</'+tag+'>'
    if(decisions[i]==='reject'){ignored.push(row);return ''}
    return row
   }).join('')
   const group=body=>!body?'':table?'<table><thead><tr><th>字节</th><th>建议</th><th>置信度与原因</th><th>冲突</th><th>操作</th></tr></thead><tbody>'+body+'</tbody></table>':body
   $('.capEdits').innerHTML=group(html)+(ignored.length?'<details><summary>已忽略 '+ignored.length+' 项</summary>'+group(ignored.join(''))+'</details>':'')||'当前条件下没有修改建议'
  }
  $('.capEdits').onclick=e=>{
   const b=e.target.closest('[data-do]')
   if(!b||input.value!==source||revision!==out.sourceRevision)return
   decisions[+b.closest('[data-index]').dataset.index]=b.dataset.do==='undo'?'':b.dataset.do
   draw()
  }
  result.querySelector('input').oninput=e=>{cut=+e.target.value;filter()}
  filter()
 }
 async function follow(j){
  active=j.id;stop.disabled=false;setBusyUI(true)
  try{
   while(['queued','running','waiting'].includes(j.state)){
    state.textContent=(j.progress?.stage||'排队')+' · 进度未知'
    await new Promise(r=>setTimeout(r,180))
    if(!w.isConnected)return
    j=await action('job',{id:j.id})
   }
   state.textContent=j.state==='done'?'已完成':j.state==='cancelled'?'已取消':j.error?.message||j.state
   job=j;rows=[];decisions=[];cut=0;format='diff'
   if(j.state==='done'){
    if(j.binding.declaration.output.schema==='edits-v1.json')rows=editKit.ranges(source,j.input.snapshot.revision,j.result.output)
    compare.disabled=false
    draw()
   }
  }finally{
   active=null;stop.disabled=true;setBusyUI(busy)
   await refreshHistory()
  }
 }
 input.oninput=()=>{revision=makeId();if(job)draw()}
 run.onclick=guard(async()=>{
  if(busy||active||!selected)return
  const p=selected,vals=pcRead(fields)
  const binding={id:p.id,generation:p.generation,sessionOverride:vals}
  busy=true;setBusyUI(true)
  try{
   const resolved=await action('resolve',binding)
   if(p!==selected||active||!w.isConnected)return
   ;(S.scopedParams??={})[p.key]=vals;save()
   fields.querySelectorAll('.pcInfo').forEach((info,i)=>{
    const holder=document.createElement('div');holder.innerHTML=pcRow(resolved.params[i],vals)
    info.replaceWith(holder.querySelector('.pcInfo'))
   })
   source=input.value;job=null;result.replaceChildren();review.hidden=true;compare.disabled=true
   const invoked=await action('invoke',{...binding,text:source,revision})
   busy=false
   await follow(invoked)
  }finally{
   busy=false;if(!active)setBusyUI(false)
  }
 })
 stop.onclick=guard(async()=>{await action('cancel',{id:active});state.textContent='已请求取消'})
 host.openJob=async id=>{
  if(busy||active)return
  const seq=++openJobSeq
  busy=true;setBusyUI(true)
  try{
   const j=await action('job',{id})
   if(seq!==openJobSeq||!w.isConnected)return
   const snap=j.input.snapshot
   const v=await action('read',{...snap,length:snap.bytes})
   if(seq!==openJobSeq||!w.isConnected)return
   source=input.value=new TextDecoder().decode(Uint8Array.from(atob(v.base64),x=>x.charCodeAt(0)))
   revision=snap.revision;result.replaceChildren();review.hidden=true;compare.disabled=true
   busy=false
   if(['queued','waiting','running'].includes(j.state))guard(follow)(j)
   else await follow(j)
  }finally{
   busy=false;if(!active)setBusyUI(false)
  }
 }
 history.onchange=guard(async()=>{if(history.value)await host.openJob(history.value)})
 compare.onclick=guard(async()=>{
  const r=cur(),m=services[r?.model],original=job
  if(!m||m.kind!=='chat'||m.cloud)throw Error('请在会话选择本机聊天模型')
  if(input.value!==source||revision!==job.input.snapshot.revision)throw Error('原文已变更，请重新运行')
  const layers=pcLayers(r,m)
  compare.disabled=true
  try{
   let j=await action('invoke',{legacy:true,id:m.id,target:layers.target,request:{parameterLayers:layers,messages:[{role:'user',content:source}]}})
   review.hidden=false;review.textContent='复核中 · '+m.name
   while(['running','waiting','queued'].includes(j.state)){
    await new Promise(r=>setTimeout(r,250))
    if(job!==original||!w.isConnected)return
    j=await api('jobs/'+j.id)
   }
   if(job!==original)return
   review.innerHTML='<h3>'+esc(m.name)+' · 人工比对</h3><pre>'+esc(j.result?.text||j.error?.message||j.state)+'</pre>'+raw('原始结果',j.result)+raw('有效参数与来源',j.parameters)
  }finally{compare.disabled=false}
 })
 target.onchange=guard(select)
 $('.capRefresh').onclick=guard(refresh)
 host.ready=refresh()
 host.ready.catch(e=>state.textContent=e.message)
}
function artifactView(el,meta,action){
 el.insertAdjacentHTML('beforeend','<p class="muted">没有专用预览 · '+esc(meta.contentType)+' · '+meta.bytes+' 字节</p><button class="box capSave">保存文件</button> <span role="status" class="capSaved"></span>')
 const button=el.querySelector('.capSave'),status=el.querySelector('.capSaved')
 button.onclick=async()=>{
  button.disabled=true
  let writer
  try{
   const suffix=meta.contentType.split('/')[1].replace(/[^a-z0-9]/gi,'').slice(0,12)
   const name=meta.artifactId+'.'+(suffix||'bin')
   if(window.showSaveFilePicker){
    const file=await window.showSaveFilePicker({suggestedName:name})
    writer=await file.createWritable()
   }else if(meta.bytes>64*1024*1024)throw Error('当前环境无法流式保存，请通过 SDK 分段读取')
   const chunks=[]
   for(let offset=0;offset<meta.bytes;){
    const part=await action('read',{artifactId:meta.artifactId,revision:meta.revision,offset,length:1048576})
    const bytes=Uint8Array.from(atob(part.base64),c=>c.charCodeAt(0))
    if(!bytes.length||part.sha256!==meta.sha256)throw Error('产物已变化')
    if(writer)await writer.write(bytes)
    else chunks.push(bytes)
    offset+=bytes.length
    status.textContent=offset+' / '+meta.bytes+' 字节'
   }
   if(writer){await writer.close();status.textContent='已保存'}
   else{
    const a=document.createElement('a')
    a.download=name;a.href=URL.createObjectURL(new Blob(chunks,{type:'application/octet-stream'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
    status.textContent='已提交下载'
   }
  }catch(e){
   if(writer)await writer.abort().catch(()=>{})
   status.textContent=e.name==='AbortError'?'已取消':e.message
  }finally{button.disabled=false}
 }
}

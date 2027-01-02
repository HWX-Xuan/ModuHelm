// Paths are immutable execution projections. Drafts live only in the owning pane.
const treeMap=new Map(),branchEdits=new Map()
const awaitingProjection=new Map()
const ackBusy=new Set()
let treeSeq=0,appliedTreeSeq=0
function invalidateTrees(){appliedTreeSeq=++treeSeq}
function reviewRequiredOf(id){
 const list=treeMap.get(id)?.reviewRequired
 return Array.isArray(list)?list:[]
}
function reviewSig(t){
 const list=Array.isArray(t?.reviewRequired)?t.reviewRequired:[]
 return JSON.stringify(list.map(x=>[x?.node||'',x?.source||'',x?.state||'']))
}
function applyTree(t){
 const prior=treeMap.get(t.id)
 treeMap.set(t.id,t)
 let r=entry(t.id)
 if(!r&&(t.path.length||t.reviewRequired?.length)&&/^[a-zA-Z0-9-]{1,100}$/.test(t.id)&&!(t.id in Object.prototype)&&!Object.hasOwn(utilities,t.id)){
  r=newRow(t.title||'对话',0,1);r.id=t.id;r.model=slotOf(t.model);r.workspace=t.workspace||''
  if(t.system!=null)S.opts[t.id+'_系统提示词']=t.system
  if(t.reasoningLevel)r.efforts={[t.model]:t.reasoningLevel}
  if(t.preset)S.agentPreset[t.id]=t.preset
  S.history[0].push(r)
 }
 if(!r)return false
 if(!services[r.model]&&slotOf(t.model)>=0)r.model=slotOf(t.model)
 if(t.mode&&!S.agentMode[r.id])S.agentMode[r.id]=t.mode
 const active=[...new Set(t.path.filter(n=>n.source.startsWith('harness_runs/')).map(n=>n.source.slice(13)))]
 for(const [runId,sid] of awaitingProjection)if(sid===t.id){
  if(active.includes(runId))awaitingProjection.delete(runId)
  else active.push(runId)
 }
 if(active.length||S.harnessRuns[r.id])S.harnessRuns[r.id]=active
 if(prior?.tip!==t.tip){if(typeof invalidateContextVersions==='function')invalidateContextVersions();else contextVersionCache=null}
 if(prior&&t.lastActivityAt>prior.lastActivityAt&&t.path.at(-1)?.state==='done'){
  if(focusId===t.id&&document.hasFocus())markOpened(t.id)
  else{
   say('已完成 · '+r.title)
   const last=t.path.at(-1),preview=String(last?.answer||'回复已完成').replace(/\s+/g,' ').trim().slice(0,120)
   maybeNotify('done',t.id,'已完成 · '+r.title,preview||'回复已完成','done:'+t.id+':'+t.tip)
  }
 }
 return prior?.tip!==t.tip||prior?.manualUnread!==t.manualUnread||prior?.pinnedAt!==t.pinnedAt||prior?.archivedAt!==t.archivedAt||prior?.lastReadAt!==t.lastReadAt||reviewSig(prior)!==reviewSig(t)
}
async function refreshTrees(){
 const seq=++treeSeq,result=await api('conversations')
 if(seq<=appliedTreeSeq)return false
 appliedTreeSeq=seq
 let changed=false
 for(const id of result.deleted||[])if(entry(id)){forgetRow(id);changed=true}
 for(const t of result.sessions)changed=applyTree(t)||changed
 return changed
}
function turnText(c){return Array.isArray(c)?c.filter(p=>p.type==='text'&&!p.localFile).map(p=>p.text).join('').trim():String(c||'')}
function contentToAttachments(c){
 if(!Array.isArray(c))return []
 const out=[]
 for(const p of c){
  if(p.type==='image_url'&&p.image_url?.url)out.push({kind:'image',name:'图片',ext:'png',bytes:0,url:p.image_url.url,part:p})
  else if(p.type==='text'&&p.localFile)out.push({kind:'file',name:p.localFile.name||'文件',ext:p.localFile.ext||'',bytes:p.localFile.bytes||0,path:p.localFile.path||'',part:p})
 }
 return out
}
function branchBtn(action,label,icon,disabled=false){
 return '<button class="treeAction" type="button" data-turn="'+action+'" title="'+esc(label)+'" aria-label="'+esc(label)+'" '+(disabled?'disabled':'')+'>'+I(icon)+'</button>'
}
function turnAttrs(id,n){return 'data-tree="'+esc(id)+'" data-node="'+esc(n.id)+'"'}
function turnLocked(id){
 const t=treeMap.get(id)
 return t?.path.some(n=>['running','queued','waiting','waiting_resource','waiting_approval','cancelling','interrupted'].includes(n.state))||reviewRequiredOf(id).length>0||entry(id)?.sending
}
function reviewStateLabel(state){
 return ({interrupted:'强杀 / 中断',unknown:'状态未知',running:'异常中断',waiting_approval:'中断于待审批',cancelling:'中断于停止中',waiting_resource:'中断于等待资源'})[state]||state||'待核实'
}
function reviewSourceKind(source){
 const s=String(source||'')
 if(s.startsWith('harness_runs/'))return 'Agent 运行'
 if(s.startsWith('jobs/'))return '模型任务'
 return '执行来源'
}
function reviewRequiredBannerHTML(r){
 const t=treeMap.get(r?.id),items=reviewRequiredOf(r?.id)
 if(!items.length)return ''
 const pathIds=new Set((t?.path||[]).map(n=>n.id))
 const rows=items.map(it=>{
  const src=String(it?.source||''),st=String(it?.state||''),nid=String(it?.node||'')
  const key=r.id+'|'+src+'|'+st
  const busy=ackBusy.has(key)
  const offBranch=nid&&!pathIds.has(nid)
  return `<div class="reviewRequiredRow">
   <div class="reviewRequiredInfo">
    <div class="row wrap"><b>${esc(reviewSourceKind(src))}</b><span class="chip warn">${esc(reviewStateLabel(st))}</span>${offBranch?'<span class="reviewBranchTag">非当前分支节点</span>':''}</div>
    <small class="muted">来源：<code>${esc(src||'未知')}</code>${nid?` · 节点：<code>${esc(nid.slice(0,12))}</code>`:''}</small>
   </div>
   <button type="button" class="primary mini" data-ack-session="${esc(r.id)}" data-ack-source="${esc(src)}" data-ack-state="${esc(st)}" ${busy?'disabled':''}>${busy?'正在归档…':'已核实，归档并解锁'}</button>
  </div>`
 }).join('')
 return `<section class="reviewRequiredBanner" role="alert" aria-label="待人工核实中断记录">
  <div class="reviewRequiredHead">
   <div class="row">${I('ShieldAlert')}<b>需要人工核实中断记录（${items.length} 项）</b></div>
   <p>检测到未正常结束的运行记录，当前会话已暂时锁定输入、分支切换、分叉与删除。请先核查工作区磁盘文件、终端命令输出及外部副作用；确认无风险后逐项归档并解锁。</p>
  </div>
  <div class="reviewRequiredList">${rows}</div>
 </section>`
}
async function acknowledgeReview(btn){
 const session=btn.dataset.ackSession||'',source=btn.dataset.ackSource||'',state=btn.dataset.ackState||''
 if(!session||!source)return
 const key=session+'|'+source+'|'+state
 if(ackBusy.has(key))return
 ackBusy.add(key)
 btn.disabled=true
 btn.textContent='正在归档…'
 try{
  const expected=treeMap.get(session)?.tip??''
  const out=await api('conversations',{action:'acknowledge',session,expected,source,state,confirmUnknown:true})
  invalidateTrees()
  const updated=out?.id?out:(out?.session?.id?out.session:null)
  if(updated)applyTree(updated)
  else await refreshTrees()
  await Promise.all([
   api('jobs').then(reconcile).catch(()=>{}),
   typeof harnessPoll==='function'?Promise.resolve(harnessPoll(true)).catch(()=>{}):Promise.resolve(),
  ])
  render();save()
  const left=reviewRequiredOf(session).length
  say(left?`已归档该项记录，还有 ${left} 项待核实`:'已核实并归档全部中断记录，会话已解锁')
 }catch(e){
  if(e?.status===409&&e?.code==='CONVERSATION_CHANGED'){
   say('对话状态已变化，已为你刷新最新记录，请核对后再操作')
   await Promise.all([refreshTrees().catch(()=>false),api('jobs').then(reconcile).catch(()=>{})])
   render()
   return
  }
  reportError(e)
 }finally{
  ackBusy.delete(key)
  if(btn.isConnected){btn.disabled=false;btn.textContent='已核实，归档并解锁'}
 }
}
function turnControls(id,n){
 if(!n)return ''
 const i=n.siblings.indexOf(n.id),len=n.siblings.length,lock=turnLocked(id)
 return '<div class="turnBar" '+turnAttrs(id,n)+'><span class="turnHover">'+branchBtn('copy','复制提问','Copy')+branchBtn('edit','编辑消息','Pencil',lock)+'</span>'+(len>1?'<span class="siblings">'+branchBtn('prev','上一分支','ChevronLeft',lock||i===0)+(i+1)+' / '+len+branchBtn('next','下一分支','ChevronRight',lock||i===len-1)+'</span>':'')+'</div>'
}
function replyControls(id,n,source){
 if(n?.state!=='done')return ''
 const res=source?.result||{},steps=(source?.steps||[]).filter(x=>x.type==='model'&&(x.round||1)===n.index+1)
 const usage=steps.length?steps.map(x=>x.usage):[res.usage]
 const sum=k=>usage.every(x=>Number.isFinite(x?.[k]))?usage.reduce((a,x)=>a+x[k],0):null
 const total=sum('total_tokens'),input=sum('prompt_tokens'),output=sum('completion_tokens')
 const ms=(source?.ended||0)-(source?.started||source?.created||0)
 const rows=[]
 if(n.snapshot)rows.push(['说明','复制的历史不计入用量'])
 else{
  if(input!=null)rows.push(['输入',input.toLocaleString()+' tok'])
  if(output!=null)rows.push(['输出',output.toLocaleString()+' tok'])
  if(steps.length)rows.push(['步数',steps.length+' 步'])
  if(res.tokens_s)rows.push(['生成速度',res.tokens_s.toFixed(1)+' tok/s'])
  if(res.first_ms!=null)rows.push(['首字延迟',res.first_ms+' ms'])
  if(ms>0)rows.push(['总耗时',(ms/1000).toFixed(1)+' s'])
  if(!rows.length)rows.push(['说明','上游未返回用量明细'])
 }
 const cardData=JSON.stringify({headline:n.snapshot?'历史快照':total!=null?total.toLocaleString()+' tokens':'用量未知',rows})
 const when=new Date(n.ended||n.created||0)
 return '<div class="replyBar" '+turnAttrs(id,n)+'>'+branchBtn('answer','复制结果','Copy')+branchBtn('fork','在新对话中分支','GitBranch',turnLocked(id))+'<button type="button" class="usageHover" data-usage-card="'+esc(cardData)+'" aria-label="用量">'+I('ChartNoAxesColumn')+(n.snapshot?'历史':total!=null?total+' tok':'未知')+'</button><time title="'+esc(when.toLocaleString())+'">'+when.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+'</time></div>'
}
let usageFloatEl=null,usageFloatBtn=null,usageHideTimer=0
function hideUsageFloat(){
 clearTimeout(usageHideTimer)
 if(usageFloatEl){usageFloatEl.remove();usageFloatEl=null;usageFloatBtn=null}
}
function showUsageFloat(btn){
 clearTimeout(usageHideTimer)
 const raw=btn?.dataset?.usageCard;if(!raw)return
 let data;try{data=JSON.parse(raw)}catch{return}
 const doc=btn.ownerDocument
 if(!usageFloatEl||usageFloatEl.ownerDocument!==doc){hideUsageFloat();usageFloatEl=doc.createElement('div');usageFloatEl.className='usageCardFloat';usageFloatEl.setAttribute('role','tooltip');doc.body.append(usageFloatEl)}
 usageFloatBtn=btn
 usageFloatEl.innerHTML=`<div class="icHead"><span class="icTitle">${I('ChartNoAxesColumn')}<b>本轮用量</b></span><span class="icMain">${esc(data.headline||'')}</span></div><div class="icRows">${(data.rows||[]).map(([k,v])=>`<div class="icRow"><span class="icLabel">${esc(k)}</span><span class="icVal">${esc(v)}</span></div>`).join('')}</div>`
 const rect=btn.getBoundingClientRect(),vw=doc.defaultView.innerWidth,vh=doc.defaultView.innerHeight
 const w=usageFloatEl.offsetWidth||240,h=usageFloatEl.offsetHeight||120
 const up=rect.top-h-10>8
 const left=Math.max(10,Math.min(vw-w-10,rect.left))
 usageFloatEl.style.left=left+'px'
 usageFloatEl.style.top=up?(rect.top-h-8)+'px':Math.min(vh-h-10,rect.bottom+8)+'px'
}
document.addEventListener('pointerover',e=>{
 const b=e.target.closest?.('.usageHover[data-usage-card]')
 if(b){showUsageFloat(b);return}
 if(usageFloatEl&&usageFloatEl.contains(e.target))clearTimeout(usageHideTimer)
})
document.addEventListener('pointerout',e=>{
 const b=e.target.closest?.('.usageHover[data-usage-card]')
 if(!b&&!(usageFloatEl&&usageFloatEl.contains(e.target)))return
 if(e.relatedTarget&&(usageFloatEl?.contains(e.relatedTarget)||usageFloatBtn?.contains(e.relatedTarget)))return
 usageHideTimer=setTimeout(hideUsageFloat,120)
})
document.addEventListener('focusin',e=>{
 const b=e.target.closest?.('.usageHover[data-usage-card]')
 if(b)showUsageFloat(b)
})
document.addEventListener('focusout',e=>{
 if(e.target.closest?.('.usageHover[data-usage-card]'))usageHideTimer=setTimeout(hideUsageFloat,100)
})
document.addEventListener('click',e=>{
 const b=e.target.closest?.('.usageHover[data-usage-card]')
 if(b){if(usageFloatBtn===b&&usageFloatEl)hideUsageFloat();else showUsageFloat(b);return}
 if(usageFloatEl&&!usageFloatEl.contains(e.target))hideUsageFloat()
})
document.addEventListener('scroll',()=>{if(usageFloatEl)hideUsageFloat()},true)
function autoGrowEdit(ta){
 if(!ta)return
 ta.style.height='auto'
 ta.style.height=Math.min(Math.max(ta.scrollHeight,58),Math.round(window.innerHeight*0.3))+'px'
}
function editHTML(id,n,d){
 return `<div class="turnEdit" ${turnAttrs(id,n)}>${attachPillsHTML(id,d.attachments,'data-turn="remove"')}<textarea aria-label="编辑消息" placeholder="修改消息内容…">${esc(d.q)}</textarea><div class="turnEditBar"><button type="button" class="turnEditAttach" data-turn="attach" title="添加文件或图片">${I('Paperclip')}<span>添加文件</span></button><span class="grow"></span><button type="button" class="box mini" data-turn="cancel">取消</button><button type="button" class="primary mini" data-turn="submit" ${d.busy?'disabled':''}>发送新分支</button></div></div>`
}
function treeTimeline(r){
 const t=treeMap.get(r.id),d=branchEdits.get(r.id)
 return t.path.map(n=>{
  let html=''
  const index=r.msg.findIndex(m=>n.source==='jobs/'+m.id)
  const run=n.source.startsWith('harness_runs/')&&harnessRuns[n.source.slice(13)]
  if(index>=0)html=message(r.msg[index],index,n)
  else if(run&&!n.index&&!t.path.some(x=>x.source===n.source&&x.index))html=harnessRunHTML(run,r,n)
  else html='<div class="user msg">'+userBubbleHTML(r.id,n.content,turnText(n.content))+'</div>'+turnControls(r.id,n)+'<article class="response"><div class="name row">'+I('Orbit')+esc(modelNameById(n.model))+'</div><div class="msg prose">'+chatMarkdown.render(n.answer||'',false)+'</div>'+replyControls(r.id,n,run)+'</article>'
  if(d?.id===n.id)html=editHTML(r.id,n,d)+html.slice(html.indexOf('<article'))
  return html
 }).join('')+harnessRunList(r).filter(v=>awaitingProjection.has(v.id)).map(v=>harnessRunHTML(v,r)).join('')
}
async function addEditPaths(r,paths){
 const d=branchEdits.get(r.id);if(!d||d.busy)return
 const room=8-d.attachments.length
 if(room<=0)return say('最多添加 8 个附件')
 d.busy=true
 try{
  const out=await api('attachments',{session:r.id,mode:harnessMode(r),paths:paths.slice(0,room)})
  for(const it of out.items||[])d.attachments.push(normalizeAttachmentItem(it))
 }finally{d.busy=false;render()}
}
async function addEditBrowserFiles(r,files){
 const d=branchEdits.get(r.id);if(!d||d.busy)return
 d.busy=true
 try{
  for(const f of [...files]){
   if(d.attachments.length>=8)throw Error('最多添加 8 个附件')
   if(/^image\/(png|jpeg|webp)$/.test(f.type)||/\.(png|jpe?g|webp)$/i.test(f.name)){
    if(f.size>10*1024*1024)throw Error('单张图片请控制在 10 MB 以内')
    d.attachments.push(await uploadFile(r,f))
   }else{
    if(f.size>512*1024)throw Error('浏览器模式下仅支持 512 KiB 以内的纯文本文件；大文件请在桌面端添加')
    const buf=new Uint8Array(await f.arrayBuffer())
    const binary=buf.some(b=>b===0||(b<9||(b>=14&&b<32)))||(buf.length>=5&&buf[0]===0x25&&buf[1]===0x50&&buf[2]===0x44&&buf[3]===0x46&&buf[4]===0x2d)
    if(binary)throw Error('请在桌面端添加二进制文件')
    const text=new TextDecoder('utf-8',{fatal:true}).decode(buf).replace(/^\uFEFF/,'')
    const ext=(f.name.split('.').pop()||'').toLowerCase()
    const meta={kind:'file',name:f.name,bytes:f.size,ext}
    d.attachments.push({...meta,part:{type:'text',localFile:meta,text:`[附件: ${f.name}]\n${text}`}})
   }
  }
 }catch(e){reportError(e)}finally{d.busy=false;render()}
}
async function sendEdit(r,d){
 if(!d.q.trim()&&!d.attachments.length)throw Error('请输入文字或添加文件')
 const q=d.q.trim(),mode=harnessMode(r),m=services[r.model],opts={...conversationOptions(r),expected:d.tip,edit:d.id}
 const parts=d.attachments.map(x=>x.part||(x.url?{type:'image_url',image_url:{url:x.url}}:null)).filter(Boolean)
 const messages=[{role:'user',content:parts.length?[{type:'text',text:q},...parts]:q}]
 const common={session:r.id,title:r.title,model:m.id,conversation:opts,messages,reasoningLevel:m.reasoningProfile?effortFor(r,m):undefined,...(fastFor(r,m)?{fast:true}:{})}
 if(mode==='chat'){
  const job=await api('jobs',{kind:'chat',...policyFor(r.model),...chatRequest(r,q),...common})
  jobs=[job,...jobs.filter(j=>j.id!==job.id)]
 }else{
  const run=await api('harness/runs',{...common,mode,preset:mode==='preset'?S.agentPreset[r.id]:null,prompt:q,permission:harnessPermission(r),max_tokens:Number(S.opts[r.id+'_最大输出'])||undefined})
  harnessRuns[run.id]=run
 }
 branchEdits.delete(r.id)
 await refreshTrees();reconcile(jobs);render()
}
async function turnAction(el){
 const {tree:id,node}=el.closest('[data-tree]').dataset,t=treeMap.get(id),n=t.path.find(x=>x.id===node),r=entry(id),a=el.dataset.turn,d=branchEdits.get(id)
 if(!n||!r||d?.busy)return
 if(a==='copy'||a==='answer'){await navigator.clipboard.writeText(a==='answer'?n.answer:turnText(n.content));return say('已复制')}
 if(a==='cancel'){hidePillPreview();branchEdits.delete(id);render();return}
 if(turnLocked(id))return say('请等待本次运行或核实结束')
 if(a==='edit'){
  branchEdits.set(id,{id:node,tip:t.tip,q:turnText(n.content),attachments:contentToAttachments(n.content)})
  render()
  const ta=refs[id]?.querySelector('.turnEdit textarea')
  if(ta){autoGrowEdit(ta);ta.focus()}
  return
 }
 if(a==='remove'){hidePillPreview();d.attachments.splice(+el.dataset.index,1);render();return}
 if(a==='attach'){
  if(window.moduHelmNative){
   const picked=await api('picker',{multiple:true})
   if(picked.paths?.length)await addEditPaths(r,picked.paths)
   return
  }
  const f=document.createElement('input');f.type='file';f.multiple=true
  f.onchange=()=>addEditBrowserFiles(r,f.files)
  f.click();return
 }
 if(a==='submit'){d.busy=true;try{await sendEdit(r,d)}finally{d.busy=false}return}
 const fork=a==='fork',model=services[r.model]
 if(d)return say('请先发送或取消当前编辑')
 const diskEffects=harnessMode(r)!=='chat'&&t.path.some(x=>harnessRuns[x.source.slice(13)]?.steps?.some(step=>['write_file','edit_file','run_terminal'].includes(step.name)&&['done','error'].includes(step.status)))
 const out=await api('conversations',{action:fork?'fork':'switch',session:id,node:fork?node:n.siblings[n.siblings.indexOf(node)+(a==='prev'?-1:1)],expected:t.tip,title:r.title,options:{...conversationOptions(r),model:model?.id,reasoningLevel:effortFor(r,model),preset:S.agentPreset?.[id]}})
 invalidateTrees();applyTree(out);reconcile(jobs)
 if(fork)openMode(0,false,'within',entry(out.id))
 render();save()
 if(diskEffects)say('分支只切换对话记录，工作区文件保持原状')
}
document.addEventListener('input',e=>{const box=e.target.closest('.turnEdit');if(box&&e.target.matches('textarea')){branchEdits.get(box.dataset.tree).q=e.target.value;autoGrowEdit(e.target)}},true)
document.addEventListener('click',e=>{const ack=e.target.closest('[data-ack-session]');if(ack){e.preventDefault();e.stopPropagation();acknowledgeReview(ack);return}const b=e.target.closest('[data-turn]');if(!b)return;e.preventDefault();e.stopPropagation();turnAction(b).catch(reportError)},true)

const hashRaw=location.hash.slice(1),hashQ=hashRaw.indexOf('?'),hashChild=hashQ>=0?new URLSearchParams(hashRaw.slice(hashQ+1)):null
if(window.moduHelmNative&&hashChild?.get('child')){
 sessionStorage.setItem('nativeChild',hashChild.get('child')||'')
 sessionStorage.setItem('nativeChildLabel',hashChild.get('label')||'')
 sessionStorage.setItem('nativeChildKind',hashChild.get('kind')||'')
}
const nativeChild=window.moduHelmNative?(hashChild?.get('child')?{panel:hashChild.get('child'),label:hashChild.get('label')||'',kind:hashChild.get('kind')||''}:(sessionStorage.getItem('nativeChild')?{panel:sessionStorage.getItem('nativeChild'),label:sessionStorage.getItem('nativeChildLabel')||'',kind:sessionStorage.getItem('nativeChildKind')||''}:null)):null
const isNativeDialogChild=!!(nativeChild&&(nativeChild.kind==='dialog'||String(nativeChild.panel||'').startsWith('dialog:')))
const token=(hashQ>=0?hashRaw.slice(0,hashQ):hashRaw)||sessionStorage.getItem('token')
if(!token)throw Error('请从桌面程序打开，或使用带有本机令牌的链接')
sessionStorage.setItem('token',token)
const recoveredLoad=/[?&]recover=/.test(location.search)
history.replaceState(null,'',location.pathname)
function isBearerOnlyPost(path){
 const clean=String(path||'').split('?')[0].replace(/^\/+|\/+$/g,'')
 if(clean==='jobs'||clean==='show'||clean==='params/resolve'||clean==='params/validate'||clean==='context/plan'||clean==='v1/chat/completions')return true
 return /^jobs\/[^/]+\/(cancel|retry)$/.test(clean)
}
async function api(path,body,blob=false){
 if(path==='window'&&body&&nativeChild&&!body.label)body={...body,label:nativeChild.label}
 const clean=String(path||'').split('?')[0].replace(/^\/+|\/+$/g,'')
 const needsAdmin=body?!isBearerOnlyPost(clean):(clean==='state'||clean==='recovery'||clean==='context/engine'||clean==='context/folds'||clean==='workbench-ui'||clean.startsWith('capability/')||clean==='plugins'||clean.startsWith('plugin-dev/')||clean==='clients'||clean==='sessions/search')
 const management=needsAdmin&&window.__mhAdmin?await Promise.race([window.__mhAdmin,new Promise(resolve=>setTimeout(()=>resolve(''),3000))]):''
 const res=await fetch('/api/'+path,{redirect:'error',headers:{...(management?{'X-ModuHelm-Management':management}:{}),Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 if(!res.ok){
  const bodyErr=await res.json().catch(()=>({}))
  const err=Error(bodyErr.error?.message||res.statusText)
  err.status=res.status
  if(bodyErr.error?.code)err.code=bodyErr.error.code
  if(Array.isArray(bodyErr.error?.errors))err.errors=bodyErr.error.errors
  if(bodyErr.error?.status)err.exitStatus=bodyErr.error.status
  err.body=bodyErr
  throw err
 }
 if(body&&(path==='jobs'||path==='harness/runs'||path.startsWith('harness/approvals/')))schedulePoll(true)
 return blob?res.blob():res.json()
}
const needsTimelineOnBoot=!nativeChild||nativeChild.panel==='timeline'
const initialJobsPath=isNativeDialogChild?'jobs?view=active&snapshot=1':(window.moduHelmNative?'jobs?snapshot=1':'jobs')
const [initialState,project,jobSnapshot]=await Promise.all([api('state'),needsTimelineOnBoot?api('timeline'):Promise.resolve({}),api(initialJobsPath)])
const initialJobs=jobSnapshot.jobs||jobSnapshot
let hw=initialState,voices=[],jobs=[],revision=-1,lastTime='',pendingSave=Promise.resolve(),startComplete=false,stateSeq=0,pendingJobWrites=Number(initialState?.pendingJobWrites)||0
const isJobSavePending=j=>j?.storageError?.code==='JOB_SAVE_PENDING'
function reportError(e){say(e.message||String(e));console.error(e)}
function timeData(){return {marks:S.marks,lanes:S.lanes,clips:S.clips,heights:S.heights}}
function syncTimeline(){
 if(!startComplete)return
 const v=JSON.stringify(timeData())
 if(v===lastTime)return
 lastTime=v
 pendingSave=pendingSave.then(()=>api('timeline',{timeline:JSON.parse(v)})).catch(e=>{lastTime='';reportError(e)})
}

const isActive=j=>['running','waiting','queued'].includes(j.state)
const statuses={running:'运行中',waiting:'等候资源',queued:'排队中',failed:'失败',interrupted:'已中断',cancelled:'已取消',done:'完成'}
const jobNames={chat:'对话',synth:'配音',asr:'转写',design:'音色设计',audio:'导入音轨',reference:'导入音色',benchmark:'性能测试',load:'加载模型',timeline:'导出时间线'}
const serviceModes=m=>m?.kind==='chat'?[0]:m?.kind==='tts'?[1,3]:m?.kind==='asr'?[2]:[]
const slotOf=id=>S.slots.indexOf(id)
function hardware(){
 const gpus=(hw.gpu?.devices||[]).map(g=>({...g,used:(g.total-g.free)/1024,total:g.total/1024,free:g.free/1024}))
 return {gpus,cpus:hw.system?.cpus||[],ram:(hw.system?.total-hw.system?.free)/1024}
}
function setState(data){
 hw=data;voices=data.voices;live={}
 pendingJobWrites=Number(data?.pendingJobWrites)||0
 services.fill(null);catalog.fill(null);models.fill(null)
 for(const m of data.models){
  if(!S.slots.includes(m.id))S.slots.push(m.id)
  const i=slotOf(m.id),meta=m.metadata||{},allowed=serviceModes(m),sub=Array.isArray(meta.types)?allowed.filter(t=>meta.types.includes(t)):[]
  S.metadata[i]=meta;S.alias[i]=meta.alias||m.name
  S.data[i]=Math.max(S.data[i]||0,m.lastUsed||0)
  services[i]=m
   models[i]=[m.name,m.engine,sub.length?sub:allowed,(m.need||0)/1024]
   catalog[i]=[m.remote||m.id,esc(m.quant),m.format||(m.port?'GGUF':m.source==='http'?'HTTP':'本地'),m.engine,(m.sizeMiB||0)/1024,'',(m.caps||[]).map(t=>t+':2').join(' ')]
  if(m.online)live[i]=m
 }
 for(const r of S.history.flat())if(!services[r.model]){
  const index=slotOf(treeMap.get(r.id)?.model)
  if(index>=0&&services[index])r.model=index
  else models[r.model]=['未登记的模型','',[],0]
 }
}
const engineOf=i=>(hw.engines||[]).find(e=>e.id===services[i]?.engineId)
const localChat=i=>['llama.cpp','kintsugi'].includes(engineOf(i)?.adapter)
function signature(){return JSON.stringify([ids(),services.map(m=>m&&[m.id,m.name,m.metadata,m.quant,m.managed,m.lastUsed,m.stage,m.apiBusy,m.online,m.stateless,m.engine,m.engineId,m.engineAvailable,m.engineNote,m.serviceStatus,m.serviceDetail]),voices.map(v=>v.id)])}
function checkDeferred(){
 for(const id of Object.keys(deferred))if(!usage(+id).length&&!live[id]?.apiBusy){
  delete deferred[id]
  if(live[id]?.managed)release(+id)
 }
}
async function refreshState(force=false){
 const seq=++stateSeq
 // A cached negative/positive probe is fine for idle polling, but after a
 // load/unload boundary the old probe can say "未加载" or "外部服务" for
 // several seconds. The explicit refresh bypasses only that probe cache.
 const data=await api('state'+(force?'?refresh':''))
 if(seq!==stateSeq)return
 const old=signature(),before=hardwareKey()
 setState(data)
 checkDeferred()
 if(before!==hardwareKey()){restartSamples();topbar()}
 if(old!==signature()){render();if(popup==='loaded')list(true)}
 updateTools();updateModelBars()
}
const hardwareKey=()=>JSON.stringify([hw.system?.cpus,hw.gpu?.devices].map(rows=>rows?.map(r=>[r.name,r.usage==null,r.temp==null,r.power==null,r.mhz==null])),null,0)+(hw.system?.shared==null)
function question(input){
 const v=input.messages?.at(-1)?.content
 if(Array.isArray(v))return v.filter(c=>c.type==='text'&&!c.localFile).map(c=>c.text).join('').trim()||(v.some(c=>c.localFile)?v.find(c=>c.localFile)?.localFile?.name||'附件':'图片')
 return String(v||input.text||input.file||input.description||input.title||jobNames[input.kind]||'')
}
function isInternalAgentJob(j){
 return j?.input?.internal===true||!!j?.input?.agentRun
}
function isLegacyHarnessJob(j){
 const i=j?.input||{}
 if(i.internal||i.agentRun)return false
 const sess=String(i.session||'').replaceAll('\\','/').replace(/\/+$/,'')
 return String(i.title||'').startsWith('Harness ·')||sess.endsWith('/harness')
}
function backupAndPurgeLegacyHarness(){
 const ids=new Set(jobs.filter(isLegacyHarnessJob).map(j=>'job-'+j.id))
 const rows=S.history.flat().filter(r=>ids.has(r.id)||(/^job-/.test(r.id)&&/^Harness\s*·/.test(r.title||'')))
 if(!rows.length)return 0
 try{
  const key='ModuHelm-legacy-harness-backup'
  const old=JSON.parse(localStorage.getItem(key)||'{}')
  const backup={updatedAt:Date.now(),note:'v0.4.1 从可见历史移出的旧 Harness 派生会话原件；原始任务仍在后端 jobs 记录中',rows:[...(old.rows||[]),...rows.map(r=>({...r,msg:(r.msg||[]).map(m=>({id:m.id,model:m.model,q:m.q,r:m.r}))}))]}
  localStorage.setItem(key,JSON.stringify(backup))
 }catch(e){}
 S.history.forEach((list,mi)=>{ S.history[mi]=list.filter(r=>!rows.includes(r)); if(S.tab[mi]>=S.history[mi].length)S.tab[mi]=0 })
 if(!S.history[0].length)S.history[0].push(newRow('新建聊天会话',0))
 save();say('已把旧版 Harness 自动生成的重复记录移到本地备份；原任务和本轮真实会话不受影响')
 return rows.length
}
function reconcile(data){
 const old=new Map(jobs.map(j=>[j.id,j.state+'|'+(j.attempt||1)+'|'+(j.storageError?.code||'')]))
 const finished=old.size>0&&data.some(j=>{const prev=(old.get(j.id)||'').split('|')[0];return old.has(j.id)&&['queued','waiting','running'].includes(prev)&&!isActive(j)})
 jobs=data
 reconcileJobSummaryWithJobs(data)
 backupAndPurgeLegacyHarness()
 tasks=jobs.filter(isActive).map(j=>({id:j.id,row:j.input.session,internal:isInternalAgentJob(j),m:slotOf(j.input.model),label:jobNames[j.input.kind]+' · '+(j.input.title||question(j.input).slice(0,28)),pct:j.progress?.total?Math.round(j.progress.current/j.progress.total*100):0}))
 const prev=focusId||cur().id
 const byId=new Map(S.history.flat().map(r=>[r.id,r]))
 for(const r of byId.values())r.msg=[]
 for(const j of [...jobs].reverse()){
  const input=j.input,k=input.kind==='reference'?3:['chat','synth','asr','design'].indexOf(input.kind)
  if(input.session==='__auto_title__')continue
  if(isInternalAgentJob(j)||isLegacyHarnessJob(j))continue
  if((old.get(j.id)||'').split('|')[0]!==j.state&&old.size&&!isActive(j))log((jobNames[input.kind]||'任务')+' · '+statuses[j.state]+' '+(j.error?.message||''))
  if(k<0)continue
  let id=/^[a-zA-Z0-9-]{1,100}$/.test(input.session||'')?input.session:'job-'+j.id
  if(Object.hasOwn(utilities,id)||id in Object.prototype||byId.has(id)&&!S.history[k].includes(byId.get(id)))id='job-'+j.id
  const index=slotOf(input.model)
  let r=byId.get(id)
  if(!r){
   r=newRow(String(input.title||question(input)||types[k]).slice(0,55),k);r.id=id
   if(index>=0)r.model=index
   if(S.history[k].length)S.tab[k]++
   S.history[k].unshift(r);byId.set(id,r)
  }
  r.msg.push({id:j.id,model:index,q:question(input),r:j.result?.text||j.partial?.text||'',job:j})
 }
 const active=entry(prev)
 if(active)S.tab[S.mode]=S.history[S.mode].indexOf(active)
 if(!startComplete)return
 updateTools();updateModelBars()
 const structural=old.size!==data.length||data.some(j=>old.get(j.id)!==j.state+'|'+(j.attempt||1)+'|'+(j.storageError?.code||''))
 if(structural){
  render()
  if(popup==='tasks'&&typeof renderTasksPopup==='function')renderTasksPopup()
  else if(popup==='tasks')tasksView()
  checkDeferred()
  }else{
   for(const p of sessions()){
    const r=entry(p.id)
    for(const m of r.msg.filter(x=>isActive(x.job))){
     const b=refs[p.id].querySelector('[data-message="'+m.id+'"]')
     if(!b)continue
     const scroll=b.closest('.scroll'),end=scroll.followLatest!==false
     morphStream(b,responseHTML(m));updateAudioPlayers()
     if(end)scroll.scrollTop=scroll.scrollHeight;updateToLatest(p.id)
    }
   }
 }
 // Do not start a second refreshState() from inside reconcile: all state
 // requests share stateSeq, and an unforced cached poll could win the race and
 // discard the forced result. The poll loop consumes this flag and requests a
 // probe-bypassing refresh synchronously before its normal timer path.
 if(finished){forceStateOnce=true;lastProbe=Date.now()}
}
let checking=false,lastProbe=0,lastSensor=0,forceStateOnce=false
let pollTimer, pollAgain=false
const jobSummaryState={items:[],nextCursor:null,hasMore:false,loading:false,loaded:false,error:''}
const pendingJobDetails=new Set()
const deletedJobSessions=new Set()
function jobToSummaryRow(j){
 if(!j||!j.id)return j
 const res=j.result&&typeof j.result==='object'?{
  ...(j.result.textPreview!=null?{textPreview:j.result.textPreview}:(typeof j.result.text==='string'?{textPreview:j.result.text.slice(0,220)}:{})),
  ...(Array.isArray(j.result.files)?{files:j.result.files}:{}),
  ...(j.result.duration_s!=null?{duration_s:j.result.duration_s}:{}),
 }:j.result
 return {...j,result:res}
}
function reconcileJobSummaryWithJobs(updatedJobs){
 if(!jobSummaryState.items.length||!Array.isArray(updatedJobs)||!updatedJobs.length)return false
 const byId=new Map(updatedJobs.map(j=>[j.id,j]))
 let changed=false
 jobSummaryState.items=jobSummaryState.items.map(item=>{
  const fresh=byId.get(item.id)
  if(!fresh)return item
  if(item.state!==fresh.state||(item.attempt||1)!==(fresh.attempt||1)||(item.storageError?.code||'')!==(fresh.storageError?.code||'')||item.ended!==fresh.ended||item.error?.message!==fresh.error?.message||item.progress?.stage!==fresh.progress?.stage){
   changed=true
   return jobToSummaryRow(fresh)
  }
  return item
 })
 return changed
}
function removeJobFromSummary(jobId){
 if(!jobId)return
 pendingJobDetails.delete(jobId)
 const before=jobSummaryState.items.length
 jobSummaryState.items=jobSummaryState.items.filter(j=>j.id!==jobId)
 if(jobSummaryState.items.length!==before){
  if(refs.jobs)refs.jobs.innerHTML=taskHTML()
  if(popup==='tasks'&&typeof renderTasksPopup==='function')renderTasksPopup()
 }
}
function removeSessionFromJobSummary(sessionId){
 if(!sessionId)return
 deletedJobSessions.add(sessionId)
 for(const j of jobs)if(j.input?.session===sessionId)pendingJobDetails.delete(j.id)
 const before=jobSummaryState.items.length
 jobSummaryState.items=jobSummaryState.items.filter(j=>j.input?.session!==sessionId)
 if(jobSummaryState.items.length!==before){
  if(refs.jobs)refs.jobs.innerHTML=taskHTML()
  if(popup==='tasks'&&typeof renderTasksPopup==='function')renderTasksPopup()
 }
}
function mergeJobSummaryItems(incoming,reset){
 if(reset){
  const seen=new Set(incoming.map(j=>j.id))
  const byJobId=new Map(jobs.map(j=>[j.id,j]))
  const tail=[]
  for(const item of jobSummaryState.items){
   if(seen.has(item.id))continue
   if(item.input?.session&&deletedJobSessions.has(item.input.session))continue
   const fresh=byJobId.get(item.id)
   tail.push(fresh?jobToSummaryRow(fresh):item)
  }
  jobSummaryState.items=[...incoming,...tail]
 }else{
  const seen=new Set(jobSummaryState.items.map(j=>j.id))
  for(const j of incoming)if(!seen.has(j.id)){seen.add(j.id);jobSummaryState.items.push(j)}
 }
}
async function loadJobSummaryPage(reset=false){
 if(jobSummaryState.loading)return jobSummaryState
 jobSummaryState.loading=true
 jobSummaryState.error=''
 if(typeof S==='object'&&S)S.jobSummaryError=''
 try{
  const q=new URLSearchParams({view:'summary',limit:'50'})
  if(!reset&&jobSummaryState.nextCursor!=null)q.set('before',String(jobSummaryState.nextCursor))
  const res=await api('jobs?'+q.toString())
  const rows=Array.isArray(res?.jobs)?res.jobs:[]
  if(reset){
   jobSummaryState.items=rows
   jobSummaryState.nextCursor=res?.nextCursor??null
   jobSummaryState.hasMore=!!res?.hasMore
  }else{
   mergeJobSummaryItems(rows,false)
   jobSummaryState.nextCursor=res?.nextCursor??null
   jobSummaryState.hasMore=!!res?.hasMore
  }
  jobSummaryState.loaded=true
  jobSummaryState.error=''
  if(typeof S==='object'&&S)S.jobSummaryError=''
 }catch(e){
  const msg=e?.message||String(e)
  jobSummaryState.error=msg
  if(typeof S==='object'&&S)S.jobSummaryError=msg
  reportError(e)
 }finally{
  jobSummaryState.loading=false
  if(refs.jobs)refs.jobs.innerHTML=taskHTML()
  if(popup==='tasks'){
   if(typeof renderTasksPopup==='function')renderTasksPopup()
   else dialog('tasks','任务与队列',taskHTML(true))
  }
 }
 return jobSummaryState
}
function jobSummaryChanged(old,s){
 if(!old)return true
 return old.state!==s.state
  ||(Number(old.attempt)||1)!==(Number(s.attempt)||1)
  ||(old.ended??null)!==(s.ended??null)
  ||(old.storageError?.code||'')!==(s.storageError?.code||'')
}
async function syncJobsIncremental({includeSummary=false}={}){
 let ok=true
 const snap=await api('jobs?view=active&snapshot=1')
 const activeList=Array.isArray(snap)?snap:(snap?.jobs||[])
 const activeIds=new Set(activeList.map(j=>j.id))
 const prevById=new Map(jobs.map(j=>[j.id,j]))
 const finishedIds=jobs.filter(j=>isActive(j)&&!activeIds.has(j.id)).map(j=>j.id)
 for(const id of finishedIds)pendingJobDetails.add(id)
 if(jobSummaryState.loaded){
  for(const item of jobSummaryState.items){
   if(isActive(item)&&!activeIds.has(item.id))pendingJobDetails.add(item.id)
  }
 }
 if(includeSummary||finishedIds.length>0||pendingJobDetails.size>0||(!activeList.length&&!isNativeDialogChild)){
  try{
   let cursor=null,pages=0,firstPageRes=null
   while(pages<5){
    const q=new URLSearchParams({view:'summary',limit:'50'})
    if(cursor!=null)q.set('before',String(cursor))
    const sumRes=await api('jobs?'+q.toString())
    const sumRows=Array.isArray(sumRes?.jobs)?sumRes.jobs:[]
    if(pages===0){
     firstPageRes=sumRes
     if(jobSummaryState.loaded){
      mergeJobSummaryItems(sumRows,true)
      if(jobSummaryState.nextCursor==null&&sumRes?.nextCursor!=null){
       jobSummaryState.nextCursor=sumRes.nextCursor
       jobSummaryState.hasMore=!!sumRes.hasMore
      }
     }
    }
    let allChangedOrNew=sumRows.length>=50
    for(const s of sumRows){
     if(s.input?.session&&deletedJobSessions.has(s.input.session))continue
     const old=prevById.get(s.id)
     if(jobSummaryChanged(old,s))pendingJobDetails.add(s.id)
     else allChangedOrNew=false
    }
    pages++
    if(!allChangedOrNew||!sumRes?.hasMore||sumRes?.nextCursor==null)break
    cursor=sumRes.nextCursor
   }
  }catch{
   ok=false
  }
 }
 const BATCH_SIZE=12,MAX_BATCHES_PER_TICK=4
 const fetched=[],removedIds=[]
 for(let b=0;b<MAX_BATCHES_PER_TICK&&pendingJobDetails.size>0;b++){
  const batch=[...pendingJobDetails].slice(0,BATCH_SIZE)
  const results=await Promise.all(batch.map(id=>
   api('jobs/'+id)
    .then(job=>({id,ok:true,job}))
    .catch(err=>({id,ok:false,status:err?.status||0}))
  ))
  let batchFailed=false
  for(const res of results){
   if(res.ok&&res.job){
    pendingJobDetails.delete(res.id)
    if(!(res.job.input?.session&&deletedJobSessions.has(res.job.input.session))){
     fetched.push(res.job)
    }
   }else if(res.status===404){
    pendingJobDetails.delete(res.id)
    removedIds.push(res.id)
   }else{
    ok=false
    batchFailed=true
   }
  }
  if(batchFailed)break
 }
 for(const id of removedIds){
  prevById.delete(id)
  removeJobFromSummary(id)
 }
 for(const j of activeList){
  if(!(j.input?.session&&deletedJobSessions.has(j.input.session)))prevById.set(j.id,j)
 }
 for(const j of fetched)prevById.set(j.id,j)
 const merged=[...prevById.values()].sort((a,b)=>(b.created||0)-(a.created||0))
 reconcile(merged)
 if(jobSummaryState.loaded&&(finishedIds.length>0||fetched.length>0||removedIds.length>0)){
  if(refs.jobs)refs.jobs.innerHTML=taskHTML()
  if(popup==='tasks'&&typeof renderTasksPopup==='function')renderTasksPopup()
 }
 const hasPending=pendingJobDetails.size>0
 if(hasPending)pollAgain=true
 return {ok,hasPending}
}
function pollingActive(){
 return tasks.length>0||(!isNativeDialogChild&&Object.values(harnessRuns).some(r=>r&&['queued','running','waiting_resource','waiting_approval','cancelling'].includes(r.state)))
}
function schedulePoll(immediate=false){
 clearTimeout(pollTimer)
 if(checking){pollAgain ||= immediate;return}
 const idleDelay=isNativeDialogChild?(nativeChild.panel==='dialog:dock'?6000:15000):5000
 pollTimer=setTimeout(async()=>{
  await poll()
  schedulePoll(pollAgain)
  pollAgain=false
 },immediate?0:pollingActive()?160:document.hidden?12000:idleDelay)
}
async function poll(){
 if(checking)return
 checking=true
 try{
  const status=await api('status')
  const nextPending=Number(status.pendingJobWrites)||0
  const pendingChanged=nextPending!==pendingJobWrites
  pendingJobWrites=nextPending
  if(status.revision!==revision||pendingChanged||pendingJobDetails.size>0){
   const count=tasks.length
   const treeChanged=isNativeDialogChild?false:await refreshTrees()
   const syncRes=await syncJobsIncremental({includeSummary:pendingChanged||count===0||status.revision!==revision})
   if(treeChanged||pendingChanged)render();else if(!isNativeDialogChild)harnessUpdateDom()
   if(pendingChanged){buildStrip();if(popup==='tasks'&&typeof renderTasksPopup==='function')renderTasksPopup()}
   if(syncRes?.ok&&!syncRes?.hasPending)revision=status.revision
   if(count!==tasks.length||!count||jobs.some(j=>isActive(j)&&j.progress?.ready&&!services[slotOf(j.input.model)]?.online))forceStateOnce=true
  }
  if(forceStateOnce){forceStateOnce=false;lastProbe=Date.now();await refreshState(true)}
  else if(Date.now()-lastProbe>(pollingActive()?6500:30000)){lastProbe=Date.now();await refreshState()}
  else if(!isNativeDialogChild&&Date.now()-lastSensor>(pollingActive()||winMap.has('performance')||nativeChild?.panel==='monitor'?1500:15000)){
   lastSensor=Date.now()
   const before=hardwareKey();Object.assign(hw,await api('hardware'))
   if(before!==hardwareKey()){restartSamples();topbar()}
  }
 }catch(e){say('连接本地核心失败 · '+e.message)}
 finally{checking=false}
}
async function boot(){
 setState(initialState)
 if(window.moduHelmNative&&!nativeChild&&await bootDailyShell())return
 if(!S.defaultWorkspace)S.defaultWorkspace=initialState.workspaceDefault||''
 for(const row of S.history.flat())if(!row.workspace)row.workspace=S.defaultWorkspace
 if(!isNativeDialogChild)await refreshTrees()
 reconcile(initialJobs)
 if(!S.last){
  S.history.forEach((rows,t)=>{
   const model=services.findIndex(m=>serviceModes(m).includes(t))
   if(model>=0)for(const row of rows)if(!row.msg.length&&!services[row.model])row.model=model
   S.tab[t]=0
  })
 }
 if(nativeChild){
  setScale();initSix();startNativeChild();updateModelBars()
  startComplete=true;lastTime=JSON.stringify(timeData())
  addEventListener('unhandledrejection',e=>{reportError(e.reason);e.preventDefault()})
  await api('ready',{})
  if(typeof initPluginsUI==='function')initPluginsUI()
  document.addEventListener('visibilitychange',()=>schedulePoll(!document.hidden))
  schedulePoll()
  return
 }
 start();setScale();beginCharts();initSix();updateModelBars()
 startComplete=true;lastTime=JSON.stringify(timeData())
 document.addEventListener('pointerdown',e=>{
  if(!window.moduHelmNative||e.button!==0||!e.target.closest('#top')||e.target.closest('button,input'))return
  const x=e.clientX,y=e.clientY
  const stop=()=>{document.removeEventListener('pointermove',drag);document.removeEventListener('pointerup',stop);document.removeEventListener('pointercancel',stop)}
  const drag=m=>{
   if(!(m.buttons&1))return stop()
   if(Math.hypot(m.clientX-x,m.clientY-y)<3)return
   stop();api('window',{action:'drag'}).catch(reportError)
  }
  document.addEventListener('pointermove',drag)
  document.addEventListener('pointerup',stop)
  document.addEventListener('pointercancel',stop)
 })
 addEventListener('unhandledrejection',e=>{reportError(e.reason);e.preventDefault()})
 node('top').addEventListener('dblclick',e=>{if(window.moduHelmNative&&!e.target.closest('button,input'))api('window',{action:'max'}).catch(reportError)})
 await api('ready',{})
 if(window.moduHelmNative&&!nativeChild)startDeskControl()
 if(typeof initPluginsUI==='function')initPluginsUI()
 document.addEventListener('visibilitychange',()=>schedulePoll(!document.hidden))
 schedulePoll()
}

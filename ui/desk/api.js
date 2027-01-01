const hashRaw=location.hash.slice(1),hashQ=hashRaw.indexOf('?'),hashChild=hashQ>=0?new URLSearchParams(hashRaw.slice(hashQ+1)):null,nativeChild=window.moduHelmNative?(hashChild?.get('child')?{panel:hashChild.get('child'),label:hashChild.get('label')||''}:(sessionStorage.getItem('nativeChild')?{panel:sessionStorage.getItem('nativeChild'),label:sessionStorage.getItem('nativeChildLabel')||''}:null)):null
const token=(hashQ>=0?hashRaw.slice(0,hashQ):hashRaw)||sessionStorage.getItem('token')
if(!token)throw Error('请从桌面程序打开，或使用带有本机令牌的链接')
sessionStorage.setItem('token',token)
const recoveredLoad=/[?&]recover=/.test(location.search)
history.replaceState(null,'',location.pathname)
async function api(path,body,blob=false){
 if(path==='window'&&body&&nativeChild&&!body.label)body={...body,label:nativeChild.label}
 const needsAdmin=path==='recovery'||path==='context/engine'||path==='context/folds'||path==='workbench-ui'||path.startsWith('capability/')||(path==='plugins'||path.startsWith('plugin-dev/')||path==='clients'||path==='sessions/search')||(body&&(path.startsWith('harness/')||['providers','conversations','attachments','local-file','notify'].includes(path)))
 const management=needsAdmin&&window.__mhAdmin?await Promise.race([window.__mhAdmin,new Promise(resolve=>setTimeout(()=>resolve(''),3000))]):''
 const res=await fetch('/api/'+path,{redirect:'error',headers:{...(management?{'X-ModuHelm-Management':management}:{}),Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 if(!res.ok){
  const bodyErr=await res.json().catch(()=>({}))
  const err=Error(bodyErr.error?.message||res.statusText)
  if(bodyErr.error?.code)err.code=bodyErr.error.code
  if(Array.isArray(bodyErr.error?.errors))err.errors=bodyErr.error.errors
  throw err
 }
 if(body&&(path==='jobs'||path==='harness/runs'||path.startsWith('harness/approvals/')))schedulePoll(true)
 return blob?res.blob():res.json()
}
const [initialState,project,jobSnapshot]=await Promise.all([api('state'),api('timeline'),api(window.moduHelmNative?'jobs?snapshot=1':'jobs')])
const initialJobs=jobSnapshot.jobs||jobSnapshot
let hw=initialState,voices=[],jobs=[],revision=-1,lastTime='',pendingSave=Promise.resolve(),startComplete=false,stateSeq=0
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
 const old=new Map(jobs.map(j=>[j.id,j.state]))
 const finished=old.size>0&&data.some(j=>old.has(j.id)&&['queued','waiting','running'].includes(old.get(j.id))&&!isActive(j))
 jobs=data
 backupAndPurgeLegacyHarness()
 tasks=jobs.filter(isActive).map(j=>({id:j.id,row:j.input.session,internal:isInternalAgentJob(j),m:slotOf(j.input.model),label:jobNames[j.input.kind]+' · '+(j.input.title||question(j.input).slice(0,28)),pct:j.progress?.total?Math.round(j.progress.current/j.progress.total*100):0}))
 const prev=focusId||cur().id
 const byId=new Map(S.history.flat().map(r=>[r.id,r]))
 for(const r of byId.values())r.msg=[]
 for(const j of [...jobs].reverse()){
  const input=j.input,k=input.kind==='reference'?3:['chat','synth','asr','design'].indexOf(input.kind)
  if(input.session==='__auto_title__')continue
  if(isInternalAgentJob(j)||isLegacyHarnessJob(j))continue
  if(old.get(j.id)!==j.state&&old.size&&!isActive(j))log(esc((jobNames[input.kind]||'任务')+' · '+statuses[j.state]+' '+(j.error?.message||'')))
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
 const structural=old.size!==data.length||data.some(j=>old.get(j.id)!==j.state)
 if(structural){
  render()
  if(popup==='tasks')tasksView()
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
function pollingActive(){
 return tasks.length>0||Object.values(harnessRuns).some(r=>r&&['queued','running','waiting_resource','waiting_approval','cancelling'].includes(r.state))
}
function schedulePoll(immediate=false){
 clearTimeout(pollTimer)
 if(checking){pollAgain ||= immediate;return}
 pollTimer=setTimeout(async()=>{
  await poll()
  schedulePoll(pollAgain)
  pollAgain=false
 },immediate?0:pollingActive()?160:document.hidden?12000:5000)
}
async function poll(){
 if(checking)return
 checking=true
 try{
  const status=await api('status')
  if(status.revision!==revision){
   const count=tasks.length
   const treeChanged=await refreshTrees();reconcile(await api('jobs'));if(treeChanged)render();else harnessUpdateDom()
   revision=status.revision
   if(count!==tasks.length||!count||jobs.some(j=>isActive(j)&&j.progress?.ready&&!services[slotOf(j.input.model)]?.online))forceStateOnce=true
  }
  if(forceStateOnce){forceStateOnce=false;lastProbe=Date.now();await refreshState(true)}
  else if(Date.now()-lastProbe>(pollingActive()?6500:30000)){lastProbe=Date.now();await refreshState()}
  else if(Date.now()-lastSensor>(pollingActive()||winMap.has('performance')?1500:15000)){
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
 await refreshTrees();reconcile(initialJobs)
 if(!S.last){
  S.history.forEach((rows,t)=>{
   const model=services.findIndex(m=>serviceModes(m).includes(t))
   if(model>=0)for(const row of rows)if(!row.msg.length&&!services[row.model])row.model=model
   S.tab[t]=0
  })
 }
  start();setScale();beginCharts();initSix();updateModelBars()
  if(nativeChild)mountNativeChild()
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

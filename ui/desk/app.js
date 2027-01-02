

let eventDoc=document,pane,focusId,detached=new Map(),refs={},fallback={},layer,toast
const node=id=>document.getElementById(id)
const $=id=>id==='layer'?layer:id==='toast'?toast:id==='main'?pane:id==='params'?refs.params||fallback.params:id==='monitor'?refs.monitor||fallback.monitor:id==='library'?refs.library||fallback.library:get7(current7,id)||get7(boxLoad,id)||layer?.querySelector('#'+id)||pane?.querySelector('#'+id)||refs.library?.querySelector('#'+id)||node(id)||fallback[id]||document.createElement('div'),esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const I=k=>icons[k]||'',stripTags=t=>String(t??'').replace(/<[^>]*>/g,''),btn=(a,t,i='',c='',title='')=>{const tip=esc(title||stripTags(t));return `<button data-a="${esc(a)}" class="${esc(c)}" title="${tip}" aria-label="${tip}">${I(i)}${t}</button>`},ico=(a,i,t)=>btn(a,'',i,'icon',t),dot=b=>`<i class="dot ${b?'':'off'}"></i>`
const types=['聊天','配音','转写','音色设计'],mi=['MessageSquare','AudioLines','Captions','MicVocal']
const models=[],catalog=[],services=[],defaults=[0,1,2,1]
const rawName=i=>String(S.alias?.[i]||models[i]?.[0]||'选择模型')
const name=i=>esc(rawName(i))
// Only explicit session instructions are added to the model request.
function defaultSystemPromptFor(){return ''}
const chapters=types.map(t=>['新建'+t+'会话'])
const newRow=(title,t)=>({title,draft:'',model:defaults[t],msg:[]})
const key='ModuHelm-desktop-02'
const fresh=()=>({mode:0,tab:[0,0,0,0],history:chapters.map((l,i)=>l.map((v,n)=>newRow(v,i,n))),configs:{},opts:{},dual:false,guard:1,ram:5,vram:1,memo:[],pins:{},defaultWorkspace:'',lastPresetId:''})
let S;try{S=JSON.parse(localStorage.getItem(key))}catch{}S=S||fresh()
let live={},tasks=[],wait=[],deferred={},lib=true,right=true,popup='',search='',draftLoad=null,staged=null,previous='',timer
let nativeSync=null,nativeApplying=false,nativeScrolling=false,nativeOut=new Map()
if(window.moduHelmNative&&typeof BroadcastChannel!=='undefined'){try{nativeSync=new BroadcastChannel('moduhelm-native');nativeSync.onmessage=e=>{
 const d=e.data||{},me=nativeChild?.label||'main'
 if(d.type==='state'&&d.from&&d.from!==me)nativeAdoptState(d.state,d.from)
 else if(d.type==='scroll'&&d.panel!==nativeChild?.panel){nativeScrolling=true;try{const sc=(nativeChild?refs[d.panel]:refs[d.panel])?.querySelector('.scroll');if(sc)sc.scrollTop=d.top||0}catch{}setTimeout(()=>{nativeScrolling=false},120)}
 else if(d.type==='reattach-dialog'&&!nativeChild&&d.dialogKey){
  const dk=d.dialogKey
  nativeOut.delete('dialog:'+dk)
  if(dk==='settings')settings()
  else if(dk==='plugins'&&typeof openExtensionsCenter==='function')openExtensionsCenter()
  else if(typeof openTool==='function')openTool(dk)
 }
 else if(d.type==='reattach-panel'&&!nativeChild&&d.panel){
  handleNativeWindowClosed(d.panel,d.from||'')
 }
};nativeSync._status='on'}catch{nativeSync=null}}
S.slots??=[]
if(project?.timeline)Object.assign(S,project.timeline)
const cur=()=>S.history[S.mode][S.tab[S.mode]],mid=()=>cur().model
function nativeBroadcast(){if(!nativeSync||nativeApplying)return;try{nativeSync.postMessage({type:'state',from:nativeChild?.label||'main',state:JSON.parse(JSON.stringify(S,(k,v)=>k==='msg'?[]:(k==='sending'||k==='jobSummaryError')?undefined:v))})}catch{}}
function nativeAdoptState(remote,from){
 if(!remote||typeof remote!=='object'||!Array.isArray(remote.history))return
 const old=S,msgs=new Map();old.history?.forEach((ls,t)=>ls.forEach((r,n)=>msgs.set(r.id||('i'+t+'-'+n),r.msg||[])))
 const layoutKeys=['last','views','presentation','viewName','pair','owners','lock'],keep={}
 if(!nativeChild)for(const k of layoutKeys)if(k in old)keep[k]=old[k]
 S=remote
 if(!nativeChild)for(const k of layoutKeys)if(k in keep)S[k]=keep[k]
 S.history.forEach((ls,t)=>ls.forEach((r,n)=>{const m=msgs.get(r.id||('i'+t+'-'+n));if(m)r.msg=m}))
 nativeApplying=true
 try{chrome();render();sidebar();params()}catch(e){console.error(e)}
 finally{nativeApplying=false}
 try{localStorage.setItem(key,JSON.stringify(S,(k,v)=>k==='msg'?[]:(k==='sending'||k==='jobSummaryError')?undefined:v))}catch{}
}
function save(){try{localStorage.setItem(key,JSON.stringify(S,(k,v)=>k==='msg'?[]:(k==='sending'||k==='jobSummaryError')?undefined:v));syncTimeline();nativeBroadcast()}catch{say('浏览器未能保存草稿，请复制草稿后检查存储空间')}}
function say(t){if(eventDoc.body&&!eventDoc.defaultView.closed)eventDoc.body.append(toast);$('toast').textContent=t;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,2800)}
function log(t){if(S.ui?.logs===false)return;S.memo.push(t);S.memo=S.memo.slice(-Number(S.ui.retention));save()}
const fmt=x=>x.toFixed(1),sum=f=>Object.values(live).reduce((a,v)=>a+f(v),0)
function meter(k,v,p,c='#729eff'){let color=p>=85?'#ffae69':c;return `<div class="meterRow ${p>=85?'hot':''}"><div class="between"><b>${k}</b><span>${v}</span></div><div class="track"><i style="width:${Math.min(p,100)}%;background:${color}"></i></div></div>`}
function composeActionSpec(r,t){
 const hasInput=!!(r?.draft?.trim()||r?.file||(uploads.get(r?.id)?.length>0))
 const inboxBusy=typeof harnessInboxInFlight!=='undefined'&&!!r?.id&&harnessInboxInFlight.has(r.id)
 const chatBusy=!!(r?.sending||tasks.some(j=>j.row===r?.id&&!j.internal))
 if(chatBusy)return {a:'stopStream',icon:'Square',tip:'停止生成',busy:false}
 const activeRun=typeof harnessLatestActive==='function'?harnessLatestActive(r):null
 if(activeRun){
  if(hasInput||inboxBusy)return {a:'send',icon:'ArrowUp',tip:inboxBusy?'正在提交…':'加入排队（可在待处理消息中插话）',busy:inboxBusy}
  return {a:'harnessStop:'+activeRun.id,icon:'Square',tip:'停止生成',busy:false}
 }
 return {a:'send',icon:'ArrowUp',tip:'发送',busy:false}
}
function composeActionButtonHTML(r,t){
 const spec=composeActionSpec(r,t)
 const raw=btn(spec.a,'',spec.icon,'primary send',spec.tip)
 return spec.busy?raw.replace('<button ','<button disabled aria-busy="true" '):raw
}
function syncComposeSendButton(sessionId){
 const r=entry(sessionId),host=refs[sessionId]
 if(!r||!host)return
 const b=host.querySelector('.composeEnd .send')
 if(!b)return
 const spec=composeActionSpec(r,modeOf(r))
 b.disabled=!!spec.busy
 b.setAttribute('aria-busy',String(!!spec.busy))
 if(b.dataset.a===spec.a&&b.title===spec.tip)return
 b.dataset.a=spec.a
 b.title=spec.tip
 b.setAttribute('aria-label',spec.tip)
 b.innerHTML=I(spec.icon)
}
function bodyHTML(){const t=S.mode,r=cur();const keep=pane.querySelector('.localMask'),oldScroll=pane.querySelector('.scroll'),oldTop=oldScroll?.scrollTop||0,wasEnd=oldScroll?.followLatest!==false,links=quickLinks(t,r);$('main').innerHTML=`<div class="paneltools between"><div class="group">${ico('lib','PanelLeft','会话历史')}${t===0?'':`<span class="short titleMode">${types[t]}</span>`}${harnessStatusNav(r,t)}</div>${modelTools()}<div class="group">${ico('rename','Pencil','重命名会话')}${ico('right','SlidersHorizontal','参数')}</div></div>
<div class="scroll" id="scroll"><div class="body stream">${harnessThreadHTML(r)}${treeMap.get(r.id)?.path.length||r.msg.length||harnessHasRuns(r)?'':'<div class="empty"><h2>新建'+types[t]+'会话</h2><p class="muted">'+(t===2?'选择本地音频或视频文件开始转写。':t===1?'选择音色后输入文案，或打开多角色配音。':t===3?'输入声音描述，在参数面板填写试音句。':'选择模型，输入第一条消息。')+'</p></div>'}</div></div>
<div class="body composer">${typeof reviewRequiredBannerHTML==='function'?reviewRequiredBannerHTML(r):''}<button class="toLatest" id="toLatest" data-a="toLatest" title="回到最新" aria-label="回到最新" hidden>${I('ArrowDown')}</button><div class="compose">${attachmentChip(r)}${draftFieldHTML(r,t)}<div class="composeToolbar"><div class="composeTools">${ico('attach','Plus','添加文件或图片')}${t===0?harnessModeButton(r):`<button class="composeMode" data-a="models" title="选择模型 · Ctrl+L">${I(mi[t])}<span>${types[t]}</span>${I('ChevronDown')}</button>`}${harnessPermissionButton(r)}</div><div class="composeEnd">${t===0?effortPicker(r):''}${composeActionButtonHTML(r,t)}</div></div></div>${harnessActiveBar(r)}<div class="composeTelemetry">${insightEntries(r)}</div>${links?`<div class="subtext">${links}</div>`:''}</div>`
if(keep)pane.append(keep)
mountDraftField(r,t)
watchSessionBar(pane)
oldScroll?.followObserver?.disconnect()
watchLatest($('scroll'),r.id,wasEnd,oldTop)
}

function close(){resetQuick();popup='';$('layer').hidden=true;$('layer').innerHTML=''}
function dialog(id,title,html,large=false){
if(routeSurface(id,title,html))return
return open7(id,title,html)
}
const picked=(a,on,title,note)=>`<button class="card full ${on?'sel':''}" data-a="${a}"><span class="tick"></span><span class="grow"><strong>${title}</strong><small>${note}</small></span></button>`
function openHardware(){close();openPerformance()}
const guardNames=['关闭','宽松','平衡','严格','自定义']
function safetySettings(){return `<b>模型加载保护</b><p>用于从此界面提交的加载请求。已加载的模型默认保留。锁定模型不会自动卸载。</p>
${guardNames.map((n,i)=>picked('guard:'+i,S.guard===i,n,['不提前提醒，资源不足仍可能失败。','仅在预计超出可用 RAM 或专用显存时提醒。','预留 4 GiB RAM 和 1 GiB 显存。','预留 8 GiB RAM 和 2 GiB 显存。','分别设置内存和显存的预留值。'][i])).join('')}
${S.guard===4?`<div class="cols"><label>RAM 预留 / GiB<input id="ram" type="number" min="0" step="0.5" value="${S.ram}"></label><label>每卡预留 / GiB<input id="vram" type="number" min="0" step="0.5" value="${S.vram}"></label></div>`:''}
`}
function usage(id){return tasks.filter(t=>t.m===id)}
function eject(id,local){
if(!live[id]?.managed)return say("外部服务由原程序管理")
let jobs=usage(id)
 if(live[id].apiBusy)return (local?localDialog:dialog)('busy','卸载 '+rawName(id),`<p>外部 API 正在使用此实例，另有 ${jobs.length} 个本地任务。可等待所有请求结束后卸载。</p><div class="row actions">${btn('close','返回','','box')+btn('defer:'+id,'等待完成后卸载','','box')}</div>`)
 if(!jobs.length&&!S.pins[id])return release(id)
 const vs=live[id]?.voice, slots=(vs?.instances||[]).filter(x=>x.pid), isVoice=!!vs?.supported
 const scope=isVoice?`将释放「${esc(rawName(id))}」的全部语音常驻槽位${slots.length?`（${slots.length} 个进程：PID ${slots.map(x=>x.pid).join('、')}）`:''}；不是只停止其中一个 PID。`:''
 ;(local?localDialog:dialog)('busy','卸载 '+rawName(id),`<p>${scope}${S.pins[id]?'该模型已锁定常驻，手动卸载会解除锁定。':''}${jobs.length?'以下任务正在使用这个模型，其他模型不受影响。':'当前没有运行中的任务。'}</p>
${jobs.length?`<div class="between"><b>受影响任务 · ${jobs.length}</b>${btn('all','全选','','mini box')}</div>
${jobs.map(t=>`<label class="row card"><input class="taskpick" type="checkbox" value="${t.id}" checked><div class="grow">${meter(esc(t.label),t.pct+'%',t.pct)}</div></label>`).join('')}
<p>取消部分任务后，其他任务会继续运行，全部结束后再卸载。</p>`:''}
 <div class="row actions">${btn('close','返回','','box')+ (jobs.length?btn('defer:'+id,'等待完成后卸载','','box')+btn('stop:'+id,'全部取消并卸载','','danger'):btn('release:'+id,'解锁并卸载','','danger'))}</div>`)
}
function choose(i){S.data[root(i)]=Date.now();let t=models[i][2];close();if(!t.includes(S.mode)||!sessions().length){if(S.lock)return say('先解锁布局，再切换模态');openMode(t[0],true)}cur().model=i;search='';save();render()}
const DV=window['dockview-core']
let dock,building=false,undoPile=[],recent=null,serialTimer,seq=0,saving=false
const utilities={library:['会话记录','PanelLeft'],monitor:['性能管理器','Activity'],params:['参数','SlidersHorizontal'],jobs:['任务队列','ListChecks'],timeline:['时间线','ListVideo']}
const presets=['简洁视图','双模型对比','音频制作','运行监控','大屏展示']
S.views??=[];S.viewName??=presets[0]
const makeId=()=>'c'+crypto.randomUUID().replaceAll('-','')
S.history.flat().forEach(r=>r.id??=makeId())
const entry=id=>S.history.flat().find(r=>r.id===id)
const label=id=>utilities[id]?.[0]||types[S.history.findIndex(l=>l.includes(entry(id)))]||'会话'
const sessions=()=>dock.panels.filter(p=>entry(p.id))
function panelTarget(id){
 const b=S.bindings[id]||''
 if(b&&b!=='new'){
  const r=entry(b)
  return {r,lost:!r||!dock.getPanel(b)||!refs[b]}
 }
 const f=entry(focusId)
 if(f&&dock.getPanel(focusId))return {r:f,lost:false}
 const open=sessions()[0]
 if(open)return {r:entry(open.id),lost:false}
 const c=cur()
 return {r:c&&entry(c.id)?c:null,lost:false}
}
function title(id){
 const r=entry(id);if(r)return r.title||label(id)
 return label(id)
}
function refreshTitles(){
 if(!dock)return
 for(const p of dock.panels){const t=title(p.id);if(p.title!==t)p.api.setTitle(t)}
}
// Narrow windows cannot fit four extra columns beside the dual sessions: tools
// opened from a session's own toolbar live as tabs in that session's group.
const compactDock=()=>node('dock').clientWidth<1500
function toggleSessionTool(sessionId,kd,detach=false){
 if(!entry(sessionId))return utility(kd,true)
 if(S.lock)return say('布局已锁定')
 ensureDIntent()
 const existing=Object.keys(refs).find(v=>kind(v)===kd&&S.owners?.[v]===sessionId&&dock.getPanel(v))
 if(existing&&(S.bindings[existing]||'')===sessionId){
  if(detach){
   if(nativeOut.has(existing)||detached.has(existing))return say('已在独立窗口')
   pop(existing);return
  }
  dock.getPanel(existing).api.close();return
 }
 // Re-use an available default (follow) instance instead of stealing a panel
 // another session already owns or that the user copied/fixed separately.
 const free=panels(kd).map(id=>dock.getPanel(id)).find(p=>p&&!(S.bindings[p.id]||'')&&!S.owners?.[p.id]&&!S.copies?.[p.id])
 if(free){S.bindings[free.id]=sessionId;S.owners[free.id]=sessionId;save();params();sidebar();refreshTitles();renderInsights();if(detach)pop(free.id);return}
 const base=['params','library','stats','tokens','context'].includes(kd)?kd:'library',id=base+'_'+makeId()
 S.extra[id]=kd;utilities[id]=utilities[base]||utilities.library;S.bindings[id]=sessionId;S.owners[id]=sessionId
 const anchor=dock.getPanel(sessionId)||sessions()[0]||dock.panels[0]
 const compact=kd==='params'&&refs[sessionId]?.clientWidth<655
 if(compact)add(id,anchor,'within')?.api.setActive()
 else add(id,anchor,kd==='library'?'left':'right',kd==='params'?285:kd==='library'?250:310)?.api.setActive()
 render()
 if(detach)pop(id)
}
function point(id){
const row=entry(id);if(!row)return
S.mode=S.history.findIndex(l=>l.includes(row));S.tab[S.mode]=S.history[S.mode].indexOf(row);focusId=id;pane=refs[id]
}
function focusPanel(id){
markOpened(id)
if(!entry(id)||!refs[id]||id===focusId)return
if(quickAnchor&&popup==='models')close()
point(id);search='';sidebar();params();renderInsights();save()
if(typeof onHostFocusSessionChanged==='function')onHostFocusSessionChanged(id)
}
function route(e){eventDoc=e.target.ownerDocument||document;
const el=e.target.closest?.('[data-panel]')
if(el&&entry(el.dataset.panel))focusPanel(el.dataset.panel)
}
function component(){
const holder=document.createElement('div'),el=document.createElement('section')
holder.className='holder';holder.append(el);let id
return {element:holder,init(p){id=p.api.id;el.className='module '+(utilities[id]?kind(id):'session');el.dataset.panel=id;refs[id]=el
if(id==='library')el.innerHTML='<div id="libtop"></div><div id="history"></div>'
if(utilities[id])el.id=id
},dispose(){if(refs[id]===el){if(typeof disposePluginDockPanel==='function')disposePluginDockPanel(id);el.querySelector('.scroll')?.followObserver?.disconnect();if(!utilities[id]&&!detached.has(id)&&!nativeOut.has(id)){if(typeof disposeDraftField==='function')disposeDraftField(id);if(typeof disposeSessionAudio==='function')disposeSessionAudio(id,true)}barObserver.unobserve(el);watchChart.unobserve(el);freeze.delete(id);hoverPerf.delete(id);editPerf.delete(id);if(!nativeOut.has(id))back(id);delete refs[id]}}}
}
function headerTools(group){
const el=document.createElement('div');el.className='panelbuttons'
function op(kind){
let p=group.activePanel;if(!p)return
if(kind==='zoom'){if(p.api.isMaximized())p.api.exitMaximized();else p.api.maximize();return}
if(kind==='tabs'){
 const rows=group.panels.map(tab=>btn('locateTab:'+tab.id,'<span class="ellipsis">'+esc(title(tab.id))+'</span>',p.id===tab.id?'Check':'PanelTop',p.id===tab.id?'sel':'',esc(title(tab.id)))).join('')
 dropdown('tabList',el.querySelector('[data-a=tabHeader]'),'<div class="stack">'+rows+'</div>','本组标签')
 layer.querySelector('.sel')?.scrollIntoView({block:'nearest'})
 return
}
if(kind==='out'){panelOp('out',p);return}
if(kind==='more'){const id=p.id
dropdown('tools',el.querySelector('[data-a=moreHeader]'),`<div class="stack">${[
['zoom','最大化 / 还原','Maximize2'],['float','在界面内浮动','AppWindow'],['out','移到独立窗口','ExternalLink'],['splitR','靠右停靠','Columns2'],['splitB','靠下停靠','Rows2'],['join','合并成标签页','PanelsTopLeft'],['dismiss','关闭此面板','X']].map(([k,t,ic])=>btn('panel:'+k,t,ic,'box')).join('')}</div>`,'窗口操作');staged=p;return}
}
el.innerHTML=ico('tabHeader','List','本组标签')+(!nativeChild?ico('outHeader','ExternalLink','移到独立窗口'):'')+ico('zoomHeader','Maximize2','最大化 / 还原')+ico('moreHeader','Ellipsis','窗口选项')
el.onpointerdown=e=>e.stopPropagation()
el.onclick=e=>{e.stopPropagation();const action=e.target.closest('button')?.dataset.a;if(action)op(action==='zoomHeader'?'zoom':action==='tabHeader'?'tabs':action==='outHeader'?'out':'more')}
return {element:el,init(){},dispose(){}}
}
function panelOp(op,p){
close();if(!p||!dock.getPanel(p.id))return
if(op==='zoom')return p.api.isMaximized()?p.api.exitMaximized():p.api.maximize()
if(S.lock)return say('请先解锁布局')
if(op==='dismiss')return p.api.close()
if(op==='out'){
 if(typeof isPluginDockPanel==='function'&&isPluginDockPanel(p.id))return detachPluginDockPanel(p.id)
 return pop(p.id)
}
if(op==='float'){if(p.group.api.location.type==='floating')return say('已在浮动窗口中');return dock.addFloatingGroup(p,{width:Math.min(550,innerWidth*.7),height:Math.min(420,innerHeight*.7),x:90,y:60})}
const ref=[...sessions(),...dock.panels].find(v=>v.group!==p.group&&v.group.api.location.type==='grid')
if(!ref&&op==='join')return say('没有其他可合并的窗口组')
p.api.moveTo({group:ref?.group,position:op==='splitR'?'right':op==='splitB'?'bottom':'center'})
}
function pop(id){
 if(window.moduHelmNative)return popNative(id)
 if(detached.has(id))return detached.get(id).w.focus()
const el=refs[id],w=window.open('','_blank','popup,width=820,height=630')
if(!w)return dialog('popup','窗口被浏览器拦截','<p>点击下面的按钮重新打开，或使用面板菜单中的界面内浮动。</p>'+btn('retryOut:'+id,'打开独立窗口','ExternalLink','primary'))
w.document.title=title(id)+' · ModuHelm'
for(const sheet of document.querySelectorAll('style'))w.document.head.append(sheet.cloneNode(true))
 w.document.body.innerHTML=`<div class="child"><div class="between titlebar"><strong>${esc(label(id))}</strong><div>${ico('childMin','Minus','最小化子窗口')+ico('childTop','Pin','永远置于前端')+ico('back:'+id,'PanelsTopLeft','重新停靠')+ico('back:'+id,'X','关闭窗口并停靠')}</div></div></div>`
const parent=el.parentNode
parent.innerHTML=`<div class="empty">${I('ExternalLink')}<p>已移至独立窗口</p>${btn('back:'+id,'重新停靠','','box')}</div>`
w.document.querySelector('.child').append(el)
detached.set(id,{w,parent,el})
bind(w.document);decorateChild(id,w.document);sidebar();params()
w.addEventListener('pagehide',()=>back(id),{once:true})
}
async function popNative(id){
 if(!refs[id]&&!dock.getPanel(id))return
 if(nativeOut.has(id)){
  const existing=nativeOut.get(id)
  api('window',{action:'focusChild',label:existing.label}).catch(()=>{})
  return
 }
 save()
 const childKind=entry(id)?'session':'panel'
 const p=dock.getPanel(id)
 const groupId=p?.group?.id||''
 const siblingId=p?.group?.panels?.find(x=>x.id!==id)?.id||''
 const panelKind=utilities[id]?kind(id):'session'
 let r
 try{r=await api('window',{action:'openChild',panel:id,kind:childKind})}catch(e){return say('无法打开独立窗口 · '+e.message)}
 nativeOut.set(id,{label:r.label,kind:childKind,groupId,siblingId,panelKind})
 if(p){
  try{p.api.close()}catch{}
 }
 if(!building){render();sidebar();params()}
 say('已移到独立窗口')
}
async function popNativeDialog(dialogKey){
 if(!window.moduHelmNative||nativeChild)return
 const panel='dialog:'+dialogKey
 save()
 let r
 try{r=await api('window',{action:'openChild',panel,kind:'dialog'})}catch(e){return say('无法打开独立窗口 · '+e.message)}
 const w=winMap.get(dialogKey)
 if(w&&!w.classList.contains('nativeDialogHost'))end7(w)
 nativeOut.set(panel,{label:r.label,kind:'dialog',dialogKey})
 say(r.existing?'已切换到独立窗口':'已移到独立窗口')
}
function restoreNative(id,closeChild=true){
 const n=nativeOut.get(id);if(!n)return
 nativeOut.delete(id)
 if(closeChild)api('window',{action:'closeChild',label:n.label}).catch(()=>{})
 if(!building&&n.kind!=='dialog'){
  if(!dock.getPanel(id)&&(entry(id)||utilities[id])){
   const sib=n.siblingId?dock.getPanel(n.siblingId):null
   const prevGroup=n.groupId?dock.groups.find(g=>g.id===n.groupId&&g.activePanel)?.activePanel:null
   const activeAnchor=dock.getPanel(focusId)||sessions()[0]||dock.panels[0]||null
   const ref=sib||prevGroup||activeAnchor
   let restored=null
   if(ref){
    restored=add(id,ref,'within')
   }else{
    restored=add(id)
   }
   restored?.api.setActive()
   if(entry(id))point(id)
  }else if(dock.getPanel(id)){
   dock.getPanel(id).api.setActive()
   if(entry(id))point(id)
  }
  render();sidebar();params()
 }
}
function handleNativeWindowClosed(panel,label){
 if(panel&&nativeOut.has(panel)){restoreNative(panel,false);return}
 if(label){
  for(const [id,info] of nativeOut.entries()){
   if(info.label===label){restoreNative(id,false);return}
  }
 }
}
async function checkNativeChildren(){
 if(!window.moduHelmNative||nativeChild||!nativeOut.size)return
 try{const r=await api('window',{action:'children'}),open=new Set(r.panels||[]);for(const id of [...nativeOut.keys()])if(!open.has(id))restoreNative(id,false)}catch{}
}
async function recallAllWindows(){
 try{
  let redocked=0
  for(const [id,info] of [...nativeOut.entries()]){
   if(info.kind!=='dialog'){
    restoreNative(id,true)
    redocked++
   }
  }
  const r=await api('window',{action:'recallAll'})
  const count=Array.isArray(r?.recalled)?r.recalled.length:0
  if(redocked&&count)say(`已重新停靠 ${redocked} 个面板，并召回 ${count} 个独立窗口`)
  else if(redocked)say(`已将 ${redocked} 个独立窗口重新停靠回主界面`)
  else say(count?`已将 ${count} 个独立窗口召回当前屏幕`:'当前没有已打开的独立窗口')
 }catch(e){reportError(e)}
}
function back(id){
 if(nativeOut.has(id))return restoreNative(id,true)
 if(nativeChild){
  if(nativeSync)try{nativeSync.postMessage({type:'reattach-panel',from:nativeChild.label,panel:id||nativeChild.panel})}catch{}
  return api('window',{action:'closeChild',label:nativeChild.label}).catch(()=>{})
 }
 const d=detached.get(id);if(!d)return
if(layer.ownerDocument===d.w.document){document.body.append(layer);close()}eventDoc=document;detached.delete(id);d.parent.replaceChildren(d.el);if(!d.w.closed)d.w.close();if(!building)sidebar()
}
let seconds=0,playTimer
function chrome(){document.body.classList.toggle('tv',S.viewName===presets[4]);
topbar()
if(refs.jobs)refs.jobs.innerHTML=taskHTML()
if(refs.jobs)refs.jobs.classList.toggle('denseJobs',!!S.presentation.jobs?.dense);if(refs.timeline)timeline(refs.timeline)
lib=!!refs.library;right=!!refs.params
}
function render(){
if(building)return
const activeDraft=rememberDraft7()
if(quickAnchor&&!quickAnchor.isConnected)close()
const selected=refs[focusId]?focusId:sessions()[0]?.id
for(let p of sessions()){
 if(!refs[p.id])continue;point(p.id)
 if(p.title!==title(p.id))p.api.setTitle(title(p.id))
 bodyHTML()
}
if(selected)point(selected)
else pane=null
 chrome();sidebar();params();updateModelBars()
 try{renderInsights()}catch(e){console.error(e)}
 refreshTitles()
 if(quickAnchor&&!quickAnchor.isConnected&&popup?.startsWith('insight-')){
 const next=refs[insightCardSession]?.querySelector('[data-a="insight:'+popup.slice(8)+'"]')
 if(next){quickAnchor=next;next.setAttribute('aria-expanded','true');locateQuick()}
}
if(quickAnchor&&!quickAnchor.isConnected)close()
restoreDraft7(activeDraft)
requestAnimationFrame(refreshLocators)
 if(!sessions().length&&refs.params)refs.params.innerHTML='<div class="pad muted">选择一个会话查看参数。</div>'
 updateAudioPlayers()
 save()
}
let lastGridRowWidths=null,panelReturnSnaps=new Map(),spaceReturnApplying=false,queuedSpaceReturn=null
function captureRowWidths(){
 if(!dock||building)return null
 const total=node('dock')?.clientWidth||0
 if(!total)return null
 const groups=dock.groups.filter(g=>g.api.location.type==='grid'&&g.activePanel)
 if(!groups.length)return null
 const rows=groups.map(g=>{
  const p=g.activePanel,el=refs[p.id],rect=el?.getBoundingClientRect()
  if(!rect||rect.width<10)return null
  return {id:p.id,groupId:g.id,kind:entry(p.id)?'session':kind(p.id),x:rect.x,top:rect.top,width:rect.width}
 }).filter(Boolean).sort((a,b)=>a.x-b.x)
 return rows.length?{total,rows}:null
}
function rememberReturnSnap(newId,anchorId){
 const snap=captureRowWidths()
 if(!snap)return
 panelReturnSnaps.set(newId,{anchorId,snap})
}
function returnSpaceOnClose(removedId,deferredSaved=null){
 const saved=deferredSaved||panelReturnSnaps.get(removedId)
 panelReturnSnaps.delete(removedId)
 if(building||S.viewName===presets[1])return
 if(spaceReturnApplying){
  queuedSpaceReturn={removedId,saved:saved||null}
  return
 }
 const prev=saved?.snap||lastGridRowWidths
 if(!prev||!prev.rows?.length)return
 const removedEntry=prev.rows.find(x=>x.id===removedId)
 // Only redistribute for side non-session panels (e.g., params / inspector / plugin)
 if(removedEntry&&removedEntry.kind==='session')return
 if(removedEntry&&removedEntry.kind==='library')return
 const current=captureRowWidths()
 if(!current||current.rows.length<2)return
 // Check all remaining panels are on the same horizontal row
 const top0=current.rows[0].top
 if(current.rows.some(r=>Math.abs(r.top-top0)>12))return
 const sessRows=current.rows.filter(r=>r.kind==='session')
 const sideRows=current.rows.filter(r=>r.kind==='library')
 if(!sessRows.length||!sideRows.length)return
 const targetSess=(saved?.anchorId&&sessRows.find(r=>r.id===saved.anchorId))||sessRows[0]
 const total=current.total
 let usedSide=0
 const targets=[]
 for(const r of current.rows){
  if(r.id===targetSess.id)continue
  const oldRow=prev.rows.find(x=>x.id===r.id)
  const w=oldRow?Math.max(180,Math.min(Math.round(total*0.42),Math.round(oldRow.width))):Math.round(r.width)
  targets.push({id:r.id,x:r.x,w})
  usedSide+=w
 }
 const mainW=Math.max(260,total-usedSide)
 targets.push({id:targetSess.id,x:targetSess.x,w:mainW})
 targets.sort((a,b)=>a.x-b.x)
 spaceReturnApplying=true
 try{
  for(const t of targets){const p=dock.getPanel(t.id);if(p)p.api.setSize({width:t.w})}
 }finally{setTimeout(()=>{spaceReturnApplying=false;lastGridRowWidths=captureRowWidths();if(queuedSpaceReturn){const next=queuedSpaceReturn;queuedSpaceReturn=null;returnSpaceOnClose(next.removedId,next.saved)}},60)}
}
function add(id,ref,dir,width,height,float){
if(dock.getPanel(id)){dock.getPanel(id).api.setActive();return dock.getPanel(id)}
if(!building&&!float&&(dir==='right'||dir==='left')&&!entry(id))rememberReturnSnap(id,ref?.id)
const obj={id,component:'window',title:title(id),minimumWidth:kind(id)==='params'?235:kind(id)==='library'?220:200,minimumHeight:96}
if(ref)obj.position={referencePanel:ref,direction:dir||'within'}
if(width)obj.initialWidth=width
if(height)obj.initialHeight=height
if(float)obj.floating={width:480,height:355,x:80,y:50}
return dock.addPanel(obj)
}
function openMode(mode,newSession=true,where='within',existing){
const fromMode=S.mode
if(S.lock&&!existing){say('请解锁布局后新建');return}
const old=dock.getPanel(focusId)||sessions()[0]
let r=existing||S.history[mode][S.tab[mode]]
if(newSession){r=newRow('新建'+types[mode]+'会话',mode,1);r.model=S.history[mode][S.tab[mode]]?.model??defaults[mode];r.id=makeId();r.workspace=S.defaultWorkspace||''
 if(mode===0){const remembered=S.lastPresetId&&harnessPresets.some(p=>p.id===S.lastPresetId)?S.lastPresetId:'';if(fromMode===0&&remembered){r.agentMode='preset';r.agentPreset=remembered}else{r.agentMode='chat';r.agentPreset='builtin-general'}}
 S.history[mode].unshift(r)}
S.mode=mode;S.tab[mode]=S.history[mode].indexOf(r)
const p=add(r.id,where==='float'?null:old,where,undefined,undefined,where==='float')
p.api.setActive();point(r.id);search='';close();render()
}
function utility(k,toggle=false){
if(S.lock)return say('布局已锁定')
if(isInspector(k))return revealInspector(focusId,k)
const p=dock.getPanel(k)
if(p){if(toggle)p.api.close();else p.api.setActive();return}
const anchor=dock.getPanel(focusId)||sessions()[0]||dock.panels[0]
 if(compactDock()&&['params','library'].includes(k))add(k,anchor,'within')
 else if(k==='instances')add(k,anchor,'below',undefined,265);else if(k==='monitor')add(k,anchor,'below',undefined,Math.min(460,Math.round(innerHeight*.44)))
else if(['timeline','jobs','monitor'].includes(k))add(k,anchor,'below',undefined,242)
else add(k,anchor,['params','stats','tokens','context'].includes(k)?'right':'left',k==='params'?285:['stats','tokens','context'].includes(k)?310:250)
render()
}
function snapshot(){return {presentation:structuredClone(S.presentation),layout:dock.toJSON(),focus:focusId,name:S.viewName}}
function track(){
if(building)return
clearTimeout(serialTimer)
serialTimer=setTimeout(()=>{if(building)return
const s=snapshot()
if(recent&&JSON.stringify(recent.layout)!==JSON.stringify(s.layout)){undoPile.push(recent);if(undoPile.length>24)undoPile.shift()}
recent=s;S.last=s;save()
},120)
}
function restore(v,undo=false){
 exitZen()
 dIntent=null
if(!v)return
if(v.layoutOnly)v=remapView(v)
if(!undo&&recent)undoPile.push(snapshot());if(playTimer)stopPreview()
building=true
try{
panelReturnSnaps.clear()
queuedSpaceReturn=null
for(const id of [...detached.keys()])back(id)
dock.clear()
if(typeof v!=='object'){
const n=+v;S.viewName=presets[n]
const r=t=>S.history[t][S.tab[t]].id
let center=add(n===4?cur().id:n===1&&S.pair?.includes(r(0))?S.pair[0]:r(n===2?1:0));if(n===4){S.presentation.monitor={...prefs('monitor'),device:'all',style:'compact'};add('monitor',center,'below',undefined,228)}
 if(n===0){
 if(S.owners.library){S.bindings.library='';delete S.owners.library}
 if(innerWidth>720)add('library',center,'left',Math.min(352,Math.max(243,Math.round(innerWidth*.19))))
// Simple layout always starts with the parameter panel closed.
}
if(n===1){
const pair=S.pair||[]
const list=S.history[0]
let second=list.find(x=>x.id===pair.find(t=>t!==center.id)) || list.find(x=>x.compare&&x.id!==center.id)
if(!second){second=newRow('对比会话',0);second.id=makeId();second.compare=true;const other=services.findIndex((m,i)=>m?.kind==='chat'&&i!==entry(center.id).model);second.model=other<0?entry(center.id).model:other;list.push(second)}

 S.manualSplit=false;S.pair=[center.id,second.id];S.bindings.library='';delete S.owners.library;delete S.copies.library
 dIntent={ratio:.5,tools:{}}
const width=node('dock').clientWidth
const middle=Math.max(width>=1150?248:220,Math.min(540,Math.round(width*.135)))
const side=Math.round((width-middle)/2)
const rightPanel=add(second.id,center,'right',side)
const libPanel=add('library',center,'left',middle)
rightPanel.api.setSize({width:side})
libPanel.api.setSize({width:middle})
center.api.setSize({width:side})
}
 if(n===2){if(S.owners.params){S.bindings.params='';delete S.owners.params}add('timeline',center,'below',undefined,Math.min(315,Math.round(node('dock').clientHeight*.42)));add('params',center,'right',280);add(r(3),center,'within')}
if(n===3){center.api.close();center=add('monitor');const j=add('jobs',center,'right',Math.min(390,Math.round(innerWidth*.27)));add('instances',j,'below',undefined,Math.round(innerHeight*.52));S.presentation.monitor={...prefs('monitor'),style:'trend',device:'all'}}
center.api.setActive();point(center.id)
 }else{if(v.presentation)S.presentation=structuredClone(v.presentation);dock.fromJSON(v.layout);S.viewName=v.name;point(v.focus);if(dock.getPanel(v.focus))dock.getPanel(v.focus).api.setActive();
  // Layouts saved by v0.2.2 pinned a tool with S.bindings only. Treat such a
  // fixed instance as the session's own tool, unless it was a manual copy.
  for(const p of dock.panels){const kd=kind(p.id),b=S.bindings[p.id];if((kd==='params'||kd==='library')&&b&&b!=='new'&&!S.copies[p.id]&&!S.owners[p.id]&&!Object.keys(S.owners).some(id=>S.owners[id]===b&&kind(id)===kd))S.owners[p.id]=b}
 }
 for(const key in S.owners)if(!dock.getPanel(key))delete S.owners[key]
 }finally{building=false}
render();recent=snapshot();S.last=recent;save()
 if(S.viewName===presets[1]){ensureDIntent();scheduleDReflow()}
}
function lock(){
node('dock').classList.toggle('locked',!!S.lock);dock.updateOptions({disableDnd:!!S.lock});chrome();save()
}
// RC2 D: one intent for the side-by-side compare row. Tools keep their own
// width; the remaining main area is split by the last user-made ratio. A
// missing/shared record panel is a tool too, but its default follows 13.5%.
let dIntent=null,dApplying=false,dDragging=false,dFrame=0,dCorrect=0
const dBase=w=>Math.min(540,Math.max(w>=1150?248:220,Math.round(w*.135)))
function dState(){
 if(S.viewName!==presets[1]||!S.pair||building||!dock)return null
 const total=node('dock').clientWidth
 if(total<1180)return null
 const groups=dock.groups.filter(g=>g.api.location.type==='grid')
 if(!groups.length||dock.groups.some(g=>g.api.location.type!=='grid')||groups.some(g=>g.panels.length!==1))return null
 const panels=groups.map(g=>g.panels[0]),els=panels.map(p=>refs[p.id])
 if(els.some(e=>!e||!e.isConnected))return null
 const rects=els.map(e=>e.getBoundingClientRect())
 if(rects.some(r=>Math.abs(r.top-rects[0].top)>4))return null
 const span=rects.reduce((s,r)=>s+r.width,0)
 if(Math.abs(span-total)>8)return null
 const items=panels.map((p,i)=>{const kd=kind(p.id);return {id:p.id,kind:(kd==='params'||kd==='library')?kd:(entry(p.id)?'session':kd),w:rects[i].width,x:rects[i].x}}).sort((a,b)=>a.x-b.x)
 if(items.some(i=>!['session','params','library'].includes(i.kind)))return null
 const sess=items.filter(i=>i.kind==='session')
 if(sess.length!==2||!S.pair.every(id=>sess.some(s=>s.id===id)))return null
 return {items,sess,total}
}
function ensureDIntent(){
 if(S.viewName!==presets[1])return null
 if(dIntent)return dIntent
 const st=dState();if(!st)return null
 dIntent={ratio:.5,tools:{}}
 for(const it of st.items)if(it.kind!=='session')dIntent.tools[it.id]=Math.round(it.w)
 const cost=id=>st.items.filter(i=>i.kind==='params'&&S.owners[i.id]===id).reduce((s,i)=>s+i.w,0)
 const a=st.sess[0].w+cost(st.sess[0].id),b=st.sess[1].w+cost(st.sess[1].id)
 if(a+b>0)dIntent.ratio=a/(a+b)
 return dIntent
}
function recordDIntent(){
 const st=dState();if(!st)return
 if(!dIntent)dIntent={ratio:.5,tools:{}}
 const [a,b]=st.sess
 const cost=id=>st.items.filter(i=>i.kind==='params'&&S.owners[i.id]===id).reduce((s,i)=>s+i.w,0)
 const ba=a.w+cost(a.id),bb=b.w+cost(b.id)
 if(ba+bb>0)dIntent.ratio=ba/(ba+bb)
 for(const it of st.items)if(it.kind!=='session')dIntent.tools[it.id]=Math.round(it.w)
}
function applyDWidths(targets){
 if(dApplying||building)return
 dApplying=true
 try{
  // Set left to right. Dockview gives the delta to the next group, so the last
  // group is the remainder. A corrective pass absorbs rounding.
  for(const t of targets){const p=dock.getPanel(t.id);if(p)p.api.setSize({width:Math.max(60,Math.round(t.w))})}
 }finally{setTimeout(()=>{dApplying=false},40)}
}
function reflowD(){
 if(dApplying){setTimeout(scheduleDReflow,60);return}
 if(dDragging||building)return
 const st=dState();if(!st)return
 const intent=ensureDIntent();if(!intent)return
 for(const k of Object.keys(intent.tools))if(!st.items.some(i=>i.id===k))delete intent.tools[k]
 let tools=0,targets=[],owned={[st.sess[0].id]:0,[st.sess[1].id]:0}
 for(const it of st.items){
  if(it.kind==='session')continue
  if(!(it.id in intent.tools))intent.tools[it.id]=Math.round(it.w)
  const w=it.id==='library'&&!S.owners.library?dBase(st.total):intent.tools[it.id]
  const fixed=it.kind==='params'?Math.max(220,Math.min(360,w)):Math.max(180,Math.min(420,w))
  targets.push({id:it.id,w:fixed})
  if(it.kind==='params'&&intent.tools&&S.owners[it.id] in owned)owned[S.owners[it.id]]+=fixed
  else tools+=fixed
 }
 const budgets=st.total-tools
 if(budgets<380)return
 const wa=Math.max(140,Math.round(budgets*intent.ratio)-owned[st.sess[0].id])
 const wb=budgets-owned[st.sess[0].id]-owned[st.sess[1].id]-wa
 if(wb<140)return
 targets.push({id:st.sess[0].id,w:wa},{id:st.sess[1].id,w:wb})
 targets.sort((a,b)=>st.items.find(i=>i.id===a.id).x-st.items.find(i=>i.id===b.id).x)
 const diff=targets.some(t=>{const it=st.items.find(i=>i.id===t.id);return Math.abs(it.w-t.w)>1.5})
 if(!diff)return
 dCorrect=0
 applyDWidths(targets)
 requestAnimationFrame(()=>{if(dApplying||dDragging||building)return;const s2=dState();if(!s2)return;const bad=targets.some(t=>Math.abs(s2.items.find(i=>i.id===t.id).w-t.w)>1.5);if(bad&&dCorrect++<2)applyDWidths(targets)})
}
function scheduleDReflow(){if(dFrame)return;dFrame=requestAnimationFrame(()=>{dFrame=0;reflowD()})}
function createNativeChildDockShim(){
 const panelsList=[]
 return {
  panels:panelsList,
  groups:[],
  getPanel:id=>panelsList.find(p=>p.id===id)||null,
  addPanel:obj=>{
   const existing=panelsList.find(p=>p.id===obj.id)
   if(existing)return existing
   const p={
    id:obj.id,
    title:obj.title||obj.id,
    group:{api:{location:{type:'grid'}},panels:panelsList,activePanel:null},
    api:{
     id:obj.id,
     setTitle(t){
      p.title=t
      document.title=t+' · ModuHelm'
      const h=document.querySelector('#childhost .titlebar strong')
      if(h)h.textContent=t
     },
     setActive(){},
     close(){if(nativeChild)api('window',{action:'closeChild',label:nativeChild.label}).catch(()=>{})},
     isMaximized:()=>false,
     maximize(){},
     exitMaximized(){},
     moveTo(){},
     setSize(){},
    }
   }
   p.group.activePanel=p
   panelsList.push(p)
   return p
  },
  layout(){},
  hasMaximizedGroup:()=>false,
  exitMaximizedGroup(){},
  updateOptions(){},
  toJSON:()=>({}),
  clear(){panelsList.length=0},
 }
}
function startNativeChild(){
 layer=node('layer');toast=node('toast')
 for(const id of ['params','library','monitor'])fallback[id]=document.createElement('div')
 dock=createNativeChildDockShim()
 bind(document)
 mountNativeChild()
 document.addEventListener('scroll',e=>{if(!nativeSync||nativeScrolling||nativeApplying)return;const p=e.target.closest?.('[data-panel]')?.dataset.panel;if(p)nativeSync.postMessage({type:'scroll',panel:p,top:e.target.scrollTop||0})},true)
}
function wireChildTitlebar(host){
 const bar=host.querySelector('.titlebar');if(!bar)return
 let drag=null
 bar.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY};bar.setPointerCapture?.(e.pointerId)})
 bar.addEventListener('pointermove',e=>{if(!drag)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<3)return;drag=null;api('window',{action:'drag',label:nativeChild?.label}).catch(()=>{})})
 const stop=()=>{drag=null};bar.addEventListener('pointerup',stop);bar.addEventListener('pointercancel',stop)
 bar.addEventListener('dblclick',e=>{if(!e.target.closest('button'))api('window',{action:'max',label:nativeChild?.label}).catch(()=>{})})
}
function mountNativeChild(){
 const id=String(nativeChild?.panel||''),childKind=String(nativeChild?.kind||'')
 document.body.classList.add('nativeChildMode')
 const app=node('app');if(app)app.style.display='none'
 const isDialog=childKind==='dialog'||id.startsWith('dialog:')
 if(isDialog){
  const dialogKey=id.startsWith('dialog:')?id.slice(7):id
  const dialogTitles={dock:'模型坞',plugins:'扩展中心',settings:'设置'}
  const pageTitle=dialogTitles[dialogKey]||dialogKey
  document.body.classList.add('nativeChildDialogMode')
  const host=document.createElement('div');host.id='childhost';host.className='child'
  host.innerHTML=`<div class="between titlebar"><strong class="ellipsis">${esc(pageTitle)}</strong><div class="row">${ico('childTop','Pin','永远置于前端')}${ico('reattachDialog:'+dialogKey,'PanelsTopLeft','停靠回主窗口')}${ico('childMin','Minus','最小化子窗口')}${ico('childMax','Square','最大化或还原')}${ico('childClose','X','关闭独立窗口')}</div></div><div id="childpanel" class="nativeChildDialog"></div>`
  document.body.append(host)
  document.title=pageTitle+' · ModuHelm'
  wireChildTitlebar(host)
  const panelBox=node('childpanel')
  const dlg=document.createElement('section')
  dlg.dataset.win=dialogKey;dlg.dataset.kind=dialogKey
  dlg.className='nativeDialogHost'+(dialogKey==='settings'?' prefWindow':'')
  panelBox.append(dlg)
  winMap.set(dialogKey,dlg)
  if(dialogKey==='dock'){
   dlg.innerHTML='<div class="workTool"></div>'
   const work=dlg.querySelector('.workTool')
   work.innerHTML=`<div class="hubTop row wrap"><div class="search grow">${I('Search')}<input type="search" placeholder="查找模型、引擎或量化类型" aria-label="查找已登记模型"></div>${btn('tool:settings','引擎路径','Settings2','box')+btn('tool:bench','性能测试','Activity','box')+btn('addModel','添加模型','Plus','primary')}</div><div class="hubList"></div>`
   work.querySelector('input').oninput=()=>paintHub(dlg)
   paintHub(dlg)
   api('jobs?view=summary&limit=50').then(res=>{
    const rows=Array.isArray(res?.jobs)?res.jobs:[]
    if(!rows.length)return
    const byId=new Map(jobs.map(j=>[j.id,j]))
    for(const j of rows)if(!byId.has(j.id))byId.set(j.id,j)
    jobs=[...byId.values()].sort((a,b)=>(b.created||0)-(a.created||0))
    paintHub(dlg)
   }).catch(()=>{})
  }else if(dialogKey==='plugins'){
   dlg.innerHTML='<div class="extCenter"></div>'
   if(typeof renderExtensionsCenter==='function')renderExtensionsCenter(dlg)
  }else if(dialogKey==='settings'){
   dlg.innerHTML='<div class="inside stack"><div class="settingsBody"><div class="prefNav"></div><div class="prefPane"></div></div></div>'
   const nav=dlg.querySelector('.prefNav')
   const searchBox=`<div class="prefSearch">${I('Search')}<input id="settingsSearch" type="search" value="${esc(settingsQuery)}" placeholder="搜索全部设置…" aria-label="搜索全部设置"></div>`
   const navList=settingsPages.map(([t,icon],i)=>btn('settingTab:'+i,t,icon,i===settingsTab?'sel':'')).join('')
   nav.innerHTML=`${searchBox}<div class="prefNavList">${navList}</div>`
   settings(true)
  }else{
   dlg.innerHTML='<p class="pad muted">未知的独立弹窗类型：'+esc(dialogKey)+'</p>'
  }
  applyLook(document)
  return
 }
 if(!id){const p=document.createElement('p');p.textContent='面板不存在或已恢复停靠';p.style.padding='24px';document.body.append(p);return}
 let isSession=!!entry(id)||childKind==='session'
 if(!isSession&&!utilities[id]){
  const base=id.split('_')[0]
  if(utilities[base]){S.extra[id]=base;utilities[id]=utilities[base]}
  else if(childKind!=='panel'){isSession=true}
 }
 if(isSession&&!entry(id)){
  const r=newRow('新建聊天会话',0)
  r.id=id;r.workspace=S.defaultWorkspace||''
  const firstChat=services.findIndex(m=>serviceModes(m).includes(0))
  if(firstChat>=0)r.model=firstChat
  S.history[0].unshift(r)
 }
 const el=document.createElement('section')
 el.className='module '+(isSession?'session':kind(id))+' nativeChildPanel'
 el.dataset.panel=id
 if(!isSession){
  el.id=id
  if(kind(id)==='library')el.innerHTML='<div id="libtop"></div><div id="history"></div>'
 }
 refs[id]=el
 dock.addPanel({id,title:title(id)})
 const host=document.createElement('div');host.id='childhost';host.className='child'
 host.innerHTML=`<div class="between titlebar"><strong class="ellipsis">${esc(title(id))}</strong><div class="row">${ico('childTop','Pin','永远置于前端')}${ico('back:'+id,'PanelsTopLeft','重新停靠')}${ico('childMin','Minus','最小化子窗口')}${ico('childMax','Square','最大化或还原')}${ico('back:'+id,'X','关闭窗口并停靠')}</div></div><div id="childpanel"></div>`
 document.body.append(host);node('childpanel').append(el)
 document.title=title(id)+' · ModuHelm'
 wireChildTitlebar(host)
 if(isSession)point(id)
 try{
  decorateChild(id,document)
  if(!isSession&&kind(id)==='monitor'){beginCharts();renderPerformance(id)}
  else if(!isSession&&kind(id)==='jobs'){loadJobSummaryPage(true);chrome()}
  else render()
 }catch(e){console.error(e)}
}
let exitConfirmState={status:null,busy:false,forceArmed:false,conflictNotice:'',persistenceError:''}
function ensureExitBackdrop(){
 let bd=document.querySelector('.exitBackdrop')
 if(!bd){
  bd=document.createElement('div')
  bd.className='exitBackdrop'
  bd.setAttribute('aria-hidden','true')
  document.body.append(bd)
 }
 return bd
}
function removeExitBackdrop(){
 document.querySelectorAll('.exitBackdrop').forEach(el=>el.remove())
}
function exitStatusSummaryHTML(st){
 const modelsList=Array.isArray(st?.models)?st.models:[]
 const jobsList=Array.isArray(st?.jobs)?st.jobs:[]
 const runsList=Array.isArray(st?.runs)?st.runs:[]
 const streamsList=Array.isArray(st?.streams)?st.streams:[]
 const pending=Number(st?.persistencePending)||0
 const streamTotal=streamsList.reduce((acc,x)=>acc+(Number(x?.count)||0),0)
 const blocks=[]
 if(modelsList.length){
  blocks.push(`<div class="exitGroup"><div class="between"><b>已加载 / 加载中模型</b><span class="chip">${modelsList.length}</span></div><ul>${modelsList.map(m=>`<li><span>${esc(m.name||m.id)}</span><small class="muted">${esc(m.kind||'')}${m.state?' · '+esc(m.state):''}${m.pid?' · PID '+esc(m.pid):''}</small></li>`).join('')}</ul></div>`)
 }
 if(jobsList.length){
  blocks.push(`<div class="exitGroup"><div class="between"><b>活跃任务</b><span class="chip warn">${jobsList.length}</span></div><ul>${jobsList.map(j=>`<li><span>${esc(jobNames[j.kind]||j.kind||'任务')} · <code>${esc(String(j.id||'').slice(0,10))}</code></span><small class="muted">${esc(statuses[j.state]||j.state||'')}</small></li>`).join('')}</ul></div>`)
 }
 if(runsList.length){
  blocks.push(`<div class="exitGroup"><div class="between"><b>Agent 运行</b><span class="chip warn">${runsList.length}</span></div><ul>${runsList.map(r=>`<li><span><code>${esc(String(r.id||'').slice(0,10))}</code>${r.session?' · '+esc(entry(r.session)?.title||r.session.slice(0,10)):''}</span><small class="muted">${esc(r.state||'')}</small></li>`).join('')}</ul></div>`)
 }
 if(streamTotal>0){
  blocks.push(`<div class="exitGroup"><div class="between"><b>活跃推理流</b><span class="chip warn">${streamTotal}</span></div><ul>${streamsList.map(s=>`<li><span>${esc(s.modelId||'模型')}</span><small class="muted">${Number(s.count)||0} 个并发流</small></li>`).join('')}</ul></div>`)
 }
 if(pending>0){
  blocks.push(`<div class="exitGroup"><div class="between"><b>待落盘写入</b><span class="chip warn">${pending} 项</span></div><p class="muted">仍有 ${pending} 项已完成任务记录尚未成功写入磁盘，建议等待或排查磁盘空间后再安全退出。</p></div>`)
 }
 const persistenceBanner=exitConfirmState.persistenceError?`<div class="alert dangerNotice" role="alert"><b>已完成任务记录尚未落盘</b><p>${esc(exitConfirmState.persistenceError)}</p><p>请检查磁盘空间与目录权限后重试「卸载并安全退出」；若确认放弃未落盘结果，可显式选择「强制立即退出」。</p></div>`:''
 const conflictBanner=exitConfirmState.conflictNotice?`<div class="alert warn" role="alert">${esc(exitConfirmState.conflictNotice)}</div>`:''
 const forceBanner=exitConfirmState.forceArmed?`<div class="alert dangerNotice" role="alert"><b>强制立即退出风险提示</b><p>将直接终止仍在运行的模型进程、任务与推理流，未落盘数据可能丢失。请再次点击「确认强制立即退出」继续。</p></div>`:''
 return `<div class="exitConfirmBody stack">
  <p>检测到仍有活动中的模型、任务或未落盘状态。请选择退出方式：</p>
  ${persistenceBanner}
  ${conflictBanner}
  <div class="exitSummaryList">${blocks.join('')||'<p class="muted">当前无阻塞项，可直接安全退出。</p>'}</div>
  ${forceBanner}
  <div class="row actions">
   ${btn('exitCancel','取消','','box')}
   ${btn('exitGraceful',exitConfirmState.busy?'正在退出…':'卸载并安全退出','Power','primary')}
   ${btn('exitForce',exitConfirmState.forceArmed?'确认强制立即退出':'强制立即退出','TriangleAlert','danger')}
  </div>
 </div>`
}
function renderExitConfirmDialog(){
 const st=exitConfirmState.status
 if(!st)return
 ensureExitBackdrop()
 const existed=winMap.has('exitConfirm')
 const w=window7('exitConfirm','退出确认 · ModuHelm',exitStatusSummaryHTML(st),'exitConfirm',true)
 w.classList.add('t0Modal')
 w.setAttribute('aria-modal','true')
 w.style.zIndex=15200
 if(!existed){
  const z=zoom7(document),vw=Math.round(innerWidth/z),vh=Math.round(innerHeight/z)
  const W=Math.min(vw-24,w.rect7.width||540),H=Math.min(vh-48,w.rect7.height||420)
  w.rect7.x=Math.max(12,Math.round((vw-W)/2))
  w.rect7.y=Math.max(12,Math.round((vh-H)/2))
  layout7(w)
 }
 if(exitConfirmState.busy){
  w.querySelectorAll('button[data-a^="exit"]').forEach(b=>{b.disabled=true})
 }
}
function openExitConfirmDialog(status,conflictNotice='',opts={}){
 if(nativeChild||!status)return
 if(exitConfirmState.busy&&!opts.fromError)return
 if(status.canExitImmediately&&!conflictNotice&&!opts.persistenceError){
  submitAppExit('graceful',status.revision)
  return
 }
 exitConfirmState={status,busy:false,forceArmed:false,conflictNotice,persistenceError:opts.persistenceError||''}
 renderExitConfirmDialog()
}
async function requestAppExit(){
 try{
  const st=await api('exit/status')
  if(st?.canExitImmediately){
   await submitAppExit('graceful',st.revision)
   return
  }
  openExitConfirmDialog(st)
 }catch(e){reportError(e)}
}
async function submitAppExit(mode,expectedRevision){
 if(exitConfirmState.busy)return
 exitConfirmState.busy=true
 if(winMap.has('exitConfirm'))renderExitConfirmDialog()
 try{
  await api('exit',{mode,expectedRevision:expectedRevision||'',confirm:true})
  say(mode==='force'?'正在强制退出 ModuHelm…':'正在卸载模型并安全退出 ModuHelm…')
 }catch(e){
  exitConfirmState.busy=false
  if(e?.status===409&&e?.code==='PERSISTENCE_PENDING'){
   const freshStatus=e.exitStatus||(await api('exit/status').catch(()=>null))||exitConfirmState.status||{canExitImmediately:false,persistencePending:1,revision:expectedRevision||''}
   openExitConfirmDialog(freshStatus,'',{fromError:true,persistenceError:e.message||'部分已完成任务记录未能写入磁盘，安全退出已中止以防数据丢失。'})
   return
  }
  if(e?.status===409&&e?.code==='EXIT_STATE_CHANGED'){
   const freshStatus=e.exitStatus||(await api('exit/status').catch(()=>null))
   if(freshStatus){
    openExitConfirmDialog(freshStatus,'状态已变化，请重新确认',{fromError:true})
    return
   }
  }
  if(winMap.has('exitConfirm'))renderExitConfirmDialog()
  reportError(e)
 }
}
if(!nativeChild){
 window.addEventListener('mh:exit-confirm',e=>{if(e?.detail)openExitConfirmDialog(e.detail)})
}
function start(){
layer=node('layer');toast=node('toast')
for(const id of ['params','library','monitor'])fallback[id]=document.createElement('div')
bind(document)
dock=DV.createDockview(node('dock'),{theme:DV.themeDark,createComponent:component,createRightHeaderActionComponent:headerTools,createWatermarkComponent(){const el=document.createElement('div');el.innerHTML=btn('newpane','新建窗口','Plus','box');return{element:el,init(){},dispose(){}}}})
dock.onDidActivePanelChange(e=>{if(!building&&e.panel){focusPanel(e.panel.id);syncInspectorButtons()}})
 dock.onDidLayoutChange(()=>{track();if(!building&&!spaceReturnApplying)requestAnimationFrame(()=>{if(!spaceReturnApplying)lastGridRowWidths=captureRowWidths()});if(dDragging&&S.viewName===presets[1])recordDIntent();scheduleDReflow()})
 new ResizeObserver(()=>requestAnimationFrame(()=>{if(S.viewName===presets[1])scheduleDReflow()})).observe(node('dock'))
 node('dock').addEventListener('pointerdown',e=>{
  if(S.viewName===presets[1]&&e.target.closest('.dv-sash')){S.manualSplit=true;dDragging=true;ensureDIntent()}
 },true)
 window.addEventListener('pointerup',()=>{if(dDragging){dDragging=false;recordDIntent()}},true)
 window.addEventListener('pointercancel',()=>{if(dDragging){dDragging=false;recordDIntent()}},true)
 dock.onDidRemovePanel(ev=>{if(!building)queueMicrotask(()=>{if(ev?.id)requestAnimationFrame(()=>returnSpaceOnClose(ev.id));render();scheduleDReflow()})})
 if(window.moduHelmNative&&!nativeChild){setInterval(()=>{if(!document.hidden&&nativeOut.size)checkNativeChildren()},15000);if(!recoveredLoad)api('window',{action:'closeOrphans'}).catch(()=>{})}
 document.addEventListener('scroll',e=>{if(!nativeSync||nativeScrolling||nativeApplying)return;const p=e.target.closest?.('[data-panel]')?.dataset.panel;if(p)nativeSync.postMessage({type:'scroll',panel:p,top:e.target.scrollTop||0})},true)
node('dock').addEventListener('dblclick',e=>{if(S.lock||!e.target.closest('.dv-tab')||e.target.closest('button'))return
const p=dock.getPanel(e.target.closest('.dv-tab').dataset.tabPanelId);if(p)panelOp('zoom',p)})
window.addEventListener('beforeunload',()=>{for(const k of [...detached.keys()])back(k)})
try{restore(S.last||'0')}catch(e){console.error(e);restore('0')}
lock()
}



let placement='within'
function menu(anchor=quickAnchor||topAction('newpane')){
const html=`<div class="between"><b>会话</b><small>新建后可以直接拖动标签停靠</small></div>
<div class="segment">${['within','right','below','float'].map((k,n)=>btn('place:'+k,['标签页','右侧','下方','浮动'][n],'',k===placement?'sel':'')).join('')}</div>
<div class="cols">${types.map((t,i)=>btn('newmode:'+i,t,mi[i],'box')).join('')}</div>
<b>工具面板</b><div class="cols">${Object.entries(utilities).filter(([id])=>!S.extra[id]&&!String(id).startsWith('plug_')).map(([id,[t,ic]])=>btn('utility:'+id,t+(panels(id).length?(['library','params','monitor'].includes(id)?' · 再开一个':' · 已打开'):''),ic,'box')).join('')}</div>
${typeof pluginNewMenuSlotsHTML==='function'?pluginNewMenuSlotsHTML():''}
<p>会话记录、参数和性能管理器支持多开。要独立到另一个屏幕，请点标题栏的「···」。</p>`
dropdown('newpane',anchor?.isConnected?anchor:topAction('newpane'),html,'新建窗口')
}
function views(anchor=topAction('views')){
const layout=(id,title,hint,icon)=>`<button class="card full" data-a="preset:${id}">${I(icon)}<span><strong>${title}</strong><small>${hint}</small></span></button>`
const html=`<div class="cols">${presets.map((t,i)=>layout(i,t,['单会话与历史，参数按需展开','左侧会话记录，右侧等宽双对话','配音、音色、时间线','性能曲线、任务与实例','放大当前会话，底部迷你监视器'][i],['LayoutDashboard','Columns2','ListVideo','Activity','Monitor'][i])).join('')}</div>
<div class="between"><h3>我的视图</h3>${btn('saveView','保存当前视图','Save','mini box')}</div>
${S.views.map((v,i)=>`<div class="between item"><button class="grow" data-a="restore:${i}">${I('PanelsTopLeft')}<span class="ellipsis">${esc(v.name)}</span></button>${ico('deleteView:'+i,'Trash2','删除视图')}</div>`).join('')||'<p>保存面板、布局比例和标签组合。切换视图不会关闭模型。</p>'}
<div class="row actions">${btn('undo','撤销布局','Undo2','box')+btn('preset:0','恢复默认','RotateCcw','box')+(window.moduHelmNative&&!nativeChild?btn('recallAll','召回全部独立窗口','AppWindow','box'):'')}</div>`
 dropdown('views',anchor?.isConnected?anchor:topAction('views'),html,'切换视图')
}
function guide(){
dialog('guide','试试这三种动作',`<div class="card stack"><b>1　从一个会话开始</b><p>点击顶部「新建」打开配音或转写。左侧记录可直接拖到会话区，或拖到顶部提示区独立成窗。Shift + 单击记录可在右侧分屏。</p><b>2　把工具放到顺手的位置</b><p>单击底部资源条预览性能，可在预览中选择停靠，点击设备名查看详情，滑杆按钮可调整图表和硬件。拖动标签到边缘分屏，拖到中间合并。双击标签放大。右侧「···」可浮动、独立成窗或重新停靠。关闭面板不会取消任务。</p><b>3　把布局保存为视图</b><p>用顶部视图按钮切换到音频制作，拖动时间线，再点击保存。独立浏览器窗口关闭后回到原位置。</p></div><p>时间线按 M 标记，移动片段和裁剪边缘时自动吸附。按住 Shift 暂时绕过吸附。</p><div class="row actions">${btn('views','选择视图','PanelsTopLeft','primary')}</div>`)
}
function actions(a,raw,i,x,event){
switch (a) {
case 'newpane':placement='within';menu();break
case 'place':{
 placement=raw
 const seg=x?.closest('.segment')||layer?.querySelector('.quickBox.newpane .segment')
 if(seg){
  seg.querySelectorAll('[data-a^="place:"]').forEach(b=>{
   const on=b.dataset.a==='place:'+raw
   b.classList.toggle('sel',on)
   b.setAttribute('aria-pressed',String(on))
  })
 }else menu()
 break
}
case 'newmode':openMode(i,true,placement);break
case 'new':openMode(S.mode);break
case 'hist':openMode(S.mode,false,'within',S.history[S.mode][i]);break
case 'views':views();break
case 'preset':close();restore(raw);break
 case 'utility':close();if(['library','params','monitor'].includes(raw)&&panels(raw).length)duplicate(panels(raw)[0],placement==='within'?(raw==='library'?'left':'right'):placement,undefined,false);else utility(raw);break
 case 'right':{if(nativeChild){if(typeof openParamCenter==='function'&&cur())openParamCenter(cur());else say('请在主窗口调整参数');break}const sid=x.closest('.module.session')?.dataset.panel;if(sid)toggleSessionTool(sid,'params');else utility('params',true);break}
 case 'lib':{if(nativeChild){say('请在主窗口查看会话历史');break}const sid=x.closest('.module.session')?.dataset.panel;if(sid)toggleSessionTool(sid,'library');else utility('library',true);break}
case 'locateTab':close();dock.getPanel(raw)?.api.setActive();focusPanel(raw);break
case 'panel':panelOp(raw,staged);break
case 'retryOut':close();pop(raw);break;case 'back':back(raw);break
 case 'pinWin':togglePin7(raw);break
 case 'closeWin':{const w=winMap.get(raw);if(w)end7(w);close();break}
 case 'pinOpen':{const w=winMap.get(raw);if(w)front7(w);else openPin7(raw);break}
 case 'recallAll':close();recallAllWindows();break
 case 'appExit':close();requestAppExit();break
 case 'exitCancel':if(exitConfirmState.busy)break;end7(winMap.get('exitConfirm'));removeExitBackdrop();exitConfirmState={status:null,busy:false,forceArmed:false,conflictNotice:'',persistenceError:''};break
 case 'exitGraceful':if(exitConfirmState.status)submitAppExit('graceful',exitConfirmState.status.revision);break
 case 'exitForce':{
  if(!exitConfirmState.status)break
  if(!exitConfirmState.forceArmed){
   exitConfirmState.forceArmed=true
   renderExitConfirmDialog()
   break
  }
  submitAppExit('force',exitConfirmState.status.revision)
  break
 }
 case 'childMin':if(nativeChild)api('window',{action:'min',label:nativeChild.label});break
 case 'childMax':if(nativeChild)api('window',{action:'max',label:nativeChild.label});break
 case 'childClose':if(nativeChild)api('window',{action:'closeChild',label:nativeChild.label}).catch(()=>{});break
 case 'reattachDialog':{
  if(nativeSync)try{nativeSync.postMessage({type:'reattach-dialog',from:nativeChild?.label||'',dialogKey:raw})}catch{}
  if(nativeChild)api('window',{action:'closeChild',label:nativeChild.label}).catch(()=>{})
  break
 }
 case 'childTop':{if(!nativeChild)break;const on=!window._nativeChildTop;window._nativeChildTop=on;api('window',{action:'setAlwaysOnTop',label:nativeChild.label,on,alwaysOnTop:on,value:on});x.classList.toggle('sel',on);say(on?'子窗口已置顶':'已取消置顶');break}
case 'lock':S.lock=!S.lock;lock();say(S.lock?'已锁定面板位置':'可自由拖动面板');break
case 'undo':close();if(undoPile.length)restore(undoPile.pop(),true);else say('还没有可撤销的布局');break
case 'saveView':dialog('saveView','保存当前视图',`<label>视图名称<input id="viewTitle" maxlength="32" placeholder="例如，旁白录制"></label><p>默认只保存布局，按会话类型匹配当前记录。独立窗口保留原停靠位置。</p><label class="row"><input id="includeTabs" type="checkbox">同时保存当前会话标签</label><p></p>${btn('commit','保存视图','Save','primary')}`);$('viewTitle').focus();break
case 'commit':{const name=$('viewTitle').value.trim();if(!name)return say('请填写视图名称')
const index=S.views.findIndex(x=>x.name===name)
if(index>=0&&x.dataset.over!==name){x.textContent='确认覆盖同名视图';x.dataset.over=name;x.classList.add('danger');return true}
S.viewName=name;const v=snapshot();v.layoutOnly=!$('includeTabs').checked;if(index>=0)S.views[index]=v;else S.views.push(v)
S.last=v;recent=v;save();end7(current7);close();chrome();say('已保存到当前浏览器');break}
case 'restore':close();restore(S.views[i]);break
case 'deleteView':if(!x.dataset.sure){x.dataset.sure='1';x.innerHTML='确认删除';x.className='danger mini';break}
{const [deleted]=S.views.splice(i,1);save();views();undoView7(deleted,i)}break
default:return false
}return true
}



const audio=node('audio')
audio.ontimeupdate=()=>{let el=$('time');if(el)el.textContent=audio.currentTime.toFixed(2)+' s';(pane||document).querySelectorAll('.player .wave i').forEach((e,i)=>e.classList.toggle('past',i/66<audio.currentTime/audio.duration))}
audio.onplay=audio.onpause=()=>{(pane||document).querySelectorAll('[data-a=audio]').forEach(b=>b.innerHTML=I(audio.paused?'Play':'Pause'))}
function bind(doc){
doc.addEventListener('keydown',e=>{
 if(e.isComposing||!e.ctrlKey||e.altKey||e.shiftKey||e.key.toLowerCase()!=='w')return
 const id=e.target.closest('[data-panel]')?.dataset.panel||focusId
 e.preventDefault();e.stopImmediatePropagation()
 if(!entry(id)||!dock.getPanel(id)||e.target.closest('.win7,.localMask'))return
 if(S.lock)return say('请先解锁布局')
 exitZen();close();save();back(id);dock.getPanel(id)?.api.close()
},true)
bind7(doc);bindExtras7(doc);bindSix(doc);bindEditor(doc);bindQuick(doc);bindPerformance(doc);bindV4(doc);
doc.addEventListener('pointerdown',route,true);doc.addEventListener('focusin',route,true);
doc.addEventListener('input',e=>{route(e);
const el=e.target
if(el.id==='draft'&&el.tagName==='TEXTAREA'){cur().draft=el.value;const len=$('length');if(len)len.textContent=el.value.length+' 字';growDraftTextarea(el);syncComposeSendButton(cur().id);save()}

 if(el.dataset.pref){S.opts[el.dataset.pref]=el.value;mirror(el);if(el.type==='range'){el.closest('.field').querySelector('.num').textContent=el.value;const ni=el.closest('.field').querySelector('.numInput');if(ni)ni.value=el.value}save()}
 if(el.dataset.num){S.opts[el.dataset.num]=el.value;for(const k of panels('params')){const t=refs[k]?.querySelector('[data-pref="'+CSS.escape(el.dataset.num)+'"]');if(t){t.value=el.value;const f=t.closest('.field');f?.querySelector('.num')&&(f.querySelector('.num').textContent=el.value);const ni=f?.querySelector('.numInput');if(ni&&ni!==el)ni.value=el.value}}save()}
if(['ram','vram'].includes(el.id)){S[el.id]=Math.max(0,Number(el.value)||0);save()}
})
doc.addEventListener('change',e=>{
const el=e.target
if(el.id==='file'){cur().file=el.files[0]?.name;el.value='';save();render()}
if(['device','socket'].includes(el.id)){draftLoad[el.id]=el.value;config()}
if(el.classList.contains('taskpick')){let area=el.closest('.localMask,.win7')||layer,n=area.querySelectorAll('.taskpick:checked').length,b=area.querySelector('[data-a^="stop:"]');b.disabled=!n;b.textContent=n===area.querySelectorAll('.taskpick').length?'全部取消并卸载':'取消选中，等待其余完成'}
})
doc.addEventListener('keydown',e=>{
if(window.moduHelmNative&&e.ctrlKey&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='p'){e.preventDefault();return}
if(e.key==='Escape'){if(popup)close();else if(dock.hasMaximizedGroup())dock.exitMaximizedGroup();return}
if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='s'){e.preventDefault();actions('saveView');return}if(e.ctrlKey&&e.key.toLowerCase()==='l'){e.preventDefault();list()}
if(e.target.id==='draft'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}
})
doc.addEventListener('click',async e=>{
route(e)
if(e.target===$('layer'))return close()
let x=e.target.closest('[data-a]');if(!x)return
let [a,raw]=x.dataset.a.split(':'),i=Number(raw)
if(a==='newpane'&&e.ctrlKey){
 const model=mid(),mode=S.mode
 if(S.lock)return say('请先解锁布局')
 exitZen();openMode(mode);cur().model=model;render();focusDraftFor(focusId);return
}
if(desktopAct(a,raw,i,x,e)||winAct7(a,raw,i,x,e)||sixAct(a,raw,i,x,e)||editAct(a,raw,i,x,e)||quickAct(a,raw,i,x,e)||harnessAct(a,raw,i,x,e)||perfAct(a,raw,i,x,e)||act(a,raw,i,x,e)||actions(a,raw,i,x,e))return;
switch(a){
case 'close':unloadBack=false;close();break
case 'rename':localDialog('rename','重命名会话','<input id="newtitle" value="'+esc(cur().title)+'">'+btn('renameOk','保存','','primary'));break
case 'renameOk':cur().title=x.closest('.localMask').querySelector('input').value.trim()||cur().title;cur().titleManual=true;close();save();render();break
case 'send':send();break
case 'attach':await attach(cur());break
case 'removeFile':cur().file='';save();render();break
 case 'edit':cur().draft=cur().msg[i].q;save();render();focusDraftFor(cur().id);break
case 'copy':try{await navigator.clipboard.writeText(cur().msg[i].r);say('已复制结果')}catch{say('请选中文字复制')}break
case 'audio':if(audio.paused)await audio.play();else audio.pause();break
case 'seek':if(audio.duration)audio.currentTime=Math.max(0,(e.clientX-x.getBoundingClientRect().left)/x.clientWidth*audio.duration);break
case 'models':list();break
case 'loaded':list(true);break
case 'select':live[i]?choose(i):initLoad(i);break
case 'load':initLoad(i);break
case 'profile':draftLoad.profile=i;config();break
case 'pin':S.pins[i]=!S.pins[i];save();if(popup==='loaded')list(true);else chrome();break
case 'off':dismissCtx();if(popup==='models')close();unloadBack=x.closest('[data-local]')?.dataset.local==='warning';eject(i,!unloadBack&&x.closest('.session'));break
case 'release':release(i);break
case 'all':(x.closest('.localMask,.win7')||layer).querySelectorAll('.taskpick').forEach(el=>{el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}))});break
case 'defer':if(current7?.load7)end7(current7);unloadBack=false;deferred[i]=true;close();render();say('将在任务完成后卸载');break
case 'stop':{const w=x.closest('.localMask,.win7')||layer;cancelThenUnload(i,[...w.querySelectorAll('.taskpick:checked')].map(b=>b.value));break}
case 'tasks':tasksView();break
 case 'hardware':openHardware();break
 case 'focusMonitor':close();revealMonitor(raw);break
 case 'newMonitor':{close();const src=panels('monitor').find(k=>k!=='peek');if(src)duplicate(src,compactDock()?'within':'right');break}
case 'settings':settings();break
case 'guard':S.guard=i;save();settings(true);break
case 'config':config();break
case 'proceed':proceed();break
case 'force':executeDraft('force');break
case 'enqueue':executeDraft('queue');break
case 'nativeRegister':registerNative();break
case 'hostRecovery':location.assign('/recovery');break
case 'guide':guide();break

}
})}

const queries={},ftsCache={},ftsTimers={},ftsSeq={},tabNames=['推理参数','工具','信息']
function scheduleFtsSearch(k){
 const q=String(queries[k]||'').trim()
 clearTimeout(ftsTimers[k])
 if(!q){delete ftsCache[k];return}
 const seq=(ftsSeq[k]||0)+1;ftsSeq[k]=seq
 ftsTimers[k]=setTimeout(async()=>{
  try{
   const res=await api('sessions/search',{query:q,limit:12})
   if(ftsSeq[k]!==seq)return
   ftsCache[k]={q,results:res.results||[]}
   if(refs[k])records(k)
  }catch{}
 },180)
}
async function jumpToFtsHit(raw,k){
 const [sid,branchId,nodeId,role]=String(raw||'').split('|')
 if(!sid)return
 try{
  if(!entry(sid)||!treeMap.has(sid))await refreshTrees()
  if(entry(sid))go(sid,k,'auto')
  const target=nodeId||branchId
  let t=treeMap.get(sid)
  if(target&&(!t?.path?.some(n=>n.id===target||n.id===nodeId))){
   const r=entry(sid),model=r?services[r.model]:null
   const switchOnce=async exp=>api('conversations',{action:'switch',session:sid,node:target,expected:exp,title:r?.title||'',options:r?{...conversationOptions(r),model:model?.id}:undefined})
   let out
   try{
    out=await switchOnce(t?.tip??'')
   }catch(e){
    if(e?.status===409&&e?.code==='CONVERSATION_CHANGED'){
     await refreshTrees()
     t=treeMap.get(sid)
     out=await switchOnce(t?.tip??'')
    }else throw e
   }
   invalidateTrees();applyTree(out);reconcile(jobs);render()
  }
  setTimeout(()=>{
   const host=refs[sid]
   if(!host||!target)return
   const selNode=CSS.escape(nodeId||target)
   const bar=host.querySelector(`.turnBar[data-node="${selNode}"]`)||host.querySelector(`[data-node="${selNode}"]`)
   const replyBar=host.querySelector(`.replyBar[data-node="${selNode}"]`)
   let focusEl=bar
   if(role==='assistant'){
    focusEl=replyBar?.closest?.('article.response')||bar?.nextElementSibling?.closest?.('article.response')||replyBar||bar
   }else if(role==='user'){
    focusEl=(bar?.previousElementSibling?.classList?.contains('user')?bar.previousElementSibling:null)||bar
   }else{
    focusEl=(bar?.previousElementSibling?.classList?.contains('user')?bar.previousElementSibling:null)||bar
   }
   if(!focusEl)return
   const sc=host.querySelector('.scroll')
   if(sc)sc.followLatest=false
   focusEl.scrollIntoView({block:'center',behavior:'smooth'})
   focusEl.classList.remove('ftsLocate');void focusEl.offsetWidth;focusEl.classList.add('ftsLocate')
   setTimeout(()=>focusEl.classList.remove('ftsLocate'),2000)
  },80)
 }catch(e){reportError(e)}
}
function binding(k,hist=false){
const id=S.bindings[k]||'',open=sessions().some(p=>p.id===id)
const missing=id&&id!=='new'&&!open
return `<div class="row binding"><select aria-label="绑定会话" data-binding="${k}"><option value="">${hist?'跟随当前窗口':'跟随当前会话'}</option>${hist?'<option value="new" '+(id==='new'?'selected':'')+'>总是新开标签</option>':''}${missing?`<option value="${id}" selected>失联 · ${esc(entry(id)?.title||'已不存在的会话')}</option>`:''}${sessions().map(p=>`<option value="${p.id}" ${id===p.id?'selected':''}>${S.owners[k]===p.id?'专属':'固定'} · ${esc(entry(p.id).title)}</option>`).join('')}</select>${ico('duplicate:'+k,'CopyPlus','复制面板')+ico('out:'+k,'SquareArrowOutUpRight','移到独立窗口')}</div>`
}
function sidebar(){
 for(const k of panels('library')){
 const el=refs[k];if(el.querySelector('.paneConfirm'))continue;const scroll=el.querySelector('.records')?.scrollTop||0
 const active=el.ownerDocument.activeElement,keep=active&&el.contains(active)&&active.dataset.query?{start:active.selectionStart,end:active.selectionEnd}:null
 el.dataset.form=S.presentation[k]?.form||0
 const target=panelTarget(k)
 if(target.lost){
  el.innerHTML=`<div class="libhead">${binding(k,true)}</div><div class="pad lost" data-lost="${k}"><b>失联</b><p>绑定的会话「${esc(target.r?.title||entry(S.bindings[k])?.title||'已不存在')}」${target.r?'当前未在窗格中打开':'已不存在'}。</p><p class="muted">在上面的绑定下拉中重新选择打开的会话，或在该会话的工具栏重新打开一份专属记录。不会自动改指向其他会话。</p></div>`
  continue
 }
 el.innerHTML=`<div class="libhead">${binding(k,true)}${comparisonTargets(k)}<div class="row"><div class="search grow">${I('Search')}<input data-query="${k}" value="${esc(queries[k])}" placeholder="搜索全部会话"></div>${ico('filterRows','ListFilter','筛选与排序')}${ico('newpane','Plus','新建会话')}</div><div class="segments">${['全部',...types].map((t,i)=>btn('historyType:'+i,t==='音色设计'?'音色':t,'',(S.filters[k]||0)===i?'sel':'')).join('')}</div></div><div class="records"></div>`
 records(k);el.querySelector('.records').scrollTop=scroll
 if(keep){const input=el.querySelector('[data-query="'+CSS.escape(k)+'"]');if(input){input.focus({preventScroll:true});try{input.setSelectionRange(keep.start,keep.end)}catch{}}}
 }
 refreshTitles()
}
function records(k){
const all=sortedRows(k,S.history.flat()).filter(r=>(!S.filters[k]||S.filters[k]===modeOf(r)+1)&&(r.title+name(r.model)).toLowerCase().includes((queries[k]||'').toLowerCase()))
const show=r=>{let open=dock.getPanel(r.id),run=tasks.some(t=>t.row===r.id),queued=wait.some(d=>d.source?.id===r.id)
const meta=treeMap.get(r.id)||{},reviewCount=Array.isArray(meta.reviewRequired)?meta.reviewRequired.length:0
return `<div class="record ${meta.pinnedAt?"pinned":""} ${isUnread(meta)?"unread":""} ${reviewCount?"reviewLock":""} ${open?'opened':''} ${r.id===focusId?'current':''}" draggable="true" data-id="${r.id}"><button data-a="record:${r.id}" title="${types[modeOf(r)]} · ${name(r.model)} · ${reviewCount?'存在 '+reviewCount+' 项待核实记录 · ':''}${open?'定位到已打开的会话':'打开会话'}"><span class="${live[r.model]?'lit':''}">${I(mi[modeOf(r)])}</span><span class="ellipsis">${esc(r.title)}<small class="recDetail">${types[modeOf(r)]} · ${name(r.model)}${reviewCount?' · 待核实('+reviewCount+')':''}${r.draft?" · 草稿":""}</small></span>${run||queued?'<i class="run" title="'+(run?'任务运行中':'等待资源')+'"></i>':''}</button>${ico('rowmenu:'+r.id,'Ellipsis','更多')}${ico('meta:'+(meta.archivedAt?'restore':'archive')+'|'+r.id,meta.archivedAt?'ArchiveRestore':'Archive',meta.archivedAt?'恢复':'归档')}${ico('meta:'+(meta.pinnedAt?'unpin':'pin')+'|'+r.id,'Pin',meta.pinnedAt?'取消置顶':'置顶')}</div>`}
const part=(label,rows)=>rows.length?`<div class="eyebrow">${label}　${rows.length}</div>${rows.map(show).join('')}`:''
const qTrim=String(queries[k]||'').trim()
const fts=qTrim&&ftsCache[k]?.q===qTrim?ftsCache[k].results:[]
const ftsHTML=fts.length?`<div class="eyebrow">全文命中 (FTS5)　${fts.length}</div><div class="ftsHits">${fts.map(h=>{
 const row=entry(h.sessionId)
 const title=row?.title||'历史会话'
 const roleLabel=h.role==='user'?'提问':'回复'
 return `<button type="button" class="ftsHit" data-a="ftsJump:${esc(h.sessionId)}|${esc(h.branchId||'')}|${esc(h.nodeId||'')}|${esc(h.role||'')}" title="定位到此会话分支"><div class="ftsHitHead"><b>${esc(title)}</b><span class="chip">${roleLabel}</span></div><div class="ftsHitSnip">${esc(h.snippet||'')}</div></button>`
}).join('')}</div>`:''
refs[k].querySelector('.records').innerHTML=(part('已置顶',all.filter(r=>treeMap.get(r.id)?.pinnedAt))+part('已打开',all.filter(r=>!treeMap.get(r.id)?.pinnedAt&&dock.getPanel(r.id)))+part('会话记录',all.filter(r=>!treeMap.get(r.id)?.pinnedAt&&!dock.getPanel(r.id)))+ftsHTML)||'<p class="muted">未找到会话</p>'
}
function go(id,k,how='auto',target){
markOpened(id)
if(nativeOut.has(id)){
 close()
 api('window',{action:'focusChild',label:nativeOut.get(id).label}).catch(()=>{})
 return
}
const r=entry(id),p=dock.getPanel(id),old=target||dock.getPanel(S.bindings[k])||dock.getPanel(focusId)
close()
if(p){p.api.setActive();focusPanel(id);detached.get(id)?.w.focus();return}
if(S.lock)return say('请先解锁布局')
if(how==='auto')how=S.bindings[k]==='new'||(!S.bindings[k]&&detached.has(k))?'within':'replace'
if(old&&entry(old.id))point(old.id)
openMode(modeOf(r),false,['out','replace'].includes(how)?'within':how,r)
if(how==='replace'&&old&&entry(old.id)){
 if(S.viewName===presets[1]&&S.pair&&modeOf(r)===0)S.pair=S.pair.map(x=>x===old.id?id:x)
 // The tools launched from this pane's own buttons travel with the pane. A
 // manually copied or separately pinned instance keeps its explicit target.
 for(const key in S.owners)if(S.owners[key]===old.id){S.owners[key]=id;S.bindings[key]=id}
 old.api.close()
}
if(how==='out')pop(id)
render()
}
function params(){
for(const k of panels('params')){
let el=refs[k],y=el.scrollTop,tab=S.tabKind[k]||0
const active=el.ownerDocument.activeElement,keep=active&&el.contains(active)&&active.dataset.pref?{pref:active.dataset.pref,start:active.selectionStart,end:active.selectionEnd}:null
const target=panelTarget(k)
if(target.lost){
 el.innerHTML=`<div class="phead">${binding(k)}</div><div class="pad lost" data-lost="${k}"><b>失联</b><p>绑定的会话「${esc(target.r?.title||entry(S.bindings[k])?.title||'已不存在')}」${target.r?'当前未在窗格中打开':'已不存在'}。</p><p class="muted">在上面的绑定下拉中重新选择打开的会话，或在该会话的工具栏重新打开参数面板。不会自动改指向其他会话。</p></div>`
 continue
}
const r=target.r
if(!r||!sessions().length){el.innerHTML='<div class="phead">'+binding(k)+'</div><p class="pad">打开会话后查看参数</p>';continue}
const m=r.model,t=modeOf(r)
const pre=r.id+'_'
function field4(label,value,options){
let val=S.opts[pre+label]??value,attrs='data-pref="'+pre+label+'"'
let control=Array.isArray(options)?`<select ${attrs}>${options.map(v=>`<option ${v===val?'selected':''}>${v}</option>`).join('')}</select>`:typeof options==='number'?`<input type="range" min="0" max="${options}" step="${options<=2?0.01:1}" value="${esc(val)}" ${attrs}><input class="numInput" type="number" min="0" max="${options}" step="${options<=2?0.01:1}" value="${esc(val)}" data-num="${esc(pre+label)}" aria-label="${esc(label)} 精确数字">`:`<textarea ${attrs} rows="3">${esc(val)}</textarea>`
return `<label class="field"><div class="between">${label}${typeof options==='number'?'<span class="num">'+esc(val)+'</span>':''}</div>${control}</label>`
}
 let f=field4,base=[()=>f('系统提示词',defaultSystemPromptFor(r)),()=>`<label>音色<select data-pref="${pre}音色">${voices.map(v=>`<option value="${esc(v.id)}" ${S.opts[pre+'音色']===v.id?'selected':''}>${esc(v.name||v.id)}</option>`).join('')||'<option>请先添加音色</option>'}</select></label>`,()=>'<p>自动识别语言 · 输出 TXT 和 SRT</p>',()=>f('音色名称','')][t]()
 let controls=[()=>{
  const svc=services[m]||{},isHttp=svc.source==='http'||!!svc.remote
  const base=f('温度',.7,2)+f('Top P',.95,1)+f('存在惩罚',0,2)+(()=>{const mk=pre+'最大输出';return `<label class="field"><div class="between">最大输出</div><input class="numInput" type="number" min="1" max="262144" step="1" value="${esc(S.opts[mk]??'')}" placeholder="未设置（省略）" data-pref="${mk}" aria-label="最大输出精确数字"></label>`})()+'<details><summary>更多采样选项</summary>'+f('停止字符串','')+f('结构化输出','关闭',['关闭','JSON'])+'</details>'
  if(isHttp)return base+'<p class="muted">外部 HTTP 服务只发送界面上的：temperature、top_p、presence_penalty、max_tokens、停止字符串、结构化输出。Top K、Min P、重复惩罚与思考模板未确认受到支持，此处不显示，也不会被发送。</p>'
  if(localChat(m))return f('模型思考','引擎默认',['引擎默认','开启','关闭'])+base+f('Top K',40,200)+f('重复惩罚',1.1,2)+f('Min P',.05,1)
  return base+'<p class="muted">尚未确认该模型/引擎支持的额外采样参数：Top K、Min P、重复惩罚不会发送。</p>'
 },()=>f('段间停顿 / ms',350,1500)+f('格式','WAV',['WAV','FLAC','MP3']),()=>btn('tool:asr','转写详情','ExternalLink','box'),()=>f('试音句','你好，欢迎使用万象坞。')+f('随机种子',1234,65535)][t]()
let tools=S.ui.allowTools?[...new Set(['本地文档检索','代码沙箱','语音质检','外部 MCP 工具',...S.ui.toolDefs.split('\n').map(v=>v.trim()).filter(Boolean)])].map(n=>`<label class="between item">${esc(n)}<input type="checkbox" data-tool="${esc(pre+n)}" ${S.opts[pre+n]?'checked':''}></label>`).join(''):'<p>已在设置中禁用工具</p>'
let contents=[`<div class="pblock"><div class="between"><b>会话预设</b>${ico('presetSave:'+r.id,'Save','另存为预设')}</div><select data-preset="${r.id}"><option value="">选择预设…</option>${S.profiles.map((p,i)=>p.mode===t?`<option value="${i}">${esc(p.title)}</option>`:'').join('')}</select>${base}</div><fieldset><b>${t?'生成设置':'采样'}</b>${controls}${t===0?`<div class="row">${btn('paramCenter','可控参数中心','Braces','mini')}</div>`:''}</fieldset>`,`<div class="pblock"><b>会话工具</b><p class="muted">仅保存工具偏好，当前版本不执行工具。</p>${tools}</div>`,`<div class="pblock"><b>${name(m)}</b><p>${esc(models[m]?.[1])}</p><p>${modelStatus(m)}</p><p>权重量化　${esc(services[m]?.quant||'未知')} · ${esc(services[m]?.quantSource||'')}</p><p>${usage(m).length} 项任务 · ${sessions().filter(p=>entry(p.id).model===m).length} 个打开的会话</p>${btn('loaded','全部实例','Layers','box')}</div>`][tab]
 el.innerHTML=`<div class="phead">${binding(k)}<div class="segments">${tabNames.map((n,i)=>btn('ptab:'+i,n,['SlidersHorizontal','Wrench','Info'][i],i===tab?'sel':'')).join('')}</div><div class="row controlled ${live[m]?'':'dim'}">${dot(live[m])}<b class="ellipsis">${name(m)}</b><small>${modelStatus(m)}</small>${ico('configure:'+r.id,'Settings2','模型加载配置')}</div>${S.pending[m]?btn('configure:'+r.id,'有待应用的加载配置','CircleAlert','mini warn'):''}</div>${contents}<div class="pblock paramsPerf"><div class="row">${btn('tool:bench','性能测试','Activity','mini')}</div></div>`
el.scrollTop=y
if(keep){const input=el.querySelector('[data-pref="'+CSS.escape(keep.pref)+'"]');if(input){input.focus({preventScroll:true});try{input.setSelectionRange(keep.start,keep.end)}catch{}}}
}
refreshTitles()
}

const tools022={capabilities:'能力工作台',dock:'模型坞',plugins:'扩展中心',voices:'音色库与复刻',synth:'多角色配音与混音',asr:'转写与质检',jobs:'任务详情与文件',bench:'性能测试'}
const unloadingModels=new Set()
const toolRoots=new Map()
function morph7(a,b){
 if(a.nodeType!==b.nodeType||a.nodeName!==b.nodeName){a.replaceWith(b);return}
 if(a.nodeType===3){if(a.nodeValue!==b.nodeValue)a.nodeValue=b.nodeValue;return}
 if(a.nodeType!==1)return
 for(const at of [...a.attributes])if(!b.hasAttribute(at.name))a.removeAttribute(at.name)
 for(const at of [...b.attributes])if(a.getAttribute(at.name)!==at.value)a.setAttribute(at.name,at.value)
 const ac=[...a.childNodes],bc=[...b.childNodes]
 if(ac.length!==bc.length){a.replaceChildren(...bc);return}
 for(let i=0;i<ac.length;i++)morph7(ac[i],bc[i])
}
function mountTool(host,page){
 const root=chatMarkdown.mountTool(host)
 const initialModel=S.slots[mid()]
 const update=()=>root.update({
  page,initialModel,jobs,data:{...hw,voices,models:services.filter(Boolean).map(m=>({...m,name:m.metadata?.alias||m.name}))},
  go:openTool,refresh:refreshState,
  start:async input=>{
   const request={...policyFor(slotOf(input.model)),...input}
   const job=await api('jobs',request)
   reconcile([job,...jobs.filter(j=>j.id!==job.id)])
   say('已提交 · '+jobNames[input.kind])
  }
 })
 toolRoots.set(host,{update,dispose:root.dispose})
 update()
}
function disposeTools(parent){
 for(const [host,root] of toolRoots)if(parent.contains(host)){
  root.dispose();toolRoots.delete(host)
 }
}
function updateTools(){
 for(const root of toolRoots.values())root.update()
 const hub=winMap.get('dock')
 if(hub)paintHub(hub)
}
window.addEventListener('notice',e=>say(e.detail))
function openTool(page){
 close()
 if(window.moduHelmNative&&!nativeChild&&nativeOut.has('dialog:'+page)){
  api('window',{action:'focusChild',label:nativeOut.get('dialog:'+page).label}).catch(()=>{})
  return
 }
 if(page==='settings'){
  settingsTab=9
  settings(true)
  front7(winMap.get('settings'))
  return
 }
 if(page==='plugins'&&typeof openExtensionsCenter==='function'){openExtensionsCenter();return}
 if(!Object.hasOwn(tools022,page))return
 const old=winMap.get(page)
 if(old){front7(old);return}
 prefSizes[page]=page==='dock'?[980,660]:[960,660]
 const w=window7(page,tools022[page],'<div class="workTool"></div>')
 if(page==='capabilities')return mountCapabilities(w)
 if(page!=='dock')return mountTool(w.querySelector('.workTool'),page)
 const host=w.querySelector('.workTool')
 host.innerHTML=`<div class="hubTop row wrap"><div class="search grow">${I('Search')}<input type="search" placeholder="查找模型、引擎或量化类型" aria-label="查找已登记模型"></div>
 ${btn('tool:settings','引擎路径','Settings2','box')+btn('tool:bench','性能测试','Activity','box')+btn('addModel','添加模型','Plus','primary')}</div><div class="hubList"></div>`
 host.querySelector('input').oninput=()=>paintHub(w)
 paintHub(w)
}
function paintHub(w){
 const q=w.querySelector('input').value.trim().toLowerCase()
 const list=services.flatMap((m,i)=>m&&[m.id,m.name,S.alias[i],m.engine,m.quant].join(' ').toLowerCase().includes(q)?[i]:[])
 list.sort((a,b)=>Number(!!S.stars[b])-Number(!!S.stars[a])||(S.data[b]||0)-(S.data[a]||0))
 const html=list.map(i=>{
  const m=services[i],meta=m.metadata||{}
  const lj=jobs.find(j=>j.input.model===S.slots[i]&&j.input.kind==='load'&&['failed','cancelled','interrupted'].includes(j.state))
  const active=loadingJob(i)
  return `<article class="modelCard" data-model="${i}"><div class="between wrap"><div class="row">${S.stars[i]?I('Pin'):dot(m.online)}<b>${name(i)}</b>${chip(modelStatus(i,true),m.online?'ok':'')}</div><div class="row">${m.cloud?ico('settingTab:10','Settings2','云端模型设置'):ico('editInfo:'+i,'PenLine','编辑模型信息')+ico('hubMenu:'+i,'Ellipsis','模型操作')}</div></div>
  <div class="hubFacts"><div>推理引擎<b>${esc(m.engine||'—')}</b>${m.source!=='http'&&!m.engineAvailable?'<small class="warn">'+esc(m.engineNote||'请选择兼容引擎')+'</small>':''}</div><div>权重量化<b title="${esc(m.quantSource)}">${esc(m.quant)}</b><small>${esc(m.quantSource)}</small></div><div>文件大小<b>${m.sizeMiB?(m.sizeMiB/1024).toFixed(2)+' GiB':'—'}</b></div></div>
  <small class="modelPath">${esc(m.path||m.base||'')}${m.remote?' · '+esc(m.remote):''}</small>${m.cloud?'<small>通过云端 API 调用 · 发送时连接</small>':m.source==='http'?'<small class="'+(m.online?'':'warn')+'">'+esc(m.serviceDetail||m.statusLabel||'')+'</small><small>由外部程序启动和管理 · ModuHelm 只连接，不加载或卸载其权重</small>':''}
  <div class="between wrap"><small>最近使用　${recent7(i)}</small><div class="row">${m.kind==='chat'&&!m.remote?btn('instanceConf:'+i,'配置','Settings2','mini'):''}${loadButton(i)}${btn('use:'+i,'使用','ArrowRight','box')}</div></div>
   ${active&&active.state==='running'?`<div class="row wrap loadDetail"><small class="warn" data-loadstate="${i}">${esc(active.progress?.stage||'准备中')}</small>${btn('loadLog:'+active.id,'日志','FileText','mini box','查看当前加载日志')}</div>`:''}
  ${lj?`<div class="loadFailure"><small class="warn">${isJobSavePending(lj)?esc(lj.storageError.message||'作业已结束，数据库写入待完成，禁止重复执行'):'上次加载失败（'+esc(jobElapsed(lj))+'）：'+esc(lj.error?.message||'')}</small><div class="row wrap">${isJobSavePending(lj)?'':btn('retryJob:'+lj.id,'重试','RotateCcw','mini box')+btn('retryCpuJob:'+lj.id,'纯 CPU 重试','','mini box','本次以 layers=0、ctx=2048 重试；不改变保存的配置')+btn('load:'+i,'改配置','Settings2','mini box')}${btn('loadLog:'+lj.id,'日志','FileText','mini box','查看加载日志')}</div></div>`:''}</article>`
   }).join('')||'<p>暂无匹配的模型。可以添加 GGUF 或本机服务，也可检查引擎路径。</p>'
 const box=w.querySelector('.hubList');if(w._hubHtml===html)return;w._hubHtml=html
 const tpl=document.createElement('div');tpl.innerHTML=html;const ac=[...box.childNodes],bc=[...tpl.childNodes]
 if(ac.length!==bc.length)box.replaceChildren(...bc);else for(let n=0;n<ac.length;n++)morph7(ac[n],bc[n])
}
function batchJob(i){
 return jobs.find(j=>j.input.model===S.slots[i]&&['asr','synth','design'].includes(j.input.kind)&&isActive(j))
}
function modelStatus(i,steady=false){
 const m=services[i],j=loadingJob(i)||batchJob(i)
 if(!m)return '未登记'
 if(m.cloud)return '云端 API'
 if(unloadingModels.has(i))return '正在卸载…'
 if(m.stateless)return m.engineAvailable===false?'引擎不可用':'按需运行'
 if(j)return j.state==='running'?(j.input.kind==='load'?(steady?(j.progress?.stage||'准备中'):'正在加载…'):steady?(j.progress?.stage||'准备中'):jobStage(j)):statuses[j.state]
 if(m.source==='http')return m.online?'外部服务':({unreachable:'服务不可达','http-error':'服务错误','invalid-response':'响应无效',empty:'未列出模型','other-models':'未列出目标模型'}[m.serviceStatus]||'不可用')
 if(['tts','asr'].includes(m.kind)&&m.voice?.supported){
  const vs=m.voice,labels={loading:'加载中',ready:'已就绪',running:'运行中',idle:'空闲驻留',unloading:'卸载中',released:'已释放',crashed:'异常退出'}
  const inst=(vs.instances||[]).find(x=>x.state===vs.state)
  return (labels[vs.state]||'已释放')+(vs.pid?' · PID '+vs.pid:'')+(vs.state==='crashed'?' · 可重试':'')
 }
 if(m.batch)return m.online?'本批运行中':m.lastUsed?'本批已释放':'按任务加载'
 return m.online?m.managed?'已加载':'外部服务':'未加载'
}
function jobStage(j){return (j.progress?.stage||'准备中')+(j.state==='running'&&j.progress?.elapsed_ms!=null?' · '+(j.progress.elapsed_ms/1000).toFixed(1)+' 秒':'')}
function jobElapsed(j){
 const ms=j.ended?Math.max(0,j.ended-(j.started||j.created)):j.started?Date.now()-j.started:null
 return ms==null?'':(ms/1000).toFixed(1)+' 秒'
}
function loadingJob(i){
 if(services[i]?.cloud)return
 return jobs.find(j=>j.input.model===S.slots[i]&&isActive(j)&&
   (j.input.kind==='load'||(localChat(i)&&j.progress?.stage==='加载模型权重')))
}
function updateModelBars(){
 for(const p of sessions()){
  const r=entry(p.id),box=refs[p.id]?.querySelector('.paneltools .pick')
  if(!box)continue
  const b=box.querySelector('.modelbtn')
  if(!b)continue
  const loadJ=loadingJob(r.model),j=loadJ||batchJob(r.model)
  const svc=services[r.model]
  const isUnloading=unloadingModels.has(r.model)||svc?.voice?.state==='unloading'
  const isLoading=!!loadJ||svc?.voice?.state==='loading'
  const isBusy=isLoading||isUnloading
  const pct=j?.progress?.total>0?Math.max(0,Math.min(100,100*(Number(j.progress.current)||0)/j.progress.total)):null
  const label=b.querySelector('.loadState')
  label.textContent=(j||svc?.batch||isUnloading||isLoading)?modelStatus(r.model):''
  b.title=name(r.model)+' · '+modelStatus(r.model)
  b.classList.toggle('busyModel',isBusy)
  b.classList.toggle('unloadingModel',isUnloading&&!isLoading)
  b.classList.toggle('knownProgress',isBusy&&!isUnloading&&Number.isFinite(pct)&&pct>0)
  b.style.setProperty('--loaded',(Number.isFinite(pct)?pct:0)+'%')
  b.setAttribute('aria-busy',String(isBusy||!!j))
  b.querySelector('.dot')?.classList.toggle('off',isUnloading||!(live[r.model]||svc?.stateless||j?.progress?.ready))
 }
 for(const card of document.querySelectorAll('.modelCard[data-model]')){
  const i=Number(card.dataset.model),j=loadingJob(i),s=card.querySelector('[data-loadstate]')
  if(j&&s)s.textContent=jobStage(j)
 }
}
async function confirmRecycle(i){
 const m=services[i]
 if(!m?.path||m.source==='http')return say('外部服务只支持移除登记（保留外部程序与数据）')
 close()
 try{
  const p=await api('models/delete-plan',{id:m.id})
  const mb=n=>(n/1048576).toFixed(2)+' MiB'
  const list=(arr,fn)=>arr?.length?'<ul>'+arr.map(fn).join('')+'</ul>':''
  const blocked=list(p.blockedReasons,b=>`<li><b>${esc(b.code)}</b> ${esc(b.message)}</li>`)
  const shared=list(p.sharedReferences,x=>`<li>${esc(x.kind)} · ${esc(x.name||x.id)} · <code>${esc(x.path)}</code> — ${esc(x.reason)}</li>`)
  const skipped=list(p.skipped,x=>`<li><code>${esc(x.path)}</code> — ${esc(x.reason)}</li>`)
  const files=(p.files||[]).map(f=>`${f.rel} · ${mb(f.size)}`).join('\n')
  const body=`<p>${esc(p.hint||'')}</p><code class="modelPath">${esc(p.path)}</code>
  <p><b>文件数量</b> ${p.fileCount}　<b>合计容量</b> ${mb(p.totalBytes)}</p>
  ${p.deletable?'':'<div class="alert"><b>当前不可删除</b>'+blocked+'</div>'}
  ${shared?'<div class="alert"><b>共享引用（会阻止删除）</b>'+shared+'</div>':''}
  ${skipped?'<div class="alert"><b>跳过项</b>'+skipped+'</div>':''}
  ${files?'<details><summary>待回收文件清单</summary><pre class="jobLog">'+esc(files)+'</pre></details>':''}
  ${p.deletable?`<label>输入上方完整规范路径确认<input autocomplete="off" data-confirm-path></label><div class="row actions">${btn('winX','取消','','box')+btn('recycleGo:'+i,'删除本地文件','Trash2','danger')}</div>`:`<div class="row actions">${btn('winX','返回','','box')}</div>`}`
  window7('recycle','删除本地文件 · '+rawName(i),body,'recycle',true)
 }catch(e){reportError(e)}
}
async function recycleGo(i,w){
 const m=services[i],v=w.querySelector('[data-confirm-path]')?.value?.trim()
 if(!v)return say('请输入完整规范路径确认')
 try{
  const p=await api('models/delete-plan',{id:m.id})
  if(v!==p.path)return say('输入路径与当前清单不一致')
  const r=await api('models/delete',{id:m.id,confirmToken:p.confirmToken,confirmPath:p.path})
  await refreshState()
  if(r.ok){end7(w);say(`已回收 ${r.deleted?.length||0} 个文件并移除登记`)}
  else{
   const fails=(r.failed||[]).map(f=>`<li><code>${esc(f.path)}</code> — ${esc(f.reason)}</li>`).join('')
   window7('recycle','删除未完全完成 · '+rawName(i),`<p class="warn">已回收 ${r.deleted?.length||0} 个文件；仍有 ${r.failed?.length||0} 个文件未处理，登记已保留，可解除占用后重试。</p><ul>${fails}</ul><p class="muted">未静默永久删除任何文件。</p><div class="row actions">${btn('winX','返回','','box')}</div>`,'recycle',true)
  }
 }catch(e){reportError(e)}
}

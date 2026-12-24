function nativeTools(){
 return window.moduHelmNative?ico('native:min','Minus','最小化')+ico('native:max','Square','最大化或还原')+ico('native:hide','X','隐藏到托盘'):''
}
function quickLinks(t,r){
 const more=[null,['synth','多角色配音与混音'],['asr','转写与质检'],['voices','管理音色与复刻']][t]
 return (more?btn('tool:'+more[0],more[1],'ExternalLink','mini'):'')+(t===1?btn('tool:voices','音色库','MicVocal','mini'):'')
}
function loadButton(i){
 const m=services[i]
 if(!m)return btn('addModel','添加模型','Plus','primary')
 if(loadingJob(i))return `<span class="chip warn loadBusyChip">${I('Loader')}加载中…</span>`+btn('cancelJob:'+loadingJob(i).id,'取消','X','box')
 if(m.stateless)return m.engineAvailable===false?btn('editInfo:'+i,'选择引擎','Settings2','box',m.engineNote||'请选择兼容引擎'):`<span class="chip ok statelessChip" title="无状态适配器：每次请求启动一次，无需加载或卸载">按需运行</span>`
 if(m.kind!=='chat'){
  const v=m.voice||{},params=btn('right','参数','SlidersHorizontal','box','查看语音参数与驻留设置')
  if(m.source==='http')return params
  if(!m.engineAvailable)return btn('editInfo:'+i,'选择引擎','Settings2','box',m.engineNote||'请选择兼容引擎')+params
  if(v.supported!==false&&v.online&&live[i]?.managed)return btn('off:'+i,deferred[i]?'待卸载':'卸载','Eject','unload','卸载此模型的全部语音槽位前先检查任务与锁定')+params
  return btn('voiceLoad:'+i,'加载','Play','primary','加载语音常驻模型')+params
 }
 if(m.source==='http'){
  if(live[i])return chip('外部服务')+ico('connectInfo:'+i,'Info','连接详情')
  return btn('reconnect:'+i,'重新连接','RefreshCw','box','重新探测本机服务')+btn('editConnection:'+i,'编辑连接','PenLine','box','修改本机服务地址或模型 ID')
 }
 if(!m.engineAvailable)return btn('editInfo:'+i,'选择引擎','Settings2','box',m.engineNote||'请选择兼容引擎')
 if(live[i])return live[i].managed?btn('off:'+i,deferred[i]?'待卸载':'卸载','Eject','unload'):chip('外部服务')
 return btn('load:'+i,'加载','Play','primary','单击配置 · 双击直接加载')
}
const thinkState=new Map()
const streamState=new Map();let streamRAF=0
function safeCut(s,i){i=Math.max(0,Math.min(s.length,Math.floor(i)));if(i<=0)return 0;let n=i;while(n>0&&n<s.length){const c=s.charCodeAt(n-1),d=s.charCodeAt(n);if((c>=0xD800&&c<=0xDBFF)||(d>=0xDC00&&d<=0xDFFF)||d===0x200D||(d>=0xFE00&&d<=0xFE0F)||(d>=0x0300&&d<=0x036F)){n--;continue}break}return n}
function pacedText(m,raw,active){
 if(typeof raw!=='string')return ''
 let st=streamState.get(m.id)
 if(!st){if(!active)return raw;st={shown:0,pos:0,rate:Math.max(24,Math.min(900,raw.length/0.14)),last:performance.now(),lastCommit:0,lastShown:-1,done:false,raw};streamState.set(m.id,st);startStreamLoop()}
 st.raw=raw;if(!active)st.done=true
 if(!active&&st.shown>=raw.length){streamState.delete(m.id);return raw}
 return raw.slice(0,st.shown)
}
function findMessage(id){for(const r of S.history.flat())for(const m of r.msg||[])if(m.id===id)return m;return null}
function morphHTML(el,html){const tpl=document.createElement('div');tpl.innerHTML=html;const a=[...el.childNodes],b=[...tpl.childNodes];if(a.length!==b.length)el.replaceChildren(...b);else for(let i=0;i<a.length;i++)morph7(a[i],b[i])}
function commitStream(id){const m=findMessage(id);if(!m)return;let first=true;for(const el of document.querySelectorAll('[data-message="'+id+'"]')){morphHTML(el,responseHTML(m));if(first){updateToLatest(el.closest('.module.session')?.dataset.panel);first=false}}}
function startStreamLoop(){if(streamRAF)return;let prev=performance.now();const tick=(now)=>{streamRAF=0;const dt=Math.max(0,Math.min(100,now-prev));prev=now;let more=false;for(const [id,st] of [...streamState]){const pending=st.raw.length-st.pos;if(pending<=0){if(st.done){streamState.delete(id);commitStream(id)}continue}more=true;const target=st.done?0.12:0.14;let desired=pending/target;desired=Math.max(18,Math.min(900,desired));if(st.done)desired=Math.max(desired,pending/0.25);st.rate+=(desired-st.rate)*(1-Math.exp(-dt/250));st.pos=Math.min(st.raw.length,st.pos+st.rate*dt/1000);st.shown=safeCut(st.raw,st.pos);const complete=st.done&&st.pos>=st.raw.length;if(now-(st.lastCommit||0)>=30||pending<=2||complete){st.lastCommit=now;if(st.shown!==st.lastShown||complete){if(complete){st.shown=st.raw.length;streamState.delete(id)}st.lastShown=st.shown;commitStream(id)}}}if(more||streamState.size){streamRAF=requestAnimationFrame(tick)}};streamRAF=requestAnimationFrame(tick)}
function jobImage(j){try{const c=j?.input?.messages?.at(-1)?.content;if(Array.isArray(c)){const img=c.find(x=>x.type==='image_url');return img?.image_url?.url||''}}catch{}return ''}
function message(m,i){
 const img=jobImage(m.job)
 return `<div class="user msg">${m.q?esc(m.q):''}${img?`<img class="msgImage" src="${esc(img)}" alt="用户图片" data-a="imgPreview" title="点击查看大图">`:''}</div><article class="response"><div class="name row"><span class="mark">${I('Orbit')}</span>${name(m.model)}</div><div data-message="${m.id}">${responseHTML(m)}</div><div class="row copyrow">${ico('copy:'+i,'Copy','复制结果')+ico('edit:'+i,'Pencil','放回输入框')}</div></article>`
}
function thinkHTML(m,j,reason,active,hasText){
 if(!S.ui.showThinking||!reason)return ''
 const st=thinkState.get(m.id)||{},running=active&&!hasText
 const open=st.manual!==undefined?st.manual:(running?true:(S.ui.fold?false:true))
 const since=j.started||j.created||Date.now()
 const sec=Math.max(0,((active?Date.now():(j.ended||Date.now()))-since)/1000).toFixed(1)
 const label=running?'思考中…':`已思考 ${sec} 秒`
 return `<div class="thinking simpleThink${running?' active':''}${open?' open':''}" data-think="${esc(m.id)}" data-since="${since}"><button class="thinkHead" data-a="thinkToggle" aria-expanded="${open}"><span class="thinkChev">${I('ChevronRight')}</span><span class="thinkLabel">${label}</span><span class="thinkClock">${running?' '+sec+'s':''}</span></button><div class="thinkWrap"><div class="thinkBody">${chatMarkdown.render(reason,running)}</div></div></div>`
}
function responseHTML(m){
 const j=m.job,r=j.result||j.partial||{},files=r.files||[],reason=r.reasoning,isChat=j.input.kind==='chat'
 const active=isActive(j)
 const raw=isChat&&typeof m.r==='string'?m.r:''
 const shownText=isChat?pacedText(m,raw,active):raw
 const answer=isChat&&!!raw
 const verdict=j.state==='done'?'':jobControls(j)
 const stage=active?`<div class="stageLine"><small class="warn">${esc(isChat?(reason&&!raw?'思考中':'等待首字'):(m.r||j.progress?.stage||statuses[j.state]||'准备中'))}${j.state==='running'&&jobElapsed(j)?' · '+esc(jobElapsed(j)):''}${j.progress?.total>0?' · '+esc(String(j.progress.current||0)+'/'+j.progress.total):''}</small></div>`:''
 const body=active?stage:`<div class="msg${j.shape==='status'?'':''}">${esc(m.r||r.text||j.error?.message||statuses[j.state])}</div>`
 const answerBody=answer?`<div class="msg prose">${chatMarkdown.render(shownText,active)}</div>`:''
 const stopped=answer&&!active&&j.state!=='done'?`<div class="stageLine"><small class="warn">${esc(statuses[j.state]||'已停止')}${j.state==='cancelled'?' · 已保留生成内容':''}${j.error?.message&&j.state!=='cancelled'?' · '+esc(j.error.message):''}</small></div>`:''
 const ce=j.context||{},ceCode=j.error?.code||'';const ctxErr=(j.state==='failed'&&(ceCode==='CONTEXT_INPUT_TOO_LONG'||ceCode==='CONTEXT_OUTPUT_RESERVE_TOO_LARGE'))?`<div class="ctxError"><b>${ceCode==='CONTEXT_OUTPUT_RESERVE_TOO_LARGE'?'输出预留过大':'输入本身过长'}</b><p>${esc(j.error?.message||ce.error?.message||'上下文超出预算')}</p><p class="muted">必要时可优化图片、管理历史、调整输出，或在新会话继续；本次草稿已保留。</p><div class="row wrap">${btn('ctxRecoverHistory:'+j.id,'管理历史','ListTree','mini box')}${btn('ctxRecoverOutput:'+j.id,'调整输出','SlidersHorizontal','mini box')}${btn('ctxRecoverNew:'+j.id,'新会话保留草稿','Plus','mini box')}</div><details><summary>原始错误 · ${esc(ceCode)}</summary><pre>${esc(JSON.stringify(j.error||ce.error||{message:j.error?.message},null,2).slice(0,1800))}</pre></details></div>`:''
 const trunc=(r.truncated||r.finish_reason==='length')?'<div class="truncNote warn">达到最大输出长度，内容已截断</div>':''
 return thinkHTML(m,j,reason,active,!!raw)+
 (answer?answerBody:body)+stopped+trunc+verdict+ctxErr+
 (files.length?outputs(j):'')+
 '<div class="metrics">'+[r.tokens_s&&r.tokens_s.toFixed(1)+' tok/s',r.first_ms!=null&&r.first_ms+' ms',r.duration_s&&r.duration_s+' s'].filter(Boolean).map(s=>'<span>'+s+'</span>').join('')+'</div>'
}
function attachmentChip(r){if(!r.file)return '';const src=uploads.get(r.id);if(src&&modeOf(r)===0)return `<span class="attachThumb"><img src="${src}" alt="已选图片" data-a="imgPreview" title="点击查看大图"><button data-a="removeFile" title="移除附件">×</button><small>${esc(r.file)}</small></span>`;return btn('removeFile',esc(r.file)+' ×','','mini','移除附件')}
function openImageView(src){
 document.querySelector('.imgViewer')?.remove()
 const v=document.createElement('div');v.className='imgViewer';v.innerHTML=`<div class="imgViewerBar"><span>滚轮或按钮缩放</span><button data-z="out">−</button><button data-z="reset">100%</button><button data-z="in">+</button><button data-z="close">关闭 Esc</button></div><img src="${esc(src)}" alt="图片预览">`
 document.body.append(v);let z=1;const img=v.querySelector('img');const apply=()=>{img.style.transform=`scale(${z})`};v.addEventListener('click',e=>{const a=e.target.closest('[data-z]')?.dataset.z;if(a==='close'||e.target===v){v.remove();return}if(a==='in')z=Math.min(5,z+.25);if(a==='out')z=Math.max(.25,z-.25);if(a==='reset')z=1;apply()});img.addEventListener('wheel',e=>{e.preventDefault();z=Math.max(.25,Math.min(5,z+(e.deltaY<0?.15:-.15)));apply()},{passive:false})
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const v=document.querySelector('.imgViewer');if(v){v.remove();e.preventDefault();e.stopImmediatePropagation()}}},true)
document.addEventListener('scroll',e=>{const sc=e.target.closest?.('.scroll'),m=sc?.closest('.module.session');if(m)updateToLatest(m.dataset.panel)},true)
function tickThinking(){document.querySelectorAll('.thinking.active[data-think]').forEach(d=>{const c=d.querySelector('.thinkClock');if(c)c.textContent=' '+Math.max(0,(Date.now()-Number(d.dataset.since||Date.now()))/1000).toFixed(1)+'s'})}
setInterval(tickThinking,250)
function updateToLatest(panel){const r=refs[panel];if(!r)return;const sc=r.querySelector('.scroll'),b=r.querySelector('.toLatest');if(!sc||!b)return;b.hidden=sc.scrollHeight-sc.clientHeight-sc.scrollTop<60}
function outputs(j){
 const player=audioPlayerHTML(j)
 if(player)return player
 return '<div class="row wrap outputs">'+btn('folder:'+j.id,'','FolderOpen','icon','打开文件夹')+'</div>'
}
function jobControls(j){
 if(isActive(j))return btn('cancelJob:'+j.id,'取消','X','mini','取消任务')+btn('loadLog:'+j.id,'','FileText','icon','查看任务日志')
 if(j.state==='done')return ''
 const m=services[slotOf(j.input.model)],cpu=m&&m.source!=='http'&&['load','chat','benchmark'].includes(j.input.kind)
 return btn('retryJob:'+j.id,'重试','RotateCcw','mini box')+(cpu&&j.error?.code!=='CANCELLED'?btn('retryCpuJob:'+j.id,'纯 CPU 重试','','mini box','本次以 layers=0、ctx=2048 重试；不改变保存的配置'):'')+(j.error?.code==='VRAM_LOW'?btn('queueJob:'+j.id,'排队','','mini box')+btn('forceJob:'+j.id,'仍要尝试','','mini box'):'')+btn('loadLog:'+j.id,'日志','FileText','mini box','查看任务日志')
}
function taskHTML(){
 return '<div class="between"><b>进行中 '+tasks.length+'</b>'+btn('tool:jobs','任务详情与文件','ExternalLink','mini')+'</div>'+
 jobs.slice(0,60).map(j=>`<div class="item"><div class="between wrap"><b>${jobNames[j.input.kind]||'任务'} · ${esc(j.input.title||j.input.model||'')}</b>${statuses[j.state]}</div><small>${esc(j.error?.message||j.progress?.stage||new Date(j.created).toLocaleString())}</small><div class="row wrap">${jobControls(j)}${j.result?.files?.length?outputs(j):''}</div></div>`).join('')
}
function tasksView(){dialog('tasks','任务与队列',taskHTML())}
function runtime(modal=false){
  return `<div class="runtime"><div class="between wrap"><b>${ids().length} 个在线实例</b><div class="row">${modal?btn('utility:instances','停靠','PanelLeft','mini'):''}${ids().some(n=>live[n].managed)?btn('batch','批量卸载','Unplug','mini'):''}${btn('models','选择模型','Plus','mini box')}</div></div>${ids().map(i=>`<div class="item between wrap" data-model="${i}"><div><b>${name(i)}</b><small class="block">${modelStatus(i)} · ${device(i)} · ${usage(i).length} 个任务</small></div><div class="row">${btn('use:'+i,'使用','','mini box')}${live[i].managed?ico('pin:'+i,S.pins[i]?'PinOff':'Pin',S.pins[i]?'解除常驻':'常驻锁定')+ico('instanceConf:'+i,'Settings2','配置此实例')+loadButton(i):''}</div></div>`).join('')||'<small>尚无在线实例</small>'}</div>`
}
function addModel(){
 dialog('addModel','添加模型',`<label>名称<input id="modelName" placeholder="自定义显示名"></label><div class="row wrap">${btn('onlineSearch','在线搜索','Search','box')}<a data-hf-search hidden target="_blank" rel="noopener noreferrer"></a></div><label>接入方式<select id="source"><option value="gguf">本地 GGUF 文件</option><option value="dir">本地语音模型目录</option><option value="http">本机 OpenAI 兼容服务（外部）</option></select></label><div id="localFields"><label>模型文件或目录<input id="endpoint" placeholder="完整 GGUF 路径或模型目录"></label><div class="row wrap">${btn('browseGGUF','选择 GGUF 文件','FolderOpen','box')+btn('browseDir','选择模型目录','Folder','box')}</div><label>用途<select id="modelKind"><option value="chat">对话（GGUF）</option><option value="tts">配音 / 音色设计</option><option value="asr">转写 / 字幕</option></select></label><label>引擎<select id="engineSel"><option value="">稍后选择引擎</option></select></label><small id="engineHint"></small></div><div id="httpFields"><label>服务地址<input id="base" placeholder="本机 http://127.0.0.1:端口/v1"></label><label>服务模型 ID<input id="remote"></label><small>由外部程序启动和管理；ModuHelm 只连接，不加载或卸载其权重。</small></div><label>权重量化标注（可选）<input id="modelQuant" placeholder="留空则按文件名推测或保持未知"></label><div class="row actions">${btn('tool:settings','管理引擎','Settings2','box')+btn('register','登记模型','Plus','primary')}</div>`)
 const w=winMap.get('addModel');if(!w)return
 const source=w.querySelector('#source'),kind=w.querySelector('#modelKind'),eng=w.querySelector('#engineSel'),hint=w.querySelector('#engineHint')
 const sync=()=>{
  const s=source.value,isHttp=s==='http';w.querySelector('#localFields').hidden=isHttp;w.querySelector('#httpFields').hidden=!isHttp
  kind.closest('label').hidden=isHttp;kind.disabled=s!=='dir';if(s==='gguf')kind.value='chat'
  const k=s==='gguf'?'chat':kind.value,options=isHttp?[]:(hw.engines||[]).filter(e=>e.kind===k)
  eng.innerHTML='<option value="">稍后选择引擎</option>'+options.map(e=>`<option value="${esc(e.id)}">${esc(e.name)}${e.available?'':'（不可用）'}</option>`).join('')
  eng.closest('label').hidden=isHttp
  hint.textContent=isHttp?'':options.length?(s==='gguf'?'未选引擎也可以先登记，稍后在模型坞选择可用引擎。':'目录模型需要对应适配器的语音引擎。'):'没有适用于此用途的引擎，请先到设置 → 引擎与路径添加。'
 }
 source.onchange=sync;kind.onchange=sync;sync()
}
async function register(w){
 try{
  const name=get7(w,'modelName').value.trim(),source=get7(w,'source')?.value||'gguf',path=(source==='http'?get7(w,'base').value:get7(w,'endpoint').value).trim().replaceAll('"','')
  const engineId=get7(w,'engineSel')?.value||'',quant=get7(w,'modelQuant')?.value.trim()||''
  const extra=source==='http'?{base:path,remote:get7(w,'remote').value.trim()}:{path,kind:source==='gguf'?'chat':get7(w,'modelKind').value,...(engineId?{engineId}:{})}
  const m=await api('models',{name,...extra})
  if(quant)await api('metadata',{id:m.id,quant})
  end7(w);await refreshState();list()
 }catch(e){reportError(e)}
}
const uploads=new Map()
async function receiveAttachment(r,f){
 if(!f)return
 const mode=modeOf(r)
 if(mode>1)return say('请使用附件按钮选择本地音视频路径')
 if(mode===1&&!/\.(txt|md|srt)$/i.test(f.name))return say('请选择 TXT、MD 或 SRT')
   if(f.size>10*1024*1024)return say('单个附件请控制在 10 MB 以内')
   if(mode===1){r.draft=(r.draft?r.draft+'\n':'')+await f.text();render();return}
   if(!/^image\/(png|jpeg|webp)$/.test(f.type))return say('请选择图片文件')
   const reader=new FileReader()
   reader.onload=()=>{uploads.set(r.id,reader.result);r.file=f.name;render()}
   reader.readAsDataURL(f)
  }
document.addEventListener('paste',e=>{
 const r=cur();if(!r||modeOf(r)!==0)return
 const items=[...(e.clipboardData?.files||[]),...(e.clipboardData?.items||[])].map(v=>v.getAsFile?.()).filter(Boolean)
 const f=items.find(x=>/^image\/(png|jpeg|webp)$/.test(x.type));if(!f)return
 e.preventDefault();receiveAttachment(r,f).catch(reportError)
})
document.addEventListener('dragover',e=>{if(dragged)return;const r=cur();if(r&&modeOf(r)===0&&[...(e.dataTransfer?.types||[])].includes('Files'))e.preventDefault()})
document.addEventListener('drop',e=>{
 if(dragged||!e.dataTransfer?.files?.length)return
 const r=cur();if(!r||modeOf(r)>1)return
 e.preventDefault();e.stopPropagation();receiveAttachment(r,e.dataTransfer.files[0]).catch(reportError)
})
async function attach(r){
 const mode=modeOf(r)
 if(mode===0||mode===1){
  const input=document.createElement('input');input.type='file';input.accept=mode===0?'image/png,image/jpeg,image/webp':'.txt,.md,.srt'
  input.onchange=()=>receiveAttachment(r,input.files[0]).catch(reportError)
  input.click()
 }else{
  const f=await api('picker',{})
  if(f.path){r.file=f.path;render()}
 }
}
function chatRequest(r,q){
 const val=(k,d)=>S.opts[r.id+'_'+k]??d
 const sys=val('系统提示词','用自然的中文回答。尽量简练，保留细节。')
 const messages=sys?[{role:'system',content:sys}]:[]
 for(const v of r.msg)if(v.job.state==='done'&&v.job.input.messages?.length)messages.push({role:'user',content:v.job.input.messages.at(-1).content},{role:'assistant',content:v.r})
 const img=r.file&&uploads.get(r.id)
 if(r.file&&!img)throw Error('请重新选择图片')
 messages.push({role:'user',content:img?[{type:'text',text:q},{type:'image_url',image_url:{url:img}}]:q})
 const req={messages,temperature:+val('温度',.7),top_p:+val('Top P',.95),presence_penalty:+val('存在惩罚',0)}; const maxOut=String(val('最大输出','')).trim(); if(maxOut!=='')req.max_tokens=Math.max(1,+maxOut)
 if(S.schemaOpts)for(const [sk,v] of Object.entries(S.schemaOpts)){if(!sk.startsWith(r.id+'/'))continue;const k=sk.slice(r.id.length+1);if(k.startsWith('context_')||k==='reserve_output'||k==='image_max_side'||v==null)continue;let x=v;if(k==='stop'&&typeof x==='string')x=x.split('\n').map(z=>z.trim()).filter(Boolean);if(k==='response_format'&&typeof x==='string'){if(x==='text')continue;x={type:x}}if(k==='enable_thinking'){if(x==='engine')continue;req.chat_template_kwargs={...(req.chat_template_kwargs||{}),enable_thinking:x==='on'};continue}req[k]=x}
 const isHttp=services[r.model].source==='http'||!!services[r.model].remote
 if(!isHttp)Object.assign(req,{top_k:+val('Top K',40),repeat_penalty:+val('重复惩罚',1.1),min_p:+val('Min P',.05)})
 const thinking=val('模型思考','引擎默认')
 if(localChat(r.model)&&thinking!=='引擎默认')req.chat_template_kwargs={enable_thinking:thinking==='开启'}
 if(val('停止字符串',''))req.stop=[val('停止字符串','')]
 if(val('结构化输出','关闭')==='JSON')req.response_format={type:'json_object'}
 return req
}
async function send(r=cur(),config=null){
 const t=modeOf(r),i=r.model,m=services[i],q=r.draft.trim(),field=(k,d)=>S.opts[r.id+'_'+k]??d
 if(!m||!models[i][2].includes(t))return list()
 if(deferred[i])return say('此实例正在等待卸载')
 if(r.sending||tasks.some(j=>j.row===r.id))return say('此会话的上一项任务还在进行')
 if(!q&&!r.file)return say('请先输入内容或选择文件')
 if(!t&&m.source==='http'&&!m.online){say(m.serviceDetail||'外部服务不可达，请在模型坞点击重新连接或编辑连接');return}
 if(t===0&&harnessMode(r)!=='chat'){
  if(harnessActive(r)){
   if(!q&&!r.file)return say('请先输入要排队或插入引导的文字，或添加附件');
   await harnessInbox(r,q,'queue');return
  }
  r.sending=true
  try{await harnessSend(r,q)}finally{delete r.sending}
  return
 }
 if(!t&&!live[i]&&!config&&!m.stateless&&m.source!=='http')return initLoad(i,true,false,r)
 const kind=['chat','synth','asr','design'][t]
 const payload={kind,model:m.id,session:r.id,title:r.msg.length?r.title:(q||r.file).slice(0,32),...policyFor(i),...config}
 if(t===0)Object.assign(payload,chatRequest(r,q))
 if(t===1){
  const voice=field('音色',voices[0]?.id)
  if(!voice||!voices.some(v=>v.id===voice))return say('请先在音色库添加或选择音色')
  Object.assign(payload,{text:q,voice,format:field('格式','WAV').toLowerCase(),gap:+field('段间停顿 / ms',350)})
 }
 if(t===2)payload.file=r.file||q.replaceAll('"','')
 if(t===3){
  if(r.file){payload.kind='reference';payload.file=r.file;payload.text=q}
  else Object.assign(payload,{description:q,text:field('试音句','你好，欢迎使用万象坞。'),seed:+field('随机种子',1234)})
  payload.name=field('音色名称','')||q.slice(0,16)
 }
 r.sending=true
 try{
  const j=await api('jobs',payload)
  if(j.state==='failed'){say('请求未发送：已保留草稿，请查看原因');r.title=payload.title;reconcile([j,...jobs.filter(x=>x.id!==j.id)]);save();return}
  r.title=payload.title
  if(r.draft.trim()===q)r.draft=''
  r.file='';uploads.delete(r.id);S.data[i]=Date.now()
  reconcile([j,...jobs.filter(x=>x.id!==j.id)])
  save()
 }finally{delete r.sending}
}
async function release(i){
 const resume=unloadBack&&current7===boxLoad?boxLoad:null
 unloadBack=false
 unloadingModels.add(i);updateModelBars()
 try{
  await api('unload',{id:S.slots[i]})
  delete S.pins[i];delete deferred[i];close();await refreshState()
  if(resume?.isConnected){useForm7(resume);config()}
  say('已卸载 '+services[i].name)
 }catch(e){reportError(e)}finally{unloadingModels.delete(i);updateModelBars()}
}
async function voiceLoadStart(i){
 try{
  const j=await api('jobs',{kind:'load',model:S.slots[i]})
  reconcile([j,...jobs.filter(x=>x.id!==j.id)])
  save();render()
  refreshState().catch(()=>{})
 }catch(e){reportError(e)}
}
async function forgetModel(i,x){
 if(x?.disabled)return
 if(x){x.disabled=true;x.textContent='正在移除登记…'}
 try{
  await api('forget',{id:S.slots[i]})
  services[i]=null;catalog[i]=null;models[i]=['未登记的模型','',[],0]
  delete live[i];delete S.alias[i];delete S.metadata[i];delete S.stars[i];delete S.data[i];delete S.configs[i];delete S.pending[i];delete S.saved[i];delete S.pins[i];delete deferred[i]
  end7(x?.closest('.win7'));if(popup==='models')close()
  save();render();updateTools();updateModelBars()
  refreshState().catch(()=>{})
  say('已移除登记，文件与历史已保留')
 }catch(e){
  if(x&&x.isConnected){x.disabled=false;x.textContent='确认移除登记'}
  reportError(e)
 }
}
async function cancelThenUnload(i,ids){
 await Promise.all(ids.map(id=>api('jobs/'+id+'/cancel',{})))
 if(usage(i).length){deferred[i]=true;close();render();say('相关任务结束后卸载');return}
 await release(i)
}
async function audition(x,j){
 const old=x.parentElement.querySelector('audio')
 if(old){old.play();return}
 const f=j.result.files.find(v=>/\.(wav|mp3|flac)$/.test(v))
 const b=await api('files/'+j.id+'/'+f,null,true)
 const audio=document.createElement('audio');audio.controls=true;audio.src=URL.createObjectURL(b)
 x.parentElement.append(audio);await audio.play();audio.onended=()=>{URL.revokeObjectURL(audio.src);audio.remove()}
}
function editConnection(i){
 const m=services[i];close()
 window7('editConnection','编辑外部连接 · '+name(i),`<p>此模型由外部程序启动和管理。ModuHelm 只通过本机 HTTP 连接，不加载、不卸载，也不会结束该程序；离线时请先启动对应服务。</p><label>服务地址<input id="connBase" value="${esc(m.base||'')}" placeholder="http://127.0.0.1:端口/v1"></label><label>服务模型 ID<input id="connRemote" value="${esc(m.remote||'')}"></label><div class="row actions">${btn('winX','取消','','box')+btn('saveConnection:'+i,'保存连接','Save','primary')}</div>`,'editConnection-'+i)
}
async function saveConnection(i,w){
 try{
  const base=w.querySelector('#connBase').value.trim().replace(/\/+$/,''),remote=w.querySelector('#connRemote').value.trim()
  await api('models',{id:S.slots[i],base,remote});end7(w);await refreshState();say('已保存，正在重新探测服务')
 }catch(e){reportError(e)}
}
function connectInfo(i){
 const m=services[i]
 dialog('connectInfo','连接详情 · '+name(i),`<p><b>${esc(m.engine||'OpenAI 兼容 · 外部服务')}</b></p><p>${esc(m.serviceDetail||m.statusLabel||'')}</p><code class="modelPath">${esc(m.base||'')}</code><p>服务模型 ID：${esc(m.remote||'')} · 本次探测：${esc(m.serviceStatus||'未探测')}</p><p class="muted">${esc(m.engineNote||'')}</p>`)
}
function sendToTimeline(j,lane=0,at=seconds){
 const len=roundTime(j.result.duration_s||0)
 if(!len)return say('此音频缺少时长，请选择已完成的配音')
 pushEdit();insertClip({text:j.input.title||j.input.name||'配音',lane,len,job:j.id},at)
 if(!refs.timeline)utility('timeline')
 else{dock.getPanel('timeline')?.api.setActive();timeline(refs.timeline)}
 close();save()
}
function desktopAct(a,raw,i,x,e){
 if(typeof insightAct==='function'&&insightAct(a,raw,i,x,e))return true
 const w=x.closest('.win7')
 switch(a){
 case 'load':if(w?.dataset.win!=='dock')return false;initLoad(i,false,false,cur(),true);break
 case 'reconnect':refreshState().then(()=>say((services[i]?.online?'已连接 · ':'仍不可用 · ')+(services[i]?.serviceDetail||services[i]?.statusLabel||''))).catch(reportError);break
 case 'editConnection':editConnection(i);break
 case 'saveConnection':saveConnection(i,w);break
 case 'connectInfo':connectInfo(i);break
 case 'browseDir':api('picker',{folder:true}).then(r=>{if(r.path)get7(w,'endpoint').value=r.path});break
 case 'use':if(w?.dataset.win==='dock')end7(w);return false
 case 'tool':openTool(raw);break
 case 'recycle':confirmRecycle(i);break
 case 'recycleGo':recycleGo(i,w);break
 case 'hubMenu':contextMenu(i,e);break
 case 'onlineSearch':{
  const q=get7(w,'modelName').value.trim()
  const a=w.querySelector('[data-hf-search]')
  a.href='https://huggingface.co/models?search='+encodeURIComponent(q);a.hidden=false
  a.textContent='在 Hugging Face 搜索 '+(q||'所有模型')+' ↗';break
 }
 case 'native':api('window',{action:raw});break
 case 'browseGGUF':api('picker',{}).then(r=>{if(r.path)get7(w,'endpoint').value=r.path});break
 case 'register':register(w);break
 case 'removeFile':uploads.delete(cur().id);return false
 case 'stopStream':for(const j of jobs.filter(j=>j.input?.session===cur().id&&isActive(j)))api('jobs/'+j.id+'/cancel',{});render();break
 case 'toLatest':{const sc=refs[cur().id]?.querySelector('.scroll');if(sc)sc.scrollTop=sc.scrollHeight;updateToLatest(cur().id);break}
 case 'imgPreview':openImageView(x.src);break
 case 'thinkToggle':{const d=x.closest('.thinking');if(!d)break;const open=!d.classList.contains('open');d.classList.toggle('open',open);x.setAttribute('aria-expanded',String(open));thinkState.set(d.dataset.think,{...(thinkState.get(d.dataset.think)||{}),manual:open});break}
 case 'cancelJob':api('jobs/'+raw+'/cancel',{});break
 case 'retryJob':case 'queueJob':case 'forceJob':api('jobs/'+raw+'/retry',a==='retryJob'?{}:{policy:a==='queueJob'?'queue':'force'}).then(j=>{reconcile([j,...jobs.filter(x=>x.id!==j.id)]);say(a==='queueJob'?'已加入排队，等待资源':a==='forceJob'?'已按用户选择尝试超预算加载':'已重新提交');}).catch(reportError);break
 case 'retryCpuJob':api('jobs/'+raw+'/retry',{layers:0,ctx:2048,policy:'ask'}).then(j=>{reconcile([j,...jobs.filter(x=>x.id!==j.id)]);say('已按纯 CPU 重试本次任务（不改变保存的加载配置）')}).catch(reportError);break
 case 'loadLog':api('jobs/'+raw+'/log').then(r=>{dialog('loadLog','模型加载日志',`<p class="muted">${esc(r.path)}${r.truncated?' · 仅显示末尾 16000 字符':''}</p><pre class="jobLog">${esc(r.text||'（暂无日志）')}</pre>`,true)}).catch(reportError);break
 case 'listen':audition(x,jobs.find(j=>j.id===raw));break
 case 'insert':sendToTimeline(jobs.find(j=>j.id===raw));break
 case 'folder':api('folder/'+raw,{});break
 case 'snapTime':S.snap=S.snap===false;timeline(refs.timeline);save();break
 case 'renderTime':
  if(!S.clips.length){say('请先添加片段');break}
  if(S.clips.some(c=>S.lanes[c.lane]!==1&&!c.job)){say('空白音轨片段没有音源，请从配音结果送入时间线或删除空片段');break}
  api('jobs',{kind:'timeline',timeline:timeData()}).then(()=>say('已提交时间线导出，请在任务中查看'));break
 default:return false
 }
 return true
}

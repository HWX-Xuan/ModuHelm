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
 if(m.cloud)return btn("settingTab:10","云端","Cloud","box","配置云端模型")
 if(loadingJob(i))return btn('cancelJob:'+loadingJob(i).id,'取消','X','box','取消加载')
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
// Fade only newly appended glyphs. Unwrap the previous tail before morphing
// so Markdown, selection outside the tail and the thinking disclosure survive.
function morphStream(el,html){
 const doc=el.ownerDocument
 const reduced=el.closest('.still')||doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches
 const target='.harnessLiveText,.thinking.active .thinkBody,.msg.prose'
 const before=[...el.querySelectorAll(target)].map(n=>n.textContent)
 for(const n of el.querySelectorAll('.streamTail')){
   const parent=n.parentNode
   n.replaceWith(...n.childNodes)
   parent.normalize()
 }
 morphHTML(el,html)
 if(reduced)return
 ;[...el.querySelectorAll(target)].forEach((n,i)=>{
   const text=n.textContent,old=before[i]||''
   if(!text||text===old||!text.startsWith(old))return
   const it=doc.createTreeWalker(n,NodeFilter.SHOW_TEXT)
   let last,node
   while(node=it.nextNode())if(node.data.trim())last=node
   if(!last||last.parentElement.closest('svg,math,.katex,button'))return
   const offset=Math.max(0,last.data.length-(text.length-old.length))
   const tail=offset?last.splitText(offset):last
   const span=doc.createElement('span')
   span.className='streamTail'
   tail.replaceWith(span)
   span.append(tail)
 })
}
function commitStream(id){const m=findMessage(id);if(!m)return;let first=true;for(const el of document.querySelectorAll('[data-message="'+id+'"]')){morphStream(el,responseHTML(m));if(first){updateToLatest(el.closest('.module.session')?.dataset.panel);first=false}}}
function startStreamLoop(){if(streamRAF)return;let prev=performance.now();const tick=(now)=>{streamRAF=0;const dt=Math.max(0,Math.min(100,now-prev));prev=now;let more=false;for(const [id,st] of [...streamState]){const pending=st.raw.length-st.pos;if(pending<=0){if(st.done){streamState.delete(id);commitStream(id)}continue}more=true;const target=st.done?0.12:0.14;let desired=pending/target;desired=Math.max(18,Math.min(900,desired));if(st.done)desired=Math.max(desired,pending/0.25);st.rate+=(desired-st.rate)*(1-Math.exp(-dt/250));st.pos=Math.min(st.raw.length,st.pos+st.rate*dt/1000);st.shown=safeCut(st.raw,st.pos);const complete=st.done&&st.pos>=st.raw.length;if(now-(st.lastCommit||0)>=30||pending<=2||complete){st.lastCommit=now;if(st.shown!==st.lastShown||complete){if(complete){st.shown=st.raw.length;streamState.delete(id)}st.lastShown=st.shown;commitStream(id)}}}if(more||streamState.size){streamRAF=requestAnimationFrame(tick)}};streamRAF=requestAnimationFrame(tick)}
function fileKindMeta(name='',kind='file'){
 if(kind==='image')return {icon:'Image',tone:'img'}
 const ext=String(name).split('.').pop().toLowerCase()
 if(['png','jpg','jpeg','webp','gif','bmp','avif','heic'].includes(ext))return {icon:'Image',tone:'img'}
 if(['mp4','mkv','webm','mov','avi','flv','wmv'].includes(ext))return {icon:'Film',tone:'vid'}
 if(['mp3','wav','flac','ogg','m4a','aac'].includes(ext))return {icon:'Music',tone:'aud'}
 if(['rs','js','jsx','ts','tsx','py','go','java','c','cpp','h','hpp','cs','json','toml','yaml','yml','css','html','sh','ps1','cjs','mjs','sql'].includes(ext))return {icon:'FileCode',tone:'code'}
 if(['md','txt','pdf','doc','docx','rtf','log','csv','tsv','xlsx','pptx'].includes(ext))return {icon:'FileText',tone:'doc'}
 return {icon:'File',tone:'misc'}
}
function formatFileBytes(n){
 if(!Number.isFinite(n)||n<0)return ''
 if(n<1024)return n+' B'
 if(n<1024*1024)return (n/1024).toFixed(n<10240?1:0)+' KB'
 return (n/(1024*1024)).toFixed(1)+' MB'
}
function imageHTML(session,url,cls='msgImage',localPath=''){
 if(!url)return ''
 const ready=thumbs.get(session+'/'+url.slice(9))
 const attrs=url.startsWith('mh-image:')?'data-blob="'+esc(url.slice(9))+'" data-sid="'+esc(session)+'"'+(typeof ready==='string'?' src="'+esc(ready)+'"':''):/^data:image\/(png|jpeg|webp);base64,/.test(url)?'src="'+esc(url)+'"':''
 return attrs?'<img '+attrs+(localPath?' data-local-path="'+esc(localPath)+'"':'')+' class="'+cls+'" alt="图片" data-a="imgPreview" title="点击查看大图">':''
}
function imagesHTML(session,content){
 if(!Array.isArray(content))return ''
 const images=content.filter(p=>p.type==='image_url').map(p=>imageHTML(session,p.image_url?.url)).join('')
 return images?'<div class="imageStrip">'+images+'</div>':''
}
function filesHTML(content){
 if(!Array.isArray(content))return ''
 const items=content.filter(p=>p.type==='text'&&p.localFile).map(p=>p.localFile)
 if(!items.length)return ''
 return '<div class="fileStrip">'+items.map(f=>{
  const {icon,tone}=fileKindMeta(f.name,'file'),sz=formatFileBytes(f.bytes)
  const pathAttr=f.path?' data-local-file="'+esc(f.path)+'" data-local-kind="file"':''
  const tip=[f.path||f.name,sz].filter(Boolean).join(' · ')
  return `<button type="button" class="sentFilePill tone-${tone}"${pathAttr} title="${esc(tip)}"><span class="pillIcon">${I(icon)}</span><span class="pillName">${esc(f.name||'文件')}</span>${sz?'<small>'+esc(sz)+'</small>':''}</button>`
 }).join('')+'</div>'
}
function userBubbleHTML(session,content,fallbackText=''){
 if(!Array.isArray(content))return esc(fallbackText||content||'')
 const inlineParts=[],imageParts=[]
 for(const p of content){
  if(!p)continue
  if(p.type==='image_url'){
   imageParts.push(p)
  }else if(p.type==='text'&&p.localFile){
   const f=p.localFile,{icon,tone}=fileKindMeta(f.name,'file'),sz=formatFileBytes(f.bytes)
   const pathAttr=f.path?' data-local-file="'+esc(f.path)+'" data-local-kind="file"':''
   const tip=[f.path||f.name,sz].filter(Boolean).join(' · ')
   inlineParts.push(`<button type="button" class="sentFilePill inlineSentPill tone-${tone}"${pathAttr} title="${esc(tip)}"><span class="pillIcon">${I(icon)}</span><span class="pillName">${esc(f.name||'文件')}</span></button>`)
  }else if(p.type==='text'&&p.text){
   inlineParts.push(`<span class="inlineMsgText">${esc(p.text)}</span>`)
  }
 }
 const flow=inlineParts.length?`<div class="userInlineFlow">${inlineParts.join('')}</div>`:(fallbackText?esc(fallbackText):'')
 const imgs=imageParts.length?'<div class="imageStrip">'+imageParts.map(p=>imageHTML(session,p.image_url?.url,'msgImage',p.localFile?.path||'')).join('')+'</div>':''
 return flow+imgs
}
function attachmentNodeMeta(sid,v){
 const isImg=v.kind==='image'||!!v.url
 const {icon,tone}=fileKindMeta(v.name,isImg?'image':'file')
 return {attId:v.attId,sid,name:v.name||(isImg?'图片':'文件'),kind:isImg?'image':'file',tone,iconSvg:I(icon),closeSvg:I('X'),url:isImg?(v.url||''):'',path:v.path||''}
}
function attachPillsHTML(sid,list,removeAttr='data-a="removeFile"'){
 if(!list?.length)return ''
 return '<div class="attachStrip">'+list.map((v,i)=>{
  const isImg=v.kind==='image'||!!v.url
  const {icon,tone}=fileKindMeta(v.name,isImg?'image':'file')
  const urlAttr=isImg&&v.url?' data-pill-url="'+esc(v.url)+'"':''
  const pathAttr=v.path?' data-pill-path="'+esc(v.path)+'"':''
  return `<span class="attachPill tone-${tone}${isImg?' isImage':''}" data-sid="${esc(sid)}"${urlAttr}${pathAttr} title="${esc(v.path||v.name)}"><span class="pillLead"><span class="pillIcon">${I(icon)}</span><button type="button" class="pillRemove" ${removeAttr} data-index="${i}" title="移除附件" aria-label="移除 ${esc(v.name||'附件')}">${I('X')}</button></span><span class="pillName">${esc(v.name||(isImg?'图片':'文件'))}</span></span>`
 }).join('')+'</div>'
}
let pillPreviewEl=null,pillPreviewKey=''
function hidePillPreview(){if(pillPreviewEl){pillPreviewEl.remove();pillPreviewEl=null;pillPreviewKey=''}}
async function showPillPreview(pill){
 const url=pill?.dataset?.pillUrl,sid=pill?.dataset?.sid
 if(!url||!sid)return hidePillPreview()
 const key=sid+'|'+url
 pillPreviewKey=key
 const doc=pill.ownerDocument
 if(!pillPreviewEl||pillPreviewEl.ownerDocument!==doc){hidePillPreview();pillPreviewEl=doc.createElement('div');pillPreviewEl.className='pillFloatPreview';doc.body.append(pillPreviewEl)}
 const rect=pill.getBoundingClientRect()
 pillPreviewEl.innerHTML='<div class="pillPreviewLoading">加载预览…</div>'
 pillPreviewEl.style.left=Math.max(10,Math.min(doc.defaultView.innerWidth-260,rect.left))+'px'
 pillPreviewEl.style.bottom=(doc.defaultView.innerHeight-rect.top+8)+'px'
 let src=url
 if(url.startsWith('mh-image:')){
  try{src=await fetchImage({dataset:{blob:url.slice(9),sid}},'thumb')}catch{hidePillPreview();return}
 }
 if(pillPreviewKey!==key||!pillPreviewEl?.isConnected)return
 pillPreviewEl.innerHTML='<img src="'+esc(src)+'" alt="图片预览">'
 const img=pillPreviewEl.querySelector('img')
 const place=()=>{
  if(!pillPreviewEl?.isConnected)return
  const r=pill.getBoundingClientRect(),w=pillPreviewEl.offsetWidth||220
  pillPreviewEl.style.left=Math.max(10,Math.min(doc.defaultView.innerWidth-w-10,r.left))+'px'
  pillPreviewEl.style.bottom=(doc.defaultView.innerHeight-r.top+8)+'px'
 }
 img.onload=place;place()
}
document.addEventListener('pointerover',e=>{
 const pill=e.target.closest?.('.attachPill.isImage')
 if(!pill)return
 if(e.relatedTarget&&pill.contains(e.relatedTarget))return
 showPillPreview(pill)
})
document.addEventListener('pointerout',e=>{
 const pill=e.target.closest?.('.attachPill.isImage')
 if(!pill)return
 if(e.relatedTarget&&pill.contains(e.relatedTarget))return
 hidePillPreview()
})
document.addEventListener('click',e=>{
 const pill=e.target.closest?.('.attachPill.isImage')
 if(!pill||e.target.closest('.pillRemove'))return
 hidePillPreview()
 const url=pill.dataset.pillUrl,sid=pill.dataset.sid,lp=pill.dataset.pillPath||''
 if(!url)return
 if(url.startsWith('mh-image:'))fetchImage({dataset:{blob:url.slice(9),sid}},'full').then(src=>openImageView(src,lp)).catch(reportError)
 else openImageView(url,lp)
})
const thumbs=new Map()
async function fetchImage(el,variant='thumb'){
 const {blob:id,sid:session}=el.dataset,key=session+'/'+id
 if(variant==='full')return (await api('images',{action:'get',variant,id,session})).data
 if(!thumbs.has(key)){
  if(thumbs.size>=80)thumbs.delete(thumbs.keys().next().value)
  const promise=api('images',{action:'get',variant,id,session}).then(({data})=>{
   if(thumbs.get(key)===promise)thumbs.set(key,data)
   return data
  }).catch(e=>{if(thumbs.get(key)===promise)thumbs.delete(key);throw e})
  thumbs.set(key,promise)
 }
 return thumbs.get(key)
}
const visibleImages=new IntersectionObserver(entries=>{for(const {target:el,isIntersecting} of entries)if(isIntersecting){
 visibleImages.unobserve(el)
 const {sid,blob}=el.dataset
 fetchImage(el).then(url=>{if(el.dataset.sid===sid&&el.dataset.blob===blob)el.src=url}).catch(e=>el.alt=e.message)
}})
function watchThumb(el){if(el.matches('img[data-blob]:not([src])'))visibleImages.observe(el)}
new MutationObserver(changes=>{for(const c of changes){
 if(c.type==='attributes'){watchThumb(c.target);continue}
 for(const el of c.addedNodes)if(el.nodeType===1){
  watchThumb(el)
  for(const img of el.querySelectorAll('img[data-blob]:not([src])'))visibleImages.observe(img)
 }
}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src','data-blob','data-sid']})
function message(m,i,node){
 const content=m.job?.input.messages?.at(-1)?.content
 return `<div class="user msg">${userBubbleHTML(m.job?.input.session,content,m.q||'')}</div>${turnControls(m.job.input.session,node)}<article class="response"><div class="name row"><span class="mark">${I('Orbit')}</span>${name(m.model)}</div><div data-message="${m.id}">${responseHTML(m)}</div><div class="row copyrow">${node?replyControls(m.job.input.session,node,m.job):ico('copy:'+i,'Copy','复制结果')+ico('edit:'+i,'Pencil','放回输入框')}</div></article>`
}
function thinkHTML(m,j,reason,active,hasText,expand){
 if(!S.ui.showThinking||!reason)return ''
 const st=thinkState.get(m.id)||{}
 const timing=j.result||j.partial||j
 const since=timing.reasoningStarted
 const running=active&&!hasText&&since!=null&&timing.reasoningEnded==null
 const autoFold=S.ui?.fold!==false
 const defaultOpen=autoFold?false:(expand??running)
 const open=st.manual??defaultOpen
 const elapsed=running?Date.now()-since:timing.reasoningMs
 const sec=(Math.max(0,elapsed??0)/1000).toFixed(1)
 const label=running?'正在思考':elapsed==null?'思考过程':`已思考 ${sec} 秒`
 return `<div class="thinking simpleThink${running?' active':''}${open?' open':''}" data-think="${esc(m.id)}" data-since="${since??0}"><button class="thinkHead" data-a="thinkToggle" aria-expanded="${open}"><span class="thinkChev">${I('ChevronRight')}</span><span class="thinkLabel">${label}</span><span class="thinkClock">${running?' '+sec+'s':''}</span></button><div class="thinkWrap"><div class="thinkBody">${chatMarkdown.render(reason,running)}</div></div></div>`
}
function responseHTML(m){
 const j=m.job,r=j.result||j.partial||{},files=r.files||[],reason=r.reasoning,isChat=j.input.kind==='chat'
 const active=isActive(j)
 const raw=isChat&&typeof m.r==='string'?m.r:''
 const shownText=isChat?pacedText(m,raw,active):raw
 const answer=isChat&&!!raw
 const verdict=isJobSavePending(j)?`<div class="stageLine"><small class="warn">${esc(j.storageError.message||'作业已结束，数据库写入待完成，请检查数据目录与磁盘空间，待写期间禁止重复执行。')}</small></div>`+jobControls(j):(j.state==='done'?'':jobControls(j))
 const stage=active?`<div class="stageLine"><small class="warn">${esc(isChat?(reason&&!raw?'思考中':'等待首字'):(m.r||j.progress?.stage||statuses[j.state]||'准备中'))}${j.state==='running'&&jobElapsed(j)?' · '+esc(jobElapsed(j)):''}${j.progress?.total>0?' · '+esc(String(j.progress.current||0)+'/'+j.progress.total):''}</small></div>`:''
 const body=active?(isChat&&reason&&S.ui.showThinking?'':stage):`<div class="msg${j.shape==='status'?'':''}">${esc(m.r||r.text||j.error?.message||statuses[j.state])}</div>`
 const answerBody=answer?`<div class="msg prose">${chatMarkdown.render(shownText,active)}</div>`:''
 const stopped=answer&&!active&&j.state!=='done'?`<div class="stageLine"><small class="warn">${esc(statuses[j.state]||'已停止')}${j.state==='cancelled'?' · 已保留生成内容':''}${j.error?.message&&j.state!=='cancelled'?' · '+esc(j.error.message):''}</small></div>`:''
 const ce=j.context||{},ceCode=j.error?.code||'';const ctxErr=(j.state==='failed'&&(ceCode==='CONTEXT_SAFETY_MARGIN'||ceCode==='CONTEXT_INPUT_TOO_LONG'||ceCode==='CONTEXT_OUTPUT_RESERVE_TOO_LARGE'))?`<div class="ctxError"><b>${ceCode==='CONTEXT_OUTPUT_RESERVE_TOO_LARGE'?'输出预留过大':ceCode==='CONTEXT_SAFETY_MARGIN'?'安全余量不足':'输入本身过长'}</b><p>${esc(j.error?.message||ce.error?.message||'上下文超出预算')}</p><p class="muted">${ce.capacity&&ce.afterTokens?'预计占用 '+(ce.afterTokens+(ce.reserveOutput||0)+(ce.safetyMargin||0)).toLocaleString()+' / '+ce.capacity.toLocaleString()+' tokens。':''}本次草稿已保留。</p><div class="row wrap">${btn('ctxRecoverContext:'+j.id,'调整上下文','Gauge','mini box')}${btn('ctxRecoverHistory:'+j.id,'管理历史','ListTree','mini box')}${btn('ctxRecoverOutput:'+j.id,'调整输出','SlidersHorizontal','mini box')}${btn('ctxRecoverNew:'+j.id,'新会话保留草稿','Plus','mini box')}</div><details><summary>原始错误 · ${esc(ceCode)}</summary><pre>${esc(JSON.stringify(j.error||ce.error||{message:j.error?.message},null,2).slice(0,1800))}</pre></details></div>`:''
 const trunc=(r.truncated||r.finish_reason==='length')?'<div class="truncNote warn">' + esc(r.diagnosis||'回复已截断 · 服务返回 length，具体限制未知') + '</div>':''
 return thinkHTML(m,j,reason,active,!!raw)+
 (answer?answerBody:body)+stopped+trunc+verdict+ctxErr+
 (files.length?outputs(j):'')+
 (j.input.kind==='chat'?'':'<div class="metrics">'+[r.tokens_s&&r.tokens_s.toFixed(1)+' tok/s',r.first_ms!=null&&r.first_ms+' ms',r.duration_s&&r.duration_s+' s'].filter(Boolean).map(s=>'<span>'+s+'</span>').join('')+'</div>')
}
function attachmentChip(r){
 if(modeOf(r)===0)return ''
 if(!r.file)return ''
 return btn('removeFile',esc(r.file)+' ×','','mini','移除附件')
}
function openImageView(src,localPath=''){
 document.querySelector('.imgViewer')?.remove()
 const v=document.createElement('div');v.className='imgViewer';v.innerHTML=`<div class="imgViewerBar"><span>滚轮或按钮缩放</span><button data-z="out">−</button><button data-z="reset">100%</button><button data-z="in">+</button>${localPath?'<button data-z="open" title="用系统默认程序打开">'+I('ExternalLink')+' 系统打开</button>':''}<button data-z="close">关闭 Esc</button></div><img src="${esc(src)}" alt="图片预览">`
 document.body.append(v);let z=1;const img=v.querySelector('img');const apply=()=>{img.style.transform=`scale(${z})`};v.addEventListener('click',e=>{const a=e.target.closest('[data-z]')?.dataset.z;if(a==='close'||e.target===v){v.remove();return}if(a==='open'&&localPath){localFileAct('open',localPath);return}if(a==='in')z=Math.min(5,z+.25);if(a==='out')z=Math.max(.25,z-.25);if(a==='reset')z=1;apply()});img.addEventListener('wheel',e=>{e.preventDefault();z=Math.max(.25,Math.min(5,z+(e.deltaY<0?.15:-.15)));apply()},{passive:false})
}
async function localFileAct(action,path){
 if(!path)return
 try{
  const out=await api('local-file',{action,path})
  if(out.message)say(out.message)
  else if(action==='copy_file')say('已复制文件到剪贴板')
 }catch(e){reportError(e)}
}
function openLocalFileMenu(path,e){
 if(!path)return
 const doc=e.target.ownerDocument||document
 doc.querySelector('.modelMenu')?.remove()
 const m=doc.createElement('div');m.className='modelMenu localFileMenu'
 m.innerHTML=`<button type="button" data-lf="copy_file">${I('Copy')}复制文件</button><button type="button" data-lf="copy_path">${I('Link')}复制文件路径</button><button type="button" data-lf="reveal">${I('FolderOpen')}在资源管理器中打开</button>`
 doc.body.append(m)
 const z=doc===document?S.scale/100:1,vw=doc.defaultView.innerWidth/z,vh=doc.defaultView.innerHeight/z
 const w=m.offsetWidth||180,h=m.offsetHeight||110
 m.style.left=Math.max(8,Math.min(vw-w-8,e.clientX/z))+'px'
 m.style.top=Math.max(8,Math.min(vh-h-8,e.clientY/z))+'px'
 m.onclick=ev=>{
  const b=ev.target.closest('[data-lf]');if(!b)return
  const act=b.dataset.lf;m.remove()
  if(act==='copy_path')navigator.clipboard.writeText(path).then(()=>say('已复制文件路径')).catch(reportError)
  else localFileAct(act,path)
 }
}
document.addEventListener('click',e=>{
 const lf=e.target.closest?.('[data-local-file]')
 if(!lf||e.button!==0)return
 e.preventDefault();e.stopPropagation()
 localFileAct('open',lf.dataset.localFile)
})
const notifyDedup=new Set()
function maybeNotify(kind,sid,title,summary,dedupKey){
 if(!startComplete||!sid)return
 if(kind==='done'&&S.ui.notifyDone===false)return
 if(kind==='approval'&&S.ui.notifyApproval===false)return
 if(document.hasFocus()&&!document.hidden&&focusId===sid)return
 const key=dedupKey||(kind+':'+sid+':'+title+':'+summary.slice(0,40))
 if(notifyDedup.has(key))return
 notifyDedup.add(key)
 if(notifyDedup.size>120)notifyDedup.delete(notifyDedup.values().next().value)
 api('notify',{title:String(title||'ModuHelm').slice(0,120),summary:String(summary||'请查看会话').slice(0,300),sessionId:sid}).catch(()=>{})
}
window.addEventListener('moduhelm-notification-click',e=>{
 const sid=e.detail?.sessionId
 if(!sid||!entry(sid))return
 close();exitZen()
 go(sid,null,'within')
 focusPanel(sid)
})
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const v=document.querySelector('.imgViewer');if(v){v.remove();e.preventDefault();e.stopImmediatePropagation()}}},true)
document.addEventListener('scroll',e=>{const sc=e.target.closest?.('.scroll'),m=sc?.closest('.module.session');if(m)updateToLatest(m.dataset.panel)},true)
function tickThinking(){if(document.hidden)return;document.querySelectorAll('.thinking.active[data-think]').forEach(d=>{const c=d.querySelector('.thinkClock');if(c)c.textContent=' '+Math.max(0,(Date.now()-Number(d.dataset.since||Date.now()))/1000).toFixed(1)+'s'})}
setInterval(tickThinking,150)
// Keep the user's intent across DOM replacement and late Markdown/image layout.
function watchLatest(sc,id,follow,top){
 sc.followLatest=follow
 sc.scrollTop=follow?sc.scrollHeight:top
 let last=sc.scrollTop
 sc.addEventListener('scroll',()=>{
  const remaining=sc.scrollHeight-sc.clientHeight-sc.scrollTop
  if(sc.scrollTop<last && remaining>2)sc.followLatest=false
  if(remaining<=2)sc.followLatest=true
  last=sc.scrollTop
  updateToLatest(id)
 })
 const sync=()=>{
  if(!sc.isConnected){sc.followObserver.disconnect();return}
  if(sc.followLatest && sc.scrollTop>=last-1)sc.scrollTop=sc.scrollHeight
  last=sc.scrollTop
  updateToLatest(id)
 }
 sc.followObserver=new ResizeObserver(sync)
 sc.followObserver.observe(sc)
 sc.followObserver.observe(sc.querySelector('.stream'))
 updateToLatest(id)
}
function updateToLatest(panel){const r=refs[panel];if(!r)return;const sc=r.querySelector('.scroll'),b=r.querySelector('.toLatest');if(!sc||!b)return;b.hidden=sc.scrollHeight-sc.clientHeight-sc.scrollTop<=2}
function outputs(j){
 const player=audioPlayerHTML(j)
 if(player)return player
 return '<div class="row wrap outputs">'+btn('folder:'+j.id,'','FolderOpen','icon','打开文件夹')+'</div>'
}
function jobControls(j){
 if(isActive(j))return btn('cancelJob:'+j.id,'取消','X','mini','取消任务')+btn('loadLog:'+j.id,'','FileText','icon','查看任务日志')
 if(isJobSavePending(j))return btn('loadLog:'+j.id,'日志','FileText','mini box','查看任务日志')
 if(j.state==='done')return ''
 if(j.state==='interrupted'&&typeof reviewRequiredOf==='function'&&reviewRequiredOf(j.input?.session).some(it=>it?.source==='jobs/'+j.id)){
  return btn('loadLog:'+j.id,'日志','FileText','mini box','查看任务日志')
 }
 const m=services[slotOf(j.input.model)],cpu=m&&m.source!=='http'&&['load','chat','benchmark'].includes(j.input.kind)
 return btn('retryJob:'+j.id,'重试','RotateCcw','mini box')+(cpu&&j.error?.code!=='CANCELLED'?btn('retryCpuJob:'+j.id,'纯 CPU 重试','','mini box','本次以 layers=0、ctx=2048 重试；不改变保存的配置'):'')+(j.error?.code==='VRAM_LOW'?btn('queueJob:'+j.id,'排队','','mini box')+btn('forceJob:'+j.id,'仍要尝试','','mini box'):'')+btn('loadLog:'+j.id,'日志','FileText','mini box','查看任务日志')
}
function taskHTML(preview=false){
 const dockButton=btn('utility:jobs','停靠','PanelBottom','mini','停靠任务队列')
 const header='<div class="between wrap queueHead"><b>进行中 '+tasks.length+'</b><div class="row">'+(preview?dockButton:'')+btn('tool:jobs','任务详情与文件','ExternalLink','mini')+'</div></div>'
 const storageBanner=pendingJobWrites>0?`<div class="alert warn" role="alert"><b>数据库写入待完成（${pendingJobWrites} 项）</b><p>部分已结束作业的终态尚未写入数据库，系统正在重试落盘。请检查数据目录与磁盘空间，待写期间禁止重复执行相关作业。</p></div>`:''
 const summaryErr=jobSummaryState.error||S.jobSummaryError||''
 const errorBanner=summaryErr?`<div class="alert warn queueError" role="alert"><div class="between wrap"><b>加载任务列表失败</b>${btn('jobsRetrySummary','重试','RotateCcw','mini box','重新加载任务摘要')}</div><p>${esc(summaryErr)}</p></div>`:''
 const activeRows=jobs.filter(isActive)
 const sourceList=jobSummaryState.loaded?[...activeRows,...jobSummaryState.items]:jobs
 const seen=new Set(),deduped=[]
 for(const j of sourceList){if(!j?.id||seen.has(j.id))continue;seen.add(j.id);deduped.push(j)}
 const rows=deduped.sort((a,b)=>Number(isActive(b))-Number(isActive(a))||Number(isJobSavePending(b))-Number(isJobSavePending(a))||(b.created||0)-(a.created||0))
 const visibleRows=jobSummaryState.loaded?rows:rows.slice(0,60)
 const body=visibleRows.map(j=>{
  const progress=j.progress,savePending=isJobSavePending(j),controls=jobControls(j)+btn('jobDetail:'+j.id,'详情','Info','mini box','按需加载完整任务详情')+(j.result?.files?.length?outputs(j):'')
  const phase=savePending?(j.storageError.message||'作业已结束，数据库写入待完成，禁止重复执行'):isActive(j)?progress?.stage:j.error?.message||(j.result?.textPreview||'')
  const status=savePending?'error':isActive(j)?'active':j.state==='done'?'ok':j.state==='failed'?'error':''
  const model=services[slotOf(j.input?.model)]
  const subject=j.input?.title||model?.name||j.input?.model||''
  return '<div class="item queueItem"><div class="between"><b class="ellipsis" title="'+esc(subject)+'">'+esc(jobNames[j.input?.kind]||'任务')+' · '+esc(subject)+'</b><span class="queueStatus '+status+'">'+esc(savePending?'写入待完成':(statuses[j.state]||j.state))+'</span></div>'+
   '<small class="'+(savePending?'warn':'')+'">'+esc(phase||new Date(j.created).toLocaleString('zh-CN'))+'</small>'+
   (isActive(j)&&progress?.total>0&&Number.isFinite(progress.current)?'<progress max="'+Number(progress.total)+'" value="'+progress.current+'"></progress>':'')+
   (controls?'<div class="row wrap">'+controls+'</div>':'')+'</div>'
 }).join('')||(summaryErr?'':'<p class="pad muted">暂无任务</p>')
 const moreBtn=jobSummaryState.hasMore?`<div class="queueMore">${btn('jobsLoadMore',jobSummaryState.loading?'正在加载…':'加载更多历史任务','ChevronDown','box full')}</div>`:''
 return '<div class="queuePane">'+header+storageBanner+errorBanner+'<div class="queueBody">'+body+moreBtn+'</div></div>'
}
function renderTasksPopup(){
 dialog('tasks','任务与队列',taskHTML(true))
}
function tasksView(){
 if(!jobSummaryState.loaded&&!jobSummaryState.loading&&!jobSummaryState.error)loadJobSummaryPage(true)
 renderTasksPopup()
}
async function openJobDetailModal(jobId){
 try{
  const j=await api('jobs/'+jobId)
  if(typeof reconcileJobSummaryWithJobs==='function'&&reconcileJobSummaryWithJobs([j])){
   if(refs.jobs)refs.jobs.innerHTML=taskHTML()
   if(popup==='tasks')renderTasksPopup()
  }
  const full=JSON.stringify({id:j.id,state:j.state,attempt:j.attempt,created:j.created,started:j.started,ended:j.ended,input:j.input,context:j.context,progress:j.progress,result:j.result,error:j.error,storageError:j.storageError},null,2)
  window7('jobDetail','任务详情 · '+jobId.slice(0,10),`<div class="row wrap"><span class="chip">${esc(jobNames[j.input?.kind]||j.input?.kind||'任务')}</span><span class="chip">${esc(statuses[j.state]||j.state||'')}</span>${btn('loadLog:'+j.id,'查看日志','FileText','mini box')}</div><pre class="jobLog">${esc(full)}</pre>`,'jobDetail-'+jobId,true)
 }catch(e){reportError(e)}
}
function instanceApprovalCount(i){
 const id=S.slots[i]
 if(!id||typeof harnessRuns==='undefined')return 0
 return Object.values(harnessRuns).filter(r=>r&&r.state==='waiting_approval'&&r.model===id).length
}
function formatInstanceCancelNotice(res){
 const cancelled=Number(res?.cancelled)||0,approvals=Number(res?.approvals)||0
 if(approvals>0&&cancelled>0)return `已停止 ${cancelled} 项任务，并同时停止了 ${approvals} 项待审批运行`
 if(approvals>0)return `已停止 ${approvals} 项待审批运行`
 if(cancelled>0)return `已停止 ${cancelled} 项运行中任务`
 return '当前没有可停止的运行或待审批任务'
}
async function cancelInstance(i){
 const id=S.slots[i];if(!id)return
 try{
  const res=await api('instances',{action:'cancel',id})
  await Promise.all([
   api('jobs').then(reconcile).catch(()=>{}),
   typeof harnessPoll==='function'?Promise.resolve(harnessPoll(true)).catch(()=>{}):Promise.resolve(),
  ])
  await refreshState(true).catch(()=>{})
  render()
  say(formatInstanceCancelNotice(res))
 }catch(e){reportError(e)}
}
function runtime(modal=false){
  return `<div class="runtime"><div class="between wrap"><b>${ids().length} 个在线实例</b><div class="row">${modal?btn('utility:instances','停靠','PanelLeft','mini'):''}${ids().some(n=>live[n].managed)?btn('batch','批量卸载','Unplug','mini'):''}${btn('models','选择模型','Plus','mini box')}</div></div>${ids().map(i=>{const ap=instanceApprovalCount(i),busyCount=usage(i).length;return `<div class="item between wrap" data-model="${i}"><div><b>${name(i)}</b><small class="block">${modelStatus(i)}${modelStatus(i)===device(i)?'':' · '+device(i)} · ${busyCount} 个任务${ap?` · ${ap} 项待审批`:''}</small></div><div class="row">${busyCount||ap?ico('cancelInst:'+i,'Square','停止该实例上的任务与待审批运行'):''}${btn('use:'+i,'使用','','mini box')}${live[i].managed?ico('pin:'+i,S.pins[i]?'PinOff':'Pin',S.pins[i]?'解除常驻':'常驻锁定')+ico('instanceConf:'+i,'Settings2','配置此实例')+loadButton(i):''}</div></div>`}).join('')||'<small>尚无在线实例</small>'}</div>`
}
function addModel(){
 dialog('addModel','添加模型',`<label>名称<input id="modelName" placeholder="自定义显示名"></label><div class="row wrap">${btn('onlineSearch','在线搜索','Search','box')}<a data-hf-search hidden target="_blank" rel="noopener noreferrer"></a></div><label>接入方式<select id="source"><option value="gguf">本地 GGUF 文件</option><option value="dir">本地语音模型目录</option><option value="http">本机 OpenAI 兼容服务（外部）</option></select></label><div id="localFields"><label>模型文件或目录<input id="endpoint" placeholder="完整 GGUF 路径或模型目录"></label><div class="row wrap">${btn('browseGGUF','选择 GGUF 文件','FileText','box')+btn('browseDir','选择模型目录','Folder','box')}</div><label>用途<select id="modelKind"><option value="chat">对话（GGUF）</option><option value="tts">配音 / 音色设计</option><option value="asr">转写 / 字幕</option></select></label><label>引擎<select id="engineSel"><option value="">稍后选择引擎</option></select></label><small id="engineHint"></small></div><div id="httpFields"><label>服务地址<input id="base" placeholder="本机 http://127.0.0.1:端口/v1"></label><label>服务模型 ID<input id="remote"></label><small>由外部程序启动和管理；ModuHelm 只连接，不加载或卸载其权重。</small></div><label>权重量化标注（可选）<input id="modelQuant" placeholder="留空则按文件名推测或保持未知"></label><div class="row actions">${btn('tool:settings','管理引擎','Settings2','box')+btn('register','登记模型','Plus','primary')}</div>`)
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
const uploads=new Map(),uploading=new Set()
let attSeq=0
function makeAttId(){return 'att_'+Date.now().toString(36)+'_'+(++attSeq)}
function currentContent(r,q){
 const list=uploads.get(r.id)||[]
 if(r.file&&!list.length)throw Error('请重新选择附件')
 if(!list.length)return q
 const byId=new Map(list.map(x=>[x.attId,x]))
 const used=new Set(),out=[]
 const segs=typeof composerKit?.exportSegments==='function'?composerKit.exportSegments(r.id):null
 const partOf=x=>{
  const base=x.part||(x.url?{type:'image_url',image_url:{url:x.url}}:null)
  if(!base)return null
  return x.kind==='image'||x.url?{...base,localFile:{kind:'image',name:x.name||'图片',path:x.path||'',bytes:x.bytes||0,ext:x.ext||'png'}}:base
 }
 if(Array.isArray(segs)&&segs.length){
  for(const seg of segs){
   if(seg.kind==='text'){
    if(seg.text&&seg.text.trim())out.push({type:'text',text:seg.text})
   }else if(seg.kind==='att'){
    const x=byId.get(seg.attId)
    if(!x||used.has(x.attId))continue
    used.add(x.attId)
    const p=partOf(x)
    if(p)out.push(p)
   }
  }
  const plainTexts=out.filter(p=>p.type==='text'&&!p.localFile)
  if(plainTexts.length===1)plainTexts[0].text=plainTexts[0].text.trim()
 }else if(q){
  out.push({type:'text',text:q})
 }
 for(const x of list){
  if(used.has(x.attId))continue
  const p=partOf(x)
  if(p)out.push(p)
 }
 return out.length?out:q
}
function normalizeAttachmentItem(it){
 if(it.kind==='image')return {attId:it.attId||makeAttId(),kind:'image',name:it.name||'图片',ext:it.ext||'png',bytes:it.bytes||0,path:it.path||'',url:it.image?.url||it.part?.image_url?.url||'',part:it.part||{type:'image_url',image_url:{url:it.image?.url||''}}}
 return {attId:it.attId||makeAttId(),kind:'file',name:it.name||'文件',ext:it.ext||'',bytes:it.bytes||0,path:it.path||'',part:it.part}
}
async function uploadFile(r,f){
 const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(f)})
 const res=await api('images',{action:'put',session:r.id,data})
 return {attId:makeAttId(),kind:'image',...res,name:f.name,ext:(f.name.split('.').pop()||'png').toLowerCase(),bytes:f.size||0,type:f.type||'image/png',part:{type:'image_url',image_url:{url:res.url}}}
}
function pushComposerAttachments(r,items){
 if(!items.length)return
 const list=uploads.get(r.id)||[]
 for(const it of items){if(!it.attId)it.attId=makeAttId();list.push(it)}
 uploads.set(r.id,list);r.file=list[0]?.name||''
 const inserted=typeof composerKit?.insertAttachments==='function'&&composerKit.insertAttachments(r.id,items.map(v=>attachmentNodeMeta(r.id,v)))
 if(inserted)items.forEach(v=>{v._inComposer=true})
 else render()
 if(typeof syncComposeSendButton==='function')syncComposeSendButton(r.id)
 save()
}
async function receiveNativePaths(r,paths){
 if(!r||!paths?.length)return
 const mode=modeOf(r)
 if(mode>1){r.file=paths[0];render();return}
 if(mode===1)return say('配音模式请通过文本文件导入台词')
 if(branchEdits.has(r.id)){await addEditPaths(r,paths);return}
 if(uploading.has(r.id))return say('附件正在处理')
 const list=uploads.get(r.id)||[]
 const room=8-list.length
 if(room<=0)return say('最多添加 8 个附件')
 const batch=paths.slice(0,room)
 if(paths.length>room)say('每次最多 8 个附件，已截取前 '+room+' 个')
 uploading.add(r.id)
 try{
  const out=await api('attachments',{session:r.id,mode:harnessMode(r),paths:batch})
  const added=(out.items||[]).map(normalizeAttachmentItem)
  pushComposerAttachments(r,added)
 }finally{uploading.delete(r.id)}
}
async function reprepareAttachments(r){
 const list=uploads.get(r.id)
 if(!list?.length)return
 const fileIndices=[],paths=[]
 list.forEach((it,i)=>{if(it.kind==='file'&&it.path){fileIndices.push(i);paths.push(it.path)}})
 if(!paths.length)return
 try{
  const out=await api('attachments',{session:r.id,mode:harnessMode(r),paths})
  ;(out.items||[]).forEach((it,idx)=>{
   const prev=list[fileIndices[idx]]
   list[fileIndices[idx]]={...normalizeAttachmentItem(it),attId:prev.attId,_inComposer:prev._inComposer}
  })
  uploads.set(r.id,list)
  if(typeof composerKit?.syncAttachments==='function')composerKit.syncAttachments(r.id,list.map(v=>attachmentNodeMeta(r.id,v)))
 }catch(e){
  const kept=list.filter(it=>!(it.kind==='file'&&it.path))
  if(kept.length){uploads.set(r.id,kept);r.file=kept[0].name}else{uploads.delete(r.id);r.file=''}
  if(typeof composerKit?.syncAttachments==='function')composerKit.syncAttachments(r.id,kept.map(v=>attachmentNodeMeta(r.id,v)))
  say('已切换模式，部分不兼容的本地文件已移除：'+(e.message||String(e)))
 }
}
async function receiveFiles(r,files){
 if(uploading.has(r.id))return say('附件正在处理')
 uploading.add(r.id)
 try{for(const f of [...files])await receiveAttachment(r,f)}finally{uploading.delete(r.id)}
}
async function receiveAttachment(r,f){
 if(!f)return
 const mode=modeOf(r)
 if(mode>1)return say('请使用附件按钮选择本地音视频路径')
 if(mode===1&&!/\.(txt|md|srt)$/i.test(f.name))return say('请选择 TXT、MD 或 SRT')
 if(mode===1){
  if(f.size>10*1024*1024)return say('单个附件请控制在 10 MB 以内')
  r.draft=(r.draft?r.draft+'\n':'')+await f.text();render();return
 }
 const list=uploads.get(r.id)||[]
 if(list.length>=8)throw Error('最多添加 8 个附件')
 if(/^image\/(png|jpeg|webp)$/.test(f.type)||/\.(png|jpe?g|webp)$/i.test(f.name)){
  if(f.size>10*1024*1024)throw Error('单张图片请控制在 10 MB 以内')
  const item=await uploadFile(r,f)
  pushComposerAttachments(r,[item]);return
 }
 if(f.size>512*1024)throw Error('浏览器模式下仅支持 512 KiB 以内的纯文本文件；大文件或二进制文件请在桌面端直接拖入或用 + 选择')
 const buf=new Uint8Array(await f.arrayBuffer())
 const binary=buf.some(b=>b===0||(b<9||(b>=14&&b<32)))||(buf.length>=5&&buf[0]===0x25&&buf[1]===0x50&&buf[2]===0x44&&buf[3]===0x46&&buf[4]===0x2d)
 if(binary)throw Error('普通浏览器无法直接读取本地文件路径，请在桌面端拖入或用 + 按钮添加二进制文件')
 const text=new TextDecoder('utf-8',{fatal:true}).decode(buf).replace(/^\uFEFF/,'')
 const ext=(f.name.split('.').pop()||'').toLowerCase()
 const meta={kind:'file',name:f.name,bytes:f.size,ext}
 pushComposerAttachments(r,[{attId:makeAttId(),...meta,part:{type:'text',localFile:meta,text:`[附件: ${f.name}]\n${text}`}}])
}
function clearDropOverlays(){document.querySelectorAll('.dropOverlay').forEach(x=>x.remove())}
function showDropOverlay(el){
 if(!el)return
 document.querySelectorAll('.dropOverlay').forEach(x=>{if(x.parentElement!==el)x.remove()})
 if(el.querySelector(':scope > .dropOverlay'))return
 const r=entry(el.dataset.panel),m=r?modeOf(r):0
 const sub=m>1?'松开以选择音视频路径':m===1?'支持 TXT、MD、SRT 文案文件':'支持图片、文档、代码、音视频等常见文件，每批最多 8 个'
 const ov=el.ownerDocument.createElement('div');ov.className='dropOverlay'
 ov.innerHTML=`<div class="dropOverlayCard"><div class="dropOverlayIcon">${I('Paperclip')}</div><b>松开即可添加文件</b><small>${esc(sub)}</small></div>`
 el.append(ov)
}
function sessionAtPoint(pos,scaleFactor=1){
 if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.y)){
  const z=(S.scale||100)/100,sf=scaleFactor>0?scaleFactor:1
  const cx=pos.x/sf/z,cy=pos.y/sf/z
  const hit=document.elementFromPoint(cx,cy)?.closest?.('.module.session')
  if(hit)return hit
 }
 return refs[focusId]?.matches?.('.module.session')?refs[focusId]:document.querySelector('.module.session')
}
function inboxEditModalAtPoint(pos,scaleFactor=1){
 if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.y)){
  const z=(S.scale||100)/100,sf=scaleFactor>0?scaleFactor:1
  const cx=pos.x/sf/z,cy=pos.y/sf/z
  const hit=document.elementFromPoint(cx,cy)?.closest?.('.win7[data-win="harnessInboxEdit"]')
  if(hit)return hit
 }
 return null
}
window.addEventListener('moduhelm-drag-drop',e=>{
 const d=e.detail||{},phase=d.phase
 const inboxWin=inboxEditModalAtPoint(d.position,d.scaleFactor)
 if(phase==='leave'){
  clearDropOverlays()
  document.querySelectorAll('.inboxEditForm.dragOver').forEach(el=>el.classList.remove('dragOver'))
  return
 }
 if(inboxWin){
  clearDropOverlays()
  const form=inboxWin.querySelector('.inboxEditForm')
  if(phase==='enter'||phase==='over'){form?.classList.add('dragOver');return}
  if(phase==='drop'){
   form?.classList.remove('dragOver')
   if(Array.isArray(d.paths)&&d.paths.length&&typeof harnessInboxDropNativePaths==='function'){
    harnessInboxDropNativePaths(inboxWin,d.paths).catch(reportError)
   }
   return
  }
 }
 document.querySelectorAll('.inboxEditForm.dragOver').forEach(el=>el.classList.remove('dragOver'))
 const target=sessionAtPoint(d.position,d.scaleFactor)
 if(phase==='enter'||phase==='over'){if(target)showDropOverlay(target);return}
 if(phase==='drop'){
  clearDropOverlays()
  const r=target?entry(target.dataset.panel):cur()
  if(r&&Array.isArray(d.paths)&&d.paths.length){focusPanel(r.id);receiveNativePaths(r,d.paths).catch(reportError)}
 }
})
let htmlDragDepth=0
document.addEventListener('dragenter',e=>{
 if(e.target?.closest?.('.win7[data-win="harnessInboxEdit"]'))return
 if(dragged||![...(e.dataTransfer?.types||[])].includes('Files'))return
 htmlDragDepth++
 const target=e.target.closest?.('.module.session')||refs[focusId]
 if(target)showDropOverlay(target)
},true)
document.addEventListener('dragover',e=>{
 if(e.target?.closest?.('.win7[data-win="harnessInboxEdit"]'))return
 if(dragged||![...(e.dataTransfer?.types||[])].includes('Files'))return
 e.preventDefault()
 const target=e.target.closest?.('.module.session')||refs[focusId]
 if(target)showDropOverlay(target)
},true)
document.addEventListener('dragleave',e=>{
 if(e.target?.closest?.('.win7[data-win="harnessInboxEdit"]'))return
 if(dragged||!htmlDragDepth)return
 if(--htmlDragDepth<=0){htmlDragDepth=0;clearDropOverlays()}
},true)
document.addEventListener('drop',e=>{
 if(e.target?.closest?.('.win7[data-win="harnessInboxEdit"]'))return
 htmlDragDepth=0;clearDropOverlays()
 if(dragged||!e.dataTransfer?.files?.length)return
 const target=e.target.closest?.('.module.session')
 const r=target?entry(target.dataset.panel):cur()
 if(!r||modeOf(r)>1)return
 e.preventDefault();e.stopPropagation()
 if(branchEdits.has(r.id)){addEditBrowserFiles(r,e.dataTransfer.files).catch(reportError);return}
 receiveFiles(r,e.dataTransfer.files).catch(reportError)
},true)
async function tryNativeClipboardPaste(r){
 if(!window.moduHelmNative||!r||modeOf(r)!==0)return
 const isEdit=branchEdits.has(r.id)
 if(isEdit){
  const d=branchEdits.get(r.id)
  if(!d||d.busy)return
  const room=8-d.attachments.length
  if(room<=0){say('最多添加 8 个附件');return}
  d.busy=true
  try{
   const out=await api('attachments',{action:'paste',session:r.id,mode:harnessMode(r)})
   if(branchEdits.get(r.id)!==d)return
   const rawItems=Array.isArray(out?.items)?out.items:(Array.isArray(out?.attachments)?out.attachments:[])
   const items=rawItems.slice(0,room)
   const added=items.length
   const totalCount=Number(out?.totalCount)||rawItems.length
   if(added){
    for(const it of items)d.attachments.push(normalizeAttachmentItem(it))
    render()
   }
   if((out?.truncated||rawItems.length>room)&&totalCount>added){
    say(`剪贴板共 ${totalCount} 个文件，已添加前 ${added} 个`)
   }
  }catch(e){
   if(e?.message)say(e.message)
  }finally{d.busy=false}
  return
 }
 if(uploading.has(r.id))return
 const list=uploads.get(r.id)||[]
 const room=8-list.length
 if(room<=0){say('最多添加 8 个附件');return}
 uploading.add(r.id)
 try{
  const out=await api('attachments',{action:'paste',session:r.id,mode:harnessMode(r)})
  if(!entry(r.id))return
  const rawItems=Array.isArray(out?.items)?out.items:(Array.isArray(out?.attachments)?out.attachments:[])
  const currentList=uploads.get(r.id)||[]
  const curRoom=Math.max(0,8-currentList.length)
  const items=rawItems.slice(0,curRoom)
  const added=items.length
  const totalCount=Number(out?.totalCount)||rawItems.length
  if(added)pushComposerAttachments(r,items.map(normalizeAttachmentItem))
  if((out?.truncated||rawItems.length>curRoom)&&totalCount>added){
   say(`剪贴板共 ${totalCount} 个文件，已添加前 ${added} 个`)
  }
 }catch(e){
  if(e?.message)say(e.message)
 }finally{uploading.delete(r.id)}
}
document.addEventListener('paste',e=>{
 const target=e.target
 if(target?.closest?.('.win7,.localMask,.quickBox,#libtop,.search,.prefSearch'))return
 const panelId=target?.closest?.('[data-panel]')?.dataset?.panel
 const r=(panelId&&entry(panelId))||cur()
 if(!r||modeOf(r)!==0)return
 const inComposer=!!(target?.id==='draft'||target?.closest?.('.compose,.draftEditor,.turnEdit'))
 const inOtherField=!inComposer&&!!target?.matches?.('input,textarea,select')
 if(inOtherField)return
 const allFiles=[...(e.clipboardData?.files||[])]
 const imageFiles=allFiles.filter(x=>/^image\/(png|jpeg|webp)$/.test(x.type))
 if(imageFiles.length){
  e.preventDefault()
  if(branchEdits.has(r.id)){addEditBrowserFiles(r,imageFiles).catch(reportError);return}
  receiveFiles(r,imageFiles).catch(reportError)
  return
 }
 const plainText=e.clipboardData?.getData?.('text/plain')||''
 if(plainText.length>0||allFiles.length>0)return
 if(window.moduHelmNative)tryNativeClipboardPaste(r)
},true)
document.addEventListener('contextmenu',e=>{
 const hideBtn=e.target?.closest?.('#top [data-a="native:hide"]')
 if(!hideBtn||!window.moduHelmNative||nativeChild)return
 e.preventDefault();e.stopPropagation()
 dropdown('nativeExitMenu',hideBtn,`<div class="stack">${btn('native:hide','隐藏到托盘','Minus','box')}${btn('appExit','退出 ModuHelm','Power','box')}</div>`,'窗口关闭选项')
})
async function attach(r){
 const mode=modeOf(r)
 if(mode===0){
  if(window.moduHelmNative){
   try{
    const picked=await api('picker',{multiple:true})
    if(picked.paths?.length)await receiveNativePaths(r,picked.paths)
    return
   }catch(e){reportError(e);return}
  }
  const input=document.createElement('input');input.type='file';input.multiple=true
  input.onchange=()=>receiveFiles(r,input.files).catch(reportError)
  input.click()
 }else if(mode===1){
  const input=document.createElement('input');input.type='file';input.accept='.txt,.md,.srt'
  input.onchange=()=>receiveFiles(r,input.files).catch(reportError)
  input.click()
 }else{
  const f=await api('picker',{})
  if(f.path){r.file=f.path;render()}
 }
}
function conversationOptions(r){
 return {expected:treeMap.get(r.id)?.tip,system:S.opts[r.id+'_系统提示词']??defaultSystemPromptFor(r),workspace:sessionWorkspace(r)}
}
function chatRequest(r,q){
 const val=(k,d)=>S.opts[r.id+'_'+k]??d
 const messages=[{role:'user',content:currentContent(r,q)}]
 const req={messages,conversation:conversationOptions(r),temperature:+val('温度',.7),top_p:+val('Top P',.95),presence_penalty:+val('存在惩罚',0)}; const maxOut=String(val('最大输出','')).trim(); if(maxOut!=='')req.max_tokens=Math.max(1,+maxOut)
 if(services[r.model].reasoningProfile){
  req.reasoningLevel=effortFor(r,services[r.model])
  if(fastFor(r,services[r.model]))req.fast=true
 }
 const isHttp=services[r.model].source==='http'||!!services[r.model].remote
 if(!isHttp)Object.assign(req,{top_k:+val('Top K',40),repeat_penalty:+val('重复惩罚',1.1),min_p:+val('Min P',.05)})
 const thinking=val('模型思考','引擎默认')
 if(localChat(r.model)&&thinking!=='引擎默认')req.chat_template_kwargs={enable_thinking:thinking==='开启'}
 if(val('停止字符串',''))req.stop=[val('停止字符串','')]
 if(val('结构化输出','关闭')==='JSON')req.response_format={type:'json_object'}
 return req
}
function removeSentAttachments(r,sentAttIds,sentFile){
 if(sentAttIds&&sentAttIds.size){
  const curList=uploads.get(r.id)||[]
  const remaining=curList.filter(x=>!sentAttIds.has(x.attId))
  if(remaining.length){
   uploads.set(r.id,remaining)
   r.file=remaining[0]?.name||''
   if(modeOf(r)===0&&typeof composerKit?.syncAttachments==='function'){
    composerKit.syncAttachments(r.id,remaining.map(v=>attachmentNodeMeta(r.id,v)))
    remaining.forEach(v=>{v._inComposer=true})
   }
  }else{
   uploads.delete(r.id)
   r.file=''
  }
 }else if(sentFile&&r.file===sentFile){
  r.file=''
 }
 if(typeof syncComposeSendButton==='function')syncComposeSendButton(r.id)
}
async function send(r=cur(),config=null){
 if(uploading.has(r.id))return say('图片正在处理')
 const t=modeOf(r),i=r.model,m=services[i],q=r.draft.trim(),field=(k,d)=>S.opts[r.id+'_'+k]??d
 if(t===0&&typeof reviewRequiredOf==='function'&&reviewRequiredOf(r.id).length)return say('该会话存在待核实的中断记录，请先检查磁盘文件与外部副作用并点击「已核实，归档并解锁」')
 if(t===0&&q.startsWith('/')&&typeof tryPluginSlashCommand==='function'&&await tryPluginSlashCommand(r,q))return
 if(!m||!models[i][2].includes(t))return list()
 if(deferred[i])return say('此实例正在等待卸载')
 if(!q&&!r.file)return say('请先输入内容或选择文件')
 if(!t&&m.source==='http'&&!m.cloud&&!m.online){say(m.serviceDetail||'外部服务不可达，请在模型坞点击重新连接或编辑连接');return}
 if(t===0&&harnessMode(r)!=='chat'){
  if(harnessActive(r)){
   if(typeof harnessInboxInFlight!=='undefined'&&harnessInboxInFlight.has(r.id))return
   if(!q&&!r.file)return say('请先输入要排队或插入引导的文字，或添加附件');
   await harnessInbox(r,q,'queue');return
  }
  // An active Agent run has internal model jobs in `tasks` with this same
  // session id. They must not be mistaken for a plain chat blocking queueing:
  // this is exactly the path that should enqueue via harnessInbox above.
  if(r.sending||tasks.some(j=>j.row===r.id&&!j.internal))return say('此会话的上一项任务还在进行')
  r.sending=true
  try{await harnessSend(r,q)}finally{delete r.sending}
  return
 }
 if(r.sending||tasks.some(j=>j.row===r.id))return say('此会话的上一项任务还在进行')
 if(!t&&!live[i]&&!config&&!m.stateless&&m.source!=='http')return initLoad(i,true,false,r)
 const kind=['chat','synth','asr','design'][t]
 const payload={kind,model:m.id,parameterLayers:pcLayers(r,m),session:r.id,title:r.msg.length?r.title:(q||r.file).slice(0,32),...policyFor(i),...config}
 if(t===0){Object.assign(payload,chatRequest(r,q))}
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
 const sentAttIds=new Set((uploads.get(r.id)||[]).map(x=>x.attId))
 const sentFile=r.file
 r.sending=true
 try{
  const j=await api('jobs',payload)
  if(t===0)await refreshTrees()
  if(j.state==='failed'){say('请求未发送：已保留草稿，请查看原因');r.title=payload.title;reconcile([j,...jobs.filter(x=>x.id!==j.id)]);save();return}
  r.title=payload.title
  if(r.draft.trim()===q){r.draft='';if(t===0&&typeof composerKit?.clearComposer==='function')composerKit.clearComposer(r.id)}
  removeSentAttachments(r,sentAttIds,sentFile);S.data[i]=Date.now()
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
   delete S.pins[i];delete deferred[i];close();await refreshState(true)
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
 const activeIds=usage(i).map(t=>t.id)
 let approvalStopped=0
 if(S.slots[i]&&(!ids.length||ids.length>=activeIds.length)){
  const res=await api('instances',{action:'cancel',id:S.slots[i]})
  approvalStopped=Number(res?.approvals)||0
  if(approvalStopped>0&&typeof harnessPoll==='function')await Promise.resolve(harnessPoll(true)).catch(()=>{})
 }else{
  await Promise.all(ids.map(id=>api('jobs/'+id+'/cancel',{})))
 }
 if(usage(i).length){
  deferred[i]=true;close();render()
  say(approvalStopped>0?`已同时停止 ${approvalStopped} 项待审批运行，相关任务结束后卸载`:'相关任务结束后卸载')
  return
 }
 await release(i)
 if(approvalStopped>0)say(`已卸载 ${services[i]?.name||''}，并同时停止了 ${approvalStopped} 项待审批运行`)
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
 window7('editConnection','编辑外部连接 · '+rawName(i),`<p>此模型由外部程序启动和管理。ModuHelm 只通过本机 HTTP 连接，不加载、不卸载，也不会结束该程序；离线时请先启动对应服务。</p><label>服务地址<input id="connBase" value="${esc(m.base||'')}" placeholder="http://127.0.0.1:端口/v1"></label><label>服务模型 ID<input id="connRemote" value="${esc(m.remote||'')}"></label><div class="row actions">${btn('winX','取消','','box')+btn('saveConnection:'+i,'保存连接','Save','primary')}</div>`,'editConnection-'+i)
}
async function saveConnection(i,w){
 try{
  const base=w.querySelector('#connBase').value.trim().replace(/\/+$/,''),remote=w.querySelector('#connRemote').value.trim()
  await api('models',{id:S.slots[i],base,remote});end7(w);await refreshState();say('已保存，正在重新探测服务')
 }catch(e){reportError(e)}
}
function connectInfo(i){
 const m=services[i]
 dialog('connectInfo','连接详情 · '+rawName(i),`<p><b>${esc(m.engine||'OpenAI 兼容 · 外部服务')}</b></p><p>${esc(m.serviceDetail||m.statusLabel||'')}</p><code class="modelPath">${esc(m.base||'')}</code><p>服务模型 ID：${esc(m.remote||'')} · 本次探测：${esc(m.serviceStatus||'未探测')}</p><p class="muted">${esc(m.engineNote||'')}</p>`)
}
function sendToTimeline(j,lane=0,at=seconds){
 const len=roundTime(j.result.duration_s||0)
 if(!len)return say('此音频缺少时长，请选择已完成的配音')
 pushEdit();insertClip({text:j.input.title||j.input.name||'配音',lane,len,job:j.id},at)
 if(!refs.timeline)utility('timeline')
 else{dock.getPanel('timeline')?.api.setActive();timeline(refs.timeline)}
 close();save()
}
function retryPayloadFor(target,extra={}){
 const body={...extra}
 if(target?.input?.kind==='chat'){
  const sid=target.input?.session
  const tree=sid?treeMap.get(sid):null
  body.expected=tree?.tip??''
  body.expectedAttempt=Number(target.attempt)||1
 }else if(target?.attempt!=null){
  body.expectedAttempt=Number(target.attempt)||1
 }
 return body
}
function handleRetryError(e){
 if(e?.status===409&&e?.code==='CONVERSATION_CHANGED'){
  say('对话或尝试次数已变化，已为你刷新最新状态')
  Promise.all([
   refreshTrees().catch(()=>false),
   api('jobs').then(reconcile).catch(()=>{}),
  ]).then(()=>render())
  return
 }
 reportError(e)
}
function desktopAct(a,raw,i,x,e){
 if(typeof pluginAct==='function'&&pluginAct(a,raw,i,x,e))return true
 if(typeof insightAct==='function'&&insightAct(a,raw,i,x,e))return true
 const w=x.closest('.win7,.nativeDialogHost')
 switch(a){
 case 'load':if(w?.dataset.win!=='dock')return false;initLoad(i,false,false,cur(),true);break
 case 'reconnect':refreshState().then(()=>say((services[i]?.online?'已连接 · ':'仍不可用 · ')+(services[i]?.serviceDetail||services[i]?.statusLabel||''))).catch(reportError);break
 case 'editConnection':editConnection(i);break
 case 'saveConnection':saveConnection(i,w);break
 case 'connectInfo':connectInfo(i);break
 case 'browseDir':api('picker',{folder:true}).then(r=>{if(r.path)get7(w,'endpoint').value=r.path});break
 case 'use':if(w?.dataset.win==='dock'&&!w.classList.contains('nativeDialogHost'))end7(w);return false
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
 case 'browseGGUF':api('picker',{gguf:true}).then(r=>{if(r.path)get7(w,'endpoint').value=r.path});break
 case 'register':register(w);break
 case 'effortMenu':openEffortMenu(raw,x);break
 case 'removeFile':{
  const r=cur(),list=uploads.get(r.id);hidePillPreview()
  if(!list){r.file='';render();break}
  const attId=x.dataset.attId
  const idx=attId?list.findIndex(v=>v.attId===attId):Number(x.dataset.index)
  if(idx>=0){
   const [removed]=list.splice(idx,1)
   if(removed?.attId&&typeof composerKit?.removeAttachment==='function')composerKit.removeAttachment(r.id,removed.attId)
  }
  r.file=list[0]?.name||'';if(!list.length)uploads.delete(r.id)
  if(modeOf(r)!==0)render()
  if(typeof syncComposeSendButton==='function')syncComposeSendButton(r.id)
  save();break
 }
 case 'stopStream':for(const j of jobs.filter(j=>j.input?.session===cur().id&&isActive(j)))api('jobs/'+j.id+'/cancel',{});render();break
 case 'toLatest':{const sc=refs[cur().id]?.querySelector('.scroll');if(sc){sc.followLatest=true;sc.scrollTop=sc.scrollHeight}updateToLatest(cur().id);break}
 case 'imgPreview':if(x.dataset.blob)fetchImage(x,'full').then(src=>openImageView(src,x.dataset.localPath||'')).catch(reportError);else openImageView(x.src,x.dataset.localPath||'');break
 case 'thinkToggle':{const d=x.closest('.thinking');if(!d)break;const open=!d.classList.contains('open');d.classList.toggle('open',open);x.setAttribute('aria-expanded',String(open));thinkState.set(d.dataset.think,{...(thinkState.get(d.dataset.think)||{}),manual:open});break}
 case 'cancelInst':cancelInstance(i);break
 case 'cancelJob':api('jobs/'+raw+'/cancel',{});break
 case 'retryJob':case 'queueJob':case 'forceJob':{
  const target=jobs.find(j=>j.id===raw)
  if(isJobSavePending(target)){say(target.storageError.message||'该作业终态尚未写入数据库，待写期间禁止重复执行');break}
  const extra=a==='retryJob'?{}:{policy:a==='queueJob'?'queue':'force'}
  api('jobs/'+raw+'/retry',retryPayloadFor(target,extra)).then(async j=>{
   reconcile([j,...jobs.filter(x=>x.id!==j.id)])
   if(target?.input?.kind==='chat')await refreshTrees().catch(()=>false)
   render()
   say(a==='queueJob'?'已加入排队，等待资源':a==='forceJob'?'已按用户选择尝试超预算加载':'已重新提交')
  }).catch(handleRetryError);break
 }
 case 'retryCpuJob':{
  const target=jobs.find(j=>j.id===raw)
  if(isJobSavePending(target)){say(target.storageError.message||'该作业终态尚未写入数据库，待写期间禁止重复执行');break}
  api('jobs/'+raw+'/retry',retryPayloadFor(target,{layers:0,ctx:2048,policy:'ask'})).then(async j=>{
   reconcile([j,...jobs.filter(x=>x.id!==j.id)])
   if(target?.input?.kind==='chat')await refreshTrees().catch(()=>false)
   render()
   say('已按纯 CPU 重试本次任务（不改变保存的加载配置）')
  }).catch(handleRetryError);break
 }
 case 'jobsLoadMore':loadJobSummaryPage(false);break
 case 'jobsRetrySummary':jobSummaryState.error='';S.jobSummaryError='';loadJobSummaryPage(!jobSummaryState.loaded);break
 case 'jobDetail':openJobDetailModal(raw);break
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

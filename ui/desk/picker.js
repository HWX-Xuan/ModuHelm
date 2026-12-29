let pickFilter='all',sortBy='recent',selected=0,selection=[],pickTimer,carry='',crossNext,unloadBack=false
const menuItems=[['star','固定到顶部','Pin'],['editInfo','编辑模型信息','PenLine'],['explore','在文件资源管理器中打开','FolderOpen'],['hf','在 Hugging Face 上打开','SquareArrowOutUpRight'],['removeModel','移除登记','Trash2'],['load','加载配置','Settings2'],['off','卸载模型','Unplug'],['voiceLock','锁定语音常驻','Pin'],['voicePolicy','切换语音驻留策略','Settings2'],['recycle','删除本地文件','Trash2']]
const alive=i=>ids().filter(n=>root(n)===root(i))
const defaultAction=a=>a!=='load'
const modelMenu=i=>menuItems.filter(([a])=>(!services[i]?.cloud||a==="star")&&(S.custom[a]??defaultAction(a))&&(a!=='removeModel'||services[i])&&(!['voiceLock','voicePolicy'].includes(a)||(['tts','asr'].includes(services[i]?.kind)&&services[i]?.voice?.supported))).map(([a,t,icon])=>{
 const m=services[i]
 if(a==='voiceLock')t=m.voice?.locked?'取消锁定常驻':'锁定语音常驻'
 if(a==='voicePolicy')t='逐模型语音驻留：'+({always:'始终驻留',idle:'空闲后卸载',task:'任务结束后卸载',auto:'自动'}[m.voice?.policy]||'自动')
 const disabled=(a==='off'&&!live[i]?.managed)||(a==='explore'&&!m?.path)||(a==='recycle'&&(!m?.path||m.source==='http'||m.online||m.apiBusy||usage(i).length))||(a==='hf'&&!catalog[i]?.[5])
 const html=btn(a+':'+i,a==='star'&&S.stars[i]?'取消置顶':t,icon,'mi '+(a==='recycle'?'red':''))
 return disabled?html.replace('<button','<button disabled'):html
}).join('')
function contextMenu(i,e){
if(!services[i])return
e.preventDefault();eventDoc=e.target.ownerDocument;dismissCtx()
let doc=e.target.ownerDocument,el=doc.createElement('div');el.className='modelMenu';el.innerHTML=modelMenu(i)
doc.body.append(el)
const z=doc===document?S.scale/100:1
el.style.left=Math.max(4,Math.min(e.clientX/z,doc.defaultView.innerWidth/z-el.offsetWidth-8))+'px'
el.style.top=Math.max(4,Math.min(e.clientY/z,doc.defaultView.innerHeight/z-el.offsetHeight-8))+'px'
}
function dismissCtx(){eventDoc.querySelector('.modelMenu')?.remove()}
function list(only=false){
clearTimeout(pickTimer);if(only)return dialog('loaded','运行实例',runtime(true),true)
pickFilter='all';selected=0;carry=String(eventDoc.getSelection()||'').slice(0,8000)
showPicker(`<div class="search find">${I('Search')}<input id="find" autocomplete="off" placeholder="搜索模型、别名、引擎、能力或格式…"></div><div class="between wrap"><div class="segments">${[['all','全部'],['fit','适用当前会话'],['on','已加载'],['stars','置顶']].map(([a,t])=>btn('pickFilter:'+a,t)).join('')}</div><select id="sort">${[['recent','最近使用'],['size','文件大小 ↓'],['date','添加时间 ↓']].map(([v,t])=>`<option value="${v}" ${v===sortBy?'selected':''}>${t}</option>`).join('')}</select></div><div id="choices"></div><div class="between wrap"><small>单击配置 · 双击按上次配置加载 · 右键管理</small>${btn('addModel','添加模型','Plus','box')}</div>`,true)
paintChoices();$('find').focus({preventScroll:true});locateQuick()
}
function paintChoices(){
const q=$('find').value.trim().toLowerCase()
selection=catalog.map((_,i)=>i).filter(i=>services[i]&&[services[i].quant,catalog[i].join(' '),S.metadata[i]?.tags||'',name(i),models[i][0],models[i][1],...models[i][2].map(t=>types[t])].join(' ').toLowerCase().includes(q)&&({all:true,fit:models[i][2].includes(S.mode),on:alive(i).length,stars:S.stars[i]})[pickFilter])
selection.sort((a,b)=>Number(!!S.stars[b])-Number(!!S.stars[a])||(sortBy==='size'?catalog[b][4]-catalog[a][4]:sortBy==='date'?b-a:(S.data[b]||0)-(S.data[a]||0)))
selected=Math.max(0,Math.min(selected,selection.length-1))
clearTimeout(pickTimer);pendingChoice=null
layer.querySelectorAll('[data-a^="pickFilter:"]').forEach(x=>x.classList.toggle('sel',x.dataset.a.endsWith(':'+pickFilter)))
$('choices').innerHTML=selection.map((i,n)=>{
const [repo,size,type,engine,disk,hf,caps]=catalog[i],run=alive(i)
return `<button class="choice ${n===selected?'highlight':''}" data-model="${i}" data-a="pick:${i}"><span>${S.stars[i]?I('Pin'):dot(run.length)}<b>${name(i)}</b>${chip(esc(modelStatus(i))+(run.length>1?' × '+run.length:''),run.length?'ok':'')}<small>${esc(repo)}${size?' · '+size:''}</small><small class="last7">最近使用　${recent7(i)}</small></span><span>${caps.split(' ').filter(Boolean).map(c=>{let [label,level]=c.split(':');return `<em class="cap lv${level}" title="${['未知','已验证示例','引擎声明，未验证','支持但未开启','不支持'][level]}">${esc(label)}</em>`}).join('')}</span><span>${esc(type)}<small>${esc(engine)}</small></span><span>${disk?disk.toFixed(2)+' GiB':'—'}<small>${models[i][2].map(t=>types[t]).join(' / ')}</small></span></button>`
}).join('')||'<p class="pad muted">没有符合条件的模型。可登记本地 GGUF 或本机服务。</p>'
}
function pick(i,fast=false){
 let id=alive(i).includes(mid())?mid():alive(i)[0]??i
 if(!models[i][2].includes(S.mode)&&sessions().length)return cross(id,fast)
 if(services[i]?.cloud)return choose(i)
 if(live[id]){if(alive(i).length>1)return list(true);S.data[i]=Date.now();return choose(id)}
 if(services[i]?.source==='http'){return say(services[i].serviceDetail||'外部服务不可达，请在模型坞点击重新连接或编辑连接')}
 initLoad(id,false,fast)
}
function cross(i,fast=false){
crossNext={i,fast}
dialog('cross','切换到新会话？',`<div class="alert">${name(i)} 不适用于当前的${types[S.mode]}会话。将新建独立会话，原会话和正在运行的任务都会保留。</div><select id="crossMode">${models[i][2].map(t=>`<option value="${t}">${types[t]}</option>`).join('')}</select>${carry?'<label class="row"><input type="checkbox" id="carry">仅带入选中文字</label>':''}<div class="row actions">${btn('close','取消','','box')+btn('crossGo','确认新建','ArrowRight','primary')}</div>`)
}

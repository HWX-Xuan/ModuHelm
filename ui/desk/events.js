function mirror(el){
for(const k of panels('params')){
const target=refs[k].querySelector('[data-pref="'+el.dataset.pref+'"]')
if(!target||target===el)continue
target.value=el.value
 if(el.type==='range'){target.closest('.field').querySelector('.num').textContent=el.value;const ni=target.closest('.field').querySelector('.numInput');if(ni)ni.value=el.value}
}
}
function act(a,raw,i,x,e){
const k=x?.closest('[data-panel]')?.dataset.panel,d=draftLoad
if(popup==='commands'&&a!=='commandSearch')close()
if(x?.closest('.modelMenu'))dismissCtx()
switch(a){
case 'pickFilter':pickFilter=raw;selected=0;paintChoices();break
case 'use':models[i][2].includes(S.mode)?choose(i):cross(i);break
case 'crossGo':{if(S.lock){say('先解锁布局');break}const {i,fast}=crossNext,text=$('carry').checked?carry:'';const targetMode=+$('crossMode').value;end7(x.closest('.win7'));openMode(targetMode);cur().draft=text;cur().model=i;render();if(!live[i])initLoad(i,false,fast);break}
case 'commands':commands();break
case 'scale':setScale(i);break
case 'full':close();(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>say('请使用浏览器全屏'));break
case 'zen':toggleZen();break
case 'news':dialog('news','通知与事件',S.memo.slice().reverse().map(t=>'<p class="item">'+esc(t)+'</p>').join('')||'<p>暂无通知</p>');break
case 'duplicate':duplicate(raw);break
case 'out':pop(raw);break
case 'record':go(raw,k,e.shiftKey?'right':e.ctrlKey?'within':'auto');break
case 'ftsJump':jumpToFtsHit(raw,k);break
case 'rowmenu':rowmenu(raw,k,x);break
case 'filterRows':rowFilters(k,x);break
case 'meta':{const [op,id]=raw.split('|');close();setRowMeta(id,op).catch(reportError);break}
case 'removeConversation':deleteRowConfirm(raw,x).catch(reportError);break
case 'openWorkspace':openWorkspace(raw).catch(reportError);break
case 'sortRows':{const [field,v,key]=raw.split('|');S.rowFilters??={};(S.rowFilters[key]??={})[field]=v;close();sidebar();save();break}
case 'go':{const [id,p,h]=raw.split('|');if(h==='right'&&dock.getPanel(id)&&!S.lock){close();dock.getPanel(id).api.moveTo({group:dock.getPanel(focusId)?.group,position:'right'})}else if(h==='out'&&dock.getPanel(id)){close();pop(id)}else go(id,p,h);break}
case 'historyType':S.filters[k]=i;save();sidebar();break
case 'ptab':S.tabKind[k]=i;save();params();break
case 'configure':initLoad(entry(raw).model,false,false,entry(raw),true);break
case 'instanceConf':initLoad(i,false,false,cur(),true);break
case 'batch':dialog('batch','批量卸载',ids().filter(n=>live[n].managed).map(n=>`<label class="row item"><input type="checkbox" class="batch" value="${n}" ${usage(n).length||S.pins[n]?'':'checked'}>${name(n)} ${S.pins[n]?' · 常驻锁定':''} ${usage(n).map(j=>' · '+esc(j.label)).join('')}</label>`).join('')+btn('batchGo','确认卸载选中实例并取消相关任务','','danger'));break
case 'batchGo':{const ns=[...x.closest('.win7').querySelectorAll('.batch:checked')].map(x=>+x.value);if(ns.length)ns.forEach(n=>cancelThenUnload(n,usage(n).map(t=>t.id)));else say('请先选中实例');break}
case 'star':S.stars[root(i)]=!S.stars[root(i)];save();if(popup==='models')paintChoices();else say('已更新置顶');break
case 'explore':api('reveal',{id:S.slots[i]}).catch(reportError);break
 case 'voiceLoad':voiceLoadStart(i);break
 case 'voiceUnload':eject(i,x.closest('.session'));break
case 'voiceLock':api('models',{id:S.slots[i],locked:!(services[i].voice?.locked)}).then(refreshState).catch(reportError);break
case 'voicePolicy':{const cur=services[i].voice?.policy||'auto',order=['auto','always','idle','task'],next=order[(order.indexOf(cur)+1)%order.length],label={auto:'自动',always:'始终驻留',idle:'空闲后卸载',task:'任务结束后卸载'};api('models',{id:S.slots[i],voicePolicy:next==='auto'?'inherit':next}).then(refreshState).then(()=>say('逐模型语音驻留：'+label[next])).catch(reportError);break}
case 'apPlay':toggleAudioPlayer(raw);break
case 'hf':{let slug=catalog[root(i)][5];if(!slug)say('未关联 Hugging Face 仓库');else if(S.ui.openHF)window.open('https://huggingface.co/'+slug,'_blank','noopener,noreferrer');else dialog('link','打开外部网站',`<p>将访问 Hugging Face。不会自动下载权重。</p><a target="_blank" rel="noopener noreferrer" class="blue" href="https://huggingface.co/${slug}">访问 ${slug} ↗</a><label class="row"><input type="checkbox" data-ui="openHF">以后直接打开 Hugging Face</label>`);break}
case 'removeModel':dialog('removeModel','移除模型登记？',`<p>${name(i)} · 保留磁盘上的文件与历史会话。</p>${live[i]?.managed?btn('loaded','先卸载实例','','box'):btn('hide:'+i,'确认移除登记','','danger')}`);break
 case 'hide':forgetModel(i,x);break
case 'addModel':addModel();break
case 'default':d.opts[raw]=schema[raw][1];if(raw==='layers')d.profile=0;{let y=form7().querySelector('.loadBody').scrollTop;config();form7().querySelector('.loadBody').scrollTop=y}break
case 'expandBudget':expandBudget=!expandBudget;refreshBudget();break
case 'setprofile':d.profile=i;if('layers' in d.opts)d.opts.layers=[99,16,0][i];rawError='';config();break
case 'toggleCode':if(!rawError){codeMode=!codeMode;config()}break
case 'pending':if(checkDraft()){end7(boxLoad);S.pending[d.id]=packed(d);save();close();params();say('已保存到下一次加载')}break
case 'discard':end7(boxLoad);delete S.pending[d.id];save();close();params();break
case 'reloadGo':d.approved=true;proceed();break
 case 'lib':if(entry(k))toggleSessionTool(k,'library');else utility('library',true);break
default:return false
}return true
}
let dragged
function endDrag(){
dragged=null
for(const d of [document,...[...detached.values()].map(x=>x.w.document)]){
d?.querySelector('.dragChoices')?.remove()
d?.querySelectorAll('.dropHere').forEach(x=>x.classList.remove('dropHere'))
}
}
function bindV4(doc){
doc.addEventListener('contextmenu',e=>{
 const lf=e.target.closest('[data-local-file]')
 if(lf&&typeof openLocalFileMenu==='function'){e.preventDefault();e.stopPropagation();openLocalFileMenu(lf.dataset.localFile,e);return}
 let row=e.target.closest('[data-model]'),r=e.target.closest('.record')
 if(row)contextMenu(+row.dataset.model,e)
 if(r){e.preventDefault();rowmenu(r.dataset.id,r.closest('[data-panel]').dataset.panel)}
})
doc.addEventListener('pointerdown',e=>{if(!e.target.closest('.modelMenu'))doc.querySelector('.modelMenu')?.remove()},true)
doc.addEventListener('dragstart',e=>{
let row=e.target.closest('.record'),bar=e.target.closest('.strip')
if(!row&&!bar)return
dragged=bar?'monitor':row.dataset.id;e.dataTransfer.setData('text/plain',dragged);e.stopPropagation()
if(row){
const zone=doc.createElement('div');zone.className='dragChoices'
zone.innerHTML=(dock.getPanel(dragged)?[['out','独立窗口']]:[['within','新标签'],['right','右侧分屏'],['out','独立窗口']]).map(([v,t])=>'<span data-drop="'+v+'">'+t+'</span>').join('')
doc.body.append(zone)
}
},true)
doc.addEventListener('dragover',e=>{let dest=e.target.closest('.session,[data-drop]');if(dragged&&dest){e.preventDefault();e.stopPropagation();dest.classList.add('dropHere')}},true)
doc.addEventListener('dragleave',e=>e.target.closest('.session,[data-drop]')?.classList.remove('dropHere'))
doc.addEventListener('dragend',endDrag,true)
doc.addEventListener('drop',e=>{
const action=e.target.closest('[data-drop]')?.dataset.drop
if(action&&dragged){
e.preventDefault();e.stopPropagation()
const id=dragged;endDrag()
if(action==='out'&&dock.getPanel(id))pop(id)
else go(id,null,action)
return
}
let dest=e.target.closest('.session');if(!dragged||!dest)return
e.preventDefault();e.stopPropagation();dest.classList.remove('dropHere')
let ref=dock.getPanel(dest.dataset.panel),rect=dest.getBoundingClientRect(),pos=(e.clientX-rect.x)/rect.width,dir=pos<.24?'left':pos>.76?'right':e.clientY>rect.bottom-100?'below':'within'
if(dragged==='monitor'){if(refs.monitor)duplicate('monitor',dir==='within'?'below':dir,ref);else utility('monitor')}else go(dragged,null,dir,ref)
endDrag()
},true)
doc.addEventListener('input',e=>{
 if(e.target.matches('.traceFind input')){filterTrace(e.target);return}
const x=e.target,z=x.dataset,d=draftLoad
if(z.query){queries[z.query]=x.value;records(z.query);scheduleFtsSearch(z.query)}
if(x.id==='find'){selected=0;paintChoices()}

if(x.id==='cmd')layer.querySelectorAll('.cmd').forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(x.value.toLowerCase()))
if(x.id==='optionSearch')form7().querySelectorAll('.opt').forEach(b=>b.hidden=!(b.textContent+b.dataset.key).toLowerCase().includes(x.value.toLowerCase()))
if(z.opt){
const key=z.opt;d.opts[key]=x.type==='checkbox'?x.checked:typeof schema[key][1]==='number'?x.valueAsNumber:x.value
form7().querySelectorAll('[data-opt="'+key+'"]').forEach(b=>{if(b!==x)b.value=x.value})
if(key==='layers')syncProfile()
refreshBudget()
}
if(x.id==='json'){
try{let o=JSON.parse(x.value);if(Object.keys(o).sort().join()!==keysFor(d.id).sort().join()||Object.entries(o).some(([k,v])=>typeof v!==typeof schema[k][1]))throw Error()
d.opts=o;rawError='';syncProfile()}catch{rawError='JSON 格式、键名或类型有误，请检查'}
refreshBudget()
}
function syncProfile(){if('layers' in d.opts){d.profile=d.opts.layers===0?2:d.opts.layers===99?0:1;form7().querySelectorAll('.profiles button').forEach((b,i)=>b.classList.toggle('sel',i===d.profile))}}
})
doc.addEventListener('change',e=>{
let x=e.target,z=x.dataset,d=draftLoad
 if(z.binding){
 S.bindings[z.binding]=x.value;if(S.owners[z.binding]&&S.owners[z.binding]!==x.value)delete S.owners[z.binding];params();if(kind(z.binding)==='library')sidebar();renderInsights();refreshTitles()}

if(z.option){S[z.option]=x.checked;setScale()}
if(z.custom)S.custom[z.custom]=x.checked
 if(z.tool){S.opts[z.tool]=x.checked;params()}
 if(z.preset&&x.value!==''){
  const p=S.profiles[+x.value],m=services[entry(z.preset)?.model]
  if(p.target&&Object.keys(p.userPreset||{}).length){
   if(!m||pcKey('',pcTarget(m))!==pcKey('',p.target))return say('此预设包含其他目标的参数，请先切换模型')
   ;(S.scopedPresets??={})[pcKey(z.preset,p.target)]={...p.userPreset}
  }
  for(let [a,v] of p.opts)S.opts[z.preset+a]=v
  save();params()
 }
 if(z.ctxCustomKey){const box=x.closest('[data-ctx-custom]');if(box)ctxCustomToggle(z.ctxCustomKey,x.checked,box)}
if(z.device){d[z.device]=x.value;refreshBudget()}
if(x.id==='sort'){sortBy=x.value;paintChoices()}
if(x.id==='advanced'){advanced=x.checked;codeMode=false;rawError='';config()}
if(x.id==='keep')d.keep=x.checked
save()
})
doc.addEventListener('keydown',e=>{
if(e.isComposing)return
eventDoc=doc
if(e.key==='Escape'&&doc.querySelector('.modelMenu')){dismissCtx();e.stopImmediatePropagation();return}
if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='p'){e.preventDefault();commands()}
if(e.ctrlKey&&['+','=','-','0'].includes(e.key)){e.preventDefault();setScale(e.key==='0'?0:e.key==='-'?-1:1)}
if(popup==='models'&&['ArrowUp','ArrowDown','Enter'].includes(e.key)&&e.target.tagName!=='SELECT'){
e.preventDefault();if(e.key==='Enter'){if(selection.length)pick(selection[selected],e.ctrlKey);return}
selected+=e.key==='ArrowUp'?-1:1;paintChoices();layer.querySelector('.highlight')?.scrollIntoView({block:'nearest'})
}else if(current7?.dataset.local==='load'&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();proceed()}
else if(popup==='commands'&&e.key==='Enter')layer.querySelector('.cmd:not([hidden])')?.click()
})
doc.addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();setScale(e.deltaY>0?-1:1)}},{passive:false})
}

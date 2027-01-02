const hoverFrames=new Map()
let zen=null,settingsTab=0,launch=null
const uiDefaults={shortcuts:true,command:'完整',theme:'深灰',language:'简体中文',logs:true,recognize:true,detectFormat:true,allowTools:true,toolDefs:'',showThinking:true,fold:true,retention:'30',updates:false,notifyDone:true,notifyApproval:true}
S.ui={...uiDefaults,...S.ui}
const topAction=a=>node('top').querySelector('[data-a="'+a+'"]')
function cleanupTransient(){
 layer?.classList.remove('floatLayer')
 if(refs.peek){
  watchChart.unobserve(refs.peek);freeze.delete('peek');editPerf.delete('peek');hoverPerf.delete('peek');hoverFrames.delete('peek');delete refs.peek
 }
}
function routeSurface(id,title,html){
 if(['tasks','news','loaded'].includes(id)){
  const target=id==='tasks'?node('foot').querySelector('[data-a=tasks]'):id==='news'?node('foot').querySelector('[data-a=news]'):topAction('loaded')
  return dropdown(id,target,`<div class="between quickTitle"><b>${title}</b>${ico('close','X','收起')}</div>${html}`,title)
 }
 return false
}
function localDialog(id,title,body){
 const host=refs[focusId]
 if(!host)return dialog(id,title,body)
 const doc=host.ownerDocument,safeTitle=String(title??'')
 host.querySelector('.localMask')?.remove()
 const mask=doc.createElement('div')
 mask.className='localMask'
 mask.dataset.local=id
 mask.innerHTML=`<section role="dialog"><div class="between"><b></b>${ico('close','X','关闭')}</div>${body}</section>`
 mask.querySelector('section').setAttribute('aria-label',safeTitle)
 mask.querySelector('b').textContent=safeTitle
 host.append(mask)
 const input=mask.querySelector('#newtitle')
 if(input){input.focus();input.select()}
}
function exitZen(){
 if(!zen)return
 const {parent,host,frame}=zen
 parent.append(host);frame.remove();zen=null
 document.body.classList.remove('focus6')
}
function toggleZen(){
 close()
 if(zen)return exitZen()
 let id=focusId
 if(!refs[id]||detached.has(id))id=sessions().find(p=>!detached.has(p.id))?.id||dock.activePanel?.id
 const host=refs[id]
 if(!host||detached.has(id))return say('请先选择主窗口内的面板')
 const frame=document.createElement('section')
 frame.id='focusFrame'
 frame.innerHTML=`<div class="between"><strong>${esc(title(id))}</strong>${btn('zen','退出专注　Esc','Minimize','box mini')}</div>`
 zen={parent:host.parentNode,host,frame}
 document.body.append(frame);frame.append(host)
 document.body.classList.add('focus6')
}
function commandButton(){
 const v=S.ui.command
 return v==='隐藏'?'':v==='图标'?ico('commands','Search','搜索命令'):'<button class="command6" data-a="commands" title="搜索命令 · 右键自定义">'+I('Search')+'<span>搜索命令</span><kbd>Ctrl P</kbd></button>'
}
function openCommands(items){
 const anchor=topAction('commands')||topAction('newpane')
 const html=`<div class="between"><b>命令</b>${ico('commandSearch','Search','展开或收起搜索')}</div><input id="cmd" placeholder="搜索命令…" hidden>${items.map(([a,t,i])=>btn(a,t,i,'cmd')).join('')}<small id="cmdEmpty" hidden>无匹配的命令</small>`
 dropdown('commands',anchor,html,'命令');if(S.ui.command==='完整'){$('cmd').hidden=false;$('cmd').focus()}
}
function peekHeader(){
 return `<b>资源详情</b><button class="mini box" data-a="peekStyle">${I(styleIcon[prefs('peek').style])}${styleNames[prefs('peek').style]}${I('ChevronDown')}</button>`
}
function showPeek(){
 if(!dropdown('hardware',node('foot').querySelector('.strip'),'<div class="module monitor" data-panel="peek"></div>','资源详情'))return
 refs.peek=layer.querySelector('.monitor')
 renderPerformance('peek');locateQuick()
}
const formats={monitor:Object.values(styleNames),library:['标准','紧凑','摘要'],jobs:['卡片','紧凑列表']}
function tabStyleButton(id){
 return formats[kind(id)]?ico('styles:'+id,'PanelsTopLeft','切换显示样式'):''
}
function decorateTabs(){
 for(const tab of node('dock').querySelectorAll('.dv-tab[data-tab-panel-id]')){
  const id=tab.dataset.tabPanelId
  if(!formats[kind(id)]||tab.querySelector('.formatBtn'))continue
  const x=tab.querySelector('.dv-default-tab-action')
  if(!x)continue
  const b=document.createElement('button')
  b.dataset.a='styles:'+id;b.className='formatBtn';b.title='切换显示样式';b.setAttribute('aria-label',b.title)
  b.innerHTML=I('PanelsTopLeft')
  for(const t of ['pointerdown','mousedown','dblclick'])b.addEventListener(t,e=>e.stopPropagation())
  b.onclick=e=>{e.stopPropagation();eventDoc=document;showStyles(id,b)}
  x.before(b)
 }
}
function decorateChild(id,doc){
 doc.querySelector('.child .titlebar>div').insertAdjacentHTML('afterbegin',tabStyleButton(id))
 applyLook(doc)
}
function showStyles(id,x){
 if(quickAnchor===x)return close()
 const type=kind(id),state=S.presentation[id]||{}
 const pos=type==='monitor'?Object.keys(styleNames).indexOf(prefs(id).style):type==='library'?state.form||0:+!!state.dense
 const body=formats[type].map((label,n)=>btn('setStyle:'+id+'|'+n,label,n===pos?'Check':type==='monitor'?Object.values(styleIcon)[n]:'Rows3',pos===n?'sel':'')).join('')
 dropdown('styleMenu',x,body,'显示样式')
}
function sixAct(a,raw,i,x,e){
 launch=x
 const mask=x.closest('.localMask')
 if(mask&&!mask.classList.contains('sheet7')){
  if(a==='close'){mask.remove();return true}
  if(['renameOk','stop','defer','release'].includes(a))mask.remove()
 }
 if(a==='styles'){showStyles(raw,x);return true}
 if(a==='setStyle'){
  const [id,num]=raw.split('|'),type=kind(id)
  close();const state=S.presentation[id]??={}
  if(type==='monitor'){state.style=Object.keys(styleNames)[num];renderPerformance(id)}
  if(type==='library'){state.form=+num;sidebar()}
  if(type==='jobs'){state.dense=!!+num;chrome()}
  save();track();return true
 }
 if(a==='peekStyle'){peekOptions7(x);return true}
 if(a==='dockPeek'){
  const style=structuredClone(prefs('peek'));close()
  if(!panels('monitor').length)S.presentation.monitor=style
  openPerformance();return true
 }
 if(a==='hardware'&&x.matches('.strip')){if(quickAnchor===x)close();else showPeek();return true}
 if(a==='commandSearch'){
  const q=$('cmd');q.hidden=!q.hidden;q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));if(!q.hidden)q.focus()
  return true
 }
 if(a==='cmdPref'){S.ui.command=raw;save();close();chrome();return true}
 if(a==='settingTab'){settingsQuery='';if(settingsTab===i&&winMap.has("settings")){front7(winMap.get("settings"));settings(true);return true;}settingsTab=i;settings(true);return true}
 if(a==='clearLogs'){S.memo=[];save();settings(true);return true}
 if(a==='settings'&&!winMap.has('settings')){settingsTab=x.closest('.perfSettings')?3:0}
 if(zen&&['lib','right','newpane','out','duplicate','utility','crossGo','compareTarget','go'].includes(a))exitZen()
 return false
}
function bindSix(doc){
 doc.addEventListener('contextmenu',e=>{
  const t=e.target.closest('[data-a=commands],#top .brand')
  if(!t)return
  e.preventDefault()
  dropdown('commandPrefs',t,`<b>命令入口</b>${['完整','图标','隐藏'].map(v=>btn('cmdPref:'+v,v,v===S.ui.command?'Check':'Command')).join('')}<small>右键品牌区可恢复</small>`,'命令入口')
 })
 doc.addEventListener('input',e=>{
  if(e.target.id==='probe')$('probeResult').textContent=suggested(e.target.value)
  if(e.target.matches('[data-ui=toolSchema]')){
    try{const o=JSON.parse(e.target.value);if(!o||typeof o!=='object'||Array.isArray(o))throw Error()
    S.ui.toolSchema=e.target.value;save();$('schemaStatus').textContent='已保存工具定义'}
    catch{$('schemaStatus').textContent='JSON 对象无效，保留上次有效定义'}
  }
  if(e.target.id==='cmd')queueMicrotask(()=>{$('cmdEmpty').hidden=!!layer.querySelector('.cmd:not([hidden])')})
  if(e.target.matches('[data-ui=toolDefs]')){S.ui.toolDefs=e.target.value;save()}
 })
 doc.addEventListener('change',e=>{
  const el=e.target,k=el.dataset.ui;if(!k||k==='toolSchema')return
  S.ui[k]=el.type==='checkbox'?el.checked:el.value
  save();applyLook();if(k==='command')topbar()
  if(['showThinking','fold'].includes(k))render()
  if(['allowTools','toolDefs'].includes(k))params()
 })
 doc.addEventListener('keydown',e=>{
  if(e.isComposing)return
  if(popup==='commands'&&$('cmd').hidden&&e.key.length===1&&!e.altKey&&!e.metaKey&&!e.ctrlKey){$('cmd').hidden=false;$('cmd').focus()}
  if(e.key==='Enter'&&e.target.id==='newtitle'){e.preventDefault();e.target.closest('.localMask').querySelector('[data-a=renameOk]').click()}
  if(e.key!=='Escape'||popup||doc.querySelector('.modelMenu'))return
  const mask=e.target.closest('.localMask')||refs[focusId]?.querySelector('.localMask')
  if(mask){mask.remove();e.stopImmediatePropagation()}
  else if(zen){exitZen();e.stopImmediatePropagation()}
 },true)
 doc.addEventListener('click',e=>{if(e.target.matches('.localMask:not(.sheet7)'))e.target.remove()})
}
let lastOverflowTrigger=null
function positionDockOverflowPopover(){
 const pop=document.querySelector('.dv-tabs-overflow-container')
 if(!pop||!pop.parentElement)return
 const wrapper=pop.parentElement
 const trigger=(lastOverflowTrigger&&lastOverflowTrigger.isConnected&&lastOverflowTrigger.offsetParent)?lastOverflowTrigger:(document.querySelector('#dock .dv-active-group .dv-tabs-overflow-dropdown-default')||[...document.querySelectorAll('#dock .dv-tabs-overflow-dropdown-default')].find(el=>el.offsetParent)||document.querySelector('.dv-tabs-overflow-dropdown-default'))
 const header=trigger?.closest('.dv-tabs-and-actions-container')||document.querySelector('#dock .dv-tabs-and-actions-container')
 const host=wrapper.offsetParent||wrapper.parentElement
 if(!header||!host)return
 // Clear Dockview's own Se() translate transform so our right-edge alignment never double-shifts.
 wrapper.style.transform='none'
 const z=S.scale/100||1
 const hRect=header.getBoundingClientRect(),hostRect=host.getBoundingClientRect()
 const tRect=trigger?trigger.getBoundingClientRect():hRect
 const top=Math.round((Math.max(hRect.bottom,tRect.bottom)-hostRect.top)/z)+4
 wrapper.style.top=top+'px'
 if(trigger){
  const popRect=pop.getBoundingClientRect()
  const popW=Math.round((popRect.width>0?popRect.width/z:pop.offsetWidth)||210)
  const vw=innerWidth/z
  const minLeft=Math.round((8-hostRect.left)/z)
  const maxLeft=Math.round((vw*z-hostRect.left)/z)-popW-8
  let left=Math.round((tRect.right-hostRect.left)/z)-popW
  left=Math.max(minLeft,Math.min(maxLeft,left))
  wrapper.style.left=left+'px'
 }
}
function initSix(){
 applyLook()
 if(nativeChild)return
 document.addEventListener('pointerdown',e=>{
  const trig=e.target?.closest?.('.dv-tabs-overflow-dropdown-default')
  if(trig)lastOverflowTrigger=trig
 },true)
 const scheduleOverflowAlign=()=>{
  if(!document.querySelector('.dv-tabs-overflow-container'))return
  requestAnimationFrame(()=>{
   positionDockOverflowPopover()
   requestAnimationFrame(positionDockOverflowPopover)
  })
 }
 const watcher=new MutationObserver(()=>{decorateTabs();scheduleOverflowAlign()})
 watcher.observe(node('dock'),{childList:true,subtree:true})
 decorateTabs()
}

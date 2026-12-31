const winMap=new Map(),prefSizes={sessionMemory:[504,570],settings:[822,570],feedback:[452,412],guide:[500,475],editInfo:[518,568],addModel:[515,504],saveView:[428,274],batch:[510,352],load:[684,505],busy:[488,319],cross:[454,278],removeModel:[438,218],link:[400,243],recycle:[620,640],paramcenter:[720,650],plugins:[1040,680],extPreview:[540,510],extPreviewErr:[560,420],extProposal:[540,460],extCreator:[580,500],extLocalDir:[540,260],extJsonImport:[580,440]}
S.windows??={};S.metadata??={}
S.pins7??={}
const pinNames7={settings:'设置',guide:'使用指南',feedback:'反馈',dock:'模型坞',plugins:'扩展中心',voices:'音色库',synth:'多角色配音与混音',asr:'转写与质检',jobs:'任务详情',bench:'性能测试'}
const pinIcons7={settings:'Settings2',guide:'CircleHelp',feedback:'MessageSquareText',dock:'Boxes',plugins:'Puzzle',voices:'MicVocal',synth:'AudioLines',asr:'FileAudio',jobs:'ListChecks',bench:'Activity'}
const pinOk7=id=>Object.hasOwn(pinNames7,id)
function togglePin7(id){if(!pinOk7(id))return;S.pins7[id]=!S.pins7[id];if(!S.pins7[id])delete S.pins7[id];save();drawPins7();say(S.pins7[id]?'已固定到任务栏 · '+pinNames7[id]:'已取消固定 · '+pinNames7[id])}
function openPin7(id){if(id==='settings')settings();else if(id==='guide')guide();else if(id==='feedback')feedback();else if(Object.hasOwn(tools022,id))openTool(id)}
function drawPins7(){const box=node('pins7');if(!box)return;box.innerHTML=Object.keys(S.pins7).filter(pinOk7).map(id=>{const w=winMap.get(id),live=w&&!w.hidden;return btn('pinOpen:'+id,'',pinIcons7[id]||'Pin','mini pinnedWin'+(live?' sel':' pinnedGray'),(live?'切换到':'打开')+pinNames7[id])}).join('')}
let current7=null,boxLoad=null,lastPoint=null,switchIndex=-1
const zoom7=d=>d===document?S.scale/100:1
const form7=()=>boxLoad||layer
const get7=(x,id)=>x?.querySelector('#'+id)
const reduce7=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches}catch{return false}}
function enter7(w){if(!w||!S.motion||reduce7())return;w.classList.remove('rc2In');void w.offsetWidth;w.classList.add('rc2In');clearTimeout(w._rc2In);w._rc2In=setTimeout(()=>w.classList.remove('rc2In'),190)}
function ghost7(w){if(!w||!S.motion||reduce7())return;try{const r=w.getBoundingClientRect();if(r.width<2||r.height<2)return;const doc=w.ownerDocument,g=w.cloneNode(true);g.classList.remove('win7','modal','prefWindow','dock7');g.classList.add('rc2Ghost');g.removeAttribute('data-win');g.setAttribute('aria-hidden','true');g.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));g.querySelectorAll('input,textarea,select,button').forEach(e=>{e.tabIndex=-1;e.disabled=true});g.style.cssText+=`position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;z-index:9800;pointer-events:none;transform-origin:center`;doc.body.append(g);const a=g.animate([{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.975)'}],{duration:140,easing:'ease-out'});const rm=()=>g.remove();a.onfinish=rm;setTimeout(rm,220)}catch{}}
function front7(w){
 if(w.hidden){w.hidden=false;tray7();drawPins7();layout7(w);enter7(w)}
 const order=[...winMap.values()].filter(v=>v!==w).sort((a,b)=>a.style.zIndex-b.style.zIndex)
 order.concat(w).forEach((v,i)=>v.style.zIndex=9600+i)
}
function layout7(w){
 const z=zoom7(w.ownerDocument),screen=w.ownerDocument.defaultView
 if(!screen||!w.isConnected)return
 const X=screen.innerWidth/z,Y=screen.innerHeight/z,low=screen===window?40:6
 const {x,y,width,height}=w.rect7
 const docked=w.classList.contains('dock7')
 const W=Math.min(docked?Math.max(270,Math.min(X-12,X*.42)):X-12,Math.max(Math.min(308,X-12),width)),H=Math.min(Y-low-6,Math.max(155,height))
 Object.assign(w.style,{width:W+'px',height:(docked?Math.max(90,Y-low-46):H)+'px',left:(docked?X-W:Math.min(X-W-6,Math.max(6,x)))+'px',top:(docked?46:Math.max(6,Math.min(Y-low-H,y)))+'px'})
 if(docked){node('dock').style.width='calc(100% - '+W+'px)';requestAnimationFrame(()=>dock.layout(node('dock').clientWidth,node('dock').clientHeight))}
}
function dock7(w,on){
 if(on&&innerWidth/(S.scale/100)<670)return say('窗口较窄，请先放大应用窗口或减小缩放比例')
 if(on)for(const other of winMap.values())if(other!==w&&other.classList.contains('dock7'))dock7(other,false)
 w.classList.toggle('dock7',on)
 const b=w.querySelector('[data-a=winDock]')
 if(b){b.title=on?'恢复浮动':'靠右停靠';b.setAttribute('aria-label',b.title);b.classList.toggle('sel',on)}
 if(!on)node('dock').style.width=''
 layout7(w)
}
function tray7(){
 const t=node('tray7');if(!t)return
 const items=[...winMap].filter(([,w])=>w.hidden)
 t.innerHTML=items.length?`<span class="trayItems">${items.map(([id,w])=>btn('restore7:'+id,esc(w.querySelector('h2').textContent),'AppWindow','mini box')).join('')}</span>`+btn('trayMore','更多 '+items.length,'Ellipsis','mini box','还原最小化的窗口'):''
 t.hidden=!t.childElementCount
}
function minimize7(w){
 if(w.classList.contains('dock7'))dock7(w,false)
 ghost7(w);w.hidden=true;tray7();drawPins7()
}
function end7(w){
 if(!w)return
 ghost7(w)
 disposeTools(w)
 if(w.classList.contains('dock7'))dock7(w,false)
 if(w.dataset.win){winMap.delete(w.dataset.win);tray7()}
 if(w===boxLoad)boxLoad=null
 if(w===current7)current7=null
 w.remove();drawPins7()
 if(w.returnToPermission)refs[w.returnToPermission]?.querySelector('.harnessPermBtn')?.focus({preventScroll:true})
}
function window7(id,title,html,key=id,replace=false){
 const old=winMap.get(key)
 if(old){
  front7(old)
  if(replace){old.querySelector('.inside').innerHTML=html;old.querySelector('h2').innerHTML=title}
  return old
 }
 const doc=eventDoc.defaultView&&!eventDoc.defaultView.closed?eventDoc:document
 const w=doc.createElement('section')
 w.dataset.win=key;w.dataset.kind=id;w.tabIndex=-1;w.setAttribute('role','dialog');w.setAttribute('aria-label',title)
 w.className='win7 modal'+(id==='settings'?' prefWindow':'')
 w.innerHTML=`<div class="titlebar between"><h2>${title}</h2><div class="row">${doc===document&&['guide','settings','sessionMemory','addModel','editInfo','feedback',...Object.keys(tools022)].includes(id)?ico('winDock','PanelRight','靠右停靠'):''}${ico('winMin','Minus','最小化到底栏')+ico('winX','X','关闭')}</div></div><div class="inside stack">${html}</div><i class="grip7" title="拖动调整大小"></i>`
 winMap.set(key,w);doc.body.append(w)
 drawPins7()
 enter7(w)
 const [width,height]=prefSizes[id]||[448,300],o=(winMap.size-1)*32,z=zoom7(doc),dw=doc.defaultView
 w.rect7={width,height,x:(dw.innerWidth/z-width)/2+o,y:(dw.innerHeight/z-height)/2+o-16,...S.windows[key]}
 if(['feedback','link','cross','busy','removeModel','saveView'].includes(id)&&lastPoint&&!S.windows[key])Object.assign(w.rect7,{x:lastPoint.x/z+14,y:lastPoint.y/z+10})
 layout7(w);front7(w)
 w.addEventListener('pointerdown',e=>{
  front7(w)
  const resize=e.target.matches('.grip7')
  if(e.button!==0||(!resize&&(!e.target.closest('.titlebar')||e.target.closest('button')||w.classList.contains('dock7'))))return
  e.preventDefault()
  const r=w.getBoundingClientRect(),z=zoom7(doc)
  w.setPointerCapture(e.pointerId)
  w.onpointermove=m=>{
   const dx=m.clientX-e.clientX,dy=m.clientY-e.clientY
   Object.assign(w.rect7,resize?{width:Math.max(308,(r.width+(w.classList.contains('dock7')?-dx:dx))/z),height:w.classList.contains('dock7')?w.rect7.height:Math.max(155,(r.height+dy)/z)}:{x:(r.left+dx)/z,y:(r.top+dy)/z})
   layout7(w)
  }
  w.onlostpointercapture=()=>{w.onpointermove=w.onlostpointercapture=null
   if(!w.classList.contains('dock7'))w.rect7={x:w.offsetLeft,y:w.offsetTop,width:w.offsetWidth,height:w.offsetHeight}
   S.windows[key]={...w.rect7};save()
  }
 },true)
 return w
}
function useForm7(w){
 if(!w?.load7)return
 boxLoad=w
 ;({draftLoad,advanced,codeMode,rawError,expandBudget,unloadBack}=w.load7)
}
function stash7(){
 if(boxLoad?.isConnected)boxLoad.load7={draftLoad,advanced,codeMode,rawError,expandBudget,unloadBack}
}
function sheet7(id,title,html){
 const host=draftLoad.host7
 let w=boxLoad
 if(!w?.isConnected){
  if(host?.isConnected){
   host.querySelector('.localMask')?.remove()
   w=host.ownerDocument.createElement('div');w.className='localMask sheet7'
   w.innerHTML='<section role="dialog" class="modal"><div class="titlebar between"><h2></h2>'+ico('winX','X','关闭')+'</div><div class="inside stack"></div></section>'
   host.append(w)
  }else w=window7('load',title,'','load-'+draftLoad.id)
 }
 boxLoad=w;current7=w
 w.dataset.local=id
 const card=w.querySelector('.modal')||w
 card.classList.toggle('load4',id==='load')
 card.querySelector('h2').innerHTML=title
 const content=card.querySelector('.inside'),pos=content.querySelector('.loadBody')?.scrollTop||0
 content.innerHTML=html
 if(content.querySelector('.loadBody'))content.querySelector('.loadBody').scrollTop=pos
 stash7()
}
function open7(id,title,html){
 if(['load','reload','warning'].includes(id)||id==='busy'&&unloadBack){
  close();sheet7(id,title,html);return
 }
 if(id==='popup')return notify7(title,html)
 close()
 const key=id==='busy'?'busy-'+(html.match(/(?:stop|release):(\d+)/)?.[1]??'0'):id
 const w=window7(id,title,html,key,['busy','cross','batch','removeModel','link'].includes(id))
 if(id==='batch')w.signature=taskSignature7()
 if(id==='cross'){w.next7={...crossNext,carry,source:focusId}}
 if(id==='feedback'){w.context7??=context;context=w.context7}
 return w
}
function notify7(title,body){
 const wrap=document.createElement('div');wrap.className='notice7'
 wrap.innerHTML='<div class="between"><b>'+esc(title)+'</b>'+ico('noticeX','X','关闭')+'</div>'+body
 document.body.append(wrap);setTimeout(()=>wrap.remove(),11000)
}
function winAct7(a,raw,i,x,e){
 const w=x.closest('.win7,.sheet7')
 if(a==='batchGo'&&w.signature!==taskSignature7()){end7(w);act('batch','',NaN,x,e);say('运行状态有变化，请重新确认任务');return true}
 if(a==='hide'&&alive(i).length){end7(w);act('removeModel',raw,i,x,e);return true}
 if(a==='release'&&usage(i).length){const local=x.closest('.session');if(w&&!w.load7)end7(w);eject(i,local&&!w?.load7);return true}
 if(x.closest('.clipMenu7'))activeEdit=true
 if(a==='winDock'){dock7(w,!w.classList.contains('dock7'));return true}
 if(a==='winX'||w&&a==='close'){end7(w);return true}
 if(a==='winMin'){minimize7(w);return true}
 if(a==='restore7'){const t=winMap.get(raw);if(t){front7(t);t.ownerDocument.defaultView.focus();t.focus()}return true}
 if(a==='trayMore'){const open=[...winMap].filter(([,w])=>w.hidden);if(!open.length)return true;dropdown('trayMore',x,`<div class="stack">${open.map(([id,w])=>btn('restore7:'+id,esc(w.querySelector('h2').textContent),'AppWindow','mini box')).join('')}</div>`,'已最小化到托盘');return true}
 if(a==='noticeX'||a==='retryOut'){x.closest('.notice7')?.remove();return a==='noticeX'}
 if(a==='crossGo'&&S.lock){say('请先解锁布局');return true}
 if(a==='crossGo'&&w){const n=w.next7;crossNext=n;carry=n.carry;if(refs[n.source])point(n.source)}
 if(a==='models'&&w?.load7)end7(w)
 if(w&&['hide','import','release','defer','stop','loaded','views','batchGo'].includes(a)&&!(a==='stop'&&w.load7)) {
  if(a==='batchGo'&&!w.querySelector('.batch:checked')){say('请先选中实例');return true}
  if(!w.load7)end7(w)
 }
 return other7(a,raw,i,x,e,w)
}
function bind7(doc){
 const capture=e=>{
  current7=e.target.closest?.('.win7,.sheet7')||null
  if(current7?.load7)useForm7(current7)
  if(e.type==='pointerdown'){
   for(const w of winMap.values())if(!w.hidden&&['link','cross'].includes(w.dataset.kind)&&w!==current7&&!e.target.closest('#tray7'))end7(w)
   lastPoint={x:e.clientX,y:e.clientY};eventDoc=doc}
 }
 for(const n of ['click','pointerdown','input','change','keydown'])doc.addEventListener(n,capture,true)
 doc.addEventListener('contextmenu',e=>{
  const w=e.target.closest('.win7'),launch=e.target.closest('#foot [data-a="settings"],#foot [data-a="guide"],#foot #pins7 [data-a^="pinOpen:"],#tray7 [data-a^="restore7:"]')
  let id=w?.dataset.win
  if(!id&&launch){const a=launch.dataset.a;id=a==='settings'||a==='guide'?a:a.startsWith('pinOpen:')?a.slice(8):a.slice(9)}
  if(!id||!pinOk7(id)||(w&&!w.classList.contains('titlebar')&&!e.target.closest('.titlebar')))return
  e.preventDefault();e.stopPropagation()
  const pinned=!!S.pins7[id],open=winMap.has(id)
  dropdown('winmenu7',w||launch,`<div class="stack">${btn('pinWin:'+id,pinned?'取消固定到任务栏':'固定到任务栏','Pin','box')}${open?btn('closeWin:'+id,'关闭窗口','X','box'):''}</div>`,'窗口操作')
 })
 for(const n of ['input','change','click'])doc.addEventListener(n,stash7)
 doc.defaultView.addEventListener('resize',()=>{for(const w of winMap.values())layout7(w)})
 doc.addEventListener('keydown',e=>{
  if(e.isComposing)return
  const key=e.key.toLowerCase()
  if(e.ctrlKey&&key==='f6'&&winMap.size){
   e.preventDefault();e.stopImmediatePropagation()
   const list=[...winMap.values()]
   switchIndex=(switchIndex+(e.shiftKey?-1:1)+list.length)%list.length
   const t=list[switchIndex];front7(t);t.ownerDocument.defaultView.focus();t.focus();return
  }
  if(e.key!=='Escape'||popup||doc.querySelector('.modelMenu,.clipMenu7,.pop7'))return
  if(!current7&&e.target.closest('input,textarea,select'))return
  const w=current7||[...winMap.values()].filter(x=>!x.hidden&&x.ownerDocument===doc).sort((a,b)=>b.style.zIndex-a.style.zIndex)[0]
  if(w&&!e.target.closest('.localMask:not(.sheet7)')&&!(!current7&&refs[focusId]?.querySelector('.localMask'))){
   end7(w);e.stopImmediatePropagation()
  }
 },true)
 doc.defaultView.addEventListener('pagehide',()=>{if(doc!==document)for(const w of winMap.values())if(w.ownerDocument===doc){document.body.append(w);layout7(w)}})
}

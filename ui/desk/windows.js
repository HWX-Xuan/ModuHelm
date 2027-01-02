const winMap=new Map(),prefSizes={exitConfirm:[540,420],sessionMemory:[540,590],settings:[880,620],guide:[580,560],editInfo:[560,620],addModel:[560,560],saveView:[450,295],batch:[530,380],load:[700,560],busy:[510,340],cross:[470,295],removeModel:[450,235],link:[420,260],recycle:[640,650],paramcenter:[740,650],plugins:[1080,700],dock:[980,660],extPreview:[640,600],extPreviewErr:[580,440],extProposal:[580,550],extCreator:[600,520],extAddModal:[640,480],extCustomSource:[540,340],extLocalDir:[540,260],extJsonImport:[600,460],harnessPerm:[620,620],harnessPresetPick:[580,520],harnessPresetEdit:[680,660],harnessView:[680,600],harnessInboxEdit:[520,310],editConnection:[520,360],connectInfo:[520,320],loadLog:[720,540],needEngine:[520,300]}
S.windows??={};S.metadata??={}
S.pins7??={}
const pinNames7={settings:'设置',guide:'使用指南',dock:'模型坞',plugins:'扩展中心',voices:'音色库',synth:'多角色配音与混音',asr:'转写与质检',jobs:'任务详情',bench:'性能测试'}
const pinIcons7={settings:'Settings2',guide:'CircleHelp',dock:'Boxes',plugins:'Puzzle',voices:'MicVocal',synth:'AudioLines',asr:'FileAudio',jobs:'ListChecks',bench:'Activity'}
const pinOk7=id=>Object.hasOwn(pinNames7,id)
function togglePin7(id){if(!pinOk7(id))return;S.pins7[id]=!S.pins7[id];if(!S.pins7[id])delete S.pins7[id];save();drawPins7();say(S.pins7[id]?'已固定到任务栏 · '+pinNames7[id]:'已取消固定 · '+pinNames7[id])}
function openPin7(id){if(id==='settings')settings();else if(id==='guide')guide();else if(Object.hasOwn(tools022,id))openTool(id)}
function drawPins7(){const box=node('pins7');if(!box)return;box.innerHTML=Object.keys(S.pins7).filter(pinOk7).map(id=>{const w=winMap.get(id),live=w&&!w.hidden;return btn('pinOpen:'+id,'',pinIcons7[id]||'Pin','mini pinnedWin'+(live?' sel':' pinnedGray'),(live?'切换到':'打开')+pinNames7[id])}).join('')}
let current7=null,boxLoad=null,lastPoint=null,switchIndex=-1
const zoom7=d=>d===document?S.scale/100:1
const form7=()=>boxLoad||layer
const get7=(x,id)=>x?.querySelector('#'+id)
const reduce7=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches}catch{return false}}
function enter7(w){if(!w||!S.motion||reduce7())return;w.classList.remove('rc2In');void w.offsetWidth;w.classList.add('rc2In');clearTimeout(w._rc2In);w._rc2In=setTimeout(()=>w.classList.remove('rc2In'),190)}
function ghost7(w){if(!w||!S.motion||reduce7())return;try{const r=w.getBoundingClientRect();if(r.width<2||r.height<2)return;const doc=w.ownerDocument,g=w.cloneNode(true);g.classList.remove('win7','modal','prefWindow','dock7');g.classList.add('rc2Ghost');g.removeAttribute('data-win');g.setAttribute('aria-hidden','true');g.querySelectorAll('[id]').forEach(e=>e.removeAttribute('id'));g.querySelectorAll('input,textarea,select,button').forEach(e=>{e.tabIndex=-1;e.disabled=true});g.style.cssText+=`position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;z-index:9800;pointer-events:none;transform-origin:center`;doc.body.append(g);const a=g.animate([{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.975)'}],{duration:140,easing:'ease-out'});const rm=()=>g.remove();a.onfinish=rm;setTimeout(rm,220)}catch{}}
function front7(w){
 if(!w||w.classList.contains('nativeDialogHost'))return
 if(w.hidden){w.hidden=false;tray7();drawPins7();layout7(w);enter7(w)}
 if(w.classList.contains('t0Modal')){w.style.zIndex=15200;return}
 const order=[...winMap.values()].filter(v=>v!==w&&!v.classList.contains('nativeDialogHost')&&!v.classList.contains('t0Modal')).sort((a,b)=>a.style.zIndex-b.style.zIndex)
 order.concat(w).forEach((v,i)=>v.style.zIndex=9600+i)
}
function layout7(w,viewportChanged=false){
 if(!w||w.classList.contains('nativeDialogHost'))return
 const z=zoom7(w.ownerDocument),screen=w.ownerDocument.defaultView
 if(!screen||!w.isConnected)return
 const X=screen.innerWidth/z,Y=screen.innerHeight/z,low=screen===window?40:6
 const {x,y,width,height,vw,vh}=w.rect7
 const docked=w.classList.contains('dock7')
 const W=Math.min(docked?Math.max(270,Math.min(X-12,X*.42)):X-12,Math.max(Math.min(308,X-12),width)),H=Math.min(Y-low-6,Math.max(155,height))
 let nextX=x,nextY=y
 if(!docked&&viewportChanged&&vw&&vh&&(X-vw>160||Y-vh>120)){
  // When expanding from a small window to fullscreen/maximized, avoid stranding dialogs in top-left.
  const cx=Math.max(6,Math.round((X-W)/2)),cy=Math.max(6,Math.round((Y-low-H)/2))
  if(x<vw*0.25&&y<vh*0.25){nextX=cx;nextY=cy}
  else{nextX=Math.round((x/Math.max(1,vw-W))*(X-W));nextY=Math.round((y/Math.max(1,vh-low-H))*(Y-low-H))}
  w.rect7.x=nextX;w.rect7.y=nextY;w.rect7.vw=Math.round(X);w.rect7.vh=Math.round(Y)
 }
 Object.assign(w.style,{width:W+'px',height:(docked?Math.max(90,Y-low-46):H)+'px',left:(docked?X-W:Math.min(X-W-6,Math.max(6,nextX)))+'px',top:(docked?46:Math.max(6,Math.min(Y-low-H,nextY)))+'px'})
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
let trayOverflowIds=[]
function layoutTray7(){
 const t=node('tray7');if(!t||t.hidden)return
 const itemsWrap=t.querySelector('.trayItems'),moreBtn=t.querySelector('[data-a="trayMore"]')
 if(!itemsWrap||!moreBtn)return
 const chips=[...itemsWrap.querySelectorAll('.trayChip')]
 for(const c of chips)c.hidden=false
 moreBtn.hidden=true
 trayOverflowIds=[]
 const avail=t.clientWidth
 if(!avail||!chips.length)return
 const minChipW=72,gap=4,moreReserve=44
 const fits=Math.max(0,Math.floor((avail+gap)/(minChipW+gap)))
 if(chips.length<=fits){
  if(itemsWrap.scrollWidth<=avail+1)return
 }
 const visibleCount=Math.max(0,Math.floor((avail-moreReserve+gap)/(minChipW+gap)))
 for(let idx=visibleCount;idx<chips.length;idx++){
  chips[idx].hidden=true
  trayOverflowIds.push(chips[idx].dataset.a.slice(9))
 }
 if(trayOverflowIds.length){
  moreBtn.hidden=false
  moreBtn.innerHTML=I('ChevronDown')+'<span>'+trayOverflowIds.length+'</span>'
  moreBtn.title='还有 '+trayOverflowIds.length+' 个最小化窗口'
  moreBtn.setAttribute('aria-label',moreBtn.title)
 }
}
const trayResizeObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>requestAnimationFrame(layoutTray7)):null
function tray7(){
 const t=node('tray7');if(!t)return
 const items=[...winMap].filter(([,w])=>w.hidden)
 t.innerHTML=items.length?`<div class="trayItems">${items.map(([id,w])=>{const label=w.querySelector('h2')?.textContent||'窗口';return `<button type="button" class="mini box trayChip" data-a="restore7:${esc(id)}" title="${esc(label)}" aria-label="还原 ${esc(label)}">${I('AppWindow')}<span class="ellipsis">${esc(label)}</span></button>`}).join('')}</div><button type="button" class="mini box trayMoreBtn" data-a="trayMore" hidden aria-label="更多最小化窗口">${I('ChevronDown')}</button>`:''
 t.hidden=!items.length
 if(trayResizeObserver){trayResizeObserver.disconnect();const fl=node('foot')?.querySelector('.footLeft');if(fl&&!t.hidden)trayResizeObserver.observe(fl)}
 if(!t.hidden)requestAnimationFrame(layoutTray7)
}
function minimize7(w){
 if(w.classList.contains('dock7'))dock7(w,false)
 ghost7(w);w.hidden=true;tray7();drawPins7()
}
function end7(w){
 if(!w)return
 if(w.dataset.win==='exitConfirm'&&typeof exitConfirmState==='object'&&exitConfirmState.busy)return
 if(w.classList.contains('nativeDialogHost')){
  if(nativeChild)api('window',{action:'closeChild',label:nativeChild.label}).catch(()=>{})
  return
 }
 if(w.dataset.win==='exitConfirm'){
  if(typeof removeExitBackdrop==='function')removeExitBackdrop()
  if(typeof exitConfirmState==='object')exitConfirmState={status:null,busy:false,forceArmed:false,conflictNotice:'',persistenceError:''}
 }
 ghost7(w)
 disposeTools(w)
 if(w.classList.contains('dock7'))dock7(w,false)
 if(w.dataset.win){winMap.delete(w.dataset.win);tray7()}
 if(w===boxLoad)boxLoad=null
 if(w===current7)current7=null
 w.remove();drawPins7()
 if(w.returnToPermission)refs[w.returnToPermission]?.querySelector('.harnessPermBtn')?.focus({preventScroll:true})
}
const poppableDialogs=new Set(['dock','plugins','settings'])
function window7(id,title,html,key=id,replace=false){
 const safeTitle=String(title??'')
 const old=winMap.get(key)
 if(old){
  front7(old)
  if(replace){const ins=old.querySelector('.inside')||old;ins.innerHTML=html;const h=old.querySelector('h2');if(h)h.textContent=safeTitle;old.setAttribute('aria-label',safeTitle)}
  return old
 }
 const doc=eventDoc.defaultView&&!eventDoc.defaultView.closed?eventDoc:document
 const w=doc.createElement('section')
 w.dataset.win=key;w.dataset.kind=id;w.tabIndex=-1;w.setAttribute('role','dialog');w.setAttribute('aria-label',safeTitle)
 w.className='win7 modal'+(id==='settings'?' prefWindow':'')
 const popBtn=window.moduHelmNative&&!nativeChild&&doc===document&&poppableDialogs.has(id)?ico('winPop:'+id,'ExternalLink','移到独立窗口'):''
 const dockBtn=doc===document&&!nativeChild&&['guide','settings','sessionMemory','addModel','editInfo',...Object.keys(tools022)].includes(id)?ico('winDock','PanelRight','靠右停靠'):''
 const minBtn=id==='exitConfirm'?'':ico('winMin','Minus','最小化到底栏')
 w.innerHTML=`<div class="titlebar between"><h2></h2><div class="row">${popBtn}${dockBtn}${minBtn}${ico('winX','X','关闭')}</div></div><div class="inside stack">${html}</div><i class="grip7" title="拖动调整大小"></i>`
 w.querySelector('h2').textContent=safeTitle
 winMap.set(key,w);doc.body.append(w)
 drawPins7()
 enter7(w)
 const [prefW,prefH]=prefSizes[id]||[480,340],o=(winMap.size-1)*28,z=zoom7(doc),dw=doc.defaultView
 const vw=Math.round(dw.innerWidth/z),vh=Math.round(dw.innerHeight/z),low=dw===window?40:6
 const saved=S.windows[key]
 const useSavedPos=saved&&(!saved.vw||(Math.abs(vw-saved.vw)<=180&&Math.abs(vh-saved.vh)<=140))&&!(saved.vw&&vw-saved.vw>160&&saved.x<saved.vw*0.25&&saved.y<saved.vh*0.25)
 const width=Math.max(prefW,saved?.width||0),height=Math.max(prefH,saved?.height||0)
 const effW=Math.min(vw-12,width),effH=Math.min(vh-low-6,height)
 const defX=Math.max(6,Math.round((vw-effW)/2+o)),defY=Math.max(6,Math.round((vh-low-effH)/2+o-12))
 w.rect7={width,height,x:useSavedPos?saved.x:defX,y:useSavedPos?saved.y:defY,vw,vh}
 if(['link','cross','busy','removeModel','saveView'].includes(id)&&lastPoint&&!saved)Object.assign(w.rect7,{x:lastPoint.x/z+14,y:lastPoint.y/z+10})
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
   const curZ=zoom7(doc),curVw=Math.round(doc.defaultView.innerWidth/curZ),curVh=Math.round(doc.defaultView.innerHeight/curZ)
   if(!w.classList.contains('dock7'))w.rect7={x:w.offsetLeft,y:w.offsetTop,width:w.offsetWidth,height:w.offsetHeight,vw:curVw,vh:curVh}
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
 const safeTitle=String(title??'')
 card.classList.toggle('load4',id==='load')
 card.querySelector('h2').textContent=safeTitle
 card.setAttribute('aria-label',safeTitle)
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
 if(a==='winPop'){if(typeof popNativeDialog==='function')popNativeDialog(raw);return true}
 if(a==='winDock'){dock7(w,!w.classList.contains('dock7'));return true}
 if(a==='winX'||w&&a==='close'){end7(w);return true}
 if(a==='winMin'){minimize7(w);return true}
 if(a==='restore7'){const t=winMap.get(raw);if(t){front7(t);t.ownerDocument.defaultView.focus();t.focus()}return true}
 if(a==='trayMore'){const allOpen=[...winMap].filter(([,w])=>w.hidden);const open=trayOverflowIds.length?allOpen.filter(([id])=>trayOverflowIds.includes(id)):allOpen;if(!open.length)return true;dropdown('trayMore',x,`<div class="stack">${open.map(([id,w])=>btn('restore7:'+id,esc(w.querySelector('h2').textContent),'AppWindow','mini box',w.querySelector('h2').textContent)).join('')}</div>`,'已最小化的窗口');return true}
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
 doc.defaultView.addEventListener('resize',()=>{for(const w of winMap.values())layout7(w,true);if(doc===document)layoutTray7()})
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

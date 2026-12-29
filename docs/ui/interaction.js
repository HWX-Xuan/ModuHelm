const bubble=document.createElement('dialog'),exit=document.createElement('dialog')
bubble.id='bubble';exit.id='exitCheck';root.append(bubble,exit)
bubble.setAttribute('aria-labelledby','popTitle');exit.setAttribute('aria-labelledby','exitTitle')
let anchor=null,activeLevel=4,zoom=100,topOpener=null,heldDraft=null
function closeQuick(restore=false){
 if(!bubble.open)return
 bubble.close();bubble.innerHTML=''
 anchor?.setAttribute('aria-expanded','false')
 if(restore&&anchor?.isConnected)anchor.focus({preventScroll:true})
 anchor=null
}
function dismissFloat(restore=false){
 if(!dlg.open)return
 if($('#memory'))heldDraft=$('#memory').value
 dlg.close()
 if(restorePanel){const f=restorePanel;restorePanel=null;f()}
 dlg.innerHTML=''
 if(restore&&topOpener?.isConnected)topOpener.focus({preventScroll:true})
}
function positionBubble(){
 if(!anchor?.isConnected||!bubble.open)return closeQuick()
 const r=anchor.getBoundingClientRect(),kind=bubble.dataset.kind
 const below=innerHeight-r.bottom-14,above=r.top-14
 if(r.bottom<0||r.top>innerHeight)return closeQuick()
 const preferAbove=!!anchor.closest('.composer,.telemetry')
 const limit=Math.max(above,below)
 bubble.style.maxHeight=Math.max(100,Math.min(innerHeight-16,limit>=210?limit:innerHeight-16))+'px'
 if(kind==='picker')bubble.style.setProperty('--room',bubble.style.maxHeight)
 const h=bubble.offsetHeight,w=bubble.offsetWidth
 const up=preferAbove&&above>=h||below<h&&above>below
 let x=r.left+(r.width-w)/2
 if(kind==='modes'||kind==='commands'){
  const host=anchor.closest('.labPane,.composer,.chatbar,.kitline')?.getBoundingClientRect()
  x=r.left
  if(host&&host.width>=w+12)x=Math.min(Math.max(x,host.left+6),host.right-w-6)
 }
 bubble.style.left=Math.max(8,Math.min(innerWidth-w-8,x))+'px'
 bubble.style.top=Math.max(8,Math.min(innerHeight-h-8,up?r.top-h-6:r.bottom+6))+'px'
}
function quick(from,title,html,kind='brief'){
 if(from?.closest('#bubble'))from=anchor
 if(!from)return
 if(bubble.open&&from===anchor&&!bubble.contains(document.activeElement))return closeQuick(true)
 closeQuick();anchor=from;anchor.setAttribute('aria-expanded','true')
 bubble.className='layerFrame';bubble.dataset.kind=kind
 bubble.removeAttribute('aria-labelledby');bubble.setAttribute('aria-label',title)
 bubble.innerHTML=(kind==='picker'||kind==='metric'?'':popupHead(title))+html
 bubble.show();positionBubble()
 bubble.querySelector('input,textarea')?.focus({preventScroll:true})
}
function openFloat(title,html,wide=false){
 const source=anchor||document.activeElement
 closeQuick();dismissFloat();topOpener=source
 dlg.className=wide?'wide':'';dlg.removeAttribute('style')
 dlg.innerHTML=`<div class="spread header"><h2 id="dialogTitle">${title}</h2><div class="pair">${I('Minus','收起窗口','foldFloat','sm') }${I('X','关闭','close','sm')}</div></div>${html}`
 dlg.show();syncPrefs()
}
function placeFloat(x,y){
 dlg.style.right='auto'
 dlg.style.left=Math.min(Math.max(x,4),Math.max(4,innerWidth-dlg.offsetWidth-4))+'px'
 dlg.style.top=Math.min(Math.max(y,4),Math.max(4,innerHeight-dlg.offsetHeight-4))+'px'
}
let drag=null
dlg.addEventListener('pointerdown',e=>{
 const h=e.target.closest('.header')
 if(!h||e.target.closest('button')||e.button!==0)return
 const r=dlg.getBoundingClientRect();drag=[e.clientX-r.left,e.clientY-r.top];h.setPointerCapture(e.pointerId)
})
dlg.addEventListener('pointermove',e=>{if(drag)placeFloat(e.clientX-drag[0],e.clientY-drag[1])})
dlg.addEventListener('lostpointercapture',()=>drag=null)
window.addEventListener('resize',()=>{if(dlg.open&&dlg.style.left)placeFloat(dlg.offsetLeft,dlg.offsetTop);if(bubble.open)positionBubble()})
window.addEventListener('scroll',()=>{if(bubble.open)positionBubble()},{passive:true})
document.addEventListener('pointerdown',e=>{
 if(bubble.open&&!bubble.contains(e.target)&&!anchor?.contains(e.target))closeQuick()
 const k=$('.quickSample:not([hidden])')
 if(k&&!k.closest('.preview').contains(e.target)){k.hidden=true;$('[data-do=playQuick]').setAttribute('aria-expanded','false')}
},true)
function local(host,from,title,body,onConfirm,action='确认卸载'){
 if(!host||host.querySelector('.localMask'))return
 const base=host.querySelector(':scope > .localBody,:scope > .preview')
 const sheet=document.createElement('div')
 sheet.className='localMask';sheet.setAttribute('role','dialog');sheet.setAttribute('aria-label',title)
 sheet.innerHTML=box(`<div class="spread"><b>${title}</b>${I('X','关闭确认','dismissLocal','sm')}</div><p class="muted">${body}</p><div class="row actions">${B('取消','dismissLocal','sm') }${B(action,'confirmLocal','sm danger')}</div>`)
 host.append(sheet);base.inert=true
 sheet.finish=(ok,restore=true)=>{base.inert=false;sheet.remove();if(ok)onConfirm();if(restore&&from?.isConnected)from.focus({preventScroll:true})}
 sheet.querySelector('[data-do=dismissLocal].btn:not(.icon)').focus({preventScroll:true})
}
function confirmAt(from,act){
 const start=from.closest('#bubble')?anchor:from
 closeQuick()
 const rm=act==='delete'
 local(start.closest('.stage'),start,rm?'删除这条示例会话？':'卸载选中的模型实例？',rm?'此确认仅锁定当前示例。不会移除实际会话。':'仅卸载所选运行实例，不删除模型文件。此处只演示确认流程。',()=>toast('已确认示例操作，未更改本机数据'),rm?'删除会话':'确认卸载')
}
function inlineName(start,task=false,create=false){
 const host=task?$('#taskA .paneTop'):start.closest('.preview')
 if(!host||host.querySelector('.inlineEdit'))return
 const form=document.createElement('form')
 form.className='inlineEdit'
 const old=task?$('#sessionName'):host.querySelector('[data-inline-title]')
 form.innerHTML=`<input class="field" aria-label="会话名称" maxlength="32" placeholder="输入会话名称" required>${I('Check','保存名称','acceptName','sm') }${I('X','取消编辑','abortName','sm')}`
 const input=form.querySelector('input')
 input.value=create?'':(old?.textContent||'周报整理')
 if(old)old.hidden=true
 if(task){start.hidden=true;host.lastElementChild.before(form)}else host.prepend(form)
 form.cancel=()=>{form.remove();if(old)old.hidden=false;start.hidden=false;start.focus({preventScroll:true})}
 form.onsubmit=e=>{
 e.preventDefault()
 const v=input.value.trim()
 if(!v){input.focus();return}
 const title=old||document.createElement('b');title.textContent=v
 if(!old){title.dataset.inlineTitle='';title.className='cut';host.prepend(title)}
 form.cancel()
 }
 input.focus();input.select()
}
function syncPrefs(){
 $$('.themePicker').forEach(s=>s.value=theme)
 $$('[data-scale]').forEach(b=>b.textContent=zoom+'%')
 $$('[data-motion]').forEach(b=>b.checked=!root.classList.contains('no-motion'))
 $$('[data-dense]').forEach(b=>b.checked=root.classList.contains('dense'))
 $$('[data-reduced]').forEach(note=>note.textContent=reduced.matches?'系统已要求减少动效，所有过渡即时完成。':root.classList.contains('no-motion')?'已关闭动画，操作即时生效。':note.closest('.prefs')?'设置仅在本页生效。紧凑间距适用于消息示例。':'已启用动画 · 连续操作可中断过渡。')
}
function showLevel(i){
 activeLevel=i
 const board=$('#Workbench');if(!board)return
 const [level,title,icon,action,scope,use,inter,dev]=surfaces[i]
 board.querySelectorAll('[data-level]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.level===i))
 $('#tryLevel').innerHTML=B(i===5?'模拟退出应用':action,'try',i===5?'danger':'primary',icon)
 $('#labStatus').textContent=scope
 $('.labNotes').innerHTML=`<div><b>${level} · ${title}</b><p>${use}</p></div><div><b>试一试</b><p>${inter}</p></div><div><b>开发说明</b><p>${dev}</p></div>`
}
function taskAction(b){
 const status=$('#labStatus')
 switch(activeLevel){
 case 0:inlineName($('[data-do=inline-name]'),true);break
 case 1:openModes($('[data-do=pickMode]'));break
 case 2:setting();break
 case 3:$('#labQueue').hidden=false;status.textContent='已停靠 · 可移到浮窗';break
 case 4:local($('#taskA'),b,'卸载 Qwen4 35B Basalt？','只影响会话 A 的示例实例。会话 B 仍可编辑和保存草稿。',()=>{status.textContent='已确认 · 未实际卸载'});break
 case 5:exit.innerHTML=`<div class="col"><h2 id="exitTitle">仍有任务，退出整个应用？</h2><p>模拟场景中有 2 个任务未完成。退出会中断转写和模型加载。</p><small>仅演示全局确认，不会退出浏览器或停止实际任务。</small><div class="row actions">${B('取消','backExit','','','autofocus') }${B('模拟停止并退出','doExit','danger')}</div></div>`;exit.showModal();break
 }
}
function openModes(b){
 const current=b.textContent.trim()
 quick(b,'会话模式',smallMenu(current),'modes')
 bubble.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
}
function selectTheme(t){
 theme=themes.includes(t)?t:'深灰'
 root.dataset.theme=theme==='跟随系统'?(media.matches?'云白':'深灰'):theme
 updateColors();syncPrefs()
}
function clearExample(){
 closeQuick()
 if(restorePanel)dismissFloat()
 $$('.localMask').forEach(s=>s.finish(false,false))
 if(exit.open)exit.close()
}
function hydrate(){
 if($('#Workbench')&&!$('.labNotes').hasChildNodes())showLevel(4)
 syncPrefs()
}
reduced.addEventListener('change',syncPrefs)
document.addEventListener('change',e=>{
 const t=e.target
 if(t.matches('.themePicker'))setTheme(t.value)
 if(t.matches('[data-motion]')){root.classList.toggle('no-motion',!t.checked);syncPrefs()}
 if(t.matches('[data-dense]')){root.classList.toggle('dense',t.checked);syncPrefs()}
})
document.addEventListener('input',e=>{if(e.target.id==='draftB')$('#countB').textContent='待保存 · '+e.target.value.length+' 字'})
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229||exit.open)return
 if(e.key==='Escape'){
 const el=e.target
 if(bubble.open)closeQuick(true)
 else if(el.closest('.localMask'))el.closest('.localMask').finish(false)
 else if(el.closest('.inlineEdit'))el.closest('.inlineEdit').cancel()
 else if(dlg.open&&dlg.contains(el))dismissFloat(true)
 else if($('.quickSample:not([hidden])')){$('[data-do=playQuick]').click();$('[data-do=playQuick]').focus()}
 else return
 e.stopImmediatePropagation();e.preventDefault()
 }
},true)

function handlePattern(act,b){
 switch(act){
 case 'level':{
 const inside=$('#taskA')
 inside.querySelector('.localMask')?.finish(false,false);inside.querySelector('.inlineEdit')?.cancel()
 if(restorePanel)dismissFloat()
 $('#labQueue').hidden=true;showLevel(+b.dataset.level);break}
 case 'try':taskAction(b);break
 case 'dismissQuick':closeQuick(true);break
 case 'dismissLocal':case 'confirmLocal':b.closest('.localMask').finish(act==='confirmLocal');break
 case 'doExit':case 'backExit':exit.close();$('#labStatus').textContent=act==='doExit'?'模拟完成 · 任务未中断':'已取消退出';break
 case 'saveB':$('#countB').textContent='已在本页保存 · '+$('#draftB').value.length+' 字';break
 case 'inline-name':inlineName(b,true);break
 case 'abortName':b.closest('form').cancel();break
 case 'acceptName':b.closest('form').requestSubmit();break
 case 'pickMode':case 'mode':openModes(b);break
 case 'hold':b.textContent=b.textContent.includes('暂停')?'继续':'暂停';break
 case 'hideQueue':$('#labQueue').hidden=true;$('#labStatus').textContent='队列已收起';break
 case 'floatQueue':{
 const q=$('#labQueue'),where=q.parentElement
 openFloat('任务队列','<div id="queueHere"></div>'+B('重新停靠','close','sm','PanelRight'))
 $('#queueHere').append(q);restorePanel=()=>{where.append(q)}
 break}
 case 'foldFloat':{const folded=dlg.classList.toggle('folded');b.title=folded?'展开窗口':'收起窗口';b.setAttribute('aria-label',b.title);b.innerHTML=ico(folded?'Plus':'Minus');placeFloat(dlg.offsetLeft,dlg.offsetTop);break}
 case 'smaller':case 'larger':case 'actual':zoom=act==='actual'?100:Math.min(130,Math.max(80,zoom+(act==='larger'?10:-10)));content.style.zoom=zoom/100;syncPrefs();break
 case 'playQuick':{const q=$('.quickSample');q.hidden=!q.hidden;b.setAttribute('aria-expanded',!q.hidden);break}
 case 'openDemo':openFloat('非模态浮窗','<p>拖动我的标题栏，或继续操作后方工作区。关闭不会影响其他示例。</p>');break
 case 'playDock':$('.demoSide').hidden=!$('.demoSide').hidden;break
 case 'advance':{const el=$('[data-pct]'),v=parseInt(el.textContent)%100+20;el.textContent=v+'%';$('#ProgressMotion .bar i').style.width=v+'%';b.textContent=v===100?'重新演示':'下一段';break}
 default:return false
 }
 return true
}

// Desktop presentation. Inspectors share the same Dockview lifecycle as parameters.
const systemDark=matchMedia('(prefers-color-scheme: dark)')
systemDark.addEventListener('change',()=>{if(S.ui.theme==='跟随系统')applyLook()})
function fontSetting(key,title,fallback){
 return `<label class="prefRow"><span>${title}<small>使用本机字体，留空恢复默认</small></span><input type="text" maxlength="90" data-ui="${key}" placeholder="${fallback}" value="${esc(S.ui[key]||'')}"></label>`
}

// Keep the title, not the entire model / power button group, on the midpoint.
// Measure in layout pixels so Ctrl+wheel zoom and detached panes behave alike.
const barObserver=new ResizeObserver(items=>items.forEach(({target})=>{
 layoutSessionBar(target);syncLocator(target)
 updateToLatest(target.dataset.panel)
}))
function watchSessionBar(el){
 barObserver.observe(el)
 layoutSessionBar(el)
}
function layoutSessionBars(){for(const p of sessions())layoutSessionBar(refs[p.id])}
function layoutSessionBar(el){
 const bar=el?.querySelector('.paneltools')
 if(!bar?.clientWidth)return
 const [left,pick,right]=bar.children,b=pick.querySelector('.modelbtn b')
 if(!b)return
 const width=bar.clientWidth
 b.style.width='max-content'
 const preferred=Math.min(412,Math.max(176,width*.4))
 const minimum=Math.min(preferred,b.scrollWidth+76)
 b.style.removeProperty('width')
 for(const density of ['normal','tight','icons','mini']){
  bar.dataset.density=density
  const start=left.offsetWidth+12,end=width-right.offsetWidth-12
  const power=pick.offsetWidth-b.parentElement.offsetWidth
  const room=end-start-power
  const centered=2*Math.min(width/2-start,end-power-width/2)
  const size=Math.min(preferred,room,Math.max(minimum,centered))
  const x=Math.max(start,Math.min((width-size)/2,end-power-size))
  if(density!=='mini'&&(room<minimum||Math.abs(x-(width-size)/2)>20))continue
  bar.style.setProperty('--pick-left',Math.round(x)+'px')
  bar.style.setProperty('--pick-width',Math.max(44,size)+'px')
  break
 }
}
const inspectorKinds=['trace','context','tools','stats','tokens']
const isInspector=k=>inspectorKinds.includes(k)
function inspectorId(sid,k){
 return panels(k).find(id=>dock.getPanel(id)&&S.bindings[id]===sid&&!S.copies[id])
}
function revealInspector(sid,k,section=''){
 const anchor=dock.getPanel(sid)
 if(!refs[sid]||!anchor||!entry(sid)||!isInspector(k)){say('请先打开要查看的会话');return}
 let id=inspectorId(sid,k)
 if(!id){
  if(S.lock){say('布局已锁定，请先解锁再打开面板');return}
  id=panels(k).find(i=>!S.bindings[i]&&!S.copies[i]&&panelTarget(i).r?.id===sid)
  if(!id){
   const sibling=inspectorKinds.map(type=>inspectorId(sid,type)).find(i=>i&&dock.getPanel(i).group.api.location.type==='grid'&&!detached.has(i)&&!nativeOut.has(i))
   id=k+'_'+makeId()
   S.extra[id]=k;utilities[id]=utilities[k]
   S.bindings[id]=S.owners[id]=sid
   const narrow=refs[sid].clientWidth<650
   add(id,sibling?dock.getPanel(sibling):anchor,sibling||narrow?'within':'right',sibling||narrow?undefined:Math.min(398,Math.round(refs[sid].clientWidth*.44)))
  }else S.bindings[id]=S.owners[id]=sid
 }
 const p=dock.getPanel(id)
 if(!p)return
 if(detached.has(id)||nativeOut.has(id))back(id)
 if(p.group.api.location.type==='floating'&&!S.lock)p.api.moveTo({group:anchor.group,position:'right'})
 p.api.setActive()
 renderInsights();save()
 const target=refs[id]?.querySelector(section||'.insightPanel,.harnessInfoPanel')
 if(target){
  target.tabIndex=-1;target.focus({preventScroll:true})
  if(section)target.scrollIntoView({block:'nearest'})
 }
 return id
}
function inspectorHeader(id,k,sid){
 const extra=['trace','tools','context'].includes(k)?ico('harnessJson:'+k+'|'+sid,'Braces','导出原始 JSON'):ico('refreshInsights','RefreshCw','刷新')
 return `<div class="inspectionBar">${binding(id)}${extra}${ico('closeInspector:'+id,'X','关闭面板')}</div>`
}
function renderWorkspacePanel(id,k){
 const el=refs[id],target=panelTarget(id),r=target.r
 if(!el)return
 if(target.lost||!r){
  el.innerHTML=binding(id)+'<p class="pad muted">原会话已关闭，请重新绑定会话。</p>';el._sig=null;return
 }
 if(k==='stats'||k==='tokens')return renderInsightPanel(id,k)
 const markup=`<aside class="harnessInfoPanel" data-harness-info="${esc(r.id)}" data-view="${k}" aria-label="${esc(label(id))}">${inspectorHeader(id,k,r.id)}<div class="hxBody">${harnessInfoBody(r,k)}</div></aside>`
 if(el._sig===markup)return
 const previous=el.querySelector('.harnessInfoPanel'),same=previous?.dataset.harnessInfo===r.id
 const scroll=same?previous.scrollTop:0
 const filter=same&&previous.querySelector('.traceFind input')
 const focused=filter&&filter===el.ownerDocument.activeElement
 const toggles=new Map()
 if(same)previous.querySelectorAll('details').forEach(d=>toggles.set(d.dataset.hkey||d.querySelector('summary')?.textContent,d.open))
 el.innerHTML=markup;el._sig=markup
 const panel=el.firstElementChild
 const nextFilter=panel.querySelector('.traceFind input')
 if(filter&&nextFilter){
  nextFilter.value=filter.value;filterTrace(nextFilter)
  if(focused){nextFilter.focus({preventScroll:true});nextFilter.setSelectionRange(filter.selectionStart,filter.selectionEnd)}
 }
 panel.querySelectorAll('details').forEach(d=>{
  const key=d.dataset.hkey||d.querySelector('summary')?.textContent
  if(toggles.has(key))d.open=toggles.get(key)
 })
 panel.scrollTop=scroll
}
function syncInspectorButtons(){
 for(const p of sessions()){
  for(const b of refs[p.id]?.querySelectorAll('[data-a^="harnessInfo:"],[data-a^="insight:"]')||[]){
   const k=b.dataset.a.split(':')[1].split('|')[0],id=inspectorId(p.id,k)
   const selected=!!id&&dock.getPanel(id)?.group.activePanel?.id===id
   b.classList.toggle('sel',selected)
   if(b.classList.contains('harnessNavBtn'))b.setAttribute('aria-pressed',String(selected))
  }
 }
}

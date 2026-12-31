let quickAnchor,quickTarget,pendingChoice
let returnFocus7,loadClick
function cancelLoadClick(){
 clearTimeout(loadClick?.timer)
 loadClick=null
}
function resetQuick(){
 cleanupTransient()
 clearTimeout(pickTimer);pendingChoice=null
 quickAnchor?.setAttribute('aria-expanded','false')
 quickAnchor=null;quickTarget=null
 layer?.classList.remove('quickLayer')
 layer?.ownerDocument.querySelector('.modelMenu')?.remove()
}
function dropdown(id,anchor,body,label){
 if(!anchor||!anchor.isConnected)return false
 close()
 const doc=anchor.ownerDocument
 doc.body.append(layer)
 popup=id;quickAnchor=anchor;quickTarget=focusId
 anchor.setAttribute('aria-expanded','true')
 layer.classList.add('quickLayer')
 layer.hidden=false
 layer.innerHTML=`<section class="quickBox ${id}" aria-label="${label}" role="region">${body}</section>`
 locateQuick();requestAnimationFrame(locateQuick)
 if(['agentModes','harnessPerm'].includes(id)){
  const rows=layer.querySelectorAll('.harnessMenuItem')
  ;([...rows].find(row=>row.classList.contains('sel'))||rows[0])?.focus({preventScroll:true})
 }
 return true
}
function locateQuick(){
 if(!quickAnchor)return
 if(!quickAnchor.isConnected)return close()
 const w=quickAnchor.ownerDocument.defaultView,box=layer.firstElementChild
 if(!w||!box)return
 const z=w===window?S.scale/100:1,rect=quickAnchor.getBoundingClientRect()
 const vw=w.innerWidth/z,vh=w.innerHeight/z
 const br=rect
 const above=br.top/z-14,below=vh-br.bottom/z-14,up=above>below&&(below<340||!!quickAnchor.closest('.composer'))
 const available=up?above:below,free=available<150
 box.style.maxHeight=Math.max(50,free?vh-16:available)+'px'
 box.style.maxWidth=(vw-16)+'px'
 const target=(rect.left+rect.width/2)/z
 const compact=['agentModes','harnessPerm','sessionMore','tools','tabList'].includes(popup)
 const panel=quickAnchor.closest('.module')?.getBoundingClientRect()
 let x=compact?rect.left/z:target-box.offsetWidth/2
 if(panel&&panel.width/z>=box.offsetWidth+12)x=Math.max(panel.left/z+6,Math.min(x,panel.right/z-box.offsetWidth-6))
 box.style.left=Math.max(8,Math.min(vw-box.offsetWidth-8,x))+'px'
 box.style.top=free?'8px':up?'auto':(br.bottom/z+6)+'px'
 box.style.bottom=!free&&up?(vh-br.top/z+6)+'px':'auto'
}
function showPicker(html){
 const anchor=refs[focusId]?.querySelector('.modelbtn')||node('top').querySelector('[data-a=loaded]')
 dropdown('models',anchor,html,'模型选择')
 layer.firstElementChild.classList.add('picker')
 const bar=layer.querySelector('.find')
 bar.insertAdjacentHTML('beforeend',ico('close','X','收起模型列表'));locateQuick()
}
function bindQuick(doc){
 doc.addEventListener('pointerdown',e=>{
  if(e.target.closest('[data-a=models],[data-a=commands]'))returnFocus7=doc.activeElement
  if(loadClick&&!loadClick.button.contains(e.target))cancelLoadClick()
  if(!quickAnchor||layer.contains(e.target)||e.target.closest('.modelMenu')||quickAnchor.contains(e.target))return
  close()
 },true)
 doc.defaultView.addEventListener('resize',()=>{if(quickAnchor?.ownerDocument===doc)locateQuick()})
 doc.addEventListener('focusin',e=>{
  // Re-mounting the rich editor can move focus synchronously before the
  // telemetry button is rebound. A pointer or keyboard action still closes it.
  if(popup?.startsWith('insight-')&&quickAnchor&&!quickAnchor.isConnected&&e.target.closest('#draft'))return
  if(quickAnchor&&!layer.contains(e.target)&&!quickAnchor.contains(e.target)&&!e.target.closest('.modelMenu'))close()},true)
 doc.addEventListener('contextmenu',()=>{clearTimeout(pickTimer);pendingChoice=null},true)
 doc.addEventListener('keydown',e=>{
   if(e.ctrlKey&&['l','p'].includes(e.key.toLowerCase()))returnFocus7=doc.activeElement
   if(e.isComposing)return
   if(e.key==='Escape')cancelLoadClick()
   if(!quickAnchor && ['ArrowDown','ArrowUp'].includes(e.key)&&e.target.matches('[data-a=agentModes],[data-a=harnessPerm]')){
    e.preventDefault();e.stopImmediatePropagation();e.target.click();return
   }
   if(quickAnchor && ['agentModes','harnessPerm'].includes(popup)&&['Tab','Home','End'].includes(e.key)){
    const rows=[...layer.querySelectorAll('button:not(:disabled)')]
    const n=rows.length,i=rows.indexOf(doc.activeElement)
    rows[e.key==='Home'?0:e.key==='End'?n-1:(i+(e.shiftKey?-1:1)+n)%n]?.focus()
    e.preventDefault();e.stopImmediatePropagation();return
   }
   if(!quickAnchor)return
   if(!e.isComposing&&['agentModes','harnessPerm','sessionMore','tools','tabList'].includes(popup)&&['ArrowUp','ArrowDown'].includes(e.key)){
    const rows=[...layer.querySelectorAll('button:not(:disabled)')],i=rows.indexOf(doc.activeElement)
    rows[(i<0?(e.key==='ArrowDown'?0:rows.length-1):(i+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length)]?.focus()
    e.preventDefault();e.stopImmediatePropagation();return
   }
   if(e.key==='Escape'&&!doc.querySelector('.modelMenu')){
    const a=['models','commands'].includes(popup)&&returnFocus7?.isConnected&&returnFocus7.matches('textarea,input')?returnFocus7:quickAnchor;close();a.focus({preventScroll:true});returnFocus7=null;e.preventDefault();e.stopImmediatePropagation()
   }
 },true)
}
function quickAct(a,raw,i,x,e){
 const k=x.closest('[data-panel]')?.dataset.panel
 if(quickAnchor===x){close();return true}
 if(a==='load'&&x.closest('.paneltools')){
  const rapid=loadClick?.button===x
  cancelLoadClick()
  if(rapid||!e.detail)initLoad(i,false,rapid||e.ctrlKey)
  else loadClick={button:x,timer:setTimeout(()=>{
   cancelLoadClick()
   if(x.isConnected&&k===focusId&&!popup)initLoad(i)
  },370)}
  return true
 }
 if(a==='pick'){
  clearTimeout(pickTimer)
  if(!e.detail||pendingChoice===i){
   pendingChoice=null
   pick(i,!!e.detail)
  }else{
   pendingChoice=i
   pickTimer=setTimeout(()=>{pendingChoice=null;if(popup==='models'&&x.isConnected&&focusId===quickTarget)pick(i)},370)
  }
  return true
 }
 if(a==='compareTarget'){
  const id=raw;dock.getPanel(id)?.api.setActive();focusPanel(id);return true
 }
 if(a==='views'&&x.closest('#top')){views(x);return true}
 if(a==='newpane'&&x.closest('#top,.libhead')){placement='within';menu(x);return true}
 return false
}
function jobHeader(){return ''}
function comparisonTargets(k){
 if(kind(k)!=='library'||S.viewName!==presets[1]||S.bindings[k])return ''
 const sides=sessions().filter(p=>refs[p.id]?.getBoundingClientRect().width).sort((a,b)=>refs[a.id].getBoundingClientRect().left-refs[b.id].getBoundingClientRect().left)
 if(sides.length!==2)return ''
 return `<div class="targetSwitch">${sides.map((p,n)=>btn('compareTarget:'+p.id,esc(entry(p.id).title)+' · '+name(entry(p.id).model),mi[modeOf(entry(p.id))],focusId===p.id?'sel':'',esc('定位到 '+entry(p.id).title))).join('')}</div>`
}

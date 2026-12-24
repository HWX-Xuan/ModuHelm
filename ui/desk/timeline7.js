// Match the closest legal edge in viewport pixels, independent of track zoom.
function snapTime(value,rect,duration,event,min=0,max=duration,len=0){
 const clamped=Math.max(min,Math.min(max,value))
 let best=clamped,limit=9*duration/Math.max(1,rect.width)
 if(S.snap!==false&&!event.shiftKey){
  for(const t of S.marks)for(const edge of len?[t,t-len]:[t]){
   const distance=Math.abs(edge-clamped)
   if(edge>=min-1e-6&&edge<=max+1e-6&&distance<=limit){best=edge;limit=distance}
  }
 }
 return roundTime(best)
}
function laneTitle7(i){return channels[S.lanes[i]]+' '+S.lanes.slice(0,i+1).filter(t=>t===S.lanes[i]).length}
function zoomTime7(el,factor,x){
 const view=el.querySelector('.tlView'),r=view.getBoundingClientRect()
 const dx=x===undefined?view.clientWidth/2:Math.max(0,(x-r.x)/zoom7(el.ownerDocument))
 const pos=(view.scrollLeft+dx)/trackZoom
 trackZoom=S.zoomTime=Math.max(1,Math.min(16,Math.round(trackZoom*factor*100)/100))
 timeline(el);el.querySelector('.tlView').scrollLeft=pos*trackZoom-dx;save();return true
}
function clipMenu7(doc,html,x,y){
 doc.querySelector('.clipMenu7')?.remove()
 const menu=doc.createElement('div');menu.className='clipMenu7'
 menu.innerHTML=html;doc.body.append(menu)
 const z=zoom7(doc)
 menu.style.left=Math.max(5,Math.min(x/z,doc.defaultView.innerWidth/z-menu.offsetWidth-6))+'px'
 menu.style.top=Math.max(5,Math.min(y/z,doc.defaultView.innerHeight/z-menu.offsetHeight-6))+'px'
}
function trackAct7(a,raw,i,el,c){
 const doc=el.ownerDocument,r=launch?.getBoundingClientRect()
 if(a==='tlNew'||a==='tlLane'){
  const html=channels.map((t,n)=>btn('tlTrack:'+n,'新增'+t+'轨道','Plus')).join('')
  clipMenu7(doc,a==='tlNew'?html:btn('tlTrack:'+S.lanes[i],'新增同类轨道','Plus')+btn('tlSize:'+i,'恢复默认高度','ArrowUpDown')+btn('tlRemove:'+i,'删除空轨道','Trash2'),r.x,r.bottom);return true
 }
 if(a==='tlTrack'){
  pushEdit();targetLane=S.lanes.push(i)-1
 }else if(a==='tlSize'){pushEdit();delete S.heights[i]}
 else if(a==='tlRemove'){
  if(S.clips.some(v=>v.lane===i))return say('请先移走或删除轨道上的片段'),true
  if(S.lanes.filter(k=>k===S.lanes[i]).length<2)return say('每种类型保留一条基础轨道'),true
  pushEdit();S.lanes.splice(i,1);S.clips.forEach(c=>{if(c.lane>i)c.lane--})
  const h={};S.lanes.forEach((_,k)=>h[k]=S.heights[k>=i?k+1:k]);S.heights=h;targetLane=0
 }else if(a==='tlCut'&&c){
  pushEdit();clipBoard={...c,type:S.lanes[c.lane]};S.clips=S.clips.filter(v=>v!==c);selectedClip=null
 }else if(a==='tlSpeed'&&c){
  const len=roundTime(c.len*(c.rate||1)/i)
  if(len<.2)return say('变速后的片段太短'),true
  pushEdit();const delta=len-c.len
  if(delta>0)S.clips.filter(v=>v.lane===c.lane&&v.start>c.start).forEach(v=>v.start=roundTime(v.start+delta))
  c.len=len;c.rate=i
 }else if(a==='tlMark'){
  const t=roundTime(seconds);pushEdit()
  if(S.marks.includes(t))S.marks=S.marks.filter(v=>v!==t)
  else S.marks.push(t)
  S.marks.sort((a,b)=>a-b)
 }else if(a==='tlCue'){seconds=S.marks[i];paint();return true}
 else return false
 timeline(el);save()
 if(a==='tlTrack')el.querySelector('.laneName7[data-lane="'+targetLane+'"]').scrollIntoView({block:'nearest'})
 return true
}
function bindTracks7(doc){
 doc.addEventListener('pointerdown',e=>{
  if(e.target.closest('.clipMenu7'))return
  doc.querySelector('.clipMenu7')?.remove()
  const handle=e.target.closest('[data-size7]')
  if(!handle||e.button!==0)return
  e.preventDefault()
  const i=+handle.dataset.size7,el=refs.timeline,z=zoom7(doc),old=S.heights[i]||40,before=editPoint()
  handle.setPointerCapture(e.pointerId)
  handle.onpointermove=m=>{
   S.heights[i]=Math.max(22,Math.min(185,Math.round(old+(m.clientY-e.clientY)/z)))
   const rows='23px '+[...el.querySelectorAll('.laneName7')].map(b=>(S.heights[b.dataset.lane]||40)+'px').join(' ')
   for(const g of el.querySelectorAll('.tlNames,.trackGrid'))g.style.gridTemplateRows=rows
  }
  handle.onlostpointercapture=()=>{if((S.heights[i]||40)!==old)pushEdit(before);timeline(el);save()}
 },true)
 doc.addEventListener('contextmenu',e=>{
  const grid=e.target.closest('.trackGrid')
  if(!grid)return
  e.preventDefault()
  activeEdit=true
  const el=refs.timeline,r=grid.getBoundingClientRect(),b=e.target.closest('.piece'),lane=e.target.closest('.lane6')
  if(e.target.closest('.cue7')){
   seconds=S.marks[+e.target.closest('.cue7').dataset.a.split(':')[1]];editAct('tlMark');return
  }
  seconds=snapTime(bounded((e.clientX-r.x)*duration()/r.width,duration()),r,duration(),e)
  if(lane)targetLane=+lane.dataset.lane
  if(b)selectedClip=b.dataset.clip
  const c=currentClip();timeline(el)
  const item=(key,label,shortcut,icon)=>`<button data-a="${key}">${I(icon)}${label}<kbd>${shortcut}</kbd></button>`
  let html=b?item('tlCut','剪切','Ctrl X','Scissors')+item('tlCopy','复制','Ctrl C','Copy')+item('tlDup','复制一份','Ctrl D','CopyPlus')+item('tlSplit','在此切分','S','SplitSquareHorizontal'):''
  if(clipBoard)html+=item('tlPaste','粘贴','Ctrl V','ClipboardPaste')
  if(b)html+='<small title="减速时，同轨后续片段相应后移">片段倍速</small><div class="rates7">'+[.5,.75,1,1.5,2].map(v=>btn('tlSpeed:'+v,v+'×','',(c.rate||1)===v?'sel':'')).join('')+'</div>'
  html+=item('tlMark',S.marks.includes(seconds)?'移除标记':'添加标记','M','Flag')
  if(b)html+=item('tlDelete','删除','Del','Trash2')
  clipMenu7(doc,html,e.clientX,e.clientY)
 })
 doc.addEventListener('click',e=>{if(e.target.closest('.clipMenu7'))e.target.closest('.clipMenu7').remove()},true)
 doc.addEventListener('keydown',e=>{
  const m=doc.querySelector('.clipMenu7')
  if(!m)return
  m.remove()
  if(e.key==='Escape')e.stopImmediatePropagation()
 },true)
 doc.addEventListener('wheel',e=>{
  const view=e.target.closest('.tlView')
  if(!view||e.ctrlKey)return
  if(!e.altKey&&trackZoom<=1)return
  e.preventDefault()
  if(e.altKey)zoomTime7(refs.timeline,Math.exp(-Math.sign(e.deltaY)*.21),e.clientX)
  else view.scrollLeft+=(e.deltaX||e.deltaY)*(e.deltaMode===1?20:1)
 },{passive:false})
}

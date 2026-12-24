S.lanes??=[0,1,2];S.heights??={};S.marks??=[];let targetLane=0
const channels=['人声','字幕','背景音']
S.clips??=[]
let selectedClip=S.clips[0]?.id,clipBoard,clipDrag,trackZoom=S.zoomTime||1,activeEdit=false
const edits=[],redos=[],currentClip=()=>S.clips.find(c=>c.id===selectedClip)
const endClip=c=>c.start+c.len,roundTime=v=>Math.round(v*10)/10
const duration=()=>Math.max(30,...S.marks.map(v=>Math.ceil((v+.1)/10)*10),...S.clips.map(c=>Math.ceil(endClip(c)/10)*10))
const tc=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+(v%60).toFixed(1).padStart(4,'0')
function editPoint(){
 return {clips:structuredClone(S.clips),lanes:[...S.lanes],marks:[...S.marks],heights:{...S.heights},selectedClip}
}
function pushEdit(v=editPoint()){
 edits.push(v);if(edits.length>80)edits.shift();redos.length=0
}
function paint(){
 const el=refs.timeline;if(!el)return
 seconds=Math.min(duration(),Math.max(0,seconds))
 el.querySelector('.timeRead').textContent=tc(seconds)
 el.querySelector('.needle').style.left=(100*seconds/duration())+'%'
 const b=el.querySelector('[data-a=playline]')
 if(b.dataset.play!==String(!!playTimer)){b.dataset.play=String(!!playTimer);b.innerHTML=I(playTimer?'Pause':'Play');b.title=playTimer?'暂停':'播放时间线预览'}
}
function timeline(el){
 const D=duration(),clip=currentClip(),old=el.querySelector('.tlView')?.scrollLeft||0
 const tool=(act,icon,label,disabled=false)=>`<button data-a="${act}" class="icon" title="${label}" aria-label="${label}" ${disabled?'disabled':''}>${I(icon)}</button>`
 const order=S.lanes.map((_,i)=>i).sort((a,b)=>S.lanes[a]-S.lanes[b])
 const height=i=>S.heights[i]||40
 const rowStyle='style="grid-template-rows:23px '+order.map(i=>height(i)+'px').join(' ')+'"'
 const tickStep=Math.max(1,Math.ceil(D/(6*trackZoom)))
 const wave=Array.from({length:70},(_,i)=>'<i style="height:'+Math.round(3+Math.abs(Math.sin(i*.53)*Math.cos(i*.17))*21)+'px"></i>').join('')
 const block=c=>`<div role="button" tabindex="0" class="piece ${c.id===selectedClip?'chosen':''}" data-clip="${c.id}" title="${esc(c.text)} · ${tc(c.start)} – ${tc(endClip(c))} · 双击编辑" style="left:${100*c.start/D}%;width:${c.len*100/D}%"><span class="edge" data-edge="left"></span>${S.lanes[c.lane]===1?'':'<div class="wave6">'+wave+'</div>'}<span>${esc(c.text)}${c.rate&&c.rate!==1?'　'+c.rate+'×':''}</span><span class="edge" data-edge="right"></span></div>`
 el.innerHTML=`<div class="tlActions"><div class="row">${tool('playline','Play','播放时间线预览')}<b class="timeRead"></b>${tool('tlUndo','Undo2','撤销 Ctrl+Z',!edits.length)+tool('tlRedo','Redo2','重做 Ctrl+Y',!redos.length)}<span class="divider"></span>${tool('tlSplit','SplitSquareHorizontal','在播放头切分 S',!clip)+tool('tlCut','Scissors','剪切 Ctrl+X',!clip)+tool('tlCopy','Copy','复制 Ctrl+C',!clip)+tool('tlPaste','ClipboardPaste','粘贴到播放头 Ctrl+V',!clipBoard)+tool('tlDup','CopyPlus','复制一份 Ctrl+D',!clip)+tool('tlDelete','Trash2','删除 Delete',!clip)}<span class="divider"></span>${tool('tlMinus','Minus','缩小',trackZoom<=1)+tool('tlPlus','Plus','放大',trackZoom>=16)+tool('tlMark','Flag','添加或移除标记 M')+btn('snapTime',S.snap===false?'吸附关':'吸附开','Magnet','mini '+(S.snap===false?'':'sel'),'吸附到标记 · Shift 临时关闭')+btn('renderTime','导出','Download','mini box','渲染有源片段及字幕')}</div>
 <small>M 标记 · Shift 忽略吸附 · Alt + 滚轮缩放</small></div>
 <div class="tlMain"><div class="tlNames" ${rowStyle}><button data-a="tlNew" title="新增轨道">${I('Plus')} 新轨道</button>${order.map(i=>`<div class="laneName7" data-lane="${i}"><button title="轨道选项" data-a="tlLane:${i}">${laneTitle7(i)}</button>${ico('tlAdd:'+i,'Plus','插入片段')}<i title="上下拖动调整轨道高度" data-size7="${i}"></i></div>`).join('')}</div><div class="tlView"><div class="trackGrid" style="width:${trackZoom*100}%;grid-template-rows:23px ${order.map(i=>height(i)+'px').join(' ')}">
 <div class="tickRow">${Array.from({length:Math.ceil(D/tickStep)},(_,i)=>`<span style="left:${i*tickStep*100/D}%">${tc(i*tickStep).slice(0,-2)}</span>`).join('')}</div>
 ${S.marks.map((v,n)=>`<button class="cue7" title="标记 ${tc(v)} · 单击跳转，右击删除" style="left:${v*100/D}%" data-a="tlCue:${n}">${n+1}</button>`).join('')}${order.map(i=>`<div class="lane6" data-lane="${i}" data-type="${S.lanes[i]}">${S.clips.filter(c=>c.lane===i).map(block).join('')}</div>`).join('')}<div class="needle"></div></div></div></div>
 <div class="editLabel">${clip?`<input aria-label="片段文字" value="${esc(clip.text)}" maxlength="180"><small>${tc(clip.start)} – ${tc(endClip(clip))} · ${clip.len.toFixed(1)} 秒</small>`:'点击片段编辑，点击轨道名称插入新片段'}</div>`
 el.querySelector('.tlView').scrollLeft=old
 paint()
}
function insertClip(c,at){
 const ordered=S.clips.filter(v=>v.lane===c.lane).sort((a,b)=>a.start-b.start)
 for(const v of ordered)if(at<roundTime(endClip(v))&&roundTime(at+c.len)>v.start)at=roundTime(endClip(v))
 const row={...c,id:makeId(),start:at};S.clips.push(row);selectedClip=row.id;seconds=at
}
function editAct(a,raw,i){
 if(!a.startsWith('tl')&&a!=='playline')return false
 const el=refs.timeline,c=currentClip()
 if(!el)return true
 if(a==='playline'){
  if(playTimer)stopPreview()
  else{
   if(seconds>=duration())seconds=0
   playTimer=setInterval(()=>{
    seconds=roundTime(seconds+.1)
    if(seconds>=duration()||!refs.timeline)stopPreview()
    else syncPreview()
    paint()
   },100)
   syncPreview()
  }
  paint();return true
 }
 if(a==='tlUndo'||a==='tlRedo'){
  let src=a==='tlUndo'?edits:redos,to=a==='tlUndo'?redos:edits
  if(src.length){to.push(editPoint());const v=src.pop();S.clips=v.clips;S.lanes=v.lanes;S.marks=v.marks;S.heights=v.heights;selectedClip=v.selectedClip;targetLane=currentClip()?.lane??0}
 }else if(trackAct7(a,raw,i,el,c))return true
 else if(a==='tlCopy'&&c){clipBoard={...c,type:S.lanes[c.lane]};say('已复制片段 · 在时间线上定位后粘贴')}
 else if(a==='tlPaste'&&clipBoard){pushEdit();insertClip({...clipBoard,lane:S.lanes[targetLane]===clipBoard.type?targetLane:S.lanes.indexOf(clipBoard.type)},roundTime(seconds))}
 else if(a==='tlDup'&&c){pushEdit();insertClip(c,roundTime(endClip(c)))}
 else if(a==='tlDelete'&&c){pushEdit();S.clips=S.clips.filter(v=>v!==c);selectedClip=null}
 else if(a==='tlAdd'&&S.lanes[i]!==1){importTrack(i,seconds);return true}
 else if(a==='tlAdd'){pushEdit();insertClip({lane:i,text:'新建'+channels[S.lanes[i]],len:3},roundTime(seconds))}
 else if(a==='tlSplit'&&c){
  const split=roundTime(seconds)
  if(roundTime(split-c.start)<.2||roundTime(endClip(c)-split)<.2){say('将播放头移到选中的片段内部再切分');return true}
  pushEdit();const last=endClip(c);c.len=roundTime(split-c.start);insertClip({...c,len:roundTime(last-split),offset:(c.offset||0)+c.len*(c.rate||1)},split)
 }else if(a==='tlPlus'||a==='tlMinus')return zoomTime7(el,a==='tlPlus'?1.4:1/1.4)
 else return true
 timeline(el);save()
 if(['tlPaste','tlDup','tlAdd'].includes(a))el.querySelector('.chosen')?.scrollIntoView({inline:'nearest',block:'nearest'})
 return true
}
function bindEditor(doc){
 bindTracks7(doc)
 doc.addEventListener('dblclick',e=>{
  const t=e.target.closest('.piece')
  if(!t)return
  selectedClip=t.dataset.clip
  timeline(refs.timeline)
  refs.timeline.querySelector('.editLabel input')?.select()
 })
 doc.addEventListener('pointerdown',e=>{
  activeEdit=!!e.target.closest('.timeline')
  const grid=e.target.closest('.trackGrid');if(!grid||e.button!==0||e.altKey||e.target.closest('.cue7'))return
  const lane=e.target.closest('.lane6');if(lane)targetLane=+lane.dataset.lane
  doc.activeElement?.blur()
  e.preventDefault()
  const piece=e.target.closest('.piece'),r=grid.getBoundingClientRect(),D=duration()
  seconds=snapTime(bounded((e.clientX-r.x)*D/r.width,D),r,D,e);paint()
  if(!piece&&e.target.closest('.tickRow')){
    grid.setPointerCapture(e.pointerId)
    grid.onpointermove=m=>{seconds=snapTime(bounded((m.clientX-r.x)*D/r.width,D),r,D,m);paint()}
    grid.onlostpointercapture=()=>{grid.onpointermove=grid.onlostpointercapture=null}
  }
  if(!piece)return
  selectedClip=piece.dataset.clip
  grid.querySelectorAll('.piece').forEach(b=>b.classList.toggle('chosen',b===piece))
  const c=currentClip()
  const row=S.clips.filter(v=>v.lane===c.lane&&v!==c)
  const min=Math.max(0,...row.filter(v=>v.start<c.start).map(endClip)),max=Math.min(D,...row.filter(v=>v.start>c.start).map(v=>v.start))
  const start=c.start,end=endClip(c),before=editPoint(),edge=e.target.dataset.edge
  let nextLane=c.lane
  piece.setPointerCapture(e.pointerId)
  const src=c.offset||0
  piece.onpointermove=ev=>{
   const dt=(ev.clientX-e.clientX)*D/r.width
   if(!edge){
    const dest=doc.elementsFromPoint(ev.clientX,ev.clientY).find(n=>n.matches('.lane6')&&n.closest('.trackGrid')===grid)
    nextLane=dest&&+dest.dataset.type===S.lanes[c.lane]?+dest.dataset.lane:c.lane
    grid.querySelectorAll('.lane6').forEach(n=>n.classList.toggle('dest7',nextLane!==c.lane&&n===dest))
   }
   if(edge==='left'){
    c.start=snapTime(start+dt,r,D,ev,c.job?Math.max(min,start-src/(c.rate||1)):min,end-.2)
    c.len=roundTime(end-c.start);c.offset=Math.max(0,src+(c.start-start)*(c.rate||1))
   }else if(edge==='right'){
    c.len=roundTime(snapTime(end+dt,r,D,ev,start+.2,max)-start)
   }else{
    c.start=snapTime(start+dt,r,D,ev,nextLane===c.lane?min:0,(nextLane===c.lane?max:D)-c.len,c.len)
   }
   grid.querySelectorAll('.cue7').forEach((b,i)=>b.classList.toggle('snapped',S.marks[i]===c.start||S.marks[i]===roundTime(endClip(c))))
   piece.style.left=100*c.start/D+'%';piece.style.width=100*c.len/D+'%'
   piece.title=tc(c.start)+' – '+tc(endClip(c))
   const hint=refs.timeline.querySelector('.editLabel small');if(hint)hint.textContent=piece.title
  }
  piece.onlostpointercapture=()=>{
   grid.querySelectorAll('.snapped').forEach(b=>b.classList.remove('snapped'))
   if(nextLane!==c.lane){
    if(S.clips.some(v=>v.lane===nextLane&&roundTime(endClip(v))>c.start&&v.start<roundTime(endClip(c)))){c.start=start;say('目标位置已有片段，请移到空白区域')}
    else{c.lane=targetLane=nextLane;pushEdit(before);save()}
    timeline(refs.timeline);return
   }
   if(c.start!==start||Math.abs(c.len-(end-start))>.001){pushEdit(before);save()}
   const label=refs.timeline?.querySelector('.editLabel')
   if(!label)return
   if(!label.querySelector('input'))timeline(refs.timeline)
   else{
    label.querySelector('input').value=c.text;label.querySelector('small').textContent=tc(c.start)+' – '+tc(endClip(c))+' · '+c.len.toFixed(1)+' 秒'
    refs.timeline.querySelectorAll('[data-a=tlCopy],[data-a=tlSplit],[data-a=tlDelete],[data-a=tlDup]').forEach(b=>b.disabled=false)
    refs.timeline.querySelector('[data-a=tlUndo]').disabled=!edits.length
    refs.timeline.querySelector('[data-a=tlRedo]').disabled=!redos.length
   }
   piece.onpointermove=null;piece.onlostpointercapture=null
  }
 })
 doc.addEventListener('change',e=>{
  if(!e.target.matches('.editLabel input'))return
  const c=currentClip()
  if(!c)return
  const value=e.target.value.trim()
  e.target.value=value||c.text
  if(!value||value===c.text)return
  pushEdit()
  c.text=value
  const el=refs.timeline,piece=el.querySelector('.piece.chosen')
  if(piece){
   piece.querySelector('span:not(.edge)').textContent=value
   piece.title=value+' · '+tc(c.start)+' – '+tc(endClip(c))+' · 双击编辑'
  }
  el.querySelector('[data-a=tlUndo]').disabled=false
  el.querySelector('[data-a=tlRedo]').disabled=true
  save()
 })
 doc.addEventListener('keydown',e=>{
  if(!activeEdit||!refs.timeline||refs.timeline.ownerDocument!==doc||!refs.timeline.getClientRects().length||popup||e.isComposing||e.altKey)return
  if(e.target.matches('input,textarea,select')){if(e.key==='Enter'&&e.target.matches('.editLabel input'))e.target.blur();return}
  const a=e.ctrlKey?{z:e.shiftKey?'tlRedo':'tlUndo',y:'tlRedo',x:'tlCut',c:'tlCopy',v:'tlPaste',d:'tlDup'}[e.key.toLowerCase()]:{Delete:'tlDelete',Backspace:'tlDelete',' ':'playline',s:'tlSplit',m:'tlMark',M:'tlMark',S:'tlSplit'}[e.key]
  if(a){e.preventDefault();editAct(a)}
 })
}

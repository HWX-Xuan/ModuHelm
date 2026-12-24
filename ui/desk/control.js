function perfAct(a,raw,i,x,e){
 if(!a.startsWith('perf'))return false
 const k=x.closest('[data-panel]')?.dataset.panel,p=prefs(k)
 hoverPerf.delete(k)
 if(a==='perfStyle')p.style=raw
 if(a==='perfSettings')editPerf.has(k)?editPerf.delete(k):editPerf.add(k)
 if(a==='perfDevice')p.device=raw
 if(a==='perfPause')freeze.has(k)?freeze.delete(k):freeze.set(k,[...buffer])
 if(a==='perfReset')S.presentation[k]=structuredClone(perfDefaults)
 renderPerformance(k);save();track();return true
}
function bindPerformance(doc){
 doc.addEventListener('change',e=>{
  const x=e.target,k=x.closest('.monitor')?.dataset.panel
  if(!k)return
  const p=prefs(k)
  if(x.dataset.pf)p[x.dataset.pf]=x.dataset.pf==='device'?x.value:+x.value
  else if(x.dataset.metric){
   p.metrics=x.checked?[...p.metrics,x.dataset.metric]:p.metrics.filter(n=>n!==x.dataset.metric)
  }else return
  hoverPerf.delete(k);renderPerformance(k);save();track()
 })
 doc.addEventListener('pointermove',e=>{
  if(e.target.tagName!=='CANVAS')return
  const canvas=e.target,el=canvas.closest('.monitor'),card=canvas.closest('[data-sensor]')
  if(!el||!card)return
  const id=el.dataset.panel;if(!hoverFrames.has(id))hoverFrames.set(id,[...(freeze.get(id)||buffer)])
  const series=snapshotData(id),b=canvas.getBoundingClientRect()
  const t=Math.round(bounded((e.clientX-b.x)/b.width,1)*(series.length-1))
  if(hoverPerf.get(id)!==t){hoverPerf.set(id,t);updateCharts(id)}
  const tip=el.querySelector('.perfTip'),s=series[t],m=s.metrics[card.dataset.sensor][canvas.parentNode.dataset.stat]
  tip.textContent=new Date(s.at).toLocaleTimeString('zh-CN')+'　'+m.desc+' '+displayVal(m)+' '+m.unit
  tip.hidden=false
  const rect=el.getBoundingClientRect(),scale=rect.width/el.offsetWidth
  tip.style.left=Math.max(3,Math.min((e.clientX-rect.x)/scale+8,el.clientWidth-tip.offsetWidth-6))+'px'
  tip.style.top=el.scrollTop+Math.max(3,(e.clientY-rect.y)/scale-40)+'px'
 })
 doc.addEventListener('pointerout',e=>{
  if(e.target.tagName!=='CANVAS')return
  const el=e.target.closest('.monitor')
  if(!el)return
  const k=el.dataset.panel
  hoverFrames.delete(k);hoverPerf.delete(k);el.querySelector('.perfTip').hidden=true;updateCharts(k)
 })
}
const watchChart=new ResizeObserver(list=>{
 for(const {target} of list){
  const k=target.dataset.panel
  if(target===refs[k]&&target.clientWidth)updateCharts(k)
 }
})

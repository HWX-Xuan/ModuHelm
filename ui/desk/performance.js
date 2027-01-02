const styleNames={trend:'趋势',dial:'仪表',table:'表格',compact:'迷你'}
const styleIcon={trend:'ChartSpline',dial:'Gauge',table:'Table2',compact:'Rows3'}
const buffer=[],freeze=new Map(),editPerf=new Set(),hoverPerf=new Map()
const perfDefaults={style:'trend',device:'all',window:60,rate:1,threshold:85,metrics:['usage','memory','temp','power','band','shared']}
function prefs(id){
 const v=S.presentation[id]??={}
 for(const k in perfDefaults)v[k]??=structuredClone(perfDefaults[k])
 return v
}
function machines(){
 const {cpus,gpus}=hardware()
 return [...cpus.map((c,i)=>({id:'c'+i,label:'CPU '+i,title:esc(c.name),icon:'Cpu',tone:['#70acff','#53c5ed'][i%2]})),
 {id:'ram',label:'RAM',title:'系统内存',icon:'MemoryStick',tone:'#50d6b0'},
 ...gpus.map((g,i)=>({id:'g'+i,label:'GPU '+i,title:esc(g.name),icon:'Gpu',tone:['#b498ff','#f092c5'][i%2]}))]
}
const bounded=(x,max=100)=>Math.max(0,Math.min(x,max))
function sample(at){
 const {gpus,cpus,ram}=hardware(),metrics={}
 const add=(id,key,desc,val,limit,unit,primary=false)=>{if(Number.isFinite(val)&&limit>0)(metrics[id]??={})[key]={key,desc,val:bounded(val,limit),limit,unit,primary}}
 cpus.forEach((c,i)=>{
  add('c'+i,'usage','负载',c.usage,100,'%',true)
  if(c.mhz)add('c'+i,'freq','频率',c.mhz/1000,Math.max(6,c.mhz/1000),'GHz')
 })
 add('ram','memory','已用内存',ram,hw.system?.total/1024,'GiB',true)
 add('ram','free','可用内存',hw.system?.free/1024,hw.system?.total/1024,'GiB')
 if(hw.system?.shared!=null)add('ram','shared','共享显存',hw.system.shared/1024,hw.system.total/1024,'GiB')
 gpus.forEach((g,i)=>{
  add('g'+i,'usage','负载',g.usage,100,'%',true)
  add('g'+i,'memory','专用显存',g.used,g.total,'GiB',true)
  add('g'+i,'temp','温度',g.temp,110,'°C')
  add('g'+i,'power','功耗',g.power,Math.max(300,g.power),'W')
 })
 for(const d of machines())if(!metrics[d.id])metrics[d.id]={usage:{key:'usage',desc:'等待读数',val:0,limit:100,unit:'',primary:true,missing:true}}
 return {at,metrics}
}
function restartSamples(){
 buffer.length=0;hoverFrames.clear();freeze.clear();hoverPerf.clear()
 buffer.push(sample(Date.now()))
}
function latest(){if(!buffer.length)restartSamples();return buffer.at(-1)}
function syncHardware(){
 freeze.clear();restartSamples();chrome();track()
}
function beginCharts(){
 let ticks=0
 setInterval(()=>{
  if(document.hidden&&![...detached.values()].some(d=>!d.w.closed&&!d.w.document.hidden))return
  buffer.push(sample(Date.now()))
  if(buffer.length>120)buffer.shift()
  updateStrip();ticks++
  for(const id of panels('monitor')){
   if(!freeze.has(id)&&!hoverPerf.has(id)&&!(ticks%prefs(id).rate)&&refs[id].offsetWidth)updateCharts(id)
  }
 },1000)
}
const displayVal=m=>m.missing?'—':m.val.toFixed(m.unit==='GiB'?1:m.unit==='GHz'?2:0)
const percent=m=>100*m.val/m.limit
function buildStrip(){
 if(buffer.length)buffer[buffer.length-1]=sample(Date.now())
 else restartSamples()
 const plugFoot=typeof pluginStatusbarSlotsHTML==='function'?pluginStatusbarSlotsHTML():''
 node('foot').innerHTML=`<div class="footLeft row"><div class="row">${ico('settings','Settings2','设置')+btn('guide','使用指南','CircleHelp','mini desktop')}</div><span id="pins7" class="row"></span><div id="tray7" hidden></div></div><button class="strip" data-a="hardware" draggable="true" title="打开性能管理器 · 也可拖入会话区">${I('GripVertical')}${machines().map(d=>`<span data-strip="${d.id}" class="ministat" style="--tone:${d.tone}"><b>${d.label}</b><em></em><i></i></span>`).join('')}</button><div class="row footRight">${plugFoot}${pendingJobWrites?btn('tasks','写入待完成 '+pendingJobWrites,'TriangleAlert','mini warn','有作业终态尚未写入数据库，请检查数据目录与磁盘空间，待写期间禁止重复执行'):''}${btn('tasks','任务 '+tasks.length+(wait.length?' · 等待 '+wait.length:''),'ListChecks','mini')+ico('news','Bell','通知与事件')}</div>`
 tray7();drawPins7();if(popup==='hardware'){quickAnchor=node('foot').querySelector('.strip');requestAnimationFrame(locateQuick)}
 updateStrip()
}
function updateStrip(){
 const s=latest()
 for(const el of node('foot').querySelectorAll('[data-strip]')){
  const d=s.metrics[el.dataset.strip],m=d?.memory||d?.usage||d?.freq;if(!m)continue
  const usage=d.usage?displayVal(d.usage)+d.usage.unit:''
  el.querySelector('em').textContent=d.memory?usage+'  '+displayVal(m)+'/'+m.limit.toFixed(1):usage
  el.querySelector('i').style.setProperty('--level',percent(m)+'%')
  el.classList.toggle('high',percent(m)>=85||d.usage?.val>=85)
 }
}
function flashMonitor(id){const el=refs[id];if(!el)return;el.classList.remove('rc2Locate');void el.offsetWidth;el.classList.add('rc2Locate');clearTimeout(el._rc2Hl);el._rc2Hl=setTimeout(()=>el.classList.remove('rc2Locate'),980)}
function revealMonitor(id){
 const p=dock.getPanel(id);if(!p)return false
 p.api.setActive()
 if(nativeOut.has(id))api('window',{action:'focusChild',label:nativeOut.get(id).label}).catch(()=>{})
 else detached.get(id)?.w.focus()
 flashMonitor(id);return true
}
function openPerformance(){
 const all=panels('monitor').filter(k=>k!=='peek')
 if(all.length){
  const want=prefs('monitor')
  const exact=all.find(k=>{const v=prefs(k);return v.device===want.device&&v.style===want.style})
  if(exact){revealMonitor(exact);return}
  const v=prefs(all[0])
  dialog('monitorChoice','已有性能监控面板',`<p>现有监控的设备或视图与当前选择不同（${esc(v.device)} / ${esc(styleNames[v.style]||v.style)}）。可以查看现有面板，或明确新建一个副本。</p><div class="row actions">${btn('close','返回','','box')+btn('focusMonitor:'+all[0],'查看现有面板','Eye','box')+btn('newMonitor','新建副本','Plus','primary')}</div>`)
  return
 }
 if(S.lock)return say('请解锁后添加性能面板')
 const size=Math.min(468,Math.round(innerHeight*.46))
 if(!dock.panels.length)add('monitor')
 else dock.addPanel({id:'monitor',component:'window',title:label('monitor'),minimumWidth:200,minimumHeight:118,initialHeight:size,position:{direction:'below'}})
 render()
}
function perfAdvanced(k,p){
 const opts=(id,values,suffix)=>`<select data-pf="${id}">${values.map(x=>`<option value="${x}" ${p[id]===x?'selected':''}>${x} ${suffix}</option>`).join('')}</select>`
 return `<div class="perfSettings">
 <div class="perfLine"><b>图表设置</b><label>时间范围 ${opts('window',[30,60,120],'秒')}</label><label>刷新间隔 ${opts('rate',[1,2,5],'秒')}</label><label>高占用提醒 ${opts('threshold',[70,80,85,90,95],'%')}</label>${btn('perfReset','还原','RotateCcw','mini')}</div>
 <div class="perfLine"><b>详情指标</b>${Object.entries({usage:'负载',memory:'内存 / 显存',temp:'温度',power:'功耗',freq:'频率',free:'可用',shared:'共享显存'}).map(([key,txt])=>`<label><input data-metric="${key}" type="checkbox" ${p.metrics.includes(key)?'checked':''}>${txt}</label>`).join('')}</div>
 <div class="perfLine">${btn('settings','加载保护','ShieldCheck','mini')}<small>物理 CPU、系统 RAM 与 NVIDIA 独显分开计量。共享显存计入系统内存。</small></div>
 </div>`
}
function renderPerformance(k){
 hoverFrames.delete(k)
 hoverPerf.delete(k)
 const el=refs[k],p=prefs(k),paused=freeze.has(k),devices=machines(),scroll=el.scrollTop
 if(!devices.some(d=>d.id===p.device))p.device='all'
 const selected=devices.filter(d=>d.id===p.device||p.device==='all')
 watchChart.observe(el);el.dataset.style=p.style;el.dataset.detail=p.device==='all'?'no':'yes'
 el.innerHTML=`<div class="perfTools">
 <div class="perfLine controls">${k==="peek"?peekHeader():p.device==="all"?"":btn("perfDevice:all","设备概览","ChevronLeft","mini")}<span class="sampleBadge ${paused?'paused':''}">${paused?'已暂停':'实时'} · ${p.window}s</span></div>
 <div class="perfLine tools5">${ico('perfPause',paused?'Play':'Pause',paused?'恢复刷新':'暂停刷新')+ico('perfSettings','SlidersHorizontal','自定义图表和硬件')+(k==='peek'?btn('dockPeek','停靠','PanelBottomOpen','mini box')+ico('close','X','收起'):ico('duplicate:'+k,'CopyPlus','复制性能面板')+ico('out:'+k,'ExternalLink','独立窗口'))}</div>
 </div>${editPerf.has(k)?perfAdvanced(k,p):''}
 <div class="graphGrid">${selected.map(d=>deviceHTML(d,p)).join('')}</div>
 ${p.device==='all'?'':detailFoot(selected[0],k)}
 <section class="perfActivity" hidden></section>
 <div class="perfTip" hidden></div>`
 el.scrollTop=scroll
 updateCharts(k)
}
function detailFoot(d,k){
 const cpu=hardware().cpus[+d.id.slice(1)]
 return `<div class="perfDetail"><div class="between wrap"><b>${d.title}</b>${btn('perfDevice:all','全部设备','ChevronLeft','mini')}</div><p>${d.id==='ram'?'共享显存计入 RAM。':d.id.startsWith('c')?esc(cpu?.socket)+' · '+cpu?.cores+' 核 / '+cpu?.threads+' 线程':'显卡设备独立采样，数据来自 nvidia-smi。'}</p>${btn('loaded','管理实例','Layers','mini')}</div>`
}
function deviceHTML(d,p){
 const ms=Object.values(latest().metrics[d.id]),detail=p.device!=='all'
 const selected=ms.filter(m=>detail?p.metrics.includes(m.key):m.primary)
 if(!selected.length)selected.push(ms[0])
 const summary=ms.filter(m=>!selected.includes(m)&&p.metrics.includes(m.key))
 const unit=m=>m.unit==='GiB'?'/ '+m.limit.toFixed(1)+' GiB':m.unit
 const plot=(m,i)=>{
  const tone=detail?['#6ca9ff','#b69aff','#f7af68','#52cca4','#70cfe8','#f28fbc'][i%6]:m.key==='memory'&&d.id!=='ram'?'#64cdd7':d.tone
  return `<div class="stat5" data-stat="${m.key}" style="--tone:${tone}">
    <div class="statHead"><span>${m.desc}</span><strong data-read></strong><small>${unit(m)}</small></div>
    ${p.style==='dial'?'<div class="arc"><b></b></div>':p.style==='table'?'<div class="bar5"><i></i></div>':'<canvas></canvas>'}
    <div class="statFoot"><span data-low></span><span data-high></span></div>
  </div>`
 }
 return `<article class="device5" style="--device:${d.tone}" data-sensor="${d.id}">
 <button class="devname" data-a="perfDevice:${detail?'all':d.id}" title="${detail?'返回所有设备':'展开设备详情'}">${I(d.icon)}<b>${d.label}</b><span class="ellipsis">${d.title}</span>${I(detail?'ChevronLeft':'ChevronRight')}</button>
 <div class="plots">${selected.map(plot).join('')}</div>
 ${summary.length?`<div class="sensorExtras">${summary.map(m=>`<span>${m.desc} <b data-extra="${m.key}"></b></span>`).join('')}</div>`:''}</article>`
}
function snapshotData(k){
 const data=hoverFrames.get(k)||freeze.get(k)||buffer
 return data.slice(-prefs(k).window)
}
function performanceSummary(el,p,last){
 const host=el.querySelector('.perfActivity')
 if(!host)return
 const show=el.clientHeight>590&&p.device==='all'&&p.style!=='compact'
 el.classList.toggle('monitorRoom',show)
 host.hidden=!show
 if(!show)return
 const row=(label,value,bar='')=>'<div class="perfEntry"><span>'+esc(label)+'</span><b>'+esc(String(value))+'</b>'+bar+'</div>'
 const block=(title,body)=>'<section class="perfBlock"><strong>'+title+'</strong>'+body+'</section>'
 const free=Object.entries(last.metrics).map(([id,d])=>{
  const m=d.memory
  if(!m)return ''
  return row(id==='ram'?'系统内存':'GPU '+id.slice(1)+' 专用显存',(m.limit-m.val).toFixed(1)+' GiB 可用','<progress aria-label="可用容量" value="'+(m.limit-m.val)+'" max="'+m.limit+'"></progress>')
 }).join('')
 const models=services.flatMap((m,i)=>m&&(m.online||batchJob(i)||loadingJob(i))?[row(m.metadata?.alias||m.name,m.apiBusy?'API 使用中':modelStatus(i))]:[])
 const results=jobs.filter(j=>j.result?.tokens_s>0||j.result?.chars_s>0).slice(0,5).map(({input,result:r})=>row((input.model||'')+' · '+(r.first_ms!=null?'首字 '+Math.round(r.first_ms)+' ms':'已完成'),Number(r.tokens_s||r.chars_s).toFixed(1)+(r.tokens_s?' tok/s':' 字/秒')))
 const html=block('资源余量',free||'<small>等待读数</small>')+block('模型状态',models.join('')||'<small>暂无运行实例</small>')+block('最近推理',results.join('')||'<small>完成聊天或性能测试后显示速度与首字延迟</small>')
 if(host.lastSummary!==html){host.innerHTML=html;host.lastSummary=html}
}
function updateCharts(k){
 const el=refs[k],p=prefs(k),series=snapshotData(k),last=series[hoverPerf.get(k)]||series.at(-1)
 performanceSummary(el,p,last)
 const badge=el.querySelector('.sampleBadge');if(badge)badge.textContent=hoverPerf.has(k)?new Date(last.at).toLocaleTimeString('zh-CN'):(freeze.has(k)?'已暂停':'实时')+' · '+p.window+'s'
 for(const card of el.querySelectorAll('[data-sensor]')){
  const id=card.dataset.sensor,now=last.metrics[id]
  if(!now)continue
  for(const e of card.querySelectorAll('[data-extra]')){const m=now[e.dataset.extra];e.textContent=m?displayVal(m)+' '+m.unit:'—'}
  for(const plot of card.querySelectorAll('[data-stat]')){
   const key=plot.dataset.stat,m=now[key];if(!m)continue
   const ratio=percent(m),seq=series.map(s=>s.metrics[id]?.[key]?.val??m.val)
   plot.classList.toggle('limit',ratio>=p.threshold&&!['free','freq'].includes(key))
   plot.style.setProperty('--ratio',ratio+'%')
   plot.querySelector('[data-read]').textContent=displayVal(m)
   plot.querySelector('[data-low]').textContent='均值 '+displayVal({...m,val:seq.reduce((a,b)=>a+b,0)/seq.length})
   plot.querySelector('[data-high]').textContent='峰值 '+displayVal({...m,val:Math.max(...seq)})
   if(p.style==='dial')plot.querySelector('.arc b').textContent=Math.round(ratio)+'%'
   const c=plot.querySelector('canvas')
   if(c)drawCurve(c,seq,m.limit,hoverPerf.get(k))
  }
 }
}
function drawCurve(canvas,seq,lim,hover){
 const win=canvas.ownerDocument.defaultView
 if(!win)return
 const w=canvas.clientWidth,h=canvas.clientHeight,pixel=Math.min(3,win.devicePixelRatio*(win===window?S.scale/100:1))
 if(!w||!h)return
 const ctx=canvas.getContext('2d')
 canvas.width=Math.round(w*pixel);canvas.height=Math.round(h*pixel);ctx.scale(pixel,pixel)
 const color=win.getComputedStyle(canvas).color
 const isLight=['云白','暖砂'].includes(win.document.documentElement.dataset.theme)
 ctx.strokeStyle=isLight?'rgba(32,44,66,0.10)':'rgba(255,255,255,0.08)';ctx.lineWidth=1
 ctx.beginPath()
 for(let i=0;i<=4;i++){const y=(h-2)*i/4+.5;ctx.moveTo(0,y);ctx.lineTo(w,y)}
 for(let i=0;i<=6;i++){const x=Math.round(w*i/6)+.5;ctx.moveTo(x,0);ctx.lineTo(x,h)}
 ctx.stroke()
 const x=i=>w*i/Math.max(1,seq.length-1),y=v=>h-3-v/lim*(h-6)
 ctx.beginPath();seq.forEach((v,i)=>ctx.lineTo(x(i),y(v)))
 ctx.lineWidth=1.8;ctx.strokeStyle=color;ctx.lineJoin='round';ctx.stroke()
 ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath()
 const fill=ctx.createLinearGradient(0,0,0,h);fill.addColorStop(0,color);fill.addColorStop(1,'transparent')
 ctx.globalAlpha=isLight?.22:.32;ctx.fillStyle=fill;ctx.fill();ctx.globalAlpha=1
 if(hover!==undefined){
  ctx.beginPath();ctx.moveTo(x(hover),0);ctx.lineTo(x(hover),h);ctx.strokeStyle=isLight?'rgba(32,44,66,0.45)':'rgba(255,255,255,0.56)';ctx.lineWidth=1;ctx.stroke()
  ctx.beginPath();ctx.arc(x(hover),y(seq[hover]),3,0,2*Math.PI);ctx.fillStyle=color;ctx.fill()
 }
}

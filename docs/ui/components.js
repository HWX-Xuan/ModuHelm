const modeIcons={'聊天':'MessageSquare','Agent':'Bot','预设':'Layers'}
const pickerModels=[
 {key:'base',name:'Qwen4 35B Basalt',alias:'Basalt 本地对话',repo:'local / qwen4-35b',size:'35B',format:'GGUF · Q4_K_M',engine:'Basalt',disk:21.8,mode:'聊天',caps:['文本','工具','推理'],status:'已加载',runs:2,recent:'刚刚',added:2,pinned:true},
 {key:'vision',name:'Qwen Vision',alias:'视觉识别',repo:'local / qwen-vision',size:'7B',format:'GGUF · Q5_K_M',engine:'llama.cpp',disk:5.62,mode:'聊天',caps:['文本','图像'],status:'未加载',runs:0,recent:'28 分钟前',added:4},
 {key:'tiny',name:'GPT-2 Tiny',alias:'测试服务',repo:'本机服务 / gpt2-tiny',size:'未知规模',format:'HTTP',engine:'OpenAI 兼容',disk:null,mode:'聊天',caps:['文本'],status:'外部服务',runs:0,recent:'昨天',added:3},
 {key:'asr',name:'Qwen ASR',alias:'音频转写',repo:'local / qwen-asr',size:'1.7B',format:'Safetensors',engine:'Transformers',disk:3.46,mode:'转写',caps:['音频','识别'],status:'按需运行',runs:0,recent:'3 天前',added:1}
]
const metricNames={stats:'会话统计',tokens:'Token 用量',peek:'上下文管理'}
const metricIcon={stats:'ChartNoAxesCombined',tokens:'Database',peek:'Gauge'}
function smallMenu(selected){
 return `<div class="compactList" role="group" aria-label="会话模式">${Object.keys(modeIcons).map(t=>B(`<span>${t}</span>${selected===t?ico('Check'):''}`,'pickOne','flat',modeIcons[t],`data-name="${t}" aria-pressed="${selected===t}"`)).join('')}</div><div class="modeFoot">正式会话首条消息后固定</div>`
}
function moreMenu(){
 return `<div class="compactList">${[['执行轨迹','goto:Trace','ListTree'],['上下文管理','goto:ContextPanel','Gauge'],['按需工具','goto:Tools','Wrench'],['编辑记忆','memory','BookOpen'],['重命名会话','rename','Pencil'],['卸载实例','unload','Power']].map(([s,a,i])=>(a==='unload'?line:'')+B(s,a,'flat',i)).join('')}</div>`
}
function popupHead(title,act='dismissQuick'){
 return `<div class="spread header"><h2>${title}</h2>${I('X','收起',act,'sm')}</div>`
}
function pickerMarkup(id='base'){
 return `<div class="richPicker" data-chosen="${id}">
 <div class="pair pickerSearch">${ico('Search')}<input class="grow" type="search" autocomplete="off" id="mf" placeholder="搜索模型、别名、引擎、能力或格式" aria-label="搜索模型">${I('X','收起模型列表','dismissQuick','sm')}</div>
 <div class="spread pickTools"><div class="pair filters" role="group" aria-label="筛选模型">${['全部','适用当前会话','已加载','置顶'].map((s,i)=>B(s,'filterModel','flat sm','',`data-filter="${i}" aria-pressed="${i===0}"`)).join('')}</div>
 <select class="field" aria-label="模型排序"><option>最近使用</option><option>文件大小 ↓</option><option>添加时间 ↓</option></select></div>
 <div class="pickRows"></div><div class="spread pickFoot"><small role="status"></small>${B('添加模型','demoAdd','sm','Plus')}</div>
 <div class="pickHelp">演示数据 · 单击选择，右键或更多查看管理操作。不会加载模型。</div></div>`
}
function paintPicker(el){
 const models=el._models??=pickerModels.map(m=>({...m}))
 const filter=el.querySelector('[data-filter][aria-pressed=true]').dataset.filter
 const search=el.querySelector('input').value.trim().toLowerCase().split(/\s+/)
 const sort=el.querySelector('select').selectedIndex
 const rows=models.filter(m=>[true,m.mode==='聊天',m.runs>0,!!m.pinned][filter]&&search.every(q=>[m.name,m.alias,m.repo,m.size,m.engine,m.format,m.mode,m.status,...m.caps].join(' ').toLowerCase().includes(q)))
 rows.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(sort===1?(b.disk??-1)-(a.disk??-1):sort===2?b.added-a.added:0))
 el.querySelector('.pickRows').innerHTML=rows.map(m=>{
 const sel=el.dataset.chosen===m.key
 return `<div class="pickItem ${sel?'chosen':''}" data-key="${m.key}">
 <div class="pickMain">
 <button class="modelLine" type="button" data-do="choose" data-value="${m.name}" aria-pressed="${sel}">
 <span class="ident"><span class="row"><b>${m.name}</b><small class="${m.runs?'ok':'sub'}">${m.status}${m.runs?' × '+m.runs:''}</small></span>
 <small>${m.repo} · ${m.size}</small><small>最近使用　${m.recent}</small></span>
 <span class="capList">${m.caps.map(v=>`<span title="示例能力 · 未实机验证">${v}</span>`).join('')}</span>
 <span class="tech"><span>${m.format}</span><small>${m.engine}</small></span>
 <span class="capacity"><span>${m.disk?m.disk.toFixed(2)+' GiB':'大小未知'}</span><small>${m.mode}</small></span></button>
 <div class="pickActs">${I('Pin',m.pinned?'取消置顶':'置顶','pinModel','sm',`aria-pressed="${!!m.pinned}"`)}${I('Ellipsis','管理 '+m.name,'modelOps','sm','aria-expanded="false"')}</div></div>
 <div class="pickOps" hidden><small>别名 · ${m.alias}　能力为演示值，未经实机验证。</small><div class="row">${B('复制名称','copyModelName','flat sm','Copy') }${B('配置预览','demoConfig','flat sm','Settings2') }${m.runs?B('实例 × '+m.runs,'demoRuns','flat sm','Layers'):''}</div><small data-detail></small></div></div>`
 }).join('')||'<p class="muted noModels">没有匹配项，请更换关键词或选择「全部」。</p>'
 el.querySelector('.pickFoot small').textContent=rows.length+' / '+models.length+' 个模型 · 置顶优先'
 if(bubble.contains(el))positionBubble()
}
function metricData(key,cached=false){
 if(key==='stats')return ['3 轮 · 8 步','总用时 12.6 秒',[['模型用时',12,'accent'],['工具用时',.6,'ok']],[
 ['模型用时','12.0 秒','accent'],['工具调用用时','0.6 秒','ok'],['平均首字延迟（TTFT）','320 ms'],['输出速度（TPS）','200 tok/s']
 ],'本会话累计 · 3 次对话请求，共 8 个已完成步骤。输出速度按 2,400 个输出 token 与模型用时计算。']
 if(key==='tokens')return ['12,400 tok','累计 · 3 次请求',[['输入',10000,'accent'],['输出',2400,'ok']],[
 ['累计输入','10,000','accent'],['累计输出','2,400','ok'],['缓存命中率',cached?'64.0%':'未知'],['未缓存输入',cached?'3,600':'未知'],['缓存读取',cached?'6,400':'未知']
 ],cached?'缓存读取计入输入，命中率按 6,400 / 10,000 计算。':'引擎未上报缓存明细，无法推算命中率。']
 return ['上下文 63%','约 5,120 / 8,192',[['已用',5120,'accent'],['剩余',3072,'hover']],[
 ['系统提示词','约 768'],['工具定义','约 256'],['对话消息','约 3,072'],['图片附件','无'],['输出预留','1,024']
 ],'最近一次请求 · 发送前估算，含输出预留。容量由引擎声明，未裁剪。']
}
function metricCard(key,cached=false,docked=false){
 const [hero,hint,parts,rows,foot]=metricData(key,cached)
 const title=key==='peek'?'上下文已用':metricNames[key]
 return `<section class="metricCard" data-metric="${key}"><div class="metricTitle spread"><b class="pair">${ico(metricIcon[key])}${title}</b><div class="pair">
 ${docked?'<small>专属 · 示例会话</small>':I('PanelRight','停靠'+metricNames[key],'dock','sm') }${I('X','关闭'+title,'closeMetric','sm')}</div></div>
 <div class="spread heroMetric"><strong>${hero}</strong><small>${hint}</small></div>
 <div class="partBar" aria-label="${parts.map(v=>v[0]+' '+v[1]).join('，')}">${parts.map(([,n,c])=>`<i style="flex:${n};background:var(--${c})"></i>`).join('')}</div>
 <dl>${rows.map(([n,v,c])=>`<dt>${c?`<i class="dot" style="color:var(--${c})"></i>`:''}${n}</dt><dd>${v}</dd>`).join('')}</dl>
 <div class="explain">${foot}</div>${key==='tokens'?B(cached?'演示未上报缓存':'演示有缓存数据','demoCache','flat sm','','aria-pressed="'+cached+'"'):''}</section>`
}
function telemetry(inline=false){
 return `<div class="telemetry" role="group" aria-label="会话指标">${['stats','tokens','peek'].map((k,i)=>B((i===2?'<i class="miniRing"></i>':'')+['3 轮 8 步','12.4k tok','上下文 63%'][i],k,'flat sm',i===2?'':metricIcon[k],`title="${metricNames[k]}" aria-expanded="${inline&&i===2}"`)).join('')}</div>`
}
function metricDemo(){return `<div class="metricDemo">${telemetry(true)}<div class="sampleStat">${metricCard('peek')}</div></div>`}
function metricShow(b,key){
 const demo=b.closest('.metricDemo')
 if(!demo){quick(b,metricNames[key],metricCard(key),'metric');return}
 const display=demo.querySelector('.sampleStat'),hide=b.getAttribute('aria-expanded')==='true'
 demo.querySelectorAll('.telemetry button').forEach(x=>x.setAttribute('aria-expanded',!hide&&x===b))
 display.innerHTML=hide?'':metricCard(key)
}
function metricClose(el){
 const demo=el.closest('.metricDemo')
 if(demo){const trigger=demo.querySelector('[aria-expanded=true]');if(trigger){metricShow(trigger,trigger.dataset.do);trigger.focus({preventScroll:true})}}
 else if(bubble.contains(el))closeQuick(true)
 else el.closest('.attached')?.remove()
}
function attachMetric(el){
 const key=el.dataset.metric,cached=el.querySelector('[data-do=demoCache]')?.getAttribute('aria-pressed')==='true'
 const host=el.closest('.example')||anchor?.closest('.example')
 if(!host)return
 if(key==='peek'){metricClose(el);if(!$('#ContextPanel'))go('ContextPanel');else{$('#ContextPanel').scrollIntoView();$('#ContextPanel [data-do=budget]').focus({preventScroll:true})}return}
 let pane=host.querySelector('.attached')
 if(!pane){pane=document.createElement('aside');pane.className='attached';host.querySelector('.sheet').append(pane)}
 pane.innerHTML=metricCard(key,cached,true)
 metricClose(el);pane.querySelector('button').focus({preventScroll:true});pane.scrollIntoView({block:'nearest'})
}


function componentAction(act,b){
 const picker=b.closest('.richPicker')
 switch(act){
 case 'pickOne':{
 const t=b.dataset.name
 const el=anchor;closeQuick(true);el.innerHTML=(el.dataset.do==='mode'?ico(modeIcons[t]):'')+esc(t)+ico('ChevronDown');break}
 case 'model':quick(b,'选择模型',pickerMarkup(b.dataset.selected||'base'),'picker');if(bubble.open)paintPicker(bubble.querySelector('.richPicker'));break
 case 'filterModel':selectButton(b);paintPicker(picker);break
 case 'pinModel':{
 const m=picker._models.find(m=>m.key===b.closest('.pickItem').dataset.key);m.pinned=!m.pinned;paintPicker(picker)
 picker.querySelector('[data-key="'+m.key+'"] [data-do=pinModel]')?.focus({preventScroll:true});break}
 case 'modelOps':{
 const ops=b.closest('.pickItem').querySelector('.pickOps')
 ops.hidden=!ops.hidden;b.setAttribute('aria-expanded',!ops.hidden)
 if(!ops.hidden)ops.scrollIntoView({block:'nearest'})
 break}
 case 'demoConfig':case 'demoRuns':case 'copyModelName':{
 const el=b.closest('.pickItem'),m=picker._models.find(v=>v.key===el.dataset.key)
 if(act==='copyModelName')copy(m.name)
 else el.querySelector('[data-detail]').textContent=act==='demoConfig'?m.engine+' · '+m.format+' · 示例只读':'实例 01 · GPU 0　实例 02 · GPU 1（示例）'
 break}
 case 'demoAdd':picker.querySelector('.pickFoot small').textContent='正式软件支持登记本地模型和外部服务。此处只作演示。';break
 case 'choose':{
 const key=b.closest('.pickItem').dataset.key
 const m=picker._models.find(m=>m.key===key)
 if(m.mode!=='聊天'){picker.querySelector('.pickFoot small').textContent='此模型用于'+m.mode+'，需要单独的会话。';return true}
 const el=anchor;el.dataset.selected=key;el.title=m.name+' · '+m.status
 if(el.matches('.center')){
 el.querySelector('b').textContent=m.name;el.querySelector('.dot').className='dot '+(m.runs?'ok':'sub')
 const power=el.closest('.chatbar').querySelector('.power')
 power.hidden=!m.runs
 }else el.innerHTML=ico('ChevronDown')+esc(m.name)
 closeQuick(true);break}
 case 'stats':case 'tokens':case 'peek':metricShow(b,act);break
 case 'closeMetric':metricClose(b.closest('.metricCard'));break
 case 'dock':{
 const el=b.closest('.metricCard')
 attachMetric(el);break}
 case 'demoCache':{
 const card=b.closest('.metricCard'),docked=!!card.closest('.attached'),holder=card.parentElement
 card.outerHTML=metricCard('tokens',b.getAttribute('aria-pressed')!=='true',docked)
 holder.querySelector('[data-do=demoCache]').focus({preventScroll:true})
 if(bubble.contains(holder))positionBubble();break}
 default:return false
 }
 return true
}
document.addEventListener('input',e=>{if(e.target.matches('.richPicker input'))paintPicker(e.target.closest('.richPicker'))})
document.addEventListener('change',e=>{if(e.target.matches('.richPicker select'))paintPicker(e.target.closest('.richPicker'))})
document.addEventListener('contextmenu',e=>{
 const row=e.target.closest('.pickItem')
 if(row){e.preventDefault();row.querySelector('[data-do=modelOps]').click()}
})
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return
 const el=e.target,container=el.closest('.richPicker,.compactList')
 if(!container)return
 const opts=[...container.querySelectorAll('.modelLine,.compactList button')]
 if(el.matches('.richPicker input')&&e.key==='Enter'){e.preventDefault();opts[0]?.click();return}
 if(!opts.length||!['ArrowUp','ArrowDown'].includes(e.key)||el.matches('select'))return
 e.preventDefault()
 const at=opts.indexOf(el)
 opts[at<0?(e.key==='ArrowDown'?0:opts.length-1):(at+(e.key==='ArrowDown'?1:-1)+opts.length)%opts.length].focus()
})

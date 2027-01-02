// Credentials stay in the transient editor. Saved credentials never return to JS.
const EFFORT_SEMANTIC=['off','none','low','medium','high','xhigh','max','ultra','on']
const EFFORT_LABELS={off:'无',none:'无',low:'Low',medium:'Medium',high:'High',xhigh:'xHigh',max:'Max',ultra:'Ultra',on:'开启'}
const EFFORT_ALL_CHOICES=[['off','无'],['low','Low'],['medium','Medium'],['high','High'],['xhigh','xHigh'],['max','Max'],['ultra','Ultra']]
function profileLevels(m){
 const raw=m?.reasoningProfile?.levels
 if(!raw)return []
 if(Array.isArray(raw))return raw.filter(x=>x&&x.id).map(x=>({id:String(x.id),label:String(x.label||EFFORT_LABELS[String(x.id).toLowerCase()]||x.id),value:x.value}))
 return Object.keys(raw).sort((a,b)=>{
  const ia=EFFORT_SEMANTIC.indexOf(a.toLowerCase()),ib=EFFORT_SEMANTIC.indexOf(b.toLowerCase())
  if(ia>=0&&ib>=0)return ia-ib
  if(ia>=0)return -1
  if(ib>=0)return 1
  return a.localeCompare(b)
 }).map(k=>({id:k,label:EFFORT_LABELS[k.toLowerCase()]||(k[0].toUpperCase()+k.slice(1)),value:raw[k]}))
}
function effortModelFor(r){
 let m=services[r.model]
 if(harnessMode(r)==='preset'){
  const preset=harnessPresets.find(p=>p.id===(S.agentPreset?.[r.id]||'builtin-general'))
  if(preset?.model)m=services.find(x=>x?.id===preset.model)
 }
 return m
}
function effortFor(r,m){
 const levels=profileLevels(m)
 if(!levels.length)return ''
 const v=r.efforts?.[m?.id]??m?.effort??''
 return v&&levels.some(x=>x.id===v)?v:''
}
function fastFor(r,m){return !!(m?.reasoningProfile?.fast&&r.fastModes?.[m?.id])}
function isUltraEffort(id){return String(id||'').toLowerCase()==='ultra'}
function effortTriggerInner(label,fast){
 return `${fast?`<span class="effortFastIcon">${I('Zap')}</span>`:''}<span class="effortText">${esc(label)}</span>${I('ChevronDown')}`
}
function effortPicker(r){
 const m=effortModelFor(r)
 const levels=profileLevels(m)
 if(!levels.length)return ''
 const val=effortFor(r,m),fast=fastFor(r,m),ultra=isUltraEffort(val)
 const label=val?(levels.find(x=>x.id===val)?.label||val):'默认'
 return `<button type="button" class="effortTrigger${ultra?' isUltra':''}${fast?' isFast':''}" data-a="effortMenu:${esc(r.id)}|${esc(m.id)}" aria-haspopup="dialog" aria-expanded="false" title="思考强度${fast?' · Fast 已开启':''}">${effortTriggerInner(label,fast)}</button>`
}
function openEffortMenu(raw,anchor){
 const [sid,mid]=raw.split('|'),r=entry(sid),m=services.find(x=>x?.id===mid)
 if(!r||!m)return
 const levels=profileLevels(m)
 if(!levels.length)return
 if(quickAnchor===anchor){close();return}
 const stops=[{id:'',label:'默认'},...levels]
 const val=effortFor(r,m),hasFast=!!m.reasoningProfile?.fast
 let idx=Math.max(0,stops.findIndex(x=>x.id===val))
 let fast=fastFor(r,m)
 const maxIdx=Math.max(1,stops.length-1)
 const ratioOf=n=>stops.length>1?(n/maxIdx):0
 const ultra=isUltraEffort(stops[idx].id)
 const particles=Array.from({length:12},(_,n)=>`<i style="--p:${(n*9+4)%92}%;--d:${(n%5)*0.42}s;--t:${2.1+(n%4)*0.5}s"></i>`).join('')
 const html=`<div class="effortPop${ultra?' isUltra':''}" data-sid="${esc(sid)}" data-mid="${esc(mid)}">
  <div class="effortPopHead">
   ${hasFast?`<button type="button" class="effortFastBtn${fast?' on':''}" data-ef-fast="1" aria-pressed="${fast}" title="${fast?'Fast 加速模式：已开启':'开启 Fast 加速模式'}" aria-label="切换 Fast 加速模式">${I('Zap')}</button>`:'<span class="effortHeadPad"></span>'}
   <b class="effortPopTitle">${esc(stops[idx].label)}</b>
   <span class="effortHeadPad"></span>
  </div>
  <div class="effortSliderWrap" role="slider" tabindex="0" aria-label="思考强度" aria-valuemin="0" aria-valuemax="${stops.length-1}" aria-valuenow="${idx}" aria-valuetext="${esc(stops[idx].label)}" style="--ratio:${ratioOf(idx)}">
   <div class="effortTrack">
    <div class="effortFill"></div>
    <div class="ultraParticles" aria-hidden="true">${particles}</div>
   </div>
   <div class="effortDots">${stops.map((s,n)=>`<button type="button" class="effortDotBtn${n===idx?' active':''}${n<idx?' covered':''}${isUltraEffort(s.id)?' ultraDot':''}" data-ef-idx="${n}" style="--pos:${ratioOf(n)}" title="${esc(s.label)}" aria-label="${esc(s.label)}"><i></i></button>`).join('')}</div>
   <div class="effortThumb" aria-hidden="true"></div>
  </div>
 </div>`
 if(!dropdown('effortMenu',anchor,html,'思考强度'))return
 const pop=layer.querySelector('.effortPop'),slider=pop.querySelector('.effortSliderWrap'),titleEl=pop.querySelector('.effortPopTitle')
 let hoverIdx=null
 const paintHead=()=>{
  const showIdx=hoverIdx!=null?hoverIdx:idx
  const st=stops[showIdx],isU=isUltraEffort(st.id)
  titleEl.textContent=st.label
  titleEl.classList.toggle('previewing',hoverIdx!=null&&hoverIdx!==idx)
  pop.classList.toggle('isUltraPreview',hoverIdx!=null&&isU&&!isUltraEffort(stops[idx].id))
 }
 const sync=(nextIdx,nextFast)=>{
  idx=Math.max(0,Math.min(stops.length-1,nextIdx));fast=!!nextFast
  const curStop=stops[idx],isU=isUltraEffort(curStop.id),ratio=ratioOf(idx)
  ;(r.efforts??={})[mid]=curStop.id
  if(hasFast)(r.fastModes??={})[mid]=fast
  save()
  pop.classList.toggle('isUltra',isU)
  slider.style.setProperty('--ratio',String(ratio))
  slider.setAttribute('aria-valuenow',String(idx))
  slider.setAttribute('aria-valuetext',curStop.label)
  pop.querySelectorAll('.effortDotBtn').forEach((b,n)=>{
   b.classList.toggle('active',n===idx)
   b.classList.toggle('covered',n<idx)
  })
  const fb=pop.querySelector('[data-ef-fast]')
  if(fb){fb.classList.toggle('on',fast);fb.setAttribute('aria-pressed',String(fast));fb.title=fast?'Fast 加速模式：已开启':'开启 Fast 加速模式'}
  paintHead()
  if(anchor.isConnected){
   anchor.classList.toggle('isUltra',isU);anchor.classList.toggle('isFast',fast)
   anchor.title='思考强度'+(fast?' · Fast 已开启':'')
   anchor.innerHTML=effortTriggerInner(curStop.label,fast)
  }
 }
 const idxFromX=clientX=>{
  const rect=slider.getBoundingClientRect()
  const pad=15,span=Math.max(1,rect.width-pad*2)
  const f=Math.max(0,Math.min(1,(clientX-rect.left-pad)/span))
  return Math.round(f*(stops.length-1))
 }
 let dragging=false
 slider.addEventListener('pointerdown',e=>{
  if(e.button!==0)return
  dragging=true;hoverIdx=null
  slider.classList.add('dragging')
  try{slider.setPointerCapture(e.pointerId)}catch{}
  sync(idxFromX(e.clientX),fast)
 })
 slider.addEventListener('pointermove',e=>{
  if(!dragging)return
  const next=idxFromX(e.clientX)
  if(next!==idx)sync(next,fast)
 })
 const endDrag=e=>{
  if(!dragging)return
  dragging=false
  slider.classList.remove('dragging')
  try{slider.releasePointerCapture(e.pointerId)}catch{}
 }
 slider.addEventListener('pointerup',endDrag)
 slider.addEventListener('pointercancel',endDrag)
 slider.addEventListener('keydown',e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowDown'){e.preventDefault();sync(idx-1,fast)}
  else if(e.key==='ArrowRight'||e.key==='ArrowUp'){e.preventDefault();sync(idx+1,fast)}
  else if(e.key==='Home'){e.preventDefault();sync(0,fast)}
  else if(e.key==='End'){e.preventDefault();sync(stops.length-1,fast)}
 })
 pop.addEventListener('pointerover',e=>{
  if(dragging)return
  const d=e.target.closest?.('.effortDotBtn')
  if(!d)return
  hoverIdx=Number(d.dataset.efIdx)
  paintHead()
 })
 pop.addEventListener('pointerout',e=>{
  const d=e.target.closest?.('.effortDotBtn')
  if(!d)return
  if(e.relatedTarget&&d.contains(e.relatedTarget))return
  hoverIdx=null
  paintHead()
 })
 pop.onclick=e=>{
  const t=e.target.closest('[data-ef-idx]')
  if(t){hoverIdx=null;sync(Number(t.dataset.efIdx),fast);return}
  const f=e.target.closest('[data-ef-fast]')
  if(f){sync(idx,!fast)}
 }
 slider.focus({preventScroll:true})
}
// L4: keep the mask outside the streaming subtree and lock this pane only.
function paneConfirm(host,title,lines,action,back,editor=null){
 if(!host?.isConnected||host.querySelector(':scope > .localMask'))return Promise.resolve(false)
 const doc=host.ownerDocument,mask=doc.createElement('div')
 const previous=back||doc.activeElement,locked=[...host.children].filter(el=>!el.inert)
 mask.className='localMask paneConfirm'
 mask.dataset.local='verify'
 mask.innerHTML=`<section role="dialog" aria-label="${esc(title)}"><b>${esc(title)}</b><div class="verifyList">${lines.map(line=>'<p>'+esc(line)+'</p>').join('')}</div><div class="actions row"><button class="box">取消</button><button class="box danger">${esc(action)}</button></div></section>`
 if(editor){
  editor.style.cssText='display:block;width:100%;max-height:38vh;resize:vertical'
  mask.querySelector('.verifyList').append(editor)
  mask.querySelector('.danger').classList.remove('danger')
 }
 locked.forEach(el=>el.inert=true)
 host.append(mask)
 const [cancel,ok]=mask.querySelectorAll('button')
 return new Promise(resolve=>{
  const observer=new MutationObserver(()=>{if(!mask.isConnected)finish(false)})
  observer.observe(doc,{childList:true,subtree:true})
  function finish(accepted){
   observer.disconnect()
   const restore=mask.contains(doc.activeElement)||doc.activeElement===doc.body
   mask.remove()
   locked.forEach(el=>el.inert=false)
   if(restore)queueMicrotask(()=>{if(previous?.isConnected)previous.focus({preventScroll:true})})
   resolve(accepted)
  }
  mask.onclick=e=>{e.stopPropagation();if(e.target===mask||e.target===cancel)finish(false);else if(e.target===ok)finish(true)}
  mask.onkeydown=e=>{
   e.stopPropagation()
   if(e.key==='Escape'){e.preventDefault();finish(false)}
   if(e.key==='Tab'){e.preventDefault();const list=[editor,cancel,ok].filter(Boolean);list[(list.indexOf(doc.activeElement)+(e.shiftKey?-1:1)+list.length)%list.length].focus()}
  }
  cancel.focus({preventScroll:true})
 })
}
function sessionConfirm(sid,title,lines,action,anchor){
 const p=sessions().find(p=>entry(p.id)?.id===sid)
 const host=anchor?.closest('.module.session')||refs[p?.id]
 return paneConfirm(host,title,lines,action,anchor)
}
function cloudSize(raw){
 if(!raw.trim())return null
 const match=/^(\d+)([km]?)$/i.exec(raw.trim())
 if(!match)throw Error('窗口和输出请填写正整数，可用 K 或 M，如 32K、1M')
 return Number(match[1])*({'':1,k:1024,m:1000000}[match[2].toLowerCase()])
}
function detectMappingMode(p){
 if(!p)return ''
 const lv=profileLevels({reasoningProfile:p}),ids=lv.map(x=>x.id.toLowerCase())
 if(p.field==='enable_thinking'&&ids.length===2&&ids.includes('on')&&ids.includes('off'))return 'toggle'
 if(p.field==='reasoning_effort'&&ids.every(id=>EFFORT_ALL_CHOICES.some(c=>c[0]===id))){
  const sig=ids.join(',')
  if(sig==='low,high')return 'low_high'
  if(sig==='low,medium,high')return 'low_med_high'
  if(sig==='low,medium,high,xhigh,max')return 'low_max'
  if(sig==='off,low,medium,high,xhigh,max,ultra')return 'all_ultra'
  return 'custom'
 }
 return 'keep'
}
function buildReasoningProfile(row){
 const mode=row.querySelector('[name="mapping"]').value
 const orig=JSON.parse(row.querySelector('[name="profile"]').value||'null')
 const wantFast=!!row.querySelector('[name="fastEnabled"]')?.checked
 const fastObj=wantFast?(orig?.fast||{field:'service_tier',value:'priority'}):undefined
 if(mode==='off')return null
 if(mode==='keep')return orig?(wantFast?{...orig,fast:fastObj}:{...orig,fast:undefined}):null
 if(mode==='toggle'){
  const p={field:'enable_thinking',levels:[{id:'off',label:'关闭',value:false},{id:'on',label:'开启',value:true}]}
  if(fastObj)p.fast=fastObj
  return p
 }
 const presets={
  low_high:['low','high'],
  low_med_high:['low','medium','high'],
  low_max:['low','medium','high','xhigh','max'],
  all_ultra:['off','low','medium','high','xhigh','max','ultra']
 }
 let chosen=presets[mode]
 if(!chosen){
  chosen=[...row.querySelectorAll('[name="effortCheck"]:checked')].map(x=>x.value)
 }
 if(!chosen.length)return null
 const p={field:'reasoning_effort',levels:chosen.map(id=>({id,label:EFFORT_LABELS[id]||id,value:id}))}
 if(fastObj)p.fast=fastObj
 return p
}
function cloudRow(m={}){
 const levels=profileLevels(m)
 const activeIds=new Set(levels.length?levels.map(x=>x.id.toLowerCase()):['low','high'])
 const profile=m.reasoningProfile?JSON.stringify(m.reasoningProfile):''
 const mode=m.reasoningProfile?detectMappingMode(m.reasoningProfile):'low_high'
 const showChecks=mode==='custom'||['low_high','low_med_high','low_max','all_ultra'].includes(mode)
 const fastOn=!!m.reasoningProfile?.fast
 const effOpts=(levels.length?levels:[{id:'low',label:'Low'},{id:'high',label:'High'}])
 return `<section class="cloudModel stack">
 <div class="row"><input aria-label="模型 ID" placeholder="模型 ID" name="remote" value="${esc(m.remote||'')}"><input aria-label="模型显示名称" placeholder="显示名称（可选）" name="name" value="${esc(m.name||'')}"><button data-cloud="remove" title="移除模型">${I('Trash2')}</button></div>
 <details ${m.remote?'':'open'}><summary>窗口与能力 · ${m.contextWindow?nfmt(m.contextWindow)+' tokens':'窗口未知'}${m.vision?' · 图片':''}${m.tools!==false?' · 工具':''}${m.effort?' · '+esc(m.effort):''}</summary>
 <div class="cloudGrid">
 <label>上下文窗口<input name="contextWindow" placeholder="留空表示未知" value="${m.contextWindow||''}"></label>
 <label>最大输出 tokens<input name="maxOutput" placeholder="服务上限（可选）" value="${m.maxOutput||''}"></label>
 <label>默认推理强度<select name="effort">${[['','服务默认'],...effOpts.map(l=>[l.id,l.label])].map(([v,t])=>`<option value="${esc(v)}" ${m.effort===v?'selected':''}>${esc(t)}</option>`).join('')}</select></label>
 <label>思考档位模板<select name="mapping">${profile?'<option value="keep" '+(mode==='keep'?'selected':'')+'>沿用配置文件映射</option>':''}<option value="off" ${mode==='off'?'selected':''}>不可调</option><option value="toggle" ${mode==='toggle'?'selected':''}>开启 / 关闭</option><option value="low_high" ${mode==='low_high'?'selected':''}>Low / High</option><option value="low_med_high" ${mode==='low_med_high'?'selected':''}>Low / Medium / High</option><option value="low_max" ${mode==='low_max'?'selected':''}>Low – Max</option><option value="all_ultra" ${mode==='all_ultra'?'selected':''}>无 – Ultra 全档</option><option value="custom" ${mode==='custom'?'selected':''}>自定义勾选档位</option></select><input type="hidden" name="profile" value="${esc(profile)}"></label>
 <div class="effortChecksRow" ${showChecks?'':'hidden'}><small class="muted">可用思考档位（按语义顺序展示）</small><div class="row wrap">${EFFORT_ALL_CHOICES.map(([id,lbl])=>`<label class="effortCheckChip"><input type="checkbox" name="effortCheck" value="${id}" ${activeIds.has(id)?'checked':''}> ${lbl}</label>`).join('')}</div></div>
 <div class="row wrap cloudCapChecks"><label><input type="checkbox" name="vision" ${m.vision?'checked':''}> 图片</label><label><input type="checkbox" name="tools" ${m.tools!==false?'checked':''}> 工具调用</label><label title="为支持 service_tier / priority 的云端模型提供 Fast 开关"><input type="checkbox" name="fastEnabled" ${fastOn?'checked':''}> 支持 Fast 加速</label></div>
 </div></details></section>`
}
async function mountCloud(root,carriedBackupWarning=''){
 if(!root)return
 root.innerHTML='<small>正在读取提供商…</small>'
 const find=(q,el=root)=>el.querySelector(q)
 let data
 try{data=await api('providers')}catch(e){root.textContent=e.message;return}
 const list=data.providers,catalog=data.catalog
 const backupWarn=data.backupWarning==='CLOUD_BACKUP_FAILED'||carriedBackupWarning==='CLOUD_BACKUP_FAILED'
 const backupBanner=backupWarn?`<div class="cloudBackupWarn" role="status"><b>主配置已保存生效，但本地备份文件写入失败</b><small>当前云端配置已正常生效，无需重复提交保存。请检查数据目录权限或磁盘空间。</small></div>`:''
 root.innerHTML=`<div class="cloudTopBar row wrap"><span class="grow muted">已配置 ${list.length} 个提供商</span><button class="box" data-cloud="reload">重新载入</button><button class="box" data-cloud="open">打开配置文件</button></div>${data.configError?'<p class="warn">已保留上次有效配置 · '+esc(data.configError)+'</p>':''}${backupBanner}<div class="cloudList stack">${list.map((p,i)=>`<div class="cloudItem row wrap">
 <div class="grow"><b>${esc(p.name)}</b> ${chip(esc(catalog.find(d=>d.id===p.preset)?.name||'自定义'))}<small>${p.models.length} 个模型 · ${p.hasKey?'已保存密钥':p.useEnv&&catalog.find(d=>d.id===p.preset)?.envDetected?'环境凭据':'未检测到环境凭据'} · ${esc(new URL(p.base).host)}</small></div>
 <div class="row cloudItemActs"><button class="box" data-cloud="edit" data-i="${i}">编辑</button><button class="red" data-cloud="delete" data-i="${i}">删除</button></div></div>`).join('')}</div>
 <div class="cloudEditor stack"></div><div role="status" class="warn"></div>`
 let existing,preset
 const editor=find('.cloudEditor'),status=find('[role=status]')
 const field=(k,el=editor)=>find('[name="'+k+'"]',el)
 const val=(k,el)=>field(k,el).value.trim()
 function syncEffortSelect(row){
  const p=buildReasoningProfile(row),lvs=profileLevels({reasoningProfile:p})
  const sel=field('effort',row),prev=sel.value
  sel.replaceChildren(new Option('服务默认',''),...lvs.map(l=>new Option(l.label,l.id)))
  if(lvs.some(l=>l.id===prev))sel.value=prev
 }
 function openEditor(type,p){
  existing=p;preset=type;status.textContent=''
  const def=catalog.find(q=>q.id===type),built=!!def
  const a=p||{name:def?.name||'',id:def?.id||'',base:def?.base||'',models:[{}]}
  const address=`<label>API 基础地址<input name="base" placeholder="https://gateway.example/v1" value="${esc(a.base)}"></label>`
  editor.innerHTML=`${p?`<b>编辑 · ${esc(p.name)}</b>`:`<div class="segments"><button class="${built?'sel':''}" data-cloud="catalog">第三方模型提供商</button><button class="${built?'':'sel'}" data-cloud="custom">自定义模型 API</button></div>`}
  ${built?'<label>提供商<select name="catalog" '+(p?'disabled':'')+'>'+catalog.map(q=>'<option '+(q.available?'':'disabled')+' value="'+esc(q.id||'')+'" '+(q.id===type?'selected':'')+'>'+esc(q.name)+(q.available?'':' · 尚未适配')+'</option>').join('')+'</select></label><small>OpenAI Chat Completions 兼容接口 · 可手动添加模型</small>':''}
  <div class="cloudGrid"><label>提供商 ID<input name="id" placeholder="my-gateway" value="${esc(a.id)}" ${p?'readonly':''}></label>
  <label>显示名称<input name="name" placeholder="提供商名称" value="${esc(a.name)}"></label>
  ${built?'':`<label>API 协议<select><option>OpenAI Chat Completions</option></select></label>${address}`}</div>
  <label>API 密钥<input type="password" autocomplete="new-password" name="apiKey" placeholder="${p?.hasKey?'留空沿用已保存密钥（地址不变时）':'输入 API 密钥'}"><small>由 Windows 为当前用户加密保存。获取模型列表会向所填地址发送密钥。</small></label>
  ${built?`<label><input type="checkbox" name="env" ${p?.useEnv?'checked':''}> 使用 ${esc(def.env)} · ${def.envDetected?'已检测到':'未检测到'}（仅官方默认地址）</label>`:''}
  <div class="between wrap"><b>模型</b><button class="box" data-cloud="discover">获取可用模型</button></div>
  <div class="cloudFound" hidden></div><div class="cloudRows stack">${a.models.map(cloudRow).join('')}</div>
  <div><button class="box" data-cloud="add">${I('Plus')}添加模型</button></div>
  <details><summary>高级设置</summary><div class="stack">${built?address:''}<label>重试策略<select name="retry"><option value="">关闭</option><option value="1" ${a.retry?'selected':''}>连接失败或 HTTP 503 时重试一次</option></select></label></div></details>
  <div class="row cloudActions"><button data-cloud="cancel">取消</button><button class="primary" data-cloud="save">${p?'保存':'创建提供商'}</button></div>`
  if(built)field('catalog').onchange=e=>openEditor(e.target.value)
  editor.onchange=e=>{
   const row=e.target.closest('.cloudModel')
   if(!row)return
   if(e.target.name==='mapping'){
    const k=e.target.value
    const presets={low_high:['low','high'],low_med_high:['low','medium','high'],low_max:['low','medium','high','xhigh','max'],all_ultra:['off','low','medium','high','xhigh','max','ultra']}
    const box=row.querySelector('.effortChecksRow')
    const show=k==='custom'||!!presets[k]
    if(box)box.hidden=!show
    if(presets[k])row.querySelectorAll('[name="effortCheck"]').forEach(cb=>{cb.checked=presets[k].includes(cb.value)})
    syncEffortSelect(row)
   }else if(e.target.name==='effortCheck'){
    field('mapping',row).value='custom'
    syncEffortSelect(row)
   }
  }
  editor.oninput=e=>{
   const row=e.target.closest('.cloudModel')
   if(!row)return
   const n=val('contextWindow',row)
   find('summary',row).textContent=['窗口与能力',n?n+' tokens':'窗口未知',field('vision',row).checked?'图片':'',field('tools',row).checked?'工具':'',val('effort',row)].filter(Boolean).join(' · ')
  }
  if(built)field('env').onchange=()=>{if(field('env').checked)field('apiKey').value=''}
  if(built)field('apiKey').oninput=()=>{if(val('apiKey'))field('env').checked=false}
 }
 openEditor(catalog[0].id)
 root.onclick=async e=>{
  const b=e.target.closest('button[data-cloud]')
  if(!b||b.disabled)return
  const action=b.dataset.cloud,p=list[b.dataset.i],rows=find('.cloudRows')
  const add=m=>{rows.insertAdjacentHTML('beforeend',cloudRow(m));field('remote',rows.lastElementChild).focus()}
  status.textContent=''
  if(action==='edit'){openEditor(p.preset,p);editor.scrollIntoView({block:'start'});return}
  if(['custom','catalog','cancel'].includes(action))return openEditor(action==='custom'?action:catalog[0].id)
  if(action==='open'||action==='reload'){
    try{
     const res=await api('providers',{action})
     if(action==='reload'){
      await refreshState(true);render()
      if(root.isConnected)await mountCloud(root,res?.backupWarning||'')
      if(res?.backupWarning==='CLOUD_BACKUP_FAILED')say('主配置已重新载入生效，但本地备份文件写入失败')
     }
    }catch(e){status.textContent=e.message}
    return
  }
  if(action==='remove')return b.closest('section').remove()
  if(action==='add')return add({})
  if(action==='select'){
   const id=find('.cloudFound select').value
   if([...rows.children].some(x=>val("remote",x)===id)){status.textContent="该模型已在列表中";return}
   const empty=[...rows.children].find(x=>!val('remote',x))
   if(empty)field('remote',empty).value=id
   else add({remote:id})
   return
  }
  b.disabled=true
  try{
   let res=null
   if(action==='delete'){
    b.disabled=false
    if(!await paneConfirm(root.closest('[data-win="settings"]'),'删除云端提供商',['将删除「'+p.name+'」的模型和已保存密钥。历史记录仍保留。'],'删除提供商',b))return
    b.disabled=true
    res=await api('providers',{action,id:p.id,revision:p.revision})
   }else{
    const body={action,preset,id:val('id'),name:val('name'),base:val('base'),apiKey:val('apiKey'),useEnv:!!field('env')?.checked,retry:!!val('retry'),revision:existing?.revision}
    if(action==='discover'){
     const result=await api('providers',body)
     if(!b.isConnected)return
     if(!result.models?.length)throw Error('该服务未列出模型，可手动添加')
     const out=find('.cloudFound');out.hidden=false
     out.innerHTML='<div class="row"><select aria-label="可用模型">'+result.models.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select><button class="box" data-cloud="select">加入列表</button></div>'
     return
    }
    body.models=[...rows.children].map(x=>({remote:val('remote',x),name:val('name',x),contextWindow:cloudSize(val('contextWindow',x)),maxOutput:cloudSize(val('maxOutput',x)),vision:field('vision',x).checked,tools:field('tools',x).checked,effort:val('effort',x),reasoningProfile:buildReasoningProfile(x)}))
    res=await api('providers',body)
   }
   editor.replaceChildren()
   await refreshState(true);render()
   const bw=res?.backupWarning||''
   if(root.isConnected){await mountCloud(root,bw);root.closest('.prefPane').scrollTop=0}
   if(bw==='CLOUD_BACKUP_FAILED'){
    say(action==='delete'?'已删除提供商并生效，但本地备份文件写入失败':'主配置已保存生效，但本地备份文件写入失败（无需重复保存）')
   }else{
    say(action==='delete'?'已删除提供商':'已保存，可在聊天模型列表选择')
   }
  }catch(err){status.textContent=err.message;status.scrollIntoView({block:'nearest'})}
  finally{b.disabled=false}
 }
}

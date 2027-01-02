const schema={context:['上下文长度',4096,512,262144],layers:['GPU 卸载层数',99,0,999],threads:['CPU 线程',Math.max(1,Math.round((navigator.hardwareConcurrency||8)/2)),1,512],batch:['逻辑批量',512,1,8192],kv:['KV 缓存放到 GPU',true],mmap:['使用 mmap',true],physical:['物理批量',512,1,8192],parallel:['最大并发请求',1,1,64],flash:['快速注意力','auto',['auto','on','off']],cacheK:['K 缓存量化','默认',['默认','f16','q8_0','q4_0','bf16']],cacheV:['V 缓存量化','默认',['默认','f16','q8_0','q4_0','bf16']]}
const keysFor=i=>services[i]?.port?Object.keys(schema):[]
const baseConfig=id=>Object.fromEntries(keysFor(id).map(k=>[k,k==='context'?(services[id]?.basaltContext||schema[k][1]):schema[k][1]]))
let advanced=false,codeMode=false,rawError='',expandBudget=false
function initLoad(id,send=false,fast=false,source=cur(),manage=false){
 if(!services[id])return list()
 if(services[id].kind!=='chat'){choose(id);if(manage)utility('params');return}
 if(services[id].cloud)return choose(id)
 if(services[id].source==='http'){
  if(live[id])return choose(id)
  return say(services[id].serviceDetail||'外部服务不可达，请在模型坞点击重新连接或编辑连接')
 }
 if(!services[id].engineAvailable){
  dialog('needEngine','尚未选择可用引擎',`<p>模型「${esc(services[id].name)}」目前没有可用引擎。</p><p class="muted">${esc(services[id].engineNote||'请选择兼容引擎。')}</p><p>请选择兼容引擎，或到设置 → 引擎与路径添加本机引擎；已有会话仍保留原模型 ID。</p><div class="row actions">${btn('editInfo:'+id,'选择引擎','Settings2','box')+btn('tool:settings','管理引擎','HardDrive','box')}</div>`)
  return
 }
stash7()
const host7=(!manage||launch?.dataset.a==='configure:'+source.id)?refs[source.id]:null
const old=host7?.querySelector('.sheet7')||(!host7&&winMap.get('load-'+id))
if(old?.isConnected){close();useForm7(old);if(old.dataset.win)front7(old);return}
boxLoad=null;unloadBack=false
const from=(S.pending[id]||((fast||S.saved[id]||live[id])?S.configs[id]:null))||{}
draftLoad={id,host7,source,send,manage,origin:modeOf(source),profile:0,device:'auto',socket:'auto',...from,opts:{...baseConfig(id),...from.opts},keep:!!S.saved[id]}
if(from.opts?.context==null&&services[id]?.basaltContext)draftLoad.opts.context=services[id].basaltContext
if(!hardware().gpus[+draftLoad.device]){draftLoad.device='auto';if(draftLoad.socket==='1')draftLoad.socket='auto'}
advanced=codeMode=expandBudget=false;rawError=''
if(fast&&S.configs[id])return proceed()
if(fast)say('尚无上次加载配置，请确认后加载')
config()
}
function policyFor(i){
 const [ram,vram]=[[0,0],[0,0],[4,1],[8,2],[S.ram,S.vram]][S.guard]
 return {policy:S.guard===0?'force':'ask',reserve:Math.round(vram*1024),ramReserve:Math.round(ram*1024)}
}
function budget(d){
 const m=services[d.id],{gpus}=hardware()
 const gpu=d.device==='auto'?(m.port?gpus.reduce((n,g,i)=>g.free>gpus[n].free?i:n,0):0):+d.device
 const need=m.need||0,mem=d.profile>0?need:0,vr=d.profile===2?0:need
 const rf=hw.system?.free,vf=gpus[gpu]?.free*1024,p=policyFor(d.id)
 return {mem,vr,rf,vf,issue:!live[d.id]&&(vr>0&&vr+p.reserve>vf||mem>0&&mem+p.ramReserve>rf)}
}
function budgetHTML(){
 const b=budget(draftLoad),g=n=>Number.isFinite(n)?(n/1024).toFixed(1)+' GiB':'未知'
 return `<div class="between"><b>加载前估算</b><span>可用显存 ${g(b.vf)}</span><span>可用 RAM ${g(b.rf)}</span></div><small class="${b.issue?'warn':''}">${b.vr?'显存上限粗估 '+g(b.vr)+(b.mem?' · RAM 上限粗估 '+g(b.mem):''):b.mem?'CPU 模式约 '+g(b.mem):'外部服务管理资源'} · ${b.issue?'预计资源紧张，可排队或强制尝试':'实际占用取决于引擎和上下文'}</small>`
}
function option(k){
let [title,def,min,max,help,step]=schema[k],v=draftLoad.opts[k],tag='data-opt="'+k+'"',basic=['layers','context'].includes(k)
let input=typeof def==='boolean'?`<input type="checkbox" ${tag} ${v?'checked':''}>`:Array.isArray(min)?`<select ${tag}>${min.map(x=>`<option ${x===v?'selected':''}>${x}</option>`).join('')}</select>`:`<input ${tag} type="${typeof def==='number'?'number':'text'}" value="${esc(v)}" ${typeof def==='number'?`min="${min}" max="${max}" step="${step||1}"`:''}>`
return `<div class="opt" data-key="${k}"><div class="between"><span>${title} ${help?'<i title="'+help+'">'+I('CircleHelp')+'</i>':''}</span><div class="row">${input}${ico('default:'+k,'RotateCcw','恢复默认')}</div></div>${basic?`<input type="range" aria-label="${title}" ${tag} min="${min}" max="${max}" step="${k==='context'?512:1}" value="${v}">`:''}</div>`
}
function config(){
 const d=draftLoad,m=services[d.id],gpus=hardware().gpus
 const gg=!!m.port
 const html=`<div id="budget">${budgetHTML()}</div><div class="loadBody">${gg&&!m.engineAvailable?'<div class="warn">当前引擎不可用。'+btn('tool:settings','检查引擎路径','Settings2','box')+'</div>':''}<p>${esc(m.tip||'')}</p><div class="quantLine">权重量化　<b>${esc(m.quant)}</b>　<small>${esc(m.quantSource)}</small></div>
 ${gg?`<div class="segments profiles">${['全量 GPU','混合分配','纯 CPU'].map((s,n)=>btn('setprofile:'+n,s,'',n===d.profile?'sel':'')).join('')}</div>
 ${gpus.length>1&&d.profile!==2?`<label>显卡<select data-device="device"><option value="auto">自动推荐</option>${gpus.map((g,n)=>`<option value="${n}" ${String(n)===String(d.device)?'selected':''}>GPU ${n} · ${esc(g.name)}</option>`).join('')}</select></label>`:''}
 ${option('context')+option('layers')}
 ${advanced?keysFor(d.id).slice(2).map(option).join(''):''}`:engineOf(d.id)?.adapter==='kintsugi'?'<div class="segments profiles"><button class="sel" type="button">原配置</button><button disabled>混合 · 未验证</button><button disabled>纯 CPU · 未验证</button></div><p>原配置使用专用分层脚本。资源不足仍可选择强制尝试。</p>':''}</div>
 <div class="loadFoot"><div id="error4" class="warn"></div><div class="between wrap">${gg?`<div><label class="row"><input type="checkbox" id="keep" ${d.keep?'checked':''}>记住配置</label><label class="row blue"><input type="checkbox" id="advanced" ${advanced?'checked':''}>高级设置</label></div>`:''}<div class="row">${btn('close','取消','','box')+(live[d.id]?btn('pending','下次加载应用','','box'):'')+btn('proceed',live[d.id]?'应用并重载':'加载模型　Ctrl + Enter','','primary')}</div></div></div>`
 dialog('load',rawName(d.id),html,true)
 const form=form7();if(!form.querySelector('[data-a=models]')&&d.host7)form.querySelector('.titlebar').insertAdjacentHTML('afterbegin',ico('models','ChevronLeft','返回模型列表'))
}
function refreshBudget(){$('budget').innerHTML=budgetHTML();checkDraft()}
function checkDraft(){
const d=draftLoad,o=d.opts;let err=rawError
for(const k of keysFor(d.id)){const [n,def,min,max]=schema[k],v=o[k];if(typeof v!==typeof def||typeof def==='number'&&(!Number.isFinite(v)||v<min||v>max||(!schema[k][5]&&!Number.isInteger(v)))||Array.isArray(min)&&!min.includes(v)){err='请检查 '+n+' 的类型或范围';break}}
if(!err&&o.physical>o.batch)err='物理批量不能大于逻辑批量'
if(!err&&o.draftMin>o.draftMax)err='最小草稿词数不能超过最大值'
$('error4').textContent=err;return !err
}
function packed(d){return {profile:d.profile,device:d.device,socket:d.socket,opts:{...d.opts}}}
function remember(d){S.configs[d.id]=packed(d);S.saved[d.id]=d.keep;delete S.pending[d.id];S.data[root(d.id)]=Date.now();save()}
function reloadCheck(d){
const jobs=usage(d.id)
dialog('reload','重新加载 '+rawName(d.id),`<p>${S.history.flat().filter(r=>r.model===d.id).length} 个会话使用此实例。加载参数由它们共享。</p>${jobs.length?'<div class="alert">重载会中断以下任务</div>'+jobs.map(j=>'<p>'+esc(j.label)+'</p>').join(''):''}<div class="row actions">${btn('config','返回','','box')+btn('pending','下次加载应用','','box')+btn('reloadGo',jobs.length?'取消相关任务并重载':'确认重载','',jobs.length?'danger':'primary')}</div>`)
}
function proceed(){
 const d=draftLoad
 if(services[d.id]?.port&&!services[d.id]?.engineAvailable)return say('当前模型没有可用引擎，请先在模型坞编辑模型信息选择兼容引擎')
 if(boxLoad?.dataset.local==='load'&&!checkDraft())return
 if(live[d.id]&&!d.approved)return reloadCheck(d)
 if(budget(d).issue&&S.guard!==0){
  dialog('warning','加载前确认',budgetHTML()+ids().filter(i=>live[i].managed).map(i=>`<div class="between item">${name(i)}${btn('off:'+i,'卸载…','','box')}</div>`).join('')+'<div class="row wrap">'+btn('config','更改方案','','box')+btn('enqueue','加入队列','','box')+btn('force','仍要尝试','','danger')+'</div>')
  return
 }
 executeDraft(policyFor(d.id).policy)
}
async function executeDraft(policy){
 const d=draftLoad,m=services[d.id],o=d.opts,w=boxLoad
 if(d.submitting)return
 d.submitting=true
 try{
  if(d.approved&&live[d.id]){
   await Promise.all(usage(d.id).map(t=>api('jobs/'+t.id+'/cancel',{})))
   await waitIdle(d.id);await api('unload',{id:m.id});delete live[d.id]
  }
  const options={...policyFor(d.id),policy,...(m.port?{ctx:o.context,layers:o.layers,threads:o.threads,batch:o.batch,ubatch:o.physical,parallel:o.parallel,flash:o.flash,cacheK:o.cacheK,cacheV:o.cacheV,kv:o.kv,mmap:o.mmap,...(d.device!=='auto'&&d.profile!==2?{gpu:+d.device}:{})}:{})}
  if(!d.manage)d.source.model=d.id
  if(d.send)await send(d.source,options)
  else {const j=await api('jobs',{kind:'load',model:m.id,parameterLayers:pcLayers(d.source||cur(),m),...options});reconcile([j,...jobs.filter(t=>t.id!==j.id)])}
  remember(d);end7(w);close();render();say('已提交 · 可在右下角查看任务')
 }finally{d.submitting=false}
}
async function waitIdle(i){
 for(let n=0;n<40;n++){
  const activeList=await api('jobs?view=active')
  if(!(Array.isArray(activeList)?activeList:activeList?.jobs||[]).some(j=>j.input.model===S.slots[i]&&isActive(j)))return
  await new Promise(r=>setTimeout(r,150))
 }
 throw Error('仍有任务运行，暂时无法卸载')
}

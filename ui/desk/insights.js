// v0.3.1: three session-bound, dockable insight panels (statistics / token usage / context).
// v0.3.2: compact composer entries open anchored info cards; cards can detach to the same panels.
let contextVersionCache=null,contextVersionLoading=false,contextVersionError='',contextVersionSeq=0,insightSig=new Map(),insightCardSession='';
function invalidateContextVersions(){contextVersionSeq++;contextVersionCache=null;contextVersionError='';contextVersionLoading=false}
const nfmt=n=>n==null?'未知':Number(n).toLocaleString('zh-CN');
const pctOf=(a,b)=>b>0?Math.round(a/b*100):0;
const insightSession=id=>panelTarget(id).r?.id;
const sessJobs=id=>(jobs||[]).filter(j=>j?.input?.session===id);
const visibleSessJobs=id=>sessJobs(id).filter(j=>!(j?.input?.internal===true||!!j?.input?.agentRun||(typeof isLegacyHarnessJob==='function'&&isLegacyHarnessJob(j))));
function latestContext(id){const path=treeMap.get(id)?.path;return sessJobs(id).filter(j=>(!path?.length||path.some(n=>n.source===(j.input?.agentRun?'harness_runs/'+j.input.agentRun:'jobs/'+j.id)))&&j.context&&j.input?.kind==='chat').sort((a,b)=>(b.ended||b.created||0)-(a.ended||a.created||0))[0]||null}
function aggStats(id){
 if(typeof harnessMode==='function'&&harnessMode(entry(id)||{})!=='chat'){
  const runs=Object.values(typeof harnessRuns==='object'&&harnessRuns?harnessRuns:{}).filter(run=>run.session===id);
  const steps=runs.flatMap(run=>(run.steps||[]).filter(s=>s.type==='model'));
  const tools=runs.flatMap(run=>(run.steps||[]).filter(s=>s.type==='tool'));
  const doneSteps=steps.filter(s=>s.started&&s.ended);
  const wallMs=doneSteps.reduce((a,s)=>a+Math.max(0,s.ended-s.started),0);
  const tok=steps.reduce((a,s)=>a+(+s.usage?.completion_tokens||+s.tokens||0),0);
  const firsts=steps.map(s=>s.floor).filter(x=>typeof x==='number');
  const toolMs=tools.filter(s=>s.started&&s.ended).reduce((a,s)=>a+Math.max(0,s.ended-s.started),0);
  return {jobs:runs.length,done:runs.filter(run=>run.state==='done').length,chat:runs.reduce((n,run)=>n+harnessRounds(run),0),modelSteps:steps.length,toolSteps:tools.length,wallMs,firstAvg:firsts.length?firsts.reduce((a,b)=>a+b,0)/firsts.length:null,tok,avgSpeed:wallMs>0?tok/(wallMs/1000):null,elapsed:runs.reduce((a,run)=>a+((run.ended&&run.created)?Math.max(0,(run.ended-run.created)/1000):0),0),toolMs:tools.length?toolMs:null};
 }
 const js=visibleSessJobs(id),done=js.filter(j=>j.state==='done'),chat=done.filter(j=>j.input?.kind==='chat');
 const wall=done.reduce((a,j)=>a+(+j.result?.wall_s||0),0);
 const firsts=chat.map(j=>j.result?.first_ms).filter(x=>typeof x==='number');
 const tok=chat.reduce((a,j)=>a+(+j.result?.tokens||0),0);
 const elapsed=js.reduce((a,j)=>a+((j.ended&&j.started)?Math.max(0,(j.ended-j.started)/1000):(+j.result?.wall_s||0)),0);
 return {jobs:js.length,done:done.length,chat:chat.length,modelSteps:js.filter(j=>j.input?.kind==='chat'&&(j.modelRequested||j.state==='done')).length,toolSteps:0,wallMs:wall*1000,firstAvg:firsts.length?firsts.reduce((a,b)=>a+b,0)/firsts.length:null,tok,avgSpeed:wall>0?tok/wall:null,elapsed};
}
function aggTokens(id){
 const agent=harnessMode(entry(id)||{})!=='chat'
 // Agent jobs are also in jobs. Use one source for each mode.
 const records=agent?Object.values(harnessRuns).filter(run=>run.session===id).flatMap(run=>(run.steps||[]).filter(s=>s.type==='model').map(s=>s.usage)):
  [...new Map(visibleSessJobs(id).filter(j=>j.input?.kind==='chat'&&(j.modelRequested||j.state==='done')).map(j=>[j.id,j.result?.usage])).values()]
 const t={jobs:0,prompt:0,completion:0,total:0,cached:0,cachedCovered:0,jobsWithPrompt:0,jobsWithCache:0,jobsWithCompletion:0,partial:false}
 for(const u of records){
  const p=u?.prompt_tokens,o=u?.completion_tokens,c=u?.cached_tokens
  if(p!=null){t.prompt+=p;t.jobsWithPrompt++}
  if(o!=null){t.completion+=o;t.jobsWithCompletion++}
  if(c!=null&&p!=null&&c>=0&&c<=p){t.cached+=c;t.cachedCovered+=p;t.jobsWithCache++}
  if(u?.total_tokens==null&&(p==null||o==null))t.partial=true
  if(p==null&&o==null&&u?.total_tokens==null)continue
  t.total+=u.total_tokens??((p||0)+(o||0));t.jobs++
 }
 return t
}
function contextParts(c){
 const a=c?.after||c?.before||{}
 const rows=[['系统提示词',a.system,'system'],['消息模板',a.template,'system'],['历史摘要',a.summary,'messages'],['工具定义',a.tools,'tools'],['工具调用',a.toolCalls,'tools'],['工具结果',a.toolResults,'tools'],['回传推理',a.reasoning,'messages'],['对话消息',(a.current||0)+(a.history||0),'messages'],['图片附件',a.attachments,'images'],['输出预留',c?.reserveOutput,'reserve'],['安全余量',c?.safetyMargin,'reserve']]
 const used=(c?.reportedInput??c?.afterTokens??0)+(c?.reserveOutput||0)+(c?.safetyMargin||0)
 const unknown=c?.reportedInput!=null||c?.usageAnchor?.input!=null?0:a.unknownImages??c?.imageBudget?.unknownCount??0
 return {rows:rows.filter(([k,v])=>v||['系统提示词','工具定义','对话消息'].includes(k)),used,unknown,pct:c?.capacity&&!unknown?pctOf(used,c.capacity):null}
}
function contextFacts(j){
 // Harness can publish the final step before the next jobs poll.
 const step=j.input?.agentRun&&harnessRuns?.[j.input.agentRun]?.steps?.find(s=>s.type==='model'&&s.jobId===j.id)
 const u=j.result?.usage??step?.usage,c=j.context
 const measured=u?.prompt_tokens!=null?'服务上报输入 '+nfmt(u.prompt_tokens)+' · 输出 '+nfmt(u.completion_tokens):c.over?'预算超限，未发送':'服务未上报输入'
 return measured+(c.usageAnchor?' · 上次实测 '+nfmt(c.usageAnchor.reported)+'，增量估算 '+nfmt(c.usageAnchor.delta):'')+(c.after?.unknownImages?' · 图片分项未知':'')+' · 输出上限 '+(c.outputLimit?nfmt(c.outputLimit):'服务默认')+(j.result?.diagnosis?' · '+esc(j.result.diagnosis):'')
}
function insightMetrics(r){
 const s=aggStats(r.id),t=aggTokens(r.id),c=latestContext(r.id)?.context||null;
 const rate=t.jobsWithCache&&t.cachedCovered>0&&t.cached<=t.cachedCovered?t.cached/t.cachedCovered*100:null;
 const cap=c?.capacity,{used,pct}=contextParts(c);
 const speed=s.avgSpeed!=null&&isFinite(s.avgSpeed)&&s.avgSpeed>0?fmtSpeed(s.avgSpeed):'';
 return {s,t,c,rate,cap,used,pct,speed};
}
const providerStatus=new Map()
async function refreshProvider(session){
 if(!window.__mhAdmin)return
 const state=providerStatus.get(session)||{}
 if(state.pending||Date.now()-state.at<4000)return
 providerStatus.set(session,state)
 state.pending=true
 try{
  const data=await api('harness/providers',{action:'list',session})
  const changed=JSON.stringify(data)!==JSON.stringify(state.data)
  state.data=data
  const bar=refs[session]?.querySelector('.composeTelemetry')
  if(changed&&bar&&entry(session))bar.innerHTML=insightEntries(entry(session))
 }catch{}finally{state.at=Date.now();state.pending=false}
}
setInterval(()=>{if(!document.hidden)for(const id of Object.keys(refs))if(entry(id))refreshProvider(id)},5000)
function providerMenu(anchor,session){
 const status=providerStatus.get(session),data=status?.data
 if(!data)return
 const options=data.providers.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.id==='official-harness'?'官方执行器':d.id)+'</option>').join('')
 if(!dropdown('insight-provider',anchor,'<div class="between"><b>执行器切换与能力说明</b><span id="providerIdentityBadge"></span></div><label>本会话<select id="pickProvider">'+options+'</select></label><p class="icFoot"></p><strong class="nativeRisk" hidden></strong><button class="box" id="bindProvider">切换执行器</button>','执行器切换与能力说明'))return
 const select=layer.querySelector('#pickProvider'),button=layer.querySelector('#bindProvider'),hint=layer.querySelector('p'),badgeSlot=layer.querySelector('#providerIdentityBadge')
 select.value=data.bound
 select.onchange=()=>{
  const d=data.providers.find(x=>x.id===select.value)
  const isOfficial=d?.identity?d.identity.trustOrigin==='builtin'&&d.identity.officialVerified===true:d?.id==='official-harness'
  if(badgeSlot&&typeof trustBadgeHTML==='function'){
   badgeSlot.innerHTML=d?trustBadgeHTML({identity:d.identity||{trustOrigin:isOfficial?'builtin':'third-party',officialVerified:isOfficial}}):''
  }
  hint.textContent=!d?'绑定已失效，请重新选择。':(isOfficial?'官方工具调用，中断后需检查。':'外部执行器，支持单次模型调用与检查点恢复。')+'支持审批、取消和执行轨迹。切换对下次运行生效。'
  const warning=layer.querySelector('.nativeRisk')
  warning.hidden=!d||isOfficial
  warning.textContent=data.nativeWarning
  button.disabled=!d
 }
 select.onchange()
 button.onclick=async()=>{
  const d=data.providers.find(x=>x.id===select.value)
  button.disabled=true
  try{
   await api('harness/providers',{action:'bind',session,id:d.id,generation:d.generation})
   if(button.isConnected)close()
   status.at=0;await refreshProvider(session);say('已切换执行器')
  }catch(e){button.disabled=false;say(e.message)}
 }
 locateQuick()
}
function insightEntries(r){
 const m=insightMetrics(r),s=m.s,t=m.t,rate=m.rate,pct=m.pct;
// Agent/预设的轮、步与 Token 来自真实运行步骤；普通聊天继续用引擎任务记录。
const stepsCount=s.modelSteps;
const stats=`<b>${nfmt(s.chat)} 轮 ${nfmt(stepsCount)} 步</b>${m.speed?`<span class="tmSub">· ${m.speed}</span>`:''}`;
 const tokens=`<b>${t.jobsWithPrompt||t.jobsWithCompletion||t.jobs?(t.partial?'≥':'')+fmtShort(t.total)+' tok':'Token 未知'}</b><span class="tmSub">${rate==null?'缓存命中未知':`缓存命中 ${rate.toFixed(1).replace(/\.0$/,'')}%`}</span>`;
 const context=`<i class="tmRing${pct==null?' unknown':''}" style="--pct:${Math.min(100,pct??0)}"></i><span data-engine="${esc(m.c?.engine?.id||'')}">${m.c?.engine?(m.c.engine.id==='official-default'?'默认':m.c.engine.id==='official-folded'?'折叠':'插件')+' · ~'+nfmt(m.c.afterTokens)+' tok · 保留 '+(m.c.fragments||[]).filter(x=>x.decision==='kept'&&x.index!=null).length:'上下文 '+(pct==null?'—':pct+'%')}</span>`;
 const chips=[];
 if(s.modelSteps>0)chips.push(['stats','会话统计',stats]);
 if(t.jobs>0)chips.push(['tokens','Token 用量',tokens]);
 if(m.c&&m.used>0)chips.push(['context','上下文管理',context]);
 refreshProvider(r.id)
 const data=providerStatus.get(r.id)?.data,provider=data?.bound
 if(provider&&(provider!=='official-harness'||data.providers.length>1)){
  const boundObj=data.providers?.find(x=>x.id===provider)
  const idObj=data.boundIdentity||boundObj?.identity
  const badge=idObj&&typeof trustBadgeHTML==='function'?trustBadgeHTML({identity:idObj}):''
  chips.unshift(['provider','执行器切换与能力说明','<span data-harness="'+esc(provider)+'">'+esc(provider==='official-harness'?'官方执行器':provider)+'</span>'+badge])
 }
 return chips.map(([k,label,body])=>{
  const active=Object.keys(refs).some(id=>kind(id)===k&&(S.owners[id]===r.id||(!S.bindings[id]&&kind(id)===k)));
  return `<button class="insightChip metric${active?' sel':''}" data-a="insight:${k}" title="查看当前会话的${label}" aria-haspopup="dialog">${k==='provider'?I('Workflow'):k==='stats'?I('ChartNoAxesCombined'):k==='tokens'?I('Database'):''}${body}</button>`;
 }).join('');
}
function fmtDurMs(ms){
 if(ms==null||!isFinite(ms))return '未知';
 if(ms<1000)return Math.round(ms)+' ms';
 const sec=ms/1000;if(sec<60)return (sec>=10?Math.round(sec):sec.toFixed(1).replace(/\.0$/,''))+' 秒';
 const min=Math.floor(sec/60),rest=Math.round(sec-min*60);
 return rest>=60?(min+1)+'分0秒':min+'分'+rest+'秒';
}
function fmtLatMs(ms){
 if(ms==null||!isFinite(ms))return '未知';
 if(ms>=1000)return (ms/1000).toFixed(1)+'秒';
 return Math.round(ms)+' ms';
}
function fmtSpeed(tps){
 if(tps==null||!isFinite(tps)||tps<=0)return '未知';
 return (tps>=100?Math.round(tps):tps.toFixed(1))+' tok/s';
}
function fmtShort(n){
 if(n==null)return '—';
 if(n>=1e9)return String(Math.round(n/1e7)/100)+'B';
 if(n>=1e6)return String(Math.round(n/1e5)/10)+'M';
 if(n>=1e3)return String(Math.round(n/100)/10)+'K';
 return String(Math.round(n));
}
function insightCardHead(k,title,main){
 const ic={stats:'ChartNoAxesCombined',tokens:'Database',context:'BrainCircuit'}[k]||'Info';
 return `<div class="icHead"><div class="icTitle">${I(ic)}<span>${title}</span></div><div class="icHeadRight">${main?`<span class="icMain">${main}</span>`:''}<button class="icOut" data-a="insightOut:${k}" title="停靠到右侧" aria-label="停靠到右侧">${I('PanelRight')}</button>${ico('close','X','收起预览')}</div></div>`;
}
function icRow(label,val,dot=''){
 return `<div class="icRow">${dot?`<span class="icDot" style="background:${dot}"></span>`:''}<span class="icLabel">${label}</span><b class="icVal">${val}</b></div>`;
}
const fragmentLabels={
 recall:'召回内容','fts5-phrase':'匹配历史短语','hierarchical-extract':'按层级提取摘要',system:'系统指令',history:'历史消息',current:'本次提问',tools:'工具定义',template:'消息模板',toolResult:'工具结果',image:'图片',summary:'历史摘要',
 kept:'保留',compressed:'压缩',folded:'折叠',dropped:'移除',removed:'移除',
 'within-budget':'预算足够','request-overhead':'请求必需开销','latest-request':'保留最新提问',instruction:'保留指令',
 'oldest-complete-turn':'优先移除最早的完整对话','tool-head-tail':'仅留工具结果首尾','media-budget':'控制媒体用量',
 'blocked-over-budget':'超出预算，未发送','history-or-media-limit':'历史或媒体达到上限','vision-tile-budget':'控制图片分块用量',
 'original-image':'保留原图','tool-output-prune':'精简工具输出','old-image-offload':'卸载旧图','rule-fallback':'使用规则摘要'
}
const fragmentLabel=v=>Object.hasOwn(fragmentLabels,v)?fragmentLabels[v]:String(v).endsWith('-summary')?'复用已有摘要':'其他'
function insightCardHTML(sid,k){
 const r=entry(sid);
 if(!r)return '<div class="insightCardEmpty">选择一个会话查看。</div>';
 const split=(a,b)=>a+b>0?`<div class="splitMetric"><i style="flex:${a}"></i><i style="flex:${b}"></i></div>`:''
 if(k==='stats'){
  const s=aggStats(sid),agent=harnessMode(r)!=='chat'
  return `${insightCardHead(k,'会话统计','')}
   <div class="icHero"><b>${nfmt(s.chat)} 轮 · ${nfmt(s.modelSteps)} 步</b><small>总用时 ${s.elapsed?fmtDurMs(s.elapsed*1000):'未知'}</small></div>
   ${split(s.wallMs,s.toolMs||0)}<div class="icRows">
    ${icRow('模型用时',s.wallMs>0?fmtDurMs(s.wallMs):'未知','var(--accent)')}
    ${icRow('工具用时',s.toolMs!=null?fmtDurMs(s.toolMs):'无计时','var(--green)')}
    ${icRow('平均首字延迟（TTFT）',fmtLatMs(s.firstAvg))}
    ${icRow('输出速度（TPS）',fmtSpeed(s.avgSpeed))}
   </div><p class="icFoot">${agent?'本会话累计 · '+s.modelSteps+' 次模型调用，'+s.toolSteps+' 次工具调用。':'本会话累计 · 一轮对应一次用户对话，一步对应一次模型调用。'}分布条按已记录用时计算。</p>`
 }
 if(k==='tokens'){
  const t=aggTokens(sid),has=t.jobs>0
  const rate=t.jobsWithCache&&t.cachedCovered>0?t.cached/t.cachedCovered*100:null
  return `${insightCardHead(k,'Token 用量','')}
   <div class="icHero"><b>${has?(t.partial?'≥':'')+nfmt(t.total)+' tok':'未知'}</b><small>累计 · ${t.jobs} 次${t.partial?' · 部分用量未知':''}</small></div>
   ${split(t.prompt,t.completion)}<div class="icRows">
    ${icRow('累计输入',t.jobsWithPrompt?nfmt(t.prompt):'未知','var(--accent)')}
    ${icRow('累计输出',t.jobsWithCompletion?nfmt(t.completion):'未知','var(--green)')}
    ${icRow('缓存命中率',rate==null?'未知':rate.toFixed(1)+'%')}
    ${icRow('未缓存输入',t.jobsWithCache?nfmt(t.cachedCovered-t.cached):'未知')}
    ${icRow('缓存读取',t.jobsWithCache?nfmt(t.cached):'未知')}
   </div><p class="icFoot">${t.jobsWithCache?'缓存读取计入输入。命中率按 '+nfmt(t.cachedCovered)+' 个有缓存明细的输入 token 计算。':'引擎未上报完整的缓存明细，无法计算命中率。'}</p>`
 }
 const l=latestContext(sid),c=l?.context;
 if(!c)return `${insightCardHead('context','上下文已用','未知')}<div class="icRule"></div><p class="icFoot icNoData">尚无发送记录 · 发送一次消息后显示容量与占用估算。</p>`;
 const cap=c.capacity,{used,pct,rows,unknown}=contextParts(c);
 const right=unknown?'另有图片未计入':cap?`~${fmtShort(used)} / ${fmtShort(cap)}`:`约 ~${fmtShort(used)} tok`;
 const cls=pct!=null&&pct>=95?' hot':pct!=null&&pct>=85?' warn':'';
 const colors={system:"#c5c9d2",tools:"#b58cff",messages:"#58a6ff",images:"#64d2a2",reserve:"#f0b86b"};
 const src=({active:'运行实例加载参数',configured:'引擎配置',load:'请求加载参数',provider:'云端模型配置',manual:'手动设置容量','engine-declared':'引擎声明容量',unknown:'容量未知'})[c.capacitySource]||'容量来源未知';
 return `${insightCardHead('context',`上下文已用预算 <b>${pct==null?'未知':pct+'%'}</b>`,right)}
  <p class="icFoot">${c.over?'未发送 · 输入估算':'实际发送估算'} ${c.afterTokens==null?'未知':nfmt(c.afterTokens)+' tok'} · 输出预留 ${nfmt(c.reserveOutput||0)} · 安全余量 ${nfmt(c.safetyMargin||0)}${c.reportedInput!=null?'<br>总预算按上报输入 '+nfmt(c.reportedInput)+' 计算':''}</p>
  <div class="icBar${cls}"><i style="width:${pct==null?0:Math.min(100,Math.max(pct>0?2:0,pct))}%"></i></div>
  <div class="icRows">${rows.map(([label,v,dot])=>icRow(label,v>0?`~${nfmt(v)}`:'0',colors[dot])).join('')}</div>
  <details class="icDiag"><summary>高级诊断 · 片段与裁剪理由</summary><div class="icDiagList">${(c.fragments||[]).map(x=>'<p>'+fragmentLabel(x.kind)+' · '+fragmentLabel(x.decision)+' · '+(x.tokens==null?'未知':nfmt(x.tokens)+' tok')+' · '+fragmentLabel(x.reason)+'</p>').join('')||'<p class="muted">暂无片段诊断记录</p>'}</div></details>
  <p class="icFoot">${unknown?unknown+" 张图片用量未知，未计入估算。":""}${contextFacts(l)}<br>${c.estimated?'预请求估算（~）· ':''}${src}${c.trimmed?` · 已压缩 ${c.removedTurns} 轮`:''}</p>`;
}
function insightShell(id,body){
 return '<div class="insightPanel">'+inspectorHeader(id,kind(id),insightSession(id))+body+'</div>'
}
function renderInsightPanel(id,k){
 const el=refs[id];if(!el)return
 const sid=insightSession(id),r=entry(sid)
 if(!r){el.innerHTML='<div class="pad muted">选择一个会话查看。</div>';return}
 let html=''
 if(k==='stats'){
  const s=aggStats(sid)
  html=insightShell(id,`<div class="statGrid">
   <div><small>任务总数</small><b>${s.jobs}</b><i>完成 ${s.done}</i></div>
   <div><small>对话轮次</small><b>${s.chat}</b><i>${s.modelSteps+' 步 · 工具 '+s.toolSteps+' 次'}</i></div>
   <div><small>模型耗时</small><b>${s.wallMs>0?fmtDurMs(s.wallMs):'未知'}</b><i>全部生成累计</i></div>
   <div><small>首 token 延迟</small><b>${s.firstAvg==null?'未知':Math.round(s.firstAvg)+' ms'}</b><i>${s.chat?'平均 · 引擎上报':'暂无数据'}</i></div>
   <div><small>输出速度</small><b>${s.avgSpeed==null||!isFinite(s.avgSpeed)?'未知':s.avgSpeed.toFixed(1)+' tok/s'}</b><i>输出 tokens / 生成耗时</i></div>
<div><small>工具耗时</small><b>${s.toolMs==null?'—':fmtDurMs(s.toolMs)}</b><i>${s.toolMs==null?'暂无工具调用计时':'按工具步骤累计'}</i></div>
</div><p class="insightNote">一轮对应一次用户对话，一步对应一次模型调用。工具调用单列，发送前被拦截的请求不计步。</p>`)
 } else if(k==='tokens'){
  const t=aggTokens(sid),rate=t.jobsWithCache&&t.cachedCovered>0?t.cached/t.cachedCovered:null
  html=insightShell(id,`<div class="tokenMain"><div><small>总 tokens</small><b>${t.jobs?'':''}${t.jobs?(t.partial?'≥':'')+nfmt(t.total):'未知'}</b></div>
   <div class="tokenBar"><i style="width:${t.total?Math.max(2,pctOf(t.prompt,t.total)):0}%"></i><span style="width:${t.total?Math.max(0,pctOf(t.completion,t.total)):0}%"></span></div></div>
   <div class="statGrid"><div><small>累计输入</small><b>${t.jobsWithPrompt?nfmt(t.prompt):'未知'}</b></div><div><small>累计输出</small><b>${t.jobsWithCompletion?nfmt(t.completion):'未知'}</b></div><div><small>缓存读取</small><b>${t.jobsWithCache?nfmt(t.cached):'未知'}</b></div><div><small>未缓存输入</small><b>${t.jobsWithCache?nfmt(t.cachedCovered-t.cached):'未知'}</b></div><div><small>缓存命中率</small><b>${rate==null?'未知':(rate*100).toFixed(1)+'%'}</b></div><div><small>计入请求</small><b>${t.jobs}</b></div></div>
   <p class="insightNote">${t.jobsWithCache?'缓存来自引擎 usage 明确字段。':'引擎未提供缓存命中信息，无法判断。'} ${t.jobsWithPrompt>t.jobsWithCache&&t.jobsWithCache?'部分请求缺少缓存明细，命中率仅按已知输入计算。':''}</p>`)
 }
 if(el._sig!==html){el._sig=html;el.innerHTML=html}
}
function renderInsights(){
 for(const id of Object.keys(refs))if(isInspector(kind(id)))renderWorkspacePanel(id,kind(id))
 syncInspectorButtons()
}
function contextViewsChanged(){renderInsights()}
function contextRefreshSoon(){if(contextVersionLoading||contextVersionCache||contextVersionError)return;const seq=++contextVersionSeq;contextVersionLoading=true;api('context/versions').then(r=>{if(seq!==contextVersionSeq)return;contextVersionCache=r;contextVersionError='';contextVersionLoading=false;contextViewsChanged()}).catch(e=>{if(seq!==contextVersionSeq)return;contextVersionLoading=false;contextVersionError='摘要载入失败 · '+e.message;contextViewsChanged()})}
async function ctxVersionCall(body,refresh=true){try{await api('context/versions',body);invalidateContextVersions();contextViewsChanged();contextRefreshSoon();say('已更新摘要/消息管理')}catch(e){say('操作失败 · '+e.message)}}
// v0.4.3: the policy used to be read only from the last request's context, so
// clicking policy/auto-rules re-rendered the old value. Keep an effective-policy
// cache from the backend and refresh it after every change; both the classic
// dock context panel and the Agent status-bar panel render from this cache.
let contextPolicyCache={},contextPolicyPending={};
function contextPolicyModelId(sid){const r=entry(sid);return services[r?.model]?.id||services[r?.model]?.modelId||''}
function ctxActionSid(x){const id=x?.closest('[data-harness-info]')?.dataset.harnessInfo||x?.closest('[data-panel]')?.dataset.panel||'';return entry(id)?id:(typeof insightSession==='function'?insightSession(id):id||cur()?.id)}
function contextPolicyCurrent(sid){
 const p=contextPolicyCache[sid]?.policy,c=latestContext(sid)?.context||{}
 return {
  policy:p?.policy||c.policy||'smart',
  autoRules:p?.autoRules!=null?p.autoRules!==false:c.autoRules!==false,
  limit:p?.limit??null,
  reserveOutput:p?.reserveOutput??null,
  imageTokenLimit:p?.imageTokenLimit??null,
  custom:Object.assign({oldImages:true,toolOutputs:true,dropTurns:true,savedSummary:true},p?.custom||{})
 }
}
function contextPolicyEnsure(sid,force=false){
 if(!sid)return
 const mid=contextPolicyModelId(sid),key=mid
 const hit=contextPolicyCache[sid]
 if(!force&&hit&&hit.model===key)return
 if(!force&&contextPolicyPending[sid]===key)return
 contextPolicyPending[sid]=key
 api('context/policy?session='+encodeURIComponent(sid)+'&model='+encodeURIComponent(mid)).then(r=>{
  if(contextPolicyPending[sid]!==key)return
  contextPolicyPending[sid]=null;contextPolicyCache[sid]={model:key,policy:r.policy||{}}
  try{renderInsights()}catch(e){console.error(e)}
 }).catch(()=>{if(contextPolicyPending[sid]===key)contextPolicyPending[sid]=null})
}
async function contextPolicyReload(sid){
 const mid=contextPolicyModelId(sid),r=await api('context/policy?session='+encodeURIComponent(sid)+'&model='+encodeURIComponent(mid))
 contextPolicyCache[sid]={model:mid,policy:r.policy||{}};contextPolicyPending[sid]=null
 return contextPolicyCache[sid].policy
}
function contextPolicyChanged(sid){
 try{renderInsights()}catch(e){console.error(e)}
}
async function contextSetPolicy(sid,patch,okMessage){
 if(!sid)return false
 try{
  await api('context/policy',{scope:'session',session:sid,...patch})
  await contextPolicyReload(sid)
  contextPolicyChanged(sid)
  if(okMessage)say(okMessage)
  return true
 }catch(e){say('策略更新失败 · '+e.message);return false}
}
function ctxCustomRulesHTML(sid){
 const c=contextPolicyCurrent(sid).custom
 const rows=[['oldImages','旧图片移出本次请求','较早图片改占位文本，原图/原文仍完整保留'],['toolOutputs','裁剪过长工具输出','只缩短较早的工具输出，保留原文与当前轮'],['dropTurns','压缩较早轮次','超预算时移除较早完整轮次并保留规则摘要'],['savedSummary','优先使用已保存摘要','有 AI 摘要或手动摘要时优先使用，否则用规则回退']]
 return `<div class="ctxCustomBox" data-ctx-custom="${esc(sid)}"><b>自定义规则</b><small class="muted">只影响发送时的副本；读取、网络、原始记录与模型真实窗口不变。</small>${rows.map(([key,title,note])=>`<label class="ctxCustomRow"><input type="checkbox" data-ctx-custom-key="${key}" ${c[key]!==false?'checked':''}><span><b>${title}</b><small>${note}</small></span></label>`).join('')}</div>`
}
function contextManageBody(sid,opts={}){
 const r=entry(sid),l=latestContext(sid),c=l?.context
 contextPolicyEnsure(sid);contextRefreshSoon()
 const versions=(contextVersionCache?.versions||[]).filter(v=>v.session===sid).sort((a,b)=>(b.active?1:0)-(a.active?1:0)||((b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0)))
 const pol=contextPolicyCurrent(sid),cap=c?.capacity,reserve=c?.reserveOutput||0,imgLimit=pol.imageTokenLimit!=null?pol.imageTokenLimit:null
 const after=c?.after||c?.before||{}, {used,unknown,pct:rate,rows:cats}=contextParts(c)
 const source=({active:'运行实例加载参数',configured:'引擎配置',load:'请求加载参数',provider:'云端模型配置',manual:'手动设置','engine-declared':'引擎声明'})[c?.capacitySource]||'容量来源未知'
 const over=cap&&used>cap
 const accounted=cats.reduce((sum,[,v])=>sum+(Number(v)||0),0)
 // Use the request total for the bar length even if estimates omit some categories.
 const segments=accounted===used?cats:[['合计',used,'messages']]
 const meter=rate!=null?`<div class="ctxMeter" role="img" aria-label="占用 ${rate}%"><span style="width:${Math.min(100,used/cap*100)}%">${segments.filter(([,v])=>v>0).map(([label,value,type])=>`<i class="ctxTone-${type}" style="flex:${Number(value)}" title="${label} · ${nfmt(value)}"></i>`).join('')}</span></div>`:''
 return `<section class="ctxManage">
  <div class="ctxManageTop${over?' over':''}">
   <div class="ctxUsageHead"><span>${c?'最近一次请求':'上下文占用'}</span><strong>${unknown?'图片用量未知':cap?rate+'%':'容量未知'}</strong></div>
   ${meter}
   ${c?`<div class="ctxUsageLine"><b>${c.estimated?'约 ':''}${nfmt(used)}${cap?' / '+nfmt(cap):''} tok</b><span>${cap&&!unknown?(over?'超出 ':'剩余 ')+nfmt(Math.abs(cap-used)):''}</span></div>
   <small>容量来源 · ${source}${c.estimated?'　·　发送前估算':''}</small><small>${unknown?unknown+' 张图片未计入估算 · ':''}${contextFacts(l)}</small>`:'<small>还没有请求记录，发送消息后可查看占用明细。</small>'}
  </div>
  ${over&&after.system>cap?'<p class="warn">固定内容已超限，请先检查系统提示词。</p>':''}
  ${c?`<div class="ctxBars">${cats.map(([k,v,type])=>`<div class="ctxBarRow${type==='reserve'?' ctxReserveRow':''}"><span><i class="ctxTone-${type}"></i>${k}</span><b>${nfmt(v||0)}</b></div>`).join('')}${after.attachments||unknown?`<p class="ctxMiniNote">${esc(c.imageBudget?.note||'图片实际 token 以模型声明为准。')}</p>`:''}</div>`:''}
  <div class="ctxManageSection"><b>发送时的策略 <small>本会话</small></b><div class="ctxPolicyRow">${[['off','关闭'],['basic','基础'],['smart','智能'],['custom','自定义']].map(([v,t])=>`<button class="mini box ${pol.policy===v?'sel':''}" data-a="ctxPolicy" data-p="${v}" aria-pressed="${pol.policy===v}">${t}</button>`).join('')}<button class="mini box ctxAutoBtn ${pol.autoRules?'on':''}" data-a="ctxAutoRules" aria-pressed="${pol.autoRules}">${I('Scissors')}自动裁剪：${pol.autoRules?'开':'关'}</button></div><p class="ctxPolicyDesc">${({off:'不自动裁剪；超出容量就停下，由你决定怎么处理。',basic:'只用规则裁剪旧图片与工具输出、压缩较早轮次（不借用 AI/手动摘要）。',smart:'超预算时自动压缩较早轮次，优先使用你保存的 AI/手动摘要。',custom:'按下方勾选的规则裁剪；全部关闭时等同于不自动裁剪。'})[pol.policy]||''}</p>${pol.policy==='custom'?ctxCustomRulesHTML(sid):''}</div>
  <div class="ctxBudgetCard"><div class="ctxBudgetFacts"><span>下次上限 <b>${pol.limit!=null?nfmt(pol.limit):'跟随引擎'}</b></span><span>输出预留 <b>${pol.reserveOutput!=null?nfmt(pol.reserveOutput):'自动'}</b></span><span>图片上限 <b>${imgLimit!=null?nfmt(imgLimit):'未设'}</b></span></div><button class="mini box ctxBudgetBtn" data-a="ctxBudget">${I('SlidersHorizontal')}修改预算</button></div>
  <div class="ctxManageSection ctxHistorySection"><div class="ctxSectionHead"><b>历史与摘要</b><small>${versions.length} 个版本 · 可恢复</small><button class="mini box" data-a="ctxReload">重新载入</button></div><p class="ctxMiniNote">预算只裁剪发送副本；AI 摘要是显式操作，可编辑/恢复，原文与原始附件始终保留。云端摘要模型需要显式确认。</p>
   ${contextVersionError?`<p class="warn">${esc(contextVersionError)}</p>`:''}
   ${versions.length?versions.map(v=>`<details class="ctxVersion${v.active?' active':''}" ${v.active?'open':''}><summary><span class="chip ${v.active?'ok':''}">${v.active?'当前':'历史'}</span> <b>${esc(v.source==='manual-edit'?'手动编辑':v.source==='manual'?'手动摘要':v.source==='ai'?'AI 摘要':'规则回退')}</b> <small>${v.removedTurns?('涵盖 '+v.removedTurns+' 轮 · '):''}${nfmt(v.beforeTokens||0)}→${nfmt(v.afterTokens||0)} tokens${v.afterTokens>v.beforeTokens?" · 摘要更长":""}${v.id===c?.versionId?" · 本次已采用":""}</small></summary><p>${esc((v.text||'').slice(0,600))}</p><div class="row wrap"><button class="mini box" data-a="ctxVerRestore" data-p="${v.id}">设为当前</button><button class="mini box" data-a="ctxVerEdit" data-p="${v.id}">编辑</button><button class="mini box" data-a="ctxVerRegen" data-p="${v.id}">重生成</button></div></details>`).join(''):`<p class="ctxMiniNote">${contextVersionLoading?'载入中…':'暂无摘要版本。超出预算时自动生成规则回退摘要并保留原文。'}</p>`}
   <div class="row wrap ctxHistoryActions"><button class="mini box" data-a="ctxAiSummary">${I('Sparkles')}AI 摘要</button></div>
  </div>
  <div class="ctxManageFoot">${c?.trimmed?`本次已压缩 ${c.removedTurns||0} 轮，节省约 ${nfmt(Math.max(0,(c.beforeTokens||0)-(c.afterTokens||0)))} tokens。`:'本次请求未压缩。'}${cap?'':'容量未知：不会猜测模型窗口。'} 原始记录与附件不会删除。</div>
 </section>`
}
function ctxBudgetOpen(sid,anchor){
 const pol=contextPolicyCurrent(sid),c=latestContext(sid)?.context||{}
 const cap=pol.limit??(c.capacitySource==='manual'?c.capacity:''),res=pol.reserveOutput??'',img=pol.imageTokenLimit??''
 const body=`<div class="ctxBudgetHead"><b>修改预算</b><small>只影响本会话的预算提示，不会修改模型真实上下文窗口或最大输出。</small></div>
  <label class="ctxBudgetField"><span>上下文容量上限 / tokens<small>留空＝跟随引擎或未知；不会放大模型真实窗口</small></span><input id="ctxBudgetCap" type="number" inputmode="numeric" min="1" step="1" value="${esc(cap??'')}" placeholder="跟随引擎 / 未知"></label>
  <label class="ctxBudgetField"><span>输出预留 / tokens<small>只预留在本会话预算里，不会自行改写最大输出</small></span><input id="ctxBudgetReserve" type="number" inputmode="numeric" min="0" step="1" value="${esc(res??'')}" placeholder="自动按比例"></label>
  <label class="ctxBudgetField"><span>图片上限 / tokens<small>手填约束/提醒；无可靠视觉公式时不自动缩放，也不保证不超限；留空清除</small></span><input id="ctxBudgetImage" type="number" inputmode="numeric" min="64" step="1" value="${esc(img??'')}" placeholder="未设"></label>
  <div class="ctxBudgetError" id="ctxBudgetError" role="alert" hidden></div>
  <div class="row ctxBudgetActions"><button class="box" data-a="ctxBudgetCancel">取消</button><button class="primary" data-a="ctxBudgetSave">保存预算</button></div>`
 if(!dropdown('ctxBudget',anchor,body,'修改预算'))return
 const box=layer.querySelector('.quickBox.ctxBudget');if(box)box.dataset.sid=sid
 box?.querySelector('#ctxBudgetCap')?.focus({preventScroll:true})
}
async function ctxBudgetSave(){
 const box=layer.querySelector('.quickBox.ctxBudget'),sid=box?.dataset.sid;if(!box||!sid)return
 const err=box.querySelector('#ctxBudgetError'),showErr=t=>{if(err){err.textContent=t;err.hidden=false}}
 const read=(sel,min,nullable)=>{const text=box.querySelector(sel)?.value?.trim()||'';if(text==='')return nullable?null:NaN;const n=Number(text);return Number.isFinite(n)&&Number.isInteger(n)&&n>=min?n:NaN}
 const limit=read('#ctxBudgetCap',1,true),reserveOutput=read('#ctxBudgetReserve',0,true),imageTokenLimit=read('#ctxBudgetImage',64,true)
 if(Number.isNaN(limit)||Number.isNaN(reserveOutput)||Number.isNaN(imageTokenLimit)){showErr('请输入有效整数：上限 ≥ 1、输出预留 ≥ 0、图片上限 ≥ 64；留空表示清除该项。');return}
 try{
  await api('context/policy',{scope:'session',session:sid,limit,reserveOutput,imageTokenLimit})
  await contextPolicyReload(sid);close();contextPolicyChanged(sid);say('预算已保存；下一条请求按新预算执行')
 }catch(e){showErr('保存失败 · '+e.message)}
}
async function ctxCustomToggle(key,checked,box){
 const sid=box?.dataset.ctxCustom;if(!sid)return
 const custom=Object.assign({},contextPolicyCurrent(sid).custom,{[key]:checked})
 await contextSetPolicy(sid,{custom},'自定义规则已更新')
}
async function summaryField(sid,x,title,value,models){
 const host=x?.closest('.module')||refs[sid]
 const el=document.createElement(models?'select':'textarea')
 el.setAttribute('aria-label',title)
 if(models)for(const m of services.filter(m=>m?.id&&m.kind==='chat'))el.add(new Option((m.metadata?.alias||m.name)+' · '+m.id,m.id))
 else el.rows=10
 if(!models||[...el.options].some(o=>o.value===value))el.value=value
 return await paneConfirm(host,title,[models?'只处理较早的历史。云端模型发送前需要确认。':'原文仍在会话记录中。'],models?'下一步':'保存',x,el)?el.value:null
}
async function aiSummaryFor(sid,x){
 const r=entry(sid),own=services[r?.model]?.id||'';
 const asked=await summaryField(sid,x,'选择摘要模型',S.summaryModel||own,true)
 if(asked===null)return;
 const mid=asked.trim();if(!mid)return say('未选择摘要模型');
 const mdl=services.find(m=>m&&m.id===mid);
 if(!mdl)return say('找不到摘要模型：'+mid+'；请从已配置模型中选择');
 if(mdl.cloud&&!await sessionConfirm(sid,'使用云端摘要',[mdl.name+' 将收到较早历史文本，可能产生费用。'],'允许发送'))return;
 S.summaryModel=mid;save();
 say('正在用摘要模型 '+mid+' 生成较早历史摘要…原文仍完整保留');
 api('context/summarize',{session:sid,model:mid,allowCloud:!!mdl.cloud}).then(()=>{invalidateContextVersions();say('已生成 AI 摘要并设为当前；下次超预算时优先使用');contextViewsChanged();contextRefreshSoon()}).catch(e=>say('AI 摘要未执行 · '+e.message));
}
function insightAct(a,raw,i,x,e){
 const d=x.dataset;
 if(a==='insight'){
  const k=raw,sid=x.closest('.module.session')?.dataset.panel||cur()?.id;
  if(!sid)return true;
  if(quickAnchor===x&&popup==='insight-'+k){close();return true}
  insightCardSession=sid;
  if(k==='provider'){providerMenu(x,sid);return true}
  const label=({stats:'会话统计',tokens:'Token 用量',context:'上下文管理'})[k]||'会话信息';
  if(!dropdown('insight-'+k,x,insightCardHTML(sid,k),label))return true;
  layer.firstElementChild?.classList.add('insightCard','insight-'+k);
  layer.querySelectorAll('.icDiag').forEach(d=>d.addEventListener('toggle',()=>requestAnimationFrame(locateQuick)));
  locateQuick();
  return true;
 }
 if(a==='insightOut'){
  const sid=insightCardSession;
  if(sid&&revealInspector(sid,raw))close();
  return true;
 }
 if(a==='refreshInsights'){invalidateContextVersions();contextViewsChanged();contextRefreshSoon();say('已刷新会话数据');return true}
 if(a==='ctxReload'){invalidateContextVersions();contextViewsChanged();contextRefreshSoon();return true}
  if(a==='ctxPolicy'){const sid=ctxActionSid(x);contextSetPolicy(sid,{policy:d.p},'上下文策略已更新');return true}
   if(a==='ctxAutoRules'){const sid=ctxActionSid(x),on=!contextPolicyCurrent(sid).autoRules;contextSetPolicy(sid,{autoRules:on},on?'已开启自动裁剪；超预算时按所选策略处理':'已关闭自动裁剪；超预算时会停下询问');return true}
   if(a==='ctxLimit'||a==='ctxReserve'||a==='ctxImageLimit'||a==='ctxBudget'){const sid=ctxActionSid(x);ctxBudgetOpen(sid,x);return true}
   if(a==='ctxBudgetCancel'){close();return true}
   if(a==='ctxBudgetSave'){ctxBudgetSave();return true}
  if(a==='ctxAiSummary'){const sid=ctxActionSid(x);aiSummaryFor(sid,x);return true}
 if(a==='ctxVerRestore'){ctxVersionCall({action:'restore',id:d.p});return true}
  if(a==='ctxVerEdit'||a==='ctxVerRegen'){
   const v=contextVersionCache?.versions?.find(v=>v.id===d.p),sid=v?.session||ctxActionSid(x),editing=a==='ctxVerEdit'
   summaryField(sid,x,editing?'编辑摘要':'粘贴重新生成的摘要',v?.text||'',false).then(text=>{if(text!==null)ctxVersionCall({action:editing?'edit':'regenerate',id:d.p,session:sid,text})}).catch(reportError)
   return true
  }
 return false
}

// v0.3.1 Phase 1 GUI: searchable, provenance-aware parameter center built from the shared schema.
function pcTarget(m){
 const operation=({tts:'synth',asr:'asr'})[m.kind]||'chat'
 return {contractMajor:'moduhelm.'+operation+'@1',provider:m.engineId||m.providerId||'builtin',model:m.id,operation}
}
function pcKey(sid,t){return JSON.stringify([sid,t.contractMajor,t.provider,t.model,t.operation])}
function pcLayers(r,m){
 const target=pcTarget(m),key=pcKey(r?.id||'',target)
 return {target,userPreset:S.scopedPresets?.[key]||{},sessionOverride:S.scopedParams?.[key]||{}}
}
function pcRow(d,vals){
 const key=esc(d.key),val=vals[d.key],num=['integer','number'].includes(d.type)
 const attr=' data-pc-key="'+key+'" data-pc-type="'+esc(d.type)+'" aria-label="'+key+'"'
 const choices=d.type==='boolean'?[true,false]:d.options
 const input=choices?'<select'+attr+'><option value="">继承默认</option>'+choices.map(v=>'<option value="'+esc(String(v))+'" '+(String(v)===String(val)?'selected':'')+'>'+esc(String(v))+'</option>').join('')+'</select>':
 '<input'+attr+' type="'+(num?'number':'text')+'" step="'+(d.type==='integer'?1:'any')+'" value="'+esc(String(val??''))+'" placeholder="继承默认" '+(val!=null?'data-set="1"':'')+'>'
 const source=({engineDefault:'引擎默认',modelDefault:'模型默认',userPreset:'用户预设',sessionOverride:'会话覆盖',requestOverride:'单次覆盖',unset:'未设置'})[d.source]
 const ev=({verified:'已验证','engine-declared':'引擎声明',manual:'手动'})[d.evidence]||'未知'
 return '<div class="pcRow" data-pc-search="'+esc([d.key,d.label,d.group,d.description,d.declaredBy].join(' ').toLowerCase())+'"><div class="pcInfo"><b>'+esc(d.label||d.key)+'</b><small>'+key+' · '+esc(d.appliesAt)+' · '+ev+(d.requiresReload?' · 需重载':'')+' · '+esc(String(d.min??'−∞'))+' … '+esc(String(d.max??'+∞'))+'</small><details><summary>为什么是这个值 · '+source+' '+(d.effective==null?'':esc(JSON.stringify(d.effective)))+'</summary><small>'+esc(d.description||'')+' 生效状态 · '+esc(({unknown:'未知',submitted:'已提交',accepted:'已接受',verified:'已验证'})[d.status]||'未知')+' · '+esc(JSON.stringify(d.overridden))+'</small></details></div><div class="pcInput">'+input+'<button class="box mini" data-reset>恢复默认</button></div></div>'
}
async function openParamCenter(r=cur()){
 const m=services[r?.model]
 if(!m)return say('请先选择模型')
 const layers=pcLayers(r,m),key=pcKey(r.id,layers.target)
 try{
  const schema=await api('params/resolve',{model:m.id,...layers})
  const html='<p class="insightNote">'+esc(m.name)+' · '+esc(m.id)+' · '+esc(layers.target.provider)+' · 本会话</p><div class="row"><button class="mini box" id="pcFolds">上下文历史</button><input id="pcSearch" placeholder="搜索参数" style="flex:1"><button class="mini box" data-a="pcClear">清空此目标覆盖</button></div><div class="pcList" id="pcList">'+schema.params.map(d=>pcRow(d,layers.sessionOverride)).join('')+'</div><div class="row between pcFoot"><span id="pcMsg" role="status">执行前仅显示解析结果</span><button class="box primary mini" data-a="pcApply">校验并应用</button></div>'
  prefSizes.paramcenter=[640,610]
  const w=window7('paramcenter','可控参数中心',html,'paramcenter',true)
  w._pc={key,layers}
  w.querySelector('#pcFolds').onclick=()=>openFoldHistory(r.id)
  w.querySelector('#pcSearch').oninput=e=>w.querySelectorAll('.pcRow').forEach(row=>row.hidden=!row.dataset.pcSearch.includes(e.target.value.trim().toLowerCase()))
  for(const el of w.querySelectorAll('[data-pc-key]')){
   el.oninput=()=>el.dataset.set='1'
   el.parentNode.querySelector('[data-reset]').onclick=()=>{el.value='';delete el.dataset.set;el.focus()}
  }
 }catch(e){say('参数中心打开失败 · '+e.message)}
}
function pcRead(w){
 const vals=Object.create(null)
 for(const el of w.querySelectorAll('[data-pc-key]')){
  const {pcType:t,pcKey:k,set}=el.dataset
  if(el.value===''&&!(el.type==='text'&&set))continue
  vals[k]=['integer','number'].includes(t)?Number(el.value):t==='boolean'?el.value==='true':el.value
 }
 return vals
}
async function applyParamCenter(w){
 const {key,layers}=w._pc,vals=pcRead(w)
 try{
  await api('params/resolve',{model:layers.target.model,...layers,sessionOverride:vals})
  ;(S.scopedParams??={})[key]=vals
  save();end7(w);render();say('参数已保存 · 加载项需重载')
 }catch(e){w.querySelector('#pcMsg').textContent='校验失败 · '+e.message}
}
if(typeof insightAct==='function'){const _oldInsightAct=insightAct;insightAct=function(a,raw,i,x,e){
 if(a==='paramCenter'){openParamCenter(bound(x.closest('[data-panel]')?.dataset.panel)||cur());return true}
 if(a==='pcClear'){const w=x.closest('.win7');if(S.scopedParams)delete S.scopedParams[w._pc.key];save();end7(w);say('已清空此目标覆盖');return true}
 if(a==='pcApply'){applyParamCenter(x.closest('.win7'));return true}
 return _oldInsightAct(a,raw,i,x,e)}}

// v0.3.1 Phase 4: AI auto-naming (off / auto / on), local small model by default, manual title protected.
function namingSettings(){
 S.naming=S.naming||{mode:'auto',model:'',cloudExplicit:false,done:{}};
 const nm=S.naming,opts=models.map((m,i)=>m?`<option value="${i}" ${String(nm.model)===String(i)?'selected':''}>${esc(m[0]||('模型 '+i))}${live[i]?.managed?' · 已加载本地':' · '+(services[i]?.online?'在线':'未加载')}</option>`:'').join('');
 return `<p class="insightNote">首轮对话完成后异步生成简短标题；仅在整体任务空闲、没有生成请求时运行，不抢占前台。失败或输出为空时保留原题（取首句），绝不覆盖手动重命名的标题。</p>
 <label class="prefRow"><span>AI 自动命名<small>关闭 / 自动 / 开启</small></span><select data-naming="mode"><option value="off" ${nm.mode==='off'?'selected':''}>关闭</option><option value="auto" ${nm.mode==='auto'?'selected':''}>自动</option><option value="on" ${nm.mode==='on'?'selected':''}>开启</option></select></label>
 <label class="prefRow"><span>命名模型<small>默认选择已加载的本地聊天模型；也可选择已加载语音/小模型</small></span><select data-naming="model"><option value="">自动选择已加载的本地模型</option>${opts}</select></label>
 <label class="prefRow"><span>允许使用显式选择的外部模型<small>自动模式不会自行选云端；只有勾选此项并明确选中外部模型才发送标题请求</small></span><input type="checkbox" data-naming="cloudExplicit" ${nm.cloudExplicit?'checked':''}></label>
 <p class="insightNote">已尝试命名的会话记录保存在本机；失败不会循环重试。手动重命名后自动命名停止。</p>`;
}
document.addEventListener('change',e=>{const k=e.target?.dataset?.naming;if(!k)return;S.naming=S.naming||{mode:'auto',model:'',cloudExplicit:false,done:{}};S.naming[k]=e.target.type==='checkbox'?e.target.checked:e.target.value;save()});
function cleanAutoTitle(text){return String(text||'').replace(/<think>[\s\S]*?<\/think>/g,'').replace(/^[\s"'“”‘’*`#>#-]+|[\s"'“”‘’*`]+$/g,'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)[0]?.replace(/^(会话)?标题[:：]\s*/,'').replace(/[。.!！?？,，;；:：]+$/,'').slice(0,28)||''}
function autoNamingModel(){
 const nm=S.naming||{};if(nm.model!==''&&nm.model!=null&&nm.model!=='auto'){const i=+nm.model;const svc=services[i]||{};if(svc.source==='http'||svc.remote){if(!nm.cloudExplicit)return -1}return models[i]?i:-1}
 for(let i=0;i<models.length;i++){const svc=services[i]||{};if(live[i]?.managed&&svc.kind==='chat'&&svc.source!=='http'&&!svc.remote)return i}
 return -1;
}
let autoTitleBusy=false;
function autoTitleTick(){
 if(typeof S==='undefined'||!S.history)return;S.naming=S.naming||{mode:'auto',model:'',cloudExplicit:false,done:{}};const nm=S.naming;if((nm.mode||'auto')==='off'||autoTitleBusy)return;nm.done=nm.done||{};
 if(jobs.some(j=>isActive(j)))return;
 for(const r of S.history.flat()){
  if(!r?.id||nm.done[r.id]||r.titleManual)continue;
  const js=sessJobs(r.id),done=js.filter(j=>j.state==='done'&&j.input?.kind==='chat');if(!done.length)continue;if(js.some(j=>isActive(j)))continue;
  const mi=autoNamingModel();if(mi<0)continue;
  nm.done[r.id]='pending';save();autoTitleBusy=true;
  setTimeout(async()=>{try{const first=done[0];const lastUser=question(first.input);const ans=String(first.result?.text||'').slice(0,320);
    const job=await api('jobs',{kind:'chat',model:services[mi]?.id||models[mi]?.id||String(mi),session:'__auto_title__',title:'自动命名',messages:[{role:'system',content:'你是会话标题生成器。根据首轮对话生成一个 6 到 16 个汉字的中文短标题，只输出标题本身，不要引号、不要解释、不要标点。'},{role:'user',content:'用户：'+lastUser+'\n助手：'+ans}],max_tokens:32,temperature:0.2});
    let j=job;for(let n=0;n<80&&isActive(j);n++){await new Promise(res=>setTimeout(res,350));try{j=await api('jobs/'+job.id)}catch{break}}
    if(j?.state==='done'&&!r.titleManual){const t=cleanAutoTitle(j.result?.text);if(t){r.title=t;r.autoTitle=true;save();refreshTitles();render()}}
  }catch(e){/* failure keeps existing first-sentence title; do not retry loop */}finally{autoTitleBusy=false;nm.done[r.id]=true;save()}
  },900);return;
 }
}
setInterval(()=>{try{autoTitleTick()}catch(e){}},1500);

if(typeof insightAct==='function'){
 const _recoverPrev=insightAct;
 insightAct=function(a,raw,i,x,e){
  const j=(jobs||[]).find(v=>v.id===raw),run=(typeof harnessRuns==='object'&&harnessRuns?.[raw])||null,sid=j?.input?.session||run?.session||cur()?.id;
  if(a==='ctxRecoverHistory'){if(sid)revealInspector(sid,'context','.ctxHistorySection');return true}
  if(a==='ctxRecoverOutput'){
   const value=esc(S.opts[sid+'_最大输出']||'')
   const content='<label>本会话最大输出<input type="number" min="1" step="1" placeholder="不指定上限" value="'+value+'"><small>留空清除设置。保存会同时清除预算中的输出预留，草稿保留。</small></label><div class="row actions">'+btn('close','取消','','box')+btn('saveOutput:'+sid,'保存','','primary')+'</div>'
   if(dropdown('outputLimit',x,content,'调整输出'))layer.querySelector('input').focus()
   return true
  }
  if(a==='saveOutput'){
   const input=layer.querySelector('.outputLimit input')
   if(!input||!input.reportValidity()||!entry(raw))return true
   const value=input.value
   x.disabled=true
   api('context/policy',{scope:'session',session:raw,reserveOutput:null}).then(()=>{
    if(value)S.opts[raw+'_最大输出']=value
    else delete S.opts[raw+'_最大输出']
    save();params();contextPolicyEnsure(raw,true)
    if(layer.contains(x))close()
    say('已调整输出设置，草稿仍保留')
   }).catch(reportError).finally(()=>x.disabled=false)
   return true
  }
  if(a==='ctxRecoverImages'){say('请移除或重新选择本次图片；只有声明了可信视觉公式的模型才会自动缩放，未知图片不会猜 token 或冒充已适配');return true}
  if(a==='ctxRecoverAiSummary'){if(sid)aiSummaryFor(sid,x);return true}
   if(a==='ctxRecoverContext'){if(sid)revealInspector(sid,'context','.ctxBudgetCard');return true}
  if(a==='ctxRecoverNew'){const text=entry(sid)?.draft||'';openMode(0,true);const nr=cur();if(nr){nr.draft=text;save();render()}say('已开新会话并保留草稿');return true}
  return _recoverPrev(a,raw,i,x,e)}}

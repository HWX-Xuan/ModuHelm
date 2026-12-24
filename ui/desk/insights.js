// v0.3.1: three session-bound, dockable insight panels (statistics / token usage / context).
// v0.3.2: compact composer entries open anchored info cards; cards can detach to the same panels.
let contextVersionCache=null,contextVersionLoading=false,contextVersionError='',insightSig=new Map(),insightCardSession='';
const nfmt=n=>n==null?'未知':Number(n).toLocaleString('zh-CN');
const pctOf=(a,b)=>b>0?Math.round(a/b*100):0;
const insightSession=id=>{const b=S.bindings[id]||'',r=entry(b)||entry(S.owners[id]||'')||panelTarget(id).r||cur();return r?.id||cur()?.id};
const sessJobs=id=>(jobs||[]).filter(j=>j?.input?.session===id);
const visibleSessJobs=id=>sessJobs(id).filter(j=>!(j?.input?.internal===true||!!j?.input?.agentRun||(typeof isLegacyHarnessJob==='function'&&isLegacyHarnessJob(j))));
function latestContext(id){return sessJobs(id).filter(j=>j.context&&j.state!=='failed'||j.context?.over).sort((a,b)=>(b.ended||b.created||0)-(a.ended||a.created||0))[0]||null}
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
  return {jobs:runs.length,done:runs.filter(run=>run.state==='done').length,chat:steps.length,modelSteps:steps.length,toolSteps:tools.length,wallMs,firstAvg:firsts.length?firsts.reduce((a,b)=>a+b,0)/firsts.length:null,tok,avgSpeed:wallMs>0?tok/(wallMs/1000):null,elapsed:runs.reduce((a,run)=>a+((run.ended&&run.created)?Math.max(0,(run.ended-run.created)/1000):0),0),toolMs:tools.length?toolMs:null};
 }
 const js=visibleSessJobs(id),done=js.filter(j=>j.state==='done'),chat=done.filter(j=>j.input?.kind==='chat');
 const wall=done.reduce((a,j)=>a+(+j.result?.wall_s||0),0);
 const firsts=chat.map(j=>j.result?.first_ms).filter(x=>typeof x==='number');
 const tok=chat.reduce((a,j)=>a+(+j.result?.tokens||0),0);
 const elapsed=js.reduce((a,j)=>a+((j.ended&&j.started)?Math.max(0,(j.ended-j.started)/1000):(+j.result?.wall_s||0)),0);
 return {jobs:js.length,done:done.length,chat:chat.length,wallMs:wall*1000,firstAvg:firsts.length?firsts.reduce((a,b)=>a+b,0)/firsts.length:null,tok,avgSpeed:wall>0?tok/wall:null,elapsed};
}
function aggTokens(id){
 if(typeof harnessMode==='function'&&harnessMode(entry(id)||{})!=='chat'){
  const runs=Object.values(typeof harnessRuns==='object'&&harnessRuns?harnessRuns:{}).filter(run=>run.session===id);
  const used=runs.flatMap(run=>(run.steps||[]).filter(s=>s.type==='model'&&s.usage));
  let prompt=0,completion=0,total=0,cached=0,cachedCovered=0,promptCovered=0,jobsWithPrompt=0,jobsWithCache=0,jobsWithCompletion=0;
  for(const s of used){const u=s.usage;
   if(typeof u.prompt_tokens==='number'){prompt+=u.prompt_tokens;promptCovered+=u.prompt_tokens;jobsWithPrompt++}
   if(typeof u.completion_tokens==='number'){completion+=u.completion_tokens;jobsWithCompletion++}
   if(typeof u.total_tokens==='number')total+=u.total_tokens;else total+=(u.prompt_tokens||0)+(u.completion_tokens||0);
   if(typeof u.cached_tokens==='number'){cached+=u.cached_tokens;cachedCovered+=u.prompt_tokens||0;jobsWithCache++}
  }
  return {jobs:used.length,prompt,completion,total,cached,cachedCovered,promptCovered,jobsWithPrompt,jobsWithCache,jobsWithCompletion};
 }
 const used=visibleSessJobs(id).filter(j=>j.state==='done'&&j.result?.usage);
 let prompt=0,completion=0,total=0,cached=0,cachedCovered=0,promptCovered=0,jobsWithPrompt=0,jobsWithCache=0,jobsWithCompletion=0;
 const seen=new Set();
 for(const j of used){if(seen.has(j.id))continue;seen.add(j.id);const u=j.result.usage;
  if(typeof u.prompt_tokens==='number'){prompt+=u.prompt_tokens;promptCovered+=u.prompt_tokens;jobsWithPrompt++}
  if(typeof u.completion_tokens==='number'){completion+=u.completion_tokens;jobsWithCompletion++}
  if(typeof u.total_tokens==='number')total+=u.total_tokens;else total+=(u.prompt_tokens||0)+(u.completion_tokens||0);
  if(typeof u.cached_tokens==='number'){cached+=u.cached_tokens;cachedCovered+=u.prompt_tokens||0;jobsWithCache++}
 }
 return {jobs:used.length,prompt,completion,total,cached,cachedCovered,promptCovered,jobsWithPrompt,jobsWithCache,jobsWithCompletion};
}
function insightMetrics(r){
 const s=aggStats(r.id),t=aggTokens(r.id),c=latestContext(r.id)?.context||null;
 const rate=t.jobsWithCache&&t.cachedCovered>0?t.cached/t.cachedCovered*100:null;
 const cap=c?.capacity,used=c?((c.afterTokens||0)+(c.reserveOutput||0)):0;
 const pct=cap?Math.min(100,Math.round(used/Math.max(1,cap)*100)):null;
 const speed=s.avgSpeed!=null&&isFinite(s.avgSpeed)&&s.avgSpeed>0?fmtSpeed(s.avgSpeed):'';
 return {s,t,c,rate,cap,used,pct,speed};
}
function insightEntries(r){
 const m=insightMetrics(r),s=m.s,t=m.t,rate=m.rate,pct=m.pct;
// Agent/预设的轮、步与 Token 来自真实运行步骤；普通聊天继续用引擎任务记录。
const stepsCount=s.modelSteps??s.done;
const stats=`<b>${nfmt(s.chat)} 轮 ${nfmt(stepsCount)} 步</b>${m.speed?`<span class="tmSub">· ${m.speed}</span>`:''}`;
 const tokens=`<b>${t.jobsWithPrompt||t.jobsWithCompletion||t.jobs?fmtShort(t.total)+' tok':'Token 未知'}</b><span class="tmSub">${rate==null?'缓存命中未知':`缓存命中 ${rate.toFixed(1).replace(/\.0$/,'')}%`}</span>`;
 const context=`<i class="tmRing${pct==null?' unknown':''}" style="--pct:${pct??0}"></i><span>上下文 ${pct==null?'—':pct+'%'}</span>`;
 const chips=[];
 if(s.chat>0)chips.push(['stats','会话统计',stats]);
 if(t.jobs>0&&(t.jobsWithPrompt||t.jobsWithCompletion))chips.push(['tokens','Token 用量',tokens]);
 if(m.c&&m.cap&&m.used>0)chips.push(['context','上下文管理',context]);
 return chips.map(([k,label,body])=>{
  const active=Object.keys(refs).some(id=>kind(id)===k&&(S.owners[id]===r.id||(!S.bindings[id]&&kind(id)===k)));
  return `<button class="insightChip metric${active?' sel':''}" data-a="insight:${k}" title="查看当前会话的${label}" aria-haspopup="dialog">${k==='stats'?I('ChartNoAxesCombined'):k==='tokens'?I('Database'):''}${body}</button>`;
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
 return `<div class="icHead"><div class="icTitle">${I(ic)}<span>${title}</span></div><div class="icHeadRight">${main?`<span class="icMain">${main}</span>`:''}<button class="icOut" data-a="insightOut:${k}" title="移到独立窗口" aria-label="移到独立窗口">${I('ExternalLink')}</button></div></div>`;
}
function icRow(label,val,dot=''){
 return `<div class="icRow">${dot?`<span class="icDot" style="background:${dot}"></span>`:''}<span class="icLabel">${label}</span><b class="icVal">${val}</b></div>`;
}
function insightCardHTML(sid,k){
 const r=entry(sid);
 if(!r)return '<div class="insightCardEmpty">选择一个会话查看。</div>';
 if(k==='stats'){
  const s=aggStats(sid);
  return `${insightCardHead(k,'会话统计',s.avgSpeed>0&&isFinite(s.avgSpeed)?fmtSpeed(s.avgSpeed):'')}
   <div class="icRule"></div>
   <div class="icHero"><b>${nfmt(s.chat)} 轮 ${nfmt(s.done)} 步</b><small>${s.done?'本会话已完成的任务与对话请求':'尚无已完成任务'}</small></div>
   <div class="icRows">
    ${icRow('模型用时',s.wallMs>0?fmtDurMs(s.wallMs):'未知')}
    ${icRow('工具调用用时','—')}
    ${icRow('首 token 平均（TTFT）',fmtLatMs(s.firstAvg))}
    ${icRow('输出速度（TPS）',fmtSpeed(s.avgSpeed))}
   </div>
   <p class="icFoot">轮＝已完成的对话请求 · 步＝本会话已完成的任务${s.done?'':' · 暂无已完成任务'}</p>`;
 }
 if(k==='tokens'){
  const t=aggTokens(sid),has=t.jobsWithPrompt>0||t.jobsWithCompletion>0||t.jobs>0;
  const rate=t.jobsWithCache&&t.cachedCovered>0?t.cached/t.cachedCovered*100:null;
  return `${insightCardHead(k,'Token 用量',has?`${nfmt(t.total)} tok`:'未知')}
   <div class="icRule"></div>
   <div class="icRows">
    ${icRow('缓存命中',rate==null?'未知':rate.toFixed(1)+'%')}
    ${icRow('未缓存输入',t.jobsWithCache>0?nfmt(t.jobsWithCache?t.cachedCovered-t.cached:null):'未知')}
    ${icRow('缓存读取',t.jobsWithCache>0?nfmt(t.cached):'未知')}
    ${icRow('输出',t.jobsWithCompletion>0?nfmt(t.completion):'未知')}
   </div>
   <p class="icFoot">${t.jobs?'仅汇总引擎实际返回的 usage；缺失显示未知。':'发送一次对话后显示用量。'}</p>`;
 }
 const l=latestContext(sid),c=l?.context;
 if(!c)return `${insightCardHead('context','上下文已用','未知')}<div class="icRule"></div><p class="icFoot icNoData">尚无发送记录 · 发送一次消息后显示容量与占用估算。</p>`;
 const after=c.after||c.before||{},cap=c.capacity,reserve=c.reserveOutput||0,used=(c.afterTokens||0)+reserve;
 const pct=cap?Math.min(100,Math.round(used/Math.max(1,cap)*100)):null;
 const right=cap?`~${fmtShort(used)} / ${fmtShort(cap)}`:`约 ~${fmtShort(used)} tok`;
 const cls=pct!=null&&pct>=95?' hot':pct!=null&&pct>=85?' warn':'';
 const rows=[[('系统提示词'),(after.system||0)+(after.template||0),'#c5c9d2'],[('工具定义'),after.tools||0,'#b58cff'],[('对话消息'),(after.history||0)+(after.current||0),'#58a6ff']];
 if((after.attachments||0)>0)rows.push(['图片附件',after.attachments||0,'#64d2a2']);
 if(reserve>0)rows.push(['输出预留',reserve,'#f0b86b']);
 const src=({manual:'手动设置容量','engine-declared':'引擎声明容量',unknown:'容量未知'})[c.capacitySource]||'容量来源未知';
 return `${insightCardHead('context',`上下文已用 <b>${pct==null?'未知':pct+'%'}</b>`,right)}
  <div class="icBar${cls}"><i style="width:${pct==null?0:Math.max(pct>0?2:0,pct)}%"></i></div>
  <div class="icRows">${rows.map(([label,v,dot])=>icRow(label,v>0?`~${nfmt(v)}`:'0',dot)).join('')}</div>
  <p class="icFoot">${c.estimated?'预请求估算（~）· ':''}${src}${c.trimmed?` · 已压缩 ${c.removedTurns} 轮`:''}</p>`;
}
function insightShell(id,titleText,sub,body){
 return `<div class="insightPanel"><div class="insightHead between"><div><b>${titleText}</b><small>${esc(sub)}</small></div><button class="mini box" data-a="refreshInsights">${I('RefreshCw')}<span>刷新</span></button></div>${body}</div>`
}
function renderInsightPanel(id,k){
 const el=refs[id];if(!el)return
 const sid=insightSession(id),r=entry(sid)
 if(!r){el.innerHTML='<div class="pad muted">选择一个会话查看。</div>';return}
 let html=''
 if(k==='stats'){
  const s=aggStats(sid)
  html=insightShell(id,'会话统计','跟随 · '+(r.title||'未命名')+' · '+name(r.model),`<div class="statGrid">
   <div><small>任务总数</small><b>${s.jobs}</b><i>完成 ${s.done}</i></div>
   <div><small>对话轮次</small><b>${s.chat}</b><i>按已完成请求</i></div>
   <div><small>模型耗时</small><b>${s.done?s.wallMs.toFixed(0)+' ms':'未知'}</b><i>全部生成累计</i></div>
   <div><small>首 token 延迟</small><b>${s.firstAvg==null?'未知':Math.round(s.firstAvg)+' ms'}</b><i>${s.chat?'平均 · 引擎上报':'暂无数据'}</i></div>
   <div><small>输出速度</small><b>${s.avgSpeed==null||!isFinite(s.avgSpeed)?'未知':s.avgSpeed.toFixed(1)+' tok/s'}</b><i>输出 tokens / 生成耗时</i></div>
<div><small>工具耗时</small><b>${s.toolMs==null?'—':fmtDurMs(s.toolMs)}</b><i>${s.toolMs==null?'暂无工具调用计时':'按工具步骤累计'}</i></div>
</div><p class="insightNote">${s.modelSteps!=null?'统计来自本会话 Agent 运行的实际模型/工具步骤：轮=模型调用次数，模型耗时为每轮模型步骤开始到结束累计。':'统计来自本会话已返回的任务记录，不会重复计算重试或加载任务。'}</p>`)
 } else if(k==='tokens'){
  const t=aggTokens(sid),rate=t.jobsWithCache&&t.cachedCovered>0?t.cached/t.cachedCovered:null
  html=insightShell(id,'Token 用量','跟随 · '+(r.title||'未命名'),`<div class="tokenMain"><div><small>总 tokens</small><b>${t.jobs?'':''}${t.jobsWithPrompt||t.jobsWithCompletion?nfmt(t.total):'未知'}</b></div>
   <div class="tokenBar"><i style="width:${t.total?Math.max(2,pctOf(t.prompt,t.total)):0}%"></i><span style="width:${t.total?Math.max(0,pctOf(t.completion,t.total)):0}%"></span></div></div>
   <div class="statGrid"><div><small>累计输入</small><b>${t.jobsWithPrompt?nfmt(t.prompt):'未知'}</b></div><div><small>累计输出</small><b>${t.jobsWithCompletion?nfmt(t.completion)+(!t.jobsWithCache&&t.jobsWithCompletion?' <i>估算</i>':''):'未知'}</b></div><div><small>缓存读取</small><b>${t.jobsWithCache?nfmt(t.cached):'未知'}</b></div><div><small>未缓存输入</small><b>${t.jobsWithCache?nfmt(t.cachedCovered-t.cached):'未知'}</b></div><div><small>缓存命中率</small><b>${rate==null?'未知':(rate*100).toFixed(1)+'%'}</b></div><div><small>计入请求</small><b>${t.jobs}</b></div></div>
   <p class="insightNote">${t.jobsWithCache?'缓存来自引擎 usage 明确字段。':'引擎未提供缓存命中信息，无法判断。'} ${t.jobsWithPrompt>t.jobsWithCache&&t.jobsWithCache?'部分请求缺少缓存明细，命中率仅按已知输入计算。':''}</p>`)
 } else {
  contextRefreshSoon()
  const l=latestContext(sid),c=l?.context,versions=(contextVersionCache?.versions||[]).filter(v=>v.session===sid).sort((a,b)=>(b.active?1:0)-(a.active?1:0)||((b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0)))
  const pol=c?.policy||'smart',cap=c?.capacity,used=c?(c.afterTokens||0)+(c.reserveOutput||0):0,rate=cap?Math.min(100,Math.round(used/Math.max(1,cap)*100)):0
  const after=c?.after||c?.before||{}
  const ring=cap?`<div class="ctxRing" style="background:conic-gradient(var(--accent) ${Math.min(360,rate*3.6)}deg, var(--line) 0deg)"><div><b>${rate}%</b><small>${nfmt(used)} / ${nfmt(cap)}</small></div></div>`:`<div class="ctxRing unknown"><div><b>未知</b><small>${c?'约 '+nfmt(c.afterTokens)+' tokens':'尚无记录'}</small></div></div>`
  const cats=[['系统/固定',after.system],['历史对话',after.history],['当前请求',after.current],['附件',after.attachments],['工具/模板',(after.tools||0)+(after.template||0)]]
  html=insightShell(id,'上下文管理','跟随 · '+(r.title||'未命名'),`<div class="ctxTop">${ring}<div class="ctxMeta"><div><small>策略</small><b>${({off:'关闭裁剪',basic:'基础裁剪',smart:'智能摘要',custom:'自定义'})[pol]||pol}</b></div><div><small>容量来源</small><b>${c?({manual:'手动设置', 'engine-declared':'引擎声明', unknown:'未知'}) [c.capacitySource]||c.capacitySource:'未知'}</b></div><div><small>输出预留</small><b>${c?nfmt(c.reserveOutput):'—'}</b></div></div></div>
   ${c?`<div class="ctxCats">${cats.map(([k,v])=>`<div><span>${k}</span><b>${nfmt(v||0)}</b></div>`).join('')}</div><p class="insightNote">预请求估算，不是引擎精确 tokenizer。${c.trimmed?`本请求已压缩 ${c.removedTurns} 轮，节省约 ${nfmt(Math.max(0,(c.beforeTokens||0)-(c.afterTokens||0)))} tokens。`:'本请求未压缩。'}${cap?'':'容量未知：不会猜测窗口上限，默认发送原图。'}</p>`:'<p class="insightNote">还没有发送记录，无法展示预算。发送一次消息后将出现容量、占用估算与压缩差异。</p>'}
   <div class="ctxPolicyRow">${[['off','关闭'],['basic','基础'],['smart','智能'],['custom','自定义']].map(([v,t])=>`<button class="mini box ${pol===v?'sel':''}" data-a="ctxPolicy" data-p="${v}">${t}</button>`).join('')}<button class="mini box" data-a="ctxAutoRules">自动裁剪：${c?.autoRules===false?'关':'开'}</button><button class="mini box" data-a="ctxLimit">设上限${cap?'：'+nfmt(cap):''}</button><button class="mini box" data-a="ctxReserve">输出预留${c?':'+nfmt(c.reserveOutput):''}</button><button class="mini box" data-a="ctxImageLimit">图片上限${c?.imageBudget?.manualLimit?':'+nfmt(c.imageBudget.manualLimit):''}</button><button class="mini box" data-a="ctxAiSummary">AI 摘要</button></div>
   <div class="ctxSectionHead"><b>历史与摘要</b><small>${versions.length} 个版本 · 可恢复</small><button class="mini box" data-a="ctxReload">重新载入</button></div>
   ${contextVersionError?`<p class="warn">${esc(contextVersionError)}</p>`:''}
    ${versions.length?versions.map(v=>`<details class="ctxVersion${v.active?' active':''}" ${v.active?'open':''}><summary><span class="chip ${v.active?'ok':''}">${v.active?'当前':'历史'}</span> <b>${esc(v.source==='manual-edit'?'手动编辑':v.source==='manual'?'手动摘要':v.source==='ai'?'AI 摘要':'规则回退')}</b> <small>${v.removedTurns?('压缩 '+v.removedTurns+' 轮 · '):''}${nfmt(v.beforeTokens||0)}→${nfmt(v.afterTokens||0)} tokens</small></summary><p>${esc((v.text||'').slice(0,600))}</p><div class="row wrap"><button class="mini box" data-a="ctxVerRestore" data-p="${v.id}">设为当前</button><button class="mini box" data-a="ctxVerEdit" data-p="${v.id}">编辑</button><button class="mini box" data-a="ctxVerRegen" data-p="${v.id}">重生成</button></div></details>`).join(''):`<p class="insightNote">${contextVersionLoading?'载入中…':'暂无摘要版本。超出预算时会自动生成规则回退摘要并保留原文。'}</p>`}
    <p class="insightNote">随预算自动执行 S0 规则裁剪与 S1 工具头尾裁剪；“自动裁剪：关”会改为停下询问。AI 摘要是显式操作：默认用当前会话模型，生成后可编辑/重生成/恢复，并在下次超预算时优先使用；云端模型需要显式确认。原文和原始附件始终保留。</p>`)
 }
 if(el._sig!==html){el._sig=html;el.innerHTML=html}
}
function renderInsights(){for(const id of Object.keys(refs)){const k=kind(id);if(k==='stats'||k==='tokens'||k==='context'){try{renderInsightPanel(id,k)}catch(e){console.error(e)}}}}
function contextRefreshSoon(){if(contextVersionLoading||contextVersionCache)return;contextVersionLoading=true;api('context/versions').then(r=>{contextVersionCache=r;contextVersionError='';contextVersionLoading=false;renderInsights()}).catch(e=>{contextVersionLoading=false;contextVersionError='摘要载入失败 · '+e.message;renderInsights()})}
async function ctxVersionCall(body,refresh=true){try{await api('context/versions',body);contextVersionCache=null;contextVersionLoading=false;renderInsights();say('已更新摘要/消息管理')}catch(e){say('操作失败 · '+e.message)}}
function aiSummaryFor(sid){
 const r=entry(sid),own=services[r?.model]?.id||'';
 const options=services.filter(m=>m&&m.id).map(m=>m.id+' · '+(m.metadata?.alias||m.name||'')).join('\n');
 const asked=prompt('选择用于生成较早历史摘要的模型 id（可复制下方列表；留空取消）。它可以是本地模型，也可以是你已配置的云端模型；云端需要下一步显式确认。\n\n'+options, S.summaryModel||own);
 if(asked===null)return;
 const mid=asked.trim();if(!mid)return say('未选择摘要模型');
 const mdl=services.find(m=>m&&m.id===mid);
 if(!mdl)return say('找不到摘要模型：'+mid+'；请从已配置模型中选择');
 if(mdl.cloud&&!confirm('该摘要模型标记为云端，会把较早历史文本发送给它。明确允许云端摘要？'))return;
 S.summaryModel=mid;save();
 say('正在用摘要模型 '+mid+' 生成较早历史摘要…原文仍完整保留');
 api('context/summarize',{session:sid,model:mid,allowCloud:!!mdl.cloud}).then(()=>{contextVersionCache=null;contextVersionLoading=false;say('已生成 AI 摘要并设为当前；下次超预算时优先使用');render()}).catch(e=>say('AI 摘要未执行 · '+e.message));
}
function insightAct(a,raw,i,x,e){
 const d=x.dataset;
 if(a==='insight'){
  const k=raw,sid=x.closest('.module.session')?.dataset.panel||cur()?.id;
  if(!sid)return true;
  if(quickAnchor===x&&popup==='insight-'+k){close();return true}
  insightCardSession=sid;
  const label=({stats:'会话统计',tokens:'Token 用量',context:'上下文管理'})[k]||'会话信息';
  if(!dropdown('insight-'+k,x,insightCardHTML(sid,k),label))return true;
  layer.firstElementChild?.classList.add('insightCard','insight-'+k);
  locateQuick();
  return true;
 }
 if(a==='insightOut'){
  const sid=insightCardSession||cur()?.id;close();
  if(sid)toggleSessionTool(sid,raw,true);
  return true;
 }
 if(a==='refreshInsights'){contextVersionCache=null;contextVersionLoading=false;renderInsights();say('已刷新会话数据');return true}
 if(a==='ctxReload'){contextVersionCache=null;contextVersionLoading=false;renderInsights();return true}
 if(a==='ctxPolicy'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');api('context/policy',{scope:'session',session:sid,policy:d.p}).then(()=>{say('上下文策略已更新');render()}).catch(e=>say('策略更新失败 · '+e.message));return true}
  if(a==='ctxAutoRules'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');const off=latestContext(sid)?.context?.autoRules===false;api('context/policy',{scope:'session',session:sid,autoRules:off}).then(()=>{say(off?'已开启自动规则裁剪（S0/S1）':'已关闭自动规则裁剪；超预算时会停下询问');render()}).catch(e=>say('更新失败 · '+e.message));return true}
  if(a==='ctxLimit'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');const v=prompt('上下文容量上限（tokens，留空表示跟随引擎/未知）',latestContext(sid)?.context?.capacity||'');if(v===null)return true;api('context/policy',{scope:'session',session:sid,limit:v.trim()===''?null:Math.max(1,+v)}).then(()=>{say('上下文上限已更新');render()}).catch(e=>say('更新失败 · '+e.message));return true}
  if(a==='ctxReserve'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');const v=prompt('为输出预留的 tokens（仅预算提示，不会擅自设置最大输出）',latestContext(sid)?.context?.reserveOutput||'');if(v===null)return true;api('context/policy',{scope:'session',session:sid,reserveOutput:v.trim()===''?null:Math.max(0,+v)}).then(()=>{say('输出预留已更新');render()}).catch(e=>say('更新失败 · '+e.message));return true}
  if(a==='ctxImageLimit'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');const v=prompt('手填最大图片 token（仅作提醒/约束；没有可信视觉公式时不会自动缩放，也不保证不超限。留空清除）',latestContext(sid)?.context?.imageBudget?.manualLimit||'');if(v===null)return true;api('context/policy',{scope:'session',session:sid,imageTokenLimit:String(v).trim()===''?null:Math.max(64,+v)}).then(()=>{say('图片 token 上限提示已更新');render()}).catch(e=>say('更新失败 · '+e.message));return true}
  if(a==='ctxAiSummary'){const sid=insightSession(x.closest('[data-panel]')?.dataset.panel||'');aiSummaryFor(sid);return true}
 if(a==='ctxVerRestore'){ctxVersionCall({action:'restore',id:d.p});return true}
 if(a==='ctxVerEdit'){const v=(contextVersionCache?.versions||[]).find(v=>v.id===d.p);const t=prompt('编辑摘要（原文仍在会话记录中）',v?.text||'');if(t===null)return true;ctxVersionCall({action:'edit',id:d.p,session:v?.session||insightSession(x.closest('[data-panel]')?.dataset.panel||''),text:t});return true}
 if(a==='ctxVerRegen'){const v=(contextVersionCache?.versions||[]).find(v=>v.id===d.p);const t=prompt('重新生成摘要文本（可交给已配置的小模型改写后粘贴）',v?.text||'');if(t===null)return true;ctxVersionCall({action:'regenerate',id:d.p,text:t});return true}
 return false
}

// v0.3.1 Phase 1 GUI: searchable, provenance-aware parameter center built from the shared schema.
let paramCenterSchema=null;
function pcOptions(d,curVal){const opts=d.options||[];return `<option value="">默认（省略）</option>`+opts.map(o=>`<option value="${esc(typeof o==='string'?o:JSON.stringify(o))}" ${String(curVal)===String(o)?'selected':''}>${esc(String(o))}</option>`).join('')}
function pcRow(d,val){const t=d.type;let input='';
 if(t==='enum')input=`<select data-pc-key="${esc(d.key)}" data-pc-type="enum">${pcOptions(d,val)}</select>`;
 else if(t==='boolean')input=`<label class="row"><input type="checkbox" data-pc-key="${esc(d.key)}" data-pc-type="boolean" ${val===true?'checked':''}><span>${val===true?'启用':'默认/关闭'}</span></label>`;
 else input=`<input data-pc-key="${esc(d.key)}" data-pc-type="${esc(t)}" type="${['integer','number'].includes(t)?'number':'text'}" ${['integer','number'].includes(t)?`step="${t==='integer'?1:'any'}"`:''} value="${val==null?'':esc(val)}" placeholder="${d.default==null?'未设置':'默认 '+esc(d.default)}" ${d.min!=null?'min="'+d.min+'"':''} ${d.max!=null?'max="'+d.max+'"':''}>`;
 const ev=({verified:'已验证', 'engine-declared':'引擎声明', manual:'手动', unverified:'未验证'})[d.evidence]||d.evidence||'未标注';
 return `<div class="pcRow" data-pc-search="${esc((d.key+' '+d.label+' '+(d.group||'')+' '+(d.description||'')+' '+(d.declaredBy||'')).toLowerCase())}"><div class="pcInfo"><b>${esc(d.label||d.key)}</b><small>${esc(d.key)} · ${esc(d.group||'其他')} · ${esc(d.scope||'generation')}${d.default!=null?' · 默认 '+esc(d.default):''}${d.min!=null||d.max!=null?` · ${d.min??'−∞'}…${d.max??'+∞'}`:''}</small><div class="row wrap"><span class="chip ${d.evidence==='verified'?'ok':''}">${ev}</span>${d.declaredBy?`<span class="chip">${esc(d.declaredBy)}</span>`:''}${d.requiresReload?'<span class="chip warn">需重载</span>':''}</div>${d.description?`<p class="insightNote">${esc(d.description)}</p>`:''}</div><div class="pcInput">${input}</div></div>`
}
async function openParamCenter(){try{let r;try{r=await api('params/schema')}catch(e){return say('无法读取参数定义 · '+e.message)}paramCenterSchema=r;
 const sid=cur()?.id||'',m=cur()?.model||modelCenterModel();const vals=S.schemaOpts||{};const groups=[...new Set(paramCenterSchema.params.map(x=>x.group||'其他'))];
 const html=`<p class="insightNote">统一来自 /api/params/schema（版本 ${esc(paramCenterSchema.schemaVersion||'1.0')}）。显示来源、状态、范围与是否需要重载；空值不发送。</p><div class="row"><input id="pcSearch" placeholder="搜索参数、别名、引擎或说明…" style="flex:1"><button class="mini box" data-a="pcClear">${'清空本会话覆盖'}</button></div><div id="pcList" class="pcList">${groups.map(g=>`<h4>${esc(g)}</h4>`+paramCenterSchema.params.filter(x=>(x.group||'其他')===g).map(d=>pcRow(d,vals[sid+'/'+d.key])).join('')).join('')}</div><div class="row between pcFoot"><span id="pcMsg" class="insightNote">${esc(name(m))} · 仅保存本会话覆盖；加载/上下文项按各自范围应用。</span><button class="box primary mini" data-a="pcApply">校验并应用</button></div>`;
 const w=window7('paramcenter','可控参数中心',html,'paramcenter');w._pcSession=sid;setTimeout(()=>{const s=w.querySelector('#pcSearch');if(s)s.oninput=()=>{const q=s.value.trim().toLowerCase();w.querySelectorAll('.pcRow').forEach(r=>r.hidden=!!q&&!r.dataset.pcSearch.includes(q))}},0)
 }catch(e){say('参数中心打开失败 · '+e.message)}}
function modelCenterModel(){return cur()?.model||''}
async function applyParamCenter(w){const sid=w._pcSession||cur()?.id||'';const vals={};const types={};w.querySelectorAll('[data-pc-key]').forEach(el=>{types[el.dataset.pcKey]=el.dataset.pcType;if(el.type==='checkbox'){if(el.checked)vals[el.dataset.pcKey]=true;}else if(String(el.value).trim()!==''){const v=el.value,ty=el.dataset.pcType;vals[el.dataset.pcKey]=['integer','number'].includes(ty)?Number(v):(ty==='boolean'?v==='true':v)}});
const msg=w.querySelector('#pcMsg');try{const r=await api('params/validate',{values:vals});if(!r.valid){if(msg){msg.textContent='校验失败：'+r.errors.map(e=>e.message).join('；');msg.style.color='var(--warn)'}return}
  S.schemaOpts=S.schemaOpts||{};for(const d of (paramCenterSchema?.params||[]))delete S.schemaOpts[sid+'/'+d.key];for(const [k,v] of Object.entries(vals))S.schemaOpts[sid+'/'+k]=v;
  const ctx={};if(vals.context_policy!=null)ctx.policy=vals.context_policy;if(vals.context_limit!=null&&vals.context_limit!=='')ctx.limit=Number(vals.context_limit);if(vals.reserve_output!=null&&vals.reserve_output!=='')ctx.reserveOutput=Number(vals.reserve_output);
  if(Object.keys(ctx).length)await api('context/policy',{scope:'session',session:sid,...ctx});
  save();end7(w);render();say('参数已校验并应用 · 下一条请求生效');}
 catch(e){if(msg){msg.textContent='应用失败 · '+e.message;msg.style.color='var(--warn)'}}
}
if(typeof insightAct==='function'){const _oldInsightAct=insightAct;insightAct=function(a,raw,i,x,e){
 if(a==='paramCenter'){openParamCenter();return true}
 if(a==='pcClear'){const w=x.closest('.win7'),sid=w?._pcSession||cur()?.id||'';if(S.schemaOpts)for(const k of Object.keys(S.schemaOpts))if(k.startsWith(sid+'/'))delete S.schemaOpts[k];save();if(w)end7(w);say('已清空本会话的参数覆盖');return true}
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
  if(a==='ctxRecoverHistory'){if(sid)toggleSessionTool(sid,'context');return true}
  if(a==='ctxRecoverOutput'){const val=prompt('把本会话最大输出调整为多少 tokens？留空清除最大输出设置（不会再隐式发送默认值）',S.opts[sid+'_最大输出']||'');if(val===null)return true;if(String(val).trim()==='')delete S.opts[sid+'_最大输出'];else S.opts[sid+'_最大输出']=String(Math.max(1,+val));save();try{api('context/policy',{scope:'session',session:sid,reserveOutput:0}).catch(()=>{})}catch{}say('已调整输出设置，草稿仍保留，可直接重试');render();return true}
  if(a==='ctxRecoverImages'){say('请移除或重新选择本次图片；只有声明了可信视觉公式的模型才会自动缩放，未知图片不会猜 token 或冒充已适配');return true}
  if(a==='ctxRecoverAiSummary'){if(sid)aiSummaryFor(sid);return true}
  if(a==='ctxRecoverContext'){const cap=latestContext(sid)?.context?.capacity||'';const val=prompt('设置本会话上下文容量（tokens；留空跟随引擎/未知）。调整后由你重新发送，不会自动重试。',cap);if(val===null)return true;api('context/policy',{scope:'session',session:sid,limit:String(val).trim()===''?null:Math.max(1,+val)}).then(()=>{say('已更新本会话上下文容量；请按需重新发送');render()}).catch(e=>say('更新失败 · '+e.message));return true}
  if(a==='ctxRecoverNew'){const text=entry(sid)?.draft||'';openMode(0,true);const nr=cur();if(nr){nr.draft=text;save();render()}say('已开新会话并保留草稿');return true}
  return _recoverPrev(a,raw,i,x,e)}}

// Expansion is always resolved by Core, scoped to the current branch.
function openFoldHistory(session){
 prefSizes.foldHistory=[650,560]
 const w=window7('foldHistory','上下文历史','<label class="row">Agent 执行器<select id="harnessProvider"></select><span id="harnessProviderBadge"></span></label><strong class="nativeRisk" hidden></strong><label class="row">本会话上下文引擎<select id="contextEngine"></select><span id="contextEngineBadge"></span></label><div id="foldControls"></div><div id="foldBody" aria-live="polite"></div>','foldHistory',true)
 const controls=w.querySelector('#foldControls'),body=w.querySelector('#foldBody')
 const call=(action,extra)=>api('context/folds',{session,action,...extra})
 const run=async fn=>{try{await fn()}catch(e){body.textContent=e.message}}
 async function refresh(){
  body.replaceChildren()
  const providers=await api('harness/providers',{session,action:'list'}),h=w.querySelector('#harnessProvider'),hBadge=w.querySelector('#harnessProviderBadge')
  h.replaceChildren(...providers.providers.map(x=>new Option(x.id,x.id)))
  h.value=providers.bound
  const boundProv=providers.providers.find(x=>x.id===providers.bound)
  const provId=providers.boundIdentity||boundProv?.identity
  if(hBadge&&typeof trustBadgeHTML==='function')hBadge.innerHTML=provId?trustBadgeHTML({identity:provId}):''
  const risk=w.querySelector('.nativeRisk')
  const isOfficialProv=provId?provId.trustOrigin==='builtin'&&provId.officialVerified===true:providers.bound==='official-harness'
  risk.hidden=isOfficialProv
  risk.textContent=providers.nativeWarning
  h.onchange=()=>run(async()=>{
   const d=providers.providers.find(x=>x.id===h.value)
   const dOfficial=d?.identity?d.identity.trustOrigin==='builtin'&&d.identity.officialVerified===true:d?.id==='official-harness'
   if(!dOfficial&&!await paneConfirm(w,'切换到原生执行器',[d.id,providers.nativeWarning],'确认切换',h)){h.value=providers.bound;return}
   try{await api('harness/providers',{action:'bind',session,id:d.id,generation:d.generation});providerStatus.delete(session);await refreshProvider(session);await refresh();say('已切换 Agent 执行器')}
   catch(e){h.value=providers.bound;throw e}
  })
  const {authorized}=await call('status')
  const engine=(action,extra)=>api('context/engine',{session,action,...extra})
  const current=await engine('list'),select=w.querySelector('#contextEngine'),cBadge=w.querySelector('#contextEngineBadge')
  select.replaceChildren()
  for(const e of current.engines){
   const title=({'official-default':'默认预算','official-folded':'分层折叠与召回（实验）'})[e.id]||e.id
   const opt=new Option(title,e.id,false,current.engine===e.id)
   opt.disabled=!authorized&&e.id!=='official-default'
   select.add(opt)
  }
  select.value=current.engine
  const curEng=current.engines.find(e=>e.id===current.engine)
  const engId=current.identity||curEng?.identity
  if(cBadge&&typeof trustBadgeHTML==='function')cBadge.innerHTML=engId?trustBadgeHTML({identity:engId}):''
  select.onchange=()=>run(async()=>{
   try{await engine('bind',{engine:select.value});await refresh();say('已更新本会话的上下文引擎')}
   catch(e){select.value=current.engine;throw e}
  })
  controls.innerHTML='<div class="row"><button class="box mini" id="foldToggle">'+(authorized?'撤销本会话授权':'授权本会话折叠与召回')+'</button>'+(authorized?'<input id="foldTerm" placeholder="仅搜索当前分支"><button class="mini box" id="foldFind">召回</button><button class="mini box" id="foldRefresh">刷新</button>':'')+'</div>'
  controls.querySelector('#foldToggle').onclick=()=>run(async()=>{
   await call(authorized?'revoke':'grant',{confirm:true});await refresh()
  })
  if(!authorized)return
  controls.querySelector('#foldRefresh').onclick=()=>run(refresh)
  controls.querySelector('#foldFind').onclick=()=>run(async()=>{
   const {hits,spent}=await call('recall',{query:controls.querySelector('input').value,budget:512})
   body.innerHTML='<p>估算 '+spent+' / 512 tokens · 当前分支</p>'+hits.map(x=>'<p>'+esc(x.text)+' · '+x.occurrences+' 次匹配 · '+x.tokens+' tokens</p>').join('')
  })
  const {folds}=await call('list')
  if(!folds.length)body.textContent='完成两轮对话后可查看折叠。'
  for(const f of folds.reverse()){
   const box=document.createElement('section')
   box.innerHTML='<div class="row">第 '+f.level+' 层 · '+f.sourceNodeIds.length+' 轮 · '+f.tokens+' tokens<button class="box mini" data-expand>展开原文</button><button class="box mini" data-restore>'+(f.restored?'已恢复':'恢复原文')+'</button></div><p style="white-space:pre-wrap;overflow-wrap:anywhere"></p>'
   const p=box.querySelector('p')
   p.textContent=f.text
   for(const b of box.querySelectorAll('button'))b.onclick=()=>run(async()=>{
    p.textContent=''
    const v=await call(b.hasAttribute('data-expand')?'expand':'restore',{id:f.id})
    p.textContent=v.originals.map(n=>[n.content,n.answer].map(x=>typeof x==='string'?x:JSON.stringify(x)).join('\n')).join('\n\n')
    if(v.restored)b.textContent='已恢复'
   })
   body.append(box)
  }
 }
 run(refresh)
}

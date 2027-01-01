// Client acknowledgements are separate from Agent requests. Never raise the OS window.
async function applyDeskCommand(receipt){
 if(S.lock)throw Error('布局已锁定')
 for(const x of receipt.actions){
  if(Date.now()>receipt.expires)throw Error('展示请求已过期')
  const r=entry(x.session)
  switch(x.action){
   case 'create_session':{
    if(!r){
     if(utilities[x.session]||Object.hasOwn(Object.prototype,x.session))throw Error('会话标识冲突')
     const row=newRow('Agent 工作会话',0)
     row.id=x.session;row.workspace=S.defaultWorkspace||'';row.agentMode='chat'
     await api('conversations',{action:'meta',op:'read',title:row.title,session:row.id})
     S.history[0].push(row)
    }
    openMode(0,false,'within',entry(x.session))
    break
   }
   case 'bind_model':{
    if(!r||modeOf(r)!==0)throw Error('需要聊天工作窗')
    if(x.capability){
     const p=(await api('capability/list',{})).capabilities.find(p=>p.id===x.capability&&p.generation===x.generation)
     if(!p?.authorized||!p.runnable)throw Error('能力不可用')
     r.capBinding={id:p.id,generation:p.generation}
    }else{
     await refreshState(true)
     const index=slotOf(x.model)
     if(!services[index]||services[index].id!==x.model)throw Error('模型不可用')
     r.model=index
    }
    render();break
   }
   case 'apply_layout_preset':{
    if(!r||modeOf(r)!==0)throw Error('工作会话不可用')
    openMode(0,false,'within',r)
    if(x.preset==='triple'){
     const ids=[r.id,x.peer,x.third]
     if(new Set(ids).size!==3||ids.some(id=>!entry(id)||modeOf(entry(id))!==0))throw Error('需要三个不同的会话')
     restore(0)
     dock.getPanel('library')?.api.close()
     let panel=dock.getPanel(r.id)
     for(const id of ids.slice(1))panel=add(id,panel,'right',Math.floor(node('dock').clientWidth/3))
     for(const id of ids)dock.getPanel(id).api.setSize({width:Math.floor(node('dock').clientWidth/3)})
     render()
    }else if(x.preset==='dual'&&x.peer){
     if(!entry(x.peer)||x.peer===r.id||modeOf(entry(x.peer))!==0)throw Error('第二会话不可用')
     S.pair=[r.id,x.peer];restore(1)
    }else{
     restore(x.preset==='dual'&&!r.capBinding?1:0)
    }
    if(x.preset==='dual'&&r.capBinding){
     openTool('capabilities')
     const w=winMap.get('capabilities'),host=w.querySelector('.capDesk')
     await host.ready
     const select=host.querySelector('.capTarget')
     select.value=r.capBinding.id
     if(!select.value)throw Error('绑定已变化')
     await select.onchange()
     dock7(w,true)
     if(!w.classList.contains('dock7'))throw Error('窗宽不足')
    }
    break
   }
   case 'open_params':
    if(!r||!services[r.model])throw Error('会话或模型不可用')
    await openParamCenter(r)
    if(!winMap.has('paramcenter'))throw Error('参数中心不可用')
    break
   case 'focus_task':
   case 'open_artifact':{
    const j=await api('capability/job',{id:x.jobId}).catch(()=>null)
    if(!j){
     if(x.action!=='focus_task')throw Error('没有可展示的作业')
     const task=await api('jobs/'+x.jobId)
     const w=window7('taskDetail','任务详情','<pre></pre>','taskDetail',true)
     w.querySelector('pre').textContent=JSON.stringify({id:task.id,state:task.state,progress:task.progress},null,2)
     break
    }
    openTool('capabilities')
    const host=winMap.get('capabilities').querySelector('.capDesk')
    await host.ready
    await host.openJob(j.id)
    if(!host.isConnected)throw Error('窗口已关闭')
    host.querySelector('.capResult').scrollIntoView({block:'nearest'})
    break
   }
   default:throw Error('未支持的展示动作')
  }
 }
 save()
}
function startDeskControl(){
 const client=makeId(),instance=jobSnapshot.instance
 document.addEventListener('change',e=>{if(e.target.id==='deskFollow'){S.deskPreference=e.target.value;save()}})
 const poll=async()=>{
  try{
   const r=await api('workbench-ui',{instance,client,preference:S.deskPreference||'background'})
   if(r.id){
    let applied=false,reason=''
    try{
     if(r.display==='observe'){
      const allowed=await new Promise(resolve=>{
       const bar=document.createElement('div')
       bar.className='deskPrompt row'
       bar.innerHTML='<span>Agent 请求展示工作台</span><button class="box">允许</button><button class="box">拒绝</button>'
       document.body.append(bar)
       const done=v=>{bar.remove();resolve(v)}
       bar.querySelector('button').onclick=()=>done(true)
       bar.querySelector('button:last-child').onclick=()=>done(false)
       setTimeout(()=>done(false),Math.max(0,r.expires-Date.now()))
      })
      if(!allowed)throw Error('未批准展示')
     }
     if((S.deskPreference||'background')==='background')throw Error('处于后台模式')
     await applyDeskCommand(r);applied=true
    }catch(e){reason=e.message}
    await api('workbench-ui',{instance,id:r.id,client,applied,reason})
   }
  }catch{}
  setTimeout(poll,550)
 }
 poll()
}

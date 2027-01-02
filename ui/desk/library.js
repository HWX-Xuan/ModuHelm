const isUnread=m=>!!m&&(m.manualUnread||m.lastActivityAt>m.lastReadAt&&m.path?.at(-1)?.state==='done')
const readingRows=new Set()
function markOpened(id){
 if(!id||readingRows.has(id)||!isUnread(treeMap.get(id)))return
 readingRows.add(id)
 setRowMeta(id,'read').catch(reportError).finally(()=>readingRows.delete(id))
}
async function setRowMeta(id,op){
 const r=entry(id);if(!r)return
 const updated=await api('conversations',{action:'meta',session:id,op,title:r.title,workspace:r.workspace||''})
 invalidateTrees();applyTree(updated);sidebar()
}
function sortedRows(k,rows){
 const {filter='active',sort='lastActivityAt'}=S.rowFilters?.[k]||{}
 const rank=r=>treeMap.get(r.id)||{}
 return rows.filter(r=>filter==='all'||!!rank(r).archivedAt===(filter==='archive')).sort((a,b)=>
  (rank(b).pinnedAt||0)-(rank(a).pinnedAt||0)||(sort==='name'?a.title.localeCompare(b.title):(rank(b)[sort]||0)-(rank(a)[sort]||0)))
}
function rowFilters(k,x){
 const f=S.rowFilters?.[k]||{}
 const options=(field,rows)=>rows.map(([v,label],i)=>btn('sortRows:'+field+'|'+v+'|'+k,label,(f[field]||rows[0][0])===v?'Check':'','box')).join('')
 dropdown('rowFilters',x,options('filter',[['active','隐藏已归档'],['all','全部对话'],['archive','仅显示已归档']])+'<hr><small>排序</small>'+options('sort',[['lastActivityAt','最近活动'],['createdAt','创建时间'],['name','按名称']]),'筛选与排序')
}
async function openWorkspace(raw){
 const [id,app]=raw.split('|')
 close()
 const out=await api('conversations',{session:id,action:'open',app})
 if(out.fallback)say('未绑定工作区，已打开默认工作区')
}
function rowmenu(id,k,x){
 const m=treeMap.get(id)||{},op=!!dock.getPanel(id)
 const goBtn=(v,label,icon)=>btn('go:'+id+'|'+k+'|'+v,label,icon,'box')
 const app=(v,label,icon)=>btn('openWorkspace:'+id+'|'+v,label,icon,'box')
 const meta=(v,label,icon)=>btn('meta:'+v+'|'+id,label,icon,'box')
 const group=(label,items)=>'<details><summary>'+label+'</summary>'+items+'</details>'
 const html=goBtn('within',op?'定位会话':'新标签打开','PanelLeft')+
 group('打开方式',goBtn('right','右侧分屏','Columns2')+goBtn('out','独立窗口','ExternalLink'))+
 group('在应用中打开',app('explorer','文件资源管理器','FolderOpen')+'<div class="appProbe"></div>')+'<hr>'+
 (isUnread(m)?meta('read','标为已读','MailOpen'):meta('unread','标为未读','Mail'))+
 (m.pinnedAt?meta('unpin','取消置顶','PinOff'):meta('pin','置顶','Pin'))+
 (m.archivedAt?meta('restore','恢复','ArchiveRestore'):meta('archive','归档','Archive'))+
 btn('removeConversation:'+id+'|'+k,'彻底删除','Trash2','danger')
 if(!dropdown('row',x,html,'更多'))return
 const probe=layer.querySelector('.appProbe')
 layer.querySelectorAll('details').forEach(d=>d.ontoggle=locateQuick)
 api('conversations',{session:id,action:'probe'}).then(o=>{
  if(!probe.isConnected)return
  probe.innerHTML=(o.code?app('code','VS Code','Code'):'')+(o.terminal?app('terminal','Windows Terminal','Terminal'):'')
  locateQuick()
 }).catch(reportError)
}
function forgetRow(id){
 const r=entry(id)
 if(!r)return
 const k=modeOf(r),list=S.history[k],was=list[S.tab[k]]
 if(typeof disposeDraftField==='function')disposeDraftField(id)
 if(typeof disposeSessionAudio==='function')disposeSessionAudio(id,false)
 dock?.getPanel(id)?.api.close()
 list.splice(list.indexOf(r),1)
 if(!list.length){const row=newRow('新建'+types[k]+'会话',k,1);row.id=makeId();list.push(row)}
 S.tab[k]=Math.max(0,list.indexOf(was))
 for(const key of ['agentPerm','agentMode','agentPreset','harnessRuns','harnessDetail','harnessPlans'])delete S[key]?.[id]
 for(const key of Object.keys(S.opts))if(key.startsWith(id+'_'))delete S.opts[key]
 for(const bag of [S.scopedParams,S.scopedPresets])if(bag){for(const key of Object.keys(bag))if(key.startsWith('['+JSON.stringify(id)+','))delete bag[key]}
 for(const [key,run] of Object.entries(harnessRuns))if(run.session===id){
  delete harnessRuns[key]
  for(const st of run.steps||[])thinkState.delete(st.id)
 }
 delete harnessLastActive[id]
 if(typeof providerStatus!=='undefined')providerStatus.delete(id)
 for(const key of thumbs.keys())if(key.startsWith(id+'/'))thumbs.delete(key)
 for(const j of jobs)if(j.input?.session===id){thinkState.delete(j.id);streamState.delete(j.id)}
 jobs=jobs.filter(j=>j.input?.session!==id)
 if(typeof removeSessionFromJobSummary==='function')removeSessionFromJobSummary(id)
 uploads.delete(id);treeMap.delete(id);branchEdits.delete(id)
 if(typeof invalidateContextVersions==='function')invalidateContextVersions()
 else contextVersionCache=null
}
async function deleteRowConfirm(raw){
 const [id,k]=raw.split('|'),r=entry(id),host=refs[k]
 const back=quickAnchor,expected=treeMap.get(id)?.tip||''
 close()
 if(typeof reviewRequiredOf==='function'&&reviewRequiredOf(id).length){
  say('该会话存在待核实的中断记录，请先在会话中核实并归档后再删除')
  return
 }
 if(!await paneConfirm(host,'彻底删除对话？',[r.title,'清除所有分支、执行记录、会话记忆与未被其他会话引用的图片。保留工作区文件。此操作无法撤销。'],'彻底删除',back))return
 const out=await api('conversations',{session:id,action:'delete',expected,confirm:true})
 invalidateTrees();forgetRow(id);save();render();if(!out.cleared)say('已删除记录，部分临时图片仍被占用')
}
let railPreviewEl=null
function hideRailPreview(){if(railPreviewEl){railPreviewEl.remove();railPreviewEl=null}}
function turnPreviewParts(node){
 const clone=node.cloneNode(true)
 clone.querySelectorAll('.fileStrip,.imageStrip,.attachStrip,button').forEach(x=>x.remove())
 const q=clone.innerText.replace(/\s+/g,' ').trim()||'（仅附件）'
 let cur=node.nextElementSibling,art=null
 while(cur&&!cur.matches('.user,.turnEdit')){if(cur.matches('article.response')){art=cur;break}cur=cur.nextElementSibling}
 let ans=''
 if(art){
  const body=art.querySelector('.harnessFinal,.msg.prose:not(.harnessIntermediate)')||art.querySelector('.msg.prose')
  if(body)ans=body.innerText.replace(/\s+/g,' ').trim()
 }
 return {q:q.slice(0,90),ans:ans.slice(0,160)}
}
function showRailPreview(btn,index,node){
 if(!btn?.isConnected||!node?.isConnected)return hideRailPreview()
 const doc=btn.ownerDocument,{q,ans}=turnPreviewParts(node)
 if(!railPreviewEl||railPreviewEl.ownerDocument!==doc){hideRailPreview();railPreviewEl=doc.createElement('div');railPreviewEl.className='railPreview';doc.body.append(railPreviewEl)}
 railPreviewEl.innerHTML=`<div class="railPreviewTag">第 ${index+1} 轮</div><b class="railPreviewQ">${esc(q)}</b>${ans?`<p class="railPreviewA">${esc(ans)}</p>`:''}`
 const r=btn.getBoundingClientRect(),vw=doc.defaultView.innerWidth,vh=doc.defaultView.innerHeight
 const w=railPreviewEl.offsetWidth||240,h=railPreviewEl.offsetHeight||76
 railPreviewEl.style.left=Math.max(10,Math.min(vw-w-10,r.right+10))+'px'
 railPreviewEl.style.top=Math.max(10,Math.min(vh-h-10,r.top+r.height/2-h/2))+'px'
}
function refreshLocators(){for(const p of sessions())syncLocator(refs[p.id])}
function syncLocator(el){
 const sc=el?.querySelector('.scroll'),stream=el?.querySelector('.body.stream')
 if(!sc)return
 const nodes=[...sc.querySelectorAll('.harnessThread>.user,.harnessThread>.turnEdit')]
 const old=el.querySelector('.turnRail')
 const narrow=el.clientWidth<640
 el.classList.toggle('narrowSession',narrow)
 const gutter=stream?stream.getBoundingClientRect().left-el.getBoundingClientRect().left:0
 if(el.clientWidth<760||gutter<36||nodes.length<3||sc.scrollHeight<=sc.clientHeight+1){
  if(old){hideRailPreview();old.remove()}
  sc.onscroll=null;return
 }
 const rail=old||el.ownerDocument.createElement('nav')
 rail.className='turnRail';rail.setAttribute('aria-label','快速定位')
 rail.innerHTML=nodes.map((_,i)=>'<button type="button" data-rail-i="'+i+'" aria-label="跳转到第 '+(i+1)+' 轮"></button>').join('')
 rail.onclick=e=>{
  const b=e.target.closest('button[data-rail-i]');if(!b)return
  hideRailPreview()
  nodes[Number(b.dataset.railI)]?.scrollIntoView({block:'start',behavior:'instant'})
 }
 rail.onpointerover=e=>{
  const b=e.target.closest('button[data-rail-i]');if(!b)return
  const idx=Number(b.dataset.railI);showRailPreview(b,idx,nodes[idx])
 }
 rail.onpointerleave=()=>hideRailPreview()
 rail.onfocusin=e=>{
  const b=e.target.closest('button[data-rail-i]');if(!b)return
  const idx=Number(b.dataset.railI);showRailPreview(b,idx,nodes[idx])
 }
 rail.onfocusout=e=>{if(!rail.contains(e.relatedTarget))hideRailPreview()}
 if(!old)el.append(rail)
 const update=()=>{const top=sc.getBoundingClientRect().top;let hit=0;nodes.forEach((n,i)=>{if(n.getBoundingClientRect().top<=top+sc.clientHeight*.35)hit=i});[...rail.children].forEach((b,i)=>b.classList.toggle('at',i===hit))}
 sc.onscroll=update;update()
}

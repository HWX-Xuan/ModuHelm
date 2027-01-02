function taskSignature7(){return JSON.stringify(ids().map(n=>[n,!!S.pins[n],usage(n).map(j=>j.id)]))}
function rememberDraft7(){
 for(const panel of sessions()){
  const el=refs[panel.id],field=el?.querySelector('#draft')
  if(field&&field===el.ownerDocument.activeElement)return field.tagName==='TEXTAREA'?{id:panel.id,start:field.selectionStart,end:field.selectionEnd,y:field.scrollTop}:{id:panel.id,rich:true}
 }
}
function restoreDraft7(state){
 if(!state)return
 const target=refs[state.id]?.querySelector('#draft')
 if(!target?.isConnected||!target.getClientRects().length)return
 if(state.rich){focusDraftFor(state.id);return}
 target.focus({preventScroll:true});target.setSelectionRange(state.start,state.end);target.scrollTop=state.y
}
function recent7(i){return S.data[i]?new Date(S.data[i]).toLocaleString('zh-CN',{hour12:false}):'暂无记录'}
function editModel7(i){
 i=root(i)
 const meta=S.metadata[i]||{},m=services[i],row=catalog[i]
 close()
 const field=(k,t,val)=>`<label>${t}<input data-meta="${k}" value="${esc(val)}" maxlength="80"></label>`
 const engines=(hw.engines||[]).filter(e=>e.kind===m.kind)
 const ids=new Set([...(m.engineIds||[]),...(m.engineId?[m.engineId]:[])])
 const enginePart=m.source==='http'?'<small>此模型是外部 HTTP 服务，由外部程序启动和管理，不需要选择引擎。</small>':`<label>默认引擎<select data-engineDefault><option value="">未选择（稍后设置）</option>${engines.map(e=>`<option value="${esc(e.id)}" ${m.engineId===e.id?'selected':''}>${esc(e.name)}${e.available?'':'（不可用）'}</option>`).join('')}</select></label><div>兼容引擎（可多选）<small>同一权重可选用多个兼容引擎；默认引擎决定下一次加载用什么程序。</small></div><div class="stack">${engines.map(e=>`<label class="row"><input type="checkbox" data-engine7="${esc(e.id)}" ${ids.has(e.id)?'checked':''}>${esc(e.name)}${e.available?'':'（不可用）'}</label>`).join('')||'<p class="muted">没有适用于此用途的引擎。请到 设置 → 引擎与路径 添加，或为模型选择兼容引擎。</p>'}</div><small>修改引擎只影响之后启动的加载实例；已加载的实例需要先卸载，已有会话仍绑定原模型 ID。</small>`
 window7('editInfo','编辑模型信息 · '+rawName(i),`<small>${esc(row[0])}　·　${row[4]?row[4].toFixed(2)+' GiB':'大小未知'}　·　${recent7(i)}</small>
 ${field('alias','显示名称',S.alias[i]||models[i][0])}
 <div>模型用途 <small>可多选</small></div>
 <div class="tog7">${types.map((t,n)=>`<label><input type="checkbox" data-kind7="${n}" ${models[i][2].includes(n)?'checked':''}>${t}</label>`).join('')}</div>
 <div class="cols"><label>模型格式<input data-meta="format" value="${esc(row[2])}" maxlength="80"></label><div><label>权重量化<input data-meta="quant" value="${esc(meta.quant||'')}" maxlength="80"></label><small class="block">当前 ${esc(m.quant)} · ${esc(m.quantSource)}；留空按文件名推测或保持未知</small></div></div>
 ${field('tags','标签',meta.tags||'')}
 <label>备注<textarea rows="2" data-meta="notes" maxlength="1024">${esc(meta.notes)}</textarea></label>
 ${enginePart}
 <div class="row actions">${btn('winX','取消','','box')+btn('saveMeta:'+i,'保存更改','Save','primary')}</div>`,'model-'+i)
}
function saveMeta7(i,w){
 const data=Object.fromEntries([...w.querySelectorAll('[data-meta]')].map(x=>[x.dataset.meta,x.value.trim()]))
 data.types=[...w.querySelectorAll('[data-kind7]:checked')].map(b=>+b.dataset.kind7)
 if(!data.types.length||!data.alias||!data.format)return say('请填写名称、格式，并选择至少一种用途')
 if(data.types.some(n=>!serviceModes(services[i]).includes(n)))return say('当前引擎未提供该用途')
 ;(async()=>{
  const m=services[i],id=S.slots[i]
  if(m.source!=='http'){
   const engineId=w.querySelector('[data-engineDefault]')?.value||''
   const engineIds=[...w.querySelectorAll('[data-engine7]:checked')].map(b=>b.dataset.engine7)
   if(engineId&&!engineIds.includes(engineId))engineIds.push(engineId)
   await api('models',{id,engineId,engineIds})
  }
  await api('models',{id,name:data.alias})
  await api('metadata',{id,...data})
  end7(w);await refreshState()
 })().catch(reportError)
}
let deleted7=new Map()
function undoView7(v,i){
 const k=makeId();deleted7.set(k,{v,i})
 notify7('视图已删除',btn('restoreView7:'+k,'撤销删除','Undo2','box'));setTimeout(()=>deleted7.delete(k),12000)
}
function peekOptions7(x){
 const root=refs.peek,old=root.querySelector('.pop7');if(old)return old.remove()
 const list=root.ownerDocument.createElement('div');list.className='pop7'
 list.innerHTML=Object.entries(styleNames).map(([id,label])=>btn('perfStyle:'+id,label,styleIcon[id],prefs('peek').style===id?'sel':'')).join('')
 x.after(list);const r=x.getBoundingClientRect(),a=list.offsetParent.getBoundingClientRect(),z=zoom7(x.ownerDocument)
 list.style.left=(r.left-a.left)/z+'px';list.style.top=(r.bottom-a.top)/z+4+'px'
}
function other7(a,raw,i,x,e,w){
 switch(a){
  case 'editInfo':editModel7(i);break
  case 'saveMeta':saveMeta7(i,w);break
  case 'presetSave':{
   const parent=x.closest('.pblock')
   if(parent.querySelector('.preset7')){parent.querySelector('.preset7').remove();break}
   parent.firstElementChild.insertAdjacentHTML('afterend','<div class="preset7 row"><input maxlength="40" placeholder="预设名称">'+ico('presetCommit:'+raw,'Check','保存')+ico('presetCancel','X','取消')+'</div>')
   parent.querySelector('input').focus();break
  }
  case 'presetCancel':x.closest('.preset7').remove();break
  case 'presetCommit':{
   const title=x.closest('.preset7').querySelector('input').value.trim()
   if(!title)return say('请填写预设名称'),true
   const row=entry(raw),svc=services[row.model],layers=svc?pcLayers(row,svc):null
   S.profiles.push({title,mode:modeOf(row),target:layers?.target,userPreset:{...layers?.userPreset,...layers?.sessionOverride},opts:Object.entries(S.opts).filter(([a])=>a.startsWith(raw+'_')).map(([a,b])=>[a.slice(raw.length),b])})
   save();params();say('已保存会话预设');break
  }
  case 'restoreView7':{
   const d=deleted7.get(raw)
   if(d&&!S.views.some(s=>s.name===d.v.name)){S.views.splice(d.i,0,d.v);save();if(popup==='views')views()}
   x.closest('.notice7').remove();break
  }
  default:return false
 }
 return true
}
function bindExtras7(doc){
 doc.addEventListener('keydown',e=>{
  if(e.isComposing)return
  if(e.key==='Escape'&&doc.querySelector('.pop7')){doc.querySelector('.pop7').remove();e.stopImmediatePropagation();return}
  if(e.target.closest('.preset7')&&['Escape','Enter'].includes(e.key)){e.stopImmediatePropagation();e.preventDefault();e.target.closest('.preset7').querySelector(e.key==='Escape'?'[data-a=presetCancel]':'[data-a^=presetCommit]').click()}
 },true)
 doc.addEventListener('pointerdown',e=>{if(!e.target.closest('.pop7,[data-a=peekStyle]'))doc.querySelector('.pop7')?.remove()},true)
}

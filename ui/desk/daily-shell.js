// Only the content area belongs to the provider. Keep recovery outside its frame.
async function bootDailyShell(){
 const status=()=>api('recovery',{action:'shell'})
 const current=await status().catch(()=>null)
 if(!current?.active)return false
 const {selected}=current
 document.body.classList.add('dailyShell')
 const bar=node('top')
 bar.innerHTML='<b>ModuHelm</b><span class="muted"></span><button id="hostRecovery" class="box">宿主恢复</button><button id="shellHide">隐藏</button>'
 bar.querySelector('span').textContent='工作台 · '+selected.id
 node('hostRecovery').onclick=()=>location.assign('/recovery')
 node('shellHide').onclick=()=>api('window',{action:'hide'}).catch(reportError)
 bar.onpointerdown=e=>{if(e.button===0&&!e.target.closest('button'))api('window',{action:'drag'}).catch(reportError)}
 await api('ready',{})
 try{
  const activation=await api('recovery',{action:'activate_shell',selected})
  const {dispose}=attachSandboxedFrame(node('dock'),activation,'dock',selected)
  const check=async()=>{
   const next=await status().catch(()=>null)
   const nextSel=next?.selected
   const identityChanged=!nextSel||nextSel.id!==selected.id||(selected.digest&&nextSel.digest&&nextSel.digest!==selected.digest)||nextSel.epoch!==selected.epoch
   if(next&&(!next.active||identityChanged)){
    dispose()
    location.reload()
   }else setTimeout(check,1800)
  }
  setTimeout(check,1800)
 }catch(e){node('dock').textContent='无法加载工作台，请打开宿主恢复。'+e.message}
 return true
}

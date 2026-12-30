const {start}=require('./helper.cjs'),assert=require('node:assert/strict')
start(async({base,token,management,dir})=>{
 const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
 const id='slot-test'
 async function post(route,data,status=200){
  const res=await fetch(base+'/api/'+route,{headers,method:'POST',body:JSON.stringify(data)})
  const v=await res.json()
  assert.equal(res.status,status,JSON.stringify(v.error));return v
 }
 const api=(action,data={},status)=>post('plugins',{action,id,...data},status)
 const slot={location:'session-toolbar',title:'洞察',id:'insights',icon:'Gauge',action:'open-dock',replaces:'session.context'}
 const manifest={id,name:'Test',schemaVersion:2,version:'1.0.0',permissions:["statistics.workspace.read","sessions.metadata.read"],contributions:{web:'index.html',slots:[slot],uiKit:{name:'moduhelm',version:1}}}
 const bundle={manifest,files:{'index.html':`<!doctype html><p>Hello</p><script>
 addEventListener('message',e=>{
  if(e.data.type==='mh:restore-view-state'&&e.data.state.tab===2){
    parent.postMessage({type:'mh:save-view-state',state:{tab:3,theme:document.documentElement.dataset.theme}},'*')
  }
 })
 </script>`}}
 for(const slots of [[slot,slot],[{...slot,icon:'Fake'}],[{...slot,title:'\u202et'}],[{...slot,action:'open-widget'}]]){
  await api('preview',{bundle:{...bundle,manifest:{...manifest,contributions:{...manifest.contributions,slots}}}},400)
 }
 const {digest}=await api('preview',{bundle})
 await api('install',{bundle,digest})
 await api('enable')
 const view=await api('slots.list')
 assert.equal(view['session.context'],null)
 assert.equal(view.slots.filter(x=>x.pluginId===id&&x.active).length,2)
 const pref={digest,slotId:slot.id}
 assert.equal((await api('slots.takeover',{...pref,enabled:true}))['session.context'].pluginId,id)
 await api('disable')
 assert.equal((await api('slots.list'))['session.context'],null)
 await api('enable')
 assert.equal((await api('slots.set',{...pref,visible:false}))['session.context'],null)
 const bridge=async(instance,method,params={},status=200)=>post('bridge',{schemaVersion:1,instance,method,params},status)
 for(const session of ['a','b'])await post('conversations',{action:'meta',op:'read',session,workspace:dir,title:'论文校对'})
 const dock=await api('activate',{binding:'session',sessionId:'a'})
 assert.equal(dock.surface,'dock')
 await api('activate',{binding:'session',sessionId:'missing'},400)
 await api('binding.set',{instance:dock.instance,sessionId:'b'},400)
 const follow=await api('activate')
 await api('binding.set',{instance:follow.instance,sessionId:'b'})
 assert.notEqual(dock.instanceId,follow.instanceId)
 assert(!JSON.stringify(await bridge(dock.instance,'mh.context')).includes('sessionId'))
 for(const topic of ['ui-design','ui-basic','ui-recommended','ui-kit','host-env','slots','bridge'])assert(await post('plugin-dev/schema',{topic}))
 await post('plugin-dev/schema',{topic:'../x'},400)
 const kit=base+dock.assetUrl+'__host/ui/v1/'
 assert.match(await (await fetch(kit+'moduhelm.css')).text(),/高对比/)
 assert.match(await (await fetch(kit+'bootstrap.js')).text(),/no-motion/)
 assert.match(await (await fetch(base+dock.assetUrl)).text(),/__host/)
 await api('appearance.set',{themeId:'松林',reducedMotion:true})
 const stats=async(view,params={},status=200)=>(await bridge(dock.instance,'mh.statistics.get',{view,...params},status)).result
 assert.equal((await stats('session')).data.used,null)
 await stats('session',{sessionId:'b'},403)
 assert(!JSON.stringify(await api('env.get',{instance:dock.instance})).includes('论文校对'))
 if(!process.env.NATIVE_PANEL){
  await api('panel.detach',{instance:dock.instance},400)
  await bridge(dock.instance,'mh.context')
 }else{
  const {label}=await api('panel.detach',{instance:dock.instance,viewState:{tab:2}})
  await bridge(dock.instance,'mh.context',{},403)
  await api('panel.focus',{label})
  await new Promise(ok=>setTimeout(ok,1500))
  await api('panel.close',{label})
  for(let i=0;i<60&&!(await api('panel.list')).closed.includes(label);i++)await new Promise(ok=>setTimeout(ok,100))
  const restored=await api('panel.attach',{label})
  assert.equal(restored.instanceId,dock.instanceId)
  assert.deepEqual(restored.viewState,{tab:3,theme:'松林'})
  await api('panel.attach',{label},400)
  await bridge(restored.instance,'mh.context')
  const second=await api('panel.detach',{instance:restored.instance})
  await api('disable')
  await api('enable')
  await api('panel.attach',{label:second.label},400)
  assert.deepEqual((await api('panel.list')).open,[])
 }
 await post('conversations',{action:'meta',op:'read',session:'c',workspace:dir+'-other',title:'PrivateProject'})
 await post('conversations',{action:'meta',op:'read',session:'d',workspace:dir,title:'ModuHelm 架构讨论 C:\\Projects\\Sensitive\\x'})
 const scope='workspace'
 const query=async(sessionId,view,status=200)=>{
  const {instance}=await api('activate',{sessionId,binding:'session'})
  return (await bridge(instance,'mh.statistics.get',{view,scope},status)).result
 }
 await query('a','sessions',403)
 const auth={workspace:dir,permission:'sessions.metadata.read',sessionId:'a',digest}
 await api('grant',{permissions:[auth.permission],digest},400)
 await api('workspace.grant',{...auth,workspace:dir+'-other'},400)
 await api('workspace.grant',auth)
 assert.deepEqual((await api('workspace.permissions',{sessionId:'a'})).permissions,[auth.permission])
 const cards=(await query('a','sessions')).data
 assert.equal(cards.length,3);assert(cards.every(x=>/^[a-f0-9]{64}$/.test(x.sessionRef)))
 assert(cards.some(x=>x.title==='论文校对'))
 assert(JSON.stringify(cards).includes('ModuHelm 架构讨论'))
 assert(!/Sensitive|PrivateProject|sessionId/.test(JSON.stringify(cards)))
 await query('c','sessions',403)
 await query('a','usage',403)
 await api('workspace.revoke',auth)
 await query('a','sessions',403)
 await api('workspace.grant',{...auth,permission:'statistics.workspace.read'})
 assert.equal((await query('a','usage')).data.length,7)
 assert.equal((await query('a','activity')).data.length,28)
 await query('a','sessions',403)
 console.log('PASS integration')
},process.env.NATIVE_PANEL?'--background':'--serve')

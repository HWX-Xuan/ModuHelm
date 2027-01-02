const defaults4={presentation:{},extra:{},bindings:{},owners:{},copies:{},filters:{},alias:{},stars:{},hidden:{},clones:[],custom:{},motion:true,scale:100,profiles:[],pending:{},tabKind:{},saved:{},data:{}}
for(const [k,v] of Object.entries(defaults4))S[k]??=v
const root=i=>+i, kind=id=>id==='peek'?'monitor':S.extra[id]||id

utilities.trace=['执行轨迹','ListTree']
utilities.tools=['按需工具','Wrench']
utilities.instances=['运行实例','Layers']
utilities.stats=['会话统计','ChartNoAxesCombined']
utilities.tokens=['Token 用量','Database']
utilities.context=['上下文管理','BrainCircuit']
for(const [k,v] of Object.entries(S.extra))utilities[k]=utilities[v]

const ids=()=>Object.keys(live).map(Number),panels=k=>Object.keys(refs).filter(id=>kind(id)===k)
const bound=k=>panelTarget(k).r, modeOf=r=>S.history.findIndex(l=>l.includes(r)), chip=(v,c='')=>`<span class="chip ${c}">${v}</span>`
const device=i=>live[i]?.managed?'受管实例':services[i]?.kind==='chat'?'外部服务':'批处理'
const modelTools=()=>`<div class="row pick"><button class="modelbtn box" data-a="models" data-model="${mid()}" title="模型选择器 · Ctrl+L">${dot(live[mid()]||services[mid()]?.stateless)}<b class="ellipsis">${name(mid())}</b><span class="loadState"></span>${I('ChevronDown')}</button>${loadButton(mid())}</div>`
function topbar(){
if(nativeChild){
 for(const k of panels('monitor'))renderPerformance(k)
 if(refs.instances)refs.instances.innerHTML=runtime()
 return
}
const plugTop=typeof pluginTopbarSlotsHTML==='function'?pluginTopbarSlotsHTML():''
node('top').innerHTML=`<div class="brand"><img src="${node('sails').href}" alt="万象坞" width="33"><b>ModuHelm</b><span class="divider"></span>${btn('newpane','新建','Plus','mini')+commandButton()}</div><div class="row tools">${btn('views',esc(S.viewName)+' '+I('ChevronDown'),'PanelsTopLeft','viewName','切换视图')+ico('saveView','Save','保存布局')+ico('lock',S.lock?'LockKeyhole':'LockKeyholeOpen',S.lock?'解锁布局':'锁定布局')}</div><div class="row right">${plugTop}${ico('tool:capabilities','Workflow','能力工作台')+btn('tool:plugins','扩展','Puzzle','mini','扩展中心 · 插件与挂件')+btn('tool:dock','模型坞','Boxes','mini')+btn('loaded','已加载 '+ids().length,'Layers','mini','查看模型与实例')+ico('zen',zen?'Minimize':'Maximize',zen?'退出专注':'专注模式')+ico('full','Fullscreen','全屏 / 退出全屏')}${nativeTools()}</div>`
buildStrip()
for(const k of panels('monitor'))renderPerformance(k)
if(refs.instances)refs.instances.innerHTML=runtime()
}
function duplicate(k,where='right',ref=dock.getPanel(k),keepBinding=true){
 if(S.lock)return say('请先解锁布局')
 if(compactDock()&&(where==='right'||where==='left'))where='within'
 let id=kind(k)+'_'+makeId()
 S.presentation[id]=structuredClone(S.presentation[k]||{});S.extra[id]=kind(k);utilities[id]=utilities[kind(k)];S.filters[id]=S.filters[k];S.tabKind[id]=S.tabKind[k]
 // A copy is an independent instance: it keeps the original binding text, but is
 // never the instance toggled by a session's toolbar button.
 if(keepBinding)S.bindings[id]=S.bindings[k]||''
 S.copies[id]=true
 const np=add(id,ref||sessions()[0],where,where==='right'?(kind(k)==='monitor'?Math.min(480,Math.round(innerWidth*.35)):305):undefined,where==='below'?225:undefined,where==='float')
 if(where==='within')np?.api.setActive()
 render();return id
}
function remapView(v){
const pool=[...sessions().map(p=>entry(p.id)),...S.history.map((l,t)=>l[S.tab[t]]),...S.history.flat()],used=new Set(),map=new Map()
for(const id in v.layout.panels){const r=entry(id);if(!r)continue;let dest=pool.find(x=>!used.has(x.id)&&modeOf(x)===modeOf(r));if(dest){map.set(id,dest.id);used.add(dest.id)}}
return JSON.parse(JSON.stringify(v).replace(/"c[a-f0-9]{32}"/g,s=>JSON.stringify(map.get(JSON.parse(s))||JSON.parse(s))))
}
function setScale(i){
if(i!==undefined){S.scale=i?Math.max(70,Math.min(170,S.scale+10*i)):100;save()}
document.body.classList.toggle('still',!S.motion)
document.documentElement.style.zoom=S.scale/100
document.documentElement.style.setProperty('--height',10000/S.scale+'dvh')
if(quickAnchor)requestAnimationFrame(locateQuick)
if(i!==undefined)winMap.forEach(layout7);const b=winMap.get('settings')?.querySelector('[data-a="scale:0"]');if(b)b.textContent=S.scale+'%';if(i!==undefined&&!b)say('界面缩放 '+S.scale+'%')
if(typeof syncPluginAppearance==='function')syncPluginAppearance()
}
function commands(){
const plugCmds=typeof pluginCommandItems==='function'?pluginCommandItems():[]
const nativeCmds=window.moduHelmNative&&!nativeChild?[['recallAll','召回全部独立窗口','AppWindow'],['appExit','退出 ModuHelm','Power']]:[]
const items=[['tool:capabilities','能力工作台','Workflow'],['models','选择模型 · Ctrl L','Boxes'],['tool:plugins','扩展中心 · 插件与挂件','Puzzle'],['newpane','新建窗口','Plus'],['views','切换视图','PanelsTopLeft'],['loaded','运行实例','Layers'],['hardware','性能管理器','Activity'],['tasks','任务队列','ListChecks'],['settings','设置','Settings2'],['hostRecovery','打开宿主恢复','LifeBuoy'],...nativeCmds,['full','全屏','Fullscreen'],['zen','专注模式','Maximize'],['scale:0','重置缩放 · Ctrl 0','RotateCcw'],['guide','使用指南','CircleHelp'],...plugCmds]
openCommands(items)
}

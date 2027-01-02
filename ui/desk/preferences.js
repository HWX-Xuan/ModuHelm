const settingsPages=[['常规','Settings2'],['外观与布局','PanelsTopLeft'],['模型识别','Boxes'],['加载保护','ShieldCheck'],['思考显示','BrainCircuit'],['工具定义','Wrench'],['日志','ListChecks'],['版本与更新','RefreshCw'],['自动命名','Sparkles'],['引擎与路径','HardDrive'],['云端模型','Cloud']]
let settingsQuery='',settingsHighlight=''
const SETTINGS_SEARCH_INDEX=[
 {tab:0,title:'Agent 控制窗口',desc:'外部 Agent 请求展示工作台时的默认行为（后台静默 / 询问确认 / 自动跟随）',kw:'agent 窗口 静默 跟随 控制',sel:'#deskFollow'},
 {tab:0,title:'打开宿主恢复 / 登记原生程序',desc:'进入安全恢复页面或登记原生扩展提供者',kw:'恢复 recovery safe mode 原生 登记 native',sel:'[data-a="hostRecovery"]'},
 {tab:0,title:'ModuHelm 默认工作区',desc:'设置新建会话的默认工作区目录',kw:'工作区 workspace 路径 文件夹 目录',sel:'#defaultWorkspace'},
 {tab:0,title:'语言偏好',desc:'界面显示语言设置',kw:'语言 language 中文 english 日本語',sel:'[data-ui="language"]'},
 {tab:0,title:'标题栏命令入口',desc:'设置顶部搜索命令按钮样式（完整 / 图标 / 隐藏）',kw:'命令 标题栏 搜索 command ctrl+p',sel:'[data-ui="command"]'},
 {tab:0,title:'后台系统通知（完成回复 / 权限审批）',desc:'后台完成回复或等待工具授权时发送 Windows 通知',kw:'通知 notify 提醒 审批 后台',sel:'[data-ui="notifyDone"]'},
 {tab:0,title:'直接打开 Hugging Face',desc:'关闭后访问外部网站前先弹出确认提示',kw:'huggingface 外部链接 网页',sel:'[data-ui="openHF"]'},
 {tab:0,title:'显示操作提示',desc:'输入框下方的快捷操作提示文案',kw:'提示 快捷键 shortcuts',sel:'[data-ui="shortcuts"]'},
 {tab:0,title:'自定义模型右键菜单',desc:'配置模型列表右键菜单显示的快捷操作项',kw:'右键 菜单 模型 contextmenu',sel:'.menuOpts'},
 {tab:1,title:'主题配色（六套主题）',desc:'深灰 / 云白 / 暖砂 / 松林 / 雾蓝 / 高对比 / 跟随系统',kw:'主题 theme 暗色 浅色 深灰 云白 暖砂 松林 雾蓝 高对比',sel:'[data-ui="theme"]'},
 {tab:1,title:'界面字体与代码字体',desc:'自定义界面无衬线字体与代码等宽字体',kw:'字体 font ui code cascadia noto 微软雅黑',sel:'[data-ui="uiFont"]'},
 {tab:1,title:'界面缩放',desc:'调整全局界面缩放百分比（Ctrl + / - / 0）',kw:'缩放 scale zoom 大小 比例',sel:'[data-a="scale:0"]'},
 {tab:1,title:'界面动画 / 紧凑消息间距',desc:'开关界面过渡动画或启用紧凑对话排版',kw:'动画 motion 减弱动效 紧凑 dense 间距',sel:'[data-option="motion"]'},
 {tab:2,title:'自动识别模型与推测文件格式',desc:'添加模型时按文件名建议用途和格式',kw:'识别 模型 文件名 格式 gguf asr tts',sel:'[data-ui="recognize"]'},
 {tab:3,title:'模型加载保护（关闭 / 宽松 / 平衡 / 严格 / 自定义）',desc:'设置加载模型前的 RAM 与显存预留保护阈值',kw:'加载保护 显存 vram ram 内存 预留 宽松 平衡 严格 guard',sel:'[data-a="guard:1"]'},
 {tab:4,title:'显示模型思考区 / 自动折叠',desc:'控制思维链展示与默认折叠行为',kw:'思考 thinking 思维链 折叠 fold',sel:'[data-ui="showThinking"]'},
 {tab:5,title:'允许模型使用工具与自定义工具定义',desc:'总开关与自定义工具名称、JSON Schema 定义',kw:'工具 tools schema json',sel:'[data-ui="allowTools"]'},
 {tab:6,title:'操作日志与近期事件',desc:'保留本地操作日志、保留条数与清空日志',kw:'日志 log 事件 历史 保留 清空',sel:'[data-ui="logs"]'},
 {tab:7,title:'版本与更新',desc:'查看当前版本号、离线更新策略、运行环境与 GitHub Releases 入口',kw:'版本 version 更新 update 关于 releases github 仓库 插件',sel:'.aboutHero'},
 {tab:8,title:'AI 自动命名',desc:'首轮对话完成后自动生成简短会话标题',kw:'自动命名 标题 naming title',sel:'[data-naming="mode"]'},
 {tab:9,title:'引擎与路径（添加引擎 / 扫描本机候选 / 资源调度）',desc:'管理 llama.cpp / 语音引擎路径、扫描本机候选与显存不足策略',kw:'引擎 路径 llama python 扫描 候选 调度 engine path',sel:'.pathEditor'},
 {tab:10,title:'云端模型与提供商（API 密钥 / 配置文件）',desc:'配置第三方云端 API、模型列表、思考档位与密钥',kw:'云端 cloud api 提供商 provider 密钥 key openai deepseek',sel:'.cloudSettings'},
]
function searchSettingsItems(q){
 const terms=String(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean)
 if(!terms.length)return []
 return SETTINGS_SEARCH_INDEX.filter(it=>{
  const hay=[settingsPages[it.tab][0],it.title,it.desc,it.kw].join(' ').toLowerCase()
  return terms.every(t=>hay.includes(t))
 })
}
function settingsSearchResultsHTML(q){
 const hits=searchSettingsItems(q)
 if(!hits.length)return `<div class="prefSearchHead between"><h2>搜索设置</h2>${btn('clearSettingsSearch','清空搜索','X','mini box')}</div><p class="muted">没有找到与「${esc(q)}」匹配的设置项。可尝试搜索：主题、字体、工作区、加载保护、思考、引擎、云端。</p>`
 return `<div class="prefSearchHead between"><h2>搜索结果（${hits.length}）</h2>${btn('clearSettingsSearch','返回当前页','X','mini box')}</div><div class="prefSearchList">${hits.map((h,idx)=>`<button type="button" class="prefSearchCard" data-a="jumpSetting:${h.tab}|${encodeURIComponent(h.sel||'')}"><div class="between"><b>${esc(h.title)}</b><span class="chip">${esc(settingsPages[h.tab][0])}</span></div><small>${esc(h.desc)}</small></button>`).join('')}</div>`
}
function registerNative(){
 const warning='无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）'
 const w=winMap.get('settings')
 const file=document.createElement('input')
 file.type='file'
 file.accept='.json'
 file.onchange=async()=>{
  try{
   const f=file.files[0]
   if(!f||f.size>131072)throw Error('请使用不超过 128 KiB 的登记 JSON 文件')
   const spec=JSON.parse(await f.text())
   const harness=!!spec.provider
   const program=harness?spec:spec.engine
   const id=harness?spec.provider.id:spec.declaration?.provider
   if(![id,program?.executable,program?.script].every(x=>typeof x==='string'&&x&&!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(x)))throw Error('请核对提供者 ID、程序和脚本路径')
   const target=harness?'外部 Harness':'能力提供者'
   if(!await paneConfirm(w,'原生程序授权 · '+target,[warning,'请独立核实来源和文件内容。确认后该程序可使用当前用户的文件和网络。','ID · '+id,'程序 · '+program.executable,'脚本 · '+program.script,...(spec.previous?['将替换旧绑定 · '+spec.previous]:[])],'信任并登记',w.querySelector('[data-a=nativeRegister]')))return
   await api(harness?'harness/providers':'capability/register',{...spec,action:'register',trustNative:true})
   say('已登记 '+id+' · 可在宿主恢复中停用')
  }catch(e){say(e instanceof SyntaxError?'登记 JSON 格式错误':e.message)}
 }
 file.click()
}
function highlightSettingTarget(right,sel){
 if(!right||!sel)return
 setTimeout(()=>{
  const target=right.querySelector(sel)
  const row=target?.closest?.('.prefRow,.card,.menuOpts,label')||target
  if(!row)return
  row.scrollIntoView({block:'center',behavior:'smooth'})
  row.classList.remove('prefHitFlash');void row.offsetWidth;row.classList.add('prefHitFlash')
  setTimeout(()=>row.classList.remove('prefHitFlash'),1600)
 },40)
}
function settings(refresh=false){
 if(!refresh&&window.moduHelmNative&&!nativeChild&&nativeOut.has('dialog:settings')){
  close()
  api('window',{action:'focusChild',label:nativeOut.get('dialog:settings').label}).catch(()=>{})
  return
 }
 const w=winMap.get('settings');if(w&&!refresh){close();front7(w);return}
 const pref=S.ui
 const toggle=(k,label,tip='')=>`<label class="prefRow"><span>${label}<small>${tip}</small></span><input data-ui="${k}" type="checkbox" ${pref[k]?'checked':''}></label>`
 const select=(k,label,values)=>`<label class="prefRow"><span>${label}</span><select data-ui="${k}">${values.map(v=>`<option ${pref[k]===v?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`
 const body=[
 `<label class="prefRow"><span>Agent 控制窗口<small>外部 Agent 请求展示工作台时生效。</small></span><select id="deskFollow" title="Agent 控制窗口" aria-label="Agent 控制窗口">${['background','observe','follow'].map((v,i)=>'<option value="'+v+'" '+((S.deskPreference||'background')===v?'selected':'')+'>'+['后台静默','询问确认','自动跟随'][i]+'</option>').join('')}</select></label><div class="row wrap">${btn('hostRecovery','打开宿主恢复','LifeBuoy','box')}${btn('nativeRegister','登记原生程序','ShieldAlert','box')}${btn('tool:settings','引擎路径与核心设置','Settings2','box')}${window.moduHelmNative?btn('appExit','退出 ModuHelm','Power','box'):''}</div><div class="prefRow"><span>ModuHelm 默认工作区<small>只影响以后新建的会话；已有会话保留各自工作区。Agent 新会话默认在这里工作区内修改。</small></span></div><div class="row workspaceDefaultRow"><input id="defaultWorkspace" value="${esc(S.defaultWorkspace||'')}" spellcheck="false" aria-label="ModuHelm 默认工作区"><button class="box" data-a="workspacePick">${I('FolderOpen')}选择文件夹</button><button class="box" data-a="workspaceSet">保存</button></div>${select('language','语言偏好',['简体中文','跟随系统','English','日本語'])}<small>目前仅提供简体中文界面，语言偏好保存在当前浏览器。</small>${select('command','标题栏命令入口',['完整','图标','隐藏'])}${toggle('notifyDone','后台完成回复时发送系统通知','窗口不在前台或位于其他对话时，通过 Windows 通知提醒。')}${toggle('notifyApproval','后台请求权限审批时发送系统通知','Agent 暂停等待工具授权时，在后台发送 Windows 通知。')}${toggle('openHF','直接打开 Hugging Face','关闭后访问外部网站时会先提示。')}${toggle('shortcuts','显示操作提示','输入框下方的快捷操作提示')}<details class="menuOpts"><summary>自定义模型右键菜单</summary>${menuItems.map(([a,t],n)=>`<label class="prefRow">${t}<input type="checkbox" data-custom="${a}" ${(S.custom[a]??defaultAction(a))?"checked":""}></label>`).join('')}</details><small>Ctrl + F6 切换浮窗，添加 Shift 可反向切换。拖动标题栏移动窗口。</small>`,
 `${select('theme','主题',['深灰','云白','暖砂','松林','雾蓝','高对比','跟随系统'])}${fontSetting('uiFont','界面字体','Noto Sans SC')}${fontSetting('codeFont','代码字体','Cascadia Mono')}<div class="prefRow">界面缩放<div class="row">${ico('scale:-1','Minus','缩小')+btn('scale:0',S.scale+'%','','box')+ico('scale:1','Plus','放大')}</div></div><label class="prefRow">界面动画<input type="checkbox" data-option="motion" ${S.motion?'checked':''}></label>${toggle('dense','紧凑消息间距')}<small>会话记录、任务和性能管理器的样式可通过标签关闭键旁的按钮单独调整。</small>`,
 `${toggle('recognize','自动识别模型','添加文件时按文件名建议用途，可手动改选。')}${toggle('detectFormat','推测文件格式','根据扩展名提示格式，不读取文件内容。')}<p>试试文件名识别</p><input id="probe" placeholder="例如 Qwen3-ASR-1.7B.gguf"><small id="probeResult"></small>`,
 safetySettings(),
 `${toggle('showThinking','显示模型思考区','仅展示模型主动返回的可见摘要。')}${toggle('fold','自动折叠','有摘要时默认收起，点击展开。')}<small>设置会立即应用到聊天。</small>`,
 `${toggle('allowTools','允许模型使用工具','总开关关闭时，会话无法启用工具。')}<label>自定义工具名称<textarea data-ui="toolDefs" rows="4" placeholder="每行一个，如：搜索本地文档">${esc(pref.toolDefs)}</textarea></label><label>工具定义 JSON<textarea data-ui="toolSchema" rows="5" spellcheck="false">${esc(pref.toolSchema||'{"type":"object","properties":{}}')}</textarea></label><small id="schemaStatus">每行名称会加入会话工具列表。此处只保存参数定义，不执行工具。</small>`,
 `${toggle('logs','保留操作日志','记录本地任务状态，不上传。')}${select('retention','最多保留条数',['10','30','100','300'])}<div class="between"><b>近期事件</b>${btn('clearLogs','清空日志','Trash2','mini')}</div>${S.memo.slice().reverse().map(t=>'<p class="item">'+esc(t)+'</p>').join('')||'<small>暂无日志</small>'}`,
 `<div class="aboutPage">
  <section class="aboutHero">
   <div class="aboutHeroBrand">
    <img src="${node('sails').href}" width="48" height="48" alt="ModuHelm 万象坞">
    <div class="aboutHeroText">
     <div class="aboutHeroTitle"><h3>ModuHelm 万象坞</h3><span class="chip aboutVerPill">v${esc(initialState.version)}</span><span class="chip aboutPlatPill">Windows</span></div>
     <p class="aboutTagline">模型、工具与 Agent，皆由你掌舵</p>
    </div>
   </div>
   <a class="primary aboutReleaseBtn" href="https://github.com/HWX-Xuan/ModuHelm/releases" target="_blank" rel="noopener noreferrer">${I('ExternalLink')}前往 GitHub Releases 查看更新</a>
  </section>
  <div class="aboutGrid">
   <section class="aboutInfoCard">
    <div class="aboutCardHead">${I('ShieldCheck')}<b>更新策略</b></div>
    <p class="aboutPolicyMain">离线优先 · 不会在后台自动联网检查或静默下载更新</p>
    <p class="muted aboutPolicySub">需要升级时，请手动前往 GitHub Releases 查看发行说明并获取新版本。</p>
   </section>
   <section class="aboutInfoCard">
    <div class="aboutCardHead">${I('Monitor')}<b>运行环境</b></div>
    <dl class="aboutKvList">
     <div class="aboutKvRow"><dt>应用版本</dt><dd>v${esc(initialState.version)}</dd></div>
     <div class="aboutKvRow"><dt>运行平台</dt><dd>Windows</dd></div>
     <div class="aboutKvRow"><dt>运行模式</dt><dd>${window.moduHelmNative?'桌面端（本机核心）':'浏览器工作台'}</dd></div>
     <div class="aboutKvRow"><dt>本地服务</dt><dd><code>${esc(location?.host||'127.0.0.1')}</code></dd></div>
    </dl>
   </section>
  </div>
  <section class="aboutResources">
   <div class="aboutResLabel">相关资源</div>
   <div class="aboutLinkGrid">
    <a class="aboutLinkCard" href="https://github.com/HWX-Xuan/ModuHelm" target="_blank" rel="noopener noreferrer">
     <span class="aboutLinkIcon">${I('Boxes')}</span>
     <span class="aboutLinkBody"><b>GitHub 主仓库</b><small>源码、文档与问题反馈</small></span>
     <span class="aboutLinkExt">${I('ExternalLink')}</span>
    </a>
    <a class="aboutLinkCard" href="https://github.com/HWX-Xuan/ModuHelm-Plugins" target="_blank" rel="noopener noreferrer">
     <span class="aboutLinkIcon">${I('Puzzle')}</span>
     <span class="aboutLinkBody"><b>官方插件仓库</b><small>官方扩展与适配器目录</small></span>
     <span class="aboutLinkExt">${I('ExternalLink')}</span>
    </a>
    <a class="aboutLinkCard" href="https://github.com/HWX-Xuan/ModuHelm/releases" target="_blank" rel="noopener noreferrer">
     <span class="aboutLinkIcon">${I('ListChecks')}</span>
     <span class="aboutLinkBody"><b>发行说明与更新日志</b><small>各版本变更记录与安装包</small></span>
     <span class="aboutLinkExt">${I('ExternalLink')}</span>
    </a>
   </div>
  </section>
 </div>`
  ,namingSettings(),'<div class="workTool pathEditor"></div>','<div class="cloudSettings"></div>'][settingsTab]
 const searchBox=`<div class="prefSearch">${I('Search')}<input id="settingsSearch" type="search" value="${esc(settingsQuery)}" placeholder="搜索全部设置…" aria-label="搜索全部设置"></div>`
 const matchedTabs=settingsQuery.trim()?new Set(searchSettingsItems(settingsQuery).map(x=>x.tab)):null
 const syncSettingsNav=winEl=>{
  if(!winEl)return
  const buttons=[...winEl.querySelectorAll('.prefNav button[data-a^="settingTab:"]')]
  let activeApplied=false
  for(const b of buttons){
   const idx=Number(String(b.dataset.a||'').split(':')[1])
   const isActive=!matchedTabs&&!activeApplied&&idx===settingsTab
   if(isActive)activeApplied=true
   b.classList.toggle('sel',isActive)
   b.classList.toggle('prefMatch',!!(matchedTabs&&matchedTabs.has(idx)))
   if(isActive)b.setAttribute('aria-current','page')
   else b.removeAttribute('aria-current')
  }
 }
 const nav=settingsPages.map(([t,icon],i)=>btn('settingTab:'+i,t,icon,(!matchedTabs&&i===settingsTab?'sel':'')+(matchedTabs&&matchedTabs.has(i)?' prefMatch':''))).join('')
 const paneHTML=settingsQuery.trim()?settingsSearchResultsHTML(settingsQuery):('<h2>'+settingsPages[settingsTab][0]+'</h2>'+body)
 if(w){
  syncSettingsNav(w)
  const searchInp=w.querySelector('#settingsSearch')
  if(searchInp&&searchInp.value!==settingsQuery)searchInp.value=settingsQuery
  const right=w.querySelector('.prefPane')
  disposeTools(right)
  right.innerHTML=paneHTML
  if(!settingsQuery.trim()){
   if(right.querySelector('.pathEditor'))mountTool(right.querySelector('.pathEditor'),'settings')
   mountCloud(right.querySelector(".cloudSettings"))
   if(settingsHighlight){const sel=settingsHighlight;settingsHighlight='';highlightSettingTarget(right,sel)}
  }
  right.scrollTop=0
  if(S.motion&&!reduce7())right.animate([{opacity:.4,transform:'translateY(3px)'},{opacity:1,transform:'none'}],{duration:130})
  return
 }
 dialog('settings','设置',`<div class="settingsBody"><div class="prefNav">${searchBox}<div class="prefNavList">${nav}</div></div><div class="prefPane">${paneHTML}</div></div>`,true)
 const win=winMap.get('settings')
 syncSettingsNav(win)
 if(!settingsQuery.trim()){
  mountCloud(win.querySelector(".cloudSettings"))
  if(settingsTab===9)mountTool(win.querySelector('.pathEditor'),'settings')
 }
}
document.addEventListener('input',e=>{
 if(e.target?.id==='settingsSearch'){
  settingsQuery=e.target.value
  settings(true)
 }
})
document.addEventListener('click',e=>{
 const b=e.target.closest?.('[data-a="clearSettingsSearch"],[data-a^="jumpSetting:"]')
 if(!b)return
 e.preventDefault();e.stopPropagation()
 const a=b.dataset.a
 if(a==='clearSettingsSearch'){
  settingsQuery='';settings(true)
  winMap.get('settings')?.querySelector('#settingsSearch')?.focus()
 }else if(a.startsWith('jumpSetting:')){
  const [tabStr,encSel]=a.slice(12).split('|')
  settingsTab=Number(tabStr)||0
  settingsHighlight=encSel?decodeURIComponent(encSel):''
  settingsQuery=''
  settings(true)
 }
},true)
const THEME_SURFACE_BG={'深灰':'#13161b','云白':'#ffffff','暖砂':'#fffdf8','松林':'#101a18','雾蓝':'#182331','高对比':'#000000'}
let lastSyncedThemeSurface=''
function syncNativeThemeSurface(theme,bg){
 const sig=theme+'|'+bg
 try{localStorage.setItem('ModuHelm-theme-surface',JSON.stringify({themeId:theme,bg}))}catch{}
 if(sig===lastSyncedThemeSurface)return
 lastSyncedThemeSurface=sig
 if(typeof api==='function')api('window',{action:'setTheme',themeId:theme,bg}).catch(()=>{})
}
function applyLook(doc=document){
 const theme=S.ui.theme==='跟随系统'?(systemDark.matches?'深灰':'云白'):(S.ui.theme||'深灰')
 const bg=THEME_SURFACE_BG[theme]||'#13161b'
 doc.body.dataset.theme=theme;doc.documentElement.dataset.theme=theme
 doc.documentElement.style.backgroundColor=bg
 doc.documentElement.style.colorScheme=(theme==='云白'||theme==='暖砂')?'light':'dark'
 for(const [key,prop] of [['uiFont','--ui-face'],['codeFont','--code-face']]){
  const family=String(S.ui[key]||'').trim()
  if(family)doc.documentElement.style.setProperty(prop,'"'+CSS.escape(family)+'"')
  else doc.documentElement.style.removeProperty(prop)
 }
 if(doc===document){
  syncNativeThemeSurface(theme,bg)
  document.fonts.ready.then(layoutSessionBars)
  for(const {w} of detached.values())if(!w.closed)applyLook(w.document)
 }
 doc.body.classList.toggle('dense6',!!S.ui.dense)
 doc.body.classList.toggle('noHints',S.ui.shortcuts===false)
 if(doc===document&&typeof syncPluginAppearance==='function')syncPluginAppearance()
}
function suggested(file){
 const n=file.toLowerCase()
 const mode=!S.ui.recognize?'手动选择':/asr|whisper/.test(n)?'转写':/tts|voxcpm/.test(n)?'配音':/qwen|llama|chat|gemma/.test(n)?'聊天':'待确认'
 const format=S.ui.detectFormat&&/\.(gguf|exl3|safetensors|bin|onnx|pt)$/i.test(n)?n.split('.').pop().toUpperCase():'待确认'
 return '建议用途　'+mode+'　·　格式　'+format
}

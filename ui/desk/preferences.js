const settingsPages=[['常规','Settings2'],['外观与布局','PanelsTopLeft'],['模型识别','Boxes'],['加载保护','ShieldCheck'],['思考显示','BrainCircuit'],['工具定义','Wrench'],['日志','ListChecks'],['版本与更新','RefreshCw'],['自动命名','Sparkles'],['引擎与路径','HardDrive'],['云端模型','Cloud']]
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
function settings(refresh=false){
 const w=winMap.get('settings');if(w&&!refresh){close();front7(w);return}
 const pref=S.ui
 const toggle=(k,label,tip='')=>`<label class="prefRow"><span>${label}<small>${tip}</small></span><input data-ui="${k}" type="checkbox" ${pref[k]?'checked':''}></label>`
 const select=(k,label,values)=>`<label class="prefRow"><span>${label}</span><select data-ui="${k}">${values.map(v=>`<option ${pref[k]===v?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`
 const body=[
 `<label class="prefRow"><span>Agent 控制窗口<small>外部 Agent 请求展示工作台时生效。</small></span><select id="deskFollow" title="Agent 控制窗口" aria-label="Agent 控制窗口">${['background','observe','follow'].map((v,i)=>'<option value="'+v+'" '+((S.deskPreference||'background')===v?'selected':'')+'>'+['后台静默','询问确认','自动跟随'][i]+'</option>').join('')}</select></label><div class="row wrap">${btn('hostRecovery','打开宿主恢复','LifeBuoy','box')}${btn('nativeRegister','登记原生程序','ShieldAlert','box')}${btn('tool:settings','引擎路径与核心设置','Settings2','box')}</div><div class="prefRow"><span>ModuHelm 默认工作区<small>只影响以后新建的会话；已有会话保留各自工作区。Agent 新会话默认在这里工作区内修改。</small></span></div><div class="row workspaceDefaultRow"><input id="defaultWorkspace" value="${esc(S.defaultWorkspace||'')}" spellcheck="false" aria-label="ModuHelm 默认工作区"><button class="box" data-a="workspacePick">${I('FolderOpen')}选择文件夹</button><button class="box" data-a="workspaceSet">保存</button></div>${select('language','语言偏好',['简体中文','跟随系统','English','日本語'])}<small>目前仅提供简体中文界面，语言偏好保存在当前浏览器。</small>${select('command','标题栏命令入口',['完整','图标','隐藏'])}${toggle('notifyDone','后台完成回复时发送系统通知','窗口不在前台或位于其他对话时，通过 Windows 通知提醒。')}${toggle('notifyApproval','后台请求权限审批时发送系统通知','Agent 暂停等待工具授权时，在后台发送 Windows 通知。')}${toggle('openHF','直接打开 Hugging Face','关闭后访问外部网站时会先提示。')}${toggle('shortcuts','显示操作提示','输入框下方的快捷操作提示')}<details class="menuOpts"><summary>自定义模型右键菜单</summary>${menuItems.map(([a,t],n)=>`<label class="prefRow">${t}<input type="checkbox" data-custom="${a}" ${(S.custom[a]??defaultAction(a))?"checked":""}></label>`).join('')}</details><small>Ctrl + F6 切换浮窗，添加 Shift 可反向切换。拖动标题栏移动窗口。</small>`,
 `${select('theme','主题',['深灰','云白','暖砂','松林','雾蓝','高对比','跟随系统'])}${fontSetting('uiFont','界面字体','Noto Sans SC')}${fontSetting('codeFont','代码字体','Cascadia Mono')}<div class="prefRow">界面缩放<div class="row">${ico('scale:-1','Minus','缩小')+btn('scale:0',S.scale+'%','','box')+ico('scale:1','Plus','放大')}</div></div><label class="prefRow">界面动画<input type="checkbox" data-option="motion" ${S.motion?'checked':''}></label>${toggle('dense','紧凑消息间距')}<small>会话记录、任务和性能管理器的样式可通过标签关闭键旁的按钮单独调整。</small>`,
 `${toggle('recognize','自动识别模型','添加文件时按文件名建议用途，可手动改选。')}${toggle('detectFormat','推测文件格式','根据扩展名提示格式，不读取文件内容。')}<p>试试文件名识别</p><input id="probe" placeholder="例如 Qwen3-ASR-1.7B.gguf"><small id="probeResult"></small>`,
 safetySettings(),
 `${toggle('showThinking','显示模型思考区','仅展示模型主动返回的可见摘要。')}${toggle('fold','自动折叠','有摘要时默认收起，点击展开。')}<small>设置会立即应用到聊天。</small>`,
 `${toggle('allowTools','允许模型使用工具','总开关关闭时，会话无法启用工具。')}<label>自定义工具名称<textarea data-ui="toolDefs" rows="4" placeholder="每行一个，如：搜索本地文档">${esc(pref.toolDefs)}</textarea></label><label>工具定义 JSON<textarea data-ui="toolSchema" rows="5" spellcheck="false">${esc(pref.toolSchema||'{"type":"object","properties":{}}')}</textarea></label><small id="schemaStatus">每行名称会加入会话工具列表。此处只保存参数定义，不执行工具。</small>`,
 `${toggle('logs','保留操作日志','记录本地任务状态，不上传。')}${select('retention','最多保留条数',['10','30','100','300'])}<div class="between"><b>近期事件</b>${btn('clearLogs','清空日志','Trash2','mini')}</div>${S.memo.slice().reverse().map(t=>'<p class="item">'+t+'</p>').join('')||'<small>暂无日志</small>'}`,
 `<div class="about6"><img src="${node('sails').href}" width="72" alt=""><h2>ModuHelm 万象坞</h2><p>Windows · v${initialState.version}</p></div>${toggle('updates','启动时检查更新','记录偏好，此版本不会自动联网。')}${btn('checkVersion','检查更新','RefreshCw','box')}`
  ,namingSettings(),'<div class="workTool pathEditor"></div>','<div class="cloudSettings"></div>'][settingsTab]
 const nav=settingsPages.map(([t,icon],i)=>btn('settingTab:'+i,t,icon,i===settingsTab?'sel':'')).join('')
 if(w){
  w.querySelectorAll('.prefNav button').forEach((b,i)=>b.classList.toggle('sel',settingsTab===i))
  const right=w.querySelector('.prefPane')
  disposeTools(right)
  right.innerHTML='<h2>'+settingsPages[settingsTab][0]+'</h2>'+body
  if(right.querySelector('.pathEditor'))mountTool(right.querySelector('.pathEditor'),'settings')
  mountCloud(right.querySelector(".cloudSettings"))
  right.scrollTop=0
  if(S.motion&&!reduce7())right.animate([{opacity:.4,transform:'translateY(3px)'},{opacity:1,transform:'none'}],{duration:130})
  return
 }
 dialog('settings','设置',`<div class="settingsBody"><div class="prefNav">${nav}</div><div class="prefPane"><h2>${settingsPages[settingsTab][0]}</h2>${body}</div></div>`,true)
 mountCloud(winMap.get("settings").querySelector(".cloudSettings"))
 if(settingsTab===9)mountTool(winMap.get('settings').querySelector('.pathEditor'),'settings')
}
function applyLook(doc=document){
 const theme=S.ui.theme==='跟随系统'?(systemDark.matches?'深灰':'云白'):S.ui.theme
 doc.body.dataset.theme=theme;doc.documentElement.dataset.theme=theme
 for(const [key,prop] of [['uiFont','--ui-face'],['codeFont','--code-face']]){
  const family=String(S.ui[key]||'').trim()
  if(family)doc.documentElement.style.setProperty(prop,'"'+CSS.escape(family)+'"')
  else doc.documentElement.style.removeProperty(prop)
 }
 if(doc===document)document.fonts.ready.then(layoutSessionBars)
 if(doc===document)for(const {w} of detached.values())if(!w.closed)applyLook(w.document)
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

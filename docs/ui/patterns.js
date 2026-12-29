// ModuHelm v0.4.4 · desktop interaction examples
const themes=['深灰','云白','暖砂','松林','雾蓝','高对比','跟随系统']
const themePicker=()=>`<select aria-label="主题" class="field themePicker">${themes.map(t=>`<option>${t}</option>`).join('')}</select>`
const motionCheck=()=>'<input type="checkbox" aria-label="界面动画" data-motion checked>'
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const surfaces=[
 ['L0','原地更新','Pencil','重命名','只改当前字段','修改参数、重命名和简单确认直接在原位完成。','Enter 保存，Esc 撤销。编辑中不改变另一窗格的选中项。','提交前检查输入法组合状态。成功用原位状态表达，避免连续弹提示。'],
 ['L1','菜单与气泡','ChevronDown','选择模式','只展开触发点附近','命令、通知、选择器和快捷操作贴近触发点。','选择模式，或按 Esc 退出。点击其他窗格时直接操作，不吞掉第一次点击。','复用 quickBox 的锚点定位和边缘避让。通知不抢焦点，选择器允许键盘进入。'],
 ['L2','非模态浮窗','AppWindow','显示设置','其余区域可用','设置、模型管理、保存视图、帮助可以留在桌面上。','拖动标题栏让出位置，或收起浮窗继续编辑 B。Esc 只关闭焦点所在的浮窗。','沿用 win7 的独立标题栏和前置行为。工具窗口不加全局遮罩，打开失败保留原状态。'],
 ['L3','可停靠组件','PanelRight','任务队列','共享可用空间','性能管理器、时间线和任务队列需要持续对照，可作为停靠面板。','打开队列，尝试浮出和重新停靠。会话 B 的草稿与队列状态应保留。','宿主管理位置，工具保留状态。宽度不够时换行或同组停靠，避免改写既有分栏比例。'],
 ['L4','局部模态','ShieldCheck','卸载确认','仅锁定会话 A','加载配置、卸载确认、资源警告只阻止有冲突的操作。','保持确认框打开，继续在 B 输入。取消或 Esc 返回 A，不改变 B 的内容。','遮罩限于所属窗格，底层设 inert。其他窗格可点击、可通过 Tab 到达，不能使用全局 showModal。'],
 ['L5','全局模态','Power','退出应用','整个应用暂停交互','仅考虑退出整个应用且仍有任务、清空全部用户数据、恢复出厂设置。','本例需再点一次才模拟退出确认。默认聚焦取消，Esc 返回，不会退出浏览器。','只用于影响整个应用且无法局部处理的决策。提示未完成任务和操作后果，后台任务不因弹窗而被自动取消。']
]
const prefRows=()=>`<div class="prefs">
 <label class="prefRow">主题 ${themePicker()}</label>
 <div class="prefRow">界面缩放<div class="pair">${I('Minus','缩小','smaller','sm') }${B('100%','actual','sm','','data-scale title="恢复 100%"') }${I('Plus','放大','larger','sm')}</div></div>
 <label class="prefRow">界面动画 ${motionCheck()}</label>
 <label class="prefRow">紧凑消息间距 <input type="checkbox" data-dense></label>
 <small data-reduced>显示设置即时应用，字体在点击应用后更新。</small></div>`
const sandbox=`<div class="lab">
 <div class="levels">${surfaces.map(([level,title,icon,action],i)=>B(`<span>${level}</span><strong>${title}</strong>`,'level','flat','',`data-level="${i}" aria-pressed="${i===4}"`)).join('')}</div>
 <div class="board">
  <div class="labPane localHost" id="taskA">
   <div class="localBody">
    <div class="paneTop"><span class="letter">A</span><b class="cut" id="sessionName">周报整理</b><span class="grow"></span>${I('Pencil','重命名会话 A','inline-name','sm')}</div>
    <div class="col paneInner">
     <div class="spread"><span class="pair"><i class="dot ok"></i> Qwen4 35B Basalt</span>${B('聊天 '+ico('ChevronDown'),'pickMode','sm flat')}</div>
     <p class="muted">试用下方操作，观察会话 B 能否继续编辑。</p>
     <div class="labActions"><div class="row" id="tryLevel">${B('卸载确认','try','primary','ShieldCheck')}</div><small id="labStatus" role="status">仅此会话受影响</small></div>
    </div>
   </div>
  </div>
  <div class="labPane" id="taskB">
   <div class="paneTop"><span class="letter">B</span><b>会议记录</b><span class="grow"></span><small class="ok">可独立编辑</small></div>
   <div class="col paneInner"><label for="draftB">会话草稿</label><textarea id="draftB" class="field" placeholder="在 A 打开确认框后，试着在这里输入…" maxlength="240"></textarea>
   <div class="spread"><small id="countB" role="status">草稿保留在本页</small>${B('保存草稿','saveB','sm','Save')}</div></div>
  </div>
  <section hidden id="labQueue" class="labPane"><div class="paneTop"><b>任务队列</b><span class="grow"></span>${I('AppWindow','浮出队列','floatQueue','sm') }${I('X','关闭队列','hideQueue','sm')}</div>
  <div class="paneInner col"><div class="spread">会议转写 ${T('示例','accent')}</div>${bar(64)}<div class="spread"><small>16 / 25 段</small>${B('暂停','hold','sm','Pause')}</div><div class="rule"></div><small>旁白合成 · 等待资源</small></div></section>
 </div>
 <div class="labNotes" aria-live="polite"></div>
</div>`
P('levels','Layers','多任务交互层级','默认使用能完成任务的最低层级。选择 L0–L5，在会话 A 试用，再到 B 编辑草稿。所有操作均为本地演示。')
E('Workbench','双窗格演示',sandbox,'默认让未受影响的任务继续。各层级的操作范围、使用场景和实现要求随选择更新。','L0 原地更新 · L1 菜单气泡 · L2 非模态浮窗 · L3 可停靠组件 · L4 局部模态 · L5 全局模态。','选择层级后点击会话 A 中的动作。只切换层级不会触发操作。','原生窗口、任务和退出均为本页模拟。')
E('Appearance','外观与布局',stack(prefRows()),'沿用旧版“外观与布局”的设置行。标签靠左，控件靠右，细线分隔。','选择框宽 155px，行间留白 14px。原有六套主题完整保留，跟随系统是附加模式。','调整缩放可比较 90% 和 100%。紧凑消息间距仅影响会话样例的内容留白。','复用 preferences.js 里的 prefRow。显示状态由宿主统一下发，避免每个模块单独选主题。')
P('motion','Activity','界面动效','动效说明发生了什么。尊重系统减少动态效果设置，关闭后操作和最终状态保持可见。')
const demo=(t,control,body)=>stack(`<div class="spread"><small>${t}</small>${control}</div>${body}`)
E('MotionControl','交互动效',demo('140 / 150 ms',`<label class="pair">界面动画 ${motionCheck()}</label>`,`<div class="box col"><div class="spread">显示工具轨迹 ${toggle('显示工具轨迹')}</div>${line}<div class="spread">指针反馈 ${B('试试悬停','press','flat','Pin','aria-pressed="false"')}</div></div><small data-reduced></small>`),'悬停、选中和开关只变颜色或位置。短反馈让用户知道当前操作已生效。','悬停和选中 140ms，开关滑动 150ms，缓出。','悬停按钮、切换开关，再关闭动画对照。系统要求减少动效时优先遵从。','继承 v0.2.2 的控件节奏。可随时反向操作，无额外点击延迟。')
E('QuickMotion','菜单与气泡',demo('130 ms · 4 px',B('展开菜单','playQuick','sm','ChevronDown','aria-expanded="false"'),`<div class="demoStage"><div class="pop col quickSample" hidden>${B('复制模型名称','modelcopy','flat sm','Copy') }${B('查看参数','param','flat sm','SlidersHorizontal')}</div><small>点击上方按钮预览</small></div>`),'保持触发按钮和周边内容的位置，菜单在锚点附近短距离出现。','沿用 quickIn。130ms 缓出，Y 轴 −4px → 0，透明度 0.35 → 1。','重复开关查看入场。关闭立即释放交互区域，Esc 可取消。','使用 transform 与 opacity。连续刷新内容不重播，避免菜单闪烁。')
E('WindowMotion','浮窗与停靠',demo('160 ms · 6 px',B('打开浮窗','openDemo','sm','AppWindow'),`<div class="demoStage"><div class="demoDock"><b>会话</b><small>保持可操作</small></div><div class="demoDock demoSide" hidden>任务队列</div></div>${B('切换停靠','playDock','sm flat','PanelRight')}`),'浮窗出现时提供位置线索，停靠时保留会话与焦点。','浮窗沿用 open4。160ms 缓出，Y 轴 6px → 0，缩放 0.994 → 1。停靠仅新面板横移 6px。','打开浮窗后仍可切换停靠。拖动标题栏时直接跟随指针，关闭不等待动画。','避免对整个工作区做位移动画。不要为后台数据刷新重建窗口。')
E('ProgressMotion','进度与反馈',demo('160 ms · 已知总量',B('下一段','advance','sm','StepForward'),`<div class="box col"><div class="spread">会议转写 <code data-pct>20%</code></div>${bar(20)}<small>演示数据 · 每次增加 20%</small></div>`),'已有明确总量的进度条只过渡到最新确认的比例。','数值立即更新，填充 160ms 缓出。未知进度用阶段文字。','连续点击测试中途改向，达到 100% 后可重置。关闭动画时仍能看到进度。','CSS 过渡跟随显示刷新。不按固定帧数推进任务，不因动画结束而判定完成。')


const scopeHints={
 Button:'L0 操作、L1 导出预览、L4 删除确认',IconButton:'L0 开关、L1 更多命令',ButtonState:'L0 原地反馈',Segment:'L0 互斥选择',
 TextField:'L0 原地编辑',Slider:'L0 原地调参',Choice:'L0 原地切换',Select:'L1 下拉选择',
 Tabs:'L0 切换内容',SessionTabs:'L0 切换会话',Menu:'L1 快捷菜单',Badge:'L0 状态',Progress:'L0 进度更新',Alert:'L0 错误说明、L1 调整预算',Empty:'L0 空状态、L1 通知',
 Panel:'L3 停靠、L2 浮出',Dialog:'L2 编辑、L4 确认',SessionBar:'L0 重命名、L1 选择、L4 卸载',
 Composer:'L0 输入、L1 选择模式',Message:'L0 展开差异',ModelPicker:'L1 模型选择',ResourceMeter:'L3 持续监控',
 ContextPeek:'L1 气泡',ContextPanel:'L3 管理、L1 预算',Trace:'L0 展开、L3 轨迹面板',Tools:'L3 工具面板',Approval:'L0 原地审批',
 Permission:'L1 会话权限',AudioResult:'L0 播放定位',Latest:'L0 滚动',Timeline:'L3 时间线',Transcript:'L0 原地校对',Appearance:'L2 设置、L0 调整',MotionControl:'L0 控件',QuickMotion:'L1 气泡',WindowMotion:'L2 浮窗、L3 停靠',ProgressMotion:'L0 进度'
}

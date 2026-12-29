'use strict'
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)]
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const ico=k=>icons[k]||''
const B=(t,a='',c='',i='',attrs='')=>`<button type="button" class="btn ${c}" data-do="${a}" ${attrs}>${ico(i)}${t}</button>`
const I=(i,t,a,c='',attr='')=>B('',a,'icon '+c,i,`title="${t}" aria-label="${t}" ${attr}`)
const T=(s,c='ok',i='')=>`<span class="tag ${c}">${ico(i)}${s}</span>`
const toggle=(s,on=true)=>`<button class="toggle" type="button" role="switch" aria-checked="${on}" aria-label="${s}" data-do="switch"></button>`
const seg=(names,n=0,action='select',cls='segment')=>`<div class="${cls}" role="group" aria-label="${names.join('、')}">${names.map((s,i)=>B(s,action,'flat','',`aria-pressed="${i===n}"`)).join('')}</div>`
const variants=xs=>`<div class="variants">${xs.map(([el,name])=>`<div>${el}<small>${name}</small></div>`).join('')}</div>`
const stack=s=>`<div class="col stack">${s}</div>`,box=s=>`<div class="box col">${s}</div>`,line='<div class="rule"></div>'
const bar=(n,c='accent')=>`<div class="bar"><i style="width:${n}%;background:var(--${c})"></i></div>`
const slider=(title,min,max,step,value)=>`<div class="col" data-slider><div class="spread"><span>${title}</span><input aria-label="${title}数值" class="field" type="number" min="${min}" max="${max}" step="${step}" value="${value}"></div><input aria-label="${title}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></div>`
const note=(c,i,t,s,act='')=>`<div class="notice pair ${c}">${ico(i)}<div class="col grow"><b>${t}</b><p class="muted">${s}</p>${act}</div></div>`
const pages=[],all=[]
let group='',page
function P(id,icon,title,desc){page={id,icon,title,desc,group,items:[]};pages.push(page)}
function E(id,title,html,desc,spec,interaction,dev){let e={id,title,html,desc,spec,interaction,dev,page};page.items.push(e);all.push(e)}
/* components */
group='设计基础'
/* patterns */
P('type','Type','字体与排版','用字号、字重和行距表达层级。显示设置可以替换界面与代码字体。')
E('Typography','界面字阶',stack(`<div style="font-size:22px;font-weight:600">模型与工作区</div><b class="demo-title">上下文管理</b><p>调整输出预留与历史消息的压缩策略。</p><small>最近更新于 14:32 · 仅此会话生效</small>`),'标题用于快速定位，操作和说明用常规字重，辅助文字降低对比度。','页面标题 22 / 600，面板标题 16 / 600，界面正文 14 / 400，说明 13 / 400。','用显示设置更换本机字体，检查中文标点和英文数字的基线。','界面继承 --ui，默认 Noto Sans SC。12px 留给非关键短标记，窄窗优先换行。')
E('Prose','聊天与代码',box(`<p class="type">已整理本轮会话。修改输出预留后，下次发送将采用新的预算。</p><pre class="log" style="font-size:14px">const limit = 8192;\n// 对照字形　Il1 · O0</pre>`),'对话以连续阅读为主。代码、路径和日志需要准确分辨字符。','聊天 16px / 1.7，代码 14px / 1.55。段落间距 12px。','试着选中代码或修改代码字体，确认复制内容保持原样。','代码继承 --mono，优先 Cascadia Mono，中文回退到界面字体。长日志限制高度并允许滚动。')
P('palette','Palette','色彩与图标','用语义名称复用主题。切换右上角的深浅外观，检查同一组组件。')
const colors=keys=>`<div class="swatches">${keys.map(([key,t])=>`<button class="swatch" data-do="color" data-key="${key}"><span style="background:var(--${key})"></span>${t}<code>--${key}</code><small></small></button>`).join('')}</div>`
E('Surface','界面层级',colors([['bg','主背景'],['panel','面板'],['raised','浮层'],['line','分隔线'],['text','正文'],['muted','辅助文字']]),'由背景、面板到浮层逐级区分。相邻信息先用留白组织，避免反复套用边框。','边框 1px。控件圆角 7px，面板 10px，输入区 12–14px。','点击色块复制当前主题的变量声明。','使用 var(--panel) 等变量，随宿主主题同步。外部模块在自己的根节点内覆盖。')
E('Semantic','操作与状态色',colors([['primary','主操作'],['accent','强调文字'],['active','选中底色'],['ok','正常'],['warn','警告'],['error','错误']]),'实色蓝留给首要动作，浅蓝底标示选择。警告和失败使用不同的图标与文案。','一个操作区优先只放一个主按钮。文本与背景保持足够对比。','切换主题，再点击色块获取对应值。','不要把颜色作为唯一状态信号。用文字、图标和可访问属性说明含义。')
E('Icon','线性图标',variants(['MessageSquare','AudioLines','Captions','MicVocal','SlidersHorizontal','PanelRight'].map((k,i)=>[I(k,k,'copy-icon','',`data-name="${k}"`),['聊天','配音','转写','音色','参数','停靠'][i]])),'同一动作在不同面板沿用相同图标，文字足够清楚时可以省去装饰图标。','常规图标 16px，线宽 1.8，点击区 32px，间距 8px。','点击复制 Lucide 图标名。键盘焦点需清晰。','装饰 SVG 隐藏于辅助技术，独立图标按钮提供动作名称。图标许可见关于。')
group='通用组件'
P('buttons','MousePointer2','按钮与操作','用视觉层级区分主要操作、辅助操作和需要谨慎执行的动作。')
E('Button','操作按钮',variants([[B('新建会话','new','primary','Plus'),'主按钮'],[B('导出','export','','Download'),'次按钮'],[B('取消','cancel','flat'),'轻量按钮'],[B('删除','delete','danger','Trash2'),'危险操作']]),'同一操作区只突出一个主要动作。取消和返回保持低调，删除使用明确的动词。','高度 32px，圆角 7px，左右内边距 12px，图文间距 6px。','点击试用反馈。删除会先要求确认，取消后焦点回到原按钮。','使用原生 button。非提交操作显式指定 type="button"，避免误提交表单。')
E('IconButton','图标工具栏',`<div class="kitline">${I('PanelLeft','会话记录','press','','aria-pressed="true"') }${I('SquarePen','新建会话','new')}${I('Search','查找组件','find')}<span class="vr"></span>${I('Pin','固定面板','press','','aria-pressed="false"') }${I('PanelRight','右侧面板','press','','aria-pressed="false"') }${I('Ellipsis','更多操作','more')}</div>`,'把频繁使用的动作排在前面。分隔线区分会话操作和窗口操作，低频项收进更多菜单。','图标 16px，点击区 32 × 32px，紧凑模式 28px。','悬停查看名称，点击图钉切换固定状态。Tab 聚焦后可用空格触发。','用 aria-label 提供动作名称，持续开关同步 aria-pressed，选中时宽度不变。')
E('ButtonState','操作状态',variants([[B('加载模型','load','','Play'),'可操作'],[B('固定','press','flat','Pin','aria-pressed="true"'),'切换选中'],[B('无可用模型','','','','disabled'),'不可用']]),'需要时间的操作应立刻给出反馈。处理中防止重复提交，结束后说明结果。','图标和文字垂直居中，状态切换保持高度。','点击加载模型可观察等待和完成示例。不可用按钮不响应点击。','处理期间设置 disabled 与 aria-busy。实际接入时只有后端确认才能显示完成。')
E('Segment','分段选择',`<div class="row" style="justify-content:center">${seg(['关闭','基础','智能','自定义'],2)}</div>`,'用来切换一组互斥的短选项。开关和多选请使用表单控件。','外壳内缩 3px，选项高 28px，选中项浅蓝底。','点击或键盘激活其中一项，始终保留一个选择。','选项较多时改用选择菜单。选中状态通过 aria-pressed 与填充同时表达。')
P('forms','SlidersHorizontal','表单与参数','让当前值、可编辑范围和生效时机一目了然。')
E('TextField','名称输入',stack(`<label class="col">会话名称<input class="field" data-namefield maxlength="32" value="周报整理" placeholder="输入名称" aria-describedby="nameHelp"></label><small id="nameHelp" aria-live="polite">4 / 32 · 仅在当前示例中编辑</small>`),'字段名称始终可见，提示文字给出填写示例，错误直接放在字段下方。','单行高度 34px，左右内缩 10px，说明 13px。','清空输入可查看必填错误。重新输入后自动恢复。','关联 label 和 aria-describedby。输入法组合期间保留草稿，提交时再核对。')
E('Slider','数值与滑块',stack(slider('温度',0,2,.05,.7)+line+slider('最大输出 · tokens',256,8192,256,2048)),'滑块用于粗调，右上角数值用于精确输入。同一参数只显示一个当前值。','温度 0–2，步长 0.05。输出 256–8192，步长 256。','拖动、键盘方向键或直接输入，失焦时按范围和步长校正。','范围由模型能力提供。共享同一值，编辑时允许短暂留空，不能将未知值默认为 0。')
E('Choice','开关与复选框',stack(`<div class="spread">自动裁剪 ${toggle('自动裁剪')}</div><small data-switchinfo>已开启 · 允许应用以下规则</small>${line}<label class="pair"><input type="checkbox" checked>裁剪过长的工具输出</label><label class="pair"><input type="checkbox">优先采用已保存的摘要</label>`),'开关表示立即生效的独立设置，复选框用于可同时启用的多条规则。','开关 34 × 20px，复选框 16px，标签与控件相隔 8px。','关闭自动裁剪会暂时禁用子项，重新开启仍保留选择。','用 role="switch" 和 aria-checked 表达开关。保存失败需恢复原值并提示。')
E('Select','下拉选择',stack(`<label class="col">默认工作区<select class="field" data-work><option>当前项目</option><option>临时工作区</option><option>每次询问</option></select></label><small data-workinfo>新会话使用当前项目。</small>`),'当选项较多或名称较长时，用下拉框节省横向空间。','高度 34px，标签与上方字段至少隔 12px。','切换后查看生效范围，Esc 收起选项。','简单列表优先使用原生 select。保存稳定标识，界面显示可读名称。')

P('navs','PanelsTopLeft','导航与菜单','区分切换视图、切换会话和执行命令。')
E('Tabs','工具标签页',stack(`${seg(['轨迹','上下文','工具','记忆'],1,'tab','strip')}<div class="pair" data-tab>${ico('Gauge')} 上下文预算 · 5,120 / 8,192 tokens</div>`),'同一会话的工具可共用一个停靠区域。活动标签使用下划线，切换后内容就地更新。','下划线 2px，标签间隔 16px。','切换标签或用左右方向键移动。窄窗可横向滚动。','此例为视图切换按钮组。正式页面应保留各视图草稿、滚动和展开状态。')
E('SessionTabs','多会话标签',`<div class="row sessionList" data-sessions>${['项目进度','音频转写','方案评审'].map((s,i)=>`<div class="pair" style="gap:1px">${B(s,'session','flat sm','',`aria-pressed="${i===0}"`)}${I('X','关闭'+s,'remove','sm')}</div>`).join('')}${I('Plus','新建示例标签','add')}</div>`,'给会话名留出空间，关闭键与切换动作分开。默认省略重复的模态前缀。','紧凑控件高 28px。长标题保留可区分部分并提供全名。','点击名称切换，关闭当前项会激活相邻项。加号在样例中新增会话。','示例换行以便审阅。正式标签栏拥挤时用横向滚动与全部列表，保留当前项可见。')
E('Menu','命令菜单',stack(`<div class="spread">模型操作 ${B('更多操作','menu','','ChevronDown','aria-expanded="true"')}</div><div class="pop col" style="gap:3px" data-menu>${[['复制名称','Copy','modelcopy'],['查看参数','SlidersHorizontal','param'],['卸载实例','Power','unload']].map(([s,i,a])=>B(s,a,'flat',i,'style="justify-content:flex-start"')).join('')}</div>`),'把低频操作收进有明确对象的菜单。退出运行实例与删除文件分别命名。','每项至少 32px，图标 16px，浮层圆角 12px。','点击更多可收起菜单，方向键浏览，Esc 返回触发按钮。','用 aria-expanded 标记展开。为方便审阅，示例在原位展开，不遮住说明。')
P('feedback','Bell','状态与反馈','说明发生了什么、对当前任务有什么影响，以及可以做什么。')
E('Badge','状态标签',`<div class="row" style="justify-content:center;gap:14px">${T('已就绪','ok','CircleCheck') }${T('排队中','accent','Clock3') }${T('需确认','warn','TriangleAlert') }${T('失败','error','CircleAlert') }${T('未知','sub','CircleHelp')}</div>`,'简短状态与图标并列。未知状态保持中性，便于和执行失败区分。','文字 13px，图标 14px，间隔 5px。','标签只读。需要处理时在附近提供具体操作。','状态来自真实任务。颜色、图标和文字同步，避免把尚未检测显示为离线。')
E('Progress','任务进度',stack(`<div class="spread">语音转写 <span class="mono" data-percent>64%</span></div><div data-progress>${bar(64)}</div><div class="spread"><small data-state>正在处理第 16 / 25 段</small>${B('模拟下一段','step','sm','StepForward')}</div>`),'有准确总量时显示比例和阶段。总量未知时只显示当前操作。','进度条 6px，数字使用等宽字体或等宽数字。','点击推进一段。到达最后一段后可重新开始。','仅此样例手动模拟进度。真实任务用实际完成量与总量，避免用时间推算百分比。')
E('Alert','就地错误',note('error','CircleAlert','输入内容超过可用容量','输入与预留合计约 9,216 tokens，超过容量 1,024。草稿已保留。',`<div class="row">${B('调整上下文','budget','sm')}${B('查看详情','err','flat sm')}</div>`),'错误靠近发生位置，先说明影响，再给出与原因匹配的恢复操作。','图标 16px，内边距 12px，错误色只强调标题和边界。','打开预算示例或查看原始错误，关闭后保留当前页，不会自动重试。','保留错误码与诊断入口。无附件时不提示优化图片。')
E('Empty','空状态与轻提示',stack(`<div class="col" style="align-items:center;text-align:center">${ico('Inbox')}<b>还没有保存的摘要</b><small>保存后，可以在这里比较和恢复历史版本。</small>${B('试用保存提示','saved','sm','Save')}</div>`),'空状态说明内容何时出现。已完成且不需要处理的事件使用短暂提示。','空状态垂直间距 12px。轻提示显示约 2.6 秒。','点击按钮查看底部提示，键盘焦点留在原处。','用 role="status" 播报结果。失败或需要操作的消息应保留在页面中。')
P('windows','AppWindow','面板与对话框','让窗口形态、会话绑定和关闭动作各自独立。')
E('Panel','工具面板',stack(`<div class="box col" data-panel><div class="spread"><b class="demo-title">模型参数</b><div class="pair">${I('Pin','固定到当前会话','bind','sm','aria-pressed="true"') }${I('AppWindow','移入对话框','float','sm') }${I('X','关闭面板','hide','sm')}</div></div><small data-bind>专属 · 周报整理</small>${line}${slider('温度',0,2,.05,.7)}</div>${B('重新打开面板','show','','PanelRight','hidden')}`),'标题只出现一次，绑定对象另起一行。切换容器时保留同一个面板的编辑状态。','内边距 16px，标题 16 / 600，关闭键始终可见。','拖动滑块后点窗口图标移入对话框，再关闭并检查原值。图钉单独切换绑定。','示例移动原有 DOM。原生子窗口还需交接状态并处理打开失败，网页未模拟系统置顶。')
E('Dialog','确认与编辑',variants([[B('编辑记忆','memory','','BookOpen'),'可编辑对话框'],[B('卸载模型','unload','','Power'),'操作确认']]),'记忆编辑使用 L2 非模态浮窗，卸载确认只阻止所属区域的操作。','对话框宽 460px 以内，内容边距 20px，标题 18 / 600。','Tab 可到其他区域，Esc 只关闭当前操作。记忆只保存在本页样例中。','记忆使用非模态浮窗，卸载用局部遮罩。默认聚焦取消，不拦截其他窗格。')
group='万象坞组件'
P('chat','MessageSquare','会话与输入','让模型名称、常用工具和输入草稿在不同宽度下保持可用。')
const labeled=(i,t,a,c='minor')=>B('<span class="word">'+t+'</span>',a,'flat labeled sm '+c,i,'title="'+t+'" aria-label="'+t+'"')
E('SessionBar','会话顶部栏',`<div class="chatbar"><div class="pair">${I('PanelLeft','会话记录','press','sm tiny','aria-pressed="false"')}${labeled('ListTree','轨迹','goto:Trace')}${labeled('Gauge','上下文','goto:ContextPanel')}${labeled('Wrench','工具','goto:Tools')}${labeled('BookOpen','记忆','memory')}${I('Ellipsis','更多工具','more','compact sm')}</div>${B('<span class="dot ok"></span><b class="cut">Qwen4 35B Basalt</b>'+ico('ChevronDown'),'model','center','','title="Qwen4 35B Basalt"')}<div class="tail">${labeled('Power','卸载','unload','tiny power')}${I('Pencil','重命名','rename','sm minor')}${I('SlidersHorizontal','参数','param','sm')}</div></div>`,'模型名文字对齐当前窗格中线。工具放在左侧，加载动作与模型名分开。','宽窗保留文字，紧凑窗格显示图标。模型名 13 / 600，选择框最大 412 × 34px，状态点 7px。','点右上角展开图标切换通栏预览。调整窗口宽度可观察收缩，点击工具进入相应示例。','使用容器宽度，左右区域等宽。宽度不足时依次改用图标、更多和名称省略。')
E('Composer','消息输入区',`<div class="col" data-compose><div class="box type" data-sent hidden></div><div class="composer"><textarea aria-label="输入消息" class="type" placeholder="输入消息，试试换行…" rows="2"></textarea><div class="spread"><div class="row">${I('Plus','添加示例附件','attach')}${B('Agent '+ico('ChevronDown'),'mode','flat','Bot')}</div>${B('','send','primary send','ArrowUp','aria-label="发送示例消息" disabled')}</div><small data-file hidden>已附加示例文件 · notes.md</small></div><small>Enter 预览发送 · Shift + Enter 换行</small>${telemetry()}</div>`,'正文是主要阅读区域。附件和模式贴近输入区，主要发送动作固定在右侧。','输入 16px / 1.7，内边距 12px，圆角 14px，发送键 32px。','键入消息或附加示例文件后可以本地回显。模式菜单向上展开，下方三个指标均可预览和停靠。','处理输入法组合事件。真实运行中需分清停止、排队和插话。本例不读取文件、不发送请求。')
E('Latest','回到最新',stack(`<div class="miniFeed" tabindex="0">${Array.from({length:8},(_,n)=>'<p class="type">第 '+(n+1)+' 条 · '+(n===7?'已完成字幕校对。':'正在核对第 '+(n+1)+' 组时间码。')+'</p>').join('')}</div><div class="returnRow">${I('ArrowDown','回到最新','latest')}</div><div class="box muted">输入消息…</div>`),'阅读历史时，保留当前滚动位置。','圆形下箭头，距输入框 16px，沿用主题面板边框。','单击跳到末尾，向上滚动后再次显示。','以会话为单位跟踪滚动位置。输入框高度变化时重算底部偏移，不抢输入焦点。')
E('Message','回答与文件变更',box(`<div class="pair"><span class="accent">${ico('Bot')}</span><b>Qwen4 35B Basalt</b><small>示例回答</small></div><p class="type">我先检查工具栏样式。</p><div class="processLine">${ico('ChevronRight')}已思考 1.6 秒</div><div class="processLine">${ico('Check')}读取文件 · toolbar.css</div><p class="type">已调整侧栏间距，保留了你上次选择的窗口布局。</p><details><summary>${ico('ChevronRight')} 1 个文件 <span class="ok">+1</span><span class="error">−1</span></summary><pre class="log">toolbar.css\n<span class="error">- gap: 4px;</span>\n<span class="ok">+ gap: 8px;</span></pre></details>`),'文件变更跟在产生它的那一条回答末尾，正文和工具过程可以独立阅读。','中途说明与最终答复 16 / 27.2px，思考和工具 13 / 20px，同一辅助色。文件行约 37px。','展开文件摘要查看增删行，再次点击收回。','行首附加加减号，避免单靠色彩区分。只列出本轮有证据的文件变更。')
P('models','Boxes','模型与资源','明确显示模型身份、实际运行实例和设备占用。')
E('ModelPicker','模型选择器',stack(`<div class="spread">当前模型 ${B('Qwen4 35B Basalt','model','','ChevronDown','data-modelname')}</div><small>仅在本页切换示例，不会加载或卸载模型。</small>`),'选择模型和加载实例是两件事。保留能区分版本、参数规模的名称。','选择器宽 680px，窄窗按组换行。展示来源、参数量、格式、引擎、大小、能力、适用模态、最近使用和运行实例。','按名称、别名或能力检索，试用排序、置顶和右键菜单。模型登记和加载只作说明。','真实接入用稳定的模型 ID，模型重名时显示来源，不自动降级。')
E('ResourceMeter','设备资源',box(`<div class="spread"><b class="pair">${ico('Cpu')} GPU 0</b>${T('模拟快照','sub')}</div><div class="spread">显存占用<span class="mono">18.0 / 24.0 GB</span></div>${bar(75)}<div class="spread">计算负载<span class="mono">42%</span></div>${bar(42,'ok')}<details><summary>${ico('ChevronRight')}实例明细</summary><small>实例 01 · 12 GB　实例 02 · 6 GB</small></details>`),'分开表达显存和计算负载，使用相同单位比较已用量与容量。','条形高度 6px，数值 13px 等宽，标签和数值两端对齐。','展开查看两个样例实例的占用。数字均为固定样本。','缺少遥测显示未知。生产数据需区分硬件总量、进程、实例与预约。')

P('contexts','Gauge','上下文与统计','把最近请求与下次设置分开。小卡片供快速查看，编辑操作集中到管理器。')
E('ContextPeek','会话统计、Token 与上下文',metricDemo(),'三个入口使用相同的预览卡，分别回答用了多久、累计用了多少、单次请求占多少空间。','卡片 352px，数字等宽对齐。模型与工具用时分列，缓存未上报时显示未知。','点击任一指标切换，再点收起。停靠键打开对应统计详情或定位下方的上下文管理。','预览只读，累计统计与最近请求分别取数。计算命中率时只使用可核对的输入范围。')
E('ContextPanel','上下文管理',stack(box(`<div class="spread"><b class="demo-title">上下文管理</b><small>专属 · 周报整理</small></div>${line}<div class="spread"><span>最近一次请求 · 估算</span><b>63%</b></div><div class="partBar" aria-hidden="true"><i style="flex:768;background:var(--accent)"></i><i style="flex:256;background:var(--warn)"></i><i style="flex:3072;background:var(--ok)"></i><i style="flex:1024;background:var(--muted)"></i><i style="flex:3072;background:var(--edge)"></i></div><div class="spread"><b>5,120 / 8,192</b><small>剩余 3,072 · 引擎声明</small></div><small>系统 768　工具 256　历史与当前 3,072　输出预留 1,024</small>${line}<b>下次发送设置</b>${seg(['关闭','基础','智能','自定义'],2,'policy')}<label class="pair" data-custom hidden><input type="checkbox" checked>优先压缩较早轮次</label><div class="spread"><small data-limit>手动上限 · 未设置</small>${B('修改预算','budget','sm','SlidersHorizontal')}</div><details><summary>${ico('ChevronRight')}历史与摘要</summary><small>已保存 1 个版本 · 最近请求未采用</small></details>`)),'上半区展示最近请求，下半区修改下次策略。即使修改上限，原请求的估算仍然不变。','水平分段条按同一请求计算，包含输出预留。超限时条形封顶，文字保留实际比例。','选择自定义查看子项，调整预算后比较两组数字，展开查看摘要采用状态。','真实面板按会话复用。手动预算不能扩大引擎窗口。容量未知时显示未知。')
P('agent','ListTree','Agent 与工具','保留过程的可追溯性，把选择权留给用户。')
const permissions=[['Eye','仅可查看'],['FolderLock','工作区内修改'],['ShieldAlert','完全权限']]
E('Permission','会话权限',stack(`<div class="row">${B(ico('ShieldAlert')+'完全权限'+ico('ChevronDown'),'permission','flat sm','','data-choice="2" aria-expanded="false"')}</div><small>示例会话 · 仅模拟权限切换</small>`),'用盾牌感叹号标记完全权限。当前选择另有勾选，图标和文字同时保留。','紧凑菜单，图标等宽左对齐，入口用警示色，菜单保留当前项高亮。','打开后用方向键选择，Enter 确认，Esc 关闭。','正式接入要区分预设、会话实际权限和单次批准。自定义项沿用产品的权限编辑器。')
E('Trace','执行轨迹',box(`<input type="search" class="field" data-trace placeholder="搜索轨迹" aria-label="搜索轨迹"><details open><summary>${ico('ChevronRight')}<b>已完成 · 2 轮 · 4 步</b><small style="margin-left:auto">2.46 s</small></summary>${[['模型','1.30 s','规划读取目录'],['工具','120 ms','列出目录 · docs/'],['工具','80 ms','读取 · DESIGN.md'],['模型','960 ms','整理设计规范']].map(([s,t,c])=>`<details class="traceRow"><summary>${ico('ChevronRight')}<span class="${s==='工具'?'warn':'accent'}">${s}</span><span class="cut grow">${c}</span><small>${t}</small></summary><pre class="log">${c} · 已完成 · ${t}</pre></details>`).join('')}</details>${line}<p>已找到设计规范。</p>`),'步骤与最终答复独立。折叠过程后仍能读到结论，需要核对时逐层展开。','工具行至少 32px，耗时右对齐，技术参数用代码字体。','搜索步骤标题，展开模型调用或读取目录，再收起并重新展开过程，检查子项状态。','按步骤 ID 保留手动展开状态。刷新不能重置用户选择，耗时未知时注明。')
E('Tools','按需工具',box(`<div class="spread"><b class="pair">${ico('Wrench')} 文件写入</b>${T('未加载','sub')}</div><small>仅在当前工作区内，加载后仍须遵守会话权限。</small><div class="spread"><code>write_file</code>${B('加载工具包','tool','sm','Plus')}</div>`),'区分工具包是否已加载、是否有权限、是否已执行。加载操作本身不写文件。','名称 14 / 600，工具标识 13px 等宽，操作按钮高 28px。','点击切换本地加载示例，查看状态和动作名称同步变化。','正式接入需等接口确认。工具未加载和权限拒绝应有不同提示。')
E('Approval','操作审批',note('warn','ShieldCheck','允许修改此文件吗？','本次操作将改写 docs/DESIGN.md 中的一行。仅限当前请求。',`<div class="row">${B('允许一次','approve','primary sm') }${B('拒绝','deny','sm')}</div>`),'明确具体对象、动作与有效范围，避免让用户猜测批准的后果。','选择项并排，均使用明确动词。拒绝与批准同样可达。','点击后显示本次决定，可用样例重置重新选择。不会执行真实工具。','操作确认应绑定请求 ID 和参数。拒绝后停止该动作，不扩大权限或自动重试。')
P('audio','AudioLines','音频与时间线','为配音、转写和音色管理提供统一的时间及轨道信息。')
E('AudioResult','配音结果',box(`<div class="spread"><b>旁白 · 01</b><small>示意波形 · 无声</small></div><div class="pair clipDemo">${I('Play','播放定位示例','clip','sm')}<div class="grow"><div class="wave">${Array.from({length:80},(_,i)=>`<i class="${i<32?'lit':''}" style="height:${8+82*Math.abs(Math.sin(i*.73)*Math.cos(i*.121))}%"></i>`).join('')}<input type="range" aria-label="配音位置（秒）" min="0" max="20" value="8" step=".05" data-time></div><small data-position>00:08.00 / 00:20.00</small></div>${I('ListVideo','送到时间线示例','goto:Timeline','sm')}${I('FolderOpen','查看输出路径示例','samplePath','sm')}</div>`),'已播放部分用强调色。时码、播放和定位保留在同一行。','波形高 30px，步长 0.05 秒。时间线另有较大波形。','点按或拖动波形定位，用方向键微调。播放只模拟时间变化。','桌面从实际音频提取 240 组多声道峰值，解码失败或超限时保留普通进度条。')
E('Timeline','波形定位',box(`<div class="spread"><b class="pair">${ico('AudioLines')}旁白 · 01</b><small>示意波形</small></div><div class="wave">${Array.from({length:80},(_,i)=>`<i class="${i<32?'lit':''}" style="height:${10+75*Math.abs(Math.sin(i*.52)*Math.cos(i*.097))}%"></i>`).join('')}</div><input aria-label="当前位置（秒）" type="range" min="0" max="20" value="8" step=".25" data-time><div class="spread"><code data-position>00:08.00 / 00:20.00</code>${B('回到起点','start','flat sm','SkipBack')}</div>`),'用波形与时间码表达当前位置。已过区域使用强调色，余下区域保持低对比。','波形高度 62px，时间码 13px 等宽。滑块示例步长 0.25 秒。','拖动、按方向键或回到起点。本例仅定位，无声音。','生产环境时间来自媒体时钟，切换轨道后保留各轨状态。示意波形不得作为真实分析结果。')
E('Transcript','转写片段',box(`<div class="spread"><code>00:02.50 – 00:05.75</code>${T('说话人 A','accent')}</div><textarea aria-label="片段文字" class="field">今天，我们来看看新的会话界面。</textarea><div class="spread"><small data-edit>示例片段</small>${B('保存文字','saveedit','sm','Check')}</div>`),'时间、说话人与可校对的文字相邻。编辑内容和原始媒体互不影响。','时间码 13px 等宽，编辑区 14px，最小高度 84px。','修改后查看未保存提示，点击保存只改变当前样例状态。','保持片段 ID 和起止时间。输入法选字时不触发提交，离开真实页面前提示未保存修改。')

const root=document.body,nav=$('#nav'),find=$('#query'),dlg=$('#dlg'),content=$('#content')
const cache=new Map()
let current,theme='深灰',timer,mem='偏好简洁的回答。',seq=0
const media=matchMedia('(prefers-color-scheme:light)')
function toast(t){clearTimeout(timer);$('#toast').textContent=t;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,2600)}
async function copy(s){
 try{await navigator.clipboard.writeText(s);toast('已复制到剪贴板')}catch{openFloat('选择并复制',`<textarea class="field" style="width:100%;height:40vh" readonly>${esc(s)}</textarea>`);dlg.querySelector('textarea').select()}
}
function go(id){if(location.hash==='#'+id)render();else location.hash=id}
function drawer(on){root.classList.toggle('showNav',on);$('#overlay').hidden=!on;$('#drawer').setAttribute('aria-expanded',on)}
function link(p,t=p.title,id=p.id){return `<a href="#${id}" ${p===current?'aria-current="page"':''}>${ico(p.icon)}<span>${t}</span>${id===p.id?`<span class="count">${p.items.length}</span>`:''}</a>`}
function filter(){
 const q=find.value.trim().toLowerCase();let g=''
 nav.innerHTML=q?all.filter(e=>[e.page.title,e.page.group,e.title,e.id,scopeHints[e.id],e.desc,e.spec,e.interaction,e.dev].join(' ').toLowerCase().includes(q)).map(e=>link(e.page,e.title+`<span class="result">${e.page.title}</span>`,e.id)).join('')||'<div class="group">没有匹配项</div>':pages.map(p=>{const h=g===p.group?'':`<div class="group">${p.group}</div>`;g=p.group;return h+link(p)}).join('')
}
function card(e){return `<section class="example" id="${e.id}"><div class="spread exhead"><div class="row"><h2>${e.title}</h2><code>${e.id}</code></div><div class="pair actions">${e.id==='SessionBar'?I('Maximize2','切换通栏预览','stretch','sm','aria-pressed="false"'):''}${I('RotateCcw','重置此示例','reset','sm') }${B('<span>查看代码</span>','source','flat sm','CodeXml','aria-label="查看代码"')}</div></div><div class="sheet"><div class="stage"><div class="preview">${e.html}</div></div>${e.id==="Workbench"?"":`<aside class="notes"><p>${e.desc}</p><dl>${scopeHints[e.id]?`<dt>层级</dt><dd>${scopeHints[e.id]}</dd>`:''}<dt>规格</dt><dd>${e.spec}</dd><dt>交互</dt><dd>${e.interaction}</dd><dt>开发</dt><dd>${e.dev}</dd></dl></aside>`}</div></section>`}
function updateColors(){$$('.swatch').forEach(b=>b.querySelector('small').textContent=getComputedStyle(root).getPropertyValue('--'+b.dataset.key).trim().toUpperCase())}
function render(){
 clearExample()
 if(current)cache.set(current.id,[...content.childNodes])
 const id=location.hash.slice(1),target=all.find(e=>e.id===id)
 current=target?.page||pages.find(p=>p.id===id)||pages.find(p=>p.id==='chat')
 let p=current,next=pages[(pages.indexOf(p)+1)%pages.length]
 document.title=p.title+' · 万象坞组件展示中心'
 $('#crumb').textContent=p.group
 if(cache.has(p.id))content.replaceChildren(...cache.get(p.id))
 else content.innerHTML=`<div class="intro"><div class="spread"><h1 tabindex="-1">${p.title}</h1><span class="muted">${p.items.length} 个示例</span></div><p>${p.desc}</p></div>${p.items.map(card).join('')}<footer class="spread"><small>本地示例数据 · 不连接本地服务</small><a class="btn flat" href="#${next.id}">${next.title} ${ico('ArrowRight')}</a></footer>`
 drawer(false);find.value='';filter();updateColors();window.scrollTo(0,0);hydrate()
 if(target)document.getElementById(id)?.scrollIntoView()

}
function setTheme(t){selectTheme(t)}
media.onchange=()=>setTheme(theme)
function setting(){
 openFloat('显示设置',`<div class="col"><p class="muted">输入本机字体家族名。本页不会下载字体或更改系统设置。</p>
 ${[['ui','界面字体','Noto Sans SC'],['mono','代码字体','Cascadia Mono']].map(([id,title,name])=>`<label class="col fontline">${title}<input class="field" id="${id}" maxlength="80" value="${esc(root.dataset[id]||name)}"></label>`).join('')}
<div class="rule"></div>${prefRows()}
 <small id="fontstatus" aria-live="polite">系统减少动效设置优先。偏好仅在本次打开期间有效。</small></div>
 <div class="row actions">${B('恢复默认','defaults','flat') }${B('应用','apply','primary')}</div>`)
}
async function fonts(){
 const names=[$('#ui').value.trim(),$('#mono').value.trim()],status=$('#fontstatus')
 for(let i=0;i<2;i++){
 const name=names[i]
 try{if(!name||/[\\{};"'()]/.test(name))throw Error();await new FontFace('MHTest'+i,'local("'+name+'")').load()}
 catch{status.textContent='未能识别'+(name||'空白字体名')+'，请核对本机字体名称。';return}
 }
 if(!status.isConnected||!dlg.open)return
 $('#fallback')?.remove();root.dataset.ui=names[0];root.dataset.mono=names[1];root.style.setProperty('--ui','"'+names[0]+'","Noto Sans SC","Source Han Sans SC",system-ui,sans-serif');root.style.setProperty('--mono','"'+names[1]+'","Cascadia Mono",Consolas,var(--ui)');dismissFloat(true);toast('显示设置已应用')
}
function code(e){
 let sample=`<div class="mh">\n${e.html.replaceAll('><','>\n<')}\n</div>`
 openFloat(e.title+' · 示例代码',`<div class="col"><div class="spread">${seg(['HTML','CSS','交互脚本'],0,'src')}${B('复制','copy','sm','Copy')}</div><small>HTML 为初始结构。CSS 和交互脚本为整页参考，脚本依赖展示中心的页面结构及图标，不是独立 SDK。</small><pre class="log src" tabindex="0"></pre></div>`,true)
 dlg.querySelector('pre').textContent=sample;dlg._sample=sample
}
const okcancel=(txt,act)=>`<div class="row actions">${B('取消','close','','','autofocus') }${B(txt,act,'primary')}</div>`
function budget(b){
 quick(b,'下次发送预算',`<label class="col">手动上限 · tokens<input class="field" id="budgetval" type="number" min="256" max="8192" value="${$('[data-limit]')?.dataset.value||8192}"><small>示例引擎窗口为 8,192。调整预算不会扩大实际窗口，也不会自动重发。</small></label>${okcancel('应用到示例','setbudget')}`)
}
$('#sidebar').insertAdjacentHTML('afterbegin',`<div class="brand"><a class="pair grow" href="#chat"><img src="${logo}" alt=""><strong>ModuHelm</strong></a><small>v0.4.4</small><button class="btn icon sm" data-do="hideNav" id="closeNav" aria-label="关闭目录">${ico('X')}</button></div>`)
$('#bottom').innerHTML=B('关于与许可','about','flat sm','CircleHelp')
$('#top').innerHTML=`<div class="pair crumb"><button class="btn icon" id="drawer" data-do="drawer" aria-label="打开导航">${ico('Menu')}</button><b>组件展示中心</b><span class="pair trail">${ico('ChevronRight')}<span class="muted" id="crumb"></span></span></div><div class="pair tools"><div id="themes">${themePicker()}</div><i class="divide"></i>${B('<span class="desktop">显示设置</span>','settings','flat','Settings2','aria-label="显示设置"')}</div>`

let restorePanel
/* interaction */
function selectButton(b){for(const sib of b.parentElement.querySelectorAll('[aria-pressed]'))sib.setAttribute('aria-pressed',sib===b)}
function updateSend(c){c.querySelector('[data-do=send]').disabled=!c.querySelector('textarea').value.trim()&&c.querySelector('[data-file]').hidden}
document.addEventListener('scroll',({target:t})=>{
 if(t.matches?.('.miniFeed'))t.nextElementSibling.style.visibility=t.scrollHeight-t.clientHeight-t.scrollTop<2?'hidden':'visible'
},true)
document.addEventListener('input',({target:t})=>{
 if(t.matches('[data-trace]'))t.closest('.preview').querySelectorAll('.traceRow').forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(t.value.trim().toLowerCase()))
})
function seek(input){
 const p=input.closest('.preview'),v=+input.value
 p.querySelectorAll('.wave i').forEach((s,i)=>s.classList.toggle('lit',i<v*4))
 p.querySelector('[data-position]').textContent='00:'+v.toFixed(2).padStart(5,'0')+' / 00:20.00'
}
function sliderInput(t,final){
 const s=t.closest('[data-slider]'),r=s.querySelector('[type=range]'),n=s.querySelector('[type=number]')
 if(t===n){if(!final&&!n.validity.valid||!final&&!n.value)return;if(n.value!=='')r.value=n.value}
 n.value=r.value
}
document.addEventListener('input',e=>{
 const t=e.target
 if(t===find){filter();nav.scrollTop=0}
 if(t.closest('[data-slider]'))sliderInput(t,false)
 if(t.hasAttribute('data-time'))seek(t)
 if(t.hasAttribute('data-work'))$('[data-workinfo]').textContent=t.selectedIndex===2?'创建会话时再选择工作区。':'新会话使用'+t.value+'。'
 if(t.hasAttribute('data-namefield')&&!e.isComposing){
 const valid=!!t.value.trim();t.setAttribute('aria-invalid',!valid);$('#nameHelp').classList.toggle('error',!valid);$('#nameHelp').textContent=valid?t.value.length+' / 32 · 仅在当前示例中编辑':'请填写会话名称。'}
 if(t.closest('[data-compose]'))updateSend(t.closest('[data-compose]'))
 if(t.closest('#Transcript'))$('[data-edit]').textContent='尚未保存'
})
document.addEventListener('focusout',e=>{if(e.target.closest('[data-slider]'))sliderInput(e.target,true)})
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return
 const t=e.target
 if(!exit.open&&e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();drawer(innerWidth<=1020);find.focus();find.select()}
 if(t===find&&e.key==='Enter')nav.querySelector('a')?.click()
 if(t.closest('[data-compose]')&&t.tagName==='TEXTAREA'&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('[data-do=send]').click()}
 if((t.closest('.strip')||t.closest('.segment')||t.closest('[data-menu]'))&&e.key.startsWith('Arrow')){
 e.preventDefault();const ls=[...t.parentElement.querySelectorAll('button')],i=ls.indexOf(t)
 ls[(i+ls.length+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1))%ls.length].focus()
 }
 if(e.key==='Escape'&&!dlg.open){
 if(t===find&&find.value){find.value='';filter();return}
 if(root.classList.contains('showNav')){drawer(false);$('#drawer').focus();return}
 const opened=$('.metricDemo .metricCard');if(opened){metricClose(opened);return}
 const menu=$('[data-do=menu][aria-expanded=true]');if(menu){menu.click();menu.focus()}
 }
})
document.addEventListener('click',e=>{
 const a=e.target.closest('a[href^="#"]')
 if(a){e.preventDefault();drawer(false);go(a.hash.slice(1));return}
 const b=e.target.closest('[data-do]');if(!b)return
 const act=b.dataset.do,ex=b.closest('.example'),item=all.find(e=>e.id===ex?.id),p=ex?.querySelector('.preview'),c=b.closest('[data-compose]')
 if(componentAction(act,b))return
 if(act.startsWith('goto:')){closeQuick();go(act.slice(5));return}
 if(handlePattern(act,b))return
 switch(act){
 case 'drawer':drawer(true);find.focus();break
 case 'hideNav':drawer(false);break
 case 'find':drawer(innerWidth<=1020);find.focus();break
 case 'permission':{
  const items=permissions.map(([icon,name],i)=>B('<span>'+name+'</span>'+(+b.dataset.choice===i?ico('Check'):''),'setPermission','flat',icon,'data-choice="'+i+'" aria-pressed="'+(+b.dataset.choice===i)+'"')).join('')
  quick(b,'会话权限','<div class="compactList">'+items+'</div>','commands')
  bubble.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});break}
 case 'setPermission':{
  const el=anchor,[icon,name]=permissions[b.dataset.choice]
  el.dataset.choice=b.dataset.choice;el.innerHTML=ico(icon)+name+ico('ChevronDown')
  closeQuick(true);break}
 case 'latest':{const feed=p.querySelector('.miniFeed');feed.scrollTop=feed.scrollHeight;feed.focus({preventScroll:true});break}
 case 'samplePath':quick(b,'输出路径示例','<code>output/voice.wav</code>');break
 case 'clip':{
  const slider=p.querySelector('[data-time]')
  const stop=()=>{clearInterval(b.timer);b.timer=null;b.innerHTML=ico('Play');b.setAttribute('aria-label',b.title='播放定位示例')}
  if(b.timer){stop();break}
  if(+slider.value>=20)slider.value=0
  b.innerHTML=ico('Pause');b.setAttribute('aria-label',b.title='暂停定位示例')
  b.timer=setInterval(()=>{if(!b.isConnected)return stop();slider.stepUp();seek(slider);if(+slider.value>=20)stop()},50);break}
 case 'about':openFloat('ModuHelm · 组件展示中心',`<div class="col"><b>开发者组件中心 v0.4.4 · ${pages.length} 组 / ${all.length} 个示例</b><p>每项提供规格、交互说明和示例代码。示例均为本地模拟，切换分类保留草稿，不连接模型、数据库或文件服务。</p><p>使用本机 Noto Sans SC 与 Cascadia Mono，缺少时由浏览器回退。可在显示设置中指定本机字体。本页不携带字库。</p><small>ModuHelm 标志来自项目资源。图标使用 Lucide 0.540.0。</small><details><summary>${ico('ChevronRight')}Lucide 许可</summary><pre class="log">${esc(license)}</pre></details></div>`);break
 case 'settings':setting();break
 case 'defaults':$('#ui').value='Noto Sans SC';$('#mono').value='Cascadia Mono';root.classList.remove('no-motion','dense');zoom=100;content.style.zoom=1;setTheme('深灰');break
 case 'apply':fonts();break
 case 'source':code(item);break
 case 'src':selectButton(b);dlg.querySelector('pre').textContent=[dlg._sample,$('style').textContent,$('#js').textContent][[...b.parentElement.children].indexOf(b)];break
 case 'copy':copy(b.closest("dialog").querySelector("pre").textContent).then(()=>{if(dlg.querySelector('[data-do=copy]'))b.textContent='已复制'});break
 case 'copy-icon':copy(b.dataset.name);break
 case 'color':copy('--'+b.dataset.key+': '+b.querySelector('small').textContent+';');break
 case 'reset':{if(restorePanel&&['Panel','Workbench'].includes(item.id))dismissFloat();p.parentElement.querySelector('.localMask')?.finish(false,false);if(ex.classList.contains('stretched'))ex.querySelector('[data-do=stretch]').click();ex.querySelector('.attached')?.remove();ex.classList.remove('inspectMenu');p.innerHTML=item.html;updateColors();if(item.id==='Dialog'){if($('#memory'))dismissFloat();mem='偏好简洁的回答。';heldDraft=null}if(item.id==='Workbench')showLevel(4);syncPrefs();toast('已重置此示例');break}
 case 'stretch':b.setAttribute('aria-pressed',ex.classList.toggle('stretched'));break
 case 'press':b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!=='true');break
 case 'switch':{const on=b.getAttribute('aria-checked')!=='true';b.setAttribute('aria-checked',on)
 if(p?.querySelector('[data-switchinfo]')){p.querySelector('[data-switchinfo]').textContent=on?'已开启 · 允许应用以下规则':'已关闭 · 保留之前的规则';p.querySelectorAll('input').forEach(i=>i.disabled=!on)}break}
 case 'select':case 'policy':case 'tab':selectButton(b)
 if(act==='policy')$('[data-custom]').hidden=b.textContent!=='自定义'
 if(act==='tab')$('[data-tab]').textContent=['轨迹 · 已完成 2 步','上下文预算 · 5,120 / 8,192 tokens','工具 · 已加载 5 项','记忆 · 1 条会话记忆'][[...b.parentElement.children].indexOf(b)]
 break
 case 'add':b.insertAdjacentHTML('beforebegin',`<div class="pair" style="gap:1px">${B('新会话 '+(++seq),'session','flat sm')}${I('X','关闭新会话','remove','sm')}</div>`);b.previousElementSibling.firstChild.click();break
 case 'remove':{const active=b.previousElementSibling.getAttribute('aria-pressed')==='true',next=b.parentElement.nextElementSibling?.querySelector('button')||b.parentElement.previousElementSibling?.querySelector('button')
 b.parentElement.remove();if(active)next?.click();(next||$('[data-do=add]')).focus();break}
 case 'session':$$('[data-do=session]').forEach(el=>el.setAttribute('aria-pressed',el===b));break
 case 'menu':{const t=p.querySelector('[data-'+act+']');t.hidden=!t.hidden;b.setAttribute('aria-expanded',!t.hidden);break}
 case 'load':b.disabled=true;b.setAttribute('aria-busy','true');b.innerHTML=ico('LoaderCircle')+'加载中';b.querySelector('svg').classList.add('spin');setTimeout(()=>{b.disabled=false;b.removeAttribute('aria-busy');b.innerHTML=ico('Check')+'已加载';if(b.isConnected)toast('模拟加载完成，可再次试用')},1200);break
 case 'step':{let n=+b.dataset.n||16;n=n===25?1:n+1;b.dataset.n=n;$('[data-progress]').innerHTML=bar(n*4);$('[data-percent]').textContent=n*4+'%';$('[data-state]').textContent=n===25?'25 段已完成':'正在处理第 '+n+' / 25 段';b.textContent=n===25?'重新开始':'模拟下一段';break}
 case 'cancel':toast('已取消示例操作');break
 case 'saved':toast('示例摘要已保存');break
 case 'export':quick(b,'导出预览','<div class="col"><small>示例仅供复制，不写入磁盘。</small><pre class="log">{"session": "周报整理", "mode": "chat"}</pre>'+B('复制','copy')+'</div>');break
 case 'new':case 'rename':{const start=b.closest('#bubble')?anchor:b;closeQuick();inlineName(start,false,act==='new');break}
 case 'delete':case 'unload':confirmAt(b,act);break
 case 'more':quick(b,'更多操作',moreMenu(),'commands');break
 case 'close':if(bubble.contains(b))closeQuick(true);else dismissFloat(true);break
 case 'modelcopy':copy('Qwen4 35B Basalt');break
 case 'param':go('Slider');break
 case 'err':quick(b,'原始错误','<pre class="log">CONTEXT_INPUT_TOO_LONG\n9,216 &gt; 8,192 tokens</pre>');break
 case 'budget':budget(b);break
 case 'setbudget':{const t=$('#budgetval');t.required=true;if(!t.reportValidity())return;const v=$('[data-limit]');if(v){v.dataset.value=t.value;v.textContent='手动上限 · '+Number(t.value).toLocaleString('en-US')}const saved=t.value;closeQuick(true);toast('示例上限已调整为 '+saved+'，未重发');break}
 case 'bind':{const on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',on);$('[data-bind]').textContent=(on?'专属':'跟随')+' · 周报整理';break}
 case 'hide':case 'show':$('[data-panel]').hidden=act==='hide';$('[data-do=show]').hidden=act!=='hide';break
 case 'float':{const panel=$('[data-panel]'),host=panel.parentElement;openFloat('模型参数','<div id="here"></div>');const head=panel.firstElementChild;head.hidden=true;$('#here').append(panel);restorePanel=()=>{host.prepend(panel);head.hidden=false};break}
 case 'memory':openFloat('编辑记忆','<label class="col">当前会话<textarea class="field" id="memory">'+esc(heldDraft??mem)+'</textarea></label>'+okcancel('保存','savemem'));break
 case 'savemem':mem=$('#memory').value;dismissFloat(true);heldDraft=null;toast('已更新本页示例记忆');break
 case 'attach':c.querySelector('[data-file]').hidden=!c.querySelector('[data-file]').hidden;updateSend(c);break
 case 'send':{const output=c.querySelector('[data-sent]'),t=c.querySelector('textarea'),f=c.querySelector('[data-file]');output.textContent=t.value+(f.hidden?'':' · notes.md');output.style.whiteSpace='pre-wrap';output.style.overflowWrap='anywhere';output.hidden=false;t.value='';f.hidden=true;updateSend(c);t.focus();break}
 case 'tool':{let on=b.dataset.on!=='1';b.dataset.on=on?'1':'0';p.querySelector('.tag').outerHTML=T(on?'已加载':'未加载',on?'ok':'sub');b.textContent=on?'移除示例':'加载工具包';break}
 case 'deny':case 'approve':b.parentElement.innerHTML=T(act==='deny'?'已拒绝':'允许一次 · 仅演示',act==='deny'?'sub':'ok');break
 case 'start':{const t=p.querySelector('[data-time]');t.value=0;seek(t);break}
 case 'saveedit':$('[data-edit]').textContent='已在本例中保存';break
 }
})
window.addEventListener('hashchange',render)
window.addEventListener('resize',()=>{if(innerWidth>1020)drawer(false)})
setTheme('深灰');render()


Promise.all(['Noto Sans SC','Cascadia Mono'].map(async(name,i)=>{
 try {await new FontFace('ModuHelmLocal'+i,'local("'+name+'")').load();return null}
 catch{return name}
})).then(names=>{
 const missing=names.filter(Boolean)
 if(missing.length&&!root.dataset.ui)$('#top').insertAdjacentHTML('afterend',`<div id="fallback" class="notice warn" role="status">未检测到 ${missing.join('、')}。正在使用替代字体，可在显示设置中更换。</div>`)
})

// ModuHelm v0.5.0 Plugin Host UI v2.1:
// Declarative UI Slots & Takeover, Multi-Session Instance Binding, Isolated Detached Native Panels,
// Redacted Per-Instance Host Env, UI Kit Appearance Sync, Workspace Privacy Grants,
// Plugin Catalog / Mirror / Network Install, Declarative Settings, Safe README & Runtime Diagnostics.
const CATALOG_SOURCE_PREF_KEY = 'ModuHelm-catalog-source'
function readSavedCatalogSource() {
 try { return localStorage.getItem(CATALOG_SOURCE_PREF_KEY) || '' } catch { return '' }
}
function writeSavedCatalogSource(id) {
 try { if (id) localStorage.setItem(CATALOG_SOURCE_PREF_KEY, id) } catch {}
}
let catalogSourceUserChosen = false

const pluginState = {
 list: [],
 adapters: [],
 safeMode: false,
 caps: null,
 slots: [],
 takeover: { 'session.context': null },
 view: 'installed',        // installed | market
 filter: 'all',
 query: '',
 selected: '',
 detailTab: 'settings',    // settings | slots | readme | perms | updates
 loading: false,
 catalogSources: { selected: readSavedCatalogSource() || 'official', sources: {} },
 catalog: null,            // { sourceId, registryUrl, offline, code, message, plugins }
 catalogLoading: false,
 previewingIds: new Set(),
 lastSeq: jobSnapshot.cursor||'',
 sseAbort: null,
 sseTimer: 0,
 happyUntil: 0,
 envDebounce: 0,
 appearanceSig: '',
 detailCache: new Map(),    // id -> { digest, markdown, path, error }
 settingsCache: new Map(),  // id -> { instanceId, values }
 workspacePerms: new Map(), // id -> { sessionId, workspace, permissions, error }
 updateCache: new Map(),    // id -> updateCheck result
 logsCache: new Map(),      // id -> { logs, errors }
 readmeBlobs: [],           // active object URLs to revoke on rerender/close
}

// Private host-only maps: `instance` tokens NEVER leak to child frames, DOM attributes, URLs or logs.
const pluginFrames = new Map()         // Window -> { instance, pluginId, instanceId, digest, pendingActivation, assetUrl, target, binding, sessionId, el, panelId, viewState }
const appWidgets = new Map()           // pluginId -> { pluginId, instance, instanceId, digest, epoch, el, frame, dispose, drag }
const pendingAppWidgets = new Map()    // pluginId -> Promise (dedup concurrent opens)
const dockPlugins = new Map()          // panelId -> { pluginId, instanceId, instance, digest, epoch, binding, sessionId, title, source, frame, dispose }
const pendingDockPanels = new Map()    // panelId -> Promise (dedup concurrent opens)
const detachedPluginPanels = new Map() // panelId -> { pluginId, instanceId, digest, epoch, label, binding, sessionId, title, source, reattaching }
const pendingDetachResolvers = new Map() // Window -> (state) => void
let pluginListSeq = 0, catalogSeq = 0, catalogSourcesSeq = 0
const pluginStateByteEncoder = new TextEncoder()

// S2-07: Active plugin security identity is strictly (id, digest, epoch).
// Ordinary metadata `revision` bumps MUST NEVER invalidate active plugin panels.
function pluginSecurityIdentityChanged(inst, row) {
 if (!row || !row.available) return true
 if (inst?.pluginId && row.id && inst.pluginId !== row.id) return true
 if (inst?.digest && row.digest && inst.digest !== row.digest) return true
 if (inst?.epoch != null && row.epoch != null && inst.epoch !== row.epoch) return true
 return false
}

const mhSlots = {
 commands: new Map(),
 registerCommand(name, meta) {
  const key = String(name || '').toLowerCase().replace(/^\/+/, '')
  this.commands.set(key, meta)
  return () => { if (this.commands.get(key) === meta) this.commands.delete(key) }
 },
}

const WORKSPACE_PERMS = new Set(['statistics.workspace.read', 'sessions.metadata.read'])

const PERM_LABELS = {
 'data.read': ['读取插件数据', '读取该插件独立目录中的持久化键值对'],
 'data.write': ['写入插件数据', '向该插件独立目录保存偏好与状态（上限 64 KiB）'],
 'widget.desktop': ['独立桌面挂件窗口', '允许宿主为该插件打开受控的独立原生桌面挂件窗口'],
 'tools.execute': ['执行外部工具', '在受限子进程中按 JSON-RPC / MCP 协议运行工具入口'],
 'statistics.workspace.read': ['读取当前工作区聚合统计', '读取授权工作区的 7 天用量趋势与近 4 周活跃度热力图（纯数值，不含聊天正文）'],
 'sessions.metadata.read': ['读取当前工作区跨会话概览', '读取授权工作区的受限会话卡片（经掩码的标题、模型、轮次与 Token，不含聊天正文）'],
}
function describePerm(p) {
 if (PERM_LABELS[p]) return PERM_LABELS[p]
 if (String(p).startsWith('credentials.probe@')) {
  return ['探测云端连接状态', '仅代理检测指定提供商可用性（不返回 API 密钥或正文）· ' + p.slice('credentials.probe@'.length)]
 }
 return [p, '插件声明权限']
}
const SOURCE_LABELS = {
 builtin: '内置',
 official: '官方',
 experimental: '实验性',
 thirdParty: '第三方',
 development: '本地开发',
}
const ORIGIN_LABELS = {
 registry: '插件索引源',
 official: '官方源',
 github: 'GitHub 源',
 url: 'HTTPS 直链源',
 local: '本地导入',
 'local-dev': '本地开发目录',
}
const LOCATION_LABELS = {
 'new-menu': '顶部「+ 新建」菜单',
 'session-toolbar': '会话顶栏工具条',
 topbar: '全局顶部栏（扩展入口）',
 statusbar: '底部状态栏（扩展入口）',
 command: '命令面板 (Ctrl+Shift+P) / 斜杠命令',
}
const CATALOG_SOURCE_NAMES = {
 official: 'GitHub 官方源',
 mirror: '中国大陆镜像源 (jsDelivr)',
}
function catalogSourceLabel(id) {
 return CATALOG_SOURCE_NAMES[id] || ('自定义源 · ' + id)
}

function revokeReadmeBlobs() {
 while (pluginState.readmeBlobs.length) {
  try { URL.revokeObjectURL(pluginState.readmeBlobs.pop()) } catch {}
 }
}

function formatStructuredErrorsHTML(err) {
 const list = Array.isArray(err?.errors) ? err.errors : []
 if (!list.length) return `<div class="extErrBox"><b>校验失败</b><p>${esc(err?.message || String(err))}</p></div>`
 return `<div class="extErrBox"><b>发现 ${list.length} 项结构化诊断</b><div class="extErrList">${list.map(d => `
  <div class="extErrItem">
   <div class="row wrap"><span class="chip warn">${esc(d.code || 'ERROR')}</span><code>${esc(d.path || '$')}</code></div>
   ${d.expected || d.actual ? `<small>期望：<code>${esc(d.expected || '—')}</code> · 实际：<code>${esc(d.actual || '—')}</code></small>` : ''}
   ${Array.isArray(d.allowed) && d.allowed.length ? `<small>允许：<code>${esc(d.allowed.join(', '))}</code></small>` : ''}
   ${d.hint ? `<small class="muted">${esc(d.hint)}</small>` : ''}
  </div>`).join('')}</div></div>`
}

function currentThemeId() {
 const t = document.documentElement.dataset.theme || document.body.dataset.theme || ''
 if (['深灰', '云白', '暖砂', '松林', '雾蓝', '高对比'].includes(t)) return t
 return S.ui?.theme === '跟随系统' ? (systemDark.matches ? '深灰' : '云白') : (S.ui?.theme || '深灰')
}

function pluginFonts() {
 const cs=getComputedStyle(document.documentElement)
 return {'--mh-font-sans':cs.getPropertyValue('--ui').trim(),'--mh-font-mono':cs.getPropertyValue('--mono').trim()}
}

function currentThemeVars() {
 const cs = getComputedStyle(document.documentElement)
 const pick = (k, fb) => cs.getPropertyValue(k).trim() || fb
 return {
  ...pluginFonts(),
  '--mh-bg': pick('--bg', '#12151c'),
  '--mh-surface': pick('--panel', '#181c26'),
  '--mh-card': pick('--surface', '#1d2230'),
  '--mh-border': pick('--line', 'rgba(255,255,255,.1)'),
  '--mh-text': pick('--ink', '#edf1f7'),
  '--mh-muted': pick('--muted', '#9aa4b8'),
  '--mh-accent': pick('--blue', '#6ea8ff'),
 }
}

function syncPluginAppearance(force = false) {
 if (nativeChild) return
 const themeId = currentThemeId()
 const reducedMotion = document.body.classList.contains('still')
 const fonts = pluginFonts()
 const sig = JSON.stringify([themeId,reducedMotion,fonts])
 if (!force && sig === pluginState.appearanceSig) return
 pluginState.appearanceSig = sig
 api('plugins', { action: 'appearance.set', themeId, reducedMotion, fonts }).catch(() => {})
 pushAllPluginEnvs(false)
}

// Strictly redacted L0 host telemetry: NO sessionTitle, NO real sessionId, NO model name,
// NO hardware model name, NO cross-session list, NO raw commands/paths/tool names.
function buildRedactedL0Overlay() {
 const activeJobs = jobs.filter(isActive).length
 const activeRuns = typeof harnessRuns !== 'undefined'
  ? (harnessRuns instanceof Map ? [...harnessRuns.values()] : Object.values(harnessRuns || {})).filter(x => x && ['running', 'waiting_approval', 'queued'].includes(x.state))
  : []
 const waitingApproval = activeRuns.some(x => x.state === 'waiting_approval')
 const recentFailed = jobs.some(j => j.state === 'failed' && Date.now() - (j.ended || j.created || 0) < 25000)
 let phase = 'idle'
 if (waitingApproval) phase = 'approval'
 else if (activeJobs > 0 || activeRuns.length > 0) phase = 'working'
 else if (recentFailed) phase = 'confused'
 else if (Date.now() < pluginState.happyUntil) phase = 'happy'

 const h = hardware()
 const g0 = h.gpus[0]
 const gpuPct = g0 && g0.total ? Math.round((g0.used / g0.total) * 100) : null
 const gpuText = g0 ? `${g0.used.toFixed(1)}/${g0.total.toFixed(1)}G` : '未知'
 const ramTotalMb = hw.system?.total || 0
 const ramUsedMb = Math.round(h.ram * 1024)
 const ramTotalGb = ramTotalMb ? +(ramTotalMb / 1024).toFixed(1) : null
 const ramPct = ramTotalMb ? Math.round((ramUsedMb / ramTotalMb) * 100) : null
 const ramText = `${h.ram.toFixed(1)}/${ramTotalGb != null ? ramTotalGb.toFixed(1) : '—'}G`
 const cpu0 = h.cpus[0]
 const cpuPct = cpu0 && cpu0.usage != null ? Math.round(cpu0.usage) : null
 const cpuText = cpuPct != null ? `${cpuPct}%` : '—'

 const r = cur()
 const ultra = !!(r && services[r.model]?.cloud && String(r.effort || services[r.model]?.effort || '').toLowerCase() === 'ultra')
 const themeId = currentThemeId()
 const reducedMotion = document.body.classList.contains('still')
 return {
  theme: currentThemeVars(),
  reducedMotion,
  appearance: {
   fonts: pluginFonts(),
   themeId,
   colorScheme: ['云白', '暖砂'].includes(themeId) ? 'light' : 'dark',
   reducedMotion,
   highContrast: themeId === '高对比',
  },
  status: { phase, activeJobs: activeJobs + activeRuns.length, ultra },
  hardware: {
   gpuText,
   ramText,
   cpuText,
   gpu: g0 ? {
    usedGb: +g0.used.toFixed(2),
    totalGb: +g0.total.toFixed(2),
    percent: gpuPct,
    util: g0.usage ?? null,
    temp: g0.temp ?? null,
   } : null,
   ram: {
    usedGb: +h.ram.toFixed(2),
    totalGb: ramTotalGb,
    percent: ramPct,
   },
   cpu: { percent: cpuPct },
  },
 }
}

async function pushPluginInstanceEnv(win, entry, includeStatsSignal = false) {
 if (!win || !entry || pluginFrames.get(win) !== entry) return
 const overlay = buildRedactedL0Overlay()
 try {
  const env = await api('plugins', { action: 'env.get', id: entry.pluginId, instance: entry.instance })
  if (pluginFrames.get(win) !== entry) return
  const payload = {
   type: 'mh:host-env',
   ...overlay,
   ...(env && typeof env === 'object' ? { appearance: { ...(env.appearance || {}), ...overlay.appearance }, context: env.context ?? null } : {}),
  }
  win.postMessage(payload, '*')
  if (includeStatsSignal) {
   win.postMessage({ type: 'mh:statistics-changed' }, '*')
  }
 } catch {
  if (pluginFrames.get(win) !== entry) return
  try { win.postMessage({ type: 'mh:host-env', ...overlay }, '*') } catch {}
 }
}

function pushAllPluginEnvs(includeStatsSignal = false) {
 if (!pluginFrames.size) return
 for (const [win, entry] of pluginFrames.entries()) {
  pushPluginInstanceEnv(win, entry, includeStatsSignal)
 }
}

function schedulePluginEnvPush(includeStatsSignal = false) {
 clearTimeout(pluginState.envDebounce)
 pluginState.envDebounce = setTimeout(() => pushAllPluginEnvs(includeStatsSignal), 180)
}

function notifyPluginSettingsChanged(pluginId) {
 for (const [win, entry] of pluginFrames.entries()) {
  if (!pluginId || entry.pluginId === pluginId) {
   try { win.postMessage({ type: 'mh:settings-changed', pluginId }, '*') } catch {}
  }
 }
}

// Single global scoped postMessage router for all sandboxed plugin iframes.
window.addEventListener('message', async (e) => {
 const entry = pluginFrames.get(e.source)
 if (!entry || e.origin !== 'null') return
 const msg = e.data || {}
 if (!msg || typeof msg !== 'object') return

 // Detach view-state handshake (bounded <= 32 KiB UTF-8 JSON)
 if (msg.type === 'mh:save-view-state') {
  const resolve = pendingDetachResolvers.get(e.source)
  let safeState = null
  try {
   const raw = JSON.stringify(msg.state ?? null)
   if (raw && pluginStateByteEncoder.encode(raw).length <= 32768) safeState = JSON.parse(raw)
  } catch {}
  entry.viewState = safeState
  if (resolve) {
   pendingDetachResolvers.delete(e.source)
   resolve(safeState)
  }
  return
 }

 // Host-mediated safe UI messages (non-Bridge)
 if(msg.type==='mh:activation'&&typeof msg.ok==='boolean'){
  if(entry.pendingActivation)entry.finishActivation(msg.ok)
  return
 }
 if (msg.type === 'mh:plugin-error') {
  const lvl = msg.level === 'info' ? 'info' : 'error'
  const text = String(msg.message || '').slice(0, 1000)
  api('plugins', { action: 'report', id: entry.pluginId, instance: entry.instance, level: lvl, message: text }).catch(() => {})
  if(lvl==='error'&&entry.pendingActivation)entry.finishActivation(false)
  return
 }
 // Plugin may ask host to open Extensions Center's Permissions tab so user can review & explicitly authorize workspace stats.
 if (msg.type === 'mh:open-permissions') {
  pluginState.view = 'installed'
  pluginState.selected = entry.pluginId
  pluginState.detailTab = 'perms'
  pluginState.workspacePerms.delete(entry.pluginId)
  openExtensionsCenter()
  return
 }
 if (msg.type === 'mh:widget-resize' && entry.target === 'app') {
  const w = appWidgets.get(entry.pluginId)
  if (w?.el) {
   const width = Math.max(200, Math.min(720, Number(msg.width) || 360))
   const height = Math.max(200, Math.min(720, Number(msg.height) || 380))
   w.el.style.width = width + 'px'
   w.el.style.height = height + 'px'
   layoutWidget(w)
  }
  return
 }
 if (msg.type === 'mh:widget-drag' && entry.target === 'app') {
  handleMascotWidgetDrag(entry.pluginId, msg)
  return
 }
 if (msg.type === 'mh:widget-action' && entry.target === 'app') {
  if (msg.action === 'desktop') openPluginDesktopWidget(entry.pluginId).catch(reportError)
  else if (msg.action === 'close') closePluginAppWidget(entry.pluginId).catch(reportError)
  return
 }

 // Scoped Bridge RPC (strictly routed to /api/bridge — NEVER to management routes!)
 const { id, method, params = {} } = msg
 if (typeof id !== 'string' || typeof method !== 'string') return
 if (!method.startsWith('mh.')) {
  if (pluginFrames.get(e.source) === entry) {
   e.source.postMessage({ id, error: { code: 'METHOD_NOT_ALLOWED', message: '桥接方法必须以 mh. 开头' } }, '*')
  }
  return
 }
 try {
  const res = await fetch('/api/bridge', {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ schemaVersion: 1, instance: entry.instance, method, params }),
  })
  const payload = await res.json().catch(() => ({ error: { code: 'BRIDGE_ERROR', message: res.statusText } }))
  if (pluginFrames.get(e.source) === entry) {
   e.source.postMessage({ id, ...payload }, '*')
  }
 } catch (err) {
  if (pluginFrames.get(e.source) === entry) {
   e.source.postMessage({ id, error: { code: 'BRIDGE_ERROR', message: String(err.message || err) } }, '*')
  }
 }
})

// ===== Mascot Direct Drag & Edge Snap =====
// Ratios span the available travel, excluding the widget and reserved bars.
const widgetRatio = n => Math.min(1,Math.max(0,Number.isFinite(n)?n:1))
function widgetArea(el) {
 const {width,height}=el.getBoundingClientRect()
 return {x:Math.max(0,innerWidth-width-12),y:Math.max(0,innerHeight-height-76)}
}
function widgetPosition(el,left,top,snap) {
 const {x,y}=widgetArea(el)
 const rx=widgetRatio((left-6)/x), ry=widgetRatio((top-44)/y)
 if(snap){
  const nearest=[['left',left-6,ry],['right',x+6-left,ry],['top',top-44,rx],['bottom',y+44-top,rx]]
   .sort((a,b)=>a[1]-b[1])[0]
  if(nearest[1]<28)return {anchor:nearest[0],ratio:nearest[2]}
 }
 return {rx,ry}
}
function layoutWidget(w) {
 const pos=w.position
 if(!pos || w.drag?.active || w.el.classList.contains('dragging'))return
 const {x,y}=widgetArea(w.el), r=widgetRatio(pos.ratio)
 const [rx,ry]=({left:[0,r],right:[1,r],top:[r,0],bottom:[r,1]})[pos.anchor] || [widgetRatio(pos.rx),widgetRatio(pos.ry)]
 Object.assign(w.el.style,{left:'auto',top:'auto',right:(6+x*(1-rx))+'px',bottom:(32+y*(1-ry))+'px'})
}
function parkWidget(w,position) {
 w.position=position
 layoutWidget(w)
 try {localStorage.setItem('mh_widget_pos_'+w.el.dataset.pluginWidget,JSON.stringify(position))}catch{}
}
let widgetResizeFrame
window.addEventListener('resize',()=>{
 if(widgetResizeFrame)return
 widgetResizeFrame=requestAnimationFrame(()=>{
  widgetResizeFrame=0
  for(const w of appWidgets.values())layoutWidget(w)
 })
})
function finishMascotWidgetDrag(pluginId, edgeSnap = true) {
 const w = appWidgets.get(pluginId)
 if (!w?.el || !w.drag) return
 w.drag.cleanup()
 w.el.classList.remove('dragging')
 const rect=w.el.getBoundingClientRect()
 const position=widgetPosition(w.el,rect.left,rect.top,edgeSnap!==false && w.drag.edgeSnap!==false)
 w.drag=null
 parkWidget(w,position)
 w.frame?.contentWindow?.postMessage({type:'mh:widget-flip',flipped:position.anchor==='left'},'*')
}

function handleMascotWidgetDrag(pluginId, msg) {
 const w = appWidgets.get(pluginId)
 if (!w?.el) return
 const host = w.el
 if (msg.phase === 'arm' || msg.phase === 'start') {
  if (w.drag?.cleanup) { try { w.drag.cleanup() } catch {} }
  const rect = host.getBoundingClientRect()
  const grabX = Number.isFinite(msg.grabX) ? Number(msg.grabX) : rect.width / 2
  const grabY = Number.isFinite(msg.grabY) ? Number(msg.grabY) : rect.height / 2
  const edgeSnap = msg.edgeSnap !== false
  const activate = () => {
   if (!w.drag || w.drag.active) return
   w.drag.active = true
   host.style.right = 'auto'
   host.style.bottom = 'auto'
   host.style.left = w.drag.left + 'px'
   host.style.top = w.drag.top + 'px'
   host.classList.add('dragging')
  }
  const onHostMove = (ev) => {
   if (!w.drag) return
   activate()
   w.drag.left = Math.max(4, Math.min(innerWidth - w.drag.width - 4, ev.clientX - grabX))
   w.drag.top = Math.max(44, Math.min(innerHeight - w.drag.height - 28, ev.clientY - grabY))
   host.style.left = w.drag.left + 'px'
   host.style.top = w.drag.top + 'px'
  }
  const onHostUp = () => {
   if (!w.drag) return
   if (w.drag.active) finishMascotWidgetDrag(pluginId, edgeSnap)
   else { if (w.drag.cleanup) { try { w.drag.cleanup() } catch {} } w.drag = null }
  }
  window.addEventListener('pointermove', onHostMove, true)
  window.addEventListener('pointerup', onHostUp, true)
  window.addEventListener('pointercancel', onHostUp, true)
  w.drag = {
   active: false,
   left: rect.left,
   top: rect.top,
   width: rect.width,
   height: rect.height,
   edgeSnap,
   activate,
   cleanup: () => {
    window.removeEventListener('pointermove', onHostMove, true)
    window.removeEventListener('pointerup', onHostUp, true)
    window.removeEventListener('pointercancel', onHostUp, true)
   },
  }
  if (msg.phase === 'start') activate()
 } else if (msg.phase === 'move' && w.drag) {
  w.drag.activate()
  const dx = Number(msg.dx) || 0
  const dy = Number(msg.dy) || 0
  w.drag.left = Math.max(4, Math.min(innerWidth - w.drag.width - 4, w.drag.left + dx))
  w.drag.top = Math.max(44, Math.min(innerHeight - w.drag.height - 28, w.drag.top + dy))
  host.style.left = w.drag.left + 'px'
  host.style.top = w.drag.top + 'px'
 } else if (msg.phase === 'cancel') {
  w.drag?.cleanup()
  w.drag=null
  host.classList.remove('dragging')
  layoutWidget(w)
 } else if (msg.phase === 'end') {
  if (w.drag?.active) finishMascotWidgetDrag(pluginId, msg.edgeSnap)
  else { if (w.drag?.cleanup) { try { w.drag.cleanup() } catch {} } w.drag = null }
 }
}

// ===== Sandboxed Frame Lifecycle =====
function attachSandboxedFrame(container, activation, target, pluginRow = null, extra = {}) {
 const frame = document.createElement('iframe')
 frame.className = 'mhPluginFrame'
 frame.setAttribute('sandbox', 'allow-scripts')
 frame.setAttribute('referrerpolicy', 'no-referrer')
 frame.setAttribute('allowtransparency', 'true')
 frame.setAttribute('title', activation.pluginId || 'Plugin')
 frame.style.background = 'transparent'
 if (target === 'app' && activation.pluginId === 'jiqimao-widget') {
  frame.style.colorScheme = 'light'
 }
 container.replaceChildren(frame)
 let boundWin = null
 const p = pluginRow || pluginState.list.find(x => x.id === activation.pluginId)
 let pendingAct = !!p?.pendingActivation
 const finishActivation=ok=>{
  if(!pendingAct)return
  pendingAct=false
  api('plugins',{action:'activation.result',id:activation.pluginId,digest,ok})
   .then(()=>refreshPlugins(false)).catch(reportError)
 }
 const digest = p?.digest || ''
 const bind = () => {
  if (boundWin && pluginFrames.get(boundWin)?.instance === activation.instance) pluginFrames.delete(boundWin)
  boundWin = frame.contentWindow
  if (boundWin) {
   const entry = {
    instance: activation.instance,
    pluginId: activation.pluginId,
    instanceId: activation.instanceId || extra.instanceId || 'default',
    digest,
    pendingActivation: pendingAct,
    finishActivation,
    assetUrl: activation.assetUrl,
    target,
    binding: activation.binding || extra.binding || 'follow',
    sessionId: extra.sessionId || '',
    panelId: extra.panelId || '',
    el: frame,
    viewState: null,
   }
   pluginFrames.set(boundWin, entry)
   setTimeout(() => pushPluginInstanceEnv(boundWin, entry, false), 40)
  }
 }
 frame.addEventListener('load', () => {
  bind()
  const entry = boundWin && pluginFrames.get(boundWin)
  if (entry && extra.restoreState !== undefined && extra.restoreState !== null) {
   try { boundWin.postMessage({ type: 'mh:restore-view-state', state: extra.restoreState }, '*') } catch {}
  }

 })
 frame.addEventListener('error', () => {
  api('plugins', { action: 'report', id: activation.pluginId, instance: activation.instance, level: 'error', message: 'iframe 资源加载失败' }).catch(() => {})
  finishActivation(false)
 })
 bind()
 frame.src = activation.assetUrl
 const dispose = () => {
  if (boundWin) {
   pendingDetachResolvers.delete(boundWin)
   if (pluginFrames.get(boundWin)?.instance === activation.instance) pluginFrames.delete(boundWin)
  }
  frame.remove()
 }
 return { frame, dispose }
}

function isPluginDockPanel(panelId) {
 return dockPlugins.has(panelId) || detachedPluginPanels.has(panelId)
}

function pluginDockPanelId(pluginId, binding, sessionId) {
 return binding === 'session' && sessionId ? `plug_${pluginId}__${sessionId}` : `plug_${pluginId}`
}

function pluginBindingBadge(binding, sessionId) {
 if (binding === 'session') {
  const r = entry(sessionId)
  if (!r) return '<span class="chip warn">绑定会话已删除</span>'
  const short = (r.title || '会话').slice(0, 14) + ((r.title || '').length > 14 ? '…' : '')
  return `<span class="chip" title="固定绑定会话：${esc(r.title || sessionId)}">固定 · ${esc(short)}</span>`
 }
 return '<span class="chip" title="随当前焦点会话自动切换">跟随当前会话</span>'
}

function renderPluginDockHeadHTML(panelId, row, labelTitle, binding, sessionId) {
 const devReload = row?.source === 'development' ? ico('plugReloadDock:' + panelId, 'RefreshCw', '重载开发插件') : ''
 return `<div class="pluginDockHead between">
  <div class="row plugHeadTitle"><b class="ellipsis">${esc(labelTitle)}</b>${pluginBindingBadge(binding, sessionId)}</div>
  <div class="row plugHeadActs">${devReload}${ico('plugOpenExt:' + row.id, 'Settings2', '在扩展中心查看')}${ico('plugDetach:' + panelId, 'SquareArrowOutUpRight', '移到独立窗口')}${ico('plugCloseDock:' + panelId, 'X', '关闭面板')}</div>
 </div>`
}

function invalidatePluginInstances(pluginId) {
 const w = appWidgets.get(pluginId)
 if (w) {
  w.dispose()
  appWidgets.delete(pluginId)
 }
 for (const [panelId, d] of [...dockPlugins.entries()]) {
  if (d.pluginId !== pluginId) continue
  d.dispose()
  dockPlugins.delete(panelId)
  try { dock.getPanel(panelId)?.api.close() } catch {}
 }
 for (const [panelId, det] of [...detachedPluginPanels.entries()]) {
  if (det.pluginId !== pluginId) continue
  detachedPluginPanels.delete(panelId)
  try { dock.getPanel(panelId)?.api.close() } catch {}
 }
}

function disposePluginDockPanel(panelId) {
 const d = dockPlugins.get(panelId)
 if (d) {
  dockPlugins.delete(panelId)
  d.dispose()
  if (d.instance) {
   api('plugins', { action: 'widget.close', id: d.pluginId, target: 'app', instance: d.instance }).catch(() => {})
  }
 }
 const det = detachedPluginPanels.get(panelId)
 if (det) {
  detachedPluginPanels.delete(panelId)
  if (det.label) {
   api('plugins', { action: 'panel.close', id: det.pluginId, label: det.label }).catch(() => {})
  }
 }
}

function renderDetachedPlaceholder(panelId, det) {
 const host = refs[panelId]
 const body = host?.querySelector('.pluginDockBody')
 if (!body) return
 body.innerHTML = `<div class="empty plugDetachedEmpty">
  ${I('ExternalLink')}
  <p>「${esc(det.title)}」已移至独立原生窗口</p>
  <div class="row wrap">${btn('plugFocusDetached:' + panelId, '定位窗口', 'SquareArrowOutUpRight', 'box')}${btn('plugReattach:' + panelId, '重新停靠', 'PanelsTopLeft', 'primary')}</div>
 </div>`
}

async function openPluginDockPanel(pluginId, opts = {}) {
 if (typeof opts === 'string') opts = { instanceId: opts }
 let binding = opts.binding === 'session' ? 'session' : 'follow'
 const rawSid = opts.sessionId || cur()?.id || ''
 // A client may have created this session between idle polls.
 if(binding==='session' && rawSid && !treeMap.has(rawSid))await refreshTrees()
 const persisted = !!(rawSid && typeof treeMap !== 'undefined' && treeMap.has(rawSid))
 if (binding === 'session' && !persisted) {
  binding = 'follow'
 }
 const sessionId = persisted ? rawSid : ''

 let row = pluginState.list.find(x => x.id === pluginId)
 if (!row) { await refreshPlugins(); row = pluginState.list.find(x => x.id === pluginId) }
 if (!row) return say('未找到插件：' + pluginId)
 if (!row.available) return say('请先在扩展中心启用该插件')

 const panelId = pluginDockPanelId(pluginId, binding, sessionId)
 // If currently detached in a native window, focus that window!
 const det = detachedPluginPanels.get(panelId)
 if (det) {
  api('plugins', { action: 'panel.focus', id: pluginId, label: det.label }).catch(() => reattachPluginDockPanel(panelId))
  dock.getPanel(panelId)?.api.setActive()
  return
 }
 const existing = dock.getPanel(panelId)
 if (existing) { existing.api.setActive(); return }
 if (pendingDockPanels.has(panelId)) return pendingDockPanels.get(panelId)

 const openTask = (async () => {
  const req = {
   action: 'activate',
   id: pluginId,
   binding,
   ...(opts.digest?{digest:opts.digest}:{}),
   ...(sessionId ? { sessionId } : {}),
   ...(opts.instanceId ? { instanceId: opts.instanceId } : {}),
  }
  let actRes
  try {
   actRes = await api('plugins', req)
  } catch (err) {
   if (String(err?.message || '').includes('会话不存在')) {
    binding = 'follow'
    actRes = await api('plugins', {
     action: 'activate',
     id: pluginId,
     binding: 'follow',
     ...(opts.digest?{digest:opts.digest}:{}),
     ...(opts.instanceId ? { instanceId: opts.instanceId } : {}),
    })
   } else {
    throw err
   }
  }
  if (dock.getPanel(panelId)) {
   if (actRes?.instance) api('plugins', { action: 'widget.close', id: pluginId, target: 'app', instance: actRes.instance }).catch(() => {})
   dock.getPanel(panelId)?.api.setActive()
   return
  }
  const latestRow = pluginState.list.find(x => x.id === pluginId) || row
  const labelTitle = latestRow.manifest?.contributions?.panel?.title || latestRow.manifest?.name || pluginId
  const slotIcon = opts.icon || 'Puzzle'
  utilities[panelId] = [labelTitle, slotIcon]
  const anchor = (binding === 'session' && dock.getPanel(sessionId)) || dock.getPanel(focusId) || sessions()[0] || dock.panels[0]
  const panel = add(panelId, anchor, 'right', 380)
  const host = refs[panelId]
  if (!host) {
   if (actRes?.instance) api('plugins', { action: 'widget.close', id: pluginId, target: 'app', instance: actRes.instance }).catch(() => {})
   return
  }
  host.classList.add('pluginDockHost')
  host.innerHTML = renderPluginDockHeadHTML(panelId, latestRow, labelTitle, actRes.binding || binding, sessionId) + '<div class="pluginDockBody"></div>'
  mountActivatedPluginIntoDock(panelId, latestRow, actRes, labelTitle, sessionId, null)
  panel?.api.setActive()
 })().finally(() => { if (pendingDockPanels.get(panelId) === openTask) pendingDockPanels.delete(panelId) })
 pendingDockPanels.set(panelId, openTask)
 return openTask
}

function mountActivatedPluginIntoDock(panelId, row, actRes, labelTitle, sessionId, restoreState = null) {
 const host = refs[panelId]
 const body = host?.querySelector('.pluginDockBody')
 if (!body) return
 const binding = actRes.binding || 'follow'
 const instanceId = actRes.instanceId || 'default'
 if (row.manifest?.contributions?.web) {
  const { frame, dispose } = attachSandboxedFrame(body, actRes, 'dock', row, {
   binding, sessionId, panelId, instanceId, restoreState,
  })
  dockPlugins.set(panelId, {
   pluginId: row.id, instanceId, instance: actRes.instance, digest: row.digest || '', epoch: row.epoch, binding, sessionId,
   title: labelTitle, source: row.source, frame, dispose,
  })
 } else if (actRes.panel) {
  const box = document.createElement('div')
  box.className = 'pluginDeclPanel'
  const h = document.createElement('h3')
  h.textContent = actRes.panel.title || labelTitle
  const para = document.createElement('p')
  para.textContent = actRes.panel.text || ''
  box.append(h, para)
  body.replaceChildren(box)
  if(row.pendingActivation)api('plugins',{action:'activation.result',id:row.id,digest:row.digest,ok:true}).then(()=>refreshPlugins(false)).catch(reportError)
  dockPlugins.set(panelId, {
   pluginId: row.id, instanceId, instance: actRes.instance, digest: row.digest || '', epoch: row.epoch, binding, sessionId,
   title: labelTitle, source: row.source, frame: null, dispose: () => { box.remove() },
  })
 }
}

async function detachPluginDockPanel(panelId) {
 const d = dockPlugins.get(panelId)
 if (!d) {
  const det = detachedPluginPanels.get(panelId)
  if (det) return api('plugins', { action: 'panel.focus', id: det.pluginId, label: det.label }).catch(reportError)
  return
 }
 // Request optional view state from iframe before detaching (bounded 260ms handshake)
 let viewState = d.frame?.contentWindow ? pluginFrames.get(d.frame.contentWindow)?.viewState : null
 if (d.frame?.contentWindow) {
  const win = d.frame.contentWindow
  viewState = await new Promise((resolve) => {
   const timer = setTimeout(() => {
    pendingDetachResolvers.delete(win)
    resolve(pluginFrames.get(win)?.viewState ?? null)
   }, 260)
   pendingDetachResolvers.set(win, (st) => { clearTimeout(timer); resolve(st) })
   try { win.postMessage({ type: 'mh:prepare-detach' }, '*') } catch { clearTimeout(timer); pendingDetachResolvers.delete(win); resolve(null) }
  })
 }
 try {
  const payload = { action: 'panel.detach', id: d.pluginId, instance: d.instance }
  if (viewState !== null && viewState !== undefined) payload.viewState = viewState
  const res = await api('plugins', payload)
  // Success: dispose old docked iframe and keep logical panel placeholder!
  dockPlugins.delete(panelId)
  d.dispose()
  const det = {
   pluginId: d.pluginId,
   instanceId: d.instanceId,
   digest: d.digest || '',
   epoch: d.epoch,
   label: res.label,
   binding: d.binding,
   sessionId: d.sessionId,
   title: d.title,
   source: d.source,
   reattaching: false,
  }
  detachedPluginPanels.set(panelId, det)
  renderDetachedPlaceholder(panelId, det)
  say('已移到独立窗口 · ' + d.title)
 } catch (e) {
  if (String(e.message || '').includes('DESKTOP_UNAVAILABLE')) {
   say('当前环境不支持独立原生窗口，可点面板菜单「··· → 在界面内浮动」')
  } else {
   reportError(e)
  }
 }
}

async function reattachPluginDockPanel(panelId, requestCloseFirst = false) {
 const det = detachedPluginPanels.get(panelId)
 if (!det || det.reattaching) return
 det.reattaching = true
 try {
  if (requestCloseFirst) {
   await api('plugins', { action: 'panel.close', id: det.pluginId, label: det.label }).catch(() => {})
   // Wait briefly for closed event or poll panel.list
   await new Promise(r => setTimeout(r, 380))
   if (!detachedPluginPanels.has(panelId)) return
  }
  const row = pluginState.list.find(x => x.id === det.pluginId)
  if (!row || !row.available) {
   detachedPluginPanels.delete(panelId)
   try { dock.getPanel(panelId)?.api.close() } catch {}
   return
  }
  let actRes = null
  try {
   actRes = await api('plugins', { action: 'panel.attach', id: det.pluginId, label: det.label })
  } catch {
   // Handover expired or already consumed: re-activate cleanly under current authorization!
   actRes = await api('plugins', {
    action: 'activate',
    id: det.pluginId,
    instanceId: det.instanceId,
    binding: det.binding,
    ...(det.sessionId ? { sessionId: det.sessionId } : {}),
   })
  }
  detachedPluginPanels.delete(panelId)
  if (!dock.getPanel(panelId)) return
  mountActivatedPluginIntoDock(panelId, row, actRes, det.title, det.sessionId, actRes.viewState ?? null)
  say('已重新停靠 · ' + det.title)
 } catch (e) {
  det.reattaching = false
  reportError(e)
 }
}

async function reconcileDetachedPanelsAfterGap() {
 const byPlugin = new Map()
 for (const [panelId, det] of detachedPluginPanels.entries()) {
  if (!byPlugin.has(det.pluginId)) byPlugin.set(det.pluginId, [])
  byPlugin.get(det.pluginId).push([panelId, det])
 }
 for (const [pid, items] of byPlugin.entries()) {
  try {
   const st = await api('plugins', { action: 'panel.list', id: pid })
   const openSet = new Set((st.open || []).map(x => x.label))
   const closedSet = new Set(st.closed || [])
   for (const [panelId, det] of items) {
    if (closedSet.has(det.label) || !openSet.has(det.label)) {
     reattachPluginDockPanel(panelId, false).catch(() => {})
    }
   }
  } catch {}
 }
}

function onHostFocusSessionChanged(sessionId) {
 if (!sessionId) return
 const persistedSid = (typeof treeMap !== 'undefined' && treeMap.has(sessionId)) ? sessionId : ''
 // Update all follow-bound docked panels & app widgets & detached windows!
 for (const [win, entry] of pluginFrames.entries()) {
  if (entry.binding !== 'follow') continue
  entry.sessionId = persistedSid
  api('plugins', { action: 'binding.set', id: entry.pluginId, instance: entry.instance, sessionId: persistedSid })
   .then(() => pushPluginInstanceEnv(win, entry, true))
   .catch(() => {})
 }
 for (const det of detachedPluginPanels.values()) {
  if (det.binding !== 'follow') continue
  det.sessionId = persistedSid
  api('plugins', { action: 'binding.set', id: det.pluginId, label: det.label, sessionId: persistedSid }).catch(() => {})
 }
 // Refresh workspace permissions cache if Extensions Center is open on perms tab
 if (pluginState.view === 'installed' && pluginState.detailTab === 'perms' && pluginState.selected && winMap.get('plugins')?.isConnected) {
  pluginState.workspacePerms.delete(pluginState.selected)
  loadWorkspacePermissions(pluginState.selected).then(() => renderExtensionsCenter())
 }
}

// ===== In-App & Desktop Widgets =====
async function openPluginAppWidget(pluginId, instanceId = 'default') {
 const p = pluginState.list.find(x => x.id === pluginId)
 if (!p || !p.available) return say('请先启用插件后再打开挂件')
 if (appWidgets.has(pluginId)) {
  appWidgets.get(pluginId).el.classList.remove('hidden')
  return
 }
 if (pendingAppWidgets.has(pluginId)) return pendingAppWidgets.get(pluginId)
 const openTask = (async () => {
  const rawSid = cur()?.id || ''
  const sessionId = (rawSid && typeof treeMap !== 'undefined' && treeMap.has(rawSid)) ? rawSid : ''
  const actRes = await api('plugins', { action: 'widget.open', id: pluginId, target: 'app', instanceId, ...(sessionId ? { sessionId } : {}) })
  const latest = pluginState.list.find(x => x.id === pluginId)
  if (appWidgets.has(pluginId) || !latest || !latest.available) {
   if (actRes?.instance) api('plugins', { action: 'widget.close', id: pluginId, target: 'app', instance: actRes.instance }).catch(() => {})
   return
  }
  const isMascot = pluginId === 'jiqimao-widget'
  const host = document.createElement('div')
  host.className = 'mhAppWidget' + (isMascot ? ' isMascot' : '')
  host.dataset.pluginWidget = pluginId
  const canDesktop = (latest.grants || []).includes('widget.desktop') && pluginState.caps?.platform?.extensions?.desktopWidgets
  host.innerHTML = isMascot
   ? `<div class="mhWidgetStage"></div>`
   : `<div class="mhWidgetBar" title="按住拖动挂件位置"><span class="mhWidgetGrip">⋮⋮</span><span class="ellipsis">${esc(latest.manifest?.name || pluginId)}</span>${canDesktop ? `<button class="mhWidgetAct" data-a="plugDesktopWidget:${esc(pluginId)}" title="弹出为独立原生桌面窗口">${I('ExternalLink')}</button>` : ''}<button class="mhWidgetAct" data-a="plugCloseAppWidget:${esc(pluginId)}" title="收起挂件">${I('X')}</button></div><div class="mhWidgetStage"></div>`
  document.body.append(host)

  const widget={el:host,drag:null}
  const rect=host.getBoundingClientRect()
  let saved
  try {saved=JSON.parse(localStorage.getItem('mh_widget_pos_'+pluginId))}catch{}
  if(saved && (['left','right','top','bottom'].includes(saved.anchor) || [saved.rx,saved.ry].every(Number.isFinite))){
   widget.position=saved
   layoutWidget(widget)
  }else{
   const left=saved?.flipped?6:Number.isFinite(saved?.right)?innerWidth-rect.width-saved.right:rect.left
   const top=Number.isFinite(saved?.bottom)?innerHeight-rect.height-saved.bottom:rect.top
   parkWidget(widget,widgetPosition(host,left,top,isMascot && (!saved || saved.flipped || saved.right===6 || [32,innerHeight-rect.height-44].includes(saved.bottom))))
  }

  const bar = host.querySelector('.mhWidgetBar')
  if (bar) {
   bar.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('button')) return
    ev.preventDefault()
    const rect = host.getBoundingClientRect()
    const startX = ev.clientX, startY = ev.clientY
    const startRight = innerWidth - rect.right, startBottom = innerHeight - rect.bottom
    bar.setPointerCapture?.(ev.pointerId)
    host.classList.add('dragging')
    const onMove = (m) => {
     const nr = Math.max(8, Math.min(innerWidth - rect.width - 8, startRight - (m.clientX - startX)))
     const nb = Math.max(44, Math.min(innerHeight - rect.height - 48, startBottom - (m.clientY - startY)))
     host.style.right = nr + 'px'
     host.style.bottom = nb + 'px'
    }
    const onUp = () => {
     host.classList.remove('dragging')
     bar.removeEventListener('pointermove', onMove)
     bar.removeEventListener('pointerup', onUp)
     bar.removeEventListener('pointercancel', onUp)
     const r2 = host.getBoundingClientRect()
     parkWidget(widget,widgetPosition(host,r2.left,r2.top,false))
    }
    bar.addEventListener('pointermove', onMove)
    bar.addEventListener('pointerup', onUp)
    bar.addEventListener('pointercancel', onUp)
   })
  }

  const stage = host.querySelector('.mhWidgetStage')
  const { frame, dispose: disposeFrame } = attachSandboxedFrame(stage, actRes, 'app', latest, {
   binding: 'follow', sessionId, instanceId: actRes.instanceId || instanceId,
  })
  if (isMascot && widget.position.anchor==='left') {
   frame.addEventListener('load', () => {
    try { frame.contentWindow?.postMessage({ type: 'mh:widget-flip', flipped: true }, '*') } catch {}
   })
  }
  const dispose = () => {
   widget.drag?.cleanup()
   disposeFrame()
   host.remove()
  }
  Object.assign(widget,{pluginId:latest.id,instance:actRes.instance,instanceId:actRes.instanceId || instanceId,digest:latest.digest || '',epoch:latest.epoch,frame,dispose})
  appWidgets.set(pluginId,widget)
  say('已打开挂件 · ' + (latest.manifest?.name || pluginId))
 })().finally(() => { if (pendingAppWidgets.get(pluginId) === openTask) pendingAppWidgets.delete(pluginId) })
 pendingAppWidgets.set(pluginId, openTask)
 return openTask
}

async function closePluginAppWidget(pluginId) {
 const w = appWidgets.get(pluginId)
 if (!w) return
 appWidgets.delete(pluginId)
 w.dispose()
 await api('plugins', { action: 'widget.close', id: pluginId, target: 'app', instance: w.instance }).catch(() => {})
}

async function openPluginDesktopWidget(pluginId, instanceId = 'default') {
 const p = pluginState.list.find(x => x.id === pluginId)
 if (!p || !p.available) return say('请先启用插件')
 if (!(p.grants || []).includes('widget.desktop')) {
  return say('请先在扩展中心授予「独立桌面挂件窗口 (widget.desktop)」权限')
 }
 try {
  const res = await api('plugins', { action: 'widget.open', id: pluginId, target: 'desktop', instanceId })
  say(res.existing ? '已聚焦独立桌面挂件窗口' : '已弹出独立原生桌面挂件窗口 · ' + (p.manifest?.name || pluginId))
 } catch (e) {
  say('无法打开原生挂件窗口：' + e.message)
 }
}

// ===== Declarative UI Slots Renderer & Takeover Router =====
function activeSlotsByLocation(location) {
 return (pluginState.slots || []).filter(s => s && s.active && s.location === location)
}

function hasSessionContextTakeover() {
 const prov = pluginState.takeover?.['session.context']
 if (!prov?.pluginId || !prov?.slotId) return false
 return (pluginState.slots || []).some(s => s.active && s.pluginId === prov.pluginId && s.id === prov.slotId)
}

async function tryOpenSessionContextTakeover(sessionId) {
 const prov = pluginState.takeover?.['session.context']
 if (!prov?.pluginId || !prov?.slotId) return false
 const slot = (pluginState.slots || []).find(s => s.active && s.pluginId === prov.pluginId && s.id === prov.slotId)
 if (!slot) return false
 try {
  await executePluginSlot(slot, sessionId)
  return true
 } catch {
  return false
 }
}

async function executePluginSlot(slot, explicitSessionId = '') {
 if (!slot || !slot.active) return say('该扩展入口当前未启用')
 const binding = slot.binding === 'session' ? 'session' : 'follow'
 const sessionId = explicitSessionId || cur()?.id || ''
 if (slot.action === 'open-widget') {
  return openPluginAppWidget(slot.pluginId)
 }
 return openPluginDockPanel(slot.pluginId, { binding, sessionId, icon: slot.icon || 'Puzzle' })
}

function pluginNewMenuSlotsHTML() {
 const list = activeSlotsByLocation('new-menu')
 if (!list.length) return ''
 return `<b>扩展</b><div class="cols">${list.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id, esc(s.title), s.icon || 'Puzzle', 'box', esc(s.tooltip || s.title))).join('')}</div>`
}

function pluginSessionSlotsHTML(sessionId, inMoreMenu = false) {
 const prov = pluginState.takeover?.['session.context']
 // Hide duplicate toolbar entry when this exact slot is already taking over the built-in「上下文」button!
 const list = activeSlotsByLocation('session-toolbar').filter(s => !(prov && prov.pluginId === s.pluginId && prov.slotId === s.id))
 if (!list.length) return ''
 if (inMoreMenu) {
  const overflow = list.slice(2)
  return overflow.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id + '|' + sessionId, esc(s.title), s.icon || 'Puzzle', '', esc(s.tooltip || s.title))).join('')
 }
 const direct = list.slice(0, 2)
 return direct.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id + '|' + sessionId, '<span>' + esc(s.title) + '</span>', s.icon || 'Puzzle', 'harnessNavBtn plugSlotBtn', esc(s.tooltip || s.title))).join('')
}

function pluginTopbarSlotsHTML() {
 const list = activeSlotsByLocation('topbar')
 if (!list.length) return ''
 // Collapsed into a single compact menu by default (prevents topbar crowding!)
 return btn('plugTopSlots', `入口 ${list.length}`, 'Compass', 'mini plugChromeSlotBtn', '已启用的顶栏扩展入口')
}

function pluginStatusbarSlotsHTML() {
 const list = activeSlotsByLocation('statusbar')
 if (!list.length) return ''
 return btn('plugFootSlots', `扩展 ${list.length}`, 'Puzzle', 'mini plugChromeSlotBtn', '已启用的状态栏扩展入口')
}

function pluginCommandItems() {
 return activeSlotsByLocation('command').map(s => [
  'plugSlotRun:' + s.pluginId + '|' + s.id,
  `${s.title}${s.alias ? ' · /' + s.alias : ''}`,
  s.icon || 'Puzzle',
 ])
}

function refreshHostSlotChrome() {
 if (typeof topbar === 'function' && node('top')) topbar()
 if (typeof render === 'function' && dock) render()
}

// ===== Agent Install Proposal Confirmation (SSE plugin.install.requested) =====
async function handleInstallProposal(proposalId) {
 if (!proposalId) return
 try {
  const p = await api('plugins', { action: 'proposal.get', proposalId })
  const m = p.manifest || {}
  const perms = m.permissions || []
  const regularPerms = perms.filter(x => !WORKSPACE_PERMS.has(x))
  const wsPerms = perms.filter(x => WORKSPACE_PERMS.has(x))
  const permHTML = perms.length
   ? [
      ...regularPerms.map(perm => {
       const [label, desc] = describePerm(perm)
       return `<label class="extCheckRow"><input type="checkbox" data-proposal-perm value="${esc(perm)}"><div><b>${esc(label)}</b><small>${esc(desc)} (<code>${esc(perm)}</code>)</small></div></label>`
      }),
      ...wsPerms.map(perm => {
       const [label, desc] = describePerm(perm)
       return `<div class="extCheckRow"><span class="chip">安装后按工作区授权</span><div><b>${esc(label)}</b><small>${esc(desc)} (<code>${esc(perm)}</code>)</small></div></div>`
      }),
     ].join('')
   : '<p class="muted">此插件不申请额外敏感权限。</p>'
  const html = `<div class="stack" data-plugin="${esc(m.id)}" data-proposal-id="${esc(proposalId)}" data-proposal-digest="${esc(p.digest || '')}">
   <div class="extHead">
    <h3>Agent 请求安装插件「${esc(m.name || m.id)}」</h3>
    <p class="muted extSub">ID: <code>${esc(m.id)}</code> · 版本 <code>v${esc(m.version || '1.0.0')}</code> · ${p.develop ? '本地开发目录绑定' : '独立快照安装'}</p>
   </div>
   <div class="extCard"><b>申请权限</b>${permHTML}</div>
   <label class="row"><input type="checkbox" data-proposal-trust>信任当前摘要的执行代码</label>
   <label class="row"><input type="checkbox" data-proposal-enable>安装后启用</label>
   ${m.contributions?.panel||m.contributions?.web?'<label class="row"><input type="checkbox" data-proposal-open>启用后打开面板</label>':''}
   <div role="status" data-proposal-status>等待确认，未安装</div>
   <div role="alert" data-proposal-error></div>
   <p class="muted extTiny">摘要：<code>${esc((p.digest || '').slice(0, 20))}…</code> · 不会向插件暴露宿主管理凭据或 API 密钥。</p>
   <div class="row actions">
    ${btn('extProposalReject:' + proposalId, '拒绝安装', 'X', 'box')}
    ${btn('extProposalConfirm:' + proposalId, '确认安装', 'ShieldCheck', 'primary')}
   </div>
  </div>`
  prefSizes.extProposal=[570,540]
  window7('extProposal','确认插件安装',html,'proposal-'+proposalId)
 } catch (e) {
  reportError(e)
 }
}

async function confirmProposal(button,proposalId) {
 const box=button.closest('[data-proposal-id]')
 if(!box || box.dataset.proposalId!==proposalId || button.disabled)return
 const {plugin:id,proposalDigest:digest}=box.dataset
 const status=box.querySelector('[data-proposal-status]'),error=box.querySelector('[data-proposal-error]')
 const reject=box.querySelector('[data-a^="extProposalReject:"]')
 const selected=[...box.querySelectorAll('[data-proposal-perm]:checked')].map(el=>el.value)
 const trust=box.querySelector('[data-proposal-trust]').checked
 const enable=box.querySelector('[data-proposal-enable]').checked
 const open=box.querySelector('[data-proposal-open]')?.checked
 if(open&&!enable){error.textContent='打开面板需要同时勾选启用。';return}
 button.disabled=reject.disabled=true
 box.querySelectorAll('input').forEach(el=>el.disabled=true)
 let step='安装',row
 const read=async()=>{
  row=await api('plugins',{action:'get',id})
  if(row.digest!==digest)throw Error('当前安装摘要已变化，请在扩展中心重新审核')
  const grants=row.grants||[]
  status.textContent=['已安装',grants.length?'已授权 '+grants.join('、'):'未授权',row.trusted?'已信任':'未信任',
    row.enabled?'已启用':'未启用',row.active?'已激活':'未激活'].join(' · ')
 }
 const apply=async(action,params,verify)=>{
  await api('plugins',{action,id,digest,...params})
  await read()
  if(!verify())throw Error('回读结果与选择不符')
 }
 try{
  error.textContent=''
  if(!box.dataset.installed){
   const installed=await api('plugins',{action:'proposal.confirm',proposalId,digest})
   if(installed.id!==id||installed.digest!==digest)throw Error('返回的插件标识或摘要不符')
   box.dataset.installed='true'
   reject.hidden=true
  }
  step='状态回读'
  await read()
  const missing=selected.filter(p=>!row.grants.includes(p))
  if(missing.length){
   step='授权'
   await apply('grant',{permissions:missing},()=>selected.every(p=>row.grants.includes(p)))
  }
  if(trust&&!row.trusted){
   step='信任'
   await apply('trust',{trusted:true},()=>row.trusted)
  }
  if(enable&&!row.enabled){
   step='启用'
   await apply('enable',{},()=>row.enabled)
  }
  if(open&&!row.active){
   step='激活'
   await refreshPlugins(false)
   await openPluginDockPanel(id,{digest})
   await read()
   if(!row.active)throw Error('未检测到活动面板')
  }
  button.textContent='关闭'
  button.dataset.a='close'
 }catch(e){
  error.textContent=step+'失败 · '+e.message
  if(box.dataset.installed){
   try{await read()}catch(err){status.textContent='状态未知 · '+err.message}
   button.textContent='重试未完成步骤'
  }else{
   status.textContent='安装未确认，请核对扩展中心和提案状态。'
   reject.disabled=false
   box.querySelectorAll('input').forEach(el=>el.disabled=false)
  }
 }finally{
  button.disabled=false
  await refreshPlugins(false)
 }
}

// ===== Unified SSE Subscriber for GET /api/events =====
async function startPluginEvents() {
 if (pluginState.sseAbort) { try { pluginState.sseAbort.abort() } catch {} }
 clearTimeout(pluginState.sseTimer)
 const ac = new AbortController()
 pluginState.sseAbort = ac
 const url = '/api/events' + (pluginState.lastSeq ? '?after=' + encodeURIComponent(pluginState.lastSeq) : '')
 try {
  const res = await fetch(url, {
   headers: {
    Authorization: 'Bearer ' + token,
    ...(pluginState.lastSeq ? { 'Last-Event-ID': pluginState.lastSeq } : {}),
   },
   signal: ac.signal,
  })
  if (!res.ok || !res.body) throw new Error('SSE ' + res.status)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = '', curId = '', curData = []
  while (true) {
   const { done, value } = await reader.read()
   if (done) break
   buf += dec.decode(value, { stream: true })
   let nl
   while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).replace(/\r$/, '')
    buf = buf.slice(nl + 1)
    if (!line) {
     if (curData.length) {
      const raw = curData.join('\n')
      if (curId) pluginState.lastSeq = curId
      try { handleCoreEvent(JSON.parse(raw)) } catch {}
     }
     curId = ''; curData = []
     continue
    }
    if (line.startsWith(':')) continue
    if (line.startsWith('id:')) curId = line.slice(3).trim()
    else if (line.startsWith('data:')) curData.push(line.slice(5).trim())
   }
  }
 } catch (e) {
  if (ac.signal.aborted) return
 }
 pluginState.sseTimer = setTimeout(startPluginEvents, 2000)
}

function handleCoreEvent(evt) {
 if (!evt || typeof evt !== 'object') return
 if (evt.type === 'stream.gap') {
  schedulePoll(true)
  if (!nativeChild || nativeChild.panel === 'dialog:plugins') refreshPlugins().catch(() => {})
  if (!nativeChild) {
   reconcileDetachedPanelsAfterGap().catch(() => {})
   if (typeof checkNativeChildren === 'function') checkNativeChildren().catch(() => {})
  }
  schedulePluginEnvPush(true)
  return
 }
 if (evt.type === 'window.closed') {
  if (!nativeChild && typeof handleNativeWindowClosed === 'function') {
   handleNativeWindowClosed(evt.data?.panel || '', evt.data?.label || '', evt.data?.kind || '')
  }
  return
 }
 if (evt.type === 'exit.confirm') {
  if (!nativeChild && evt.data && typeof openExitConfirmDialog === 'function') {
   openExitConfirmDialog(evt.data)
  }
  return
 }
 if (evt.type === 'plugin.install.requested') {
  const pid = evt.data?.proposalId
  if (pid) handleInstallProposal(pid)
  return
 }
 if (evt.type === 'plugin.panel.changed') {
  const label = evt.data?.label || ''
  const phase = evt.data?.phase || ''
  if (phase === 'closed' && label) {
   for (const [panelId, det] of detachedPluginPanels.entries()) {
    if (det.label === label) {
     reattachPluginDockPanel(panelId, false).catch(() => {})
     break
    }
   }
  }
  return
 }
 if (evt.type === 'plugin.settings.changed') {
  const pid = String(evt.source || '').split('/').pop()
  pluginState.settingsCache.delete(pid)
  notifyPluginSettingsChanged(pid)
  if (pluginState.selected === pid && winMap.get('plugins')?.isConnected) {
   loadPluginSettings(pid).then(() => renderExtensionsCenter())
  }
  return
 }
 if (evt.type === 'plugin.changed') {
  const pid = String(evt.source || '').split('/').pop()
  const act = evt.data?.action || ''
  if (act === 'slots') {
   refreshSlots().then(() => { refreshHostSlotChrome(); renderExtensionsCenter() }).catch(() => {})
   return
  }
  const hadApp = appWidgets.has(pid)
  const hadDocks = [...dockPlugins.values()].filter(d => d.pluginId === pid).map(d => ({ binding: d.binding, sessionId: d.sessionId }))
  if (pid && ['publisher.trust', 'disable', 'reload', 'uninstall', 'quarantine', 'grant', 'revoke', 'trust', 'update', 'updated', 'rollback', 'autoRollback', 'workspace.grant', 'workspace.revoke'].includes(act)) {
   invalidatePluginInstances(pid)
   pluginState.detailCache.delete(pid)
   pluginState.settingsCache.delete(pid)
   pluginState.workspacePerms.delete(pid)
  }
  if(act==='reviewRequired')say('开发目录已变化，请在来源与更新页审查 · '+pid)
  if (act === 'autoRollback') say('插件更新后首次激活失败，已自动回滚到上一可用版本 · ' + pid)
  refreshPlugins().then(() => {
   if ((act === 'reload' || act === 'update' || act === 'updated' || act === 'grant' || act === 'trust' || act === 'workspace.grant' || act === 'workspace.revoke') && pid) {
    const row = pluginState.list.find(x => x.id === pid)
    if (row?.available) {
     if (hadApp) openPluginAppWidget(pid).catch(() => {})
     for (const d of hadDocks) openPluginDockPanel(pid, d).catch(() => {})
    }
   }
  }).catch(() => {})
  return
 }
 if (evt.type === 'job.state' || evt.type === 'run.state') {
  const st = evt.data?.state
  schedulePoll(true)
  if (st === 'done' || st === 'completed') pluginState.happyUntil = Date.now() + 4000
  if (st === 'waiting_approval' && typeof harnessPoll === 'function') harnessPoll(true)
  schedulePluginEnvPush(true)
 }
}

async function refreshSlots() {
 try {
  const res = await api('plugins', { action: 'slots.list' })
  pluginState.slots = Array.isArray(res?.slots) ? res.slots : []
  pluginState.takeover = { 'session.context': res?.['session.context'] || null }
 } catch {}
}

async function refreshCatalogSources() {
 const seq = ++catalogSourcesSeq
 try {
  const res = await api('plugins', { action: 'catalog.sources' })
  if (seq !== catalogSourcesSeq) return
  if (res?.sources) {
   const saved = readSavedCatalogSource()
   let effective = res.selected || 'official'
   if (!catalogSourceUserChosen && saved && saved !== effective && res.sources[saved]) {
    effective = saved
    api('plugins', { action: 'catalog.set', sourceId: saved }).catch(() => {})
   } else if (effective) {
    writeSavedCatalogSource(effective)
   }
   pluginState.catalogSources = { ...res, selected: effective }
  }
 } catch {}
}

async function loadCatalog(sourceId = '') {
 const seq = ++catalogSeq
 if (sourceId) {
  pluginState.catalogSources = {
   ...(pluginState.catalogSources || { sources: {} }),
   selected: sourceId,
  }
  writeSavedCatalogSource(sourceId)
 }
 pluginState.catalogLoading = true
 renderExtensionsCenter()
 try {
  if (!sourceId || !Object.keys(pluginState.catalogSources?.sources || {}).length) {
   await refreshCatalogSources()
   if (seq !== catalogSeq) return
  }
  const targetSource = sourceId || pluginState.catalogSources?.selected || readSavedCatalogSource() || 'official'
  const payload = { action: 'catalog.list', sourceId: targetSource }
  const res = await api('plugins', payload)
  if (seq !== catalogSeq) return
  pluginState.catalog = res
 } catch (e) {
  if (seq !== catalogSeq) return
  pluginState.catalog = { sourceId: sourceId || pluginState.catalogSources.selected || 'official', offline: true, code: 'CATALOG_OFFLINE', message: e.message || String(e), plugins: [] }
 } finally {
  if (seq === catalogSeq) {
   pluginState.catalogLoading = false
   renderExtensionsCenter()
  }
 }
}

async function refreshPlugins(silent = true) {
 const seq = ++pluginListSeq
 pluginState.loading = true
 try {
  const [caps, data] = await Promise.all([
   pluginState.caps ? Promise.resolve(pluginState.caps) : api('capabilities').catch(() => null),
   api('plugins'),
  ])
  if (seq !== pluginListSeq) return
  if (caps) pluginState.caps = caps
  pluginState.list = data.plugins || []
  pluginState.adapters = data.adapters || []
  pluginState.safeMode = !!data.safeMode
  await Promise.all([refreshSlots(), refreshCatalogSources()])
  if (seq !== pluginListSeq) return
  if (!pluginState.selected && pluginState.list.length) pluginState.selected = pluginState.list[0].id
  for (const [id, w] of [...appWidgets.entries()]) {
   const row = pluginState.list.find(x => x.id === id)
   if (pluginSecurityIdentityChanged(w, row)) invalidatePluginInstances(id)
  }
  for (const d of [...dockPlugins.values()]) {
   const row = pluginState.list.find(x => x.id === d.pluginId)
   if (pluginSecurityIdentityChanged(d, row)) invalidatePluginInstances(d.pluginId)
  }
  for (const det of [...detachedPluginPanels.values()]) {
   const row = pluginState.list.find(x => x.id === det.pluginId)
   if (pluginSecurityIdentityChanged(det, row)) invalidatePluginInstances(det.pluginId)
  }
  refreshHostSlotChrome()
  renderExtensionsCenter()
 } catch (e) {
  if (seq === pluginListSeq && !silent) reportError(e)
 } finally {
  if (seq === pluginListSeq) pluginState.loading = false
 }
}

// ===== Slash Commands (/plugins, /context, /compact, /jiqimao + Dynamic Plugin Command Aliases) =====
mhSlots.registerCommand('plugins', {
 title: '打开扩展中心',
 run: async () => { openExtensionsCenter(); return true },
})
mhSlots.registerCommand('context', {
 title: '查看上下文（按用户接管偏好路由）',
 run: async (r) => {
  if (await tryOpenSessionContextTakeover(r.id)) return true
  toggleSessionTool(r.id, 'context')
  return true
 },
})
mhSlots.registerCommand('compact', {
 title: '压缩或摘要当前会话上下文',
 run: async (r) => {
  toggleSessionTool(r.id, 'context')
  say('已打开上下文管理面板：可点击「AI 摘要」压缩旧轮次并保留原文备份')
  return true
 },
})
mhSlots.registerCommand('jiqimao', {
 title: '唤起或收起极其猫挂件',
 run: async () => {
  if (appWidgets.has('jiqimao-widget')) { await closePluginAppWidget('jiqimao-widget'); say('已关闭极其猫桌面挂件'); return true }
  const p = pluginState.list.find(x => x.id === 'jiqimao-widget')
  if (p?.available) { await openPluginAppWidget('jiqimao-widget'); return true }
  pluginState.view = 'market'
  openExtensionsCenter()
  say('可在插件市场搜索安装或启用「极其猫桌面挂件」')
  return true
 },
})

async function tryPluginSlashCommand(r, q) {
 const m = String(q || '').trim().match(/^\/([a-z0-9_-]+)(?:\s+(.*))?$/i)
 if (!m) return false
 const key = m[1].toLowerCase()
 const builtin = mhSlots.commands.get(key)
 if (builtin) {
  r.draft = ''
  if (typeof composerKit?.clearComposer === 'function') composerKit.clearComposer(r.id)
  await builtin.run(r, m[2] || '')
  return true
 }
 // Dynamic plugin command aliases from active `command` slots (picker if multiple plugins share alias!)
 const matches = activeSlotsByLocation('command').filter(s => s.alias && s.alias.toLowerCase() === key)
 if (!matches.length) return false
 r.draft = ''
 if (typeof composerKit?.clearComposer === 'function') composerKit.clearComposer(r.id)
 if (matches.length === 1) {
  await executePluginSlot(matches[0], r.id)
  return true
 }
 dialog('plugAliasPick', '选择要执行的扩展命令 /' + key, `<div class="stack"><p class="muted">有多个扩展注册了相同别名 <code>/${esc(key)}</code>，请选择执行目标：</p>${matches.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id + '|' + r.id, `${esc(s.title)} (${esc(s.pluginId)})`, s.icon || 'Puzzle', 'box')).join('')}</div>`)
 return true
}

// ===== Data Loaders for Extensions Center Detail Tabs =====
async function loadPluginSettings(id, instanceId = 'default') {
 try {
  const res = await api('plugins', { action: 'settings.get', id, instanceId })
  pluginState.settingsCache.set(id, { instanceId: res.instanceId || instanceId, values: res.values || {} })
  return res
 } catch {
  return null
 }
}

async function loadWorkspacePermissions(id) {
 const sid = cur()?.id || ''
 if (!sid) {
  pluginState.workspacePerms.set(id, { sessionId: '', workspace: '', permissions: [], error: '当前没有活动会话工作区' })
  return
 }
 try {
  const res = await api('plugins', { action: 'workspace.permissions', id, sessionId: sid })
  pluginState.workspacePerms.set(id, { sessionId: sid, workspace: res.workspace || '', permissions: res.permissions || [], error: '' })
 } catch (e) {
  pluginState.workspacePerms.set(id, { sessionId: sid, workspace: '', permissions: [], error: e.message || String(e) })
 }
}

async function loadPluginDetailDoc(id) {
 const p = pluginState.list.find(x => x.id === id)
 const cached = pluginState.detailCache.get(id)
 if (cached && cached.digest === p?.digest) return cached
 try {
  const res = await api('plugins', { action: 'detail', id, lang: 'zh-CN' })
  const entry = { digest: p?.digest || '', markdown: res.markdown || '', path: res.path || '' }
  pluginState.detailCache.set(id, entry)
  return entry
 } catch (e) {
  const entry = { digest: p?.digest || '', markdown: '', path: '', error: e.message || String(e) }
  pluginState.detailCache.set(id, entry)
  return entry
 }
}

async function loadPluginDiagnostics(id) {
 try {
  const [logs, errors] = await Promise.all([
   api('plugins', { action: 'logs', id }).catch(() => ({ entries: [] })),
   api('plugins', { action: 'errors', id }).catch(() => ({ entries: [] })),
  ])
  pluginState.logsCache.set(id, { logs: logs.entries || [], errors: errors.entries || [] })
 } catch {}
}

function resolveDocRelPath(docPath, dest) {
 if (!dest || /^(https?:|data:|javascript:|mailto:|#)/i.test(dest)) return null
 const clean = String(dest).split(/[?#]/)[0].replace(/\\/g, '/')
 if (!clean) return null
 const baseParts = clean.startsWith('/') ? [] : String(docPath || '').replace(/\\/g, '/').split('/').slice(0, -1)
 const parts = [...baseParts, ...clean.replace(/^\/+/, '').split('/')]
 const stack = []
 for (const seg of parts) {
  if (!seg || seg === '.') continue
  if (seg === '..') { if (!stack.length) return null; stack.pop() }
  else stack.push(seg)
 }
 return stack.length ? stack.join('/') : null
}

async function hydrateReadmeImages(container, pluginId, docPath) {
 revokeReadmeBlobs()
 const imgs = [...container.querySelectorAll('img[data-doc-src]')]
 for (const img of imgs) {
  const raw = img.getAttribute('data-doc-src') || ''
  const rel = resolveDocRelPath(docPath, raw)
  if (!rel) { img.alt = (img.alt || '外部图片已拦截'); continue }
  const encoded = rel.split('/').map(encodeURIComponent).join('/')
  try {
   const blob = await api('plugin-dev/image/' + encodeURIComponent(pluginId) + '/' + encoded, null, true)
   if (!img.isConnected) continue
   const url = URL.createObjectURL(blob)
   pluginState.readmeBlobs.push(url)
   img.src = url
   img.classList.remove('extReadmeImgPending')
   img.classList.add('extReadmeImg')
  } catch {
   img.alt = (img.alt || rel) + '（图片不可用）'
  }
 }
}

// ===== Extensions Center UI =====
function openExtensionsCenter() {
 close()
 if (window.moduHelmNative && !nativeChild && nativeOut.has('dialog:plugins')) {
  api('window', { action: 'focusChild', label: nativeOut.get('dialog:plugins').label }).catch(() => {})
  return
 }
 const old = winMap.get('plugins')
 if (old) {
  front7(old)
  if (pluginState.view === 'market' && !pluginState.catalog) loadCatalog()
  else refreshPlugins(false)
  return
 }
 prefSizes.plugins = [1060, 690]
 const w = window7('plugins', '扩展中心', '<div class="extCenter"></div>')
 renderExtensionsCenter(w)
 refreshPlugins(false)
 if (pluginState.view === 'market') loadCatalog()
}

function filteredPlugins() {
 const q = pluginState.query.trim().toLowerCase()
 return pluginState.list.filter(p => {
  if (pluginState.filter !== 'all' && p.source !== pluginState.filter) return false
  if (!q) return true
  return [p.id, p.manifest?.name, p.source, p.manifest?.contributions?.panel?.title, p.manifest?.contributions?.tool?.description].join(' ').toLowerCase().includes(q)
 })
}

function resolveTrustTier(p, context = 'installed', selectedSrc = '') {
 const idObj = p?.identity
 if (idObj && typeof idObj === 'object') {
  const origin = idObj.trustOrigin
  const fp = String(idObj.publisherFingerprint || p?.publisher?.fingerprint || '')
  const fpShort = fp ? fp.slice(0, 8) + '…' : ''
  if (origin === 'builtin' && idObj.officialVerified !== false) {
   return { cls: 'tier-builtin', icon: 'ShieldCheck', label: '官方内置', title: '宿主受保护内置核心组件（宿主加密认证）' }
  }
  if (origin === 'official-signed' && idObj.officialVerified === true) {
   return { cls: 'tier-signed', icon: 'Lock', label: fpShort ? '官方签名 · ' + fpShort : '官方签名', title: '已通过内置官方 Ed25519 公钥验签' + (fp ? ' · 指纹 ' + fp : '') }
  }
  if (origin === 'official-catalog') {
   return { cls: 'tier-catalog-official', icon: 'Globe', label: '官方目录', title: '来自官方插件索引目录，安装下载时执行校验' }
  }
  if (origin === 'development' || idObj.development === true) {
   return { cls: 'tier-dev', icon: 'FolderCode', label: '第三方 · 本地开发', title: '本机开发目录绑定（非官方签名发布）' }
  }
  if (idObj.signatureStatus === 'invalid') {
   return { cls: 'tier-thirdparty', icon: 'ShieldAlert', label: '第三方 · 验签失败', title: '签名校验未通过' }
  }
  return { cls: 'tier-thirdparty', icon: 'ShieldAlert', label: '第三方', title: '第三方扩展来源（未通过官方公钥验签）' }
 }

 if (context === 'market') {
  const isOfficial = !!p?.official && (selectedSrc === 'official' || selectedSrc === 'mirror')
  if (isOfficial) return { cls: 'tier-catalog-official', icon: 'Globe', label: '官方目录', title: '官方索引目录项，点击预览安装后下载并校验签名与摘要' }
  return { cls: 'tier-thirdparty', icon: 'ShieldAlert', label: '第三方目录', title: '来自自定义第三方索引目录' }
 }
 if (p?.source === 'builtin') return { cls: 'tier-builtin', icon: 'ShieldCheck', label: '官方内置', title: '宿主受保护内置核心组件' }
 if (p?.source === 'official') {
  if (p?.publisher?.fingerprint && p?.publisher?.status !== 'invalid') {
   const fpShort = String(p.publisher.fingerprint).slice(0, 8) + '…'
   return { cls: 'tier-signed', icon: 'Lock', label: '官方签名 · ' + fpShort, title: '已通过发布者 Ed25519 公钥验签 · 指纹 ' + p.publisher.fingerprint }
  }
  return { cls: 'tier-catalog-official', icon: 'Globe', label: '官方来源', title: '来自官方目录源' }
 }
 if (p?.source === 'development') return { cls: 'tier-dev', icon: 'FolderCode', label: '本地开发', title: '本机开发目录绑定' }
 if (p?.source === 'experimental') return { cls: 'tier-thirdparty', icon: 'FlaskConical', label: '实验性', title: '实验性扩展' }
 return { cls: 'tier-thirdparty', icon: 'ShieldAlert', label: '第三方', title: '第三方扩展来源' }
}

function trustBadgeHTML(p, context = 'installed', selectedSrc = '') {
 const t = resolveTrustTier(p, context, selectedSrc)
 return `<span class="extBadge ${t.cls}" title="${esc(t.title)}">${I(t.icon)}<span>${esc(t.label)}</span></span>`
}

function shortSourceLabel(url, selectedSrc = '') {
 if (selectedSrc === 'mirror') return 'jsDelivr 镜像 · CN'
 if (selectedSrc === 'official') return 'GitHub Raw · 官方主源'
 try {
  const u = new URL(url)
  return u.host
 } catch {
  return catalogSourceLabel(selectedSrc || 'official')
 }
}

function pluginBadgesHTML(p) {
 const parts = [trustBadgeHTML(p, 'installed')]
 if (p.available) parts.push('<span class="extBadge status-on">已启用</span>')
 else if (p.failures >= 3) parts.push('<span class="extBadge crypto-warn">故障已停用</span>')
 else parts.push('<span class="extBadge status-off">已停用</span>')
 if (p.trusted) parts.push('<span class="extBadge crypto-ok">已信任</span>')
 const upd = pluginState.updateCache.get(p.id)
 if (upd?.available) parts.push(`<span class="chip upd">可更新 v${esc(upd.manifest?.version || '')}</span>`)
 return parts.join('')
}

function normalizeHexColor(v, fallback = '#6ea8ff') {
 const s = String(v || '').trim()
 if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase()
 if (/^#[0-9a-fA-F]{3}$/.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase()
 return fallback
}

function renderSettingsTabHTML(p) {
 const schema = p.manifest?.settingsSchema
 if (!schema?.groups?.length) {
  return `<div class="extCard"><p class="muted">此插件未声明可视化设置项（<code>settingsSchema</code>）。如需自定义外观或偏好，可查看插件自身面板或挂件内菜单。</p></div>`
 }
 const cached = pluginState.settingsCache.get(p.id)
 const vals = cached?.values || {}
 return schema.groups.map(g => {
  const fieldsHTML = (g.fields || []).map(f => {
   const v = vals[f.key] !== undefined ? vals[f.key] : f.default
   const scopeChip = f.scope === 'instance' ? '<span class="chip">实例级</span>' : '<span class="chip">全局</span>'
   let ctrl = ''
   if (f.type === 'boolean') {
    ctrl = `<input type="checkbox" class="extSetInput" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="boolean" ${v ? 'checked' : ''}>`
   } else if (f.type === 'select') {
    ctrl = `<select class="extSetInput" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="select">${(f.options || []).map(opt => `<option value="${esc(opt)}" ${String(v) === String(opt) ? 'selected' : ''}>${esc(opt)}</option>`).join('')}</select>`
   } else if (f.type === 'slider') {
    ctrl = `<div class="row extSliderWrap"><input type="range" class="extSetInput" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="number" min="${esc(f.min ?? 0)}" max="${esc(f.max ?? 100)}" value="${esc(v)}"><span class="extSliderVal">${esc(v)}</span></div>`
   } else if (f.type === 'number') {
    ctrl = `<input type="number" class="extSetInput" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="number" ${f.min != null ? `min="${esc(f.min)}"` : ''} ${f.max != null ? `max="${esc(f.max)}"` : ''} value="${esc(v)}">`
   } else if (f.type === 'color') {
    const hex = normalizeHexColor(v, normalizeHexColor(f.default, '#6ea8ff'))
    ctrl = `<div class="extColorWidget"><div class="extColorMain"><label class="extColorSwatch" style="background:${esc(hex)}" title="点击打开系统取色器"><input type="color" class="extSetInput extColorNative" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="color" value="${esc(hex)}" aria-label="${esc(f.title || '颜色')}取色器"></label><input type="text" class="extColorHex" data-ext-color-hex="${esc(p.id)}" data-key="${esc(f.key)}" maxlength="7" spellcheck="false" value="${esc(hex.toUpperCase())}" aria-label="${esc(f.title || '颜色')} HEX 值"></div></div>`
   } else if (f.type === 'textarea') {
    ctrl = `<textarea class="extSetInput" rows="3" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="string">${esc(v ?? '')}</textarea>`
   } else {
    ctrl = `<input type="text" class="extSetInput" data-ext-set="${esc(p.id)}" data-key="${esc(f.key)}" data-ftype="string" value="${esc(v ?? '')}">`
   }
   const isBlock = f.type === 'textarea'
   return `<div class="extSetField ${isBlock ? 'block' : 'between'}">
    <div class="extSetMeta"><b>${esc(f.title)} ${scopeChip}</b>${f.description ? `<small>${esc(f.description)}</small>` : ''}</div>
    <div class="extSetCtrl">${ctrl}</div>
   </div>`
  }).join('')
  return `<div class="extCard">
   <div class="between"><b>${esc(g.title)}</b></div>
   ${g.description ? `<p class="muted extTiny">${esc(g.description)}</p>` : ''}
   <div class="extSetList">${fieldsHTML}</div>
  </div>`
 }).join('') + `<div class="row wrap">${btn('extResetSettings:' + p.id, '恢复默认设置', 'RotateCcw', 'box mini')}</div>`
}

function renderSlotsTabHTML(p) {
 const mySlots = (pluginState.slots || []).filter(s => s.pluginId === p.id)
 if (!mySlots.length) {
  return `<div class="extCard"><p class="muted">此插件未提供界面入口（仅包含后台或工具能力）。</p></div>`
 }
 const prov = pluginState.takeover?.['session.context']
 const rowsHTML = mySlots.map(s => {
  const locLabel = LOCATION_LABELS[s.location] || s.location
  const aliasNote = s.alias ? ` · 快捷命令 <code>/${esc(s.alias)}</code>` : ''
  const autoNote = s.id === '_auto' ? ' <span class="chip">自动归类</span>' : ''
  return `<label class="extSetField between">
   <div class="extSetMeta">
    <b>${I(s.icon || 'Puzzle')}<span>${esc(s.title)}</span>${autoNote}</b>
    <small>${esc(locLabel)} · ${s.binding === 'session' ? '固定会话' : '跟随当前会话'}${aliasNote}</small>
   </div>
   <div class="extSetCtrl"><input type="checkbox" data-ext-slot="${esc(p.id)}" data-slot-id="${esc(s.id)}" ${s.visible ? 'checked' : ''}></div>
  </label>`
 }).join('')

 const replaceable = mySlots.filter(s => s.replaces === 'session.context')
 const takeoverHTML = replaceable.length ? `<div class="extCard">
  <b>内置入口接管（由你主动决定，默认关闭）</b>
  ${replaceable.map(s => {
   const on = !!(prov && prov.pluginId === p.id && prov.slotId === s.id)
   const other = prov && (prov.pluginId !== p.id || prov.slotId !== s.id) ? `<small class="warnText">当前由 <code>${esc(prov.pluginId)}</code> 接管，开启此处将切换接管提供者。</small>` : ''
   return `<label class="extSetField between">
    <div class="extSetMeta">
     <b>使用「${esc(p.manifest?.name || p.id)}」接管会话栏「上下文」与 <code>/context</code></b>
     <small>开启后点击会话栏「上下文」将直接打开此扩展；原生上下文快览仍可在会话「···」更多菜单随时使用，禁用或卸载扩展后自动恢复原生。</small>
     ${other}
    </div>
    <div class="extSetCtrl"><input type="checkbox" data-ext-takeover="${esc(p.id)}" data-slot-id="${esc(s.id)}" ${on ? 'checked' : ''} ${p.available ? '' : 'disabled'}></div>
   </label>`
  }).join('')}
 </div>` : ''

 return `<div class="extCard">
  <div class="between"><b>界面入口显示偏好</b><span class="chip">宿主独立保存</span></div>
  <p class="muted extTiny">由宿主管理并持久化，插件自身无法修改显示位置或自动接管宿主按钮。</p>
  <div class="extSetList">${rowsHTML}</div>
 </div>${takeoverHTML}`
}

function renderReadmeTabHTML(p) {
 const doc = pluginState.detailCache.get(p.id)
 if (!doc) return `<div class="extCard"><p class="muted">正在读取插件说明文档 (README)…</p></div>`
 if (doc.error) return `<div class="extCard"><p class="muted">未能读取说明文档：${esc(doc.error)}</p></div>`
 if (!doc.markdown) return `<div class="extCard"><p class="muted">此插件未附带 README.md 或 locale 详细介绍文档。</p></div>`
 return `<div class="extCard extReadmeCard">
  <div class="between"><small class="muted">文档路径：<code>${esc(doc.path || 'README.md')}</code></small><small class="muted">已禁用原始 HTML 与外部图片</small></div>
  <div class="msg prose extReadmeBody" data-readme-plugin="${esc(p.id)}" data-readme-path="${esc(doc.path || 'README.md')}">${chatMarkdown.renderPluginDoc(doc.markdown)}</div>
 </div>`
}

function renderPermsAndDiagTabHTML(p) {
 const perms = p.manifest?.permissions || []
 const regularPerms = perms.filter(x => !WORKSPACE_PERMS.has(x))
 const wsDeclared = perms.filter(x => WORKSPACE_PERMS.has(x))
 const grants = new Set(p.grants || [])
 const wsInfo = pluginState.workspacePerms.get(p.id)
 const wsGranted = new Set(wsInfo?.permissions || [])
 const hasTool = !!p.manifest?.contributions?.tool
 const diag = pluginState.logsCache.get(p.id) || { logs: [], errors: [] }

 const permRows = regularPerms.length
  ? regularPerms.map(perm => {
     const [label, desc] = describePerm(perm)
     const ok = grants.has(perm)
     return `<div class="extPermRow between"><div><b>${esc(label)}</b><small>${esc(desc)} (<code>${esc(perm)}</code>)</small></div>${ok ? btn('extRevoke:' + p.id + '|' + perm, '撤销', 'ShieldOff', 'mini box') : btn('extGrant:' + p.id + '|' + perm, '授予', 'ShieldCheck', 'mini primary')}</div>`
    }).join('')
  : (!wsDeclared.length ? '<p class="muted">此插件未申请额外权限（仅可使用基础隔离展示与主题变量）。</p>' : '<p class="muted">无常规能力权限；隐私数据权限见下方工作区授权。</p>')

 const wsCard = wsDeclared.length ? `<div class="extCard">
  <div class="between"><b>工作区隐私授权（按指定工作区单独生效）</b><span class="chip accent">不随其他工作区继承</span></div>
  ${wsInfo?.workspace
    ? `<p class="muted extTiny">当前活动会话主工作区：<code>${esc(wsInfo.workspace)}</code></p>`
    : `<p class="muted extTiny">${esc(wsInfo?.error || '正在读取当前会话工作区…')}</p>`}
  <div class="extPermList">${wsDeclared.map(perm => {
   const [label, desc] = describePerm(perm)
   const ok = wsGranted.has(perm)
   const disabled = !wsInfo?.workspace
   return `<div class="extPermRow between"><div><b>${esc(label)}</b><small>${esc(desc)} (<code>${esc(perm)}</code>)</small></div>${disabled ? '<span class="chip">需先绑定工作区</span>' : (ok ? btn('extWsRevoke:' + p.id + '|' + perm, '撤销此工作区授权', 'ShieldOff', 'mini box') : btn('extWsGrant:' + p.id + '|' + perm, '授予当前工作区', 'ShieldCheck', 'mini primary'))}</div>`
  }).join('')}</div>
  <p class="muted extTiny">切换工作区后不会自动扩大授权范围；插件升级或内容变化后需重新确认。</p>
 </div>` : ''

 return `
  <div class="extCard">
   <div class="between"><b>权限与信任</b><label class="row extTrustToggle"><input type="checkbox" data-ext-trust="${esc(p.id)}" ${p.trusted ? 'checked' : ''}><span>信任当前版本摘要</span></label></div>
   <div class="extPermList">${permRows}</div>
   <p class="muted extTiny">内容摘要：<code>${esc((p.digest || '').slice(0, 20))}…</code> · 若插件内容或权限变更，原信任自动失效并需重新确认。</p>
  </div>
  ${wsCard}
  ${hasTool ? `<div class="extCard">
   <b>外部工具测试（受限子进程 · ${esc(p.manifest.contributions.tool.protocol || 'mcp')}）</b>
   <p class="muted extTiny">${esc(p.manifest.contributions.tool.description || '')}。进程运行在 Windows Low IL + 写入受限令牌下（通用读取与网络未隔离）。</p>
   <textarea id="extToolInput" rows="2" placeholder="输入测试文本，例如：\nHello ModuHelm\n第二行">Hello ModuHelm\n第二行测试</textarea>
   <div class="row">${btn('extTestTool:' + p.id, '受限测试调用', 'Terminal', 'mini primary')}</div>
   <pre class="extToolOut" id="extToolOut" hidden></pre>
  </div>` : ''}
  <div class="extCard">
   <div class="between"><b>运行诊断与开发重载</b><div class="row">${btn('extReload:' + p.id, '预览开发变更', 'RefreshCw', 'mini box')}${btn('extRefreshDiag:' + p.id, '刷新日志', 'Activity', 'mini box')}</div></div>
   <p class="muted extTiny">捕获插件 iframe 的运行异常与诊断日志，Agent 创造模式可通过 <code>plugin_get_errors</code> 自动读取并修复。</p>
   ${diag.errors.length ? `<div class="extDiagList">${diag.errors.slice(-8).reverse().map(e => `<div class="extDiagRow err"><code>${esc(e.level || 'error')}</code><span>${esc(e.message)}</span></div>`).join('')}</div>` : '<small class="muted">暂无运行错误记录。</small>'}
   ${diag.logs.length ? `<details><summary>最近日志（${diag.logs.length} 条）</summary><div class="extDiagList">${diag.logs.slice(-10).reverse().map(e => `<div class="extDiagRow"><code>${esc(e.level || 'info')}</code><span>${esc(e.message)}</span></div>`).join('')}</div></details>` : ''}
  </div>
 `
}

function publisherFacts(p,installed=false){
 const o=p.delivery||p.origin||{},fp=p.publisher?.fingerprint
 const fact=(label,v)=>'<div><span>'+label+'</span><code>'+esc(v||'无')+'</code></div>'
 return '<div class="extSecurity">'+
  fact('目录索引',o.registryUrl)+fact('镜像或下载地址',o.lastDownload||o.bundleUrl||o.url||(o.kind==='local-dev'?'开发目录':'本地包'))+
  fact('下载字节 SHA-256',p.downloadSha256||p.sha256||o.downloadSha256)+fact('包内容摘要 SHA-256',p.digest)+
  fact('发布者公钥 · '+(p.publisher?.status==='invalid'?'验签失败':fp?'Ed25519 验签通过 · '+(p.publisherTrusted?'已核实':'尚未信任'):'未签名'),fp||'无公钥身份')+
  fact('执行授权',installed?(p.trusted?'已信任当前摘要':'未信任当前摘要')+(p.enabled?' · 已启用':' · 已停用'):p.installed&&!p.resetsAuthorization?'仅保留现有授权范围':'默认无授权')+'</div>'
}
function updateReview(v){
 const perm=names=>esc(names?.map(x=>describePerm(x)[0]+' ('+x+')').join('、')||'无')
 const data=v.data||{}
 return `<div class="extCard extReview">
  <b>更新审查 · v${esc(v.currentVersion)} → v${esc(v.manifest.version)}</b>
  <div class="extFacts">
   <div><span>新版已请求权限</span><b>${perm(v.requested)}</b></div>
   <div><span>过去实际授予（含工作区）</span><b>${perm(v.granted)}</b></div>
   <div><span>新版新增权限</span><b>${perm(v.added)}</b></div>
   <div><span>数据结构与回退</span><b>${data.changed?esc(data.before??'未声明')+' → '+esc(data.after??'未声明')+' · '+(data.rollbackSafe?'发布者声明可回退':'不可安全回退，已阻止'):'未声明变化 · 可回退代码'}</b></div>
  </div>
  <p>${v.resetsAuthorization?'公钥未受信、已更换或缺签。手动更新将停用插件并清空执行信任和全部权限。':'受信公钥一致。仅保留仍在范围内的现有授权，新增权限需另行授予。'}</p>
  ${publisherFacts(v)}
  ${v.notes?'<small>'+esc(v.notes)+'</small>':''}
 </div>`
}
function renderUpdatesTabHTML(p) {
 const origin=p.origin||{},upd=pluginState.updateCache.get(p.id),fp=p.publisher?.fingerprint
 const state=({invalidSignature:'存储签名无效，已停用',pendingActivation:'待激活验证，重启前未完成将恢复旧版',recovered:'中断后已恢复旧版，执行授权已清空',rolledBack:'已回滚，执行授权已清空',active:'已验证激活'})[p.updateState]||'已安装'
 return `
  ${upd?.available?`${updateReview(upd)}
    <div class="row wrap">${btn('extRejectUpdate:'+p.id,'保留旧版','X','box')}
    ${upd.data.rollbackSafe?btn('extApplyUpdate:'+p.id,upd.needsConfirmation?'确认更新':'直接更新','Download','primary'):''}</div>`:''}
  <div class="extCard">
   <div class="between wrap"><b>v${esc(p.manifest.version)} · ${state}</b>
    ${p.source==='development'||origin.url?btn('extCheckUpdate:'+p.id,'检查更新','RefreshCw','mini primary'):btn('extAddJsonPkg','导入本地更新包','FileText','mini box')}</div>
   ${upd&&!upd.available?'<p>'+(upd.replay?'版本重复或低于已验签版本，未应用':'没有可用更新')+'</p>':''}
   ${publisherFacts(p,true)}
   ${fp?(p.publisherTrusted?btn('extPublisher:'+p.id,'撤销发布者信任','ShieldOff','box'):
    `<label>通过独立渠道核对后，输入完整公钥指纹<input id="extFingerprint" autocomplete="off" spellcheck="false" maxlength="64"></label>
    <small>仅在本插件内信任该密钥。来源名称和目录标记不能证明身份，不授予执行权限。</small>
    ${btn('extPublisher:'+p.id,'已核对并信任此公钥','ShieldCheck','box')}`):''}
  </div>
  ${p.source==='thirdParty'?`<div class="extCard">
   <b>配置更新来源</b>
   <p class="muted">仅在主动检查时联网。下载地址不授予发布者信任。</p>
   <label>来源类型<select id="extOriginKind">${[['url','HTTPS 静态 JSON 源'],['github','GitHub Raw 源'],['official','官方源']].map(([k,l])=>`<option value="${k}" ${origin.kind===k?'selected':''}>${l}</option>`).join('')}</select></label>
   <label>更新清单地址<input id="extOriginUrl" value="${esc(origin.updateUrl||origin.url||'')}"></label>
   <div class="row">${btn('extSaveOrigin:'+p.id,'保存来源设置','Save','mini box')}</div>
  </div>`:''}`
}


function renderMarketViewHTML() {
 const srcs = pluginState.catalogSources?.sources || {}
 const selectedSrc = pluginState.catalogSources?.selected || pluginState.catalog?.sourceId || 'official'
 const srcKeys = Object.keys(srcs).length ? Object.keys(srcs) : ['official', 'mirror']
 const installedIds = new Set(pluginState.list.map(p => p.id))
 const cat = pluginState.catalog
 const q = pluginState.query.trim().toLowerCase()
 const items = (cat?.plugins || []).filter(item => !q || [item.id, item.name, item.description, item.publisher].join(' ').toLowerCase().includes(q))
 const isLoading = !!pluginState.catalogLoading

 const offlineBanner = !isLoading && cat?.offline
  ? `<div class="extSafeBanner"><b>插件源当前离线或不可达</b>：${esc(cat.message || '请切换镜像源、检查系统代理，或使用「+ 添加插件」从 GitHub / HTTPS / 本地目录安装。')}</div>`
  : ''

 const gridHTML = items.length
  ? `<div class="extMarketGrid">${items.map(item => {
     const installed = installedIds.has(item.id)
     const previewBusy = pluginState.previewingIds.has(item.id)
     const hasSha = typeof item.sha256 === 'string' && item.sha256.length === 64
     const actionBtn = installed
      ? '<span class="extBadge status-on">' + I('Check') + '<span>已安装</span></span>'
      : item.offline
       ? '<span class="extBadge status-off">离线目录项</span>'
       : previewBusy
        ? '<button type="button" class="mini primary is-busy" disabled><span class="extBtnSpinner"></span><span>下载校验中…</span></button>'
        : btn('extMarketInstall:' + item.id, '预览安装', 'Download', 'mini primary')
     const srcLabel = shortSourceLabel(item.bundleUrl || cat?.registryUrl || '', selectedSrc)
     return `<article class="extMarketCard">
      <div class="extMarketCardHead">
       <div class="extMarketIdBlock">
        <span class="extRowIcon">${I(item.id === 'jiqimao-widget' ? 'Sparkles' : item.id === 'context-insights' ? 'ChartNoAxesCombined' : 'Package')}</span>
        <div class="extMarketTitles">
         <b title="${esc(item.name || item.id)}">${esc(item.name || item.id)}</b>
         <small><code>${esc(item.id)}</code>${item.version ? ' · v' + esc(item.version) : ''}</small>
        </div>
       </div>
       ${actionBtn}
      </div>
      <p class="extMarketDesc">${esc(item.description || (item.offline ? '官方推荐扩展；联网接入官方源或镜像源后即可一键预览并安装。' : '暂无简介'))}</p>
      <div class="row wrap extMarketMeta">
       ${trustBadgeHTML(item, 'market', selectedSrc)}
       ${hasSha ? `<span class="extBadge crypto-ok">${I('ShieldCheck')}<span>SHA-256 校验</span></span>` : (!item.offline ? '<span class="extBadge crypto-warn">未提供摘要</span>' : '')}
      </div>
      <div class="extMarketFoot">
       <span class="extSourcePill" title="${esc(item.bundleUrl || cat?.registryUrl || srcLabel)}">${I('Globe')}<span>${esc(srcLabel)}</span></span>
       ${item.publisher ? `<span class="extMarketPublisher">${esc(item.publisher)}</span>` : ''}
      </div>
     </article>`
    }).join('')}</div>`
  : `<div class="extCard"><p class="muted">${isLoading ? '正在加载目录…' : '当前安装源暂无匹配的插件条目。可点击右上角「+ 添加插件」输入插件 ID、GitHub 仓库、HTTPS 直链或本地目录。'}</p></div>`

 return `
  <div class="extMarketBar between wrap">
   <div class="row wrap">
    <label class="row extSourcePick"><span class="muted">索引源</span><select id="extCatalogSource" ${isLoading ? 'disabled' : ''}>${srcKeys.map(k => `<option value="${esc(k)}" ${k === selectedSrc ? 'selected' : ''}>${esc(catalogSourceLabel(k))}</option>`).join('')}</select></label>
    ${btn('extCatalogAddSource', '添加自定义源', 'Globe', 'mini box')}
    <button type="button" class="mini box${isLoading ? ' is-busy' : ''}" data-a="extCatalogRefresh" ${isLoading ? 'disabled' : ''}>${isLoading ? '<span class="extBtnSpinner"></span>' : I('RefreshCw')}<span>${isLoading ? '拉取中…' : '刷新目录'}</span></button>
   </div>
   <small class="muted extRegistryMeta" title="${esc(cat?.registryUrl || '')}">${cat?.registryUrl ? `索引：<code>${esc(shortSourceLabel(cat.registryUrl, selectedSrc))}</code>` : '仅在手动点击时联网拉取 · 绝不执行安装期脚本'}</small>
  </div>
  ${selectedSrc === 'mirror' ? '<div class="extMirrorNote">' + I('Info') + '<span><strong>中国大陆镜像 (jsDelivr)</strong>：加速拉取官方目录与官方仓库插件包；第三方直链仍使用原地址，失败不自动切源。</span></div>' : ''}
  ${offlineBanner}
  <div class="extMarketStage${isLoading ? ' is-loading' : ''}">
   <div class="extMarketScroll">${gridHTML}</div>
   <div class="extMarketLoadingOverlay" aria-live="polite" aria-busy="${isLoading ? 'true' : 'false'}">
    <div class="extLoadingPillCard">
     <span class="extSpinner" aria-hidden="true"></span>
     <div class="extLoadingCopy">
      <b>正在获取插件目录…</b>
      <small>${esc(catalogSourceLabel(selectedSrc))}</small>
     </div>
    </div>
   </div>
  </div>
 `
}

function renderExtensionsCenter(win = winMap.get('plugins')) {
 if (!win || !win.isConnected) return
 const root = win.querySelector('.extCenter')
 if (!root) return

 const isMarket = pluginState.view === 'market'
 const filters = [
  ['all', '全部'],
  ['builtin', '内置'],
  ['official', '官方'],
  ['experimental', '实验性'],
  ['thirdParty', '第三方'],
  ['development', '本地开发'],
 ]

 let mainHTML = ''
 if (isMarket) {
  mainHTML = renderMarketViewHTML()
 } else {
  const rows = filteredPlugins()
  const sel = pluginState.list.find(x => x.id === pluginState.selected) || rows[0] || null
  if (sel) pluginState.selected = sel.id

  const listHTML = rows.map(p => {
   const upd = pluginState.updateCache.get(p.id)
   return `<div class="extRow ${sel?.id === p.id ? 'sel' : ''} ${p.available ? '' : 'off'}" data-a="extSelect:${esc(p.id)}">
    <div class="extRowIcon">${I(p.manifest?.contributions?.tool ? 'Terminal' : p.manifest?.contributions?.widget ? 'Sparkles' : 'Puzzle')}</div>
    <div class="extRowInfo">
     <div class="between"><b class="ellipsis">${esc(p.manifest?.name || p.id)}</b><span class="row" style="gap:5px">${upd?.available ? '<i class="extUpdDot" title="发现可用更新"></i>' : ''}<small class="muted">v${esc(p.manifest?.version || '1.0.0')}</small></span></div>
     <div class="row wrap extRowMeta">${pluginBadgesHTML(p)}</div>
    </div>
   </div>`
  }).join('') || '<p class="muted pad">当前筛选条件下暂无已安装插件。可切换到「插件市场」发现并安装官方扩展。</p>'

  let detailHTML = '<div class="pad muted">请选择左侧插件，或点击「插件市场」/「+ 添加插件」从网络、GitHub、本地目录安装或唤起 Agent 创造模式。</div>'
  if (sel) {
   const c = sel.manifest?.contributions || {}
   const hasWeb = !!c.web
   const hasPanel = !!c.panel
   const hasWidget = !!c.widget
   const canDesktop = hasWidget && (sel.grants || []).includes('widget.desktop') && pluginState.caps?.platform?.extensions?.desktopWidgets
   const hasSettings = !!sel.manifest?.settingsSchema?.groups?.length
   const hasWsPerms = (sel.manifest?.permissions || []).some(x => WORKSPACE_PERMS.has(x))
   const tab = pluginState.detailTab
   const tabBtns = [
    ['settings', '设置', 'SlidersHorizontal'],
    ['slots', '界面入口', 'Compass'],
    ['readme', '概述', 'BookOpen'],
    ['perms', '权限与诊断', 'ShieldCheck'],
    ['updates', '来源与更新', 'RefreshCw'],
   ].map(([k, label, icon]) => `<button type="button" class="extTabBtn ${tab === k ? 'sel' : ''}" data-a="extDetailTab:${k}">${I(icon)}<span>${label}</span>${k === 'updates' && pluginState.updateCache.get(sel.id)?.available ? '<i class="extUpdDot"></i>' : ''}</button>`).join('')

   let tabBody = ''
   if (tab === 'settings') tabBody = renderSettingsTabHTML(sel)
   else if (tab === 'slots') tabBody = renderSlotsTabHTML(sel)
   else if (tab === 'readme') tabBody = renderReadmeTabHTML(sel)
   else if (tab === 'perms') tabBody = renderPermsAndDiagTabHTML(sel)
   else tabBody = renderUpdatesTabHTML(sel)

   detailHTML = `
    <div class="extHead between wrap">
     <div>
      <div class="row wrap" style="gap:8px"><h3>${esc(sel.manifest?.name || sel.id)}</h3>${trustBadgeHTML(sel, 'installed')}</div>
      <p class="muted extSub">ID: <code>${esc(sel.id)}</code> · 版本 <code>v${esc(sel.manifest?.version || '1.0.0')}</code> · Schema v${esc(sel.manifest?.schemaVersion || 1)} · ${esc(SOURCE_LABELS[sel.source] || sel.source)}</p>
     </div>
     <div class="row wrap">
      ${sel.available ? btn('extDisable:' + sel.id, '禁用', 'PowerOff', 'box') : btn('extEnable:' + sel.id, '启用', 'Power', 'primary')}
      ${(hasPanel || hasWeb) && sel.available ? btn('extOpenDock:' + sel.id, '在主区打开面板', 'PanelRight', 'box') : ''}
      ${hasWidget && sel.available ? btn('extOpenAppWidget:' + sel.id, appWidgets.has(sel.id) ? '已显示挂件' : '打开应用内挂件', 'Sparkles', 'box') : ''}
      ${canDesktop && sel.available ? btn('extOpenDesktopWidget:' + sel.id, '弹到独立桌面窗', 'ExternalLink', 'box') : ''}
      ${sel.canRollback ? btn('extRollback:' + sel.id, '回滚旧版', 'Undo2', 'box') : ''}
      ${sel.source !== 'builtin' ? btn('extUninstall:' + sel.id, '卸载', 'Trash2', 'box danger') : ''}
     </div>
    </div>
    <div class="extTabs">${tabBtns}</div>
    <div class="extTabPane">${tabBody}</div>
   `
   if (tab === 'settings' && hasSettings && !pluginState.settingsCache.has(sel.id)) {
    loadPluginSettings(sel.id).then(() => renderExtensionsCenter(win))
   }
   if (tab === 'readme' && (!pluginState.detailCache.has(sel.id) || pluginState.detailCache.get(sel.id).digest !== sel.digest)) {
    loadPluginDetailDoc(sel.id).then(() => renderExtensionsCenter(win))
   }
   if (tab === 'perms') {
    if (!pluginState.logsCache.has(sel.id)) loadPluginDiagnostics(sel.id).then(() => renderExtensionsCenter(win))
    if (hasWsPerms && pluginState.workspacePerms.get(sel.id)?.sessionId !== (cur()?.id || '')) {
     loadWorkspacePermissions(sel.id).then(() => renderExtensionsCenter(win))
    }
   }
  }

  mainHTML = `
   <div class="extSubFilters row wrap">
    <div class="segments">${filters.map(([k, label]) => `<button type="button" class="${pluginState.filter === k ? 'sel' : ''}" data-a="extFilter:${k}">${label}</button>`).join('')}</div>
   </div>
   <div class="extSplit">
    <aside class="extList">${listHTML}</aside>
    <section class="extDetail">${detailHTML}</section>
   </div>
  `
 }

 root.innerHTML = `
  <div class="extTop between wrap">
   <div class="segments extViewSwitch">
    <button type="button" class="${!isMarket ? 'sel' : ''}" data-a="extView:installed">已安装 <span class="extSegCount">${pluginState.list.length}</span></button>
    <button type="button" class="${isMarket ? 'sel' : ''}" data-a="extView:market">插件市场</button>
   </div>
   <div class="extTopActions">
    <div class="search extSearch">${I('Search')}<input id="extQuery" value="${esc(pluginState.query)}" placeholder="${isMarket ? '搜索目录插件名称或 ID' : '搜索已安装插件名称、ID 或能力'}"></div>
    ${btn('extRefresh', '刷新', 'RefreshCw', 'box extTopBtn')}
    ${btn('extAddUnified', '添加插件', 'Plus', 'primary extTopBtn')}
   </div>
  </div>
  ${pluginState.safeMode ? '<div class="extSafeBanner">安全模式已开启：所有第三方与本地开发插件均不会激活，你仍可在此管理、回滚或卸载它们。</div>' : ''}
  ${mainHTML}
 `

 const qInput = root.querySelector('#extQuery')
 if (qInput) {
  qInput.oninput = () => {
   pluginState.query = qInput.value
   const pos = qInput.selectionStart
   renderExtensionsCenter(win)
   const again = win.querySelector('#extQuery')
   if (again) { again.focus(); try { again.setSelectionRange(pos, pos) } catch {} }
  }
 }
 const srcSel = root.querySelector('#extCatalogSource')
 if (srcSel) {
  srcSel.onchange = () => {
   const next = srcSel.value
   catalogSourceUserChosen = true
   catalogSourcesSeq++
   pluginState.catalogSources = { ...(pluginState.catalogSources || { sources: {} }), selected: next }
   writeSavedCatalogSource(next)
   pluginState.catalogLoading = true
   renderExtensionsCenter(win)
   api('plugins', { action: 'catalog.set', sourceId: next })
    .then(cfg => {
     if (cfg?.sources) pluginState.catalogSources = { ...cfg, selected: next }
     return loadCatalog(next)
    })
    .catch(err => {
     pluginState.catalogLoading = false
     renderExtensionsCenter(win)
     reportError(err)
    })
  }
 }
 const readmeBody = root.querySelector('.extReadmeBody')
 if (readmeBody) {
  hydrateReadmeImages(readmeBody, readmeBody.dataset.readmePlugin, readmeBody.dataset.readmePath)
 }
}

// ===== Unified「添加插件」Dialog (Plugin ID / GitHub / HTTPS / Local Dir / JSON / Creator) =====
function openUnifiedAddPluginModal() {
 close()
 const srcs = pluginState.catalogSources?.sources || {}
 const selectedSrc = pluginState.catalogSources?.selected || 'official'
 const srcKeys = Object.keys(srcs).length ? Object.keys(srcs) : ['official', 'mirror']
 prefSizes.extAddModal = [620, 440]
 dialog('extAddModal', '添加插件', `
  <div class="stack extAddUnified">
   <p class="muted">输入插件 ID、GitHub 仓库地址（<code>owner/repo</code>）、HTTPS <code>.bundle.json</code> 直链或本地开发目录路径。</p>
   <div class="row">
    <input id="extAddInput" class="grow" placeholder="例如 context-insights 或 jiqimao-widget" spellcheck="false">
    ${btn('extBrowseUnifiedDir', '本地目录', 'FolderOpen', 'box')}
   </div>
   <div class="between wrap">
    <details class="extGuideDetails">
     <summary>插件安装引导和示例</summary>
     <div class="extGuideCard stack">
      <div class="between wrap"><small><b>官方目录插件 ID</b>：直接填入索引中的插件名称，如 <code>context-insights</code> 或 <code>jiqimao-widget</code></small><div class="row"><button type="button" class="mini box" data-fill-add="context-insights">填入上下文洞察</button><button type="button" class="mini box" data-fill-add="jiqimao-widget">填入极其猫</button></div></div>
      <small><b>GitHub 仓库</b>：支持 <code>owner/repo</code>、<code>owner/repo@v1.0.0</code> 或完整仓库地址（拉取 <code>plugin.bundle.json</code>）</small>
      <small><b>HTTPS 直链 / 本地目录</b>：支持无凭据 HTTPS 静态 <code>.bundle.json</code>，或填写绝对目录路径进入本地开发模式</small>
     </div>
    </details>
    <label class="row extSourcePick"><span class="muted">安装源</span><select id="extAddSource">${srcKeys.map(k => `<option value="${esc(k)}" ${k === selectedSrc ? 'selected' : ''}>${esc(catalogSourceLabel(k))}</option>`).join('')}</select></label>
   </div>
   <div class="extSafeBanner">请确认插件来源可信。下载后将先执行静态校验并展示真实来源、摘要、槽位与权限清单，需你手动确认后才会安装，绝不执行任何安装期脚本。</div>
   <div class="between wrap">
    <div class="row wrap">
     ${btn('extAddJsonPkg', '导入 JSON 包', 'FileCode2', 'mini box')}
     ${btn('extOpenCreator', '✦ 让 Agent 创造插件', 'Sparkles', 'mini box')}
    </div>
    ${btn('extSubmitRemotePreview', '下载并预览安装', 'Download', 'primary')}
   </div>
  </div>
 `)
 const w = winMap.get('extAddModal')
 w?.querySelector('#extAddInput')?.focus()
 w?.querySelectorAll('[data-fill-add]').forEach(b => {
  b.onclick = () => {
   const inp = w.querySelector('#extAddInput')
   if (inp) { inp.value = b.dataset.fillAdd; inp.focus() }
  }
 })
}

function openAddCustomSourceModal() {
 prefSizes.extCustomSource = [520, 320]
 dialog('extCustomSource', '添加自定义插件索引源', `
  <div class="stack">
   <p class="muted">自定义只读索引源仅展示为「自定义来源」，不会获得宿主官方徽章。仅支持无凭据 HTTPS 地址。</p>
   <label>来源 ID（小写字母/数字/连字符）<input id="extSrcId" placeholder="例如 community-cn" maxlength="40"></label>
   <label>索引 JSON 地址<input id="extSrcUrl" placeholder="https://example.org/moduhelm/registry.json"></label>
   <div class="row actions">
    ${btn('close', '取消', 'X', 'box')}
    ${btn('extSaveCustomSource', '保存并切换', 'Save', 'primary')}
   </div>
  </div>
 `)
}

async function openRemotePreview({ input, sourceId, sha256, title = '安装插件', busyKey = '' }) {
 if (busyKey && pluginState.previewingIds.has(busyKey)) return
 if (busyKey) {
  pluginState.previewingIds.add(busyKey)
  renderExtensionsCenter()
 }
 close()
 try {
  const payload = { action: 'remote.preview', input }
  if (sourceId) payload.sourceId = sourceId
  if (sha256) payload.sha256 = sha256
  const prev = await api('plugins', payload)
  showInstallPreviewDialog({ prev, remote: true, title })
 } catch (e) {
  dialog('extPreviewErr', '插件获取或校验失败', `<div class="stack">${formatStructuredErrorsHTML(e)}<div class="row actions">${btn('close', '关闭', 'X', 'box')}</div></div>`)
 } finally {
  if (busyKey) {
   pluginState.previewingIds.delete(busyKey)
   renderExtensionsCenter()
  }
 }
}

async function openInstallPreview({ bundle, directory, title = '安装插件' }) {
 close()
 try {
  const payload = directory ? { action:'preview',directory } : typeof bundle==='string'?{action:'preview',bundleText:bundle}:{action:'preview',bundle}
  const prev = await api('plugins', payload)
  showInstallPreviewDialog({ bundle, directory, prev, remote: false, title })
 } catch (e) {
  dialog('extPreviewErr', '插件静态校验未通过', `<div class="stack">${formatStructuredErrorsHTML(e)}<div class="row actions">${btn('close', '关闭', 'X', 'box')}</div></div>`)
 }
}

function describeInstallSourceBadge(prev, directory) {
 if (directory) return '<span class="chip">本地开发目录</span>'
 const o = prev?.origin
 if (!o) return '<span class="chip">本地导入包</span>'
 if (o.kind === 'registry') {
  if (o.sourceId === 'official') return '<span class="chip accent">官方目录来源</span>'
  if (o.sourceId === 'mirror') return '<span class="chip accent">官方目录镜像</span>'
  return `<span class="chip">自定义目录 · ${esc(o.sourceId || '')}</span>`
 }
 if (o.kind === 'github') return '<span class="chip">GitHub 第三方来源</span>'
 if (o.kind === 'url') return '<span class="chip">HTTPS 第三方来源</span>'
 return `<span class="chip">${esc(ORIGIN_LABELS[o.kind] || o.kind)}</span>`
}

function showInstallPreviewDialog({ bundle, directory, prev, remote, title }) {
 if(prev.installed){
  const allowed=prev.available&&prev.data.rollbackSafe
  prefSizes.extPreview=[660,680]
  dialog('extPreview','更新与权限确认',updateReview(prev)+(allowed?'':'<p>版本重复、回退或数据不兼容，已阻止更新。</p>')+
   '<div class="row actions">'+btn('extPreviewCancel','保留旧版','X','box')+(allowed?btn('extPreviewCommit','确认更新','ShieldCheck','primary'):'')+'</div>')
  const w=winMap.get('extPreview')
  if(w)w._installDraft={bundle,directory,prev,remote}
  return
 }
 const m = prev.manifest || {}
 const perms = m.permissions || []
 const regularPerms = perms.filter(x => !WORKSPACE_PERMS.has(x))
 const wsPerms = perms.filter(x => WORKSPACE_PERMS.has(x))
 const added = new Set(prev.added || [])
 const slots = m.contributions?.slots || []

 const permHTML = perms.length
  ? [
     ...regularPerms.map(p => {
      const [label, desc] = describePerm(p)
      const isNew = added.has(p)
      return `<label class="extCheckRow"><input type="checkbox" class="extPermPick" value="${esc(p)}" ><div><b>${esc(label)}${isNew ? ' <span class="chip accent">新增</span>' : ''}</b><small>${esc(desc)} (<code>${esc(p)}</code>)</small></div></label>`
     }),
     ...wsPerms.map(p => {
      const [label, desc] = describePerm(p)
      return `<div class="extCheckRow"><span class="chip">安装后按工作区单独授权</span><div><b>${esc(label)}</b><small>${esc(desc)} (<code>${esc(p)}</code>)</small></div></div>`
     }),
    ].join('')
  : '<p class="muted">此插件不申请额外敏感权限，不会读取聊天正文或 API 密钥。</p>'

 const slotsHTML = slots.length
  ? `<div class="extCard"><b>声明的界面入口（安装后可在「界面入口」随时开关）</b><div class="row wrap">${slots.map(s => `<span class="chip">${I(s.icon || 'Puzzle')}${esc(s.title)} · ${esc(LOCATION_LABELS[s.location] || s.location)}</span>`).join('')}</div></div>`
  : ''

 const shaHTML = prev.sha256
  ? (prev.verified
     ? `<span class="chip ok">下载字节 SHA-256 已验证</span>`
     : `<span class="chip warn">未提供预期摘要（仅记录本次下载 SHA-256）</span>`)
  : ''

 const originUrl = prev.origin?.bundleUrl || prev.origin?.url || ''
 const html = `<div class="stack extPreviewBox">
  <div class="extHead">
   <div class="row wrap"><h3>${esc(title)} · ${esc(m.name || m.id)}</h3>${describeInstallSourceBadge(prev, directory)}${shaHTML}</div>
   <p class="muted extSub">ID: <code>${esc(m.id)}</code> · 版本 <code>v${esc(m.version || '1.0.0')}</code> · Schema v${esc(m.schemaVersion || 1)} · 快照摘要 <code>${esc((prev.digest || '').slice(0, 16))}…</code></p>
   ${originUrl ? `<p class="muted extTiny">包下载源　<code>${esc(originUrl)}</code></p>` : ''}
  </div>
  ${publisherFacts(prev)}
  ${prev.resetsAuthorization ? '<div class="extSafeBanner">检测到版本内容或摘要已变化：安装后将重置旧授权，请核对下方权限。</div>' : ''}
  <div class="extCard"><b>此插件希望获得以下能力</b>${permHTML}</div>
  ${slotsHTML}
  <label class="row extTrustToggle"><input type="checkbox" id="extPreviewTrust" ><span>信任此插件当前版本摘要</span></label>
  <label class="row extTrustToggle"><input type="checkbox" id="extPreviewEnable" ><span>安装后立即启用（不自动接管内置按钮）</span></label>
  <div class="row actions">
   ${btn('extPreviewCancel', '取消', 'X', 'box')}
   ${btn('extPreviewCommit', '确认安装', 'ShieldCheck', 'primary')}
  </div>
 </div>`
 prefSizes.extPreview = [600, 560]
 dialog('extPreview', '安装与权限确认 · ' + (m.name || m.id), html)
 const w = winMap.get('extPreview')
 if (w) w._installDraft = { bundle, directory, prev, remote }
}

async function cancelInstallPreview(w) {
 const draft = w?._installDraft
 if (draft?.remote && draft.prev?.previewId) {
  api('plugins', { action: 'remote.cancel', previewId: draft.prev.previewId }).catch(() => {})
 }
 end7(w)
}

async function commitInstallPreview(w) {
 const draft = w?._installDraft
 if (!draft || w._committing) return
 w._committing = true
 const commitBtn = w.querySelector('[data-a="extPreviewCommit"]')
 const cancelBtn = w.querySelector('[data-a="extPreviewCancel"]')
 const origCommitHTML = commitBtn?.innerHTML || ''
 if (commitBtn) {
  commitBtn.disabled = true
  commitBtn.classList.add('is-busy')
  commitBtn.innerHTML = `<span class="extBtnSpinner"></span><span>${draft.prev?.installed ? '正在更新…' : '正在安装…'}</span>`
 }
 if (cancelBtn) cancelBtn.disabled = true
 w.querySelectorAll('input').forEach(el => { el.disabled = true })
 const { bundle, directory, prev, remote } = draft
 const id = prev.manifest.id
 const digest = prev.digest
 const selectedPerms = [...w.querySelectorAll('.extPermPick:checked')].map(el => el.value).filter(p => !WORKSPACE_PERMS.has(p))
 const trust = !!w.querySelector('#extPreviewTrust')?.checked
 const enable = !!w.querySelector('#extPreviewEnable')?.checked
 try {
  if (remote && prev.previewId) {
   await api('plugins', { action: 'remote.install', previewId: prev.previewId, digest, confirm: true })
  } else if (prev.installed) {
   await api('plugins',{action:'update',id,...(typeof bundle==='string'?{bundleText:bundle}:{bundle}),currentDigest:prev.currentDigest,digest,confirm:true})
  } else if (directory) {
   await api('plugins', { action: 'develop', directory, digest })
  } else {
   await api('plugins', { action:'install', ...(typeof bundle==='string'?{bundleText:bundle}:{bundle}),digest })
  }
  if(prev.installed){
   end7(w)
   pluginState.selected=id;pluginState.detailTab='updates';pluginState.view='installed'
   pluginState.updateCache.delete(id)
   await refreshPlugins(false);say('已应用，首次运行时验证激活。');return
  }
  if (selectedPerms.length) {
   await api('plugins', { action: 'grant', id, digest, permissions: selectedPerms })
  }
  if (trust) {
   await api('plugins', { action: 'trust', id, digest, trusted: true })
  }
  if (enable) {
   await api('plugins', { action: 'enable', id })
  }
  end7(w)
  pluginState.view = 'installed'
  pluginState.selected = id
  pluginState.detailTab = prev.manifest?.settingsSchema?.groups?.length ? 'settings' : 'readme'
  await refreshPlugins(false)
  say(`已安装${enable ? '并启用' : ''}插件 · ${prev.manifest.name}`)
 } catch (e) {
  w._committing = false
  if (commitBtn && commitBtn.isConnected) {
   commitBtn.disabled = false
   commitBtn.classList.remove('is-busy')
   commitBtn.innerHTML = origCommitHTML
  }
  if (cancelBtn && cancelBtn.isConnected) cancelBtn.disabled = false
  w.querySelectorAll('input').forEach(el => { el.disabled = false })
  reportError(e)
 }
}

function openJsonImportModal(prefill = '') {
 close()
 end7(winMap.get('extAddModal'))
 dialog('extJsonImport', '导入插件包 (JSON)', `
  <div class="stack">
   <p class="muted">粘贴符合 <code>bundle.v2.json</code> 或 <code>plugin.v1.json</code> 的打包 JSON（包含 <code>manifest</code> 与对象映射 <code>files</code>），或读取本地 JSON 文件。</p>
   <textarea id="extJsonArea" rows="10" placeholder='{"manifest":{"schemaVersion":2,"id":"my-plugin","name":"我的插件","version":"1.0.0","permissions":[],"contributions":{"panel":{"title":"Hello","text":"Hi"}}},"files":{}}'>${esc(prefill)}</textarea>
   <div class="between wrap">
    <button class="box mini" id="extPickJsonFile">选择本地 .json 文件</button>
    ${btn('extPreviewJsonPkg', '静态校验并预览安装', 'ShieldCheck', 'primary')}
   </div>
  </div>
 `)
 const w = winMap.get('extJsonImport')
 const pickBtn = w?.querySelector('#extPickJsonFile')
 if (pickBtn) {
  pickBtn.onclick = () => {
   const input = document.createElement('input')
   input.type = 'file'; input.accept = '.json,.mhplugin,application/json'
   input.onchange = async () => {
    const f = input.files?.[0]; if (!f) return
    w.querySelector('#extJsonArea').value = await f.text()
   }
   input.click()
  }
 }
}

// ===== Agent Plugin Creator Mode (backed by official builtin-plugin-creator preset!) =====
function openPluginCreator() {
 close()
 end7(winMap.get('extAddModal'))
 dialog('extCreator', '✦ 让 Agent 创建 ModuHelm 插件', `
  <div class="stack extCreatorBox">
   <p class="muted">描述你想增加的挂件、面板或本地工具。将自动开启<strong>「插件创造模式」官方预设会话</strong>（内置 <code>plugin_get_schema</code> 按需设计规范与 UI Kit、<code>plugin_validate</code>、<code>plugin_install_preview</code>、<code>plugin_get_errors</code> 闭环工具）。</p>
   <div class="extGrid2">
    <label>插件 ID（小写字母/数字/连字符）<input id="crId" value="gpu-pet-widget" maxlength="40"></label>
    <label>显示名称<input id="crName" value="显存状态小挂件" maxlength="40"></label>
   </div>
   <label>你想要什么功能？<textarea id="crGoal" rows="4" placeholder="例如：做一个右下角桌面挂件，模型思考时动起来，任务完成时提醒我，再显示当前显卡显存占用。">做一个右下角桌面挂件，模型思考时动起来，任务完成时提醒我，并显示当前 GPU 显存和上下文占用。</textarea></label>
   <div class="row wrap">
    <small class="muted">快捷灵感：</small>
    <button class="mini box" data-cr-tpl="0">显存与状态挂件</button>
    <button class="mini box" data-cr-tpl="1">会话便签面板</button>
    <button class="mini box" data-cr-tpl="2">文本统计工具</button>
   </div>
   <div class="row actions">
    ${btn('extCreatorQuickPreview', '直接生成合规模板预览', 'Eye', 'box')}
    ${btn('extCreatorLaunchAgent', '进入插件创造模式会话', 'Sparkles', 'primary')}
   </div>
  </div>
 `)
 const w = winMap.get('extCreator')
 const tpls = [
  ['gpu-pet-widget', '显存状态小挂件', '做一个右下角桌面挂件，模型思考时动起来，任务完成时提醒我，并显示当前 GPU 显存和上下文占用，附带设置面板。'],
  ['quick-notes', '会话速记便签', '做一个可停靠右侧的 Markdown 速记便签面板，启用 ModuHelm UI Kit v1 并注册会话工具栏入口，使用 mh.data.get/set 持久化笔记。'],
  ['word-counter', '本地字数统计工具', '做一个基于 MCP stdio 协议的 PowerShell 工具插件，统计传入文本的行数、中文字数与非空字符数，附带 README.md。'],
 ]
 w?.querySelectorAll('[data-cr-tpl]').forEach(b => {
  b.onclick = () => {
   const [id, nm, goal] = tpls[+b.dataset.crTpl]
   w.querySelector('#crId').value = id
   w.querySelector('#crName').value = nm
   w.querySelector('#crGoal').value = goal
  }
 })
}

async function launchPluginCreator(w, previewOnly) {
 const id = w.querySelector('#crId').value.trim().toLowerCase()
 const name = w.querySelector('#crName').value.trim()
 const goal = w.querySelector('#crGoal').value.trim()
 if (!id || !name) return say('请填写插件 ID 和显示名称')
 try {
  if (previewOnly) {
   const created = await api('plugin-dev/create', { id, name })
   end7(w)
   return openInstallPreview({ bundle: created.bundle, title: '创造模式模板' })
  }
  end7(w)
  end7(winMap.get('plugins'))
  openMode(0, true, 'within')
  const r = cur()
  r.title = '创造插件 · ' + name
  S.agentMode[r.id] = 'preset'
  S.agentPreset[r.id] = 'builtin-plugin-creator'
  S.lastPresetId = 'builtin-plugin-creator'
  delete S.agentPerm[r.id]
  const prompt = `请帮我创建一个 ModuHelm 插件：\n- 插件 ID：\`${id}\`\n- 显示名称：${name}\n- 功能需求：${goal}\n\n请先调用 \`plugin_get_schema\`（按需查询 \`ui-design\`、\`ui-kit\`、\`slots\`、\`host-env\`）核对最新规范，在工作区新建独立插件目录（含 \`plugin.json\`、\`README.md\`、\`settingsSchema\` 与前端/工具文件），用 \`plugin_validate\` 自检无误后，调用 \`plugin_install_preview\` 供我一键确认安装！`
  r.draft = prompt
  save()
  render()
  api('harness/config', { session: r.id, mode: 'preset', permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {})
  if (typeof composerKit?.setText === 'function') composerKit.setText(r.id, prompt)
  say('已开启「插件创造模式」预设会话，按回车即可开始。')
 } catch (e) {
  reportError(e)
 }
}

// ===== Action Router =====
function pluginAct(a, raw, i, x, e) {
 switch (a) {
  case 'extView':
   pluginState.view = raw === 'market' ? 'market' : 'installed'
   renderExtensionsCenter()
   if (pluginState.view === 'market' && !pluginState.catalog) loadCatalog()
   return true
  case 'extFilter': pluginState.filter = raw; renderExtensionsCenter(); return true
  case 'extSelect': pluginState.selected = raw; renderExtensionsCenter(); return true
  case 'extDetailTab': pluginState.detailTab = raw; renderExtensionsCenter(); return true
  case 'extRefresh':
   pluginState.detailCache.clear(); pluginState.settingsCache.clear(); pluginState.logsCache.clear(); pluginState.workspacePerms.clear()
   if (pluginState.view === 'market') loadCatalog(pluginState.catalogSources?.selected || pluginState.catalog?.sourceId || '')
   else refreshPlugins(false).then(() => say('已刷新插件列表'))
   return true
  case 'extCatalogRefresh': loadCatalog(pluginState.catalogSources?.selected || pluginState.catalog?.sourceId || ''); return true
  case 'extCatalogAddSource': openAddCustomSourceModal(); return true
  case 'extSaveCustomSource': {
   const w = winMap.get('extCustomSource')
   const sid = w?.querySelector('#extSrcId')?.value.trim().toLowerCase()
   const url = w?.querySelector('#extSrcUrl')?.value.trim()
   if (!sid || !url) return say('请填写来源 ID 和 HTTPS 索引地址')
   catalogSourceUserChosen = true
   catalogSourcesSeq++
   api('plugins', { action: 'catalog.set', sourceId: sid, url })
    .then(cfg => { end7(w); pluginState.catalogSources = cfg; writeSavedCatalogSource(sid); return loadCatalog(sid) })
    .then(() => say('已添加并切换到自定义源 · ' + sid))
    .catch(reportError)
   return true
  }
  case 'extMarketInstall': {
   const item = (pluginState.catalog?.plugins || []).find(v => v.id === raw)
   if (!item) return true
   openRemotePreview({
    input: item.id,
    sourceId: pluginState.catalogSources?.selected || pluginState.catalog?.sourceId || 'official',
    sha256: item.sha256 || undefined,
    title: '从插件市场安装',
    busyKey: item.id,
   })
   return true
  }
  case 'extAddUnified': openUnifiedAddPluginModal(); return true
  case 'extBrowseUnifiedDir':
   api('picker', { folder: true }).then(r => { const el = winMap.get('extAddModal')?.querySelector('#extAddInput'); if (r.path && el) el.value = r.path }).catch(reportError)
   return true
  case 'extSubmitRemotePreview': {
   const w = winMap.get('extAddModal')
   if (!w || w._previewBusy) return true
   const input = w.querySelector('#extAddInput')?.value.trim()
   const sourceId = w.querySelector('#extAddSource')?.value || pluginState.catalogSources?.selected || 'official'
   if (!input) { say('请输入插件 ID、GitHub 仓库、HTTPS 地址或本地目录'); return true }
   w._previewBusy = true
   const submitBtn = w.querySelector('[data-a="extSubmitRemotePreview"]')
   const origHTML = submitBtn?.innerHTML || ''
   if (submitBtn) {
    submitBtn.disabled = true
    submitBtn.classList.add('is-busy')
    submitBtn.innerHTML = '<span class="extBtnSpinner"></span><span>下载校验中…</span>'
   }
   openRemotePreview({ input, sourceId, title: '添加插件' }).finally(() => {
    w._previewBusy = false
    if (w.isConnected) end7(w)
    if (submitBtn && submitBtn.isConnected) {
     submitBtn.disabled = false
     submitBtn.classList.remove('is-busy')
     submitBtn.innerHTML = origHTML
    }
   })
   return true
  }
  case 'extAddJsonPkg': openJsonImportModal(); return true
  case 'extOpenCreator': openPluginCreator(); return true
  case 'extPreviewJsonPkg': {
   const txt = winMap.get('extJsonImport')?.querySelector('#extJsonArea')?.value.trim()
   if (!txt) { say('请先粘贴或选择 JSON 插件包'); return true }
   try {
    const bundle = txt
    end7(winMap.get('extJsonImport'))
    openInstallPreview({ bundle, title: 'JSON 插件包' })
   } catch (err) { say('JSON 格式无效：' + err.message) }
   return true
  }
  case 'extPreviewCancel': cancelInstallPreview(x.closest('.win7')); return true
  case 'extPreviewCommit': commitInstallPreview(x.closest('.win7')); return true
  case 'extProposalReject': {
   const w = x.closest('.win7')
   api('plugins', { action: 'proposal.reject', proposalId: raw }).then(() => { end7(w); say('已拒绝此次插件安装提案') }).catch(reportError)
   return true
  }
  case 'extProposalConfirm': confirmProposal(x,raw).catch(reportError); return true
  case 'extCreatorQuickPreview': launchPluginCreator(x.closest('.win7'), true); return true
  case 'extCreatorLaunchAgent': launchPluginCreator(x.closest('.win7'), false); return true
  case 'extEnable': api('plugins', { action: 'enable', id: raw }).then(() => refreshPlugins(false)).then(() => say('已启用插件 · ' + raw)).catch(reportError); return true
  case 'extDisable': api('plugins', { action: 'disable', id: raw }).then(() => { invalidatePluginInstances(raw); return refreshPlugins(false) }).then(() => say('已禁用插件 · ' + raw)).catch(reportError); return true
  case 'extReload':
   api('plugins',{action:'reload',id:raw}).then(v=>{pluginState.updateCache.set(raw,v);pluginState.detailTab='updates';renderExtensionsCenter()}).catch(reportError)
   return true
  case 'extRefreshDiag': loadPluginDiagnostics(raw).then(() => renderExtensionsCenter()).then(() => say('已刷新运行诊断日志')); return true
  case 'extResetSettings':
   api('plugins', { action: 'settings.reset', id: raw })
    .then(res => { pluginState.settingsCache.set(raw, { instanceId: res.instanceId || 'default', values: res.values || {} }); notifyPluginSettingsChanged(raw); renderExtensionsCenter(); say('已恢复默认设置') })
    .catch(reportError)
   return true
  case 'extPublisher': {
   const row=pluginState.list.find(v=>v.id===raw)
   const fingerprint=winMap.get('plugins')?.querySelector('#extFingerprint')?.value.trim().toLowerCase()
   if(!row.publisherTrusted&&fingerprint!==row.publisher?.fingerprint){say('公钥指纹不一致，请重新核对');return true}
   api('plugins',{action:'publisher.trust',id:raw,digest:row.digest,fingerprint,confirm:true,trusted:!row.publisherTrusted})
    .then(()=>{pluginState.updateCache.delete(raw);return refreshPlugins(false)}).catch(reportError)
   return true
  }
  case 'extRejectUpdate': pluginState.updateCache.delete(raw);renderExtensionsCenter();return true
  case 'extSaveOrigin': {
   const w = winMap.get('plugins')
   const kind = w?.querySelector('#extOriginKind')?.value || 'local'
   const url = w?.querySelector('#extOriginUrl')?.value?.trim() || ''
   pluginState.updateCache.delete(raw)
   api('plugins', { action: 'source.set', id: raw, kind, url })
    .then(() => refreshPlugins(false))
    .then(() => say('已保存插件更新来源'))
    .catch(reportError)
   return true
  }
  case 'extCheckUpdate':
   pluginState.updateCache.delete(raw)
   api('plugins', { action: 'update.check', id: raw })
    .then(res => {
     pluginState.updateCache.set(raw, res)
     renderExtensionsCenter()
     say(res.available ? `发现新版本 v${res.manifest?.version || ''}` : '当前已是最新版本')
    })
    .catch(reportError)
   return true
  case 'extApplyUpdate': {
   const upd = pluginState.updateCache.get(raw)
   if (!upd) return true
   api('plugins', { action: 'update.apply', id: raw, currentDigest: upd.currentDigest, digest: upd.digest, downloadSha256:upd.downloadSha256, confirm: true })
    .then(() => {
     pluginState.updateCache.delete(raw)
     pluginState.detailCache.delete(raw)
     return refreshPlugins(false)
    })
    .then(() => say('已应用，首次运行时验证激活。请核对执行授权。'))
    .catch(reportError)
   return true
  }
  case 'extRollback': api('plugins', { action: 'rollback', id: raw }).then(() => { invalidatePluginInstances(raw); return refreshPlugins(false) }).then(() => say('已回滚至上一版本，请重新核对权限并启用')).catch(reportError); return true
  case 'extUninstall': api('plugins', { action: 'uninstall', id: raw }).then(res => { invalidatePluginInstances(raw); return refreshPlugins(false).then(() => say('已卸载插件 · ' + raw + (res.dataRetained ? '（独立数据目录已保留）' : ''))) }).catch(reportError); return true
  case 'extGrant':
  case 'extRevoke': {
   const [pid, perm] = raw.split('|')
   const p = pluginState.list.find(v => v.id === pid)
   if (!p) return true
   api('plugins', { action: a === 'extGrant' ? 'grant' : 'revoke', id: pid, digest: p.digest, permissions: [perm] })
    .then(() => { invalidatePluginInstances(pid); return refreshPlugins(false) })
    .then(() => say((a === 'extGrant' ? '已授予权限：' : '已撤销权限：') + perm))
    .catch(reportError)
   return true
  }
  case 'extWsGrant':
  case 'extWsRevoke': {
   const [pid, perm] = raw.split('|')
   const p = pluginState.list.find(v => v.id === pid)
   const wsInfo = pluginState.workspacePerms.get(pid)
   if (!p || !wsInfo?.workspace || !wsInfo?.sessionId) return say('请先打开并选中一个有效会话工作区')
   api('plugins', {
    action: a === 'extWsGrant' ? 'workspace.grant' : 'workspace.revoke',
    id: pid,
    digest: p.digest,
    permission: perm,
    sessionId: wsInfo.sessionId,
    workspace: wsInfo.workspace,
   })
    .then(async () => {
     pluginState.workspacePerms.delete(pid)
     await loadWorkspacePermissions(pid)
     await refreshPlugins(false)
     say((a === 'extWsGrant' ? '已授予当前工作区权限：' : '已撤销当前工作区权限：') + perm)
    })
    .catch(reportError)
   return true
  }
  case 'plugSlotRun': {
   const [pid, slotId, sid] = raw.split('|')
   close()
   const wPick = winMap.get('plugAliasPick')
   if (wPick) end7(wPick)
   const slot = (pluginState.slots || []).find(s => s.pluginId === pid && s.id === slotId)
   if (slot) executePluginSlot(slot, sid || '').catch(reportError)
   return true
  }
  case 'plugTopSlots': {
   const list = activeSlotsByLocation('topbar')
   dropdown('plugTopSlots', x, `<div class="stack">${list.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id, esc(s.title), s.icon || 'Puzzle', 'box', esc(s.tooltip || s.title))).join('')}</div>`, '顶栏扩展入口')
   return true
  }
  case 'plugFootSlots': {
   const list = activeSlotsByLocation('statusbar')
   dropdown('plugFootSlots', x, `<div class="stack">${list.map(s => btn('plugSlotRun:' + s.pluginId + '|' + s.id, esc(s.title), s.icon || 'Puzzle', 'box', esc(s.tooltip || s.title))).join('')}</div>`, '状态栏扩展入口')
   return true
  }
  case 'extOpenDock': openPluginDockPanel(raw, { binding: 'follow' }).catch(reportError); return true
  case 'plugDetach': detachPluginDockPanel(raw).catch(reportError); return true
  case 'plugFocusDetached': {
   const det = detachedPluginPanels.get(raw)
   if (det) api('plugins', { action: 'panel.focus', id: det.pluginId, label: det.label }).catch(() => reattachPluginDockPanel(raw))
   return true
  }
  case 'plugReattach': reattachPluginDockPanel(raw, true).catch(reportError); return true
  case 'plugReloadDock': {
   const d = dockPlugins.get(raw)
   if (d) api('plugins', { action: 'reload', id: d.pluginId }).then(() => say('已重新加载开发插件 · ' + d.pluginId)).catch(reportError)
   return true
  }
  case 'plugCloseDock': { const panel = dock.getPanel(raw); if (panel) panel.api.close(); else disposePluginDockPanel(raw); return true }
  case 'plugOpenExt': pluginState.view = 'installed'; pluginState.selected = raw; openExtensionsCenter(); return true
  case 'extOpenAppWidget': openPluginAppWidget(raw).catch(reportError); return true
  case 'plugCloseAppWidget': closePluginAppWidget(raw).catch(reportError); return true
  case 'extOpenDesktopWidget':
  case 'plugDesktopWidget': openPluginDesktopWidget(raw).catch(reportError); return true
  case 'extTestTool': {
   const p = pluginState.list.find(v => v.id === raw)
   const w = winMap.get('plugins')
   const text = w?.querySelector('#extToolInput')?.value ?? ''
   const out = w?.querySelector('#extToolOut')
   if (!p || !out) return true
   out.hidden = false; out.textContent = '正在受限子进程中执行…'
   api('plugins', { action: 'tool.call', id: raw, digest: p.digest, arguments: { text } })
    .then(res => { out.textContent = JSON.stringify(res, null, 2) })
    .catch(err => { out.textContent = '执行被拒或失败：' + err.message })
   return true
  }
  default: return false
 }
}

document.addEventListener('change', (e) => {
 const trustId = e.target?.dataset?.extTrust
 if (trustId) {
  const p = pluginState.list.find(v => v.id === trustId)
  if (!p) return
  const trusted = !!e.target.checked
  api('plugins', { action: 'trust', id: trustId, digest: p.digest, trusted })
   .then(() => { invalidatePluginInstances(trustId); return refreshPlugins(false) })
   .then(() => say(trusted ? '已信任当前版本摘要' : '已取消信任'))
   .catch(err => { e.target.checked = !trusted; reportError(err) })
  return
 }
 const slotPid = e.target?.dataset?.extSlot
 if (slotPid) {
  const p = pluginState.list.find(v => v.id === slotPid)
  const slotId = e.target.dataset.slotId
  const visible = !!e.target.checked
  if (!p || !slotId) return
  api('plugins', { action: 'slots.set', id: slotPid, digest: p.digest, slotId, visible })
   .then(res => {
    pluginState.slots = res?.slots || []
    pluginState.takeover = { 'session.context': res?.['session.context'] || null }
    refreshHostSlotChrome()
    renderExtensionsCenter()
   })
   .catch(err => { e.target.checked = !visible; reportError(err) })
  return
 }
 const tkPid = e.target?.dataset?.extTakeover
 if (tkPid) {
  const p = pluginState.list.find(v => v.id === tkPid)
  const slotId = e.target.dataset.slotId
  const enabled = !!e.target.checked
  if (!p || !slotId) return
  api('plugins', { action: 'slots.takeover', id: tkPid, digest: p.digest, slotId, enabled })
   .then(res => {
    pluginState.slots = res?.slots || []
    pluginState.takeover = { 'session.context': res?.['session.context'] || null }
    refreshHostSlotChrome()
    renderExtensionsCenter()
    say(enabled ? '已启用内置「上下文」入口接管（原生快览仍在更多菜单可用）' : '已恢复原生「上下文」入口')
   })
   .catch(err => { e.target.checked = !enabled; reportError(err) })
  return
 }
 const colorHexId = e.target?.dataset?.extColorHex
 if (colorHexId) {
  const key = e.target.dataset.key
  const raw = String(e.target.value || '').trim()
  const match = raw.startsWith('#') ? raw : ('#' + raw)
  if (!/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(match)) {
   const native = e.target.closest('.extColorMain')?.querySelector('.extColorNative')
   if (native) e.target.value = native.value.toUpperCase()
   return
  }
  const hex = normalizeHexColor(match)
  e.target.value = hex.toUpperCase()
  const main = e.target.closest('.extColorMain')
  const swatch = main?.querySelector('.extColorSwatch')
  const native = main?.querySelector('.extColorNative')
  if (swatch) swatch.style.background = hex
  if (native) native.value = hex
  api('plugins', { action: 'settings.set', id: colorHexId, values: { [key]: hex } })
   .then(res => {
    pluginState.settingsCache.set(colorHexId, { instanceId: res.instanceId || 'default', values: res.values || {} })
    notifyPluginSettingsChanged(colorHexId)
   })
   .catch(reportError)
  return
 }
 const setId = e.target?.dataset?.extSet
 if (setId) {
  const key = e.target.dataset.key
  const ftype = e.target.dataset.ftype
  let val = e.target.value
  if (ftype === 'boolean') val = !!e.target.checked
  else if (ftype === 'number') val = Number(val)
  else if (ftype === 'color') {
   val = normalizeHexColor(val)
   const main = e.target.closest('.extColorMain')
   const swatch = main?.querySelector('.extColorSwatch')
   const hexInput = main?.querySelector('.extColorHex')
   if (swatch) swatch.style.background = val
   if (hexInput) hexInput.value = val.toUpperCase()
  }
  const valBadge = e.target.parentElement?.querySelector('.extSliderVal')
  if (valBadge) valBadge.textContent = String(val)
  api('plugins', { action: 'settings.set', id: setId, values: { [key]: val } })
   .then(res => {
    pluginState.settingsCache.set(setId, { instanceId: res.instanceId || 'default', values: res.values || {} })
    notifyPluginSettingsChanged(setId)
   })
   .catch(reportError)
 }
})

document.addEventListener('input', (e) => {
 if (e.target?.dataset?.extSet && e.target.type === 'range') {
  const valBadge = e.target.parentElement?.querySelector('.extSliderVal')
  if (valBadge) valBadge.textContent = String(e.target.value)
 } else if (e.target?.dataset?.extSet && e.target.type === 'color') {
  const hex = normalizeHexColor(e.target.value)
  const main = e.target.closest('.extColorMain')
  const swatch = main?.querySelector('.extColorSwatch')
  const hexInput = main?.querySelector('.extColorHex')
  if (swatch) swatch.style.background = hex
  if (hexInput) hexInput.value = hex.toUpperCase()
 } else if (e.target?.dataset?.extColorHex) {
  const raw = String(e.target.value || '').trim()
  const match = raw.startsWith('#') ? raw : ('#' + raw)
  if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(match)) {
   const hex = normalizeHexColor(match)
   const main = e.target.closest('.extColorMain')
   const swatch = main?.querySelector('.extColorSwatch')
   const native = main?.querySelector('.extColorNative')
   if (swatch) swatch.style.background = hex
   if (native) native.value = hex
  }
 }
})

document.addEventListener('visibilitychange', () => {
 if (!document.hidden && pluginFrames.size) schedulePluginEnvPush(true)
})

function initPluginsUI() {
 if (nativeChild) {
  if (nativeChild.panel === 'dialog:plugins') {
   syncPluginAppearance(true)
   refreshPlugins(true).catch(() => {})
   if (pluginState.view === 'market') loadCatalog()
   startPluginEvents()
  } else if (!isNativeDialogChild) {
   startPluginEvents()
  }
  return
 }
 syncPluginAppearance(true)
 refreshPlugins(true).catch(() => {})
 startPluginEvents()
 // Lightweight coarse hardware refresh ONLY when at least one plugin iframe is open & visible (zero SQLite scan!)
 setInterval(() => {
  if (!document.hidden && pluginFrames.size) {
   const overlay = buildRedactedL0Overlay()
   for (const win of pluginFrames.keys()) {
    try { win.postMessage({ type: 'mh:host-env', ...overlay }, '*') } catch {}
   }
  }
 }, 3000)
}

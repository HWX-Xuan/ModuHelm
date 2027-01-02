// v0.4.0 Harness desktop integration. Runs are owned by the Rust core; this layer
// renders persisted steps, sends permissions/inbox decisions, and never treats
// plain model prose as a tool request.
const HARNESS_MODES = [
  ['chat', '聊天', 'MessageSquare', '普通聊天，不启用执行工具'],
  ['agent', 'Agent', 'Bot', '调用工具并受权限检查'],
  ['preset', '预设', 'Sparkles', '角色、提示词、工具与权限上限']
];
const harnessIcons = { chat: 'MessageSquare', agent: 'Bot', preset: 'Sparkles' };
const harnessLabels = { queued: '排队中', running: '运行中', waiting_resource: '等待资源', waiting_approval: '等待授权', cancelling: '正在停止', cancelled: '已停止', failed: '失败', interrupted: '已中断', paused: '已暂停', done: '已完成' };
S.agentMode ??= {};
S.agentPerm ??= {};
S.harnessRuns ??= {};
S.agentPreset ??= {};
let harnessRuns = {};
let harnessPresets = [
  { id: 'builtin-plugin-creator', name: '插件创造模式', builtin: true, description: '使用官方插件契约与闭环诊断工具开发 ModuHelm 插件', permission: { mode: 'directory' } },
  { id: 'builtin-general', name: '通用助手', builtin: true, description: '先调查再动手，工作区内修改', permission: { mode: 'directory' } },
  { id: 'builtin-subtitle', name: '字幕校对', builtin: true, description: '字幕质检与另存修正版', permission: { mode: 'directory' } },
  { id: 'builtin-survey', name: '代码调查', builtin: true, description: '只读审查代码证据' }
];
let harnessPolling = false;
let harnessLastActive = {};
let harnessMemories = [];
const harnessManual = new Map();
const harnessApprovalDetails = new Map();
const harnessToolNames = {
  list_dir: '查看目录', search_files: '搜索文件', read_file: '读取文件', preview_write: '预览差异',
  write_file: '写入文件', edit_file:'局部替换', read_image:'查看图片', run_terminal: '运行终端', list_models: '查询模型', list_tasks: '查询任务',
  list_instances: '查询实例', transcribe_file: '调用转写', load_toolset: '加载工具包',
  plugin_get_schema: '获取插件规范', plugin_validate: '校验插件包', plugin_install_preview: '生成安装预览',
  plugin_install: '直接安装插件', plugin_dev_reload: '热重载开发插件', plugin_get_errors: '查看插件错误',
  plugin_get_logs: '查看插件日志', session_search: '检索历史会话'
};
const harnessStatusLabel = { validating: '校验中', waiting_approval: '等待授权', running: '执行中', done: '完成', error: '失败', denied: '已拒绝', cancelled: '已停止', unknown: '需核实' };

function harnessMode(r) {
  const m = S.agentMode?.[r.id];
  return HARNESS_MODES.some(x => x[0] === m) ? m : 'chat';
}
function harnessModeLabel(m) { return (HARNESS_MODES.find(x => x[0] === m) || HARNESS_MODES[0])[1]; }
function sessionWorkspace(r) {
  return (r && r.workspace) || S.defaultWorkspace || '';
}
function setDefaultWorkspace(path) {
  path = String(path || '').trim();
  if (!path) return say('请填写工作区文件夹路径');
  const old = S.defaultWorkspace || '';
  for (const row of S.history.flat()) if (!row.workspace) row.workspace = old;
  S.defaultWorkspace = path;
  save();
  const input = document.querySelector('#defaultWorkspace');
  if (input) input.value = path;
  say('默认工作区已保存 · 只影响之后新建的会话');
}
async function pickDefaultWorkspace() {
  try {
    const picked = await api('picker', { folder: true });
    if (picked.path) setDefaultWorkspace(picked.path);
  } catch (e) { reportError(e); }
}
function harnessDefaultPermission(r) {
  const custom = { read: true, write: false, terminal: false, models: false, external: false, sessionSearch: 'current' };
  const ws = sessionWorkspace(r);
  if (harnessMode(r) === 'preset') {
    const preset = harnessPresets.find(x => x.id === (S.agentPreset?.[r.id] || 'builtin-general'));
    if (preset?.permission?.mode === 'read') return { mode: 'read', directories: ws ? [ws] : [], custom };
  }
  return { mode: 'directory', directories: ws ? [ws] : [], custom };
}
function harnessPermission(r) {
  const p = S.agentPerm?.[r.id];
  if (!p || !p.mode) return harnessDefaultPermission(r);
  const custom = p.custom || {};
  return {
    mode: ['read', 'directory', 'full', 'custom'].includes(p.mode) ? p.mode : harnessDefaultPermission(r).mode,
    directories: Array.isArray(p.directories) ? p.directories.slice() : [],
    custom: {
      read: custom.read !== false, write: custom.write === true,
      terminal: custom.terminal === true, models: custom.models === true, external: custom.external === true,
      sessionSearch: ['current', 'all', 'off'].includes(custom.sessionSearch) ? custom.sessionSearch : 'current'
    }
  };
}
const HARNESS_BIDI_MAP = {
  '\u202a': '[LRE]', '\u202b': '[RLE]', '\u202c': '[PDF]',
  '\u202d': '[LRO]', '\u202e': '[RLO]',
  '\u2066': '[LRI]', '\u2067': '[RLI]', '\u2068': '[FSI]', '\u2069': '[PDI]',
  '\u200e': '[LRM]', '\u200f': '[RLM]', '\u061c': '[ALM]',
};
const HARNESS_BIDI_RE = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;
function hasBidiChars(t) { HARNESS_BIDI_RE.lastIndex = 0; return HARNESS_BIDI_RE.test(String(t ?? '')); }
function escBidi(t) {
  return esc(String(t ?? '').replace(HARNESS_BIDI_RE, ch => HARNESS_BIDI_MAP[ch] || '[BIDI]'));
}
function harnessPermModeLabel(mode) {
  return ({ read: '仅可查看', directory: '工作区内修改', full: '完全权限', custom: '自定义' })[mode] || '仅可查看';
}
function harnessEffectivePermSummary(perm) {
  if (!perm || typeof perm !== 'object') return '仅可查看';
  const c = perm.custom || {};
  const flags = [];
  if (c.read !== false) flags.push('读取');
  if (c.write === true) flags.push('写入');
  if (c.terminal === true) flags.push('终端');
  if (c.models === true) flags.push('模型调用');
  if (c.external === true) flags.push('插件工具');
  const ss = c.sessionSearch === 'all' ? '全部历史检索' : c.sessionSearch === 'current' ? '当前工作区历史检索' : '关闭历史检索';
  flags.push(ss);
  return `${harnessPermModeLabel(perm.mode)}${perm.presetCapped ? '（已按预设上限封顶）' : ''} · 生效能力：${flags.join(' / ')}`;
}
function harnessEffectiveRunPermission(r) {
  const latest = harnessRunList(r).at(-1);
  if (latest?.permission?.presetCapped) return latest.permission;
  return harnessPermission(r);
}
function harnessPermLabel(r) {
  const p = harnessEffectiveRunPermission(r);
  const base = harnessPermModeLabel(p.mode);
  return p.presetCapped ? `${base} · 预设封顶` : base;
}
function harnessHasRuns(r) { return !!treeMap.get(r.id)?.path.some(n=>n.mode!=="chat")||!!(S.harnessRuns?.[r.id] || []).length; }
function harnessStarted(r) { return !!(r && (r.sending || (r.msg || []).length || harnessHasRuns(r))); }
function harnessRun(entry) { return harnessRuns[entry] || null; }
function harnessRunList(r) { return (S.harnessRuns?.[r.id] || []).map(id => harnessRuns[id]).filter(Boolean); }
function harnessLatestActive(r) {
  const ids = S.harnessRuns?.[r.id] || [];
  for (let i = ids.length - 1; i >= 0; i--) {
    const run = harnessRuns[ids[i]];
    if (run && ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(run.state)) return run;
  }
  return null;
}
function harnessActive(r) { return !!harnessLatestActive(r); }
function harnessActiveBar(r) {
  // v0.4.2: no standing "running" bar below the composer. Pending queue/steer
  // controls render inline only after sending a follow-up while a run is active.
  return '';
}
function harnessPermissionButton(r) {
  const m = harnessMode(r);
  if (m === 'chat') return '';
  const eff = harnessEffectiveRunPermission(r);
  const tip = eff.presetCapped ? harnessEffectivePermSummary(eff) : '当前会话权限';
  return `<button class="harnessPermBtn ${esc(eff.mode)}${eff.presetCapped ? ' presetCapped' : ''}" data-a="harnessPerm" title="${esc(tip)}" aria-haspopup="menu">${I(eff.mode==='full'?'ShieldAlert':'ShieldCheck')}<span>${esc(harnessPermLabel(r))}</span>${I('ChevronDown')}</button>`;
}
function harnessModeButton(r) {
  const m = harnessMode(r);
  const presetName = m === 'preset' ? (harnessPresets.find(x => x.id === (S.agentPreset?.[r.id] || 'builtin-general'))?.name || '') : '';
  const label = presetName ? `预设 · ${presetName}` : harnessModeLabel(m);
  if (harnessStarted(r)) {
    return `<span class="composeMode harnessModeFixed" title="会话模式在首条消息后固定；要换模式请新建会话">${I(harnessIcons[m])}<span>${esc(label)}</span><small>已固定</small></span>`;
  }
  // Always open the mode switcher first (even when in preset mode), so users can switch back to 聊天/Agent anytime;
  // clicking「预设」inside the mode menu opens the role preset chooser!
  return `<button class="composeMode ${m === 'preset' ? 'harnessPresetMode' : ''}" data-a="agentModes" title="${m === 'preset' ? '点击切换会话模式，或在菜单中再点「预设」更换角色' : '为当前新会话选择模式；首条消息后固定'}">${I(harnessIcons[m])}<span>${esc(label)}</span>${I('ChevronDown')}</button>`;
}
function harnessModeMenu(r, anchor) {
  const curMode = harnessMode(r);
  const body = `<div class="harnessModeMenu harnessMenuCompact"><div class="harnessMenuHead"><b>新会话模式</b><small>发送首条消息后固定</small></div>${HARNESS_MODES.map(([id, label, icon, hint]) => `<button class="harnessModeItem harnessMenuItem ${id === curMode ? 'sel' : ''}" data-a="agentMode:${id}" title="${esc(hint)}">${I(icon)}<span>${label}${id === 'preset' && curMode === 'preset' ? ' · 更换角色…' : ''}</span>${id === curMode ? I('Check') : ''}</button>`).join('')}</div>`;
  dropdown('agentModes', anchor, body, '会话模式');
}
function harnessPermissionMenu(r, anchor) {
  const p = harnessPermission(r);
  const opt = (id, label, hint) => `<button class="harnessModeItem harnessMenuItem ${p.mode === id ? 'sel' : ''}" data-a="harnessPermMode:${id}" title="${esc(hint)}">${I(id === 'read' ? 'Eye' : id === 'directory' ? 'FolderLock' : id === 'full' ? 'ShieldAlert' : 'SlidersHorizontal')}<span class="permOptText"><b>${label}</b><small>${esc(hint)}</small></span>${p.mode === id ? I('Check') : ''}</button>`;
  const body = `<div class="harnessModeMenu harnessMenuCompact harnessPermMenu"><div class="harnessMenuHead"><b>会话权限</b><small>本会话</small></div>${opt('read', '仅可查看', '只读调查，不写文件、不运行终端')}${opt('directory', '工作区内修改', '受限终端仅限制写入，读取与网络未隔离')}${opt('full', '完全权限', '完全放开无审批，所有已授权工具直接执行')}<div class="harnessMenuSep"></div>${opt('custom', '自定义选项…', '多目录工作区、外部插件工具与历史检索范围')}</div>`;
  dropdown('harnessPerm', anchor, body, '权限');
}
async function harnessSetPermissionMode(r, mode) {
  close();
  if (mode === 'custom') { harnessOpenCustomPermissions(r); return; }
  const ws = sessionWorkspace(r);
  const prev = harnessPermission(r);
  const dirs = prev.directories.length ? prev.directories : (ws ? [ws] : []);
  if (mode === 'directory' && !dirs.length) return say('请先在设置中选择 ModuHelm 默认工作区');
  S.agentPerm[r.id] = { mode, directories: dirs, custom: prev.custom };
  save(); render();
  api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {});
  say('已切换当前会话权限：' + harnessPermLabel(r));
}
async function harnessPickWorkspace(r) {
  try {
    const picked = await api('picker', { folder: true });
    if (!picked.path) return;
    close();
    r.workspace = picked.path;setRowMeta(r.id,'workspace').catch(reportError);
    const p = harnessPermission(r);
    if (p.mode === 'directory') S.agentPerm[r.id] = { ...p, mode: 'directory', directories: [picked.path] };
    save(); render(); params();
    api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {});
    say('当前会话工作区已更换 · ' + picked.path + '（不影响之后的新会话默认工作区）');
  } catch (e) { reportError(e); }
}
function harnessOpenCustomPermissions(r) {
  const p = harnessPermission(r);
  const dirs = p.directories.length ? p.directories : (sessionWorkspace(r) ? [sessionWorkspace(r)] : []);
  const latestRun = harnessRunList(r).at(-1);
  const sessionGranted = [
    ...(latestRun?.workspaceScope?.sessionWriteFiles || []),
    ...(latestRun?.workspaceScope?.sessionReadFiles || []),
    ...(latestRun?.workspaceScope?.sessionDirectoryReads || []),
  ];
  const cb = (id, label, on) => `<label class="row harnessPermCb"><input id="${id}" type="checkbox" ${on ? 'checked' : ''}> ${label}</label>`;
  const cappedBanner = latestRun?.permission?.presetCapped ? `<div class="harnessWarnBanner" role="status">${esc(harnessEffectivePermSummary(latestRun.permission))}。超出预设上限的能力会被后端自动收紧。</div>` : '';
  const html = `<p class="muted">自定义权限只属于当前会话。首行为主工作区，其余为附加授权目录（多根工作区，最多 32 个）；变更在下一轮自动生效。</p>
  ${cappedBanner}
  <input id="harnessPermMode" type="hidden" value="custom">
  <label>多目录工作区 / 授权目录（首行为主目录）<textarea id="harnessPermDirs" rows="3" placeholder="每行一个完整目录路径">${esc(dirs.join('\n'))}</textarea></label>
  <div class="pad row wrap"><button class="mini box" data-a="harnessPickDir">${I('FolderOpen')}添加目录</button>${sessionGranted.length ? `<button class="mini box danger" data-a="harnessClearSessionRoots">${I('Trash2')}清除本会话文件和目录例外 (${sessionGranted.length})</button>` : ''}<small class="muted">支持多行路径。</small></div>
  <fieldset><legend>自定义能力权限</legend>${cb('harnessPermRead', '读取授权目录', p.custom.read)}${cb('harnessPermWrite', '写入工作区', p.mode === 'custom' ? p.custom.write : true)}${cb('harnessPermTerminal', '受限终端仅限制写入，读取与网络未隔离', p.custom.terminal)}${cb('harnessPermModels', '模型/原生创作调用（转写需审批）', p.custom.models)}${cb('harnessPermExternal', '外部插件工具（按次审批）', p.custom.external)}</fieldset>
  <label>历史会话检索范围<select id="harnessPermSearch">${[['current', '仅当前工作区（跨区需审批）'], ['all', '允许搜索全部工作区'], ['off', '关闭 Agent 历史检索']].map(([v, l]) => `<option value="${v}" ${(p.custom.sessionSearch || 'current') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  <div class="row"><button class="primary" data-a="harnessPermSave">${I('Save')}保存自定义权限</button><button class="box" data-a="close">取消</button></div>`;
  const w=dialog('harnessPerm', '自定义权限与多目录工作区 · 当前会话', html);
  if (w) {
    w.returnToPermission = r.id;
    w.setAttribute('role','dialog');
    w.setAttribute('aria-label','自定义权限与多目录工作区');
    w.querySelector('#harnessPermDirs')?.focus();
  }
}
function harnessReadPermDialog() {
  const root = winMap.get('harnessPerm') || layer || document;
  const mode = root.querySelector('#harnessPermMode')?.value || 'read';
  const directories = (root.querySelector('#harnessPermDirs')?.value || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const checked = id => !!root.querySelector('#' + id)?.checked;
  const sessionSearch = root.querySelector('#harnessPermSearch')?.value || 'current';
  return { mode, directories, custom: { read: checked('harnessPermRead'), write: checked('harnessPermWrite'), terminal: checked('harnessPermTerminal'), models: checked('harnessPermModels'), external: checked('harnessPermExternal'), sessionSearch } };
}
function harnessSavePerm(r) {
  S.agentPerm[r.id] = harnessReadPermDialog();
  const dirs = S.agentPerm[r.id].directories || [];
  if (dirs.length) r.workspace = dirs[0];
  const w = winMap.get('harnessPerm');
  if (w) end7(w);
  close(); save(); render();
  api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), workspaces: dirs, model: services[r.model]?.id }).catch(() => {});
  say('已保存当前会话的权限与多目录设置');
}
async function harnessPickDir() {
  try {
    const picked = await api('picker', { folder: true });
    if (picked.path) {
      const root = winMap.get('harnessPerm') || layer || document;
      const ta = root.querySelector('#harnessPermDirs');
      if (ta) { ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + picked.path; ta.focus(); }
    }
  } catch (e) { reportError(e); }
}

function harnessOpenPresetChooser(r) {
  const cur = S.agentPreset?.[r.id] || 'builtin-general';
  const cards = harnessPresets.map(p => {
    const cap = ({ read: '仅可查看', directory: '工作区内修改', full: '完全权限', custom: '自定义' })[p.permission?.mode] || '仅可查看';
    return `<button class="card full harnessPresetChoice ${p.id === cur ? 'sel' : ''}" data-a="harnessPresetChoose:${esc(p.id)}"><span class="grow"><strong>${esc(p.name)}${p.builtin ? ' <small>内置只读</small>' : ''}</strong><small>${esc(p.description || '')} · 权限上限：${cap}${p.model ? ' · 指定模型' : ''}</small></span></button>`;
  }).join('');
  const html = `<p class="muted">选择角色模板作为当前「预设」会话的身份；角色、系统提示词、工具和权限上限随模板生效。内置预设只读，可复制后编辑。</p><div class="stack harnessPresetChoices">${cards}</div><div class="row wrap"><button class="box" data-a="harnessPresetManage">${I('Settings')}管理 / 导入导出预设</button><button class="box" data-a="close">取消</button></div>`;
  dialog('harnessPresetPick', '选择角色预设 · ' + (r.title || '新会话'), html);
}
function harnessChoosePreset(r, id) {
  const p = harnessPresets.find(x => x.id === id);
  if (!p) return say('找不到该预设');
  S.agentPreset[r.id] = id;
  S.lastPresetId = id;
  // A built-in/imported read-only ceiling is reflected immediately in the
  // current session label; the backend enforces the same cap on every run.
  delete S.agentPerm[r.id];
  const w = winMap.get('harnessPresetPick'); if (w) end7(w);
  close(); save(); render();
  api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {});
  say('已选择预设 · ' + p.name);
}
function harnessPresetRoot() { return winMap.get('harnessPresetEdit') || layer || document; }
function harnessOpenPresetEditor(r, id) {
  const old = winMap.get('harnessPresetEdit'); if (old) end7(old);
  close();
  const p = harnessPresets.find(x => x.id === id) || null;
  const v = p || { name: '', description: '', role: '', system: '', model: '', tools: [], permission: { mode: 'read', custom: {} } };
  const perm = v.permission || { mode: 'read' }, cm = perm.custom || {};
  const tools = Array.isArray(v.tools) ? v.tools : [];
  const toolBox = Object.entries(harnessToolNames).map(([name, label]) => `<label class="row harnessPermCb"><input class="harnessPresetTool" type="checkbox" value="${esc(name)}" ${tools.includes(name) ? 'checked' : ''}> ${esc(label)}</label>`).join('');
  const models = (hw?.models || []).map(m => `<option value="${esc(m.id)}" ${v.model === m.id ? 'selected' : ''}>${esc(m.name || m.id)}</option>`).join('');
  const html = `<div class="harnessPresetEditor">
    <label>选择已有预设<select id="harnessPresetPick"><option value="" ${!p ? 'selected' : ''}>— 新建本地预设 —</option>${harnessPresets.map(x => `<option value="${esc(x.id)}" ${p?.id === x.id ? 'selected' : ''}>${esc(x.name)}${x.builtin ? ' · 内置（只读）' : ''}</option>`).join('')}</select></label>
    <div class="row wrap"><button class="mini box" data-a="harnessPresetNew">${I('Plus')}新建本地预设</button><button class="mini box" data-a="harnessPresetCopyLocal">${I('Copy')}${p?.builtin ? '复制为本地副本' : '另存为副本'}</button><small class="muted">${p?.builtin ? '内置预设仅可复制；导入/新建的预设保存在本地。' : '修改只影响本地预设。'}</small></div>
    <label>名称<input id="harnessPresetName" type="text" value="${esc(v.name)}" placeholder="例如：周报整理"></label>
    <label>说明<input id="harnessPresetDescription" type="text" value="${esc(v.description)}" placeholder="这个预设做什么"></label>
    <label>角色提示<input id="harnessPresetRole" type="text" value="${esc(v.role)}" placeholder="例如：你是一位细心的字幕校对员"></label>
    <label>系统/任务提示<textarea id="harnessPresetSystem" rows="4" placeholder="角色、约束与做事方法">${esc(v.system)}</textarea></label>
    <label>模型偏好（可选）<select id="harnessPresetModel"><option value="">沿用当前会话模型</option>${models}</select></label>
    <fieldset><legend>工具上限（留空 = 不额外限制，仍由运行权限决定）</legend><div class="harnessPresetTools">${toolBox}</div></fieldset>
    <label>权限上限<select id="harnessPresetPermMode">${[['read', '仅查看'], ['directory', '指定目录修改'], ['full', '完全权限'], ['custom', '自定义']].map(([id2, label]) => `<option value="${id2}" ${(perm.mode || 'read') === id2 ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <fieldset><legend>自定义权限（仅“自定义”上限生效）</legend><label class="row harnessPermCb"><input id="harnessPresetPermWrite" type="checkbox" ${cm.write ? 'checked' : ''}> 写入目录</label><label class="row harnessPermCb"><input id="harnessPresetPermTerminal" type="checkbox" ${cm.terminal ? 'checked' : ''}> 终端</label><label class="row harnessPermCb"><input id="harnessPresetPermModels" type="checkbox" ${cm.models ? 'checked' : ''}> 模型/原生调用</label></fieldset>
    <details><summary>导入 / 导出 JSON</summary><textarea id="harnessPresetJson" rows="5" placeholder="导入：粘贴预设 JSON，再点“导入为本地预设”；导出：点“导出到文本框”"></textarea><div class="row wrap"><button class="mini box" data-a="harnessPresetImport">${I('Download')}导入为本地只读预设</button><button class="mini box" data-a="harnessPresetExport">${I('Upload')}导出到文本框</button></div><small class="muted">导入会强制权限上限为“仅查看”，不会自动获得目录、终端或模型权限；你可以保存后再显式调整。</small></details>
    <div class="row wrap"><button class="primary" data-a="harnessPresetSave">${I('Save')}${p?.builtin ? '另存为本地预设' : '保存预设'}</button>${p && !p.builtin ? `<button class="box danger" data-a="harnessPresetDelete">${I('Trash2')}删除本地预设</button>` : ''}<button class="box" data-a="harnessPresetClose">关闭</button></div>
  </div>`;
  dialog('harnessPresetEdit', '预设管理 · 角色 / 提示词 / 工具 / 权限上限', html, true);
}
function harnessReadPresetForm() {
  const root = harnessPresetRoot();
  const name = (root.querySelector('#harnessPresetName')?.value || '').trim();
  const mode = root.querySelector('#harnessPresetPermMode')?.value || 'read';
  const checked = id => !!root.querySelector('#' + id)?.checked;
  const custom = mode === 'custom' ? { read: true, write: checked('harnessPresetPermWrite'), terminal: checked('harnessPresetPermTerminal'), models: checked('harnessPresetPermModels'), external: false } : { read: true, write: ['directory', 'full'].includes(mode), terminal: mode === 'full', models: mode === 'full', external: false };
  return {
    name, description: (root.querySelector('#harnessPresetDescription')?.value || '').trim(),
    role: (root.querySelector('#harnessPresetRole')?.value || '').trim(),
    system: (root.querySelector('#harnessPresetSystem')?.value || '').trim(),
    model: root.querySelector('#harnessPresetModel')?.value || null,
    tools: [...root.querySelectorAll('.harnessPresetTool:checked')].map(x => x.value),
    permission: { mode, custom }
  };
}
async function harnessSavePreset(r, copy = false) {
  const p = harnessPresets.find(x => x.id === (winMap.get('harnessPresetEdit')?.dataset.preset || '')) || null;
  // The edited preset is tracked on the element; selecting another option reloads the form.
  const root = harnessPresetRoot(); const picked = root.querySelector('#harnessPresetPick')?.value || '';
  const current = harnessPresets.find(x => x.id === picked) || null;
  const form = harnessReadPresetForm();
  if (!form.name) return say('请填写预设名称');
  const editing = current && !current.builtin && !copy;
  const body = { action: 'save', ...form, ...(editing ? { id: current.id } : {}) };
  if (editing && current.name === form.name && current.description === undefined) body.name = form.name;
  if (!editing && (current?.builtin || copy)) form.name = form.name + (form.name.endsWith('副本') ? '' : ' 副本');
  body.name = form.name;
  try {
    const out = await api('harness/presets', body);
    await harnessLoadPresets();
    say(editing ? '预设已保存' : '已保存为本地预设');
    harnessOpenPresetEditor(r, out.preset?.id || '');
  } catch (e) { say(e.message || String(e)); }
}
async function harnessDeletePreset(r) {
  const root = harnessPresetRoot(); const id = root.querySelector('#harnessPresetPick')?.value || '';
  const p = harnessPresets.find(x => x.id === id);
  if (!p || p.builtin) return say('内置预设不能删除');
  try { await api('harness/presets', { action: 'delete', id }); await harnessLoadPresets(); say('本地预设已删除'); harnessOpenPresetEditor(r, 'builtin-general'); } catch (e) { say(e.message || String(e)); }
}
function harnessExportPreset() {
  const root = harnessPresetRoot(), ta = root.querySelector('#harnessPresetJson');
  if (!ta) return;
  const picked = root.querySelector('#harnessPresetPick')?.value || '';
  const cur = harnessPresets.find(x => x.id === picked);
  const form = harnessReadPresetForm();
  const out = { name: form.name, description: form.description, role: form.role, system: form.system, model: form.model, tools: form.tools, permission: { mode: 'read', custom: { read: true, write: false, terminal: false, models: false, external: false } }, ...(cur?.builtin ? {} : { id: cur?.id }) };
  ta.value = JSON.stringify(out, null, 2); ta.focus(); ta.select();
  try { navigator.clipboard?.writeText(ta.value).catch(() => {}); } catch {}
  say('已导出到文本框（并尝试复制到剪贴板）');
}
async function harnessImportPreset(r) {
  const root = harnessPresetRoot(), ta = root.querySelector('#harnessPresetJson');
  let obj;
  try { obj = JSON.parse(ta?.value || ''); } catch { return say('导入失败：不是有效 JSON'); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return say('导入失败：需要一个预设对象');
  const name = String(obj.name || '').trim() || '导入的预设';
  const body = {
    action: 'save', name,
    description: String(obj.description || ''), role: String(obj.role || ''), system: String(obj.system || ''),
    model: typeof obj.model === 'string' ? obj.model : null,
    tools: Array.isArray(obj.tools) ? obj.tools.filter(x => typeof x === 'string' && harnessToolNames[x]) : [],
    // Import is never a permission grant. Raise the cap explicitly in the editor later if needed.
    permission: { mode: 'read', custom: { read: true, write: false, terminal: false, models: false, external: false } }
  };
  try { const out = await api('harness/presets', body); await harnessLoadPresets(); say('已导入为本地只读预设'); harnessOpenPresetEditor(r, out.preset?.id || ''); } catch (e) { say(e.message || String(e)); }
}
function harnessMessages(r,q){return [{role:'user',content:currentContent(r,q)}]}
async function harnessSend(r, q) {
  const mode = harnessMode(r);
  let model = services[r.model];
  if (mode === 'preset') {
    const pref = harnessPresets.find(x => x.id === (S.agentPreset?.[r.id] || 'builtin-general'))?.model;
    if(pref)model=services[slotOf(pref)]||services[pref];
  }
  if (!model) return say('请先选择模型');
  if (!q && !r.file) return say('请先输入内容');
 const body = {
 session: r.id, model: model.id, mode: mode === 'chat' ? 'agent' : mode,
 preset: mode === 'preset' ? (S.agentPreset?.[r.id] || 'builtin-general') : null,
 permission: harnessPermission(r), title: r.msg.length || harnessHasRuns(r) ? r.title : (q || r.file || r.title).slice(0, 48),
 prompt: q, conversation:conversationOptions(r),messages: harnessMessages(r, q),reasoningLevel:model.reasoningProfile?effortFor(r,model):undefined,
 ...(fastFor(r,model)?{fast:true}:{})
 };
 const maxOut = Number(S.opts[r.id + '_最大输出']);
 if (Number.isFinite(maxOut) && maxOut > 0) body.max_tokens = Math.min(262144, Math.max(1, Math.floor(maxOut)));
 const sentAttIds = new Set((uploads.get(r.id) || []).map(x => x.attId));
 const sentFile = r.file;
  r.sending = true;
  try {
    const run = await api('harness/runs', body);
    // Persist the fixed identity explicitly too; it is redundant with the
    // first-message rule but survives a reload before the first run is fetched.
    S.agentMode[r.id] = mode;
    (S.harnessRuns[r.id] ??= []).push(run.id);
    harnessRuns[run.id] = run;
    awaitingProjection.set(run.id,r.id);
    await refreshTrees();
    // Remember that this render already shows the active stop/inbox bar. A
    // very fast run may finish before the first harness poll; without this
    // seed, wasActive===false would skip the render that removes that bar.
    if (harnessActive(r)) harnessLastActive[r.id] = true;
    if (r.draft.trim() === q) { r.draft = ''; if (typeof composerKit?.clearComposer === 'function') composerKit.clearComposer(r.id); }
    removeSentAttachments(r, sentAttIds, sentFile);
    delete r.sending;
    if (r.title === '新建聊天会话' && q) r.title = q.slice(0, 32);
    save(); render();
    scheduleHarnessPoll(true);
  } catch (e) {
    delete r.sending;
    say(e.message || String(e));
  }
}
const harnessInboxInFlight = new Set();
async function harnessInbox(r, text, kind) {
  if (!r?.id || harnessInboxInFlight.has(r.id)) return;
  const run = harnessLatestActive(r);
  if (!run) { await harnessSend(r, text); return; }
  if (!text.trim() && !r.file) return say('请先输入要发送的内容');
  harnessInboxInFlight.add(r.id);
  if (typeof syncComposeSendButton === 'function') syncComposeSendButton(r.id);
  const curList = uploads.get(r.id) || [];
  const sentAttIds = new Set(curList.map(x => x.attId));
  const sentFile = r.file;
  const attachments = curList.map(v => v.kind === 'image' || v.url ? { name: v.name, type: v.type || 'image/png', dataUrl: v.url } : { name: v.name, type: 'text/plain', text: v.part?.text || '' });
  try {
    const out = await api('harness/runs/' + run.id + '/messages', { kind, text: text.trim(), attachments });
    harnessRuns[run.id] = out.run;
    if (r.draft.trim() === text.trim()) { r.draft = ''; if (typeof composerKit?.clearComposer === 'function') composerKit.clearComposer(r.id); }
    removeSentAttachments(r, sentAttIds, sentFile);
    save(); render();
    say(kind === 'steer' ? '已插话，下一安全步骤生效' : '已加入排队，可在待处理消息里插话、编辑或撤回');
  } catch (e) { say(e.message || String(e)); }
  finally {
    harnessInboxInFlight.delete(r.id);
    if (typeof syncComposeSendButton === 'function') syncComposeSendButton(r.id);
  }
}
async function harnessStop(r) {
  const run = harnessLatestActive(r);
  if (!run) return;
  try {
    const out = await api('harness/runs/' + run.id + '/cancel', {});
    harnessRuns[run.id] = out.run;
    save(); render();
  } catch (e) { say(e.message || String(e)); }
}
const harnessDenyDrafts = new Map();
const harnessDenyOpen = new Set();
async function harnessApprove(raw, noteOverride) {
  const [id, decision] = raw.split('|');
  const note = typeof noteOverride === 'string' ? noteOverride.trim() : '';
  try {
    const body = note ? { decision, note } : { decision };
    await api('harness/approvals/' + id, body);
    harnessDenyDrafts.delete(id);
    harnessDenyOpen.delete(id);
    say(decision === 'deny' ? (note ? '已拒绝并告诉智能体接下来怎么做' : '已拒绝该工具调用') : decision === 'allow_session' ? '已允许本会话同范围' : '已允许一次');
    await harnessPoll(true);
  } catch (e) { say(e.message || String(e)); }
}
function harnessToggleDenyNote(id) {
  if (!id) return;
  if (harnessDenyOpen.has(id)) harnessDenyOpen.delete(id); else harnessDenyOpen.add(id);
  const box = document.querySelector(`.harnessDenyNote[data-deny-box="${CSS.escape(id)}"]`);
  if (box) {
    box.hidden = !harnessDenyOpen.has(id);
    if (!box.hidden) box.querySelector('input')?.focus();
  }
}
function harnessSubmitDenyNote(id) {
  const inp = document.querySelector(`.harnessDenyInput[data-deny-id="${CSS.escape(id)}"]`);
  const note = (inp ? inp.value : (harnessDenyDrafts.get(id) || '')).trim();
  harnessApprove(id + '|deny', note);
}
document.addEventListener('input', e => {
  const inp = e.target?.closest?.('.harnessDenyInput');
  if (inp?.dataset?.denyId) harnessDenyDrafts.set(inp.dataset.denyId, inp.value);
});
document.addEventListener('keydown', e => {
  const inp = e.target?.closest?.('.harnessDenyInput');
  if (!inp?.dataset?.denyId) return;
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    harnessSubmitDenyNote(inp.dataset.denyId);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    harnessToggleDenyNote(inp.dataset.denyId);
  }
});
async function harnessInboxAction(raw) {
  const [runId, itemId, action] = raw.split('|');
  if (action === 'edit') { harnessEditInbox(runId, itemId); return; }
  try {
    const moving = action === 'moveup' || action === 'movedown';
    const out = await api('harness/runs/' + runId + '/inbox', { action: moving ? 'move' : action, itemId, direction: action === 'moveup' ? 'up' : action === 'movedown' ? 'down' : undefined });
    harnessRuns[runId] = out.run; render();
  } catch (e) { say(e.message || String(e)); }
}
let harnessInboxEditState = null;
const HARNESS_INBOX_MAX_TEXT_BYTES = 400 * 1024;
const HARNESS_INBOX_MAX_MSG_CHARS = 8000;
function syncInboxEditCapsules(w, st) {
  const host = (w || document).querySelector('#harnessInboxAtts');
  if (!host || (w && w._inboxEditState !== st)) return;
  const html = inboxAttsHTML(true, st);
  host.innerHTML = html;
  host.hidden = !(st?.attachments && st.attachments.length);
}
function inboxAttsHTML(editable = false, st = harnessInboxEditState) {
  const list = st?.attachments || [];
  const sid = harnessRuns[st?.runId]?.session || '';
  return list.map((a, i) => {
    const isImg = !!a.dataUrl || /^image\//i.test(a.type || '');
    const { icon, tone } = typeof fileKindMeta === 'function' ? fileKindMeta(a.name || '', isImg ? 'image' : 'file') : { icon: 'Paperclip', tone: 'misc' };
    const urlAttr = isImg && a.dataUrl ? ` data-pill-url="${esc(a.dataUrl)}"` : '';
    return `<span class="attachPill inboxEditPill tone-${tone}${isImg ? ' isImage' : ''}" data-sid="${esc(sid)}"${urlAttr} title="${esc(a.name || '附件')}"><span class="pillIcon">${I(icon)}</span><span class="pillName">${esc(a.name || '附件')}</span>${editable ? `<button type="button" class="inboxPillRemove" data-a="harnessInboxAttRemove:${i}" title="移除附件" aria-label="移除 ${esc(a.name || '附件')}">${I('X')}</button>` : ''}</span>`;
  }).join('');
}
function harnessInboxPushNormalized(w, st, rawItems, totalCount = 0, truncated = false) {
  if (!st || (w && (!w.isConnected || w._inboxEditState !== st))) return;
  const room = Math.max(0, 8 - st.attachments.length);
  const items = rawItems.slice(0, room);
  let added = 0;
  for (const raw of items) {
    const it = typeof normalizeAttachmentItem === 'function' ? normalizeAttachmentItem(raw) : raw;
    if (it.kind === 'image' || it.url) {
      st.attachments.push({ name: it.name || '图片', type: it.type || 'image/png', dataUrl: it.url || it.part?.image_url?.url || '' });
      added++;
    } else if (typeof it.part?.text === 'string') {
      const bytes = byteEncoder.encode(it.part.text).length;
      if (bytes > HARNESS_INBOX_MAX_TEXT_BYTES) {
        say(`文本附件「${it.name || '附件'}」为 ${Math.ceil(bytes / 1024)} KiB (UTF-8)，超过 400 KiB 上限，未添加`);
        continue;
      }
      st.attachments.push({ name: it.name || '文件', type: 'text/plain', text: it.part.text });
      added++;
    } else {
      st.attachments.push({ name: it.name || '文件', type: it.type || 'application/octet-stream' });
      added++;
    }
  }
  syncInboxEditCapsules(w, st);
  const effectiveTotal = Number(totalCount) || rawItems.length;
  if ((truncated || rawItems.length > room) && effectiveTotal > added) {
    say(`剪贴板共 ${effectiveTotal} 个文件，已添加前 ${added} 个`);
  }
}
async function harnessInboxPasteNative(w) {
  if (!window.moduHelmNative || !w) return;
  const st = w._inboxEditState || harnessInboxEditState;
  if (!st || st._pasteBusy) return;
  const run = harnessRuns[st.runId];
  if (!run) return;
  const room = 8 - st.attachments.length;
  if (room <= 0) { say('最多添加 8 个附件'); return; }
  st._pasteBusy = true;
  try {
    const out = await api('attachments', { action: 'paste', session: run.session, mode: run.mode || 'agent' });
    if (!w.isConnected || w._inboxEditState !== st) return;
    const rawItems = Array.isArray(out?.items) ? out.items : (Array.isArray(out?.attachments) ? out.attachments : []);
    if (rawItems.length || out?.truncated) {
      harnessInboxPushNormalized(w, st, rawItems, out?.totalCount, !!out?.truncated);
    }
  } catch (e) {
    if (e?.message) say(e.message);
  } finally {
    st._pasteBusy = false;
  }
}
async function harnessInboxDropNativePaths(w, paths) {
  if (!w || !Array.isArray(paths) || !paths.length) return;
  const st = w._inboxEditState || harnessInboxEditState;
  if (!st || st._pasteBusy) return;
  const run = harnessRuns[st.runId];
  if (!run) return;
  const room = 8 - st.attachments.length;
  if (room <= 0) { say('最多添加 8 个附件'); return; }
  const batch = paths.slice(0, room);
  if (paths.length > room) say(`每次最多 8 个附件，已截取前 ${room} 个`);
  st._pasteBusy = true;
  try {
    const out = await api('attachments', { session: run.session, mode: run.mode || 'agent', paths: batch });
    if (!w.isConnected || w._inboxEditState !== st) return;
    const rawItems = Array.isArray(out?.items) ? out.items : (Array.isArray(out?.attachments) ? out.attachments : []);
    harnessInboxPushNormalized(w, st, rawItems, batch.length, false);
  } catch (e) {
    if (e?.message) say(e.message);
  } finally {
    st._pasteBusy = false;
  }
}
function bindInboxEditInteractions(w) {
  if (!w || w._inboxEditBound) return;
  w._inboxEditBound = true;
  let dragDepth = 0;
  const setOver = on => w.querySelector('.inboxEditForm')?.classList.toggle('dragOver', !!on);
  w.addEventListener('paste', e => {
    const allFiles = [...(e.clipboardData?.files || [])];
    if (allFiles.length) {
      e.preventDefault();
      e.stopPropagation();
      harnessInboxAddFiles(allFiles, w).catch(err => say(err.message || String(err)));
      return;
    }
    const plainText = e.clipboardData?.getData?.('text/plain') || '';
    if (plainText.length > 0) return;
    if (window.moduHelmNative) {
      e.preventDefault();
      e.stopPropagation();
      harnessInboxPasteNative(w).catch(err => say(err.message || String(err)));
    }
  });
  w.addEventListener('dragenter', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth++;
    setOver(true);
  });
  w.addEventListener('dragover', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    setOver(true);
  });
  w.addEventListener('dragleave', e => {
    if (!dragDepth) return;
    e.stopPropagation();
    if (--dragDepth <= 0) { dragDepth = 0; setOver(false); }
  });
  w.addEventListener('drop', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files') && !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth = 0;
    setOver(false);
    if (e.dataTransfer?.files?.length) {
      harnessInboxAddFiles(e.dataTransfer.files, w).catch(err => say(err.message || String(err)));
    }
  });
}
function harnessEditInbox(runId, itemId) {
  const run = harnessRuns[runId], item = run?.inbox?.find(x => x.id === itemId);
  if (!item) return;
  const st = { runId, itemId, attachments: JSON.parse(JSON.stringify(item.attachments || [])) };
  harnessInboxEditState = st;
  const hasAtts = st.attachments.length > 0;
  const w = dialog('harnessInboxEdit', '编辑待处理消息', `<div class="inboxEditForm"><div class="inboxEditHead"><label for="harnessInboxText">消息内容</label><button type="button" class="inboxEditAddBtn" data-a="harnessInboxPickFile" title="添加图片或文件附件" aria-label="添加图片或文件附件">${I('Plus')}</button></div><textarea id="harnessInboxText" rows="5" placeholder="修改消息内容…">${esc(item.text || '')}</textarea><div id="harnessInboxAtts" class="inboxEditCapsules"${hasAtts ? '' : ' hidden'}>${inboxAttsHTML(true, st)}</div><input id="harnessInboxFile" type="file" accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,.log" multiple hidden><div class="row actions"><button type="button" class="box" data-a="close">取消</button><button type="button" class="primary" data-a="harnessInboxSave:${esc(runId)}|${esc(itemId)}">${I('Save')}保存</button></div></div>`);
  if (w) {
    w._inboxEditState = st;
    bindInboxEditInteractions(w);
  }
}
async function harnessInboxAddFiles(files, inputEl) {
  const w = inputEl?.closest?.('.win7') || winMap.get('harnessInboxEdit');
  const st = w?._inboxEditState || harnessInboxEditState;
  if (!st) return;
  const list = [...(files || [])];
  let added = 0;
  for (const f of list) {
    if (st.attachments.length >= 8) { say('最多添加 8 个附件'); break; }
    if (f.size > 10 * 1024 * 1024) { say('单个附件请控制在 10 MB 以内'); continue; }
    const type = f.type || (/\.(png|jpe?g|webp)$/i.test(f.name) ? 'image/' + (f.name.split('.').pop().toLowerCase().replace('jpg', 'jpeg')) : 'application/octet-stream');
    if (/^image\/(png|jpeg|webp)$/i.test(type)) {
      const run = harnessRuns[st.runId];
      if (!run) return;
      const dataUrl = (await uploadFile({ id: run.session }, f)).url;
      if ((w && (!w.isConnected || w._inboxEditState !== st)) || (!w && harnessInboxEditState !== st)) return;
      if (st.attachments.length >= 8) { say('最多添加 8 个附件'); break; }
      st.attachments.push({ name: f.name, type, dataUrl });
      added++;
    } else if (/^(text\/|application\/(json|xml|x-ndjson)$)/i.test(type) || /\.(txt|md|csv|json|log)$/i.test(f.name)) {
      const text = await f.text();
      if ((w && (!w.isConnected || w._inboxEditState !== st)) || (!w && harnessInboxEditState !== st)) return;
      const bytes = byteEncoder.encode(text).length;
      if (bytes > HARNESS_INBOX_MAX_TEXT_BYTES) {
        say(`文本附件「${f.name}」为 ${Math.ceil(bytes / 1024)} KiB (UTF-8)，超过 400 KiB 上限，未添加`);
        continue;
      }
      st.attachments.push({ name: f.name, type: type || 'text/plain', text });
      added++;
    } else {
      st.attachments.push({ name: f.name, type });
      added++;
    }
  }
  syncInboxEditCapsules(w, st);
  return added;
}
async function harnessInboxSave(raw, triggerEl) {
  const [runId, itemId] = raw.split('|');
  const root = triggerEl?.closest?.('.win7') || winMap.get('harnessInboxEdit') || layer || document;
  const st = root?._inboxEditState || harnessInboxEditState;
  if (!st || st.runId !== runId || st.itemId !== itemId) return say('当前编辑状态已过期，请重新打开编辑');
  const text = root.querySelector('#harnessInboxText')?.value?.trim() || '';
  const attachments = st.attachments || [];
  if (!text && !attachments.length) return say('消息和附件不能同时为空');
  if (Array.from(text).length > HARNESS_INBOX_MAX_MSG_CHARS) return say(`消息过长（当前 ${Array.from(text).length} 字，最多 ${HARNESS_INBOX_MAX_MSG_CHARS} 字）`);
  for (const a of attachments) {
    if (typeof a.text === 'string') {
      const bytes = byteEncoder.encode(a.text).length;
      if (bytes > HARNESS_INBOX_MAX_TEXT_BYTES) return say(`文本附件「${a.name || '附件'}」为 ${Math.ceil(bytes / 1024)} KiB (UTF-8)，超过 400 KiB 上限`);
    }
  }
  try {
    const out = await api('harness/runs/' + runId + '/inbox', { action: 'edit', itemId, text, attachments });
    harnessRuns[runId] = out.run;
    if (harnessInboxEditState === st) harnessInboxEditState = null;
    const w = root?.classList?.contains?.('win7') ? root : winMap.get('harnessInboxEdit');
    if (w) { w._inboxEditState = null; end7(w); }
    close(); render();
  } catch (e) { say(e.message || String(e)); }
}
async function harnessResume(runId,anchor) {
  const run = harnessRuns[runId];
  try {
    const payload={}
    if(run?.state==='interrupted'&&run.provider?.id&&run.provider.id!=='official-harness')return say('外部执行器中断，不能重放未确认的操作')
    if(run?.state==='interrupted'){
      const lines=['核心重启，以下步骤结果未知。请先检查文件、命令和其他副作用。继续后不会自动重放这些工具。']
      const uncertain=(run.steps||[]).filter(s=>['unknown','running','waiting_approval','validating','queued'].includes(s.status))
      for(const s of uncertain){
        const args=s.args||{}
        lines.push(['第 '+(s.turn||run.turn)+' 步 · '+(s.name||s.type),args.command,args.path,args.cwd||((s.name==='run_terminal')?run.permission?.directories?.[0]:null)].filter(Boolean).join('\n'))
      }
      if(!uncertain.length)lines.push('第 '+(run.turn||1)+' 步 · 模型请求或批次中断，未找到进行中的工具。')
      if(!await sessionConfirm(run.session,'核实中断步骤',lines,'我已核实，继续',anchor))return
      payload.confirm_unknown=true
    }
    const out = await api('harness/runs/' + runId + '/resume',payload);
    if (out.run) harnessRuns[runId] = out.run;
    render();
  } catch (e) { say(e.message || String(e)); }
}
async function harnessContinue(runId) {
  const run = harnessRuns[runId];
  if (!run) return;
  if (run.state === 'paused') { await harnessResume(runId); return; }
  const r = entry(run.session);
  if (!r) return;
  await harnessSend(r, '继续。请从中断处接着写；若本次生成因为最大输出长度被截断，请从截断处自然续写，不要重复前文。');
}
function harnessRounds(run) {
 // A batch of queued user messages delivered together starts one new exchange.
 return new Set((run.steps||[]).filter(s=>s.type==='model'&&!s.error).map(s=>s.round||1)).size
}
function harnessRunSummary(run) {
  const steps = run.steps || [], tools = steps.filter(x => x.type === 'tool').length;
  const turns = steps.filter(x => x.type === 'model').length;
  const start = run.created, end = run.ended || Date.now();
  const sec = Math.max(0, (end - start) / 1000);
  const state = run.error?.code === 'OUTPUT_LENGTH' ? '已截断' : (harnessLabels[run.state] || run.state);
  const active = ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(run.state);
  return { title: `${active ? '进行中' : state} · ${harnessRounds(run)} 轮 · ${turns} 步 · ${tools} 次工具调用 · ${sec.toFixed(1)} 秒`, tools, turns, active };
}
function harnessLevel(r) {
  const v = S.harnessDetail?.[r.id];
  return ['simple', 'standard', 'detailed', 'full'].includes(v) ? v : 'standard';
}
function harnessThinkHTML(step, active, level = 'standard') {
  const reason = step.reasoning || '';
  if (!reason || S.ui?.showThinking === false) return '';
  const expand = level === 'full' ? true : (S.ui?.fold === false ? active : false);
  return thinkHTML({id:step.id},step,reason,active,!!step.text,expand)
}
function harnessDiffLine(diff) {
  if (!diff || typeof diff !== 'string') return '';
  return `<pre class="harnessDiff">${esc(diff.length > 12000 ? diff.slice(0, 12000) + '\n…（差异已截断）' : diff)}</pre>`;
}
function harnessToolHTML(run, step, level = 'standard') {
  const key = `tool:${step.id}`, manual = harnessManual.get(key);
  const status = step.status || 'running';
  const open = manual !== undefined ? manual : ['waiting_approval','unknown'].includes(status);
  const dur = step.durationMs != null ? (step.durationMs >= 1000 ? (step.durationMs / 1000).toFixed(1) + 's' : step.durationMs + 'ms') : (status === 'running' || status === 'validating' ? '…' : '');
  const icon = status === 'done' ? 'Check' : status === 'error' ? 'X' : status === 'denied' ? 'ShieldX' : status === 'waiting_approval' ? 'Clock3' : status === 'running' || status === 'validating' ? 'Loader' : 'Circle';
  let output = '';
  if (step.output !== undefined && step.output !== null) {
    let raw = typeof step.output === 'string' ? step.output : JSON.stringify(step.output, null, 2);
    if (raw.length > 12000) raw = raw.slice(0, 12000) + '\n…（输出已截断）';
    output = `<div class="harnessDetailBlock"><small>输出</small><pre>${esc(raw)}</pre></div>`;
  }
  if (step.error?.message) output += `<div class="harnessToolError">${esc(step.error.message)}</div>`;
  return `<details class="agentTool ${status}"${open ? ' open' : ''} data-tool="${esc(step.id)}"><summary data-hkey="${esc(key)}"><span class="agentToolIcon">${I(icon)}</span><span class="agentToolName">${esc(step.title || harnessToolNames[step.name] || step.name)}</span><span class="agentToolStatus">${harnessStatusLabel[status] || esc(status)}</span><span class="agentToolDur">${dur}</span><span class="chev">${I('ChevronRight')}</span></summary><div class="agentToolBody"><div class="harnessDetailBlock"><small>参数</small><pre>${esc(typeof step.args === 'string' ? step.args : JSON.stringify(step.args ?? {}, null, 2))}</pre></div>${step.diff ? harnessDiffLine(step.diff) : ''}${output}</div></details>${step.name==="read_image"&&step.output?.url?imageHTML(run.session,step.output.url)+"<small>"+step.output.width+" × "+step.output.height+" · "+step.output.bytes+" B</small>":""}`;
}
function ensureApprovalDetail(approvalId) {
  if (!approvalId || harnessApprovalDetails.has(approvalId)) return;
  harnessApprovalDetails.set(approvalId, { loading: true });
  api('harness/approvals/' + encodeURIComponent(approvalId))
    .then(data => {
      harnessApprovalDetails.set(approvalId, data.approval || data || {});
      harnessUpdateDom();
    })
    .catch(() => harnessApprovalDetails.delete(approvalId));
}
function harnessApprovalHTML(run) {
  if (run.state !== 'waiting_approval' || !run.pendingApproval) return '';
  ensureApprovalDetail(run.pendingApproval);
  const detail = harnessApprovalDetails.get(run.pendingApproval) || {};
  const step = (run.steps || []).find(x => x.status === 'waiting_approval' || x.approvalId === run.pendingApproval);
  const toolName = detail.tool || step?.name || '';
  const tool = step?.title || harnessToolNames[toolName] || toolName || '工具调用';
  const rawScope = detail.scope || step?.approvalScope || '';
  const escalated = String(rawScope).startsWith('terminal:full:');
  const isPluginTool = String(rawScope).startsWith('plugin:') || String(toolName).startsWith('plugin_');
  const grantFile = detail.grantFile || step?.grantFile || '';
  const grantRoot = detail.grantRoot || step?.grantRoot || '';
  const targetPath = detail.path || grantFile || grantRoot || step?.args?.path || step?.args?.cwd || '';
  const args = detail.args ?? step?.args ?? {};
  const search = toolName === 'session_search';
  const readOnly = detail.grantReadOnly ?? step?.grantReadOnly;
  const prior = detail.priorExitCode ?? step?.priorExitCode;
  const heading = escalated ? '模型申请本次以完全权限执行命令'
    : search ? (args.scope==='workspace' ? '搜索指定工作区历史' : '搜索全部工作区历史') : tool;
  const argsJson = JSON.stringify(args, null, 2);
  const bidiDetected = [heading, targetPath, args.command, detail.approvedCwd, args.cwd, args.reason, args.workspace, args.query, argsJson].some(hasBidiChars);
  const bidiBanner = bidiDetected ? '<div class="harnessWarnBanner">检测到 Unicode 双向控制字符（BiDi），已强制可视化转义展示以防视觉欺骗，请仔细核对。</div>' : '';
  let body;
  if (escalated) {
    body = '<div class="harnessWarnBanner">升级申请由模型发起，未经沙箱证实，且完全权限下读取、写入与网络均无隔离。</div>'+
      bidiBanner+
      '<b>完整命令</b><pre class="approvalCommand">'+escBidi(args.command||'')+'</pre>'+
      '<p>工作目录 (cwd) <code>'+escBidi(detail.approvedCwd || args.cwd || '未知')+'</code></p>'+
      '<b>申请理由</b><pre class="approvalCommand">'+escBidi(args.reason||'')+'</pre>'+
      (prior!=null?'<p>上次受限执行 exitCode　'+escBidi(String(prior))+'</p>':'')+
      '<small>仅限本次。若此前已执行过，请先核对写入等副作用，避免重复。</small>';
  } else if (search) {
    body=bidiBanner+'<p>范围　'+escBidi(args.scope==='workspace'?args.workspace:'全部工作区')+'</p><p>查询内容</p><pre>'+escBidi(args.query)+'</pre><small>跨工作区检索仅支持单次审批。</small>';
  } else {
    body=bidiBanner+(targetPath?'<p>目标路径　<code>'+escBidi(targetPath)+'</code></p>':'')+
      (grantFile?'<small>仅此规范路径，不包含相邻文件。可在自定义权限中清除，不会扩大终端写入权限。</small>':
       grantRoot?'<small>只读授权覆盖此目录及子目录，不会扩大终端写入权限。可在自定义权限中清除。</small>':'')+
      '<pre>'+escBidi(argsJson)+'</pre>';
  }
  const approve=(decision,label,style)=>'<button class="'+style+'" data-a="harnessApprove:'+esc(run.pendingApproval)+'|'+decision+'">'+label+'</button>';
  const sessionBtn = escalated || search ? '' : grantFile
    ? approve('allow_session',readOnly?'本会话仅允许此文件（只读）':'本会话仅允许此文件（可读写）','box')
    : grantRoot ? approve('allow_session','本会话可读此目录及子目录','box')
    : !isPluginTool && rawScope && !rawScope.startsWith('path:') ? approve('allow_session','本会话同范围允许','box') : '';
  const apId = run.pendingApproval;
  const denyOpen = harnessDenyOpen.has(apId);
  const denyVal = harnessDenyDrafts.get(apId) || '';
  const denyBtn = '<button class="box" data-a="harnessDenyToggle:'+esc(apId)+'">否，并告诉智能体…</button>';
  const denyRow = '<div class="harnessDenyNote" data-deny-box="'+esc(apId)+'"'+(denyOpen?'':' hidden')+'><input type="text" class="harnessDenyInput" data-deny-id="'+esc(apId)+'" placeholder="告诉智能体接下来做什么…（按 Enter 发送）" value="'+esc(denyVal)+'"><button class="box danger" data-a="harnessApproveDenyNote:'+esc(apId)+'">拒绝并发送</button></div>';
  const terminalNote = toolName === 'run_terminal' && !escalated ? '<strong class="harnessWarnBanner">受限终端仅限制写入，读取与网络未隔离。</strong>' : '';
  return '<div class="harnessApproval" role="alert"><b>'+I('ShieldAlert')+escBidi(heading)+'</b>'+body+terminalNote+
    '<div class="row wrap">'+approve('allow_once',escalated?'仅本次完全权限执行':'允许本次','primary')+sessionBtn+approve('deny','拒绝','box danger')+denyBtn+'</div>'+denyRow+'</div>';
}
// v0.4.3 Agent status-bar information panels. These are deliberately part of
// the session card rather than another floating window; memory keeps its old
// dialog. The top-bar buttons are rendered in bodyHTML(), while this file owns
// their structured views and the JSON shortcuts.
let harnessToolsCatalog=null,harnessToolsLoading=false,harnessToolsError='';
function harnessStatusNav(r,t,menu=false){
 if(t!==0)return ''
 const agent=harnessMode(r)!=='chat'
 const items=[['trace','轨迹','ListTree'],['context','上下文','Gauge'],['tools','工具','Wrench'],['memory','记忆','BookOpen']]
 const takeoverActive=typeof hasSessionContextTakeover==='function'&&hasSessionContextTakeover()
 const buttons=items.filter(([id])=>agent||id==='context').map(([id,text,icon])=>{
  const tip=id==='context'&&takeoverActive?'上下文（已由扩展接管，可在更多菜单打开原生快览）':text
  return btn((id==='memory'?'harnessView:':'harnessInfo:')+id+'|'+r.id,'<span>'+text+'</span>',icon,'harnessNavBtn',tip)
 }).join('')
 const plugBtns=typeof pluginSessionSlotsHTML==='function'?pluginSessionSlotsHTML(r.id,menu):''
 if(menu){
  const nativeCtx=takeoverActive?btn('harnessInfoNative:context|'+r.id,'原生上下文快览','Gauge'):''
  return '<div class="stack">'+buttons+nativeCtx+plugBtns+btn('rename','重命名会话','Pencil')+'</div>'
 }
 return '<div class="group harnessStatusNav">'+buttons+plugBtns+ico('sessionMore:'+r.id,'Ellipsis','更多会话操作')+'</div>'
}
function harnessInfoBody(r,view){
  if(view==='context')return contextManageBody(r.id);
  if(view==='tools')return harnessToolsPanelHTML(r);
  return harnessTracePanelHTML(r);
}
function renderHarnessPanels(){
 if(!dock)return
 for(const k of ['trace','tools','context'])for(const id of panels(k))renderWorkspacePanel(id,k)
}
function harnessTime(ms){if(!ms)return '—';const d=new Date(Number(ms)),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`}
function harnessDur(ms){if(ms==null)return '—';return ms>=1000?(ms/1000).toFixed(ms>=10000?0:1)+'s':Math.round(ms)+'ms'}
function harnessJsonText(v,max=6000){let text='';try{text=typeof v==='string'?v:JSON.stringify(v,null,2)}catch{ text=String(v)}if(text==null)text='';return text.length>max?text.slice(0,max)+'\n…（仅预览截断，导出 JSON 保留完整数据）':text}
function tracePreview(step){
 const args=step.args||{},out=step.output
 if(step.error?.message)return step.error.message
 if(step.type==='model'){
  const calls=(step.toolCalls||[]).map(c=>harnessToolNames[c.name]||c.name).filter(Boolean)
  return [step.text||calls.join('、')||step.model,step.usage?.total_tokens!=null?nfmt(step.usage.total_tokens)+' tok':''].filter(Boolean).join(' · ')
 }
 const target=args.path||args.file_path||args.query||args.command||args.name
 const result=(step.name==='read_file'&&out?.content)||step.summary||out?.text||out?.message||(typeof out==='string'?out:'')
 return [target&&target!=='.'&&!step.title?.includes(target)?target:'',result].filter(Boolean).join(' → ')
}
function traceTiming(run,steps){
 const spans=steps.filter(s=>Number.isFinite(s.started)&&Number.isFinite(s.ended)&&s.ended>s.started)
 if(!spans.length)return ''
 const start=spans.reduce((a,s)=>Math.min(a,s.started),run.started||run.created||Infinity)
 const end=spans.reduce((a,s)=>Math.max(a,s.ended),run.ended||0)
 const track=(type,label)=>`<div class="traceLane ${type}"><span>${label}</span><div>${spans.filter(s=>s.type===type).map(s=>{
  const tip=[s.title||harnessToolNames[s.name]||label,harnessDur(s.ended-s.started)].join(' · ')
  return `<i title="${esc(tip)}" style="left:${100*(s.started-start)/(end-start)}%;width:${100*(s.ended-s.started)/(end-start)}%"></i>`
 }).join('')}</div></div>`
 return `<div class="traceTiming" aria-label="已记录的模型和工具耗时">${track('model','模型')}${track('tool','工具')}</div>`
}
function harnessTraceStepHTML(run,step,index){
 const type=step.type||'step',status=step.status||(type==='model'?'done':'running')
 const title=type==='model'?'模型调用':step.title||harnessToolNames[step.name]||step.name||'工具'
 const preview=String(tracePreview(step)||'').slice(0,180).replace(/\s+/g,' ').trim()
 const badge=harnessStatusLabel[status]||status
 const detail=[title,step.model&&modelNameById(step.model),preview].filter(Boolean).join(' · ')
 const duration=step.durationMs??(step.started&&step.ended?Number(step.ended)-Number(step.started):null)
 const key=`trace:${run.id}:${step.id??index}`,manual=harnessManual.get(key)
  const open=manual!==undefined?manual:['waiting_approval','unknown'].includes(status);
  let body='';
  if(type==='model'){
    if(step.reasoning)body+=`<div class="hxBlock"><small>思考</small><div class="hxProse hxReasoning">${chatMarkdown.render(step.reasoning,false)}</div></div>`;
    if(step.text)body+=`<div class="hxBlock"><small>正文</small><div class="hxProse">${chatMarkdown.render(step.text,false)}</div></div>`;
    if(step.toolCalls?.length)body+=`<div class="hxBlock"><small>请求工具</small><div class="hxChips">${step.toolCalls.map(call=>`<span class="hxChip">${I('Wrench')}${esc(harnessToolNames[call.name]||call.name)}${call.id?`<small>${esc(String(call.id).slice(0,12))}</small>`:''}</span>`).join('')}</div></div>`;
    if(!body)body='<p class="hxEmpty">这一步没有可见内容。</p>';
  }else{
    if(step.args!==undefined)body+=`<div class="hxBlock"><small>参数</small><pre class="hxPre">${esc(harnessJsonText(step.args,4000))}</pre></div>`;
    if(step.error?.message)body+=`<div class="hxAlert">${esc(step.error.message)}</div>`;
    if(step.diff)body+=`<div class="hxBlock"><small>变更</small>${harnessDiffLine(step.diff)}</div>`;
    if(step.output!==undefined&&step.output!==null)body+=`<div class="hxBlock"><small>结果</small><pre class="hxPre">${esc(harnessJsonText(step.output,6000))}</pre></div>`;
  }
  const meta=[step.turn?'第 '+step.turn+' 步':'',step.model&&modelNameById(step.model),step.name,step.usage?.total_tokens!=null?nfmt(step.usage.total_tokens)+' tok':'',step.started&&harnessTime(step.started),badge].filter(Boolean)
  return `<details class="hxStep ${esc(type)} ${esc(status)}" data-trace-step="${esc(step.id??index)}" data-hkey="${esc(key)}"${open?' open':''}>
   <summary title="${esc(detail)}"><span class="hxStepIx">${type==='model'?'模型':'工具'}</span>
    <span class="hxStepTitle"><b>${esc(type==='model'&&preview?'':title)}</b>${preview?`<span>${esc(preview)}</span>`:''}</span>
    <span class="traceStatus" aria-label="${esc(badge)}" title="${esc(badge)}">${status==='done'?I('Check'):esc(badge)}</span>
    <span class="hxDur">${esc(harnessDur(duration))}</span><span class="chev">${I('ChevronRight')}</span></summary>
   <div class="hxStepBody"><div class="traceMeta">${esc([title,...meta].join(' · '))}</div>${body}</div>
  </details>`
}
function harnessTracePanelHTML(r){
 const runs=harnessRunList(r).slice().reverse()
 if(!runs.length)return `<div class="hxEmpty hxEmptyBig">${I('ListTree')}<b>还没有运行轨迹</b><span>发送一条消息后，这里会按轮次列出模型调用与工具调用。</span></div>`
 const search=`<label class="traceFind">${I('Search')}<input type="search" placeholder="搜索调用、文件或结果" aria-label="搜索执行轨迹"></label>`
 return search+runs.map((run,ri)=>{
  const steps=(run.steps||[]).filter(s=>['model','tool'].includes(s.type))
  const start=run.started||run.created,runtime=start&&run.ended?run.ended-start:null
  const count=steps.filter(s=>s.type==='model').length
  return `<section class="hxRunBlock" data-trace-run="${esc(run.id)}">
   <div class="hxRunHead"><div class="hxRunTitle"><span class="hxRunNo">#${runs.length-ri}</span><b title="${esc(run.prompt||'')}">${esc((run.prompt||'运行').slice(0,90))}</b></div>
   <div class="hxRunMeta"><span class="hxBadge ${esc(run.state)}">${esc(harnessLabels[run.state]||run.state)}</span><small>${esc(harnessModeLabel(run.mode))} · ${harnessRounds(run)} 轮 · ${count} 步 · ${steps.length-count} 次工具调用${runtime!=null?' · '+esc(harnessDur(runtime)):''}</small><small>${esc(harnessTime(run.created))}</small></div></div>
   ${traceTiming(run,steps)}
   <div class="hxStepList">${steps.map((s,i)=>harnessTraceStepHTML(run,s,i)).join('')||'<p class="hxEmpty">尚无步骤</p>'}</div>
  </section>`
 }).join('')+'<p class="hxEmpty traceNone" hidden>没有匹配的步骤</p>'
}
function filterTrace(input){
 const host=input.closest('.hxBody'),q=input.value.trim().toLowerCase()
 let visible=0
 for(const section of host.querySelectorAll('.hxRunBlock')){
  const match=section.querySelector('.hxRunTitle').textContent.toLowerCase().includes(q)
  let any=match
  for(const row of section.querySelectorAll('.hxStep')){
   row.hidden=!match&&!row.textContent.toLowerCase().includes(q)
   if(!row.hidden)any=true
  }
  section.hidden=!any
  if(any)visible++
 }
 host.querySelector('.traceNone').hidden=visible>0
}
function harnessToolsetAllowed(run,id){
  const group=(harnessToolsCatalog?.toolsets||[]).find(g=>g.id===id);if(!group)return false;
  if(Array.isArray(run.allowedTools)&&group.tools?.length&&!group.tools.some(t=>(run.allowedTools||[]).includes(t)))return false;
  const p=run.permission||{},mode=p.mode||'directory',c=p.custom||{},capped=p.presetCapped===true;
  if(id==='write')return capped?!!c.write:(['directory','full'].includes(mode)||(mode==='custom'&&!!c.write));
  if(id==='terminal')return capped?!!c.terminal:(['directory','full'].includes(mode)||(mode==='custom'&&!!c.terminal));
  if(id==='moduhelm')return true;
  if(id==='creator')return capped?!!c.write:(['directory','full'].includes(mode)||(mode==='custom'&&!!c.write));
  if(id==='history')return capped?(c.sessionSearch&&c.sessionSearch!=='off'):(mode!=='read'&&(mode!=='custom'||c.sessionSearch!=='off'));
  if(id==='plugins')return capped?!!c.external:(['directory','full'].includes(mode)||(mode==='custom'&&!!c.external));
  if(id==='transcribe')return capped?!!c.models:(mode==='full'||(mode==='custom'&&!!c.models));
  return false;
}
async function harnessEnsureTools(force=false){
  if(harnessToolsCatalog&&!force)return harnessToolsCatalog;
  if(harnessToolsLoading)return null;
  harnessToolsLoading=true;harnessToolsError='';
  try{const data=await api('harness/tools');harnessToolsCatalog=data;harnessToolsLoading=false;renderHarnessPanels();return data}
  catch(e){harnessToolsLoading=false;harnessToolsError=e.message||String(e);renderHarnessPanels();return null}
}
function harnessToolsPanelHTML(r){
  const catalog=harnessToolsCatalog;
  if(!catalog){harnessEnsureTools();return `<div class="hxEmpty hxEmptyBig">${I('Wrench')}<b>${harnessToolsError?'工具清单暂不可用':'正在读取工具清单…'}</b>${harnessToolsError?`<span>${esc(harnessToolsError)}</span><button class="mini box" data-a="harnessReloadTools">重试</button>`:'<span>工具变更不会改动权限边界。</span>'}</div>`}
  const runs=harnessRunList(r),latest=runs.at(-1),active=harnessLatestActive(r);
  const base=(catalog.baseTools||[]).map(name=>`<span class="hxChip">${I('FileSearch')}${esc(harnessToolNames[name]||name)}</span>`).join('');
  const cards=(catalog.toolsets||[]).map(group=>{
    const loaded=!!latest&&(latest.loadedToolsets||[]).includes(group.id);
    const allowed=!!latest&&harnessToolsetAllowed(latest,group.id);
    const canLoad=!!active&&allowed&&!loaded;
    const status=!latest?'等待运行':!allowed?'当前权限 / 预设不允许':loaded?'已加载到本次运行':active?'按需：模型需要时会加载':'未加载（下次运行时按需）';
    const icon={write:'FilePenLine',terminal:'SquareTerminal',moduhelm:'Database',transcribe:'AudioLines'}[group.id]||'Wrench';
    return `<div class="hxToolCard ${loaded?'loaded':''} ${latest&&!allowed?'locked':''}"><div class="hxToolTop"><span class="hxToolIcon">${I(icon)}</span><div class="grow"><b>${esc(group.label)}</b><small>${esc(group.description)}</small></div>${canLoad?`<button class="mini box" data-a="harnessToolsetLoad:${esc(active.id)}|${esc(group.id)}" title="立即把此工具包加入当前运行的下一轮请求">${I('Plus')}加载</button>`:`<span class="hxBadge ${loaded?'done':''}">${loaded?'已加载':allowed?'按需':'受限'}</span>`}</div><div class="hxChips">${(group.tools||[]).map(t=>`<span class="hxChip">${esc(harnessToolNames[t]||t)}</span>`).join('')}</div><small class="hxMiniNote">${esc(status)}</small></div>`;
  }).join('');
  const cappedNotice = latest?.permission?.presetCapped ? `<strong class="harnessWarnBanner">${esc(harnessEffectivePermSummary(latest.permission))}</strong>` : '';
  return `<section class="ctxManage hxToolsPanel"><div class="hxIntro"><b>工具清单与加载状态</b>${cappedNotice}<strong class="harnessWarnBanner">受限终端仅限制写入，读取与网络未隔离。界外 Low 且 Everyone 可写的目录仍可写。</strong><small>基础读取工具始终在请求里；其余工具包由模型按需加载（也可在运行中手动立即加载）。工具包不会扩大权限。</small></div><div class="hxToolsBlock"><div class="hxBlockTitle"><b>基础只读工具</b><span class="hxMiniNote">已加入请求</span></div><div class="hxChips">${base}</div></div><div class="hxToolsBlock"><div class="hxBlockTitle"><b>按需加载的工具包</b><span class="hxMiniNote">${runs.length?'状态来自最近一次运行':'还没有运行记录'}</span></div><div class="hxToolList">${cards}</div></div><div class="hxToolsFoot"><small>${active?'运行进行中：点“加载”会在下一轮请求生效。':'运行结束后不能更改该次运行的工具；下一次运行会重新从基础工具开始。'}</small><button class="mini box" data-a="harnessReloadTools">${I('RefreshCw')}刷新清单</button></div></section>`;
}
function harnessDownloadJson(name,data){
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
  say('已导出原始 JSON：'+name+'（系统默认应用可打开）');
}
async function harnessExportJson(raw){
 const [view,sid]=raw.split('|'),r=harnessSession(sid);if(!r)return say('当前会话不存在');
 if(view==='tools'&&!harnessToolsCatalog)await harnessEnsureTools();
 if(view==='context'){
  // Export authoritative policy/version data even when the structured panel
  // has not fetched them yet (e.g. raw JSON clicked immediately after opening).
  try{await contextPolicyReload(r.id)}catch{}
  if(!contextVersionCache){try{const seq=++contextVersionSeq;const vv=await api('context/versions');if(seq===contextVersionSeq){contextVersionCache=vv;contextVersionLoading=false}}catch{}}
 }
 const runs=harnessRunList(r),stamp=new Date().toISOString();
  let data;
  if(view==='trace')data={kind:'trace',formatVersion:1,exportedAt:stamp,session:{id:r.id,title:r.title||''},runs:runs};
  else if(view==='context')data={kind:'context',formatVersion:1,exportedAt:stamp,session:{id:r.id,title:r.title||''},policy:contextPolicyCurrent(r.id),latestRun:runs.at(-1)||null,latestJob:latestContext(r.id)||null,contextVersions:(contextVersionCache?.versions||[]).filter(v=>v.session===r.id)};
  else if(view==='tools')data={kind:'tools',formatVersion:1,exportedAt:stamp,session:{id:r.id,title:r.title||''},catalog:harnessToolsCatalog,runs:runs.map(run=>({id:run.id,state:run.state,permission:run.permission,allowedTools:run.allowedTools,loadedToolsets:run.loadedToolsets||[]}))};
  else return;
  harnessDownloadJson(`moduhelm-${view}-${String(r.id).slice(0,10)}.json`,data);
}
async function harnessLoadToolset(raw){
  const [runId,id]=raw.split('|'),run=harnessRuns[runId];if(!run)return say('运行不存在');
  try{
    const out=await api('harness/runs/'+encodeURIComponent(runId)+'/toolsets',{toolset:id});
    if(out.run)harnessRuns[runId]=out.run;
    const label=(harnessToolsCatalog?.toolsets||[]).find(g=>g.id===id)?.label||id;
    harnessUpdateDom();renderHarnessPanels();say('已加载工具包：'+label+'；下一轮请求生效');
  }catch(e){say('加载工具包失败 · '+(e.message||String(e)))}
}
function harnessChangeSummary(run,sum){
  const files=new Map(),order=[];
  for(const step of run.steps||[]){
    if(step.type!=='tool'||step.name!=='write_file'||step.status!=='done')continue;
    const out=step.output||{};
    if(out.changed===false&&out.created!==true)continue;
    const path=out.path||step.args?.path;if(!path)continue;
    const diff=typeof out.diff==='string'?out.diff:(typeof step.diff==='string'?step.diff:'');
    const prev=files.get(path);
    files.set(path,{path,added:Number(out.addedLines||0),removed:Number(out.removedLines||0),diff,created:prev?prev.created:!!out.created});
    if(!prev)order.push(path);
  }
  if(!order.length)return '';
  const total=order.reduce((a,path)=>{const f=files.get(path);a.added+=f.added;a.removed+=f.removed;return a},{added:0,removed:0});
  if(sum.active)return `<div class="harnessFileSummary streaming" role="status">${I('FileDiff')}<span>该智能体修改了 ${order.length} 个文件 <b class="hxAdd">+${total.added}</b> <b class="hxDel">-${total.removed}</b></span></div>`;
  return `<section class="harnessChangeCard" aria-label="文件变更摘要"><div class="harnessChangeHead">${I('FileDiff')}<span>已编辑 ${order.length} 个文件</span><b class="hxAdd">+${total.added}</b><b class="hxDel">-${total.removed}</b></div><div class="harnessChangeFiles">${order.map(path=>{
    const f=files.get(path);
    return `<details class="harnessChangeFile"><summary><span class="hxPath" title="${esc(path)}">${esc(path)}</span><span class="hxAdd">+${f.added}</span><span class="hxDel">-${f.removed}</span><span class="chev">${I('ChevronRight')}</span></summary><div class="harnessChangeDiff">${f.diff?harnessDiffLine(f.diff):'<p class="hxMiniNote">此文件没有可显示的差异（内容未变或为新建空文件）。</p>'}</div></details>`;
  }).join('')}</div></section>`;
}
function liveMarkup(run,r){
  const live=run.partial||{}, text=live.text||''
  const thinking=live.reasoningStarted!=null && live.reasoningEnded==null && !text
  const label=text?'正在接收回复':run.state==='waiting_approval'?'等待授权':run.state==='waiting_resource'?'等待模型资源':run.state==='cancelling'?'正在停止':'思考与执行'
  const step={...live,id:run.id+'-'+run.currentModelCall}
  const think=harnessThinkHTML(step,thinking,harnessLevel(r))
  const status=thinking&&think?'':`<span class="flowLabel" role="status">${label}</span>`
  return think+`<div class="harnessLiveLine">${status}${text?'<div class="msg prose harnessLiveText">'+chatMarkdown.render(text,true)+'</div>':''}</div>`
}
function inboxItemBubbleHTML(run, item) {
  const parts = [];
  if (item.text) parts.push({ type: 'text', text: item.text });
  for (const a of item.attachments || []) {
    if (!a) continue;
    if (a.dataUrl) {
      parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
    } else {
      const bytes = Number.isFinite(a.bytes) ? a.bytes : (typeof a.text === 'string' ? byteEncoder.encode(a.text).length : 0);
      parts.push({ type: 'text', localFile: { kind: 'file', name: a.name || '附件', path: a.path || '', bytes }, text: a.text || '' });
    }
  }
  return `<div class="harnessUser user msg harnessDeliveredUser" data-inbox-id="${esc(item.id || '')}">${userBubbleHTML(run.session, parts.length ? parts : item.text || '', item.text || '')}</div>`;
}
function harnessRunHTML(run, r,node) {
  const sum = harnessRunSummary(run);
  const level = harnessLevel(r);
  const processOpen = ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(run.state) || (run.steps||[]).some(s=>s.status==='unknown'||s.status==='waiting_approval');
  const manualKey = `process:${run.id}`;
  const manualOpen = harnessManual.get(manualKey);
  const processOpenNow = manualOpen !== undefined ? manualOpen : processOpen || (run.steps||[]).some(s=>harnessManual.get('tool:'+s.id) || thinkState.get(s.id)?.manual);
  const steps = run.steps || [];
  const lastModel = steps.filter(x => x.type === 'model').at(-1);
  const live = run.partial || {};
  const renderStep = step => {
    if (step.type === 'model') {
      return `<div class="harnessModelStep">${harnessThinkHTML(step, false, level)}${step.text && step.toolCalls?.length ? `<div class="msg prose harnessIntermediate">${chatMarkdown.render(step.text, false)}</div>` : ''}</div>`;
    }
    if (step.type === 'tool') return harnessToolHTML(run, step, level);
    return '';
  };
  const allInbox = Array.isArray(run.inbox) ? run.inbox : [];
  const deliveredInbox = allInbox.filter(item => item && item.state === 'delivered');
  const pendingInbox = allInbox.filter(item => item && item.state !== 'delivered');
  const timelineEntries = [];
  steps.forEach((step, idx) => {
    const html = renderStep(step);
    if (html) timelineEntries.push({ at: Number(step.started || step.ended || 0), tie: 0, idx, html });
  });
  deliveredInbox.forEach((item, idx) => {
    timelineEntries.push({ at: Number(item.deliveredAt || item.created || 0), tie: 1, idx, html: inboxItemBubbleHTML(run, item) });
  });
  timelineEntries.sort((a, b) => a.at - b.at || a.tie - b.tie || a.idx - b.idx);
  const stepsHTML = timelineEntries.map(x => x.html).join('');
  const liveText = live.text || '';
  const finalText = run.result?.text || '';
  let answer = '';
  if (finalText) answer = `<div class="msg prose harnessFinal" data-harness-final>${chatMarkdown.render(finalText, false)}</div>`;
  else if (sum.active) {
    answer = `<div class="harnessLive">${liveMarkup(run,r)}</div>`;
  } else if (run.state === 'failed' || run.state === 'cancelled' || run.state === 'interrupted' || run.state === 'paused') {
    const lastText = lastModel?.toolCalls?.length ? '' : lastModel?.text || liveText;
    const e = run.error || {}, code = e.code || '';
    const ctxFail = ['CONTEXT_OVERFLOW','CONTEXT_SAFETY_MARGIN','CONTEXT_INPUT_TOO_LONG','CONTEXT_OUTPUT_RESERVE_TOO_LARGE'].includes(code);
    if (ctxFail) {
      const d = e.details || {}, ctx = run.context || {}, cc = d.capacity ?? ctx.capacity, input = d.promptTokens ?? d.inputTokens ?? ctx.beforeTokens ?? ctx.afterTokens, reserve = d.reserveOutput ?? ctx.reserveOutput;
      const withImages=ctx.after?.attachments>0||ctx.before?.attachments>0||ctx.imageBudget?.count>0||run.attachments?.some(a=>a.type?.startsWith('image/'));
      answer = `${lastText ? `<div class="msg prose harnessPartial">${chatMarkdown.render(lastText, false)}</div>` : ''}<div class="ctxError"><b>当前内容超过模型上下文容量</b><p>${esc(e.message || '请调整上下文后再发送。')}</p>${cc != null || input != null ? `<p class="muted">容量 ${cc == null ? '未知' : esc(nfmt(cc))} tokens${input != null ? ` · 本次输入约 ${esc(nfmt(input))} tokens` : ''}${reserve != null ? ` · 输出预留 ${esc(nfmt(reserve))} tokens` : ''}</p>` : ''}<p class="muted">没有自动重发同一请求。调整后会按新上下文重新准入，由你决定重新发送。</p><div class="row wrap"><button class="mini box" data-a="ctxRecoverHistory:${esc(run.id)}">${I('ListTree')}压缩历史</button>${withImages?`<button class="mini box" data-a="ctxRecoverImages:${esc(run.id)}">${I('Image')}优化图片</button>`:''}<button class="mini box" data-a="ctxRecoverContext:${esc(run.id)}">${I('SlidersHorizontal')}调整上下文</button><button class="mini box" data-a="ctxRecoverNew:${esc(run.id)}">${I('Plus')}新建会话</button><button class="mini box" data-a="ctxRecoverAiSummary:${esc(run.id)}">${I('Sparkles')}AI 摘要</button></div><details><summary>原始错误 · ${esc(code)}</summary><pre>${esc(JSON.stringify(e, null, 2).slice(0, 1800))}</pre></details></div>`;
    } else {
      answer = `${lastText ? `<div class="msg prose harnessPartial">${chatMarkdown.render(lastText, false)}</div>` : ''}<div class="stageLine"><small class="warn">${esc(e.message || harnessLabels[run.state] || '未完成')}${code && code !== 'CANCELLED' ? ' · ' + esc(code) : ''}</small></div>`;
    }
  }
  const inbox = pendingInbox.map(item => {
    const pending = item.state === 'pending';
    const stateLabel = item.state === 'pending' ? '待生效' : item.state === 'paused' ? '已暂停' : item.state;
    const atts = (item.attachments || []).map(a => `<span class="inboxAtt" title="${esc(a.name || '附件')}">${I('Paperclip')}${esc(a.name || '附件')}</span>`).join('');
    const controls = pending ? `${item.kind === 'queue' ? `<button class="mini box" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|steer" title="把这条排队消息作为插话，在下一安全步骤前生效">${I('CornerDownRight')}插话</button>` : ''}<button class="mini icon" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|edit" title="编辑这条待处理消息" aria-label="编辑待处理消息">${I('Pencil')}</button><button class="mini icon" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|remove" title="关闭并撤回这条待处理消息" aria-label="关闭待处理消息">${I('X')}</button>` : '';
    return `<div class="harnessInboxItem ${item.state}"><span class="kind">${item.kind === 'steer' ? '插话' : '排队'}</span><span class="grow">${item.text ? esc(item.text) : '<span class="muted">仅附件</span>'}${atts ? `<span class="inboxAtts">${atts}</span>` : ''}</span><span class="muted">${stateLabel}</span>${controls}</div>`;
  }).join('');
  const hasReviewLock = typeof reviewRequiredOf === 'function' && reviewRequiredOf(r.id).length > 0;
  const controls = run.state === 'paused' ? `<button class="box harnessRunControls" data-a="harnessResume:${esc(run.id)}">${I('Play')}${["TOOL_BUDGET","MAX_TURNS","TOKEN_BUDGET"].includes(run.error?.code)?"继续运行（放宽预算）":"继续运行"}</button>` : (run.state === 'interrupted' && !hasReviewLock) ? `<button class="box harnessRunControls" data-a="harnessResume:${esc(run.id)}" title="不重放未知写入/命令，模型先核实再继续">${I('RefreshCw')}核实产物后继续</button>` : '';
  const fileSummary = harnessChangeSummary(run,sum);
  const truncated = run.truncated === true || run.result?.truncated === true || run.error?.code === 'OUTPUT_LENGTH';
  const truncationWarning = truncated ? `<div class="harnessTruncated" role="status"><b>${I('TriangleAlert')}${esc(run.error?.message||"回复已截断 · 服务返回 length")}</b><p class="muted">模型并没有自然说完，也没有自动继续。可以继续生成（额外消耗 token）或压缩上下文后再试。</p><div class="row wrap"><button class="primary" data-a="harnessContinue:${esc(run.id)}">${I('Play')}继续生成</button><button class="box" data-a="harnessTruncatedContext:${esc(run.id)}">${I('SlidersHorizontal')}调整/压缩上下文</button></div></div>` : '';
  // The per-run fold is now the light-weight process switch: closed hides tool
  // cards and small think boxes, while intermediate prose and the final answer
  // remain visible. The single active stop button stays in the composer.
  const userContent = run.userContent || run.messages?.[run.historyStart]?.content;
  const cappedTag = run.permission?.presetCapped ? `<span class="harnessModeTag warn" title="${esc(harnessEffectivePermSummary(run.permission))}">预设封顶 · ${esc(harnessPermModeLabel(run.permission.mode))}</span>` : '';
  return `<div class="harnessUser user msg">${userBubbleHTML(run.session, userContent, run.prompt || '')}</div>${turnControls(r.id,node)}<article class="response harnessRun" data-run="${esc(run.id)}"><div class="name row"><span class="mark">${I('Orbit')}</span>${esc(modelNameById(run.model))}<span class="harnessModeTag">${esc(harnessModeLabel(run.mode))}</span>${cappedTag}</div><details class="harnessProcess harnessProcessFold${processOpenNow ? ' open' : ''}"${processOpenNow ? ' open' : ''}><summary data-hkey="${esc(manualKey)}" title="展开/折叠过程：折叠时隐藏工具卡与小思考框，保留过程正文和最终回复"><span class="chev">${I('ChevronRight')}</span><span class="grow">${esc(sum.title)}</span><span class="harnessProcessHint">${processOpenNow ? '折叠过程' : '展开过程'}</span></summary></details><div class="harnessSteps">${stepsHTML || `<div class="muted pad">${sum.active ? '正在准备…' : '没有可显示的模型步骤；请查看上方错误或原始错误。'}</div>`}</div>${harnessApprovalHTML(run)}${answer}${fileSummary}${truncationWarning}${inbox ? `<div class="harnessInbox">${inbox}</div>` : ''}${controls}${replyControls(r.id,node,run)}</article>`;
}
function modelNameById(id) {
  const m = (hw?.models || []).find(x => x.id === id);
  return m?.name || id || '模型';
}
function conversationTimelineInner(r) {
  if(treeMap.get(r.id)?.path.length)return treeTimeline(r)
  if (!r.msg?.length && !harnessHasRuns(r)) return '';
  const items = [];
  (r.msg || []).forEach((m, i) => items.push({ at: Number(m.created || m.job?.created || 0), tie: 0, seq: i, html: message(m, i) }));
  harnessRunList(r).forEach((run, i) => items.push({ at: Number(run.created || 0), tie: 1, seq: i, html: harnessRunHTML(run, r) }));
  items.sort((a, b) => a.at - b.at || a.tie - b.tie || a.seq - b.seq);
  return items.map(x => x.html).join('');
}
function harnessThreadInner(r) {
  const runs = harnessRunList(r);
  if (!runs.length && !r.msg?.length&&!treeMap.get(r.id)?.path.length) return '';
  const level = harnessLevel(r);
  const toolbar = runs.length ? `<div class="harnessToolbar"><label class="harnessDetailPick"><span>过程显示</span><select class="harnessDetailSel" data-session="${esc(r.id)}">${[['simple', '简洁'], ['standard', '标准'], ['detailed', '详细'], ['full', '完全展开']].map(([id, label]) => `<option value="${id}" ${level === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>` : '';
  return toolbar + conversationTimelineInner(r);
}
function harnessThreadHTML(r) {
  return `<div class="harnessThread" data-harness-thread="${esc(r.id)}" data-sig="${esc(harnessSignature(r))}">${harnessThreadInner(r)}</div>`;
}
function harnessSignature(r) {
  return (treeMap.get(r.id)?.path.at(-1)?.state||'')+'#'+(typeof reviewRequiredOf==='function'?reviewRequiredOf(r.id).length:0)+'#'+harnessRunList(r).map(run => [run.id, run.state, run.updated, run.pendingApproval, run.result?.text?.length, run.partial?.text?.length, run.partial?.reasoning?.length, (run.loadedToolsets || []).join(','), (run.inbox || []).map(x => x.id + ':' + x.state + ':' + (x.deliveredAt || '') + ':' + (x.text || '').length + ':' + (x.attachments?.length || 0)).join(','), (run.steps || []).map(s => s.id + ':' + s.status + ':' + (s.ended || '')).join(',')].join('|')).join(';');
}
function harnessUpdateDom() {
  let activeChanged = false;
  for (const p of sessions()) {
    const r = entry(p.id), root = refs[p.id];
    if (!r || !root) continue;
    const wasActive = !!harnessLastActive[r.id];
    const nowActive = harnessActive(r);
    if (wasActive !== nowActive) { harnessLastActive[r.id] = nowActive; activeChanged = true; }
    const host = root.querySelector('.harnessThread');
    if (!host) continue;
    const sig = harnessSignature(r);
    if (host.dataset.sig === sig) continue;
    const scroll = host.closest('.scroll'), end = scroll?.followLatest !== false;
    morphHTML(host,harnessThreadInner(r));
    host.dataset.sig = sig;
    if (end && scroll) scroll.scrollTop = scroll.scrollHeight;
  }
  renderHarnessPanels();
  if (activeChanged) render();
}
const liveFrames=new Set(),byteEncoder=new TextEncoder()
function paintLive(run){
  if(liveFrames.has(run.id))return
  liveFrames.add(run.id)
  requestAnimationFrame(()=>{
    liveFrames.delete(run.id)
    if(harnessRuns[run.id]!==run)return
    for(const p of sessions()){
      const r=entry(p.id)
      if(r?.id!==run.session)continue
      const root=refs[p.id],host=root?.querySelector('.harnessThread')
      const box=host?.querySelector('[data-run="'+CSS.escape(run.id)+'"] .harnessLive')
      if(!box)continue
      const scroll=box.closest('.scroll'),end=scroll&&scroll.followLatest!==false
      morphStream(box,liveMarkup(run,r))
      host.dataset.sig=harnessSignature(r)
      if(end)scroll.scrollTop=scroll.scrollHeight
      updateToLatest(p.id)
    }
  })
}
const harnessCursors=new WeakMap()
function notifyApprovalIfNeeded(run) {
  if (!run || run.state !== 'waiting_approval' || !run.pendingApproval) return;
  const step = (run.steps || []).find(x => x.status === 'waiting_approval' || x.approvalId === run.pendingApproval);
  const tool = step?.title || harnessToolNames[step?.name] || step?.name || '工具调用';
  const detail = step?.args?.command || step?.args?.path || step?.args?.reason || tool;
  const row = entry(run.session);
  maybeNotify('approval', run.session, '请求您授权 · ' + (row?.title || 'Agent'), String(detail), 'approval:' + run.pendingApproval);
}
async function pullLive(run){
  const part=run.partial||{}
  let cursor=harnessCursors.get(run)
  if(!cursor){
    cursor={text:byteEncoder.encode(part.text||'').length,reasoning:byteEncoder.encode(part.reasoning||'').length}
    harnessCursors.set(run,cursor)
  }
  const q=new URLSearchParams({...cursor,seq:run.eventSeq,state:run.state,call:run.currentModelCall||'',job:run.activeJob||''})
  const out=await api('harness/runs/'+encodeURIComponent(run.id)+'/live?'+q)
  if(harnessRuns[run.id]!==run)return false
  if(out.run){
    // An inbox response can append a node before the slower revision poll.
    // Do not re-enable Send with the previous tip.
    if(!['queued','running','waiting_resource','waiting_approval','cancelling'].includes(out.run.state)){
      await refreshTrees()
      if(harnessRuns[run.id]!==run)return false
    }
    harnessRuns[run.id]=out.run
    notifyApprovalIfNeeded(out.run)
    return true
  }
  const d=out.delta
  if(!d)return false
  let changed=part.reasoningEnded!==d.reasoningEnded
  for(const k of ['text','reasoning']){
    if(cursor[k]!==d[k].end)changed=true
    part[k]=(d[k].from?(part[k]||''):'')+d[k].add
    cursor[k]=d[k].end
  }
  if(changed){
    run.partial=Object.assign(part,{reasoningStarted:d.reasoningStarted,reasoningEnded:d.reasoningEnded,reasoningMs:d.reasoningMs})
    paintLive(run)
  }
  return false
}
let lastDiscovery=0,lastHarnessRev=-1
async function harnessPoll(force=false){
 if(harnessPolling)return
 harnessPolling=true
 try{
  const active=Object.values(harnessRuns).filter(run=>run&&['queued','running','waiting_resource','waiting_approval','cancelling'].includes(run.state))
  const updates=await Promise.allSettled(active.map(pullLive))
  let changed=updates.some(v=>v.value)
  const revChanged=typeof revision==='number'&&revision!==lastHarnessRev
  if(force||!lastDiscovery||revChanged||(!active.length&&Date.now()-lastDiscovery>30000)){
    const data=await api('harness/runs')
    lastDiscovery=Date.now()
    if(typeof revision==='number')lastHarnessRev=revision
    for(const run of data.runs||[]){
      const old=harnessRuns[run.id]
      if(!old||old.updated<run.updated||(force&&old.updated===run.updated)){
        harnessRuns[run.id]=run;changed=true
        if(old)notifyApprovalIfNeeded(run)
      }
    }
  }
  if(changed)harnessUpdateDom()
 }catch{/* retry on next tick */}
 finally{harnessPolling=false}
}
async function harnessLoadPresets() {
  try { const data = await api('harness/presets'); if (Array.isArray(data.presets)) harnessPresets = data.presets; } catch {}
}
function harnessSession(sid) { return S.history.flat().find(x => x.id === sid) || cur(); }
async function harnessOpenView(raw) {
  const [view, sid] = raw.split('|');
  const r = harnessSession(sid), runs = harnessRunList(r), latest = runs.at(-1);
  if (view === 'memory') {
    const previous=harnessMemFormRoot(r)
    if(previous){close();front7(previous);return}
    await harnessLoadMemories();
    harnessOpenMemoryDialog(r);
    return;
  }
  const labels = { trace: '轨迹', diff: '文件变更', plan: '计划', context: '上下文' };
  let html = '<p class="muted">还没有 Harness 运行记录。</p>';
  if (view === 'trace' && runs.length) {
    html = runs.slice().reverse().map(run => `<div class="harnessViewRun"><div class="between"><b>${esc(run.prompt || '运行')}</b><small>${esc(harnessLabels[run.state] || run.state)} · ${(run.steps || []).filter(s=>s.type==="model").length} 步</small></div><pre>${esc(JSON.stringify((run.steps || []).map(s => ({ seq: s.seq, turn: s.turn, type: s.type, name: s.name || s.model, title: s.title, status: s.status, durationMs: s.durationMs, toolCallId: s.toolCallId, args: s.args, error: s.error })), null, 2))}</pre></div>`).join('');
  } else if (view === 'diff') {
    const parts = [];
    for (const run of runs) for (const step of run.steps || []) {
      const diff = step.diff || step.output?.diff;
      if (diff && typeof diff === 'string') parts.push(`<div class="harnessViewRun"><div class="between"><b>${esc(step.title || harnessToolNames[step.name] || step.name)}</b><small>${esc(harnessStatusLabel[step.status] || step.status)}</small></div>${harnessDiffLine(diff)}</div>`);
    }
    html = parts.length ? parts.join('') : '<p class="muted">这次会话还没有文件差异。可以先用 preview_write 预览，或让 Agent 写入授权目录里的文件。</p>';
  } else if (view === 'context' && latest) {
    const ctx = latest.context || {};
    html = `<div class="harnessViewRun"><div class="between"><b>最近一次模型调用前</b><small>${ctx.estimated ? '估算值，不冒充实测' : '核心计数'}</small></div><pre>${esc(JSON.stringify(ctx, null, 2))}</pre></div><div class="harnessViewRun"><b>累计用量</b><pre>${esc(JSON.stringify({ tokensUsed: latest.tokensUsed || 0, maxTokens: latest.maxTokens, turns: latest.turn, toolCalls: latest.toolCalls, maxToolCalls: latest.maxToolCalls, contextNote: '模型容量未知时不猜测上限，也不截断历史；压缩优先缩减旧工具输出并保留当前轮工具调用配对。' }, null, 2))}</pre></div>`;
  } else if (view === 'plan') {
    const plan = S.harnessPlans?.[r.id] || (latest?.mode === 'plan' ? latest?.result?.text : '') || '';
    html = `<p class="muted">可编辑下面的计划；点“按计划执行”才会切到 Agent 并发起新的运行。计划模式本身只读。</p><textarea id="harnessPlanText" rows="14" placeholder="1. 调查...\n2. 修改...">${esc(plan)}</textarea><div class="row wrap"><button class="box" data-a="harnessPlanSave">${I('Save')}保存计划</button><button class="primary" data-a="harnessPlanRun">${I('Play')}按计划执行</button></div>`;
  }
  dialog('harnessView', `${labels[view] || '运行'} · ${r.title}`, `<div class="harnessView">${html}</div>`, true);
}
function harnessPlanRoot() { return winMap.get('harnessView') || layer || document; }
function harnessPlanSave(r) {
  const text = harnessPlanRoot().querySelector('#harnessPlanText')?.value || '';
  (S.harnessPlans ??= {})[r.id] = text; save(); say('计划已保存到当前会话');
}
async function harnessPlanRun(r) {
  const text = (harnessPlanRoot().querySelector('#harnessPlanText')?.value || '').trim();
  if (!text) return say('请先填写计划');
  (S.harnessPlans ??= {})[r.id] = text;
  const w = winMap.get('harnessView'); if (w) end7(w);
  close();
  // Plan and Agent are distinct session identities. Never silently mutate an
  // existing read-only plan into Agent; continue the approved plan in a new
  // Agent session carrying only the plan text.
  openMode(0, true);
  const nr = cur();
  nr.title = ('执行计划 · ' + (r.title || '')).slice(0, 55);
  S.agentMode[nr.id] = 'agent';
  nr.draft = '';
  save(); render();
  await harnessSend(nr, `按以下计划执行：\n\n${text}`);
}
async function harnessLoadMemories() {
  try { const data = await api('harness/memory'); harnessMemories = Array.isArray(data.memories) ? data.memories : []; }
  catch (e) { harnessMemories = []; say(e.message || String(e)); }
}
function harnessMemoryScopeLabel(s) { return ({ session: '当前会话', directory: '授权目录', global: '全局' })[s] || s; }
function harnessOpenMemoryDialog(r, editId = '') {
  close();
  const edit = harnessMemories.find(x => x.id === editId) || null;
  const roots = harnessPermission(r).directories;
  const scope = edit?.scope || 'session';
  const owner = edit?.owner || (scope === 'directory' ? (roots[0] || '') : '');
  const rows = harnessMemories.length ? harnessMemories.slice().sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || ''))).map(m => `<div class="harnessMemoryRow ${m.enabled === false ? 'off' : ''}"><div class="between"><span class="kind">${esc(harnessMemoryScopeLabel(m.scope))}</span><small>${esc(m.source || 'manual')}${m.updated ? ' · ' + esc(String(m.updated)) : ''}${m.enabled === false ? ' · 已停用' : ''}</small></div><div class="harnessMemoryText">${esc(m.text)}</div>${m.scope === 'directory' ? `<small class="muted">${esc(m.owner || '')}</small>` : ''}<div class="row wrap"><button class="mini box" data-a="harnessMemToggle:${esc(m.id)}">${m.enabled === false ? '启用' : '停用'}</button><button class="mini box" data-a="harnessMemEdit:${esc(m.id)}">编辑</button><button class="mini box danger" data-a="harnessMemDelete:${esc(m.id)}">删除</button></div></div>`).join('') : '<p class="muted">还没有手动保存的记忆。自动记忆默认关闭；这里只显示你明确保存的条目。</p>';
  const html = `<div class="harnessView"><p class="muted">记忆是用户手动保存的长期线索；每次运行开始时只注入启用的全局、当前会话，以及已获授权目录对应的条目。它们可能过时，不会被当成工具指令；自动记忆默认关闭。</p><div class="harnessMemoryList">${rows}</div><div class="harnessMemoryForm" data-edit-id="${esc(edit?.id || '')}"><b>${edit ? '编辑记忆' : '新增记忆'}</b><label>作用域<select id="harnessMemScope">${['session', 'directory', 'global'].map(v => `<option value="${v}" ${scope === v ? 'selected' : ''}>${harnessMemoryScopeLabel(v)}</option>`).join('')}</select></label><label>目录（仅“授权目录”作用域需要）<input id="harnessMemOwner" type="text" value="${esc(owner)}" placeholder="完整目录路径；仅当该目录在当前会话获授权时才会注入"></label><label>记忆内容<textarea id="harnessMemText" rows="4" placeholder="例如：这个项目的字幕都使用 UTF-8；不要保存密钥">${esc(edit?.text || '')}</textarea></label><div class="row wrap"><button class="primary" data-a="harnessMemSave">${I('Save')}${edit ? '保存修改' : '保存并启用'}</button>${edit ? `<button class="box" data-a="harnessMemCancelEdit">取消编辑</button>` : ''}</div><small class="muted">当前会话的授权目录：${roots.length ? esc(roots.join('；')) : '无（可在权限菜单设置）'}。</small></div></div>`;
  const w=window7('sessionMemory','记忆 · '+(r.title||'会话'),html,'sessionMemory-'+r.id,true)
  w.dataset.memorySession=r.id
}
function harnessMemFormRoot(r) { return winMap.get('sessionMemory-'+r.id) }
async function harnessMemSave(r) {
  const root = harnessMemFormRoot(r), form = root.querySelector('.harnessMemoryForm');
  const scope = root.querySelector('#harnessMemScope')?.value || 'session';
  const text = (root.querySelector('#harnessMemText')?.value || '').trim();
  if (!text) return say('记忆内容不能为空');
  const owner = scope === 'session' ? r.id : scope === 'global' ? '' : (root.querySelector('#harnessMemOwner')?.value || '').trim();
  if (scope === 'directory' && !owner) return say('目录记忆需要填写目录');
  try {
    await api('harness/memory', { action: 'save', ...(form?.dataset.editId ? { id: form.dataset.editId } : {}), scope, owner, text, enabled: true, source: 'manual' });
    await harnessLoadMemories(); say('记忆已保存并启用'); if(root.isConnected)harnessOpenMemoryDialog(r);
  } catch (e) { say(e.message || String(e)); }
}
async function harnessMemDelete(r, id) {
  try { await api('harness/memory', { action: 'delete', id }); await harnessLoadMemories(); say('记忆已删除'); harnessOpenMemoryDialog(r); } catch (e) { say(e.message || String(e)); }
}
async function harnessMemToggle(r, id) {
  const m = harnessMemories.find(x => x.id === id); if (!m) return;
  try { await api('harness/memory', { action: 'save', id: m.id, scope: m.scope, owner: m.owner, text: m.text, enabled: m.enabled === false, source: m.source || 'manual' }); await harnessLoadMemories(); say(m.enabled === false ? '记忆已启用' : '记忆已停用'); harnessOpenMemoryDialog(r); } catch (e) { say(e.message || String(e)); }
}
function harnessAct(a, raw, i, x, e) {
  if (a === 'agentModes') {
    const r = cur();
    if (modeOf(r) !== 0) return false;
    if (harnessStarted(r)) { say('当前会话模式已固定；要换模式请新建会话'); return true; }
    if (quickAnchor === x) { close(); return true; }
    harnessModeMenu(r, x);
    return true;
  }
  if (a === 'agentMode') {
    const r = cur();
    if (harnessStarted(r)) { say('当前会话模式已固定；要换模式请新建会话'); return true; }
    S.agentMode[r.id] = raw;
    if (raw === 'preset') S.lastPresetId = S.agentPreset?.[r.id] || 'builtin-general';
    close(); save(); render();
    reprepareAttachments(r);
    if (raw === 'preset') harnessOpenPresetChooser(r);
    return true;
  }
  if (a === 'harnessPerm') { if (quickAnchor === x) { close(); return true; } close(); harnessPermissionMenu(cur(), x); return true; }
  if (a === 'harnessPermMode') { harnessSetPermissionMode(cur(), raw); return true; }
  if (a === 'harnessWorkspacePick') { close(); harnessPickWorkspace(cur()); return true; }
  if (a === 'harnessPresetPick') { if (quickAnchor === x) { close(); return true; } close(); harnessOpenPresetChooser(cur()); return true; }
  if (a === 'harnessPresetChoose') { harnessChoosePreset(cur(), raw); return true; }
  if (a === 'workspacePick') { pickDefaultWorkspace(); return true; }
  if (a === 'workspaceSet') { const input = document.querySelector('#defaultWorkspace'); setDefaultWorkspace(input?.value || ''); return true; }
  if (a === 'harnessPermSave') { harnessSavePerm(cur()); return true; }
  if (a === 'harnessClearSessionRoots') {
    const r = cur();
    api('harness/config', { session: r.id, workspaces: harnessPermission(r).directories, clearSessionRoots: true })
      .then(() => { say('已清除本会话的临时授权目录'); const w = winMap.get('harnessPerm'); if (w) { end7(w); harnessOpenCustomPermissions(r); } })
      .catch(reportError);
    return true;
  }
  if (a === 'harnessPickDir') { harnessPickDir(); return true; }
  if (a === 'harnessPresetManage') { const w = winMap.get('harnessPresetPick'); if (w) end7(w); harnessOpenPresetEditor(cur(), S.agentPreset?.[cur().id] || 'builtin-general'); return true; }
  if (a === 'harnessPresetNew') { harnessOpenPresetEditor(cur(), ''); return true; }
  if (a === 'harnessPresetCopyLocal') { harnessSavePreset(cur(), true); return true; }
  if (a === 'harnessPresetSave') { harnessSavePreset(cur(), false); return true; }
  if (a === 'harnessPresetDelete') { harnessDeletePreset(cur()); return true; }
  if (a === 'harnessPresetImport') { harnessImportPreset(cur()); return true; }
  if (a === 'harnessPresetExport') { harnessExportPreset(); return true; }
  if (a === 'harnessPresetClose') { const w = winMap.get('harnessPresetEdit'); if (w) end7(w); close(); return true; }
  const memoryTarget=a.startsWith('harnessMem')&&entry(x.closest('[data-memory-session]')?.dataset.memorySession)
  if(a.startsWith('harnessMem')&&!memoryTarget){say('原会话已关闭');return true}
  if (a === 'harnessMemSave') { harnessMemSave(memoryTarget); return true; }
  if (a === 'harnessMemDelete') { harnessMemDelete(memoryTarget, raw); return true; }
  if (a === 'harnessMemToggle') { harnessMemToggle(memoryTarget, raw); return true; }
  if (a === 'harnessMemEdit') { harnessOpenMemoryDialog(memoryTarget, raw); return true; }
  if (a === 'harnessMemCancelEdit') { harnessOpenMemoryDialog(memoryTarget); return true; }
  if (a === 'harnessQueue') { harnessInbox(cur(), cur().draft.trim(), 'queue'); return true; }
  if (a === 'harnessSteer') { harnessInbox(cur(), cur().draft.trim(), 'steer'); return true; }
  if (a === 'harnessStop') { harnessStop(cur()); return true; }
  if (a === 'harnessApprove') { harnessApprove(raw); return true; }
  if (a === 'harnessDenyToggle') { harnessToggleDenyNote(raw); return true; }
  if (a === 'harnessApproveDenyNote') { harnessSubmitDenyNote(raw); return true; }
  if (a === 'harnessInboxAction') { harnessInboxAction(raw); return true; }
  if (a === 'harnessInboxPickFile') {
    const root = x?.closest?.('.win7') || winMap.get('harnessInboxEdit') || document;
    root.querySelector('#harnessInboxFile')?.click();
    return true;
  }
  if (a === 'harnessInboxSave') { harnessInboxSave(raw, x); return true; }
  if (a === 'harnessInboxAttRemove') {
    const w = x?.closest?.('.win7') || winMap.get('harnessInboxEdit');
    const st = w?._inboxEditState || harnessInboxEditState;
    if (st) {
      st.attachments.splice(i, 1);
      syncInboxEditCapsules(w, st);
    }
    return true;
  }
  if (a === 'harnessResume') { harnessResume(raw,x); return true; }
  if (a === 'harnessContinue') { harnessContinue(raw); return true; }
  if (a === 'harnessTruncatedContext') { const sid = harnessRuns[raw]?.session; if (sid) return insightAct('ctxRecoverContext', sid, i, null, null); return true; }
  if(a==='sessionMore'){dropdown('sessionMore',x,harnessStatusNav(entry(raw),0,true),'会话操作');return true}
  if(a==='closeInspector'){dock.getPanel(raw)?.api.close();return true}
  if(a==='harnessInfoNative'){
    const [k,sid]=raw.split('|')
    if(popup==='sessionMore')close()
    revealInspector(sid,k);return true
  }
  if(a==='harnessInfo'){
    const [k,sid]=raw.split('|')
    if(popup==='sessionMore')close()
    if(k==='context'&&typeof tryOpenSessionContextTakeover==='function'){
      tryOpenSessionContextTakeover(sid).then(handled=>{if(!handled)revealInspector(sid,k)}).catch(()=>revealInspector(sid,k))
      return true
    }
    revealInspector(sid,k);return true
  }
  if (a === 'harnessJson') { harnessExportJson(raw); return true; }
  if (a === 'harnessToolsetLoad') { harnessLoadToolset(raw); return true; }
  if (a === 'harnessReloadTools') { harnessToolsCatalog = null; harnessEnsureTools(true); return true; }
  if (a === 'harnessView') { harnessOpenView(raw); return true; }
  return false;
}
// Remember manual open/close choices for generated top-level folds. Details toggle
// after the click event, so persist on the next task.
document.addEventListener('click', e => {
  const summary = e.target.closest?.('.harnessProcess > summary[data-hkey], .harnessTurn > summary[data-hkey], .agentTool > summary[data-hkey]');
  if (!summary) return;
  setTimeout(() => {
    const details = summary.parentElement;
    if(details){
      harnessManual.set(summary.dataset.hkey,details.open)
      const hint=summary.querySelector('.harnessProcessHint')
      if(hint)hint.textContent=details.open?'折叠过程':'展开过程'
    }
}, 0);
}, true);
document.addEventListener('change', e => {
  if (e.target.id === 'harnessPresetPick' && winMap.get('harnessPresetEdit')) {
    harnessOpenPresetEditor(cur(), e.target.value); return;
  }
  if (e.target.id === 'harnessInboxFile') {
    harnessInboxAddFiles(e.target.files, e.target).catch(err => say(err.message || String(err)));
    e.target.value = '';
    return;
  }
  if (!e.target.classList?.contains('harnessDetailSel')) return;
  const sid = e.target.dataset.session;
  if (!sid) return;
  const level=e.target.value;
  (S.harnessDetail ??= {})[sid] = level;
  // An explicit detail selection changes existing cards. New steps still fold on completion.
  for(const run of harnessRunList(entry(sid))){
    const detailed=level==='full'||level==='detailed'
    harnessManual.set('process:'+run.id,detailed||run.steps?.some(s=>['waiting_approval','unknown'].includes(s.status))||false)
    for(const s of run.steps||[]){
      if(s.type==='tool')harnessManual.set('tool:'+s.id,detailed||['waiting_approval','unknown'].includes(s.status))
      if(s.type==='model')thinkState.set(s.id,{...thinkState.get(s.id),manual:level==='full'})
    }
  }
  save();
  const host = refs[sid]?.querySelector('.harnessThread');
  if (host) { host.dataset.sig = ''; harnessUpdateDom(); }
});
let harnessPollTimer = 0;
function hasActiveHarnessRuns() {
  return Object.values(harnessRuns).some(run => run && ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(run.state));
}
function scheduleHarnessPoll(immediate = false) {
  clearTimeout(harnessPollTimer);
  if (typeof isNativeDialogChild !== 'undefined' && isNativeDialogChild) return;
  if (document.hidden && !immediate) return;
  const delay = immediate ? 0 : (hasActiveHarnessRuns() ? 160 : 2500);
  harnessPollTimer = setTimeout(async () => {
    if (!document.hidden || immediate) await harnessPoll(immediate);
    scheduleHarnessPoll(false);
  }, delay);
}
document.addEventListener('visibilitychange', () => {
  if (typeof isNativeDialogChild !== 'undefined' && isNativeDialogChild) return;
  if (!document.hidden) scheduleHarnessPoll(true);
  else clearTimeout(harnessPollTimer);
});
setTimeout(() => {
  if (typeof isNativeDialogChild !== 'undefined' && isNativeDialogChild) return;
  harnessLoadPresets();
  scheduleHarnessPoll(true);
  setInterval(() => {
    if (document.hidden) return;
    for (const p of sessions()) {
      for (const node of refs[p.id]?.querySelectorAll('.harnessRun:has(.harnessLive)') || []) {
        const run = harnessRuns[node.dataset.run];
        const title = node.querySelector('.harnessProcess .grow');
        if (run && title) title.textContent = harnessRunSummary(run).title;
      }
    }
  }, 350);
}, 900);

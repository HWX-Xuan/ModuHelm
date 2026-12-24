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
  { id: 'builtin-general', name: '通用助手', builtin: true, description: '先调查再动手，工作区内修改', permission: { mode: 'directory' } },
  { id: 'builtin-subtitle', name: '字幕校对', builtin: true, description: '字幕质检与另存修正版', permission: { mode: 'directory' } },
  { id: 'builtin-survey', name: '代码调查', builtin: true, description: '只读审查代码证据' }
];
let harnessPolling = false;
let harnessLastActive = {};
let harnessMemories = [];
const harnessManual = new Map();
const harnessToolNames = {
  list_dir: '查看目录', search_files: '搜索文件', read_file: '读取文件', preview_write: '预览差异',
  write_file: '写入文件', run_terminal: '运行终端', list_models: '查询模型', list_tasks: '查询任务',
  list_instances: '查询实例', transcribe_file: '调用转写'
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
  const custom = { read: true, write: false, terminal: false, models: false, external: false };
  if (harnessMode(r) === 'preset') {
    const preset = harnessPresets.find(x => x.id === (S.agentPreset?.[r.id] || 'builtin-general'));
    if (preset?.permission?.mode === 'read') return { mode: 'read', directories: [], custom };
  }
  const ws = sessionWorkspace(r);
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
      terminal: custom.terminal === true, models: custom.models === true, external: custom.external === true
    }
  };
}
function harnessPermLabel(r) {
  const p = harnessPermission(r);
  return ({ read: '仅可查看', directory: '工作区内修改', full: '完全权限', custom: '自定义' })[p.mode] || '仅可查看';
}
function harnessHasRuns(r) { return !!(S.harnessRuns?.[r.id] || []).length; }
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
  return `<button class="harnessPermBtn ${harnessPermission(r).mode}" data-a="harnessPerm" title="当前会话权限" aria-haspopup="menu">${I('ShieldCheck')}<span>${esc(harnessPermLabel(r))}</span>${I('ChevronDown')}</button>`;
}
function harnessModeButton(r) {
  const m = harnessMode(r);
  if (harnessStarted(r)) {
    return `<span class="composeMode harnessModeFixed" title="会话模式在首条消息后固定；要换模式请新建会话">${I(harnessIcons[m])}<span>${harnessModeLabel(m)}</span><small>已固定</small></span>`;
  }
  if (m === 'preset') {
    return `<button class="composeMode harnessPresetMode" data-a="harnessPresetPick" title="选择角色预设">${I(harnessIcons[m])}<span>${harnessModeLabel(m)}</span>${I('ChevronDown')}</button>`;
  }
  return `<button class="composeMode" data-a="agentModes" title="为当前新会话选择模式；首条消息后固定">${I(harnessIcons[m])}<span>${harnessModeLabel(m)}</span>${I('ChevronDown')}</button>`;
}
function harnessModeMenu(r, anchor) {
  const cur = harnessMode(r);
  const body = `<div class="harnessModeMenu"><div class="between"><b>新会话模式</b><small>首条消息后固定 · 换模式需新建会话</small></div>${HARNESS_MODES.map(([id, label, icon, hint]) => `<button class="harnessModeItem ${id === cur ? 'sel' : ''}" data-a="agentMode:${id}">${I(icon)}<span><b>${label}</b><small>${hint}</small></span></button>`).join('')}<p class="muted">新 Agent 会话默认工作区内修改；可切换为仅可查看或完全权限。工具动作由核心检查，权限范围外先停下请求审批。</p></div>`;
  dropdown('agentModes', anchor, body, '会话模式');
}
function harnessPermissionMenu(r, anchor) {
  const p = harnessPermission(r), ws = sessionWorkspace(r);
  const opt = (id, label, hint) => `<button class="harnessModeItem ${p.mode === id ? 'sel' : ''}" data-a="harnessPermMode:${id}">${I(id === 'read' ? 'Eye' : id === 'directory' ? 'FolderLock' : id === 'full' ? 'ShieldOpen' : 'SlidersHorizontal')}<span><b>${label}</b><small>${hint}</small></span></button>`;
  const body = `<div class="harnessModeMenu harnessPermMenu"><div class="between"><b>当前会话权限</b><small>${esc(harnessModeLabel(harnessMode(r)))}</small></div>${opt('read', '仅可查看', '只读调查，不写文件、不运行终端')}${opt('directory', '工作区内修改', '工作区沙盒内可读写；越界命令停下请求审批')}${opt('full', '完全权限', '不加目录限制；高风险命令仍会请确认')}${opt('custom', '自定义选项…', '单独选择读写、终端、模型调用与目录')}<p class="muted">工作区：${esc(ws || '未设置')}${p.mode === 'directory' ? ` <button class="mini box" data-a="harnessWorkspacePick">更换工作区</button>` : ''}</p><p class="muted">当前只契约式限制文件工具；终端受限令牌沙盒的实现状态以设置/报告为准。</p></div>`;
  dropdown('harnessPerm', anchor, body, '权限');
}
async function harnessSetPermissionMode(r, mode) {
  close();
  if (mode === 'custom') { harnessOpenCustomPermissions(r); return; }
  const ws = sessionWorkspace(r);
  if (mode === 'directory') {
    if (!ws) return say('请先在设置中选择 ModuHelm 默认工作区');
    const dirs = Array.isArray(S.agentPerm?.[r.id]?.directories) && S.agentPerm[r.id].directories.length ? S.agentPerm[r.id].directories : [ws];
    S.agentPerm[r.id] = { mode, directories: dirs, custom: harnessPermission(r).custom };
  } else {
    S.agentPerm[r.id] = { mode, directories: Array.isArray(S.agentPerm?.[r.id]?.directories) ? S.agentPerm[r.id].directories : [], custom: harnessPermission(r).custom };
  }
  save(); render();
  api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {});
  say('已切换当前会话权限：' + harnessPermLabel(r));
}
async function harnessPickWorkspace(r) {
  try {
    const picked = await api('picker', { folder: true });
    if (!picked.path) return;
    close();
    r.workspace = picked.path;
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
  const cb = (id, label, on) => `<label class="row harnessPermCb"><input id="${id}" type="checkbox" ${on ? 'checked' : ''}> ${label}</label>`;
  const html = `<p class="muted">自定义权限只属于当前会话。文件工具按下面勾选与授权目录检查；越界审批仍需由核心在真实拒绝后发出。</p>
  <input id="harnessPermMode" type="hidden" value="custom">
  <label>工作区 / 授权目录<textarea id="harnessPermDirs" rows="3" placeholder="每行一个目录">${esc(dirs.join('\n'))}</textarea></label>
  <div class="pad"><button class="mini box" data-a="harnessPickDir">${I('FolderOpen')}选择目录</button><small class="muted">也可直接粘贴完整路径；支持多行。</small></div>
  <fieldset><legend>自定义权限</legend>${cb('harnessPermRead', '读取授权目录', p.custom.read)}${cb('harnessPermWrite', '写入工作区', p.mode === 'custom' ? p.custom.write : true)}${cb('harnessPermTerminal', '终端（工作区内沙盒；越界审批）', p.custom.terminal)}${cb('harnessPermModels', '模型/原生创作调用（转写需审批）', p.custom.models)}</fieldset>
  <p class="muted">选择预设请在「预设」模式下从角色选择界面操作；导入预设不会自动获得目录、终端或模型调用权限。</p>
  <div class="row"><button class="primary" data-a="harnessPermSave">${I('Save')}保存自定义权限</button><button class="box" data-a="close">取消</button></div>`;
  dialog('harnessPerm', '自定义权限 · 当前会话', html);
}
function harnessReadPermDialog() {
  const root = winMap.get('harnessPerm') || layer || document;
  const mode = root.querySelector('#harnessPermMode')?.value || 'read';
  const directories = (root.querySelector('#harnessPermDirs')?.value || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const checked = id => !!root.querySelector('#' + id)?.checked;
  return { mode, directories, custom: { read: checked('harnessPermRead'), write: checked('harnessPermWrite'), terminal: checked('harnessPermTerminal'), models: checked('harnessPermModels'), external: false } };
}
function harnessSavePerm(r) {
  S.agentPerm[r.id] = harnessReadPermDialog();
  const w = winMap.get('harnessPerm');
  if (w) end7(w);
  close(); save(); render();
  api('harness/config', { session: r.id, mode: harnessMode(r), permission: harnessPermission(r), model: services[r.model]?.id }).catch(() => {});
  say('已保存当前会话的权限设置');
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
function harnessMessages(r, q) {
 const val = (k, d) => S.opts[r.id + '_' + k] ?? d;
 // The raw GPT-2 family is a base completion model, not an instruction model.
 // An empty system prompt is its default; the user can still opt in to a prompt.
 const legacy = /gpt[.-]?2/i.test(String(r.model || ''));
 const sys = val('系统提示词', legacy ? '' : '用自然的中文回答。尽量简练，保留细节。');
  const messages = sys ? [{ role: 'system', content: sys }] : [];
  // Agent/询问/计划/预设会话不继承普通聊天的模型上下文。每种会话模式从
  // 自己的运行记录构建历史；旧版混用会话的普通消息只是可见历史，不再发送。
  for (const run of harnessRunList(r)) {
    if (run.state === 'done' && run.result?.text) messages.push({ role: 'user', content: run.prompt }, { role: 'assistant', content: run.result.text });
  }
  const img = r.file && uploads.get(r.id);
  if (r.file && !img) throw Error('请重新选择图片');
  messages.push({ role: 'user', content: img ? [{ type: 'text', text: q }, { type: 'image_url', image_url: { url: img } }] : q });
  return messages;
}
async function harnessSend(r, q) {
  const mode = harnessMode(r);
  let model = services[r.model];
  if (mode === 'preset') {
    const pref = harnessPresets.find(x => x.id === (S.agentPreset?.[r.id] || 'builtin-general'))?.model;
    if (pref && services[pref]) model = services[pref];
  }
  if (!model) return say('请先选择模型');
  if (!q && !r.file) return say('请先输入内容');
 const body = {
 session: r.id, model: model.id, mode: mode === 'chat' ? 'agent' : mode,
 preset: mode === 'preset' ? (S.agentPreset?.[r.id] || 'builtin-general') : null,
 permission: harnessPermission(r), title: r.msg.length || harnessHasRuns(r) ? r.title : (q || r.file || r.title).slice(0, 48),
 prompt: q, messages: harnessMessages(r, q)
 };
 const maxOut = Number(S.opts[r.id + '_最大输出']);
 if (Number.isFinite(maxOut) && maxOut > 0) body.max_tokens = Math.min(262144, Math.max(1, Math.floor(maxOut)));
  r.sending = true;
  try {
    const run = await api('harness/runs', body);
    // Persist the fixed identity explicitly too; it is redundant with the
    // first-message rule but survives a reload before the first run is fetched.
    S.agentMode[r.id] = mode;
    (S.harnessRuns[r.id] ??= []).push(run.id);
    harnessRuns[run.id] = run;
    // Remember that this render already shows the active stop/inbox bar. A
    // very fast run may finish before the first harness poll; without this
    // seed, wasActive===false would skip the render that removes that bar.
    if (harnessActive(r)) harnessLastActive[r.id] = true;
    if (r.draft.trim() === q) r.draft = '';
    r.file = ''; uploads.delete(r.id);
    delete r.sending;
    if (r.title === '新建聊天会话' && q) r.title = q.slice(0, 32);
    save(); render();
  } catch (e) {
    delete r.sending;
    say(e.message || String(e));
  }
}
async function harnessInbox(r, text, kind) {
  const run = harnessLatestActive(r);
  if (!run) { await harnessSend(r, text); return; }
  if (!text.trim() && !r.file) return say('请先输入要发送的内容');
  const attachments = [];
  if (r.file && uploads.has(r.id)) {
    const dataUrl = uploads.get(r.id);
    const type = (String(dataUrl).match(/^data:([^;,]+)/) || [])[1] || 'image/png';
    attachments.push({ name: r.file, type, dataUrl });
  }
  try {
    const out = await api('harness/runs/' + run.id + '/messages', { kind, text: text.trim(), attachments });
    harnessRuns[run.id] = out.run;
    if (r.draft.trim() === text.trim()) r.draft = '';
    if (r.file) { r.file = ''; uploads.delete(r.id); }
    save(); render();
    say(kind === 'steer' ? '已插话，下一安全步骤生效' : '已加入排队，可在待处理消息里插话、编辑或撤回');
  } catch (e) { say(e.message || String(e)); }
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
async function harnessApprove(raw) {
  const [id, decision] = raw.split('|');
  try {
    await api('harness/approvals/' + id, { decision });
    say(decision === 'deny' ? '已拒绝该工具调用' : decision === 'allow_session' ? '已允许本会话同范围' : '已允许一次');
    await harnessPoll(true);
  } catch (e) { say(e.message || String(e)); }
}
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
function inboxAttsHTML(editable = false) {
  const list = harnessInboxEditState?.attachments || [];
  return list.map((a, i) => `<span class="inboxAtt">${I('Paperclip')}<span class="inboxAttName">${esc(a.name || '附件')}</span>${editable ? `<button class="mini icon" data-a="harnessInboxAttRemove:${i}" title="移除这个附件" aria-label="移除附件 ${esc(a.name || '')}">${I('X')}</button>` : ''}</span>`).join('');
}
function harnessEditInbox(runId, itemId) {
  const run = harnessRuns[runId], item = run?.inbox?.find(x => x.id === itemId);
  if (!item) return;
  harnessInboxEditState = { runId, itemId, attachments: JSON.parse(JSON.stringify(item.attachments || [])) };
  dialog('harnessInboxEdit', '编辑待处理消息', `<label>消息内容<textarea id="harnessInboxText" rows="5">${esc(item.text || '')}</textarea></label><div class="inboxEditAtts"><small class="muted">图片/文件附件</small><div id="harnessInboxAtts">${inboxAttsHTML(true)}</div><div class="row wrap"><input id="harnessInboxFile" type="file" accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,.log" multiple><small class="muted">图片原样随消息生效；文本文件内容会附在消息里发送。</small></div></div><div class="row"><button class="primary" data-a="harnessInboxSave:${runId}|${itemId}">${I('Save')}保存</button><button class="box" data-a="close">取消</button></div>`);
}
async function harnessInboxAddFiles(files) {
  if (!harnessInboxEditState) return;
  for (const f of [...(files || [])]) {
    if (f.size > 10 * 1024 * 1024) { say('单个附件请控制在 10 MB 以内'); continue; }
    const type = f.type || (/\.(png|jpe?g|webp)$/i.test(f.name) ? 'image/' + (f.name.split('.').pop().toLowerCase().replace('jpg', 'jpeg')) : 'application/octet-stream');
    if (/^image\/(png|jpeg|webp)$/i.test(type)) {
      const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error || Error('读取图片失败')); r.readAsDataURL(f); });
      harnessInboxEditState.attachments.push({ name: f.name, type, dataUrl });
    } else if (/^(text\/|application\/(json|xml|x-ndjson)$)/i.test(type) || /\.(txt|md|csv|json|log)$/i.test(f.name)) {
      const text = await f.text();
      harnessInboxEditState.attachments.push({ name: f.name, type: type || 'text/plain', text: text.slice(0, 200000) });
    } else {
      harnessInboxEditState.attachments.push({ name: f.name, type });
    }
  }
  const host = document.querySelector('#harnessInboxAtts');
  if (host) host.innerHTML = inboxAttsHTML(true);
}
async function harnessInboxSave(raw) {
  const [runId, itemId] = raw.split('|');
  const root = winMap.get('harnessInboxEdit') || layer || document;
  const text = root.querySelector('#harnessInboxText')?.value?.trim() || '';
  const attachments = harnessInboxEditState?.attachments || [];
  if (!text && !attachments.length) return say('消息和附件不能同时为空');
  try {
    const out = await api('harness/runs/' + runId + '/inbox', { action: 'edit', itemId, text, attachments });
    harnessRuns[runId] = out.run;
    harnessInboxEditState = null;
    const w = winMap.get('harnessInboxEdit'); if (w) end7(w);
    close(); render();
  } catch (e) { say(e.message || String(e)); }
}
async function harnessResume(runId) {
  const run = harnessRuns[runId];
  try {
    const out = await api('harness/runs/' + runId + '/resume', { confirm_unknown: run?.state === 'interrupted' });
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
function harnessRunSummary(run) {
  const steps = run.steps || [], tools = steps.filter(x => x.type === 'tool').length;
  const turns = steps.filter(x => x.type === 'model').length || run.turn || 0;
  const start = run.created, end = run.ended || Date.now();
  const sec = Math.max(0, (end - start) / 1000);
  const state = run.error?.code === 'OUTPUT_LENGTH' ? '已截断' : (harnessLabels[run.state] || run.state);
  const active = ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(run.state);
  return { title: `${active ? '进行中' : state} · ${turns} 轮 · ${tools} 步 · ${sec.toFixed(1)} 秒`, tools, turns, active };
}
function harnessLevel(r) {
  const v = S.harnessDetail?.[r.id];
  return ['simple', 'standard', 'detailed', 'full'].includes(v) ? v : 'standard';
}
function harnessThinkHTML(step, active, level = 'standard') {
  const reason = step.reasoning || '';
  if (!reason || S.ui?.showThinking === false) return '';
  const st = thinkState.get(step.id) || {};
  const open = st.manual !== undefined ? st.manual : (!!active || level === 'full');
  const since = step.started || Date.now();
  const sec = Math.max(0, ((step.ended || Date.now()) - since) / 1000);
  const label = active ? '思考中…' : `已思考 ${sec.toFixed(1)} 秒`;
  return `<div class="thinking simpleThink${active ? ' active' : ''}${open ? ' open' : ''}" data-think="${esc(step.id)}" data-since="${since}"><button class="thinkHead" data-a="thinkToggle" aria-expanded="${open}"><span class="thinkChev">${I('ChevronRight')}</span><span class="thinkLabel">${label}</span><span class="thinkClock">${active ? ' ' + sec.toFixed(1) + 's' : ''}</span></button><div class="thinkWrap"><div class="thinkBody">${chatMarkdown.render(reason, active)}</div></div></div>`;
}
function harnessDiffLine(diff) {
  if (!diff || typeof diff !== 'string') return '';
  return `<pre class="harnessDiff">${esc(diff.length > 12000 ? diff.slice(0, 12000) + '\n…（差异已截断）' : diff)}</pre>`;
}
function harnessToolHTML(run, step, level = 'standard') {
  const key = `tool:${step.id}`, manual = harnessManual.get(key);
  const status = step.status || 'running';
  const open = manual !== undefined ? manual : (['waiting_approval', 'error', 'denied', 'unknown'].includes(status) || level === 'full' || (level === 'detailed' && status === 'done'));
  const dur = step.durationMs != null ? (step.durationMs >= 1000 ? (step.durationMs / 1000).toFixed(1) + 's' : step.durationMs + 'ms') : (status === 'running' || status === 'validating' ? '…' : '');
  const icon = status === 'done' ? 'Check' : status === 'error' ? 'X' : status === 'denied' ? 'ShieldX' : status === 'waiting_approval' ? 'Clock3' : status === 'running' || status === 'validating' ? 'Loader' : 'Circle';
  let output = '';
  if (step.output !== undefined && step.output !== null) {
    let raw = typeof step.output === 'string' ? step.output : JSON.stringify(step.output, null, 2);
    if (raw.length > 12000) raw = raw.slice(0, 12000) + '\n…（输出已截断）';
    output = `<div class="harnessDetailBlock"><small>输出</small><pre>${esc(raw)}</pre></div>`;
  }
  if (step.error?.message) output += `<div class="harnessToolError">${esc(step.error.message)}</div>`;
  return `<details class="agentTool ${status}"${open ? ' open' : ''} data-tool="${esc(step.id)}"><summary data-hkey="${esc(key)}"><span class="agentToolIcon">${I(icon)}</span><span class="agentToolName">${esc(step.title || harnessToolNames[step.name] || step.name)}</span><span class="agentToolStatus">${harnessStatusLabel[status] || esc(status)}</span><span class="agentToolDur">${dur}</span><span class="chev">${I('ChevronRight')}</span></summary><div class="agentToolBody"><div class="harnessDetailBlock"><small>参数</small><pre>${esc(typeof step.args === 'string' ? step.args : JSON.stringify(step.args ?? {}, null, 2))}</pre></div>${step.diff ? harnessDiffLine(step.diff) : ''}${output}</div></details>`;
}
function harnessApprovalHTML(run) {
  if (run.state !== 'waiting_approval' || !run.pendingApproval) return '';
  const step = (run.steps || []).find(x => x.status === 'waiting_approval' || x.approvalId === run.pendingApproval);
  const tool = step?.title || harnessToolNames[step?.name] || step?.name || '工具调用';
  const rawScope = step?.approvalScope || '此范围';
  const escalated = String(rawScope).startsWith('terminal:full:');
  const scope = escalated ? '同一命令前缀升级到完全权限（仅当前会话）' : rawScope === 'terminal' ? '终端命令' : rawScope === 'model:transcribe' ? '模型转写调用' : rawScope;
  const reason = escalated && step?.args?.reason ? `<p class="muted">申请理由：${esc(step.args.reason)}</p>` : '';
  return `<div class="harnessApproval" role="alert"><div class="between"><b>${I('ShieldAlert')}需要你的授权</b><small>核心已暂停，尚未执行</small></div><p>${esc(tool)}</p>${reason}<pre>${esc(JSON.stringify(step?.args ?? {}, null, 2))}</pre><div class="row wrap"><button class="primary" data-a="harnessApprove:${esc(run.pendingApproval)}|allow_once">${I('Check')}${escalated ? '允许此次' : '允许一次'}</button><button class="box" data-a="harnessApprove:${esc(run.pendingApproval)}|allow_session">${I('ShieldCheck')}${escalated ? '允许同类' : '本会话同范围允许'}（${esc(scope)}）</button><button class="box danger" data-a="harnessApprove:${esc(run.pendingApproval)}|deny">${I('X')}拒绝</button></div></div>`;
}
function harnessRunHTML(run, r) {
  const sum = harnessRunSummary(run);
  const level = harnessLevel(r);
  const processOpen = ['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling', 'failed', 'paused', 'interrupted'].includes(run.state);
  const manualKey = `process:${run.id}`;
  const manualOpen = harnessManual.get(manualKey);
  const processOpenNow = manualOpen !== undefined ? manualOpen : (level === 'full' || level === 'detailed' || processOpen);
  const steps = run.steps || [];
  const lastModel = steps.filter(x => x.type === 'model').at(-1);
  const live = run.partial || {};
  const byTurn = new Map();
  steps.forEach(step => {
    if (!['model', 'tool'].includes(step.type)) return;
    const turn = step.turn || 1;
    if (!byTurn.has(turn)) byTurn.set(turn, []);
    byTurn.get(turn).push(step);
  });
  const renderStep = step => {
    if (step.type === 'model') {
      const activeModel = sum.active && step === lastModel && ['running', 'waiting_resource'].includes(run.state);
      return `<div class="harnessModelStep">${harnessThinkHTML(step, activeModel, level)}${step.text && step.toolCalls?.length ? `<div class="msg prose harnessIntermediate">${chatMarkdown.render(step.text, false)}</div>` : ''}</div>`;
    }
    if (step.type === 'tool') return harnessToolHTML(run, step, level);
    return '';
  };
  const turnHTML = [...byTurn.entries()].map(([turn, list]) => {
    const containsActive = sum.active && list.includes(lastModel) && ['running', 'waiting_resource'].includes(run.state);
    const alarm = list.some(s => s.type === 'tool' && ['waiting_approval', 'error', 'denied', 'unknown'].includes(s.status));
    const turnKey = `turn:${run.id}:${turn}`;
    const manualTurn = harnessManual.get(turnKey);
    const defaultTurnOpen = level === 'full' || level === 'detailed' ? true : alarm ? true : level === 'simple' ? false : containsActive;
    const turnOpen = manualTurn !== undefined ? manualTurn : defaultTurnOpen;
    const tools = list.filter(s => s.type === 'tool').length;
    const hint = containsActive ? '进行中' : alarm ? '需处理' : '';
    return `<details class="harnessTurn${turnOpen ? ' open' : ''}"${turnOpen ? ' open' : ''}><summary data-hkey="${esc(turnKey)}"><span class="chev">${I('ChevronRight')}</span><span class="grow">第 ${turn} 轮 · ${list.length} 步${tools ? ` · ${tools} 个工具` : ''}</span><span class="harnessProcessHint">${hint}</span></summary><div class="harnessTurnBody">${list.map(renderStep).join('')}</div></details>`;
  }).join('');
  const stepsHTML = steps.map(renderStep).join('');
  const liveText = live.text || '', liveReason = live.reasoning || '';
  const finalText = run.result?.text || '';
  let answer = '';
  if (finalText) answer = `<div class="msg prose harnessFinal" data-harness-final>${chatMarkdown.render(finalText, false)}</div>`;
  else if (sum.active) {
    answer = `${liveReason && !(lastModel?.reasoning) ? harnessThinkHTML({ id: run.id + '-live-think', reasoning: liveReason, started: run.updated }, true, level) : ''}<div class="harnessLiveLine"><span class="harnessSpinner">${I('Loader')}</span>${esc(liveText ? '正在接收回复…' : run.state === 'waiting_resource' ? '等待模型/资源…' : run.state === 'waiting_approval' ? '等待授权…' : '思考与执行中…')}${liveText ? `<div class="msg prose harnessLiveText">${chatMarkdown.render(liveText, true)}</div>` : ''}</div>`;
  } else if (run.state === 'failed' || run.state === 'cancelled' || run.state === 'interrupted' || run.state === 'paused') {
    const lastText = lastModel?.text || '';
    const e = run.error || {}, code = e.code || '';
    const ctxFail = ['CONTEXT_OVERFLOW','CONTEXT_INPUT_TOO_LONG','CONTEXT_OUTPUT_RESERVE_TOO_LARGE'].includes(code);
    if (ctxFail) {
      const d = e.details || {}, ctx = run.context || {}, cc = d.capacity ?? ctx.capacity, input = d.promptTokens ?? d.inputTokens ?? ctx.beforeTokens ?? ctx.afterTokens, reserve = d.reserveOutput ?? ctx.reserveOutput;
      const raw = d.raw || d.details?.raw || '';
      answer = `${lastText ? `<div class="msg prose harnessPartial">${chatMarkdown.render(lastText, false)}</div>` : ''}<div class="ctxError"><b>当前内容超过模型上下文容量</b><p>${esc(e.message || '请调整上下文后再发送。')}</p>${cc != null || input != null ? `<p class="muted">容量 ${cc == null ? '未知' : esc(nfmt(cc))} tokens${input != null ? ` · 本次输入约 ${esc(nfmt(input))} tokens` : ''}${reserve != null ? ` · 输出预留 ${esc(nfmt(reserve))} tokens` : ''}</p>` : ''}<p class="muted">没有自动重发同一请求。调整后会按新上下文重新准入，由你决定重新发送。</p><div class="row wrap"><button class="mini box" data-a="ctxRecoverHistory:${esc(run.id)}">${I('ListTree')}压缩历史</button><button class="mini box" data-a="ctxRecoverImages:${esc(run.id)}">${I('Image')}优化图片</button><button class="mini box" data-a="ctxRecoverContext:${esc(run.id)}">${I('SlidersHorizontal')}调整上下文</button><button class="mini box" data-a="ctxRecoverNew:${esc(run.id)}">${I('Plus')}新建会话</button><button class="mini box" data-a="ctxRecoverAiSummary:${esc(run.id)}">${I('Sparkles')}AI 摘要</button></div><details><summary>原始错误 · ${esc(code)}</summary><pre>${esc(JSON.stringify(e, null, 2).slice(0, 1800))}</pre></details></div>`;
    } else {
      answer = `${lastText ? `<div class="msg prose harnessPartial">${chatMarkdown.render(lastText, false)}</div>` : ''}<div class="stageLine"><small class="warn">${esc(e.message || harnessLabels[run.state] || '未完成')}${code && code !== 'CANCELLED' ? ' · ' + esc(code) : ''}</small></div>`;
    }
  }
  const inbox = (run.inbox || []).map(item => {
    const pending = item.state === 'pending';
    const stateLabel = item.state === 'pending' ? '待生效' : item.state === 'delivered' ? '已送达' : item.state === 'paused' ? '已暂停' : item.state;
    const atts = (item.attachments || []).map(a => `<span class="inboxAtt" title="${esc(a.name || '附件')}">${I('Paperclip')}${esc(a.name || '附件')}</span>`).join('');
    const controls = pending ? `${item.kind === 'queue' ? `<button class="mini box" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|steer" title="把这条排队消息作为插话，在下一安全步骤前生效">${I('CornerDownRight')}插话</button>` : ''}<button class="mini icon" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|edit" title="编辑这条待处理消息" aria-label="编辑待处理消息">${I('Pencil')}</button><button class="mini icon" data-a="harnessInboxAction:${esc(run.id)}|${esc(item.id)}|remove" title="关闭并撤回这条待处理消息" aria-label="关闭待处理消息">${I('X')}</button>` : '';
    return `<div class="harnessInboxItem ${item.state}"><span class="kind">${item.kind === 'steer' ? '插话' : '排队'}</span><span class="grow">${item.text ? esc(item.text) : '<span class="muted">仅附件</span>'}${atts ? `<span class="inboxAtts">${atts}</span>` : ''}</span><span class="muted">${stateLabel}</span>${controls}</div>`;
  }).join('');
  const controls = sum.active ? `<div class="row wrap harnessRunControls"><button class="box danger" data-a="harnessStop:${esc(run.id)}">${I('Square')}停止</button><small class="muted">停止保留已生成输出，剩余队列暂停</small></div>` : run.state === 'paused' ? `<button class="box" data-a="harnessResume:${esc(run.id)}">${I('Play')}继续运行（放宽预算）</button>` : run.state === 'interrupted' ? `<button class="box" data-a="harnessResume:${esc(run.id)}" title="不重放未知写入/命令，模型先核实再继续">${I('RefreshCw')}核实产物后继续</button>` : '';
  const truncated = run.truncated === true || run.result?.truncated === true || run.error?.code === 'OUTPUT_LENGTH';
  const truncationWarning = truncated ? `<div class="harnessTruncated" role="status"><b>${I('TriangleAlert')}已达到最大输出长度，本次回复被截断</b><p class="muted">模型并没有自然说完，也没有自动继续。可以继续生成（额外消耗 token）或压缩上下文后再试。</p><div class="row wrap"><button class="primary" data-a="harnessContinue:${esc(run.id)}">${I('Play')}继续生成</button><button class="box" data-a="harnessTruncatedContext:${esc(run.id)}">${I('SlidersHorizontal')}调整/压缩上下文</button></div></div>` : '';
  // The large per-run think control is a *visibility switch for all small think
  // boxes only*. `.harnessSteps` is deliberately a sibling so narration blocks
  // and tool cards stay visible when this details element is closed.
  return `<div class="harnessUser user msg">${esc(run.prompt || '')}</div><article class="response harnessRun" data-run="${esc(run.id)}"><div class="name row"><span class="mark">${I('Orbit')}</span>${esc(modelNameById(run.model))}<span class="harnessModeTag">${esc(harnessModeLabel(run.mode))}</span></div><details class="harnessProcess harnessProcessFold${processOpenNow ? ' open' : ''}"${processOpenNow ? ' open' : ''}><summary data-hkey="${esc(manualKey)}" title="只显示/隐藏全部思考小框；过程正文始终保留"><span class="chev">${I('ChevronRight')}</span><span class="grow">${esc(sum.title)}</span><span class="harnessProcessHint">${sum.active ? '再次点击隐藏思考小框' : '显示/隐藏思考小框'}</span></summary></details><div class="harnessSteps">${stepsHTML || `<div class="muted pad">${sum.active ? '正在准备…' : '没有可显示的模型步骤；请查看上方错误或原始错误。'}</div>`}</div>${harnessApprovalHTML(run)}${answer}${truncationWarning}${inbox ? `<div class="harnessInbox">${inbox}</div>` : ''}${controls}</article>`;
}
function modelNameById(id) {
  const m = (hw?.models || []).find(x => x.id === id);
  return m?.name || id || '模型';
}
function conversationTimelineInner(r) {
  if (!r.msg?.length && !harnessHasRuns(r)) return '';
  const items = [];
  (r.msg || []).forEach((m, i) => items.push({ at: Number(m.created || m.job?.created || 0), tie: 0, seq: i, html: message(m, i) }));
  harnessRunList(r).forEach((run, i) => items.push({ at: Number(run.created || 0), tie: 1, seq: i, html: harnessRunHTML(run, r) }));
  items.sort((a, b) => a.at - b.at || a.tie - b.tie || a.seq - b.seq);
  return items.map(x => x.html).join('');
}
function harnessThreadInner(r) {
  const runs = harnessRunList(r);
  if (!runs.length && !r.msg?.length) return '';
  const level = harnessLevel(r);
  const toolbar = runs.length ? `<div class="harnessToolbar"><div class="row wrap">${btn('harnessView:trace|' + r.id, '轨迹', 'ListTree', 'mini box')}${btn('harnessView:diff|' + r.id, '文件变更', 'FileDiff', 'mini box')}${btn('harnessView:context|' + r.id, '上下文', 'Gauge', 'mini box')}${btn('harnessView:memory|' + r.id, '记忆', 'BookOpen', 'mini box')}</div><label class="harnessDetailPick"><span>过程显示</span><select class="harnessDetailSel" data-session="${esc(r.id)}">${[['simple', '简洁'], ['standard', '标准'], ['detailed', '详细'], ['full', '完全展开']].map(([id, label]) => `<option value="${id}" ${level === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>` : '';
  return toolbar + conversationTimelineInner(r);
}
function harnessThreadHTML(r) {
  return `<div class="harnessThread" data-harness-thread="${esc(r.id)}" data-sig="${esc(harnessSignature(r))}">${harnessThreadInner(r)}</div>`;
}
function harnessSignature(r) {
  return harnessRunList(r).map(run => [run.id, run.state, run.updated, run.pendingApproval, run.result?.text?.length, run.partial?.text?.length, run.partial?.reasoning?.length, run.pendingApproval, (run.steps || []).map(s => s.id + ':' + s.status + ':' + (s.ended || '')).join(',')].join('|')).join(';');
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
    const scroll = host.closest('.scroll'), end = !scroll || scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 80;
    host.innerHTML = harnessThreadInner(r);
    host.dataset.sig = sig;
    if (end && scroll) scroll.scrollTop = scroll.scrollHeight;
  }
  if (activeChanged) render();
}
async function harnessPoll(force = false) {
  if (harnessPolling) return;
  harnessPolling = true;
  try {
    const data = await api('harness/runs');
    let changed = false;
    for (const run of data.runs || []) {
      const old = harnessRuns[run.id];
      if (force || !old || JSON.stringify(old) !== JSON.stringify(run)) { harnessRuns[run.id] = run; changed = true; }
    }
    if (changed) harnessUpdateDom();
  } catch { /* core temporarily unavailable; poll again */ }
  finally { harnessPolling = false; }
}
async function harnessLoadPresets() {
  try { const data = await api('harness/presets'); if (Array.isArray(data.presets)) harnessPresets = data.presets; } catch {}
}
function harnessSession(sid) { return S.history.flat().find(x => x.id === sid) || cur(); }
async function harnessOpenView(raw) {
  const [view, sid] = raw.split('|');
  const r = harnessSession(sid), runs = harnessRunList(r), latest = runs.at(-1);
  if (view === 'memory') {
    await harnessLoadMemories();
    harnessOpenMemoryDialog(r);
    return;
  }
  const labels = { trace: '轨迹', diff: '文件变更', plan: '计划', context: '上下文' };
  let html = '<p class="muted">还没有 Harness 运行记录。</p>';
  if (view === 'trace' && runs.length) {
    html = runs.slice().reverse().map(run => `<div class="harnessViewRun"><div class="between"><b>${esc(run.prompt || '运行')}</b><small>${esc(harnessLabels[run.state] || run.state)} · ${(run.steps || []).length} 步</small></div><pre>${esc(JSON.stringify((run.steps || []).map(s => ({ seq: s.seq, turn: s.turn, type: s.type, name: s.name || s.model, title: s.title, status: s.status, durationMs: s.durationMs, toolCallId: s.toolCallId, args: s.args, error: s.error })), null, 2))}</pre></div>`).join('');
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
  const old = winMap.get('harnessView'); if (old) end7(old);
  close();
  const edit = harnessMemories.find(x => x.id === editId) || null;
  const roots = harnessPermission(r).directories;
  const scope = edit?.scope || 'session';
  const owner = edit?.owner || (scope === 'directory' ? (roots[0] || '') : '');
  const rows = harnessMemories.length ? harnessMemories.slice().sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || ''))).map(m => `<div class="harnessMemoryRow ${m.enabled === false ? 'off' : ''}"><div class="between"><span class="kind">${esc(harnessMemoryScopeLabel(m.scope))}</span><small>${esc(m.source || 'manual')}${m.updated ? ' · ' + esc(String(m.updated)) : ''}${m.enabled === false ? ' · 已停用' : ''}</small></div><div class="harnessMemoryText">${esc(m.text)}</div>${m.scope === 'directory' ? `<small class="muted">${esc(m.owner || '')}</small>` : ''}<div class="row wrap"><button class="mini box" data-a="harnessMemToggle:${esc(m.id)}">${m.enabled === false ? '启用' : '停用'}</button><button class="mini box" data-a="harnessMemEdit:${esc(m.id)}">编辑</button><button class="mini box danger" data-a="harnessMemDelete:${esc(m.id)}">删除</button></div></div>`).join('') : '<p class="muted">还没有手动保存的记忆。自动记忆默认关闭；这里只显示你明确保存的条目。</p>';
  const html = `<div class="harnessView"><p class="muted">记忆是用户手动保存的长期线索；每次运行开始时只注入启用的全局、当前会话，以及已获授权目录对应的条目。它们可能过时，不会被当成工具指令；自动记忆默认关闭。</p><div class="harnessMemoryList">${rows}</div><div class="harnessMemoryForm" data-edit-id="${esc(edit?.id || '')}"><b>${edit ? '编辑记忆' : '新增记忆'}</b><label>作用域<select id="harnessMemScope">${['session', 'directory', 'global'].map(v => `<option value="${v}" ${scope === v ? 'selected' : ''}>${harnessMemoryScopeLabel(v)}</option>`).join('')}</select></label><label>目录（仅“授权目录”作用域需要）<input id="harnessMemOwner" type="text" value="${esc(owner)}" placeholder="完整目录路径；仅当该目录在当前会话获授权时才会注入"></label><label>记忆内容<textarea id="harnessMemText" rows="4" placeholder="例如：这个项目的字幕都使用 UTF-8；不要保存密钥">${esc(edit?.text || '')}</textarea></label><div class="row wrap"><button class="primary" data-a="harnessMemSave">${I('Save')}${edit ? '保存修改' : '保存并启用'}</button>${edit ? `<button class="box" data-a="harnessMemCancelEdit">取消编辑</button>` : ''}</div><small class="muted">当前会话的授权目录：${roots.length ? esc(roots.join('；')) : '无（可在权限菜单设置）'}。</small></div></div>`;
  dialog('harnessView', `记忆 · ${r.title}`, html, true);
}
function harnessMemFormRoot() { return winMap.get('harnessView') || layer || document; }
async function harnessMemSave(r) {
  const root = harnessMemFormRoot(), form = root.querySelector('.harnessMemoryForm');
  const scope = root.querySelector('#harnessMemScope')?.value || 'session';
  const text = (root.querySelector('#harnessMemText')?.value || '').trim();
  if (!text) return say('记忆内容不能为空');
  const owner = scope === 'session' ? r.id : scope === 'global' ? '' : (root.querySelector('#harnessMemOwner')?.value || '').trim();
  if (scope === 'directory' && !owner) return say('目录记忆需要填写目录');
  try {
    await api('harness/memory', { action: 'save', ...(form?.dataset.editId ? { id: form.dataset.editId } : {}), scope, owner, text, enabled: true, source: 'manual' });
    await harnessLoadMemories(); say('记忆已保存并启用'); harnessOpenMemoryDialog(r);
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
  if (a === 'harnessPickDir') { harnessPickDir(); return true; }
  if (a === 'harnessPresetManage') { const w = winMap.get('harnessPresetPick'); if (w) end7(w); harnessOpenPresetEditor(cur(), S.agentPreset?.[cur().id] || 'builtin-general'); return true; }
  if (a === 'harnessPresetNew') { harnessOpenPresetEditor(cur(), ''); return true; }
  if (a === 'harnessPresetCopyLocal') { harnessSavePreset(cur(), true); return true; }
  if (a === 'harnessPresetSave') { harnessSavePreset(cur(), false); return true; }
  if (a === 'harnessPresetDelete') { harnessDeletePreset(cur()); return true; }
  if (a === 'harnessPresetImport') { harnessImportPreset(cur()); return true; }
  if (a === 'harnessPresetExport') { harnessExportPreset(); return true; }
  if (a === 'harnessPresetClose') { const w = winMap.get('harnessPresetEdit'); if (w) end7(w); close(); return true; }
  if (a === 'harnessMemSave') { harnessMemSave(cur()); return true; }
  if (a === 'harnessMemDelete') { harnessMemDelete(cur(), raw); return true; }
  if (a === 'harnessMemToggle') { harnessMemToggle(cur(), raw); return true; }
  if (a === 'harnessMemEdit') { harnessOpenMemoryDialog(cur(), raw); return true; }
  if (a === 'harnessMemCancelEdit') { harnessOpenMemoryDialog(cur()); return true; }
  if (a === 'harnessQueue') { harnessInbox(cur(), cur().draft.trim(), 'queue'); return true; }
  if (a === 'harnessSteer') { harnessInbox(cur(), cur().draft.trim(), 'steer'); return true; }
  if (a === 'harnessStop') { harnessStop(cur()); return true; }
  if (a === 'harnessApprove') { harnessApprove(raw); return true; }
  if (a === 'harnessInboxAction') { harnessInboxAction(raw); return true; }
  if (a === 'harnessInboxSave') { harnessInboxSave(raw); return true; }
  if (a === 'harnessInboxAttRemove') {
    if (harnessInboxEditState) {
      harnessInboxEditState.attachments.splice(i, 1);
      const host = document.querySelector('#harnessInboxAtts');
      if (host) host.innerHTML = inboxAttsHTML(true);
    }
    return true;
  }
  if (a === 'harnessResume') { harnessResume(raw); return true; }
  if (a === 'harnessContinue') { harnessContinue(raw); return true; }
  if (a === 'harnessTruncatedContext') { const sid = harnessRuns[raw]?.session; if (sid) return insightAct('ctxRecoverContext', sid, i, null, null); return true; }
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
    if (details) harnessManual.set(summary.dataset.hkey, details.open);
}, 0);
}, true);
document.addEventListener('change', e => {
  if (e.target.id === 'harnessPresetPick' && winMap.get('harnessPresetEdit')) {
    harnessOpenPresetEditor(cur(), e.target.value); return;
  }
  if (e.target.id === 'harnessInboxFile') {
    harnessInboxAddFiles(e.target.files).catch(err => say(err.message || String(err)));
    e.target.value = '';
    return;
  }
  if (!e.target.classList?.contains('harnessDetailSel')) return;
  const sid = e.target.dataset.session;
  if (!sid) return;
  (S.harnessDetail ??= {})[sid] = e.target.value;
  save();
  const host = refs[sid]?.querySelector('.harnessThread');
  if (host) { host.dataset.sig = ''; harnessUpdateDom(); }
});
setTimeout(() => { harnessLoadPresets(); harnessPoll(); setInterval(harnessPoll, 600); }, 900);

#!/usr/bin/env node
// v0.6.1 Frontend UX & SDK Closure regression suite (covers all 16 closure items).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function extractFn(code, name) {
  const re = new RegExp(`(?:^|\\n)(async\\s+)?function\\s+${name}\\s*\\(`);
  const m = re.exec(code);
  assert.ok(m, 'Missing function ' + name);
  const start = m.index + (code[m.index] === '\n' ? 1 : 0);
  let p = code.indexOf('(', start), pDepth = 0;
  for (; p < code.length; p++) {
    if (code[p] === '(') pDepth++;
    else if (code[p] === ')') { pDepth--; if (pDepth === 0) break; }
  }
  let i = code.indexOf('{', p), depth = 0, inStr = '', esc = false, lineComment = false, blockComment = false;
  for (; i < code.length; i++) {
    const ch = code[i], next = code[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (esc) { esc = false; continue; }
    if (inStr) {
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return code.slice(start, i + 1);
    }
  }
  throw new Error('Unclosed function ' + name);
}

const apiJs = read('ui/desk/api.js');
const appJs = read('ui/desk/app.js');
const desktopJs = read('ui/desk/desktop.js');
const harnessJs = read('ui/desk/harness.js');
const prefsJs = read('ui/desk/preferences.js');
const sixJs = read('ui/desk/six.js');
const workbenchJs = read('ui/desk/workbench.js');
const windowsJs = read('ui/desk/windows.js');
const panelsJs = read('ui/desk/panels.js');
const desktopCss = read('ui/desk/desktop.css');
const harnessCss = read('ui/desk/harness.css');
const workbenchCss = read('ui/desk/workbench.css');
const workspaceCss = read('ui/desk/workspace.css');
const paletteCjs = read('ui/desk/palette.cjs');

async function testN02_F02_F04() {
  // Build isolated VM harness using actual functions from api.js and desktop.js
  let calls = [];
  let summaryMode = 'fail500';
  let serverJobs = [];
  let failDetailOnce = new Set();
  const renderedPopups = [];

  const ctx = {
    URLSearchParams, Map, Set, Number, Array, Object, Promise, Error, Date, Math, JSON,
    console,
    S: { slots: ['m1'], history: [[{ id: 's1', title: 'S1', model: 0, msg: [] }]], tab: [0], mode: 0, ui: { showThinking: true, fold: true } },
    services: [{ id: 'm1', name: 'M1', kind: 'chat', source: 'local' }],
    jobs: [],
    tasks: [],
    refs: {},
    popup: 'tasks',
    pendingJobWrites: 0,
    revision: 0,
    isNativeDialogChild: false,
    pollAgain: false,
    checking: false,
    forceStateOnce: false,
    lastProbe: Date.now(),
    lastSensor: Date.now(),
    winMap: new Map(),
    jobNames: { chat: '对话', synth: '配音', asr: '转写', load: '加载模型' },
    statuses: { running: '运行中', queued: '排队中', waiting: '等候资源', failed: '失败', cancelled: '已取消', done: '完成', interrupted: '已中断' },
    slotOf: id => (id === 'm1' ? 0 : -1),
    isActive: j => ['running', 'waiting', 'queued'].includes(j.state),
    isJobSavePending: j => j?.storageError?.code === 'JOB_SAVE_PENDING',
    esc: t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    btn: (a, t) => `<button data-a="${a}">${t}</button>`,
    outputs: () => '',
    reportError: () => {},
    say: () => {},
    render: () => {},
    buildStrip: () => {},
    harnessUpdateDom: () => {},
    refreshTrees: async () => false,
    refreshState: async () => {},
    hardwareKey: () => 'hw',
    restartSamples: () => {},
    topbar: () => {},
    checkDeferred: () => {},
    dialog: (id, title, html) => { renderedPopups.push({ id, title, html }); },
    reconcile(data) {
      ctx.jobs = data;
      ctx.tasks = data.filter(ctx.isActive).map(j => ({ id: j.id, row: j.input?.session }));
      ctx.reconcileJobSummaryWithJobs(data);
    },
    async api(p) {
      calls.push(p);
      if (p === 'status') return { revision: 5, pendingJobWrites: 0 };
      if (p === 'jobs?view=active&snapshot=1') {
        return { jobs: serverJobs.filter(j => ['running', 'waiting', 'queued'].includes(j.state)) };
      }
      if (p.startsWith('jobs?view=summary')) {
        if (summaryMode === 'fail500') {
          const e = new Error('HTTP 500 Summary Failed');
          e.status = 500;
          throw e;
        }
        const qs = new URLSearchParams(p.split('?')[1]);
        const before = qs.get('before') ? Number(qs.get('before')) : null;
        const limit = Number(qs.get('limit') || 50);
        const start = before == null ? 0 : before;
        const slice = serverJobs.slice(start, start + limit);
        const nextCursor = start + limit < serverJobs.length ? start + limit : null;
        return { jobs: slice.map(j => ({ ...j })), nextCursor, hasMore: nextCursor != null };
      }
      if (p.startsWith('jobs/')) {
        const id = p.slice(5);
        if (failDetailOnce.has(id)) {
          failDetailOnce.delete(id);
          const e = new Error('Temporary detail error');
          e.status = 500;
          throw e;
        }
        const found = serverJobs.find(j => j.id === id);
        if (!found) { const e = new Error('Not found'); e.status = 404; throw e; }
        return { ...found };
      }
      return {};
    },
  };
  vm.createContext(ctx);
  const snippet = [
    'var jobSummaryState={items:[],nextCursor:null,hasMore:false,loading:false,loaded:false,error:""};',
    'var pendingJobDetails=new Set();',
    'var deletedJobSessions=new Set();',
    extractFn(apiJs, 'jobToSummaryRow'),
    extractFn(apiJs, 'reconcileJobSummaryWithJobs'),
    extractFn(apiJs, 'removeJobFromSummary'),
    extractFn(apiJs, 'removeSessionFromJobSummary'),
    extractFn(apiJs, 'mergeJobSummaryItems'),
    extractFn(apiJs, 'loadJobSummaryPage'),
    extractFn(apiJs, 'jobSummaryChanged'),
    extractFn(apiJs, 'syncJobsIncremental'),
    extractFn(apiJs, 'poll'),
    extractFn(desktopJs, 'jobControls'),
    extractFn(desktopJs, 'taskHTML'),
    extractFn(desktopJs, 'renderTasksPopup'),
    extractFn(desktopJs, 'tasksView'),
  ].join('\n');
  vm.runInContext(snippet, ctx);

  // 1) N-02: tasksView with HTTP 500 must NOT infinite-loop
  ctx.tasksView();
  await new Promise(r => setTimeout(r, 40));
  const summaryCalls = calls.filter(c => c.startsWith('jobs?view=summary'));
  assert.equal(summaryCalls.length, 1, 'N-02: must issue only 1 summary request on failure, got ' + summaryCalls.length);
  assert.ok(ctx.S.jobSummaryError.includes('500'), 'N-02: S.jobSummaryError recorded');
  const lastPopup = renderedPopups.at(-1);
  assert.ok(lastPopup.html.includes('jobsRetrySummary') && lastPopup.html.includes('重试'), 'N-02: renders manual retry button');
  // Calling tasksView again while error state is set must still NOT auto-loop
  ctx.tasksView();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.filter(c => c.startsWith('jobs?view=summary')).length, 1, 'N-02: reopening tasksView in error state does not loop');

  // Manual retry succeeds when backend recovers
  summaryMode = 'ok';
  serverJobs = Array.from({ length: 62 }, (_, idx) => ({
    id: 'j' + idx,
    state: idx === 55 ? 'failed' : 'done',
    attempt: 1,
    created: 10000 - idx,
    input: { kind: 'chat', model: 'm1', session: idx === 56 ? 's_del' : 's1', title: 'T' + idx },
    result: { text: 'ok ' + idx },
  }));
  ctx.jobSummaryState.error = '';
  ctx.S.jobSummaryError = '';
  await ctx.loadJobSummaryPage(true);
  assert.equal(ctx.jobSummaryState.loaded, true);
  assert.equal(ctx.jobSummaryState.items.length, 50);
  await ctx.loadJobSummaryPage(false);
  assert.equal(ctx.jobSummaryState.items.length, 62, 'Page 2 loaded into tail');

  // 2) F04 / N-07: Page-2 tail job j55 transitions from failed -> done
  serverJobs[55] = { ...serverJobs[55], state: 'done', attempt: 2, ended: 20000 };
  ctx.reconcile([serverJobs[55], ...ctx.jobs]);
  ctx.mergeJobSummaryItems(serverJobs.slice(0, 50), true);
  const tail55 = ctx.jobSummaryState.items.find(x => x.id === 'j55');
  assert.equal(tail55.state, 'done', 'F04/N-07: page-2 tail item updated to done');
  assert.equal(tail55.attempt, 2, 'F04/N-07: page-2 tail attempt updated');
  // Session deletion evicts page-2 items
  ctx.removeSessionFromJobSummary('s_del');
  assert.equal(ctx.jobSummaryState.items.some(x => x.id === 'j56'), false, 'F04: deleted session evicted from summary tail');

  // 3) F02: 20 new jobs (exceeding 12 cap) + 1 transient detail error -> revision NOT advanced until recovered
  ctx.jobs = [];
  ctx.revision = 0;
  serverJobs = Array.from({ length: 20 }, (_, idx) => ({
    id: 'new_' + idx,
    state: 'done',
    attempt: 1,
    created: 50000 - idx,
    input: { kind: 'chat', model: 'm1', session: 's1', title: 'N' + idx },
    result: { text: 'done ' + idx },
  }));
  failDetailOnce.add('new_14');
  await ctx.poll();
  assert.equal(ctx.revision, 0, 'F02: revision MUST NOT advance when a detail fetch failed');
  // Next poll retries missed IDs and completes all 20
  await ctx.poll();
  assert.equal(ctx.revision, 5, 'F02: revision advances once all 20 jobs succeed');
  assert.equal(ctx.jobs.length, 20, 'F02: all 20 jobs synced (not truncated at 12)');
  console.log('PASS N-02, F02, F04/N-07');
}

async function testF07_F09_F11_Exit409_Fig1_2_9_10() {
  // Test F07 double-click lock, F09 paste truncation toast, F11 panelReturnSnaps cleanup,
  // Exit 409 PERSISTENCE_PENDING, Fig 1/10 delivered user bubbles, Fig 2 simplified modal, Fig 9 folded thinking + unified recovery
  const postCalls = [];
  const toasts = [];
  let resolvePost;
  const ctx = {
    Map, Set, Array, Object, Number, Promise, Error, Date, Math, JSON, TextEncoder,
    console,
    S: {
      ui: { showThinking: true, fold: true },
      harnessDetail: {},
      history: [[{ id: 's1', title: 'S1', model: 0, draft: 'hi', file: '' }]],
      tab: [0],
      mode: 0,
      viewName: '双模型对比',
    },
    presets: ['简洁视图', '双模型对比'],
    building: true,
    spaceReturnApplying: false,
    queuedSpaceReturn: null,
    panelReturnSnaps: new Map([['p_leak', { anchorId: 's1', snap: { total: 1000, rows: [] } }]]),
    lastGridRowWidths: null,
    uploads: new Map(),
    uploading: new Set(),
    branchEdits: new Map(),
    thinkState: new Map(),
    harnessRuns: {},
    harnessManual: new Map(),
    harnessApprovalDetails: new Map(),
    harnessToolNames: { read_file: '读取文件' },
    harnessStatusLabel: { done: '完成' },
    harnessLabels: { running: '运行中', interrupted: '已中断', paused: '已暂停', done: '已完成' },
    winMap: new Map(),
    window: { moduHelmNative: true },
    nativeChild: null,
    byteEncoder: new TextEncoder(),
    esc: t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    I: k => `<svg data-i="${k}"></svg>`,
    btn: (a, t, i, c) => `<button data-a="${a}" class="${c || ''}">${t}</button>`,
    say: t => toasts.push(t),
    reportError: () => {},
    save: () => {},
    render: () => {},
    close: () => {},
    modeOf: () => 0,
    entry: id => (id === 's1' ? ctx.S.history[0][0] : null),
    harnessMode: () => 'agent',
    harnessModeLabel: () => 'Agent',
    harnessPermModeLabel: m => m,
    harnessEffectivePermSummary: () => '',
    harnessLatestActive: () => ctx.harnessRuns.r1,
    harnessLevel: () => 'standard',
    harnessRunSummary: () => ({ title: '进行中', tools: 0, turns: 1, active: true }),
    harnessApprovalHTML: () => '',
    harnessChangeSummary: () => '',
    harnessToolHTML: (run, step) => `<details class="agentTool" data-step="${step.id}"></details>`,
    turnControls: () => '',
    replyControls: () => '',
    modelNameById: () => 'TestModel',
    liveMarkup: () => '<div class="live"></div>',
    removeSentAttachments: () => {},
    syncComposeSendButton: () => {},
    pushComposerAttachments: () => {},
    normalizeAttachmentItem: it => it,
    fileKindMeta: (name, kind) => ({ icon: kind === 'image' ? 'Image' : 'FileText', tone: kind === 'image' ? 'img' : 'doc' }),
    chatMarkdown: { render: s => `<p>${s}</p>` },
    reviewRequiredOf: () => [],
    dialog: (id, title, html) => {
      const listeners = {};
      const capsulesEl = { innerHTML: '', hidden: true };
      const formEl = { classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); }, contains(c) { return this._set.has(c); } } };
      const w = {
        isConnected: true,
        _inboxEditState: null,
        _listeners: listeners,
        _formEl: formEl,
        _capsulesEl: capsulesEl,
        closest: () => w,
        addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
        dispatch(type, ev) { for (const fn of listeners[type] || []) fn(ev); },
        querySelector: sel => (sel === '#harnessInboxAtts' ? capsulesEl : sel === '.inboxEditForm' ? formEl : null),
      };
      ctx._lastDialog = { id, title, html, win: w };
      ctx.winMap.set(id, w);
      return w;
    },
    window7: (id, title, html) => {
      const w = {
        dataset: { win: id },
        classList: { add: () => {}, contains: () => false },
        style: {},
        rect7: { width: 540, height: 420 },
        setAttribute: () => {},
        querySelectorAll: () => [],
      };
      ctx.winMap.set(id, w);
      ctx._lastExitHtml = html;
      return w;
    },
    layout7: () => {},
    zoom7: () => 1,
    innerWidth: 1280,
    innerHeight: 800,
    document: {
      _backdrops: [],
      querySelector: sel => (sel === '.exitBackdrop' ? ctx.document._backdrops[0] || null : null),
      querySelectorAll: sel => (sel === '.exitBackdrop' ? ctx.document._backdrops : []),
      createElement: () => ({ className: '', setAttribute: () => {}, remove() { ctx.document._backdrops = []; } }),
      body: { append(el) { ctx.document._backdrops.push(el); } },
    },
    jobNames: { chat: '对话' },
    statuses: { running: '运行中' },
    async api(p, body) {
      if (p.endsWith('/messages')) {
        postCalls.push({ p, body });
        return new Promise(res => { resolvePost = () => res({ run: ctx.harnessRuns.r1 }); });
      }
      if (p === 'attachments' && body?.action === 'paste') {
        return {
          truncated: true,
          totalCount: 12,
          attachments: Array.from({ length: 8 }, (_, idx) => ({ kind: 'file', name: `f${idx}.txt` })),
        };
      }
      if (p === 'exit') {
        const err = new Error('未落盘');
        err.status = 409;
        err.code = 'PERSISTENCE_PENDING';
        err.exitStatus = { canExitImmediately: false, persistencePending: 2, revision: 'rev2', models: [], jobs: [], runs: [], streams: [] };
        throw err;
      }
      return {};
    },
  };
  vm.createContext(ctx);
  const code = [
    'var harnessInboxInFlight = new Set();',
    'var harnessInboxEditState = null;',
    'const HARNESS_INBOX_MAX_TEXT_BYTES = 400 * 1024;',
    'var exitConfirmState = { status: null, busy: false, forceArmed: false, conflictNotice: "", persistenceError: "" };',
    extractFn(desktopJs, 'formatFileBytes'),
    extractFn(desktopJs, 'userBubbleHTML'),
    extractFn(desktopJs, 'thinkHTML'),
    extractFn(desktopJs, 'tryNativeClipboardPaste'),
    extractFn(harnessJs, 'harnessInbox'),
    extractFn(harnessJs, 'syncInboxEditCapsules'),
    extractFn(harnessJs, 'inboxAttsHTML'),
    extractFn(harnessJs, 'harnessInboxPushNormalized'),
    extractFn(harnessJs, 'harnessInboxPasteNative'),
    extractFn(harnessJs, 'harnessInboxDropNativePaths'),
    extractFn(harnessJs, 'bindInboxEditInteractions'),
    extractFn(harnessJs, 'harnessEditInbox'),
    extractFn(harnessJs, 'harnessInboxAddFiles'),
    extractFn(harnessJs, 'harnessThinkHTML'),
    extractFn(harnessJs, 'inboxItemBubbleHTML'),
    extractFn(harnessJs, 'harnessRunHTML'),
    extractFn(appJs, 'returnSpaceOnClose'),
    extractFn(appJs, 'ensureExitBackdrop'),
    extractFn(appJs, 'removeExitBackdrop'),
    extractFn(appJs, 'exitStatusSummaryHTML'),
    extractFn(appJs, 'renderExitConfirmDialog'),
    extractFn(appJs, 'openExitConfirmDialog'),
    extractFn(appJs, 'submitAppExit'),
  ].join('\n');
  vm.runInContext(code, ctx);

  // 4) F07: Double-click duplicate inbox POST prevented synchronously
  ctx.harnessRuns.r1 = { id: 'r1', session: 's1', state: 'running', inbox: [], steps: [] };
  const p1 = ctx.harnessInbox(ctx.S.history[0][0], 'hello', 'queue');
  const p2 = ctx.harnessInbox(ctx.S.history[0][0], 'hello', 'queue');
  assert.equal(postCalls.length, 1, 'F07: double-click only sends 1 inbox POST');
  resolvePost();
  await Promise.all([p1, p2]);
  assert.equal(ctx.harnessInboxInFlight.has('s1'), false, 'F07: inFlight lock released');

  // 5) F09: Clipboard >8 files truncation toast
  toasts.length = 0;
  await ctx.tryNativeClipboardPaste(ctx.S.history[0][0]);
  assert.equal(toasts.at(-1), '剪贴板共 12 个文件，已添加前 8 个', 'F09: exact truncation toast');

  // 6) F11: panelReturnSnaps cleaned up before early return
  ctx.returnSpaceOnClose('p_leak');
  assert.equal(ctx.panelReturnSnaps.has('p_leak'), false, 'F11: panelReturnSnaps deleted even on early return');

  // 8) Exit modal 409 PERSISTENCE_PENDING + Fig 6 T0 backdrop
  ctx.openExitConfirmDialog({ canExitImmediately: false, persistencePending: 1, revision: 'rev1', models: [], jobs: [], runs: [], streams: [] });
  assert.equal(ctx.document._backdrops.length, 1, 'Fig 6: T0 blurred backdrop mounted');
  await ctx.submitAppExit('graceful', 'rev1');
  assert.ok(ctx.winMap.has('exitConfirm'), 'Exit 409: modal stays open');
  assert.ok(ctx._lastExitHtml.includes('已完成任务记录尚未落盘'), 'Exit 409: renders persistence pending warning');
  assert.ok(ctx._lastExitHtml.includes('卸载并安全退出') && ctx._lastExitHtml.includes('强制立即退出'), 'Exit 409: allows retry safe exit or force exit');

  // 9) Fig 1 & Fig 10: Delivered interject promoted into main stream as real user bubble
  const runDelivered = {
    id: 'r2', session: 's1', state: 'running', mode: 'agent', model: 'm1', prompt: 'initial prompt',
    steps: [
      { id: 'st1', type: 'tool', name: 'read_file', status: 'done', started: 1000, ended: 1100 },
      { id: 'st2', type: 'tool', name: 'read_file', status: 'done', started: 3000, ended: 3100 },
    ],
    inbox: [
      { id: 'in1', kind: 'steer', state: 'delivered', text: '中途插话内容', deliveredAt: 2000, attachments: [{ name: 'spec.md', text: 'abc' }] },
      { id: 'in2', kind: 'queue', state: 'pending', text: '尚未消费排队', created: 2500, attachments: [] },
    ],
  };
  const htmlRun = ctx.harnessRunHTML(runDelivered, ctx.S.history[0][0], null);
  const posSt1 = htmlRun.indexOf('data-step="st1"');
  const posDelivered = htmlRun.indexOf('harnessDeliveredUser');
  const posSt2 = htmlRun.indexOf('data-step="st2"');
  assert.ok(posSt1 >= 0 && posDelivered > posSt1 && posSt2 > posDelivered, 'Fig 1/10: delivered steer rendered chronologically between step 1 and step 2');
  assert.ok(htmlRun.includes('中途插话内容') && htmlRun.includes('spec.md'), 'Fig 1/10: delivered bubble includes text and attachment capsule');
  const inboxIdx = htmlRun.indexOf('class="harnessInbox"');
  assert.ok(inboxIdx > 0, 'Pending inbox bar exists for pending item');
  const inboxSection = htmlRun.slice(inboxIdx);
  assert.ok(!inboxSection.includes('中途插话内容'), 'Fig 1/10: delivered item NOT in bottom gray bar');
  assert.ok(inboxSection.includes('尚未消费排队'), 'Fig 1/10: pending item stays in bottom bar');

  // 10) Fig 2: Simplified Edit Queued Message modal (circular + header button, hidden empty capsules, paste & drag-drop)
  ctx.harnessRuns.r2 = runDelivered;
  ctx.harnessEditInbox('r2', 'in2');
  assert.ok(ctx._lastDialog.html.includes('class="inboxEditHead"'), 'Fig 2: header row with label and circular + button');
  assert.ok(ctx._lastDialog.html.includes('id="harnessInboxFile"') && ctx._lastDialog.html.includes('hidden'), 'Fig 2: native file input is hidden');
  assert.ok(ctx._lastDialog.html.includes('data-a="harnessInboxPickFile"') && ctx._lastDialog.html.includes('title="添加图片或文件附件"'), 'Fig 2: sleek circular + button triggers picker');
  assert.ok(ctx._lastDialog.html.includes('id="harnessInboxAtts" class="inboxEditCapsules" hidden'), 'Fig 2: empty capsules container hidden when no attachments');
  assert.ok(!ctx._lastDialog.html.includes('400 KiB') && !ctx._lastDialog.html.includes('不会静默截断'), 'Fig 2: verbose limit copy removed');
  const editWin = ctx._lastDialog.win;
  // Plain text paste must NOT be prevented
  let textPrevented = false;
  editWin.dispatch('paste', {
    clipboardData: { files: [], getData: t => (t === 'text/plain' ? 'normal text' : '') },
    preventDefault() { textPrevented = true; },
    stopPropagation() {},
  });
  assert.equal(textPrevented, false, 'Fig 2: plain text paste works untouched');
  // Native Explorer Ctrl+V file paste calls /api/attachments { action: "paste" } with truncation toast
  toasts.length = 0;
  let nativePrevented = false;
  editWin.dispatch('paste', {
    clipboardData: { files: [], getData: () => '' },
    preventDefault() { nativePrevented = true; },
    stopPropagation() {},
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(nativePrevented, true, 'Fig 2: native clipboard paste intercepted');
  assert.equal(editWin._inboxEditState.attachments.length, 8, 'Fig 2: native clipboard paste added up to 8 files');
  assert.equal(editWin._capsulesEl.hidden, false, 'Fig 2: capsules become visible after attach');
  assert.equal(toasts.at(-1), '剪贴板共 12 个文件，已添加前 8 个', 'Fig 2: native paste truncation toast shown');
  // Drag & drop highlight and file drop work on modal
  editWin._inboxEditState.attachments = [];
  editWin.dispatch('dragenter', { dataTransfer: { types: ['Files'] }, preventDefault() {}, stopPropagation() {} });
  assert.equal(editWin._formEl.classList.contains('dragOver'), true, 'Fig 2: dragenter highlights dropzone');
  editWin.dispatch('drop', {
    dataTransfer: { types: ['Files'], files: [{ name: 'note.txt', size: 12, type: 'text/plain', async text() { return 'hello world'; } }] },
    preventDefault() {},
    stopPropagation() {},
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(editWin._formEl.classList.contains('dragOver'), false, 'Fig 2: drop clears dragOver highlight');
  assert.equal(editWin._inboxEditState.attachments.length, 1, 'Fig 2: dropped file attached');
  assert.equal(editWin._inboxEditState.attachments[0].name, 'note.txt', 'Fig 2: dropped file name preserved');

  // 16a) Fig 9: Live folded thinking starts collapsed when S.ui.fold === true
  const liveStep = { id: 'live1', reasoning: 'secret live thinking', reasoningStarted: Date.now() - 400, reasoningEnded: null };
  ctx.S.ui.fold = true;
  const foldedHtml = ctx.harnessThinkHTML(liveStep, true, 'standard');
  assert.ok(!foldedHtml.includes('thinking simpleThink active open') && foldedHtml.includes('aria-expanded="false"'), 'Fig 9: live thinking starts collapsed when folded preference is on');
  // Manual expand still works
  ctx.thinkState.set('live1', { manual: true });
  assert.ok(ctx.harnessThinkHTML(liveStep, true, 'standard').includes('aria-expanded="true"'), 'Fig 9: manual expand overrides fold');
  ctx.thinkState.clear();
  ctx.S.ui.fold = false;
  assert.ok(ctx.harnessThinkHTML(liveStep, true, 'standard').includes('aria-expanded="true"'), 'Fig 9: unfolded preference keeps live thinking open');

  // 16c) Fig 9: Unified forced-kill recovery (no redundant legacy button when reviewRequired present)
  ctx.reviewRequiredOf = () => [{ source: 'harness_runs/r_int', state: 'interrupted', node: 'n1' }];
  const intRun = { id: 'r_int', session: 's1', state: 'interrupted', mode: 'agent', model: 'm1', prompt: 'p', steps: [], inbox: [] };
  const intHtml = ctx.harnessRunHTML(intRun, ctx.S.history[0][0], null);
  assert.ok(!intHtml.includes('核实产物后继续'), 'Fig 9: no redundant legacy recovery button when reviewRequired card is shown');
  console.log('PASS F07, F09, F11, Exit 409, Fig 1/2/6/9/10');
}

async function testL03Security() {
  // 7a) agent.cjs must NOT send Bearer token to unverified squatter server (even if squatter mimics <title>ModuHelm 万象坞</title>)
  const receivedAuth = [];
  const server = http.createServer((req, res) => {
    if (req.headers.authorization) receivedAuth.push(req.headers.authorization);
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>ModuHelm 万象坞</title>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ revision: 1, instance: 'fake-squatter', ui: false }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-l03-'));
  fs.writeFileSync(path.join(fakeHome, 'token'), 'secret_canary_token_123456');
  try {
    let errText = '';
    let failed = false;
    try {
      await execFileAsync(process.execPath, [path.join(root, 'agent.cjs'), 'state'], {
        env: { ...process.env, MODUHELM_HOME: fakeHome, MODUHELM_PORT: String(port), MODUHELM_BASE: '' },
        encoding: 'utf8',
        timeout: 8000,
      });
    } catch (e) {
      failed = true;
      errText = String(e.stderr || e.message || '');
    }
    assert.equal(failed, true, 'L-03: agent.cjs must reject unverified squatter server');
    assert.match(errText, /身份校验|端口被占用/, 'L-03: agent.cjs fails peer verification immediately (not timeout), got: ' + errText);
    assert.equal(receivedAuth.length, 0, 'L-03: agent.cjs MUST NOT leak Bearer token before peer identity verification');
  } finally {
    server.close();
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }

  // 7b) SDK/moduhelm.mjs must enforce loopback MODUHELM_BASE for ALL call() requests (including non-management discover/version)
  for (const cmd of ['discover', 'version', '--check']) {
    let stderr = '';
    let failed = false;
    try {
      execFileSync(process.execPath, [path.join(root, 'SDK/moduhelm.mjs'), cmd], {
        env: { ...process.env, MODUHELM_BASE: 'http://example.com:17846', MODUHELM_TOKEN: 'dummy' },
        encoding: 'utf8',
        timeout: 5000,
      });
    } catch (e) {
      failed = true;
      stderr = String(e.stderr || e.message || '');
    }
    assert.equal(failed, true, `L-03: SDK ${cmd} must fail on non-loopback MODUHELM_BASE`);
    assert.match(stderr, /loopback/i, `L-03: SDK ${cmd} clear loopback error message`);
  }
  console.log('PASS L-03 (agent.cjs peer verification + SDK loopback enforcement)');
}

function testStaticAndCssContracts() {
  // Fig 4: overflow popover clears transform and aligns to right edge
  assert.ok(sixJs.includes("wrapper.style.transform='none'"), 'Fig 4: clears Dockview Se() transform');
  assert.ok(sixJs.includes('tRect.right-hostRect.left'), 'Fig 4: aligns to trigger right edge');

  // Fig 5: Win11 Fluent pill progress bar during queued/loading/unloading
  assert.ok(workbenchJs.includes("b.classList.toggle('unloadingModel'"), 'Fig 5: unloadingModel class toggled');
  assert.ok(workbenchCss.includes('@keyframes fluentPillBar'), 'Fig 5: Fluent indeterminate keyframes defined');
  assert.ok(workbenchCss.includes('prefers-reduced-motion:reduce'), 'Fig 5: reduced motion respected');
  assert.ok(workspaceCss.includes('--warn:'), 'Fig 5: theme --warn token defined');

  // Fig 6: T0 blurred backdrop CSS
  assert.ok(desktopCss.includes('.exitBackdrop') && desktopCss.includes('backdrop-filter:blur(8px)'), 'Fig 6: 8px blurred backdrop CSS');

  // Fig 7: Pop-out removes panel from Dockview, NO placeholder in popNative, NO sidebar badge
  const popNativeSrc = extractFn(appJs, 'popNative');
  assert.ok(!popNativeSrc.includes('已移至独立窗口') && !popNativeSrc.includes('empty nativeOut'), 'Fig 7: popNative has no dead placeholder');
  assert.ok(popNativeSrc.includes('p.api.close()'), 'Fig 7: popNative removes panel from main Dockview');
  assert.ok(appJs.includes('if(!nativeOut.has(id))back(id)'), 'Fig 7: dispose does not close popped-out child window');
  assert.ok(!extractFn(panelsJs, 'records').includes('独立窗口'), 'Fig 7: left sidebar records list has zero 独立窗口 badge');

  // Fig 2: circular + button CSS & modal dropzone guard in desktop.js
  assert.ok(workbenchCss.includes('.inboxEditAddBtn{') && workbenchCss.includes('border-radius:50%'), 'Fig 2: circular + button styled');
  assert.ok(workbenchCss.includes('.inboxEditForm.dragOver{'), 'Fig 2: dragOver highlight styled with theme tokens');
  assert.ok(desktopJs.includes('inboxEditModalAtPoint') && desktopJs.includes('.win7[data-win="harnessInboxEdit"]'), 'Fig 2: desktop.js routes native/HTML drop to edit modal');

  // Fig 8: Redesigned Settings Version & Updates (Hero + Info Grid + Quick Resources) + strictly single active nav item
  assert.ok(!prefsJs.includes('启动时检查更新') && !prefsJs.includes('checkVersion'), 'Fig 8: non-functional update controls removed');
  assert.ok(prefsJs.includes('class="aboutHero"') && prefsJs.includes('模型、工具与 Agent，皆由你掌舵'), 'Fig 8: full-width brand hero card with tagline');
  assert.ok(prefsJs.includes('离线优先 · 不会在后台自动联网检查或静默下载更新'), 'Fig 8: offline update policy card present');
  assert.ok(prefsJs.includes('https://github.com/HWX-Xuan/ModuHelm/releases'), 'Fig 8: GitHub Releases link present');
  assert.ok(prefsJs.includes('https://github.com/HWX-Xuan/ModuHelm"') && prefsJs.includes('https://github.com/HWX-Xuan/ModuHelm-Plugins'), 'Fig 8: Quick Resources links present');
  assert.ok(prefsJs.includes("b.setAttribute('aria-current','page')"), 'Fig 8: strictly single active nav item');
  assert.ok(paletteCjs.includes('.settingsBody .prefNav button:not(.sel):hover'), 'Fig 8: light theme hover distinct from active sel');

  // Fig 9: Toast bottom offset raised above telemetry + footer; delivered bubble preserved when folded
  assert.ok(desktopCss.includes('#toast.toast{bottom:92px'), 'Fig 9: toast bottom offset raised cleanly');
  assert.ok(harnessCss.includes('.harnessDeliveredUser'), 'Fig 1/10: delivered user bubble styled & preserved on fold');

  // Brand hygiene: zero catgirl/meme copy in official host UI
  const uiFiles = [apiJs, appJs, desktopJs, harnessJs, prefsJs, sixJs, workbenchJs, windowsJs, panelsJs];
  for (const src of uiFiles) {
    assert.ok(!/极其猫|大豆包|喵呜/.test(src), 'Zero meme copy in official host UI');
  }
  console.log('PASS Fig 4, 5, 6, 7, 8, 9 & brand hygiene');
}

(async () => {
  await testN02_F02_F04();
  await testF07_F09_F11_Exit409_Fig1_2_9_10();
  await testL03Security();
  testStaticAndCssContracts();
  console.log('ALL 16 V0.6.1 FE/SDK CLOSURE CHECKS PASSED');
})().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});

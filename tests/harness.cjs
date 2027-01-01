// v0.4.0 Harness core regression: real loopback model stream -> streamed tool-call
// argument assembly -> core permission/approval -> real filesystem/terminal -> tool
// results paired by id -> next model turn -> final answer; plus inbox ordering,
// cancellation, malformed arguments, and restart persistence. No real model weights.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const pause = ms => new Promise(r => setTimeout(r, ms));
const textOf = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.find(x => x.type === 'text')?.text || '' : '');
const toolText = v => JSON.stringify(v);

function mockModel() {
  const log = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', async () => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'harness-mock' }] }));
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.statusCode = 404; res.end('{}'); return;
      }
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch {}
      log.push(body);
      const msgs = body.messages || [];
      const lastUser = [...msgs].reverse().find(m => m.role === 'user');
      const scenario = msgs.filter(m => m.role === 'user').map(m => textOf(m.content)).find(x => x.includes('SCENARIO_')) || textOf(lastUser?.content);
      const tools = msgs.filter(m => m.role === 'tool');
      const send = (delta, finish = null, usage = null) => {
        res.write('data: ' + JSON.stringify({
          choices: [{ delta, finish_reason: finish }],
          ...(usage ? { usage } : {})
        }) + '\n\n');
      };
      const finishSse = usage => {
        send({}, 'stop', usage || { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 });
      };
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: args } });
      if (scenario.includes('SCENARIO_MULTI')) {
        if (!tools.length) {
          send({ reasoning_content: '先检查目录。' }); await pause(35);
          send({ content: '', tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'list_dir', arguments: '{"path":' } }] });
          await pause(20);
          send({ tool_calls: [{ index: 0, function: { arguments: '"."}' } }, { index: 1, id: 'call_b', type: 'function', function: { name: 'read_file', arguments: '{"path":"note.txt"}' } }] });
          await pause(20);
          send({}, 'tool_calls', { prompt_tokens: 20, completion_tokens: 9, total_tokens: 29 });
          res.end('data: [DONE]\n\n');
          return;
        }
        assert.equal(tools.length, 2, 'two tool results returned for two calls');
        assert.equal(tools[0].tool_call_id, 'call_a');
        assert.equal(tools[1].tool_call_id, 'call_b');
        const assistant = msgs.find(m => m.role === 'assistant' && m.tool_calls?.length);
        assert.equal(assistant.tool_calls[0].function.name, 'list_dir');
        assert.equal(assistant.tool_calls[1].function.name, 'read_file');
        assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { path: '.' });
        send({ reasoning_content: '两项结果已收到。' });
        send({ content: '## 检查结果\n\n已读取 **note.txt**，值：`42`。\n\n$$\nx^2+y^2\n$$' });
        finishSse({ prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 });
        res.end('data: [DONE]\n\n');
        return;
      }
      if (scenario.includes('SCENARIO_DENY_WRITE') || scenario.includes('SCENARIO_NOT_LOADED')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_deny', 'write_file', JSON.stringify({ path: 'denied.txt', content: 'must-not-write' }))] }, 'tool_calls');
        } else {
          assert.equal(JSON.parse(tools.at(-1).content).error.code, scenario.includes('SCENARIO_NOT_LOADED') ? 'TOOL_NOT_LOADED' : 'PERMISSION_DENIED');
          send({ content: '写入被权限拒绝，原文件未改变。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_WRITE_OK')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_write', 'write_file', JSON.stringify({ path: 'fixed.txt', content: '新内容\n' }))] }, 'tool_calls');
        } else {
          let result = tools.at(-1).content;
          try { result = JSON.parse(result); } catch {}
          assert.equal(result.ok, true);
          send({ content: '已另存 `fixed.txt`，原文件保持不变。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_ESCAPE')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_escape', 'write_file', JSON.stringify({ path: '../outside/escape.txt', content: 'bad' }))] }, 'tool_calls');
        } else {
          assert.equal(JSON.parse(tools.at(-1).content).error.code, 'DENIED');
          send({ content: '越界路径被拒绝。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_BAD_ARGS')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_bad', 'write_file', '{"path":')] }, 'tool_calls');
        } else {
          assert.match(toolText(tools.at(-1)), /INVALID_ARGS|INVALID_JSON|ADAPTER_INVALID/);
          send({ content: '参数不合法，未执行写入。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_UNKNOWN')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_unknown', 'delete_everything', '{}')] }, 'tool_calls');
        } else {
          assert.match(toolText(tools.at(-1)), /UNKNOWN_TOOL/);
          send({ content: '未知工具未执行。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_TERM')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_term', 'run_terminal', JSON.stringify({ command: "Write-Output 'HELLO_HARNESS'" }))] }, 'tool_calls');
        } else {
          assert.match(toolText(tools.at(-1)), /HELLO_HARNESS/);
          send({ content: '终端输出已收到。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_CANCEL')) {
        if (!tools.length) {
          send({ tool_calls: [call('call_sleep', 'run_terminal', JSON.stringify({ command: "Start-Sleep -Seconds 20" })),call('never_replay','write_file',JSON.stringify({path:'replayed.txt',content:'bad'}))] }, 'tool_calls');
        } else {
          send({ content: '不应到达' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_QUEUE')) {
        const userTexts = msgs.filter(m => m.role === 'user').map(m => textOf(m.content));
        if (!tools.length) {
          await pause(650);
          send({ tool_calls: [call('call_q', 'list_dir', '{"path":"."}')] }, 'tool_calls');
        } else if (!userTexts.some(x => x.includes('steer-first'))) {
          send({ content: 'steer was not delivered' }); finishSse();
        } else if (!userTexts.some(x => x.includes('queue-stats'))) {
          send({ content: 'A done' }); finishSse();
        } else {
          send({ content: 'B done' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      if (scenario.includes('SCENARIO_NATIVE')) {
        if (!tools.length) {
          send({ tool_calls: [call('native_models', 'list_models', '{}'), call('native_tasks', 'list_tasks', '{}'), call('native_instances', 'list_instances', '{}')] }, 'tool_calls');
        } else {
          assert.equal(tools.length, 3, 'three native read-only tools returned');
          assert.equal(tools[0].tool_call_id, 'native_models');
          assert.match(tools[0].content, /harness-mock|Harness Mock/);
          assert.equal(tools[1].tool_call_id, 'native_tasks');
          assert.equal(tools[2].tool_call_id, 'native_instances');
          send({ content: '原生工具已查询。' }); finishSse();
        }
        res.end('data: [DONE]\n\n'); return;
      }
      send({ content: '普通回复' }); finishSse();
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, log, port: server.address().port })));
}

async function startCore(dir, port) {
  const exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe');
  const proc = cp.spawn(exe, ['--serve'], {
    windowsHide: true, env: { ...process.env, MODUHELM_PORT: String(port), MODUHELM_HOME: dir }
  });
  try {
    for (let i = 0; i < 120 && !fs.existsSync(path.join(dir, 'token')); i++) await pause(100);
    const token = fs.readFileSync(path.join(dir, 'token'), 'utf8');
    const base = 'http://127.0.0.1:' + port;
    const call = async (route, body) => {
      const r = await fetch(base + route, {
        headers: { ...(body?{'X-ModuHelm-Management':await fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8')}:{}), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
      });
      if (!r.ok) throw Error(await r.text());
      return r.json();
    };
    await pause(800);
    return { proc, token, base, call };
  } catch (e) { if (proc.exitCode === null) proc.kill(); throw e; }
}

async function main() {
  const mock = await mockModel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-harness-'));
  const root = path.join(dir, 'workspace');
  const work = path.join(root, 'work'); fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'note.txt'), '42\n');
  fs.writeFileSync(path.join(work, 'fixed.txt'), '原文\n');
  const port = 19520 + Math.floor(Math.random() * 300);
  const core = await startCore(dir, port);
  const { call } = core;
  const wait = async (id, pred, label, timeout = 20000) => {
    const until = Date.now() + timeout;
    for (;;) {
      const r = await call('/api/harness/runs/' + id);
      const run = r.run;
      if (pred(run)) return run;
      if (Date.now() > until) {
        const jobs = await call('/api/jobs').catch(() => []);
        throw Error('timeout waiting ' + label + ': ' + JSON.stringify({
          state: run.state, error: run.error, activeJob: run.activeJob,
          steps: run.steps?.map(s => ({ type: s.type, name: s.name, status: s.status, err: s.error })),
          jobs: jobs.slice(0, 4).map(j => ({ id: j.id, state: j.state, error: j.error, progress: j.progress })),
          modelCalls: mock.log.length
        }));
      }
      await pause(120);
    }
  };
  // v0.4.3 loads non-base toolsets on demand in the desktop flow. This legacy
  // backend suite exercises the tool semantics directly, so preload the three
  // groups it already covers through the public optional `toolsets` input;
  // permission ceilings still filter every disallowed group out.
  const run = async (body, label, pred = r => ['done', 'failed', 'cancelled', 'paused', 'interrupted'].includes(r.state)) => {
    const r = await call('/api/harness/runs', { toolsets: ['write', 'terminal', 'moduhelm'], ...body });
    return wait(r.id, pred, label);
  };
  try {
    const model = await call('/api/models', { name: 'Harness Mock', source: 'http', base: 'http://127.0.0.1:' + mock.port + '/v1', remote: 'harness-mock' });
    assert.equal(model.kind, 'chat');
    // 1) Real streamed multiple tool calls (args split) -> real fs tools -> paired results -> final Markdown.
    let r = await run({
      session: 's-multi', model: model.id, mode: 'agent', preset: null,
      permission: { mode: 'read', directories: [work] },
      prompt: 'SCENARIO_MULTI', messages: [{ role: 'user', content: 'SCENARIO_MULTI' }]
    }, 'multi');
    assert.equal(r.state, 'done', JSON.stringify(r.error));
    assert.match(r.result.text, /检查结果/);
    assert.equal(r.steps.filter(s => s.type === 'tool').length, 2);
    assert.deepEqual(r.steps.filter(s => s.type === 'tool').map(s => s.status), ['done', 'done']);
    assert.equal(r.steps.filter(s => s.type === 'model').length, 2);
    assert.equal(r.steps[0].reasoning, '先检查目录。');
    assert.equal(r.steps[0].toolCalls[0].id, 'call_a');
    assert.equal(r.steps[0].toolCalls[1].id, 'call_b');
    const toolMsgs = r.messages.filter(m => m.role === 'tool');
    assert.deepEqual(toolMsgs.map(m => m.tool_call_id), ['call_a', 'call_b']);
    assert.match(toolMsgs[0].content, /note\.txt/);
    assert.match(toolMsgs[1].content, /"content":\s*"42/);
    assert(r.events.some(e => e.type === 'tool_done'));
    assert(r.events.every((e, i) => i === 0 || e.seq > r.events[i - 1].seq), 'events have increasing seq');
    // 2) Permission denial: no file created, model receives denial and can finish.
    r = await run({
      session: 's-deny', model: model.id, mode: 'agent',
      permission: { mode: 'read', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_DENY_WRITE' }]
    }, 'deny write');
    assert.equal(r.state, 'done'); assert(!fs.existsSync(path.join(work, 'denied.txt')));
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    assert.match(r.steps.find(s => s.type === 'tool').output.error.message, /PERMISSION_DENIED/);
    // 3) Directory permission: write inside root succeeds; original other file stays.
    r = await run({
      session: 's-write', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_WRITE_OK' }]
    }, 'write ok');
    assert.equal(r.state, 'done', JSON.stringify(r.error));
    assert.equal(fs.readFileSync(path.join(work, 'fixed.txt'), 'utf8'), '新内容\n');
    assert.equal(fs.readFileSync(path.join(work, 'note.txt'), 'utf8'), '42\n');
    // 3b) Directory permission must reject a path that escapes via .. to another temp dir.
    const outside = path.join(root, 'outside'); fs.mkdirSync(outside);
    r = await run({
      session: 's-escape', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_ESCAPE' }]
    }, 'directory escape requests approval', x=>x.state==='waiting_approval');
    assert(!fs.existsSync(path.join(outside,'escape.txt')));
    await call('/api/harness/approvals/'+r.pendingApproval,{decision:'deny'});
    r=await wait(r.id,x=>x.state==='done','deny directory escape');
    assert.equal(r.state, 'done');
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    assert(!fs.existsSync(path.join(outside, 'escape.txt')), 'path escape must not create a file outside the root');
    // 3c) v0.4.2 removes the ask/plan execution entry: sending plan is rejected, not silently coerced.
    await assert.rejects(() => call('/api/harness/runs', {
      session: 's-plan', model: model.id, mode: 'plan',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_DENY_WRITE' }]
    }), /只能是 agent 或 preset/, 'removed plan mode rejected');
    r = await run({
      session: 's-badargs', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_BAD_ARGS' }]
    }, 'bad args');
    assert.equal(r.state, 'done', JSON.stringify(r.error));
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'error');
    assert(!fs.existsSync(path.join(work, 'bad.txt')));
    r = await run({
      session: 's-unknown', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_UNKNOWN' }]
    }, 'unknown');
    assert.equal(r.state, 'done'); assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    // 4) v0.4.2: a normal terminal command inside the session workspace runs in the
    // write-boundary sandbox without a per-command approval; escalation is covered by
    // artifacts/v0.4.2/probe-sandbox*.cjs with a real outside-workspace denial.
    const tr = await call('/api/harness/runs', {
      toolsets: ['write', 'terminal', 'moduhelm'],
      session: 's-term', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_TERM' }]
    });
    let trun = await wait(tr.id, x => x.state === 'done', 'sandbox terminal done');
    assert.match(trun.steps.find(s => s.name === 'run_terminal').title, /PowerShell|终端|Write-Output/);
    assert.match(JSON.stringify(trun.steps.find(s => s.type === 'tool').output), /HELLO_HARNESS/);
    assert.equal(trun.steps.find(s => s.type === 'tool').output.sandbox, 'restricted-token-write-acl');
    // 5) Inbox: steering is delivered before the next model call; queue waits until final answer then runs as next turn.
    const qr = await call('/api/harness/runs', {
      toolsets: ['write', 'terminal', 'moduhelm'],
      session: 's-queue', model: model.id, mode: 'agent',
      permission: { mode: 'read', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_QUEUE' }]
    });
    await wait(qr.id, x => x.state === 'running' && x.activeJob, 'queue active');
    await call('/api/harness/runs/' + qr.id + '/messages', { kind: 'steer', text: 'steer-first' });
    await call('/api/harness/runs/' + qr.id + '/messages', { kind: 'queue', text: 'queue-stats' });
    let qrun = await wait(qr.id, x => x.state === 'done', 'queue done', 30000);
    assert.equal(qrun.result.text, 'B done');
    assert.equal(qrun.inbox.filter(i => i.kind === 'steer').at(-1).state, 'delivered');
    assert.equal(qrun.inbox.filter(i => i.kind === 'queue').at(-1).state, 'delivered');
    const qUserTexts = qrun.messages.filter(m => m.role === 'user').map(m => textOf(m.content));
    assert(qUserTexts.indexOf('steer-first') < qUserTexts.indexOf('queue-stats'), 'steer before queued turn');
    // 6) Cancel a managed sandbox terminal: execute -> stop; no approval and no extra model call.
    const cr = await call('/api/harness/runs', {
      toolsets: ['write', 'terminal', 'moduhelm'],
      session: 's-cancel', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_CANCEL' }]
    });
    let crun = await wait(cr.id, x => x.steps.some(s => s.type === 'tool' && s.status === 'running'), 'cancel tool running');
    const callsBefore = mock.log.length;
    await call('/api/harness/runs/' + cr.id + '/cancel', {});
    crun = await wait(cr.id, x => x.state === 'cancelled', 'cancel settled');
    await pause(350);
    assert.equal(mock.log.length, callsBefore, 'cancelled run does not call the model again');
    assert.equal(crun.error.code, 'CANCELLED');
    assert.deepEqual(crun.messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['call_sleep','never_replay']);
    // 6b) Native read-only tools through the real scheduler/state/provider data.
    r = await run({
      session: 's-native', model: model.id, mode: 'agent',
      permission: { mode: 'read', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_NATIVE' }]
    }, 'native tools');
    assert.equal(r.state, 'done', JSON.stringify(r.error));
    assert.deepEqual(r.steps.filter(s => s.type === 'tool').map(s => s.name), ['list_models', 'list_tasks', 'list_instances']);
    assert.deepEqual(r.steps.filter(s => s.type === 'tool').map(s => s.status), ['done', 'done', 'done']);
    // 6b2) Preset is a ceiling, never an implicit permission grant; its role/system is injected.
    const presetRes = await call('/api/harness/presets', { action: 'save', name: 'Full-cap test', role: '你是预设测试角色', system: 'PRESET_SYSTEM_MARKER', tools: [], permission: { mode: 'full', custom: { read: true, write: true, terminal: true, models: true, external: false } } });
    const capPreset = presetRes.preset;
    r = await run({
      session: 's-preset-read', model: model.id, mode: 'preset', preset: capPreset.id,
      permission: { mode: 'read', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_DENY_WRITE' }]
    }, 'preset ceiling with read request');
    assert.equal(r.state, 'done'); assert.equal(r.permission.mode, 'read');
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    assert(!fs.existsSync(path.join(work, 'denied.txt')));
    assert.match(r.messages.find(m => m.role === 'system').content, /PRESET_SYSTEM_MARKER/);
    r = await run({
      session: 's-preset-default', model: model.id, mode: 'preset', preset: capPreset.id,
      messages: [{ role: 'user', content: 'SCENARIO_DENY_WRITE' }]
    }, 'preset omitted permission stays read');
    assert.equal(r.state, 'done'); assert.equal(r.permission.mode, 'read');
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    r = await run({
      session: 's-preset-directory', model: model.id, mode: 'preset', preset: 'builtin-survey',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_DENY_WRITE' }]
    }, 'builtin read preset caps directory request');
    assert.equal(r.state, 'done'); assert.equal(r.permission.mode, 'read');
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    r = await run({
      session: 's-preset-builtin', model: model.id, mode: 'preset', preset: 'builtin-survey',
      permission: { mode: 'full', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_NOT_LOADED' }]
    }, 'full preserves permission but respects preset tool inventory');
    assert.equal(r.state, 'done'); assert.equal(r.permission.mode, 'full');
    assert(!fs.existsSync(path.join(work,'denied.txt')));
    assert.equal(r.steps.find(s => s.type === 'tool').status, 'denied');
    // 6c) Memory: manual CRUD, enabled toggle, edit/delete and strict per-session/per-directory scope.
    const memA = path.join(root, 'mem-a'), memB = path.join(root, 'mem-b');
    fs.mkdirSync(memA); fs.mkdirSync(memB);
    const saveMemory = async body => (await call('/api/harness/memory', { action: 'save', ...body })).memory;
    const mSession = await saveMemory({ scope: 'session', owner: 's-memory', text: 'SESSION_MEMO_42' });
    const mDirA = await saveMemory({ scope: 'directory', owner: memA, text: 'DIR_MEMO_A' });
    const mDirB = await saveMemory({ scope: 'directory', owner: memB, text: 'DIR_MEMO_B' });
    const mGlobal = await saveMemory({ scope: 'global', owner: '', text: 'GLOBAL_MEMO' });
    const mOff = await saveMemory({ scope: 'session', owner: 's-memory', text: 'DISABLED_MEMO', enabled: false });
    assert.equal(mDirA.owner, fs.realpathSync.native(memA), 'directory memory owner is canonicalized');
    let memories = (await call('/api/harness/memory')).memories;
    assert(memories.some(m => m.id === mSession.id && m.enabled === true));
    assert(memories.some(m => m.id === mOff.id && m.enabled === false));
    const memProbe = async (session, directories, prompt) => {
      const before = mock.log.length;
      const out = await run({
        session, model: model.id, mode: 'agent', permission: { mode: 'read', directories },
        prompt, messages: [{ role: 'user', content: prompt }]
      }, 'memory probe ' + prompt);
      assert.equal(out.state, 'done', JSON.stringify(out.error));
      assert.equal(mock.log.length, before + 1, 'one model call for memory probe');
      return mock.log[before].messages.filter(m => m.role === 'system').map(m => textOf(m.content)).join('\n');
    };
    let sys = await memProbe('s-memory', [memA], 'MEMORY_PROBE_A');
    assert.match(sys, /SESSION_MEMO_42/); assert.match(sys, /DIR_MEMO_A/); assert.match(sys, /GLOBAL_MEMO/);
    assert(!sys.includes('DIR_MEMO_B'), 'other directory memory must not leak');
    assert(!sys.includes('DISABLED_MEMO'), 'disabled memory must not inject');
    sys = await memProbe('s-other', [memB], 'MEMORY_PROBE_B');
    assert.match(sys, /DIR_MEMO_B/); assert.match(sys, /GLOBAL_MEMO/);
    assert(!sys.includes('SESSION_MEMO_42'), 'session memory must not leak into another session');
    assert(!sys.includes('DIR_MEMO_A'), 'directory A memory must not leak when only B is authorized');
    await call('/api/harness/memory', { action: 'save', ...mSession, enabled: false });
    sys = await memProbe('s-memory', [memA], 'MEMORY_PROBE_DISABLED');
    assert(!sys.includes('SESSION_MEMO_42'), 'disabled session memory stops injecting');
    await call('/api/harness/memory', { action: 'save', ...mSession, text: 'SESSION_MEMO_EDITED', enabled: true });
    sys = await memProbe('s-memory', [memA], 'MEMORY_PROBE_EDITED');
    assert.match(sys, /SESSION_MEMO_EDITED/); assert(!sys.includes('SESSION_MEMO_42'));
    await call('/api/harness/memory', { action: 'delete', id: mDirA.id });
    await call('/api/harness/memory', { action: 'delete', id: mGlobal.id });
    sys = await memProbe('s-memory', [memA], 'MEMORY_PROBE_DELETED');
    assert(!sys.includes('DIR_MEMO_A')); assert(!sys.includes('GLOBAL_MEMO'));
    memories = (await call('/api/harness/memory')).memories;
    assert(!memories.some(m => m.id === mDirA.id || m.id === mGlobal.id), 'deleted memories are gone');
    // 7) Restart recovery: active run is not auto-replayed and persists as interrupted.
    const rr = await call('/api/harness/runs', {
      toolsets: ['write', 'terminal', 'moduhelm'],
      session: 's-recover', model: model.id, mode: 'agent',
      permission: { mode: 'directory', directories: [work] },
      messages: [{ role: 'user', content: 'SCENARIO_CANCEL' }]
    });
    await wait(rr.id,x=>x.steps.some(s=>s.type==='tool'&&s.status==='running'),'interrupted terminal');
    if (core.proc.exitCode === null) core.proc.kill();
    await pause(500);
    const core2 = await startCore(dir, port);
    try {
      const rec = (await core2.call('/api/harness/runs/' + rr.id)).run;
      assert.equal(rec.state,'interrupted');
      if (rec.state === 'interrupted') {
        assert.equal(rec.error.code, 'CORE_RESTARTED');
        const url='/api/harness/runs/'+rr.id
        await assert.rejects(() => core2.call(url+'/resume', {}), /confirm_unknown/);
        const responses=await Promise.allSettled([1,2].map(()=>core2.call(url+'/resume',{confirm_unknown:true})))
        assert.equal(responses.filter(r=>r.status==='fulfilled').length,1)
        let resumed
        for(let i=0;i<180;i++){
          resumed=(await core2.call(url)).run
          if(resumed.state==='done')break
          await pause(100)
        }
        assert.equal(resumed.state,'done')
        const pairs=mock.log.at(-1).messages.filter(m=>m.role==='tool')
        assert.deepEqual(pairs.map(m=>m.tool_call_id),['call_sleep','never_replay'])
        assert(pairs.every(m=>m.content.includes('UNKNOWN_AFTER_RESTART')))
        // The executor prepares the full batch before the first side effect.
        assert.deepEqual(resumed.steps.filter(s=>s.type==='tool').map(s=>[s.name,s.status]),
          [['run_terminal','unknown'],['write_file','cancelled']])
        assert(!fs.existsSync(path.join(work,'replayed.txt')))
      }
    } finally { try { await core2.call('/api/exit', {}); } catch {} await pause(250); if (core2.proc.exitCode === null) core2.proc.kill(); }
    console.log('PASS harness: streamed multiple tool calls + paired results + Markdown/KaTeX data; permission denial; directory writes; malformed/unknown tool refusal; terminal approval + execution; steer/queue ordering; cancel does not repeat; native read tools; scoped memory CRUD/toggle/edit/delete; restart recovery');
  } finally {
    try { await call('/api/exit', {}); } catch {}
    await pause(300);
    if (core.proc.exitCode === null) core.proc.kill();
    mock.server.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
main().catch(e => { console.error(e); process.exit(1); });

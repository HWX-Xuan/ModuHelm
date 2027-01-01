// v0.4.3 backend acceptance: real custom context rules, explicit policy GET /
// null clear, on-demand toolset gating, permission precedence, manual load,
// and a real network command inside the managed write sandbox.
const { start } = require('./helper.cjs');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
let requests = [];
let server;
function startServer() {
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/ping') return res.end('V043_NET_OK');
      if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'v043-backend' }] }));
      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
      let raw = ''; req.on('data', c => raw += c);
      req.on('end', async () => {
        const body = JSON.parse(raw || '{}');
        const tools = (body.tools || []).map(t => t.function.name);
        const toolMsgs = (body.messages || []).filter(m => m.role === 'tool');
        const users = (body.messages || []).filter(m => m.role === 'user').map(m => typeof m.content === 'string' ? m.content : '');
        const scenario = [...users].reverse().find(x => x.startsWith('V043_')) || 'NONE';
        requests.push({ scenario, tools, toolMsgs });
        const send = (events, delay = 0) => setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
          for (const [delta, finish, usage] of events) res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish || null }], ...(usage ? { usage } : {}) }) + '\n\n');
          res.end('data: [DONE]\n\n');
        }, delay);
        const call = (id, name, args) => ({ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
        if (!toolMsgs.length) {
          if (scenario === 'V043_DIRECT_UNLOADED' || scenario === 'V043_DENY_READ') {
            return send([[{ tool_calls: [call('c-write', 'write_file', { path: 'unloaded.txt', content: 'nope' })] }], [{}, 'tool_calls']]);
          }
          if (scenario === 'V043_PRELOADED_WRITE') {
            return send([[{ tool_calls: [call('c-write', 'write_file', { path: 'preloaded.txt', content: 'preloaded ok\n' })] }], [{}, 'tool_calls']]);
          }
          if (scenario === 'V043_MANUAL_ENDPOINT') {
            return send([[{ tool_calls: [call('c-list', 'list_dir', { path: '.' })] }], [{}, 'tool_calls']], 700);
          }
          if (scenario === 'V043_NETWORK_PROBE') {
            const cmd = `$r=Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:${server.address().port}/ping'; if($r.Content -is [byte[]]) {[Text.Encoding]::ASCII.GetString($r.Content)} else {$r.Content}`;
            return send([[{ tool_calls: [call('c-net', 'run_terminal', { command: cmd, timeout_ms: 10000 })] }], [{}, 'tool_calls']]);
          }
        }
        if (scenario === 'V043_NETWORK_PROBE') {
          const tool = JSON.parse(toolMsgs.at(-1).content);
          assert.match(JSON.stringify(tool), /V043_NET_OK/, 'managed terminal sandbox must reach local HTTP network');
          return send([[{ content: 'NETWORK_DONE' }], [{}, 'stop', { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }]]);
        }
        if (scenario === 'V043_DIRECT_UNLOADED') assert.match(toolMsgs.at(-1).content, /TOOL_NOT_LOADED/);
        if (scenario === 'V043_DENY_READ') assert.match(toolMsgs.at(-1).content, /PERMISSION_DENIED/);
        send([[{ content: 'SCENARIO_DONE' }], [{}, 'stop', { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }]]);
      });
    });
    server.listen(0, '127.0.0.1', resolve);
  });
}
(async () => {
  await startServer();
  try {
    await start(async ({ call, pause, dir }) => {
      const work = path.join(dir, 'workspace', 'v043-backend-work'); fs.mkdirSync(work, { recursive: true });
      const model = await call('/api/models', { name: 'V043 Backend Fixture', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'v043-backend' });
      const wait = async (id, pred, label) => {
        for (let i = 0; i < 250; i++) {
          const run = (await call('/api/harness/runs/' + id)).run;
          if (pred(run)) return run;
          await pause(100);
        }
        throw Error('timeout: ' + label);
      };
      const run = async (body, label) => {
        const out = await call('/api/harness/runs', body);
        return wait(out.id, r => !['queued', 'running', 'waiting_resource', 'waiting_approval', 'cancelling'].includes(r.state), label);
      };

      // --- context: explicit custom rules and GET policy ---
      let pol = (await call('/api/context/policy?session=ctx-v043&model=' + encodeURIComponent(model.id))).policy;
      assert.equal(pol.policy, 'smart');
      assert.deepEqual(pol.custom, { oldImages: true, toolOutputs: true, dropTurns: true, savedSummary: true });
      assert.throws; await assert.rejects(() => call('/api/context/policy', { scope: 'session', session: 'ctx-v043', custom: { toolOutputs: 'no' } }), /custom/);
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', policy: 'custom', limit: 300, reserveOutput: 0, custom: { oldImages: false, toolOutputs: false, dropTurns: false, savedSummary: false } });
      pol = (await call('/api/context/policy?session=ctx-v043&model=' + encodeURIComponent(model.id))).policy;
      assert.equal(pol.limit, 300); assert.equal(pol.custom.dropTurns, false);
      const long = '这是用于触发上下文裁剪的长历史内容。'.repeat(120);
      const msgs = [{ role: 'system', content: 'SYS_KEEP' }];
      for (let i = 0; i < 10; i++) msgs.push({ role: 'user', content: 'old ' + i + ' ' + long }, { role: 'assistant', content: 'old answer ' + i + ' ' + long });
      msgs.push({ role: 'tool', tool_call_id: 'old-tool', content: '旧工具输出 ' + long }, { role: 'user', content: 'NOW_QUESTION' });
      let plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-v043', messages: msgs } });
      assert.equal(plan.over, true); assert.equal(plan.trimmed, false); assert.equal(plan.removedTurns, 0);
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', custom: { oldImages: false, toolOutputs: true, dropTurns: false, savedSummary: false } });
      plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-v043', messages: msgs } });
      assert.ok(plan.shortenedToolOutputs >= 1, 'custom toolOutputs rule must act'); assert.equal(plan.removedTurns, 0); assert.equal(plan.over, true);
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', custom: { oldImages: false, toolOutputs: false, dropTurns: true, savedSummary: false } });
      plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-v043', messages: msgs } });
      assert.ok(plan.removedTurns >= 1); assert.equal(plan.shortenedToolOutputs, 0); assert.equal(plan.over, false); assert.equal(plan.trimmed, true);
      // basic ignores a saved summary while smart uses it when S0 has to compress.
      const saved = await call('/api/context/versions', { action: 'save', session: 'ctx-v043', text: 'SAVED_CUSTOM_SUMMARY' });
      assert.ok(saved.id);
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', policy: 'smart' });
      let smart = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-v043', messages: msgs } });
      assert.equal(smart.versionId, saved.id); assert.notEqual(smart.summarySource, 'rule-fallback');
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', policy: 'basic' });
      let basic = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-v043', messages: msgs } });
      assert.equal(basic.summarySource, 'rule-fallback'); assert.notEqual(basic.versionId, saved.id, 'basic deterministic rules do not consume saved summaries');
      await call('/api/context/policy', { scope: 'session', session: 'ctx-v043', limit: null, reserveOutput: null, imageTokenLimit: null });
      pol = (await call('/api/context/policy?session=ctx-v043&model=' + encodeURIComponent(model.id))).policy;
      assert.equal(pol.limit, null); assert.equal(pol.reserveOutput, null); assert.equal(pol.imageTokenLimit, null);

      // --- toolsets: default small schema, permission precedence, preload, manual load ---
      const catalog = await call('/api/harness/tools');
      const desc = catalog.tools.find(t => t.function.name === 'run_terminal').function.description;
      assert.match(desc, /网络未隔离/); assert.doesNotMatch(desc, /无网络|AppContainer/);
      assert.ok(catalog.builtins.includes('load_toolset')); assert.deepEqual(catalog.toolsets.map(x=>x.id).sort(), ['capabilities','creator','history','moduhelm','terminal','transcribe','write']);
      let run1 = await run({ session: 'v043-unloaded', model: model.id, mode: 'agent', permission: { mode: 'directory', directories: [work] }, messages: [{ role: 'user', content: 'V043_DIRECT_UNLOADED' }] }, 'direct unloaded');
      assert.equal(run1.state, 'done', JSON.stringify(run1.error));
      assert.equal(run1.steps.find(s => s.type === 'tool').status, 'denied');
      assert.equal(run1.steps.find(s => s.type === 'tool').output.error.code, 'TOOL_NOT_LOADED');
      assert(!fs.existsSync(path.join(work, 'unloaded.txt')));
      assert(!requests.find(r => r.scenario === 'V043_DIRECT_UNLOADED').tools.includes('write_file'));
      run1 = await run({ session: 'v043-deny', model: model.id, mode: 'agent', permission: { mode: 'read', directories: [work] }, messages: [{ role: 'user', content: 'V043_DENY_READ' }] }, 'deny read');
      assert.equal(run1.steps.find(s => s.type === 'tool').output.error.code, 'PERMISSION_DENIED');
      run1 = await run({ session: 'v043-preload', model: model.id, mode: 'agent', permission: { mode: 'directory', directories: [work] }, toolsets: ['write'], messages: [{ role: 'user', content: 'V043_PRELOADED_WRITE' }] }, 'preloaded write');
      assert.equal(run1.state, 'done', JSON.stringify(run1.error));
      assert.equal(run1.steps.find(s => s.type === 'tool').status, 'done');
      assert.equal(fs.readFileSync(path.join(work, 'preloaded.txt'), 'utf8'), 'preloaded ok\n');
      const manual = await call('/api/harness/runs', { session: 'v043-manual', model: model.id, mode: 'agent', permission: { mode: 'directory', directories: [work] }, messages: [{ role: 'user', content: 'V043_MANUAL_ENDPOINT' }] });
      await pause(150);
      const loaded = await call('/api/harness/runs/' + manual.id + '/toolsets', { toolset: 'write' });
      assert.equal(loaded.ok, true); assert.ok(loaded.run.loadedToolsets.includes('write'));
      const manualDone = await wait(manual.id, r => r.state === 'done', 'manual endpoint run');
      assert.equal(manualDone.state, 'done', JSON.stringify(manualDone.error));
      const manualReqs = requests.filter(r => r.scenario === 'V043_MANUAL_ENDPOINT');
      assert.ok(manualReqs.length >= 2); assert.ok(manualReqs.at(-1).tools.includes('write_file'), 'manual load affects next model request in active run');
      assert.ok(!manualReqs[0].tools.includes('write_file'), 'initial request still starts without write_file');

      // --- real network inside managed terminal sandbox ---
      const net = await run({ session: 'v043-network', model: model.id, mode: 'agent', permission: { mode: 'directory', directories: [work] }, toolsets: ['terminal'], messages: [{ role: 'user', content: 'V043_NETWORK_PROBE' }] }, 'network probe');
      assert.equal(net.state, 'done', JSON.stringify(net.error));
      const netStep = net.steps.find(s => s.name === 'run_terminal');
      assert.equal(netStep.status, 'done'); assert.match(JSON.stringify(netStep.output), /V043_NET_OK/);
      assert.equal(netStep.output.sandbox, 'restricted-token-write-acl');
      assert.match(net.result.text, /NETWORK_DONE/);

      console.log('PASS v043-backend: custom context flags + GET/null clear + basic/smart summary split; small default tool schema, TOOL_NOT_LOADED vs PERMISSION_DENIED, explicit/manual toolset load; real network in write sandbox');
    });
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exit(1); });

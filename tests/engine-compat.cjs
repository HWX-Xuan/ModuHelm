// v0.3.2 engine integration reliability regression.
// Real HTTP fixture: non-GGUF (.onnx/.bin) hosted adapter gets a port and loads;
// application/json chat.completion (stream ignored) is parsed with real usage;
// declarative SSE asks for include_usage; params dedupe/engine override; externalKey
// idempotent upsert/path format update/conflict rejection; stateless exec state;
// hosted HTTP without port fails fast instead of waiting for a timeout.
const { start } = require('./helper.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
start(async ({ base, call, wait, dir, pause }) => {
  const fixture = path.resolve('tests/fixtures/hosted-json.cjs');
  const weights = path.join(dir, 'weights'); fs.mkdirSync(weights, { recursive: true });
  const onnx = path.join(weights, 'compat.onnx'); fs.writeFileSync(onnx, 'onnx-fixture');
  const onnx2 = path.join(weights, 'compat-renamed.bin'); fs.writeFileSync(onnx2, 'bin-fixture');
  const ssePath = path.join(weights, 'compat-sse.bin'); fs.writeFileSync(ssePath, 'bin-fixture');
  const log = path.join(dir, 'adapter-requests.jsonl');
  const adapterBase = {
    id: 'compat-http-manifest', name: 'Compat HTTP Fixture', version: '1.0.0', kind: 'chat', hosting: 'partial',
    command: [process.execPath, fixture, '--port', '{port}'], env: { ADAPTER_LOG: log },
    parameters: [
      { key: 'adapter_only_param', label: '仅适配器参数', group: '兼容测试', scope: 'generation', type: 'integer', min: 0, max: 10, requiresReload: false },
      { key: 'shared_declared_param', label: '适配器重复项', group: '兼容测试', scope: 'generation', type: 'number', min: 0, max: 1.5, requiresReload: false }
    ]
  };
  assert.equal((await call('/api/adapters', { action: 'validate', adapter: adapterBase })).valid, true);
  await call('/api/adapters', { action: 'register', adapter: adapterBase });
  const engineManifest = {
    ...adapterBase, id: 'compat-http-engine-manifest', name: 'Compat HTTP Engine',
    stream: false,
    parameters: [
      { key: 'engine_only_param', label: '仅引擎参数', group: '兼容测试', scope: 'generation', type: 'integer', min: 0, max: 9, requiresReload: false },
      { key: 'shared_declared_param', label: '引擎覆盖重复项', group: '兼容测试', scope: 'generation', type: 'number', min: 0, max: 0.8, requiresReload: false },
      { key: 'temperature', label: '劫持温度', group: '兼容测试', scope: 'generation', type: 'number', min: 0, max: 99, requiresReload: false }
    ]
  };
  const eg = await call('/api/engines', { name: 'Compat HTTP Engine', adapter: 'declarative', manifest: engineManifest });
  const schema = await call('/api/params/schema');
  const shared = schema.params.filter(x => x.key === 'shared_declared_param');
  assert.equal(shared.length, 1, 'a key declared by both manifests is not duplicated');
  assert.equal(shared[0].label, '引擎覆盖重复项'); assert.equal(shared[0].max, 0.8); assert.equal(shared[0].source, 'engine'); assert.equal(shared[0].declaredBy, eg.engine.id);
  const ao = schema.params.find(x => x.key === 'adapter_only_param'), eo = schema.params.find(x => x.key === 'engine_only_param');
  assert.equal(ao.source, 'adapter'); assert.equal(eo.source, 'engine');
  const temp = schema.params.find(x => x.key === 'temperature');
  assert.notEqual(temp.label, '劫持温度', 'a declared parameter cannot shadow a built-in schema row');

  // 1) Hosted non-GGUF model gets a loopback port on create, even though its extension is .onnx.
  const created = await call('/api/models', { name: 'Compat ONNX Model', path: onnx, kind: 'chat', engineId: eg.engine.id, externalKey: 'compat-onnx-key' });
  assert(Number(created.port) >= 18101, 'port allocated for non-GGUF declarative HTTP model');
  assert.match(created.base, new RegExp(':' + created.port + '/v1$'));
  assert.equal(created.source, 'file'); assert.equal(created.format, 'ONNX'); assert.equal(created.externalKey, 'compat-onnx-key');
  // 2) externalKey is an idempotent upsert key even without id; path update refreshes source/format.
  const renamed = await call('/api/models', { externalKey: 'compat-onnx-key', name: 'Compat ONNX Renamed' });
  assert.equal(renamed.id, created.id); assert.equal(renamed.port, created.port); assert.equal(renamed.path, onnx);
  const moved = await call('/api/models', { externalKey: 'compat-onnx-key', name: 'Compat ONNX Renamed', path: onnx2 });
  assert.equal(moved.id, created.id); assert.equal(moved.format, 'BIN'); assert.equal(moved.source, 'file'); assert.equal(moved.port, created.port);
  let models = (await call('/api/state')).models;
  assert.equal(models.filter(m => m.externalKey === 'compat-onnx-key').length, 1, 'externalKey did not create a duplicate model');
  const other = await call('/api/models', { name: 'Other model', path: ssePath, kind: 'chat', engineId: eg.engine.id });
  await assert.rejects(() => call('/api/models', { id: other.id, externalKey: 'compat-onnx-key' }), /externalKey/, 'externalKey conflict is rejected');

  // 3) Load real hosted HTTP fixture and chat once. It ignores stream:true and returns JSON.
  let lr = await call('/api/instances', { id: created.id, action: 'load', options: { timeout_s: 30, reserve: 0 } });
  let lj = await wait(lr.job.id); assert.equal(lj.state, 'done', JSON.stringify(lj.error || {}));
  let inst = (await call('/api/instances')).instances.find(i => i.id === created.id);
  assert.equal(inst.state, 'running'); assert.equal(inst.ready, true); assert(!inst.stateless);
  const jr = await call('/api/jobs', { kind: 'chat', model: created.id, session: 'compat-json-session', messages: [{ role: 'user', content: '你好夹具' }], max_tokens: 32 });
  const j = await wait(jr.id); assert.equal(j.state, 'done', JSON.stringify(j.error || {}));
  assert.equal(j.result.text, 'JSON夹具回复'); assert.equal(j.result.reasoning, '夹具思考');
  assert.equal(j.result.tokens, 3); assert.equal(j.result.usage.prompt_tokens, 9); assert.equal(j.result.usage.completion_tokens, 3); assert.equal(j.result.usage.total_tokens, 12); assert.equal(j.result.usage.reportedBy, 'engine-usage');
  assert.equal(j.result.finish_reason, 'stop'); assert.equal(j.result.truncated, false); assert(Number.isFinite(j.result.first_ms)); assert(j.result.first_ms >= 0); assert(j.result.tokens_s > 0);
  let logged = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse); assert.equal(logged.length, 1);
  assert.equal(logged[0].stream, false, 'manifest stream:false is sent'); assert.equal(logged[0].stream_options, null);

  // 4) Default declarative SSE request asks for usage in the final stream chunk and still parses it.
  const sseManifest = { ...engineManifest, id: 'compat-sse-engine-manifest', name: 'Compat SSE Engine', stream: true, env: { ADAPTER_LOG: log, ADAPTER_SSE: '1' } };
  const se = await call('/api/engines', { name: 'Compat SSE Engine', adapter: 'declarative', manifest: sseManifest });
  const sm = await call('/api/models', { name: 'Compat SSE Model', path: ssePath, kind: 'chat', engineId: se.engine.id });
  assert(Number(sm.port) >= 18101, 'binary non-GGUF extension also receives a port');
  lr = await call('/api/instances', { id: sm.id, action: 'load', options: { timeout_s: 30 } }); lj = await wait(lr.job.id); assert.equal(lj.state, 'done', JSON.stringify(lj.error || {}));
  const sj = await wait((await call('/api/jobs', { kind: 'chat', model: sm.id, session: 'compat-sse-session', messages: [{ role: 'user', content: '你好 SSE' }] })).id);
  assert.equal(sj.state, 'done', JSON.stringify(sj.error || {})); assert.equal(sj.result.text, 'SSE夹具回复');
  assert.equal(sj.result.usage.prompt_tokens, 11); assert.equal(sj.result.usage.completion_tokens, 2); assert.equal(sj.result.usage.total_tokens, 13);
  logged = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse); const sl = logged.at(-1);
  assert.equal(sl.stream, true); assert.equal(sl.stream_options.include_usage, true, 'declarative SSE asks the engine for final usage');

  // 5) Unload first hosted instance, then a hosted HTTP engine with no port fails fast with actionable text.
  const un = await call('/api/instances', { id: created.id, action: 'unload' }); assert.equal(un.ok, true);
  const bad = await call('/api/models', { name: 'No Port Model', path: weights, kind: 'chat', engineId: eg.engine.id });
  const t0 = Date.now(); let err = '';
  try { await call('/api/instances', { id: bad.id, action: 'load', options: { timeout_s: 30 } }); } catch (e) { err = String(e.message || e); }
  assert.match(err, /需要本地端口|未分配端口/); assert(Date.now() - t0 < 3000, 'missing port is rejected immediately, not after adapter timeout');

  // 6) Generic exec adapter is stateless: derived instance is ready/on-demand with no load/unload buttons.
  const execManifest = { id: 'compat-exec', name: 'Compat Exec', version: '1.0.0', kind: 'chat', hosting: 'partial', protocol: 'exec', command: [process.execPath, path.resolve('SDK/examples/echo-adapter.cjs')] };
  const ex = await call('/api/engines', { name: 'Compat Exec Engine', adapter: 'declarative', manifest: execManifest });
  const execPath = path.join(weights, 'exec.bin'); fs.writeFileSync(execPath, 'exec-fixture');
  const em = await call('/api/models', { name: 'Compat Exec Model', path: execPath, kind: 'chat', engineId: ex.engine.id });
  const ei = (await call('/api/instances')).instances.find(i => i.id === em.id);
  assert(ei); assert.equal(ei.state, 'ready'); assert.equal(ei.ready, true); assert.equal(ei.stateless, true); assert.equal(ei.managed, false); assert.deepEqual(ei.actions, []);
  const em2 = (await call('/api/state')).models.find(m => m.id === em.id); assert.equal(em2.stateless, true);
  console.log('PASS engine-compat: hosted ONNX/.bin port allocation + load, non-stream JSON reply/usage, SSE include_usage, declared param dedupe/engine override/builtin protection, externalKey upsert/format update/conflict, fast missing-port error, stateless exec state');
}).catch(e => { console.error(e); process.exit(1); });

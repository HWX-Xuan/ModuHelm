// Phase 1: versioned SDK, parameter schema, declarative adapter lifecycle and live instance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { start } = require('./helper.cjs');

start(async ({ base, call, wait, dir, pause }) => {
  const sdk = await call('/api/sdk');
  assert.equal(sdk.schemaVersion, '1.0');
  assert.equal(sdk.start, 'SDK/START-HERE.md');
  const schemaDoc = await call('/api/sdk/schema.json');
  assert.equal(schemaDoc.$id, 'moduhelm:agent-api:v1');
  assert.ok(schemaDoc.$defs.adapter_manifest);
  let schema = await call('/api/params/schema');
  assert.equal(schema.schemaVersion, '1.0');
  const p = Object.fromEntries(schema.params.map(x => [x.key, x]));
  assert.equal(p.max_tokens.default, null, 'no implicit max output default');
  assert.equal(p.max_tokens.requiresReload, false);
  assert.equal(p.ctx.requiresReload, true);
  assert.equal(p.temperature.evidence, 'verified');
  assert.equal(p.image_max_side.evidence, 'manual');
  let v = await call('/api/params/validate', { values: { ctx: 4096, temperature: 0.7 } });
  assert.equal(v.valid, true);
  v = await call('/api/params/validate', { values: { temperature: 5, ctx: 1 } });
  assert.equal(v.valid, false);
  assert.equal(v.errors.length, 2);

  // 1) Declarative/external adapter registry with update + rollback.
  const manifest1 = {
    id: 'acme-fixture', name: 'Acme Fixture Engine', version: '1.0.0', kind: 'chat', hosting: 'partial',
    command: [process.execPath, path.resolve('tests/fixtures/fake-openai.cjs'), '--port', '{port}'],
    parameters: [{ key: 'acme_temp', label: 'Acme 温度', group: '采样', scope: 'generation', type: 'number', min: 0, max: 1.5, step: 0.05, requiresReload: false }]
  };
  let r = await call('/api/adapters', { action: 'validate', adapter: manifest1 });
  assert.equal(r.valid, true);
  await assert.rejects(() => call('/api/adapters', { action: 'validate', adapter: { ...manifest1, kind: 'bad' } }));
  r = await call('/api/adapters', { action: 'register', adapter: manifest1 });
  assert.equal(r.adapter.version, '1.0.0');
  await assert.rejects(() => call('/api/adapters', { action: 'register', adapter: manifest1 }), 'duplicate register rejected');
  const manifest2 = { ...manifest1, version: '2.0.0', parameters: [...manifest1.parameters, { key: 'acme_extra', label: 'Acme 额外', group: '采样', scope: 'generation', type: 'integer', min: 0, max: 10, requiresReload: false }] };
  await call('/api/adapters', { action: 'update', adapter: manifest2 });
  let adapters = await call('/api/adapters');
  assert.equal(adapters.adapters[0].version, '2.0.0');
  r = await call('/api/adapters', { action: 'rollback', id: 'acme-fixture' });
  assert.equal(r.adapter.version, '1.0.0');
  adapters = await call('/api/adapters');
  assert.equal(adapters.adapters[0].version, '1.0.0');
  assert.equal(adapters.adapters[0].parameters.length, 1);

  // 2) Unknown declarative engine + registered model; declared params appear in shared schema.
  const eg = await call('/api/engines', { name: 'Acme Declarative', adapter: 'declarative', manifest: adapters.adapters[0] });
  assert.equal(eg.engine.kind, 'chat');
  assert.equal(eg.engine.hosting, 'partial');
  assert.equal(eg.available, true);
  assert.equal(eg.supported, true);
  schema = await call('/api/params/schema');
  const acme = schema.params.find(x => x.key === 'acme_temp');
  assert.ok(acme, 'declared parameter merged into shared schema');
  assert.equal(acme.evidence, 'engine-declared');
  assert.equal((await call('/api/params/validate', { values: { acme_temp: 0.5 } })).valid, true);
  assert.equal((await call('/api/params/validate', { values: { acme_temp: 9 } })).valid, false);

  const dummy = path.join(dir, 'weights', 'fake.gguf');
  fs.mkdirSync(path.dirname(dummy), { recursive: true });
  fs.writeFileSync(dummy, 'GGUF-dummy');
  const [mockPort] = await require('./ports.cjs')(1,require('node:crypto').randomInt(21000,45000));
  const model = await call('/api/models', { port:mockPort, name: 'Acme Mock Model', path: dummy, kind: 'chat', engineId: eg.engine.id });
  assert.equal(model.kind, 'chat');
  assert.equal(model.engineId, eg.engine.id);
  assert.ok(model.port >= 18101);

  let instances = await call('/api/instances');
  let inst = instances.instances.find(i => i.id === model.id);
  assert.ok(inst, 'instance derived for model');
  assert.equal(inst.hosting, 'partial');
  assert.equal(inst.state, 'stopped');
  assert.equal(inst.ready, false);

  // 3) Real lifecycle: load with CPU options, observe managed running instance, chat, unload.
  const lr = await call('/api/instances', { id: model.id, action: 'load', options: { layers: 0, ctx: 512, timeout_s: 30, reserve: 0 } });
  let job = await wait(lr.job.id);
  assert.equal(job.state, 'done', JSON.stringify(job.error || {}));
  instances = await call('/api/instances');
  inst = instances.instances.find(i => i.id === model.id);
  assert.equal(inst.state, 'running');
  assert.equal(inst.managed, true);
  assert.equal(inst.ready, true);
  assert.ok(inst.pid > 0);
  assert.equal(inst.options.layers, 0, 'effective launch options recorded');
  assert.ok(inst.fingerprint);
  assert.ok(inst.actions.includes('unload'));

  const chat = await call('/api/jobs', { kind: 'chat', model: model.id, session: 'sdk-session', title: 'sdk', messages: [{ role: 'user', content: 'sdk-ping' }], max_tokens: 32, temperature: 0.2, layers: 0, ctx: 512 });
  job = await wait(chat.id);
  assert.equal(job.state, 'done', JSON.stringify(job.error || {}));
  assert.match(job.result.text, /declared engine replies: sdk-ping/);
  assert.match(job.result.reasoning, /adapter reasoning/);
  assert.equal(job.input.max_tokens, 32);
  assert.equal('max_tokens' in job.result, false);

  const un = await call('/api/instances', { id: model.id, action: 'unload' });
  assert.equal(un.ok, true);
  instances = await call('/api/instances');
  inst = instances.instances.find(i => i.id === model.id);
  assert.equal(inst.ready, false);
  assert.equal(inst.state, 'stopped');
  await assert.rejects(() => call('/api/instances', { id: model.id, action: 'unload' }), 'cannot unload stopped instance');
  await assert.rejects(() => call('/api/instances', { id: model.id, action: 'nope' }));
  await pause(100);

  // 4) SDK minimal example --check against real isolated API.
  const out = cp.spawnSync(process.execPath, [path.resolve('SDK/examples/inspect.cjs'), '--check'], { env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_BASE: base }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr || out.stdout);
  assert.match(out.stdout, /PASS: discovery, schema and validation on real API/);
  console.log('PASS agent-sdk: schema 1.0, params validation/provenance, adapter register/update/rollback, declarative engine, stage probe, live instance load/chat/unload, SDK --check');
}).catch(e => { console.error(e); process.exit(1); });

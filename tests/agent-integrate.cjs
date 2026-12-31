// v0.3.1 complete Agent SDK flow: discover/validate/register/update/rollback + generic exec protocol (non-chat too).
const { start } = require('./helper.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const cp = require('node:child_process');
start(async ({ base, call, wait, dir }) => {
  const cli = path.resolve('SDK/moduhelm.mjs');
  const run = (...args) => { const r = cp.spawnSync(process.execPath, [cli, ...args], { env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_BASE: base }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); return r.stdout; };
  const dummy = path.join(dir, 'weights', 'echo.gguf'); fs.mkdirSync(path.dirname(dummy), { recursive: true }); fs.writeFileSync(dummy, 'GGUF-test');
  const manifest = { id: 'sdk-echo-exec', name: 'SDK Echo Exec', version: '1.0.0', kind: 'chat', hosting: 'partial', protocol: 'exec', command: [process.execPath, path.resolve('SDK/examples/echo-adapter.cjs')], parameters: [{ key: 'acme_temp', label: 'Acme 温度', group: '采样', scope: 'generation', type: 'number', min: 0, max: 1.5, evidence: 'engine-declared', requiresReload: false }] };
  const mp = path.join(dir, 'manifest.json'); fs.writeFileSync(mp, JSON.stringify(manifest));
  assert.equal(JSON.parse(run('validate', mp)).valid, true);
  assert.equal(JSON.parse(run('register', mp)).version, '1.0.0');
  manifest.version = '2.0.0'; manifest.parameters.push({ key: 'acme_mode', label: 'Acme 模式', group: '采样', scope: 'generation', type: 'enum', options: ['a', 'b'], evidence: 'engine-declared' }); fs.writeFileSync(mp, JSON.stringify(manifest));
  run('register', mp, '--update'); assert.equal((await call('/api/adapters')).adapters[0].version, '2.0.0');
  assert.equal(JSON.parse(run('rollback', 'sdk-echo-exec')).adapter.version, '1.0.0');
  const pkg = path.join(dir, 'package.json'); fs.writeFileSync(pkg, JSON.stringify({ adapter: manifest, model: { name: 'Echo Exec Model', path: dummy, kind: 'chat' }, smoke: { text: 'SDK integration smoke test' } }));
  const integ = JSON.parse(run('integrate', pkg)); assert.equal(integ.ok, true); assert.match(integ.smoke.result.text, /\[exec adapter\] default · default · SDK integration smoke test/); assert.ok(integ.smoke.result.usage.prompt_tokens > 0);
  const plan=JSON.parse(fs.readFileSync(pkg,'utf8'))
  plan.smoke=false
  fs.writeFileSync(pkg,JSON.stringify(plan))
  const repeat=JSON.parse(run('integrate',pkg))
  assert(repeat.steps.every(s=>s.action==='reused'))
  const other=path.join(dir,'different.gguf')
  fs.writeFileSync(other,'GGUF-other')
  for(const change of [{path:other},{externalKey:'other'},{revision:'other'},{engineId:'wrong'}]){
    fs.writeFileSync(pkg,JSON.stringify({...plan,model:{...plan.model,...change}}))
    assert.throws(()=>run('integrate',pkg),/identity conflict.*candidates/)
  }
  fs.writeFileSync(pkg,JSON.stringify({...plan,adapter:{...manifest,version:'3.0.0'}}))
  assert.throws(()=>run('integrate',pkg),/engine identity conflict/)
  const state = JSON.parse(run('discover')); const m = state.state.models.find(x => x.name === 'Echo Exec Model'); assert(m); assert.equal(state.schema.params.find(x => x.key === 'acme_temp').evidence, 'engine-declared'); assert.equal(state.schema.params.find(x => x.key === 'acme_mode').options.length, 2);
  // GraphQL-free plain stdin/stdout protocol: actual job parameters reach the script and non-chat kinds work.
  const j = await wait((await call('/api/jobs', { kind: 'chat', model: m.id, session: 'exec-sess', messages: [{ role: 'user', content: 'hello exec' }], temperature: 0.4, top_k: 12 })).id);
  assert.equal(j.state, 'done', JSON.stringify(j.error)); assert.equal(j.result.adapter.protocol, 'exec'); assert.match(j.result.text, /0\.4 · 12 · hello exec/); assert.ok(j.result.usage.total_tokens >= 2);
  // non-chat: tts manifest with generic exec returns stdin/stdout JSON, no OpenAI endpoint involved.
  const ttsM = { ...manifest, id: 'sdk-echo-tts', name: 'SDK Echo TTS', version: '1.0.0', kind: 'tts' }; const engR = await call('/api/engines', { name: ttsM.name, adapter: 'declarative', manifest: ttsM }); assert.equal(engR.engine.kind, 'tts');
  const ttsDummy=path.join(dir,'weights','echo-tts.bin'); fs.writeFileSync(ttsDummy,'dummy'); const tm = await call('/api/models', { name: 'Echo Exec TTS', path: ttsDummy, kind: 'tts', engineId: engR.engine.id });
  const dj = await wait((await call('/api/jobs', { kind: 'design', model: tm.id, description: 'warm voice', text: '你好脚本协议', seed: 3 })).id);
  assert.equal(dj.state, 'done', JSON.stringify(dj.error)); assert.match(dj.result.text, /\[exec adapter design\] 你好脚本协议/);
  assert.equal(JSON.parse(run('--check')).ok, true);
  console.log('PASS agent-integrate: CLI validate/register/update/rollback/integrate/discover, generic exec stdin→stdout protocol, real params in script, non-chat tts works without OpenAI protocol');
}).catch(e => { console.error(e); process.exit(1); });

#!/usr/bin/env node
// ModuHelm Agent SDK CLI: complete discover / validate / register / update / rollback / model / test flow.
// Works against any local core with MODUHELM_HOME+MODUHELM_PORT (or MODUHELM_TOKEN/MODUHELM_BASE).
import fs from 'node:fs';
import path from 'node:path';
const argv = process.argv.slice(2), cmd = argv[0] || 'help';
const flag = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d; };
const home = process.env.MODUHELM_HOME || path.join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'ModuHelm');
const base = (process.env.MODUHELM_BASE || ('http://127.0.0.1:' + (process.env.MODUHELM_PORT || '17846'))).replace(/\/$/, '');
function token() { return process.env.MODUHELM_TOKEN || fs.readFileSync(path.join(home, 'token'), 'utf8').trim(); }
async function call(method, uri, body) {
  const r = await fetch(base + uri, { method, headers: { authorization: 'Bearer ' + token(), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${uri} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isActive = j => ['queued', 'waiting', 'running'].includes(j.state);
async function waitJob(id, ms = Number(flag('timeout', 180000))) {
  const t = Date.now(); let j;
  while (Date.now() - t < ms) { j = await call('GET', '/api/jobs/' + id); if (!isActive(j)) return j; await sleep(250); }
  throw new Error('job wait timeout ' + id + ' ' + JSON.stringify(j?.state));
}
async function adapters() { return (await call('GET', '/api/adapters')).adapters || []; }
async function validateManifest(manifest) { return call('POST', '/api/adapters', { action: 'validate', adapter: manifest }); }
async function applyManifest(manifest, update = false) {
  const v = await validateManifest(manifest); if (!v.valid) throw new Error('manifest invalid: ' + JSON.stringify(v));
  await call('POST', '/api/adapters', { action: update ? 'update' : 'register', adapter: manifest });
  return manifest;
}
async function rollback(id) { return call('POST', '/api/adapters', { action: 'rollback', id }); }
async function registerEngine(manifest) {
  const r = await call('POST', '/api/engines', { name: manifest.name || manifest.id, adapter: 'declarative', manifest });
  return r.engine || r;
}
async function registerModel(opts) {
  const body = { name: opts.name || 'SDK model', kind: opts.kind || 'chat' };
  for (const k of ['path', 'base', 'remote', 'engineId', 'port', 'ctx', 'externalKey']) if (opts[k] !== undefined && opts[k] !== true) body[k] = ['port', 'ctx'].includes(k) ? Number(opts[k]) : opts[k];
  const r = await call('POST', '/api/models', body); return r.model || r;
}
async function ensureModel(opts) {
  if (opts.model) return { id: opts.model };
  const st = await call('GET', '/api/state');
  const name = opts.name || 'SDK model';
  const old = st.models.find(m => m.name === name);
  if (old) return old;
  let engineId = opts.engineId;
  if (!engineId) {
    const engines = st.engines || [];
    if (opts.engine) engineId = engines.find(e => e.id === opts.engine || e.name === opts.engine)?.id;
    if (!engineId && opts['engine-manifest']) {
      const manifest = typeof opts['engine-manifest'] === 'string' ? readJson(opts['engine-manifest']) : opts['engine-manifest'];
      const eng = await registerEngine(manifest); engineId = eng.id;
    }
  }
  return await registerModel({ ...opts, engineId, name });
}
async function testModel(opts) {
  const m = await ensureModel(opts);
  const row = (await call('GET', '/api/instances')).instances.find(i => i.id === m.id) || {};
  if (row.hosting !== 'connect' && flag('load', true) !== 'false' && flag('no-load', false) === false) {
    const r = await call('POST', '/api/instances', { id: m.id, action: 'load', options: { ...(opts.load || {}), layers: opts.layers !== undefined ? Number(opts.layers) : 0 } });
    await waitJob(r.job.id);
  }
  const text = opts.text || 'SDK integration smoke test';
  const j = await call('POST', '/api/jobs', { kind: opts.kind || 'chat', model: m.id, session: 'sdk-smoke-' + Date.now(), messages: [{ role: 'user', content: text }], ...(opts.extra || {}) });
  const done = await waitJob(j.id);
  if (done.state !== 'done') throw new Error('smoke test failed: ' + JSON.stringify(done.error));
  return { model: m, instance: (await call('GET', '/api/instances')).instances.find(i => i.id === m.id), result: done.result, jobId: j.id };
}
async function integrate(pkgPath) {
  const pkg = readJson(pkgPath);
  const report = { steps: [] };
  if (pkg.adapter) {
    const list = await adapters(); const update = list.some(a => a.id === pkg.adapter.id);
    await applyManifest(pkg.adapter, update); report.steps.push({ adapter: pkg.adapter.id, action: update ? 'updated' : 'registered' });
  }
  const manifest = pkg.engine ? { ...pkg.engine, ...(pkg.adapter ? { id: pkg.adapter.id } : {}) } : pkg.adapter;
  if (!manifest) throw new Error('package needs engine or adapter manifest');
  let engines = (await call('GET', '/api/state')).engines || [];
  let eng = engines.find(e => e.name === manifest.name || e.id === manifest.name);
  if (!eng) eng = await registerEngine(manifest); report.steps.push({ engine: eng.id, action: 'registered' });
  const old = (await call('GET', '/api/state')).models.find(m => m.name === (pkg.model?.name || manifest.name));
  let model = old;
  if (!model) { model = await registerModel({ ...pkg.model, name: pkg.model?.name || manifest.name + ' model', engineId: eng.id, kind: pkg.model?.kind || manifest.kind }); report.steps.push({ model: model.id, action: 'registered' }); }
  if (pkg.smoke !== false) {
    const t = await testModel({ model: model.id, kind: model.kind || manifest.kind, text: pkg.smoke?.text || 'SDK integration smoke test', extra: pkg.smoke?.extra, layers: pkg.smoke?.layers });
    report.smoke = { jobId: t.jobId, result: t.result };
  }
  report.ok = true; return report;
}
function usage() {
  console.log(`ModuHelm SDK CLI\nUsage:\n  discover\n  validate <adapter.json>\n  register <adapter.json> [--update]\n  rollback <adapterId>\n  engine <manifest.json> --name <name>\n  model --name <name> --path <file> --engine <id>   OR  --base <url> --remote <id>\n        [--external-key <key>]   (same key without id updates the existing model)\n  test --model <id> [--text ...] [--kind chat|asr|tts|design] [--no-load]\n  integrate <package.json>\n  version\nEnv: MODUHELM_HOME, MODUHELM_PORT, MODUHELM_BASE, MODUHELM_TOKEN`);
}
try {
  if (cmd === 'help' || flag('help', false)) usage();
  else if (cmd === 'version' || cmd === '--version') console.log((await call('GET', '/api/sdk')).appVersion || (await call('GET', '/api/state')).version);
  else if (cmd === 'discover') { const [state, schema, ad, inst, sdk] = await Promise.all([call('GET', '/api/state'), call('GET', '/api/params/schema'), call('GET', '/api/adapters'), call('GET', '/api/instances'), call('GET', '/api/sdk')]); console.log(JSON.stringify({ state, schema, adapters: ad, instances: inst, sdk }, null, 2)); }
  else if (cmd === 'validate') console.log(JSON.stringify(await validateManifest(readJson(argv[1])), null, 2));
  else if (cmd === 'register') console.log(JSON.stringify(await applyManifest(readJson(argv[1]), flag('update', false) === true), null, 2));
  else if (cmd === 'rollback') console.log(JSON.stringify(await rollback(argv[1]), null, 2));
  else if (cmd === 'engine') { const m = readJson(argv[1]); if (flag('name', false)) m.name = flag('name'); console.log(JSON.stringify(await registerEngine(m), null, 2)); }
  else if (cmd === 'model') { const r = await registerModel({ name: flag('name'), kind: flag('kind', 'chat'), path: flag('path'), base: flag('base'), remote: flag('remote'), engineId: flag('engine'), ctx: flag('ctx'), externalKey: flag('external-key') }); console.log(JSON.stringify(r, null, 2)); }
  else if (cmd === 'test') { const r = await testModel({ model: flag('model'), kind: flag('kind', 'chat'), text: flag('text'), layers: flag('layers'), extra: flag('temperature') !== undefined ? { temperature: Number(flag('temperature')) } : undefined }); console.log(JSON.stringify(r, null, 2)); }
  else if (cmd === 'integrate') console.log(JSON.stringify(await integrate(argv[1]), null, 2));
  else if (cmd === '--check') { const [schema, inst, sdk] = await Promise.all([call('GET', '/api/params/schema'), call('GET', '/api/instances'), call('GET', '/api/sdk')]); if (schema.schemaVersion !== '1.0' || !Array.isArray(inst.instances)) throw new Error('SDK self check failed'); const v = await call('POST', '/api/params/validate', { values: { temperature: 0.7 } }); if (!v.valid) throw new Error('validation self check failed'); console.log(JSON.stringify({ ok: true, schemaVersion: schema.schemaVersion, sdk: sdk.schemaVersion, params: schema.params.length, instances: inst.instances.length }, null, 2)); }
  else throw new Error('unknown command: ' + cmd + '\n' + usage());
} catch (e) { console.error('ERROR:', e.message || e); process.exit(1); }

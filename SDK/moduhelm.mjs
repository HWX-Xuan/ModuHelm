#!/usr/bin/env node
// ModuHelm Agent SDK CLI: complete discover / validate / register / update / rollback / model / test flow.
// Works against any local core with MODUHELM_HOME+MODUHELM_PORT (or MODUHELM_TOKEN/MODUHELM_BASE).
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
const argv = process.argv.slice(2), cmd = argv[0] || 'help';
const flag = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d; };
const home = process.env.MODUHELM_HOME || path.join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'ModuHelm');
const base = (process.env.MODUHELM_BASE || ('http://127.0.0.1:' + (process.env.MODUHELM_PORT || '17846'))).replace(/\/$/, '');
const PROTECTED_SMOKE_FIELDS = new Set(['model', 'kind', 'messages', 'session']);
function loopbackPort(rawBase) {
  let u;
  try { u = new URL(rawBase); } catch { throw new Error('Invalid MODUHELM_BASE URL'); }
  const host = u.hostname.toLowerCase();
  if (
    u.protocol !== 'http:' ||
    u.username ||
    u.password ||
    !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host) ||
    (u.pathname && u.pathname !== '/') ||
    u.search ||
    u.hash
  )
    throw new Error('MODUHELM_BASE must be a loopback HTTP origin (127.0.0.1 / localhost / [::1])');
  const port = Number(u.port);
  if (!u.port || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Explicit loopback port (1-65535) required for MODUHELM_BASE');
  return String(port);
}
async function management() {
  if (process.env.MODUHELM_TOKEN)
    throw new Error('Custom MODUHELM_TOKEN cannot acquire local management authority');
  const pipe = '\\\\.\\pipe\\ModuHelm-admin-' + loopbackPort(base);
  const key = (await fs.promises.readFile(pipe, 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid local management credential');
  return key;
}
function token() { return process.env.MODUHELM_TOKEN || fs.readFileSync(path.join(home, 'token'), 'utf8').trim(); }
async function call(method, uri, body, managed = false) {
  loopbackPort(base);
  const headers = { authorization: 'Bearer ' + token(), 'content-type': 'application/json' };
  if (managed) headers['x-moduhelm-management'] = await management();
  const r = await fetch(base + uri, { method, redirect:'error', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${uri} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isActive = j => ['queued', 'waiting', 'running'].includes(j.state);
const normalizeKind = kind => (kind === 'multimodal' ? 'chat' : (kind || 'chat'));
function validateSmokeExtra(extra) {
  if (extra === undefined || extra === null) return {};
  if (typeof extra !== 'object' || Array.isArray(extra))
    throw new Error('smoke.extra must be a plain object');
  const forbidden = Object.keys(extra).filter(k => PROTECTED_SMOKE_FIELDS.has(k));
  if (forbidden.length)
    throw new Error('smoke.extra cannot override core field(s): ' + forbidden.join(', '));
  return extra;
}
function assertJobDone(job, label) {
  if (!job || job.state !== 'done') {
    const detail = job?.error ? JSON.stringify(job.error) : JSON.stringify(job);
    throw new Error(`${label} ${job?.state || 'unknown'}: ${detail}`);
  }
  return job;
}
async function waitJob(id, ms = Number(flag('timeout', 180000))) {
  const t = Date.now(); let j;
  while (Date.now() - t < ms) { j = await call('GET', '/api/jobs/' + id); if (!isActive(j)) return j; await sleep(250); }
  throw new Error('job wait timeout ' + id + ' ' + JSON.stringify(j?.state));
}
async function waitJobDone(id, label, ms) {
  return assertJobDone(await waitJob(id, ms), label);
}
async function adapters() { return (await call('GET', '/api/adapters')).adapters || []; }
async function validateManifest(manifest) { return call('POST', '/api/adapters', { action: 'validate', adapter: manifest }, true); }
async function applyManifest(manifest, update = false) {
  const v = await validateManifest(manifest); if (!v.valid) throw new Error('manifest invalid: ' + JSON.stringify(v));
  await call('POST', '/api/adapters', { action: update ? 'update' : 'register', adapter: manifest }, true);
  return manifest;
}
async function rollback(id) { return call('POST', '/api/adapters', { action: 'rollback', id }, true); }
async function registerEngine(manifest) {
  const r = await call('POST', '/api/engines', { name: manifest.name || manifest.id, adapter: 'declarative', manifest }, true);
  return r.engine || r;
}
async function registerModel(opts) {
  const body = { name: opts.name || 'SDK model', kind: normalizeKind(opts.kind) };
  for (const k of ['path', 'base', 'remote', 'engineId', 'port', 'ctx', 'externalKey', 'revision']) if (opts[k] !== undefined && opts[k] !== true) body[k] = ['port', 'ctx'].includes(k) ? Number(opts[k]) : opts[k];
  const r = await call('POST', '/api/models', body, true); return r.model || r;
}
function conflict(type, rows) {
  const candidates=rows.map(({id,name,path,engineId,externalKey,revision,manifest})=>({id,name,path,engineId,externalKey,revision,manifestId:manifest?.id,version:manifest?.version}));
  throw Error(type+' identity conflict. Check candidates: '+JSON.stringify(candidates));
}
function canonical(p) {
  if (!p) return '';
  let full;
  try { full=fs.realpathSync.native(p) } catch { return Symbol('unresolved'); }
  return process.platform==='win32'?full.toLowerCase():full;
}
function matchingModel(rows,opts) {
  const expectedKind = normalizeKind(opts.kind);
  const candidates=rows.filter(m=>m.name===opts.name || (opts.externalKey && m.externalKey===opts.externalKey));
  if (!candidates.length) return;
  const exact=candidates.filter(m=>m.name===opts.name && normalizeKind(m.kind)===expectedKind &&
    (m.engineId||'')===(opts.engineId||'') && (m.externalKey||'')===(opts.externalKey||'') &&
    (m.revision??null)===(opts.revision??null) && (opts.path ?
      canonical(m.path)===canonical(opts.path) : opts.base && m.base===opts.base && m.remote===opts.remote));
  if (exact.length!==1) conflict('model',candidates);
  return exact[0];
}
function matchingEngine(rows,manifest) {
  const candidates=rows.filter(e=>e.name===(manifest.name||manifest.id) || (manifest.id && e.manifest?.id===manifest.id));
  if (!candidates.length) return;
  const exact=candidates.filter(e=>e.adapter==='declarative' && isDeepStrictEqual(e.manifest,manifest));
  if (exact.length!==1) conflict('engine',candidates);
  return exact[0];
}
async function ensureModel(opts) {
  const st=await call('GET','/api/state');
  if (opts.model) {
    const selected=st.models.find(m=>m.id===opts.model);
    if (!selected) throw Error('Unknown model ID');
    return selected;
  }
  const plan={...opts,name:opts.name||'SDK model'};
  if (opts.engine) {
    const candidates=st.engines.filter(e=>e.id===opts.engine||e.name===opts.engine);
    if (candidates.length!==1) conflict('engine',candidates);
    plan.engineId=candidates[0].id;
  }
  return matchingModel(st.models,plan) || registerModel(plan);
}
async function testModel(opts) {
  const safeExtra = validateSmokeExtra(opts.extra);
  const m = await ensureModel(opts);
  const row = (await call('GET', '/api/instances')).instances.find(i => i.id === m.id) || {};
  if (row.hosting !== 'connect' && flag('load', true) !== 'false' && flag('no-load', false) === false) {
    const r = await call('POST', '/api/instances', { id: m.id, action: 'load', options: { ...(opts.load || {}), layers: opts.layers !== undefined ? Number(opts.layers) : 0 } }, true);
    if (!r?.job?.id) throw new Error('load job missing id: ' + JSON.stringify(r));
    await waitJobDone(r.job.id, 'load job');
  }
  const text = opts.text || 'SDK integration smoke test';
  const j = await call('POST', '/api/jobs', {
    ...safeExtra,
    kind: normalizeKind(opts.kind || m.kind),
    model: m.id,
    session: 'sdk-smoke-' + Date.now(),
    messages: [{ role: 'user', content: text }],
  });
  const done = await waitJobDone(j.id, 'smoke test');
  return { model: m, instance: (await call('GET', '/api/instances')).instances.find(i => i.id === m.id), result: done.result, jobId: j.id };
}
async function integrate(pkgPath) {
  const pkg = readJson(pkgPath);
  const report = { steps: [] };
  const rawManifest = pkg.engine ? { ...pkg.engine, ...(pkg.adapter ? { id: pkg.adapter.id } : {}) } : pkg.adapter;
  if (!rawManifest) throw Error('package needs engine or adapter manifest');
  const manifest = rawManifest.kind === 'multimodal' ? { ...rawManifest, kind: 'chat' } : rawManifest;
  const adapterManifest = pkg.adapter && pkg.adapter.kind === 'multimodal' ? { ...pkg.adapter, kind: 'chat' } : pkg.adapter;
  if (pkg.smoke !== false) validateSmokeExtra(pkg.smoke?.extra);
  const state=await call('GET','/api/state');
  let eng=matchingEngine(state.engines||[],manifest);
  const plan={...pkg.model,name:pkg.model?.name||(manifest.name||manifest.id)+' model',kind:normalizeKind(pkg.model?.kind||manifest.kind),engineId:eng?.id};
  if (pkg.model?.engineId && pkg.model.engineId!==eng?.id) conflict('engine',eng?[eng]:[]);
  let model=matchingModel(state.models,plan);
  if (model && !eng) conflict('model',[model]);
  if (!model && !plan.path && !(plan.base && plan.remote))
    throw Error('package model plan requires path or base+remote');
  let adapterPlan = null;
  if (adapterManifest) {
    const old=(await adapters()).find(a=>a.id===adapterManifest.id);
    const {updatedAt,...previous}=old||{};
    const reuse=old && isDeepStrictEqual(previous,adapterManifest);
    if (!reuse) {
      const v = await validateManifest(adapterManifest);
      if (!v.valid) throw new Error('manifest invalid: ' + JSON.stringify(v));
    }
    adapterPlan = { old, reuse };
  }
  if (adapterManifest && adapterPlan) {
    if (!adapterPlan.reuse) await call('POST', '/api/adapters', { action: adapterPlan.old ? 'update' : 'register', adapter: adapterManifest }, true);
    report.steps.push({adapter:adapterManifest.id,action:adapterPlan.reuse?'reused':adapterPlan.old?'updated':'registered'});
  }
  if (!eng) eng=await registerEngine(manifest);
  report.steps.push({engine:eng.id,action:plan.engineId?'reused':'registered'});
  const action=model?'reused':'registered';
  model ||= await registerModel({...plan,engineId:eng.id});
  report.steps.push({model:model.id,action,engineId:eng.id,revision:model.revision});
  if (pkg.smoke !== false) {
    const t = await testModel({ model: model.id, kind: normalizeKind(model.kind || manifest.kind), text: pkg.smoke?.text || 'SDK integration smoke test', extra: pkg.smoke?.extra, layers: pkg.smoke?.layers });
    report.smoke = { jobId: t.jobId, result: t.result };
  }
  report.ok = true; return report;
}
function usage() {
  console.log(`ModuHelm SDK CLI\nUsage:\n  workbench <body.json>\n  capability_list | capability_<action> [body.json]\n  plugin_schema [topic.json] | plugin_validate|plugin_preview|plugin_propose <body.json>\n  discover\n  validate <adapter.json>\n  register <adapter.json> [--update]\n  rollback <adapterId>\n  engine <manifest.json> --name <name>\n  model --name <name> --path <file> --engine <id>   OR  --base <url> --remote <id>\n        [--external-key <key>]   (same key without id updates the existing model)\n  test --model <id> [--text ...] [--kind chat|asr|tts|design] [--no-load]\n  integrate <package.json>\n  version\nEnv: MODUHELM_HOME, MODUHELM_PORT, MODUHELM_BASE, MODUHELM_TOKEN`);
}
try {
  if (cmd === 'help' || flag('help', false)) usage();
  else if (cmd==='workbench'||cmd.startsWith('capability_') || ['plugin_schema','plugin_validate','plugin_preview','plugin_propose'].includes(cmd)) {
    if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(base) || process.env.MODUHELM_TOKEN)
      throw Error('Plugin authoring requires a local home and loopback Core. Custom tokens cannot acquire management authority.');
    process.env.MODUHELM_PORT=new URL(base).port;
    if (!process.env.MODUHELM_PORT) throw Error('Explicit non-default port required');
    const {default:bridge}=await import('../agent.cjs');
    console.log(JSON.stringify(await (cmd==='workbench'||cmd.startsWith('capability_')?bridge.capabilityAction:bridge.pluginAction)(cmd,argv[1]?readJson(argv[1]):{}),null,2));
  }
  else if (cmd === 'version' || cmd === '--version') console.log((await call('GET', '/api/sdk')).appVersion || (await call('GET', '/api/state')).version);
  else if (cmd === 'discover') { const [state, schema, ad, inst, sdk] = await Promise.all([call('GET', '/api/state'), call('GET', '/api/params/schema'), call('GET', '/api/adapters'), call('GET', '/api/instances'), call('GET', '/api/sdk')]); console.log(JSON.stringify({ state, schema, adapters: ad, instances: inst, sdk }, null, 2)); }
  else if (cmd === 'validate') console.log(JSON.stringify(await validateManifest(readJson(argv[1])), null, 2));
  else if (cmd === 'register') console.log(JSON.stringify(await applyManifest(readJson(argv[1]), flag('update', false) === true), null, 2));
  else if (cmd === 'rollback') console.log(JSON.stringify(await rollback(argv[1]), null, 2));
  else if (cmd === 'engine') { const m = readJson(argv[1]); if (flag('name', false)) m.name = flag('name'); console.log(JSON.stringify(await registerEngine(m), null, 2)); }
  else if (cmd === 'model') { const r = await registerModel({ name: flag('name'), kind: flag('kind', 'chat'), path: flag('path'), base: flag('base'), remote: flag('remote'), engineId: flag('engine'), ctx: flag('ctx'), externalKey: flag('external-key'), revision:flag('revision') }); console.log(JSON.stringify(r, null, 2)); }
  else if (cmd === 'test') { const r = await testModel({ model: flag('model'), kind: flag('kind', 'chat'), text: flag('text'), layers: flag('layers'), extra: flag('temperature') !== undefined ? { temperature: Number(flag('temperature')) } : undefined }); console.log(JSON.stringify(r, null, 2)); }
  else if (cmd === 'integrate') console.log(JSON.stringify(await integrate(argv[1]), null, 2));
  else if (cmd === '--check') { const [schema, inst, sdk] = await Promise.all([call('GET', '/api/params/schema'), call('GET', '/api/instances'), call('GET', '/api/sdk')]); if (schema.schemaVersion !== '1.0' || !Array.isArray(inst.instances)) throw new Error('SDK self check failed'); const v = await call('POST', '/api/params/validate', { values: { temperature: 0.7 } }); if (!v.valid) throw new Error('validation self check failed'); console.log(JSON.stringify({ ok: true, schemaVersion: schema.schemaVersion, sdk: sdk.schemaVersion, params: schema.params.length, instances: inst.instances.length }, null, 2)); }
  else throw new Error('unknown command: ' + cmd + '\n' + usage());
} catch (e) { console.error('ERROR:', e.message || e); process.exit(1); }

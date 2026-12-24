#!/usr/bin/env node
// Run: node agent-discovery.cjs --check
// Read-only SDK smoke check against a real local core (isolated home recommended).
const fs = require('node:fs');
const path = require('node:path');
const home = process.env.MODUHELM_HOME || path.join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'ModuHelm');
const base = (process.env.MODUHELM_BASE || 'http://127.0.0.1:17846').replace(/\/$/, '');
const token = process.env.MODUHELM_TOKEN || fs.readFileSync(path.join(home, 'token'), 'utf8').trim();
async function call(method, uri, body) {
  const r = await fetch(base + uri, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${uri} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
async function main() {
  const state = await call('GET', '/api/state');
  const schema = await call('GET', '/api/params/schema');
  const adapters = await call('GET', '/api/adapters');
  const instances = await call('GET', '/api/instances');
  const sdk = await call('GET', '/api/sdk');
  const check = process.argv.includes('--check');
  console.log(JSON.stringify({ app: state.version, schemaVersion: schema.schemaVersion, sdk: sdk.schemaVersion, params: schema.params.length, adapters: adapters.adapters.length, instances: instances.instances.length }, null, 2));
  if (check) {
    if (schema.schemaVersion !== '1.0') throw new Error('schemaVersion mismatch');
    if (!Array.isArray(instances.instances)) throw new Error('instances missing');
    if (!schema.params.some(p => p.key === 'max_tokens' && p.default === null)) throw new Error('max_tokens must be omitted by default');
    const v = await call('POST', '/api/params/validate', { values: { ctx: 4096, temperature: 0.7 } });
    if (!v.valid) throw new Error('valid sample rejected: ' + JSON.stringify(v));
    console.log('PASS: discovery, schema and validation on real API');
  }
}
main().catch(e => { console.error(e); process.exit(1); });

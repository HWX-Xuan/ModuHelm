// Real integration probe for Basalt max-context: reads the real-shaped config,
// applies 256K through ModuHelm's load path, backs up the original, reloads the
// hosted fixture, and verifies the 256K window enters the context budget.
const { start } = require('../helper.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
(async()=>{
const [port]=await require('../ports.cjs')(1);
await start(async ({ call, wait, dir, pause }) => {
  const fixture = path.resolve('tests/fixtures/hosted-json.cjs');
  const weights = path.join(dir, 'weights'); fs.mkdirSync(weights, { recursive: true });
  const modelPath = path.join(weights, 'qwen-basalt-fixture.basalt'); fs.writeFileSync(modelPath, 'basalt-fixture');
  const cfgPath = path.join(dir, 'basalt_config.json');
  const manifest = { id: 'basalt-fixture', name: 'Basalt Fixture', version: '1.0.0', kind: 'chat', hosting: 'hosted', protocol: 'http',
    command: [process.execPath, fixture, '--port', '{port}', '--config', cfgPath], parameters: [] };
  const eg = await call('/api/engines', { name: 'Basalt Fixture', adapter: 'declarative', manifest });
  const allocated = await call('/api/models',{name:'Port allocation',path:modelPath,kind:'chat',engineId:eg.engine.id});
  assert(Number(allocated.port) >= 18101);
  const model = await call('/api/models', { id:'preassigned-basalt', name: 'Basalt Fixture Model', path: modelPath, kind: 'chat', engineId: eg.engine.id });
  assert.equal(Number(model.port),port);
  const original = { version: 2, models: [{ model: model.path, alias: model.id, gpu: 0, kv: 'int8', 'max-context': 8192, vision: 'dynamic' }], server: { port } };
  fs.writeFileSync(cfgPath, JSON.stringify(original, null, 2) + '\n');
  let st = await call('/api/state'); let mm = st.models.find(x => x.id === model.id);
  assert.equal(mm.basaltContext, 8192, 'reads the real Basalt config, not a shadow default');
  assert.equal(mm.source, 'file');
  assert.equal(mm.contextWindowSource,'configured')
  assert.equal(mm.configuredContextWindow,8192)
  assert.equal(mm.activeContextWindow,null)
  const gguf = path.join(weights,'plain.gguf'); fs.writeFileSync(gguf,'test');
  const registered=await call('/api/models',{name:'GGUF fixture',path:gguf,kind:'chat'})
  const estimate=await call('/api/context/plan',{request:{kind:'chat',model:registered.id,ctx:32768,messages:[{role:'user',content:'test'}]}})
  assert.equal(estimate.capacity,32768);assert.equal(estimate.capacitySource,'load')
  // The UI load dialog's default must come from basaltContext; load goes through the real API with 256K.
  const lr = await call('/api/instances', { id: model.id, action: 'load', options: { ctx: 262144, timeout_s: 30, reserve: 0, policy: 'force' } });
  const lj = await wait(lr.job.id); assert.equal(lj.state, 'done', JSON.stringify(lj.error || {}));
  let doc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(doc.models[0]['max-context'], 262144, 'max-context written to the real key');
  assert.equal(doc.models[0].kv, 'int8'); assert.equal(doc.version, 2); assert.equal(doc.models[0].vision, 'dynamic');
  const bak = cfgPath + '.moduhelm.bak'; assert(fs.existsSync(bak)); assert.equal(JSON.parse(fs.readFileSync(bak, 'utf8')).models[0]['max-context'], 8192);
  st = await call('/api/state'); mm = st.models.find(x => x.id === model.id);
  await pause(350); st = await call('/api/state'); mm = st.models.find(x => x.id === model.id);
  assert.equal(mm.basaltContext, 262144); assert.equal(mm.online, true);
  assert.equal(mm.contextWindow, 262144, 'actual running window propagated');
  assert.equal(mm.activeOptions.ctx, 262144);
  assert.equal(mm.activeContextWindow,262144);assert.equal(mm.contextWindowSource,'active')
  assert.equal(lj.progress.stage,'已完成')
  const jr = await call('/api/jobs', { kind: 'chat', model: model.id, session: 'basalt-ctx-session', messages: [{ role: 'user', content: '你好' }], max_tokens: 32, policy: 'force' });
  const j = await wait(jr.id); assert.equal(j.state, 'done', JSON.stringify(j.error || {}));
  assert.equal(j.context.capacity, 262144, 'context budget consumes the actual 256K window');
  assert.equal(j.result.text, 'JSON夹具回复');
  // Invalid/out-of-range request is rejected; existing config is not modified and current instance continues.
  const bad = await call('/api/instances', { id: model.id, action: 'load', options: { ctx: 300000, timeout_s: 30, reserve: 0, policy: 'force' } });
  const bj = await wait(bad.job.id); assert.notEqual(bj.state, 'done');
  assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).models[0]['max-context'], 262144);
  const un = await call('/api/unload', { id: model.id }); assert.equal(un.ok, true);
  await pause(250);
  fs.writeFileSync(path.resolve('artifacts/v0.4.2/probe-basalt.json'), JSON.stringify({ model: model.id, original: 8192, applied: 262144, backup: path.basename(bak), contextCapacity: 262144, backedUpOriginal: true }, null, 2));
  console.log('PASS probe-basalt');
}, '--serve', dir => {
  // Registration assigns the first free port. Load a preassigned model so the test server uses a random port.
  const db = new (require('node:sqlite').DatabaseSync)(path.join(dir,'console.sqlite'));
  try {
    db.exec('CREATE TABLE records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id))');
    const m={id:'preassigned-basalt',source:'file',kind:'chat',port,custom:true};
    db.prepare('INSERT INTO records VALUES(?,?,?)').run('models',m.id,JSON.stringify(m));
  } finally { db.close(); }
  return {};
});
})();

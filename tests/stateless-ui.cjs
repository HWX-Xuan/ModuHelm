// v0.3.2: declarative protocol:"exec" models show "按需运行" in the model dock,
// have no meaningless load/unload button, and can send a chat request directly.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
start(async ({ base, call, token, dir }) => {
  const weights = path.join(dir, 'weights'); fs.mkdirSync(weights, { recursive: true });
  const dummy = path.join(weights, 'stateless.bin'); fs.writeFileSync(dummy, 'stateless-fixture');
  const manifest = { id: 'stateless-ui-exec', name: 'Stateless UI Exec', version: '1.0.0', kind: 'chat', hosting: 'partial', protocol: 'exec', command: [process.execPath, path.resolve('SDK/examples/echo-adapter.cjs')] };
  const ex = await call('/api/engines', { name: 'Stateless UI Engine', adapter: 'declarative', manifest });
  const model = await call('/api/models', { name: 'Stateless UI Model', path: dummy, kind: 'chat', engineId: ex.engine.id });
  const inst = (await call('/api/instances')).instances.find(i => i.id === model.id);
  assert.equal(inst.state, 'ready'); assert.equal(inst.stateless, true); assert.equal(inst.ready, true); assert.deepEqual(inst.actions, []);
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
  const sess = p.locator('.module.session').first();
  await sess.locator('.modelbtn').click(); await p.locator('.choice').filter({ hasText: 'Stateless UI Model' }).click();
  await sess.locator('.modelbtn:has-text("Stateless UI Model")').waitFor();
  const chip = sess.locator('.statelessChip'); await chip.waitFor(); assert.equal((await chip.innerText()).trim(), '按需运行');
  assert.equal(await chip.getAttribute('title'), '无状态适配器：每次请求启动一次，无需加载或卸载');
  assert.equal(await sess.locator('.row.pick button').filter({ hasText: '加载' }).count(), 0, 'stateless model has no load button');
  assert.equal(await sess.locator('.row.pick .dot.off').count(), 0, 'stateless model is not shown as offline');
  const draft = sess.locator('textarea'); await draft.fill('无状态聊天测试'); await draft.press('Enter');
  await p.waitForFunction(() => /\[exec adapter\]/.test(document.querySelector('.module.session .prose')?.textContent || ''), null, { timeout: 15000 });
  const jobs = await call('/api/jobs'); const j = jobs.find(j => j.input.session && j.state === 'done'); assert(j); assert.equal(j.state, 'done', JSON.stringify(j.error || {})); assert.match(j.result.text, /无状态聊天测试/); assert.equal(j.result.adapter.protocol, 'exec');
  assert.deepEqual(errs, []); console.log('PASS stateless-ui: exec model shows 按需运行, no load button/offline dot, and real composer chat succeeds without loading');
  await browser.close(); process.exit(0);
}).catch(e => { console.error(e); process.exit(1); });

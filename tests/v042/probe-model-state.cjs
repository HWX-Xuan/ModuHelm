// Real browser labels: click Load in the top toolbar, see "正在加载…" with a
// non-green dot, then immediately after completion see "已加载" + lit dot.
// Click Unload while delaying the real unload response to observe "正在卸载…".
const { start } = require('../helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
start(async ({ base, call, token, dir, pause }) => {
  const fixture = path.resolve('tests/v042/slow-fixture.cjs');
  const weights = path.join(dir, 'weights'); fs.mkdirSync(weights, { recursive: true });
  const modelPath = path.join(weights, 'slow-model.bin'); fs.writeFileSync(modelPath, 'slow-engine-fixture');
  const manifest = { id: 'slow-hosted-fixture', name: 'Slow Hosted Fixture', version: '1.0.0', kind: 'chat', hosting: 'hosted', protocol: 'http', command: [process.execPath, fixture, '--port', '{port}'], parameters: [] };
  const eg = await call('/api/engines', { name: 'Slow Hosted Fixture', adapter: 'declarative', manifest });
  const model = await call('/api/models', { name: 'Slow Model', path: modelPath, kind: 'chat', engineId: eg.engine.id });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(25000);
  try {
    await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
    const sess = p.locator('.module.session').first();
    await sess.locator('.paneltools .modelbtn').click(); await p.locator('.choice').filter({ hasText: 'Slow Model' }).click();
    await sess.locator('.paneltools .modelbtn').filter({ hasText: 'Slow Model' }).waitFor();
    await sess.locator('.paneltools [data-a^="load:"]').click();
    await p.locator('[data-a="proceed"]:visible').waitFor();
    await p.locator('[data-a="proceed"]:visible').click();
    const btn = sess.locator('.paneltools .modelbtn');
    await p.waitForFunction(() => document.querySelector('.module.session .paneltools .modelbtn .loadState')?.textContent.includes('正在加载'), null, { timeout: 15000 });
    let label = (await btn.locator('.loadState').innerText()).trim();
    let dotOff = await btn.locator('.dot').evaluate(e => e.classList.contains('off'));
    console.log('during load:', label, 'dotOff=' + dotOff); assert.ok(label.includes('正在加载')); assert.equal(dotOff, true, 'loading model dot must not look loaded/green');
    // wait for the load job to finish; our finished-job reconcile refreshes state immediately.
    for (let i = 0; i < 300; i++) { const jobs = await call('/api/jobs'); const j = jobs.find(x => x.input.model === model.id && x.input.kind === 'load'); if (j && j.state === 'done') break; await pause(200); if (i === 299) throw Error('load did not finish'); }
    await p.waitForFunction(() => { const b = document.querySelector('.module.session .paneltools .modelbtn'); return b?.title.includes('已加载') && !b.querySelector('.dot')?.classList.contains('off'); }, null, { timeout: 3000 });
    label = (await btn.locator('.loadState').innerText()).trim(); dotOff = await btn.locator('.dot').evaluate(e => e.classList.contains('off'));
    console.log('after load:', (await btn.getAttribute('title')), 'dotOff=' + dotOff);
    await p.screenshot({ path: path.resolve('artifacts/v0.4.2/model-state-loaded.png') });
    // Delay the unload HTTP response so the transient label is observable; it is still the real button+API.
    await p.route('**/api/unload', async route => { await pause(700); await route.continue(); });
    await sess.locator('.paneltools [data-a^="off:"]').click();
    await p.waitForFunction(() => document.querySelector('.module.session .paneltools .modelbtn .loadState')?.textContent.includes('正在卸载'), null, { timeout: 3000 });
    label = (await btn.locator('.loadState').innerText()).trim(); console.log('during unload:', label);
    await p.waitForFunction(() => { const b = document.querySelector('.module.session .paneltools .modelbtn'); return b?.title.includes('未加载') && b.querySelector('.dot')?.classList.contains('off'); }, null, { timeout: 15000 });
    assert.deepEqual(errs, []);
    fs.writeFileSync(path.resolve('artifacts/v0.4.2/probe-model-state.json'), JSON.stringify({ loadingLabelObserved: true, loadingDotOff: true, immediateLoadedLabel: true, unloadingLabelObserved: true }, null, 2));
    console.log('PASS probe-model-state');
  } finally { await ctx.close(); await browser.close(); }
});

// RC2 E supplemental: 100%/90% scale (deviceScaleFactor) rapid open/minimize/restore/close has no residue.
const { start } = require('./helper.cjs'); const { chromium } = require('playwright'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.2.3/rc2'); fs.mkdirSync(ART, { recursive: true });
;(async () => { await start(async ({ base, token, pause }) => {
  const browser = await chromium.launch(); const results = []; const allErrs = [];
  for (const [label, scale] of [['dpr1-100', 1], ['dpr0.9-90', 0.9]]) {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: scale }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.setDefaultTimeout(8000);
    await p.goto(base + '/#' + token); await p.waitForSelector('.module.session'); const click = (a) => p.locator('[data-a="' + a + '"]:visible').first().click();
    await click('settings'); const sw = p.locator('.win7[data-kind="settings"]'); await sw.waitFor(); assert.equal(await sw.evaluate((e) => e.classList.contains('rc2In')), true, label + ' enters rc2In'); await pause(230); const rect = await sw.boundingBox(); const dpr = await p.evaluate(() => devicePixelRatio); assert.ok(Math.abs(dpr - scale) < 0.02, label + ' dpr=' + dpr);
    // Minimize then restore before the 140ms ghost finishes: real window state remains authoritative, one short ghost only.
    await sw.locator('[data-a="winMin"]').click(); assert.equal(await sw.evaluate((e) => e.hidden), true, label + ' hidden immediately'); const g = p.locator('.rc2Ghost'); assert.equal(await g.count(), 1, label + ' one ghost'); const gr = await g.boundingBox(); const cx = (r) => r.x + r.width / 2, cy = (r) => r.y + r.height / 2; assert.ok(Math.abs(cx(gr) - cx(rect)) < 8 && Math.abs(cy(gr) - cy(rect)) < 12 && Math.abs(gr.width - rect.width) < 24 && Math.abs(gr.height - rect.height) < 24, label + ' ghost near original rect (mid-animation scale allowed) ' + JSON.stringify({ rect, gr }));
    await click('restore7:settings'); assert.equal(await sw.evaluate((e) => e.hidden), false, label + ' restored'); await pause(340); assert.equal(await p.locator('.rc2Ghost').count(), 0, label + ' ghost cleaned'); assert.equal(await p.locator('.win7[data-kind="settings"]').count(), 1, label + ' one window after rapid restore');
    // Repeated rapid minimize/restore pairs; no duplicate windows or stuck ghosts.
    for (let i = 0; i < 5; i++) { await sw.locator('[data-a="winMin"]').click(); await pause(22); await click('restore7:settings'); await pause(30) }
    await pause(360); assert.equal(await p.locator('.rc2Ghost').count(), 0, label + ' no stuck ghosts'); assert.equal(await p.locator('.win7[data-kind="settings"]').count(), 1, label + ' no duplicate settings'); assert.equal(await sw.evaluate((e) => e.hidden), false);
    await sw.locator('[data-a="winX"]').click(); await pause(120); assert.equal(await p.locator('.win7[data-kind="settings"]').count(), 0, label + ' real window removed immediately on close'); await pause(250); assert.equal(await p.locator('.rc2Ghost').count(), 0, label + ' close ghost cleaned');
    assert.deepEqual(errs, []); allErrs.push(...errs); results.push({ label, scale, dpr, animation: await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--x')), checks: 'passed' }); await ctx.close();
  }
  fs.writeFileSync(path.join(ART, 'rc2-e-scale-report.json'), JSON.stringify({ results, errors: allErrs }, null, 2)); console.log('PASS RC2 E scale: deviceScaleFactor 1/0.9 rapid minimize/restore/close keep one real window, ghost rect matches, no stuck animations/errors'); await browser.close();
}) })().catch((e) => { console.error(e); process.exit(1) })

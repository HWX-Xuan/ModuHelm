// Real browser: WYSIWYG editor grows with long multi-line content, caps near
// one third of the viewport and scrolls, then shrinks after content is removed.
const { start } = require('../helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
start(async ({ base, token, pause }) => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(15000);
  try {
    await p.goto(base + '/#' + token); await p.waitForSelector('.module.session #draft');
    const draft = p.locator('.module.session #draft').first();
    const metric = async () => draft.evaluate(e => ({ h: e.getBoundingClientRect().height, sh: e.scrollHeight, ch: e.clientHeight }));
    await draft.fill('短文本'); await pause(120); const short1 = await metric();
    await draft.fill(Array.from({ length: 70 }, (_, i) => '长文本自动增高测试 ' + i).join('\n')); await pause(250); const long = await metric();
    await draft.fill('短文本'); await pause(200); const short2 = await metric();
    console.log('metrics', { short1, long, short2 });
    assert.ok(long.h > short1.h + 20, 'multi-line content grows the editor');
    assert.ok(long.h <= 940 / 3 + 24, 'editor height stays around 1/3 viewport cap: ' + long.h);
    assert.ok(long.sh > long.ch, 'overflow content scrolls inside the editor');
    assert.ok(Math.abs(short2.h - short1.h) <= 6, 'deleting content returns to the short height');
    assert.deepEqual(errs, []);
    fs.writeFileSync(path.resolve('artifacts/v0.4.2/probe-autogrow.json'), JSON.stringify({ short1, long, short2 }, null, 2));
    console.log('PASS probe-autogrow');
  } finally { await ctx.close(); await browser.close(); }
});

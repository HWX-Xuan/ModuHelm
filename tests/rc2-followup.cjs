// RC2 follow-up: single entry animation for settings, pin-to-taskbar + right-click close, child titlebar controls.
const { start } = require('./helper.cjs'); const { chromium } = require('playwright'); const assert = require('node:assert/strict');
;(async () => { await start(async ({ base, token, pause }) => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.setDefaultTimeout(8000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
  // Single modal entrance animation: only rc2WinIn, old open4 must not run on win7.
  await p.locator('#foot [data-a="settings"]').click(); const sw = p.locator('.win7[data-win="settings"]'); await sw.waitFor(); const anim = await sw.evaluate((e) => ({ name: getComputedStyle(e).animationName, dur: getComputedStyle(e).animationDuration })); assert.equal(anim.name, 'rc2WinIn', 'single win7 animation ' + JSON.stringify(anim)); await pause(220);
  // Right-click settings titlebar -> menu -> close window; right-click footer launcher -> pin -> appears in taskbar.
  await sw.locator('.titlebar h2').click({ button: 'right' }); await p.locator('#layer [data-a="pinWin:settings"]').waitFor(); await p.keyboard.press('Escape'); await pause(80);
  await p.locator('#foot [data-a="settings"]').click({ button: 'right' }); await p.locator('#layer [data-a="pinWin:settings"]').click(); const pin = p.locator('#pins7 [data-a="pinOpen:settings"]'); await pin.waitFor(); assert.ok(!(await pin.evaluate((e) => e.classList.contains('pinnedGray'))), 'pinned open not gray');
  await sw.locator('[data-a="winX"]').click(); await pause(180); assert.equal(await p.locator('.win7[data-win="settings"]').count(), 0, 'closed'); assert.ok(await pin.evaluate((e) => e.classList.contains('pinnedGray')), 'pinned closed becomes gray'); await pin.click(); const sw2 = p.locator('.win7[data-win="settings"]'); await sw2.waitFor(); assert.equal(await pin.evaluate((e) => e.classList.contains('pinnedGray')), false, 'reopened active'); await pause(200);
  assert.deepEqual(errs, []); console.log('PASS RC2 follow-up: settings uses only rc2WinIn; right-click menu; pin to taskbar grays on close and reopens on click'); await browser.close();
}) })().catch((e) => { console.error(e); process.exit(1) })

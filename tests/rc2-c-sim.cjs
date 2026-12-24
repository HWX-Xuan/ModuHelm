// RC2 C frontend simulation: two Chromium pages in one origin emulate the main WebView and a native
// child WebView (window.moduHelmNative=true, child query). Real Tauri window creation still needs desktop QA.
const { start } = require('./helper.cjs'); const { chromium } = require('playwright'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.2.3/rc2'); fs.mkdirSync(ART, { recursive: true });
;(async () => { await start(async ({ base, token, pause, call }) => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 1 }); await ctx.addInitScript(() => { window.moduHelmNative = true; window.__hashAtStart = location.hash; const r = location.hash.slice(1), i = r.indexOf('?'); window.__hashProbe = { r, i, t: i >= 0 ? r.slice(0, i) : r } });
  const main = await ctx.newPage(); const errs = []; main.on('pageerror', (e) => errs.push('main: ' + e)); main.setDefaultTimeout(8000); await main.goto(base + '/#' + token); await main.waitForSelector('.module.session');
  const sid = await main.locator('.module.session').first().getAttribute('data-panel');
  const child = await ctx.newPage(); child.on('pageerror', (e) => errs.push('child: ' + e)); child.setDefaultTimeout(8000);
  if (process.env.C_DEBUG) { console.log('EXPECT', JSON.stringify(token), token.length); child.on('request', (r) => { if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().split('/api/')[1]?.slice(0, 24), JSON.stringify(r.headers().authorization || ''), r.headers().origin || '') }); child.on('response', async (r) => { if (!r.ok()) console.log('BADRESP', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 160)) }) }
  await child.goto(base + '/#' + token + '?child=' + sid + '&label=child_' + sid);
  try { await child.waitForSelector('#childhost .module.session[data-panel="' + sid + '"]') } catch (e) { console.log('ERRS', errs); console.log('HASH', await child.evaluate(() => ({ hash: location.hash, start: window.__hashAtStart, probe: window.__hashProbe, native: window.moduHelmNative, body: document.body.className, text: document.body.innerText.slice(0, 300) }))); await child.screenshot({ path: path.join(ART, 'rc2-c-child-failed.png') }); throw e }
  assert.equal(await child.evaluate(() => document.body.classList.contains('nativeChildMode')), true, 'child mode class');
  assert.equal(await child.locator('#app').evaluate((e) => getComputedStyle(e).display), 'none', 'main chrome hidden in child');
  assert.equal(await child.locator('#childhost .module.session').count(), 1, 'only target panel mounted in child host');
  const box = await child.locator('#childhost .module.session').boundingBox(); const vp = child.viewportSize(); assert.ok(box.x <= 1 && box.width >= vp.width - 2 && box.y + box.height >= vp.height - 2, 'target panel fills child host: ' + JSON.stringify({ box, vp }));
  await child.screenshot({ path: path.join(ART, 'rc2-c-child.png') });
  // main -> child live draft sync (BroadcastChannel; no reload)
  await main.locator('textarea#draft').fill('主窗草稿-sync-A'); await main.waitForTimeout(300);
  await child.waitForFunction(() => document.querySelector('textarea#draft')?.value === '主窗草稿-sync-A', null, { timeout: 4000 }); assert.equal(await child.locator('textarea#draft').inputValue(), '主窗草稿-sync-A', 'main draft reaches child live');
  // child -> main live draft sync and layout fields of main are not overwritten by stale child state
  const before = await main.evaluate(() => { const r = document.querySelector('.module.session').getBoundingClientRect(); return Math.round(r.width); });
  await child.locator('textarea#draft').fill('子窗草稿-sync-B'); await child.waitForTimeout(300);
  await main.waitForFunction(() => document.querySelector('textarea#draft')?.value === '子窗草稿-sync-B', null, { timeout: 4000 }); assert.equal(await main.locator('textarea#draft').inputValue(), '子窗草稿-sync-B', 'child draft reaches main live');
  const after = await main.evaluate(() => { const r = document.querySelector('.module.session').getBoundingClientRect(); return Math.round(r.width); }); assert.ok(Math.abs(after - before) <= 2, 'main layout unaffected by child broadcast');
  assert.deepEqual(errs, []); fs.writeFileSync(path.join(ART, 'rc2-c-sim-report.json'), JSON.stringify({ simulated: true, session: sid, box, viewport: vp, draftMainToChild: true, draftChildToMain: true, mainWidthBefore: before, mainWidthAfter: after, errors: errs }, null, 2));
  console.log('PASS RC2 C simulation (Chromium two pages): native child host renders target full-window and drafts sync live both ways without layout clobber'); await browser.close();
}) })().catch((e) => { console.error(e); process.exit(1) })

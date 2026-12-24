// RC2 C native Release smoke via WebView2 CDP: real button pop-out -> real Tauri child WebView -> real re-dock.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-rc2cnative-')), PORT = 19140 + Math.floor(Math.random() * 400), DBG = 19400 + Math.floor(Math.random() * 400), base = 'http://127.0.0.1:' + PORT, exe = path.resolve(process.env.BIN || 'target/release/moduhelm.exe');
(async () => { let browser, proc, page; const ev = []; try {
  proc = cp.spawn(exe, [], { env: { ...process.env, MODUHELM_HOME: ROOT, MODUHELM_PORT: String(PORT), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DBG} --remote-allow-origins=*` }, windowsHide: false });
  let token; for (let i = 0; i < 200 && !(token = fs.existsSync(path.join(ROOT, 'token')) && fs.readFileSync(path.join(ROOT, 'token'), 'utf8')); i++) await pause(100);
  assert.ok(token, 'token created'); for (let i = 0; i < 200; i++) { try { const r = await fetch(`http://127.0.0.1:${DBG}/json/version`); if (r.ok) break } catch {} await pause(100) }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${DBG}`); await pause(800);
  const ctx = browser.contexts()[0]; page = ctx.pages().find((p) => p.url().includes(String(PORT))) || await ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null) || ctx.pages()[0];
  console.log('pages', ctx.pages().map((p) => p.url().slice(0, 120))); await page.waitForSelector('.module.session', { timeout: 15000 });
  const native = await page.evaluate(() => ({ flag: window.moduHelmNative, w: innerWidth, h: innerHeight })); console.log('native', native); assert.equal(native.flag, true, 'real Tauri main window flag');
  await pause(800);
  // Pick the parameters panel's real tab/panel more menu and click the actual "移到独立窗口" button.
  const more = page.locator('.panelbuttons [data-a="moreHeader"]').first(); await more.click(); await pause(150);
  console.log('menu count', await page.locator('[data-a="panel:out"]:visible').count()); await page.locator('[data-a="panel:out"]:visible').first().click();
  let child; for (let i = 0; i < 80 && !child; i++) { await pause(150); child = ctx.pages().find((p) => p !== page && p.url().includes('child=')) }
  assert.ok(child, 'real child WebView page appeared: ' + JSON.stringify(ctx.pages().map((p) => p.url()))); await child.waitForSelector('#childpanel #library', { timeout: 10000 });
  const info = await child.evaluate(() => ({ url: location.href.replace(/token=[^&]+/, 'token=…'), flag: window.moduHelmNative, bodyChild: document.body.classList.contains('nativeChildMode'), host: !!document.querySelector('#childhost'), appDisplay: getComputedStyle(document.querySelector('#app')).display, panelW: document.querySelector('#childpanel #library').getBoundingClientRect().width, innerW: innerWidth })); console.log('child', info); ev.push({ phase: 'opened', ...info });
  assert.ok(info.bodyChild && info.host && info.appDisplay === 'none', 'child host shown full-window'); assert.ok(info.panelW >= info.innerW * 0.9, 'target library fills child viewport');
  const parentPlace = await page.evaluate(() => ({ nativeOut: document.querySelectorAll('.nativeOut').length, libHidden: [...document.querySelectorAll('#library')].every((e) => e.style.display === 'none') })); console.log('parent', parentPlace); assert.equal(parentPlace.nativeOut, 1); assert.equal(parentPlace.libHidden, true);
  const childTitle = await child.title(); console.log('childTitle', childTitle);
  // With the library child still open, open the session params panel and pop it too via real clicks.
  await page.locator('[data-a="right"]:visible').first().click(); const params = page.locator('.module.params'); await params.waitFor({ timeout: 8000 }); await pause(300);
  await page.locator('.panelbuttons [data-a="moreHeader"]').last().click(); await pause(150); await page.locator('[data-a="panel:out"]:visible').first().click();
  let child2; for (let i = 0; i < 80 && !child2; i++) { await pause(150); child2 = ctx.pages().find((p) => p !== page && p !== child && p.url().includes('child=')) }
  assert.ok(child2, 'second real child WebView appeared: ' + JSON.stringify(ctx.pages().map((p) => p.url()))); await child2.waitForSelector('#childpanel .module.params', { timeout: 10000 });
  const info2 = await child2.evaluate(() => ({ bodyChild: document.body.classList.contains('nativeChildMode'), paramsW: document.querySelector('#childpanel .module.params').getBoundingClientRect().width, innerW: innerWidth, title: document.title })); console.log('child2', info2); ev.push({ phase: 'opened-params', ...info2 }); assert.ok(info2.bodyChild && info2.paramsW >= info2.innerW * 0.9, 'params child fills viewport');
  const two = await page.evaluate(() => ({ nativeOut: document.querySelectorAll('.nativeOut').length, w: innerWidth })); console.log('two children placeholders', two); assert.equal(two.nativeOut, 2); assert.equal(two.w, native.w, 'opening two children keeps main width');
  // Re-dock params child, then library child, each via its own real button.
  await child2.locator('[data-a^="back:"]').first().click(); for (let i = 0; i < 60 && ctx.pages().includes(child2); i++) await pause(150); assert.ok(!ctx.pages().includes(child2), 'params child closed'); await pause(400);
  const one = await page.evaluate(() => ({ nativeOut: document.querySelectorAll('.nativeOut').length, paramsVisible: [...document.querySelectorAll('.module.params')].some((e) => e.offsetParent !== null && e.style.display !== 'none') })); console.log('after params redock', one); ev.push({ phase: 'redocked-params', ...one }); assert.equal(one.nativeOut, 1); assert.equal(one.paramsVisible, true);
  await child.locator('[data-a^="back:"]').first().click(); for (let i = 0; i < 60 && ctx.pages().some((p) => p !== page && p.url().includes('child=')); i++) await pause(150);
  assert.ok(!ctx.pages().some((p) => p !== page && p.url().includes('child=')), 'library child closed after re-dock'); await pause(500);
  const back = await page.evaluate(() => ({ nativeOut: document.querySelectorAll('.nativeOut').length, libVisible: [...document.querySelectorAll('#library')].some((e) => e.offsetParent !== null && e.style.display !== 'none'), w: innerWidth })); console.log('redocked', back); ev.push({ phase: 'redocked-all', ...back }); assert.equal(back.nativeOut, 0); assert.equal(back.libVisible, true); assert.equal(back.w, native.w, 'parent width preserved');
  fs.writeFileSync(path.resolve('artifacts/v0.2.3/rc2/rc2-c-native-report.json'), JSON.stringify(ev, null, 2)); console.log('PASS RC2 C native Release: two real pop-outs (library + params) concurrently full-window child WebViews; real 重新停靠 closed each and restored parent');
} catch (e) { try { if (page) await page.screenshot({ path: path.resolve('artifacts/v0.2.3/rc2/rc2-c-native-fail.png') }) } catch {} console.error(e); process.exitCode = 1 } finally { try { const t = fs.readFileSync(path.join(ROOT, 'token'), 'utf8'); await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }) } catch {} try { await browser?.close() } catch {} try { proc.kill() } catch {} }
})();

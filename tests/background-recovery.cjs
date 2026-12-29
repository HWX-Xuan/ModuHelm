// v0.3.2 follow-up: attached GUI must survive an unexpectedly lost background core.
// Real WebView2 CDP: --serve core + attached GUI with a running job and a native child
// window -> force-kill core -> viewer restarts headless core on the same home/port,
// reloads main + child windows, marks the running job interrupted, and is fully usable
// again. A graceful /api/exit closes the viewer instead of respawning the core.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const http = require('node:http'); const { chromium } = require('playwright');
const pause = ms => new Promise(r => setTimeout(r, ms));
const ART = path.resolve('artifacts/v0.3.2'); fs.mkdirSync(ART, { recursive: true });
let slowSeen; const slowHit = new Promise(r => { slowSeen = r; });
let requests = 0;
const mock = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'recover' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
    let input = {}; try { input = JSON.parse(raw); } catch {}
    const last = input.messages?.[input.messages.length - 1]?.content || '';
    if (String(last).includes('慢任务')) {
      slowSeen();
      const timer = setTimeout(() => { if (!res.writableEnded && !res.destroyed) res.end(); }, 20000); timer.unref();
      return;
    }
    requests++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '恢复后回复成功' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
(async () => {
  let browser, core, gui, fresh, root, base = '', token = ''; let exitPromise;
  try {
    await new Promise(r => mock.listen(0, '127.0.0.1', r));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-recover-'));
    const [PORT, DBG] = await require('./ports.cjs')(2); base = 'http://127.0.0.1:' + PORT;
    const exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe');
    core = cp.spawn(exe, ['--serve'], { env: { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT) }, windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 150 && !(token = fs.existsSync(path.join(root, 'token')) && fs.readFileSync(path.join(root, 'token'), 'utf8').trim()); i++) await pause(100); assert(token, 'headless core token created');
    const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(JSON.stringify(j)); return j; };
    const model = await call('POST', '/api/models', { name: '恢复测试模型', base: 'http://127.0.0.1:' + mock.address().port + '/v1', remote: 'recover' });
    const slow = await call('POST', '/api/jobs', { kind: 'chat', model: model.id, session: 'slow-session', title: '慢任务会话', messages: [{ role: 'user', content: '慢任务' }] });
    await Promise.race([slowHit, pause(6000).then(() => { throw Error('slow job never reached mock'); })]);
    const before = await call('GET', '/api/jobs/' + slow.id); assert.equal(before.state, 'running');
    // Attach a real desktop GUI to the background core.
    gui = cp.spawn(exe, [], { env: { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DBG} --remote-allow-origins=*` }, windowsHide: false, stdio: 'ignore' });
    let cdp = false; for (let i = 0; i < 200; i++) { try { const r = await fetch(`http://127.0.0.1:${DBG}/json/version`); if (r.ok) { cdp = true; break; } } catch {} await pause(100) } assert(cdp, 'attached WebView2 CDP up');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${DBG}`); await pause(700);
    const ctx = browser.contexts()[0]; const findPage = async (needle, timeout = 12000) => { const t = Date.now(); while (Date.now() - t < timeout) { for (const p of ctx.pages()) { try { if (await p.evaluate(n => (document.body?.innerText || '').includes(n), needle)) return p; } catch {} } await pause(200); } return null; };
    const findChild = async (timeout = 12000) => { const t = Date.now(); while (Date.now() - t < timeout) { for (const p of ctx.pages()) { try { if (await p.evaluate(() => !!document.querySelector('#childpanel'))) return p; } catch {} } await pause(200); } return null; };
    let page = await findPage('恢复测试模型'); assert(page, 'attached GUI shows main page and model'); await page.waitForSelector('.module.session');
    await page.evaluate(async tk => { const r = await fetch('/api/window', { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'openChild', panel: 'library' }) }); return r.status; }, token);
    let child = await findChild(); assert(child, 'native child window open before crash');
    const verifyManagement = async p => {
      const status = await p.evaluate(async () => {
        const key = await Promise.race([window.__mhAdmin, new Promise(resolve=>setTimeout(()=>resolve(''),3000))])
        if(!key || JSON.stringify(localStorage).includes(key) || JSON.stringify(sessionStorage).includes(key)) return -1
        return (await fetch('/api/harness/config', {method:'POST',headers:{authorization:'Bearer '+sessionStorage.getItem('token'),'X-ModuHelm-Management':key},body:JSON.stringify({session:'recovery-proof',permission:{mode:'read'}})})).status
      })
      assert.equal(status,200,'memory-only authorization available after page load')
    }
    await verifyManagement(page);await verifyManagement(child)
    const oldCorePid = core.pid;
    // Unexpected disappearance of the background core (Agent killed/crashed).
    core.kill(); await new Promise(r => core.once('exit', r));
    const t0 = Date.now(); let status = null;
    while (Date.now() - t0 < 20000) { try { status = await call('GET', '/api/status'); if (status && typeof status.revision === 'number') break; } catch {} await pause(250); }
    assert(status && typeof status.revision === 'number', 'viewer restarted a headless core');
    const log = fs.readFileSync(path.join(root, 'core-recovery.log'), 'utf8');
    assert.match(log, /background core lost; started replacement pid \d+/); assert(!log.includes('reload main failed'));
    // Main window is automatically reloaded; its boot calls /api/ready on the new core.
    // Wait for that fresh boot signal before reading the DOM (the old DOM exists until navigation starts).
    let uiReady = false; for (let i = 0; i < 80 && !uiReady; i++) { status = await call('GET', '/api/status'); uiReady = status.ui === true; if (!uiReady) await pause(250); }
    assert.equal(uiReady, true, 'frontend rebooted against recovered core');
    let mainReloaded = false; for (let i = 0; i < 40 && !mainReloaded; i++) { try { mainReloaded = await page.evaluate(() => !!document.querySelector('.module.session') && !!document.querySelector('.module.session #draft[contenteditable=true]')); } catch {} if (!mainReloaded) await pause(200); }
    assert(mainReloaded, 'main WebView reloaded after recovery');
    // Child WebView is navigated with its child/label query and restored too.
    let childReloaded = false; for (let i = 0; i < 80 && !childReloaded; i++) { try { childReloaded = await child.evaluate(() => !!document.querySelector('#childpanel') && document.body.innerText.includes('会话记录')); } catch {} if (!childReloaded) { const again = await findChild(1000); if (again) child = again; } if (!childReloaded) await pause(250); }
    assert(childReloaded, 'native child window reloaded and restored its panel');
    await verifyManagement(page);await verifyManagement(child)
    // Window controls still proxy correctly through the new core to the same viewer.
    const win = await page.evaluate(async tk => { const c = async b => { const r = await fetch('/api/window', { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; }; return { max: await c({ action: 'max' }), children: await c({ action: 'children' }) }; }, token);
    assert.equal(win.max.s, 200); assert.equal(win.max.b.ok, true); assert.equal(win.children.s, 200);
    // A job that was running when the core died is honestly marked interrupted by the restarted core.
    const sj = await call('GET', '/api/jobs/' + slow.id); assert.equal(sj.state, 'interrupted', JSON.stringify(sj));
    // The human can actually operate the recovered GUI: send a chat and receive a reply.
    const sess = page.locator('.module.session').first();
    if (!(await sess.locator('.modelbtn').innerText()).includes('恢复测试模型')) { await sess.locator('.modelbtn').click(); await page.locator('.choice').filter({ hasText: '恢复测试模型' }).click(); await sess.locator('.modelbtn:has-text("恢复测试模型")').waitFor(); }
    const draft = sess.locator('#draft[contenteditable=true]'); await draft.fill('恢复后的用户消息'); await draft.press('Enter');
    await page.waitForFunction(() => /恢复后回复成功/.test(document.body.innerText), null, { timeout: 15000 });
    assert(requests >= 1, 'recovered frontend sent a real chat request'); assert.equal(requests, 1, 'no duplicate requests during recovery chat');
    await page.screenshot({ path: path.join(ART, 'background-recovery.png') });
    // The loop is repeatable: kill the replacement core once more and recover again.
    const firstPid = Number(fs.readFileSync(path.join(root, 'core-recovery.log'), 'utf8').match(/started replacement pid (\d+)/)[1]);
    process.kill(firstPid);
    let secondUp = false; const t1 = Date.now();
    while (Date.now() - t1 < 20000) { try { const st2 = await call('GET', '/api/status'); const c2 = (fs.readFileSync(path.join(root, 'core-recovery.log'), 'utf8').match(/started replacement pid \d+/g) || []).length; if (st2 && typeof st2.revision === 'number' && c2 >= 2) { secondUp = true; break; } } catch {} await pause(250); }
    assert(secondUp, 'viewer restarts a second lost core');
    let ui2 = false; for (let i = 0; i < 80 && !ui2; i++) { try { ui2 = (await call('GET', '/api/status')).ui === true; } catch {} if (!ui2) await pause(250); }
    assert.equal(ui2, true, 'viewer rebooted again after the second recovery');
    let main2 = false; for (let i = 0; i < 40 && !main2; i++) { try { main2 = await page.evaluate(() => !!document.querySelector('.module.session #draft[contenteditable=true]')); } catch {} if (!main2) await pause(200); }
    assert(main2, 'main WebView usable after second recovery');
    // Graceful core exit: the viewer closes instead of treating it as a crash and respawning.
    exitPromise = new Promise(resolve => gui.once('exit', () => resolve(true)));
    const ex = await call('POST', '/api/exit', {}); assert.equal(ex.ok, true);
    const exited = await Promise.race([exitPromise, pause(8000).then(() => false)]); assert.equal(exited, true, 'viewer closes on graceful core exit');
    await pause(1200);
    let stillAlive = true; try { await fetch(base + '/api/status', { signal: AbortSignal.timeout(700) }); } catch { stillAlive = false; } assert.equal(stillAlive, false, 'graceful exit leaves no auto-respawned core');
    // A deliberate fresh start on the same home must clear the graceful marker and serve.
    fresh = cp.spawn(exe, ['--serve'], { env: { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT) }, windowsHide: true, stdio: 'ignore' });
    const freshExit = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('fresh core did not exit')), 5000); fresh.once('exit', () => { clearTimeout(timer); resolve(true); }); });
    let freshUp = false; for (let i = 0; i < 120 && !freshUp; i++) { try { const st3 = await call('GET', '/api/status'); freshUp = st3 && typeof st3.revision === 'number'; } catch {} if (!freshUp) await pause(100); }
    assert(freshUp, 'deliberate fresh core start after graceful exit serves normally');
    assert(!fs.existsSync(path.join(root, 'core.exiting')), 'fresh core cleared graceful-exit marker');
    await call('POST', '/api/exit', {}); await freshExit;
    console.log('PASS background-recovery: kill attached core -> viewer auto-restarts headless core on same home/port -> reloads main+child windows, /api/window works, running job marked interrupted, real composer chat works; graceful /api/exit closes viewer with no respawn');
    await browser.close(); browser = null; mock.close(); process.exit(0);
  } catch (e) { console.error(e); try { fs.writeFileSync(path.join(ART, 'background-recovery-fail.txt'), String(e.stack || e)); } catch {} process.exitCode = 1; }
  finally {
    // On failure the replacement headless core is owned by the viewer, not by `core`;
    // gracefully stop it (and its attached viewer) before killing test handles.
    try { if (base && token) await fetch(base + '/api/exit', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(1200) }); } catch {}
    await pause(600);
    try { await browser?.close(); } catch {} try { if (gui && gui.exitCode === null) gui.kill(); } catch {} try { if (core && core.exitCode === null) core.kill(); } catch {} try { if (fresh && fresh.exitCode === null) fresh.kill(); } catch {} try { mock.close(); } catch {} await pause(400); process.exit(process.exitCode || 0);
  }
})();

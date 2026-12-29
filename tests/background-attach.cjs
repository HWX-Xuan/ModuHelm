// v0.3.1 background core + double-click GUI attach via real WebView2 CDP; running job must survive.
// Also verifies attached-mode /api/window is proxied to the viewer process (drag/max/openChild/closeChild).
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict');
const http = require('node:http'); const { chromium } = require('playwright');
const pause = ms => new Promise(r => setTimeout(r, ms));
const ART = path.resolve('artifacts/v0.3.1'); fs.mkdirSync(ART, { recursive: true });
const mock = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'bg' }] }));
  if (req.url.endsWith('/chat/completions')) { let b = ''; req.on('data', c => b += c); req.on('end', async () => { await pause(1600); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '后台任务完成' } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 } }) + '\n\n'); res.end('data: [DONE]\n\n') }); return; }
  res.writeHead(404).end();
});
(async () => { let browser; let core, gui; let root;
  try {
    await new Promise(r => mock.listen(0, '127.0.0.1', r));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-bg-')); const [PORT, DBG] = await require('./ports.cjs')(2); const base = 'http://127.0.0.1:' + PORT, exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe');
    core = cp.spawn(exe, ['--serve'], { env: { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT) }, windowsHide: true, stdio: 'ignore' });
    let token; for (let i = 0; i < 150 && !(token = fs.existsSync(path.join(root, 'token')) && fs.readFileSync(path.join(root, 'token'), 'utf8').trim()); i++) await pause(100); assert(token, 'headless core token created');
    const call = async (m, p, body) => { const r = await fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(JSON.stringify(j)); return j; };
    const model = await call('POST', '/api/models', { name: '后台附着模型', base: 'http://127.0.0.1:' + mock.address().port + '/v1', remote: 'bg' });
    const job = await call('POST', '/api/jobs', { kind: 'chat', model: model.id, session: 'background-session', title: '后台任务会话', messages: [{ role: 'user', content: '不要中断我' }] });
    for (let i = 0; i < 40; i++) { const j = await call('GET', '/api/jobs/' + job.id); if (!['queued', 'running'].includes(j.state)) break; await pause(30) }
    // Launch normally: port is occupied by the core; app must attach its GUI to the same core instead of opening a second server or writing interrupted.
    gui = cp.spawn(exe, [], { env: { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DBG} --remote-allow-origins=*` }, windowsHide: false, stdio: 'ignore' });
    for (let i = 0; i < 200; i++) { try { const r = await fetch(`http://127.0.0.1:${DBG}/json/version`); if (r.ok) break } catch {} await pause(100) }
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${DBG}`); await pause(700);
    const ctx = browser.contexts()[0]; const page = ctx.pages().find(p => p.url().includes(String(PORT))) || ctx.pages()[0]; assert(page, 'attached GUI page exists');
    await page.waitForSelector('.module.session', { timeout: 15000 }); const native = await page.evaluate(() => ({ flag: window.moduHelmNative, title: document.title })); assert.equal(native.flag, true, 'real Tauri window attached');
    assert(!fs.existsSync(path.join(root, 'startup.log')) || !fs.readFileSync(path.join(root, 'startup.log'), 'utf8').includes('Address'), 'no second server bind error');
    let done; for (let i = 0; i < 120; i++) { done = await call('GET', '/api/jobs/' + job.id); if (!['queued', 'running', 'waiting'].includes(done.state)) break; await pause(100) }
    assert.equal(done.state, 'done', JSON.stringify(done.error)); assert.equal(done.result.text, '后台任务完成'); assert.equal(done.input.session, 'background-session'); assert.equal(done.id, job.id);
    const interrupted = (await call('GET', '/api/jobs')).filter(j => j.error?.message?.includes('interrupted')); assert.equal(interrupted.length, 0, 'no job marked interrupted by GUI attach');
    await page.locator('[data-a="record:background-session"]').first().click()
    await page.waitForFunction(() => /后台任务完成/.test(document.body.innerText), null, { timeout: 12000 });
    await page.screenshot({ path: path.join(ART, 'background-attach.png') });
    // Attached GUI window controls must reach the viewer process (not fail with 不在桌面应用中).
    const win = await page.evaluate(async tk => {
      const c = async b => { const r = await fetch('/api/window', { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
      const out = {};
      out.drag = await c({ action: 'drag' }); out.max = await c({ action: 'max' }); out.children = await c({ action: 'children' }); out.open = await c({ action: 'openChild', panel: 'library' });
      return out;
    }, token);
    assert.equal(win.drag.s, 200, 'proxied drag ok: ' + JSON.stringify(win.drag)); assert.equal(win.drag.b.ok, true);
    assert.equal(win.max.s, 200); assert.equal(win.max.b.ok, true);
    assert.equal(win.children.s, 200); assert.ok(Array.isArray(win.children.b.panels));
    assert.equal(win.open.s, 200, 'proxied openChild ok: ' + JSON.stringify(win.open)); assert.equal(win.open.b.label, 'child_library');
    let child = null; for (let i = 0; i < 50 && !child; i++) { await pause(200); for (const p2 of ctx.pages()) { try { if (await p2.evaluate(() => !!document.querySelector('#childpanel'))) { child = p2; break; } } catch {} } }
    assert.ok(child, 'real child window created by attached viewer'); await child.waitForSelector('#childpanel', { timeout: 10000 }); assert.match(await child.title(), /会话记录/);
    const closeRes = await page.evaluate(async (tk) => { const r = await fetch('/api/window', { method: 'POST', headers: { authorization: 'Bearer ' + tk, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'closeChild', label: 'child_library' }) }); return { s: r.status, b: await r.json().catch(() => ({})) }; }, token);
    assert.equal(closeRes.s, 200); assert.equal(closeRes.b.ok, true);
    let closed = false; for (let i = 0; i < 50 && !closed; i++) { await pause(100); try { closed = !(await child.evaluate(() => true)); } catch { closed = true; } } assert.ok(closed, 'child closed via proxied action');
    assert.equal(await page.evaluate(() => document.body.innerText.includes('不在桌面应用中')), false, 'no attach-mode window error');
  const st = await call('GET', '/api/state'); assert.equal(st.version, require('../tauri.conf.json').version);
    console.log('PASS background attach (native WebView2): --serve core job running → normal second launch attaches real GUI to same core/token, job completes, result visible in GUI, not interrupted; /api/window drag/max/openChild/closeChild work via viewer local control endpoint');
    try { await call('POST', '/api/exit', {}) } catch {}
  } catch (e) { console.error(e); process.exitCode = 1; try { if (root) fs.writeFileSync(path.join(ART, 'background-attach-fail.txt'), String(e.stack || e)); } catch {} }
  finally { try { await browser?.close() } catch {} try { gui?.kill() } catch {} try { core?.kill() } catch {} try { mock.close() } catch {} await pause(200); process.exit(process.exitCode || 0); }
})();

// v0.3.3: a second interactive launch must reveal + focus the existing viewer
// instead of opening another window/process. Real WebView2/CDP evidence for
// both normal desktop mode and an attached viewer over a background core.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process');
const assert = require('node:assert/strict'); const { chromium } = require('playwright');
const pause = ms => new Promise(r => setTimeout(r, ms));
const ART = path.resolve('artifacts/v0.3.3'); fs.mkdirSync(ART, { recursive: true });
const exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe');

async function waitFor(fn, timeout = 12000, step = 100, label = 'condition') {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= until) throw Error('timeout: ' + label);
    await pause(step);
  }
}
function exitWithin(child, ms) {
  if (child.exitCode !== null) return Promise.resolve({ code: child.exitCode });
  return Promise.race([
    new Promise(resolve => child.once('exit', code => resolve({ code }))),
    pause(ms).then(() => ({ timeout: true })),
  ]);
}
async function main() {
  let browser = null; let core = null; let gui = null; let second = null; let root = '';
  try {
    for (const attached of [false, true]) {
      const tag = attached ? 'attached' : 'normal';
      root = fs.mkdtempSync(path.join(os.tmpdir(), `moduhelm-single-${tag}-`));
      const PORT = 22500 + Math.floor(Math.random() * 800), DBG = 23500 + Math.floor(Math.random() * 800);
      const base = 'http://127.0.0.1:' + PORT;
      const env = { ...process.env, MODUHELM_HOME: root, MODUHELM_PORT: String(PORT) };
      let token = '';
      if (attached) {
        core = cp.spawn(exe, ['--serve'], { env, windowsHide: true, stdio: 'ignore' });
        await waitFor(() => fs.existsSync(path.join(root, 'token')), 12000, 100, tag + ' core token');
        token = fs.readFileSync(path.join(root, 'token'), 'utf8').trim();
      }
      const call = async (p, body) => {
        const r = await fetch(base + p, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(JSON.stringify(j)); return j;
      };
      gui = cp.spawn(exe, [], {
        env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${DBG} --remote-allow-origins=*` },
        windowsHide: false, stdio: 'ignore',
      });
      if (!token) {
        await waitFor(() => fs.existsSync(path.join(root, 'token')), 12000, 100, tag + ' GUI core token');
        token = fs.readFileSync(path.join(root, 'token'), 'utf8').trim();
      }
      await waitFor(async () => (await fetch(`http://127.0.0.1:${DBG}/json/version`)).ok, 20000, 150, tag + ' CDP');
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${DBG}`);
      const ctx = browser.contexts()[0];
      const page = await waitFor(async () => {
        for (const p of ctx.pages()) {
          try { if (await p.evaluate(() => !!document.querySelector('.module.session'))) return p; } catch {}
        }
        return null;
      }, 15000, 150, tag + ' main page');
      const viewer = await waitFor(() => {
        const f = path.join(root, 'viewer-window.json');
        if (!fs.existsSync(f)) return null;
        try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); if (v.endpoint && v.pid) return v; } catch {}
        return null;
      }, 12000, 100, tag + ' viewer registration');
      assert.equal(viewer.pid, gui.pid, tag + ': viewer is the first GUI process');
      const state = () => call('/api/window', { action: 'state' });
      const draft = '单实例草稿-' + tag + '-' + Date.now();
      const marker = 'marker-' + tag + '-' + Date.now();
      await page.locator('#draft').fill(draft);
      await page.evaluate(m => { window.__singleInstanceMarker = m; }, marker);
      await waitFor(async () => (await state()).visible === true, 5000, 100, tag + ' initial visible');

      // Simulate the tray state: the Tauri window exists but is hidden.
      await call('/api/window', { action: 'hide' });
      await waitFor(async () => (await state()).visible === false, 5000, 100, tag + ' hidden to tray');
      const beforeLaunch = Date.now();
      second = cp.spawn(exe, [], { env, windowsHide: false, stdio: 'ignore' });
      const result = await exitWithin(second, 7000);
      assert.equal(result.timeout, undefined, tag + ': second launch exits after handing off to the existing viewer');
      assert.equal(result.code, 0, tag + ': second launch exit code');
      assert.ok(Date.now() - beforeLaunch < 7000, tag + ': handoff is prompt');
      await waitFor(async () => { const s = await state(); return s.visible === true && s.minimized === false ? s : null; }, 6000, 100, tag + ' existing window visible + restored');
      // Windows normally grants SetForegroundWindow to a user-initiated relaunch
      // via AllowSetForegroundWindow. Automated runs may have another application
      // (the user's foreground app) locking focus, so poll briefly and record the
      // real OS foreground flag; never make a shared-desktop focus race a gate.
      const gotForeground = await waitFor(async () => (await state()).foreground === true, 2500, 150, tag + ' OS foreground').catch(() => false);
      const after = await state();
      if (gotForeground === true) {
        const docFocus = await page.evaluate(() => document.hasFocus());
        assert.ok(docFocus || after.focused, tag + ': foreground viewer received document focus');
      }
      console.log(`  ${tag}: activated state visible=${after.visible} minimized=${after.minimized} focused=${after.focused} foreground=${after.foreground} ${gotForeground ? '(OS foreground observed)' : '(OS foreground locked by another app)'} same pid ${after.pid}`);
      assert.equal(after.pid, gui.pid, tag + ': state still belongs to the original viewer');
      assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'viewer-window.json'), 'utf8')).pid, gui.pid, tag + ': viewer endpoint pid unchanged');
      assert.equal(await page.evaluate(() => window.__singleInstanceMarker), marker, tag + ': existing page was not reloaded or replaced');
      assert.equal(await page.locator('#draft').inputValue(), draft, tag + ': unsent draft survives activation');
      assert.equal(ctx.pages().filter(p => p.url().includes('127.0.0.1:' + PORT)).length, 1, tag + ': one main page in the existing viewer');
      await page.screenshot({ path: path.join(ART, `single-instance-${tag}-reactivated.png`) });

      // A second launch while the window is already visible is also a no-op that focuses it.
      second.kill(); // it already exited; harmless
      const third = cp.spawn(exe, [], { env, windowsHide: false, stdio: 'ignore' }); second = third;
      const thirdResult = await exitWithin(third, 7000);
      assert.equal(thirdResult.timeout, undefined, tag + ': relaunch while visible exits');
      assert.equal(thirdResult.code, 0, tag + ': relaunch while visible exit code');
      const still = await state(); assert.equal(still.pid, gui.pid, tag + ': no second viewer pid while visible');
      assert.equal(await page.locator('#draft').inputValue(), draft, tag + ': draft still intact after second handoff');
      console.log(`PASS single-instance (${tag}): hidden-to-tray second launch exits 0, original pid/window/page/draft reused, window revealed and unminimized`);

      // Close the test-owned viewer/core through the supported API, then wait for the process.
      try { await call('/api/exit', {}); } catch {}
      await exitWithin(gui, 5000);
      if (gui.exitCode === null) { try { cp.spawnSync('taskkill', ['/PID', String(gui.pid), '/T', '/F'], { windowsHide: true }); } catch {} }
      gui = null; if (core) { core.kill(); core = null; }
      await browser.close().catch(() => {}); browser = null;
      await pause(500);
    }
    console.log('PASS single-instance: normal desktop and attached-over-headless both reuse one viewer; no duplicate window or process; unsent draft preserved');
  } finally {
    try { second?.kill(); } catch {}
    try { if (gui) { gui.kill(); cp.spawnSync('taskkill', ['/PID', String(gui.pid), '/T', '/F'], { windowsHide: true }); } } catch {}
    try { core?.kill(); } catch {}
    try { await browser?.close(); } catch {}
  }
}
main().catch(e => { console.error(e); process.exit(1); });

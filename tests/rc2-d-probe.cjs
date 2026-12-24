// Diagnostic probe for RC2 D: record widths at each tool-toggle step. Not part of pass/fail suite.
const { start } = require('./helper.cjs'); const { chromium } = require('playwright'); const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.2.3/rc2'); fs.mkdirSync(ART, { recursive: true }); const tag = process.env.PROBE_TAG || 'before';
function mock(label) { const server = http.createServer((req, res) => { if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'mock' }] })) } let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: label } }] }) + '\n\n'); res.end('data: [DONE]\n\n') }) }); return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port }))) }
;(async () => { const A = await mock('A'), B = await mock('B'); try { await start(async ({ base, call, token }) => {
  const ma = await call('/api/models', { name: 'Probe A', base: `http://127.0.0.1:${A.port}/v1`, remote: 'mock' }); const mb = await call('/api/models', { name: 'Probe B', base: `http://127.0.0.1:${B.port}/v1`, remote: 'mock' });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1.5 }); const p = await ctx.newPage(); p.setDefaultTimeout(8000); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session'); const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const act = (a) => p.locator('[data-a="' + a + '"]:visible').first().click();
  const geo = (label) => p.evaluate((label) => { const row = [...document.querySelectorAll('.module.session,.module.params,.module.library')].map((el) => { const r = el.getBoundingClientRect(); const id = el.dataset.panel; const kind = el.classList.contains('session') ? 's' : el.classList.contains('params') ? 'p' : 'l'; return { id, k: kind, x: Math.round(r.x), w: Math.round(r.width) } }).sort((a, b) => a.x - b.x); return { label, viewport: innerWidth, row, total: row.reduce((s, x) => s + x.w, 0) } }, label);
  const dbg = []; const out = []; const snap = async (label) => { await pause(420); out.push(await geo(label)); if (process.env.PROBE_DEBUG) dbg.push({ label, ...(await p.evaluate(() => ({ why: window.__rc2d?.why(), intent: window.__rc2d?.intent(), state: window.__rc2d?.state() ? { items: window.__rc2d.state().items.map((i) => i.kind + ':' + Math.round(i.w) + ':' + i.id.slice(0, 8)), ratio: window.__rc2d.state().sess[0].w } : window.__rc2d?.state() }))) }); };
  const preset = async (n) => { await act('views'); await act('preset:' + n); await pause(450) };
  await preset(1); await snap('00-initial');
  const sess = () => p.locator('.module.session'); const [sA, sB] = await Promise.all([sess().nth(0).getAttribute('data-panel'), sess().nth(1).getAttribute('data-panel')]);
  const param = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="right"]'); const lib = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="lib"]');
  await param(sA).click(); await snap('01-paramsA'); await param(sB).click(); await snap('02-paramsAB');
  await lib(sA).click(); await snap('03-libA'); await lib(sB).click(); await snap('04-both-tools-all');
  // close one (B) record then both records
  await lib(sB).click(); await snap('05-close-libB'); await lib(sA).click(); await snap('06-close-both-libs');
  // close params A then B
  await param(sA).click(); await snap('07-close-paramA'); await param(sB).click(); await snap('08-back-3col');
  // reopen reverse order: params then records
  await param(sA).click(); await snap('09-reopen-paramA'); await param(sB).click(); await snap('10-reopen-params'); await lib(sA).click(); await snap('11-reopen-libA'); await lib(sB).click(); await snap('12-all-again');
  await lib(sB).click(); await snap('13-close-libB-again'); await lib(sA).click(); await snap('14-close-libs-again'); await param(sA).click(); await snap('15-close-paramA-again'); await param(sB).click(); await snap('16-back-3col-again');
  await preset(1); await snap('17-reset-initial');
  await param(sA).click(); await snap('18-paramsA-only'); await param(sB).click(); await snap('19-paramsAB-only'); await param(sB).click(); await snap('20-close-paramB'); await param(sA).click(); await snap('21-close-paramsA-back-initial');
  await param(sA).click(); await param(sB).click(); await pause(300); await p.setViewportSize({ width: 2000, height: 1125 }); await snap('22-params-resize-2000'); await p.setViewportSize({ width: 2560, height: 1440 }); await snap('23-params-resize-back-2560'); await param(sA).click(); await param(sB).click(); await snap('24-params-closed-after-resize');
  if (process.env.PROBE_DEBUG) fs.writeFileSync(path.join(ART, 'd-debug.json'), JSON.stringify(dbg, null, 2));
  fs.writeFileSync(path.join(ART, 'd-probe-' + tag + '.json'), JSON.stringify({ out, errors: errs }, null, 2)); console.log(JSON.stringify(out.map((o) => ({ step: o.label, widths: o.row.map((x) => x.k + ':' + x.w).join(' ') })), null, 1)); await browser.close();
}) } finally { A.server.close(); B.server.close() } })().catch((e) => { console.error(e); process.exit(1) })

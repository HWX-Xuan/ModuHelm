// v0.3.1 Phase 1 GUI: parameter center real interaction -> schema validation -> outgoing request override/context policy.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.3.1'); fs.mkdirSync(ART, { recursive: true });
let lastBody = null;
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'pc' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = ''; req.on('data', c => body += c); req.on('end', () => { lastBody = JSON.parse(body); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '参数中心验证回复' } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }) + '\n\n'); res.end('data: [DONE]\n\n') });
});
server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause }) => {
  const model = await call('/api/models', { name: '参数模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'pc' });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session'); const sess = p.locator('.module.session').first();
  await sess.locator('.modelbtn').click(); await p.locator('.choice').filter({ hasText: '参数模型' }).click(); await sess.locator('.modelbtn:has-text("参数模型")').waitFor();
  // Open session params (right utility button) then the shared-schema parameter center.
  await sess.locator('[data-a="right"]').click(); await p.locator('.module.params').waitFor();
  await p.locator('.module.params [data-a="paramCenter"]').first().click(); const win = p.locator('.win7[data-win="paramcenter"]'); await win.waitFor();
  const allText = await win.innerText(); assert.match(allText, /可控参数中心/); assert.match(allText, /已验证/); assert.match(allText, /引擎声明/); assert.match(allText, /需重载/); assert.match(allText, /默认/);
  // Search really filters the unified schema rows.
  await win.locator('#pcSearch').fill('temperature'); const visible = win.locator('.pcRow:visible'); assert.equal(await visible.count(), 1); assert.match(await visible.innerText(), /temperature/);
  await win.locator('#pcSearch').fill('');
  // Invalid value is rejected by the shared validator and keeps dialog open.
  await win.locator('[data-pc-key="temperature"]').fill('999'); await win.locator('[data-a="pcApply"]').click(); await p.waitForFunction(() => /校验失败/.test(document.querySelector('.win7[data-win="paramcenter"]')?.innerText || '')); assert.equal(await win.count(), 1);
  // Fix valid values and apply for this session.
  await win.locator('[data-pc-key="temperature"]').fill('0.3'); await win.locator('[data-pc-key="context_policy"]').selectOption('custom'); await win.locator('[data-pc-key="context_limit"]').fill('450'); await win.locator('[data-a="pcApply"]').click(); await win.waitFor({ state: 'detached' });
  const draft = sess.locator('#draft'); await draft.fill('参数中心请求'); await draft.press('Enter'); await p.waitForFunction(() => /参数中心验证回复/.test(document.querySelector('.module.session .prose')?.textContent || ''), null, { timeout: 15000 });
  const jobs = await call('/api/jobs'); const j = jobs.find(j => j.state === 'done' && j.input.session); assert(j); assert.equal(j.input.temperature, 0.3); assert.equal(j.input.max_tokens, undefined, 'still no implicit max_tokens default'); assert.equal(j.context.policy, 'custom'); assert.equal(j.context.capacity, 450); assert.equal(lastBody.temperature, 0.3); assert.equal(lastBody.max_tokens, undefined);
  // Settings/limits outside schema are rejected (API validation is the same source used by UI).
  const bad = await call('/api/params/validate', { values: { temperature: 999 } }); assert.equal(bad.valid, false);
  await p.screenshot({ path: path.join(ART, 'param-center-applied.png') }); assert.deepEqual(errs, []);
  console.log('PASS param center UI: searchable unified schema with provenance/reload badges, real validator rejects bad value, valid apply sets outgoing request + session context policy, no implicit max_tokens');
  await browser.close(); server.close(); process.exit(0);
}) } catch (e) { console.error(e); server.close(); process.exit(1) } });

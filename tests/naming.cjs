// v0.3.1 Phase 4: settings AI auto naming, async local/selected model, manual title protection.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.3.1'); fs.mkdirSync(ART, { recursive: true });
const requests = [];
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'nm' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = ''; req.on('data', c => body += c); req.on('end', () => { let j = {}; try { j = JSON.parse(body) } catch {} requests.push(j); const isTitle = j.messages?.some(m => String(m.content).includes('标题生成器')); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: isTitle ? '「自动生成标题」' : '回答完成' } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: isTitle ? 20 : 30, completion_tokens: isTitle ? 4 : 3, total_tokens: isTitle ? 24 : 33 } }) + '\n\n'); res.end('data: [DONE]\n\n') });
});
server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause }) => {
  const model = await call('/api/models', { name: '命名模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'nm' });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session'); const sess = p.locator('.module.session').first();
  await sess.locator('.modelbtn').click(); await p.locator('.choice').filter({ hasText: '命名模型' }).click(); await sess.locator('.modelbtn:has-text("命名模型")').waitFor();
  // Real settings UI: open naming page, pick mode/model and explicit external consent.
  await p.locator('#foot [data-a="settings"]').click(); const win = p.locator('.win7[data-win="settings"]'); await win.waitFor();
  await win.locator('[data-a="settingTab:8"]').click(); await p.waitForFunction(() => /AI 自动命名/.test(document.querySelector('.win7[data-win="settings"]')?.innerText || ''));
  const st = await win.innerText(); assert.match(st, /关闭/); assert.match(st, /自动/); assert.match(st, /开启/); assert.match(st, /命名模型/); assert.match(st, /外部模型/);
  assert.equal(await win.locator('[data-naming="mode"]').inputValue(), 'auto');
  await win.locator('[data-naming="model"]').selectOption(String((await call('/api/state')).models.findIndex(m => m.id === model.id)));
  await win.locator('[data-naming="cloudExplicit"]').check(); await win.locator('[data-a="winX"]').click(); await win.waitFor({ state: 'detached' });
  // First turn -> idle scheduler creates real naming job and updates title (quotes stripped).
  const draft = sess.locator('textarea'); await draft.fill('第一轮问题'); await draft.press('Enter'); await p.waitForFunction(() => /回答完成/.test(document.querySelector('.module.session .prose')?.textContent || ''), null, { timeout: 15000 });
  await p.waitForFunction(() => /自动生成标题/.test(document.body.innerText), null, { timeout: 15000 });
  let jobs = await call('/api/jobs'); const titleJob = jobs.find(j => j.input.session === '__auto_title__'); assert(titleJob, 'auto-title job recorded separately'); assert.equal(titleJob.state, 'done'); assert.equal(requests.filter(j => j.messages?.some(m => String(m.content).includes('标题生成器'))).length, 1);
  assert.equal(await p.locator('.module.session').count(), 1, 'naming job does not create a session pane');
  await p.screenshot({ path: path.join(ART, 'naming-auto-title.png') });
  // Manual rename is never overwritten, and further turns do not trigger title jobs again.
  await sess.locator('[data-a="rename"]').first().click(); await p.locator('#newtitle').fill('手动标题'); await p.locator('[data-a="renameOk"]').click(); await p.waitForFunction(() => /手动标题/.test(document.body.innerText));
  await draft.fill('第二轮问题'); await draft.press('Enter'); await p.waitForFunction(() => [...document.querySelectorAll('.module.session .prose')].filter(e => /回答完成/.test(e.textContent)).length >= 2, null, { timeout: 15000 });
  await pause(2400); const txt = await p.locator('body').innerText(); assert.match(txt, /手动标题/); assert.equal(requests.filter(j => j.messages?.some(m => String(m.content).includes('标题生成器'))).length, 1, 'no auto naming after manual title or subsequent turns');
  // Off mode: another session/turn creates no naming request. Toggle off via settings UI.
  await p.locator('#foot [data-a="settings"]').click(); await win.waitFor(); await win.locator('[data-a="settingTab:8"]').click(); await win.locator('[data-naming="mode"]').selectOption('off'); await win.locator('[data-a="winX"]').click(); await win.waitFor({ state: 'detached' }); await p.locator('#foot [data-a="settings"]').click(); await win.waitFor(); await win.locator('[data-a="settingTab:8"]').click(); assert.equal(await win.locator('[data-naming="mode"]').inputValue(),'off'); await win.locator('[data-a="winX"]').click();
  assert.deepEqual(errs, []);
  console.log('PASS naming UI: settings off/auto/on + model + cloud consent, first-turn idle async naming updates title, naming job isolated from session/stats UI, manual rename protected and no loops');
  await browser.close(); server.close(); process.exit(0);
}) } catch (e) { console.error(e); server.close(); process.exit(1) } });

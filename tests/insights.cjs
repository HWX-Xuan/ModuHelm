// v0.3.2: compact composer entries open DSH-style anchored info cards; a card's
// "move to separate window" icon opens the same session-bound dockable panel in its own window.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.3.2'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let requests = 0;
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'insight' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '用量测试回复完成' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128, prompt_tokens_details: { cached_tokens: 40 } } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause: wait }) => {
  const model = await call('/api/models', { name: '用量模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'insight' });
  await call('/api/context/policy', { scope: 'model', model: model.id, policy: 'smart', limit: 500 });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
  const sess = p.locator('.module.session').first(); await sess.locator('.modelbtn').click(); await p.locator('.choice').filter({ hasText: '用量模型' }).click(); await sess.locator('.modelbtn:has-text("用量模型")').waitFor();
  const card = p.locator('#layer .quickBox.insightCard');
  assert.equal(await sess.locator('.insightChip').count(), 0, 'v0.4.1: no 0-round/Token-unknown/context-empty placeholders before real data');
  assert.equal(await sess.locator('.insightPreview').count(), 0, 'the old hover-preview markup is gone');
  const draft = sess.locator('#draft'); await draft.fill('用量测试问题'); await draft.press('Enter');
  await p.waitForFunction(() => /用量测试回复完成/.test(document.querySelector('.module.session .prose')?.textContent || ''), null, { timeout: 15000 });
  const jobs = await call('/api/jobs'); const j = jobs.find(j => j.input.session && j.state === 'done'); assert(j, 'chat job done');
  assert.equal(j.result.usage.reportedBy, 'engine-usage'); assert.equal(j.result.usage.prompt_tokens, 120); assert.equal(j.result.usage.completion_tokens, 8); assert.equal(j.result.usage.total_tokens, 128); assert.equal(j.result.usage.cached_tokens, 40); assert.equal(j.result.usage.uncached_tokens, 80); assert.equal(j.result.usage.completion_estimated, false);
  assert.equal(j.context.policy, 'smart'); assert.equal(j.context.capacity, 500);
  await wait(300);
  assert.equal(await sess.locator('.insightChip').count(), 3, 'three compact insight entries appear only after the real response and usage/context data exist');

  // 1) Click Token usage: a real anchored card opens, not a dock panel.
  await sess.locator('.insightChip[data-a="insight:tokens"]').click();
  await card.waitFor(); assert.equal(await p.locator('.module.tokens').count(), 0, 'click must not open a dock panel directly');
  const tokenText = await card.innerText();
  assert.match(tokenText, /Token 用量/); assert.match(tokenText, /128 tok/); assert.match(tokenText, /缓存命中/); assert.match(tokenText, /33\.3%/); assert.match(tokenText, /未缓存输入/); assert.match(tokenText, /80/); assert.match(tokenText, /缓存读取/); assert.match(tokenText, /40/); assert.match(tokenText, /输出/); assert.match(tokenText, /8/); assert.doesNotMatch(tokenText, /NaN/);
  assert.equal(await card.locator('[data-a="insightOut:tokens"]').getAttribute('title'), '停靠到右侧');
  await pause(350);
  await p.screenshot({ path: path.join(ART, 'insights-token-card.png') });
  // Click outside closes it; clicking the same entry again also closes it.
  await p.mouse.click(40, 220); await pause(150); assert.equal(await card.count(), 0, 'outside click closes the info card');
  await sess.locator('.insightChip[data-a="insight:tokens"]').click(); await card.waitFor(); await sess.locator('.insightChip[data-a="insight:tokens"]').click(); await pause(150); assert.equal(await card.count(), 0, 'clicking the same entry toggles the card closed');

  // 2) Session stats card: rows mirror the reference layout and measured values stay honest.
  await sess.locator('.insightChip[data-a="insight:stats"]').click(); await card.waitFor(); const statsText = await card.innerText();
  assert.match(statsText, /会话统计/); assert.match(statsText, /1 轮 · 1 步/); assert.match(statsText, /模型用时/); assert.match(statsText, /工具用时/); assert.match(statsText, /平均首字延迟（TTFT）/); assert.match(statsText, /输出速度（TPS）/); assert.match(statsText, /tok\/s/); assert.doesNotMatch(statsText, /NaN/);
  await p.keyboard.press('Escape'); await pause(150); assert.equal(await card.count(), 0, 'Escape closes the info card');
  await sess.locator('.insightChip[data-a="insight:stats"]').click(); await card.waitFor();
  await pause(250);
  await p.screenshot({ path: path.join(ART, 'insights-stats-card.png') });

  // 3) Switching entry replaces the card; the context card has a bar + colour legend rows.
  await sess.locator('.insightChip[data-a="insight:context"]').click(); await card.waitFor(); assert.equal(await card.count(), 1, 'only one info card at a time');
  const ctxText = await card.innerText();
  assert.match(ctxText, /上下文已用/); assert.match(ctxText, /%|未知/); assert.match(ctxText, /系统提示词/); assert.match(ctxText, /工具定义/); assert.match(ctxText, /对话消息/); assert.match(ctxText, /500/); assert.doesNotMatch(ctxText, /NaN/); assert.equal(await card.locator('.icBar').count(), 1);
  assert.match(await card.locator('.icRow').filter({ hasText: '对话消息' }).locator('.icVal').innerText(), /[1-9]/, 'context rows use before/after estimate instead of showing zero');
  await pause(250);
  await p.screenshot({ path: path.join(ART, 'insights-context-card.png') });

  // 4) Dock the bound inspector, then move that same panel into a separate window.
  assert.equal(await card.locator('[data-a="insightOut:context"]').getAttribute('aria-label'), '停靠到右侧');
  await card.locator('[data-a="insightOut:context"]').click()
  const docked=p.locator('.module.context')
  await docked.waitFor()
  assert.equal(await docked.count(),1)
  assert.equal(await docked.locator('[data-binding]').inputValue(),j.input.session)
  const [popup] = await Promise.all([p.waitForEvent('popup'), docked.locator('[data-a^="out:"]').click()]);
  await popup.waitForSelector('.module.context'); await p.waitForFunction(() => !document.querySelector('#layer .quickBox.insightCard'), null, { timeout: 4000 });
  const ctxPanel = popup.locator('.module.context').first(); const ct = await ctxPanel.innerText();
  assert.equal(await ctxPanel.locator('.harnessInfoPanel').getAttribute('aria-label'),'上下文管理'); assert.match(ct, /容量来源/); assert.match(ct, /手动设置/); assert.match(ct, /输出预留/); assert.match(ct, /500/); assert.doesNotMatch(ct, /NaN/);
  assert.equal(await ctxPanel.locator('.ctxMeter').count(), 1);
  assert.match(await ctxPanel.locator('.ctxUsageLine').innerText(), /500 tok/);
  // The existing panel interactions still work in the detached window.
  await popup.locator('.module.context [data-a="ctxPolicy"][data-p="custom"]').click(); await wait(250);
  const sessionId = j.input.session;
  const plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: sessionId, messages: [{ role: 'user', content: '策略检查' }], max_tokens: 10 } });
  assert.equal(plan.policy, 'custom');
  await call('/api/context/versions', { action: 'save', session: sessionId, text: '测试可编辑摘要内容', source: 'manual' });
  await popup.locator('.module.context [data-a="ctxReload"]').click(); await popup.waitForFunction(() => /测试可编辑摘要内容/.test(document.querySelector('.module.context')?.innerText || ''), null, { timeout: 6000 });
  assert.ok(await popup.locator('.module.context [data-a="ctxVerEdit"]').count() >= 1); assert.ok(await popup.locator('.module.context [data-a="ctxVerRestore"]').count() >= 1);
  await popup.screenshot({ path: path.join(ART, 'insights-context-detached.png') });
  // Reattach to the main window with the provided button.
  await popup.locator('.child > .titlebar [data-a^="back:"]').first().click(); await p.waitForFunction(() => !!document.querySelector('.module.context'), null, { timeout: 6000 });
  assert.equal(await p.locator('.module.context').count(), 1, 'detached panel reattaches to the main window');
  assert.equal(requests, 1, 'info cards and detaching send no extra model requests'); assert.deepEqual(errs, []);
  console.log('PASS insights UI: click opens DSH-style tokens/stats/context cards (real usage/cache/context numbers); outside/same-entry closes; icon moves bound panel to independent window; policy click + summary edit/restore work after detach; no extra requests');
  await browser.close();
}) } catch (e) { console.error(e); process.exit(1) } finally { server.close() } });

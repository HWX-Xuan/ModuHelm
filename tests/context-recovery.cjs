// v0.3.1 context overlimit: inline explanation, draft retention, history recovery, successful retry.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright'); const assert = require('node:assert/strict');
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const ART = path.resolve('artifacts/v0.3.1'); fs.mkdirSync(ART, { recursive: true });
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'rec' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let b = ''; req.on('data', c => b += c); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '恢复成功' } }] }) + '\n\n'); res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 } }) + '\n\n'); res.end('data: [DONE]\n\n') });
});
server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause }) => {
  const model = await call('/api/models', { name: '恢复模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'rec' });
  await call('/api/context/policy', { scope: 'model', model: model.id, policy: 'basic', limit: 120 });
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session'); const sess = p.locator('.module.session').first();
  await sess.locator('.modelbtn').click(); await p.locator('.choice').filter({ hasText: '恢复模型' }).click(); await sess.locator('.modelbtn:has-text("恢复模型")').waitFor();
  const long = '这是一个很长的请求，用来验证输入超出上下文容量后的内联恢复和草稿保留。'.repeat(8);
  await sess.locator('#draft').fill(long); await sess.locator('#draft').press('Enter');
  await p.waitForSelector('.ctxError', { timeout: 10000 }); const errText = await p.locator('.ctxError').innerText();
  assert.match(errText, /输入本身过长/); assert.match(errText, /管理历史/); assert.match(errText, /调整输出/); assert.match(errText, /新会话保留草稿/); assert.match(errText, /草稿已保留/);
  assert.equal((await sess.locator('#draft').innerText()).trim(), long, 'draft retained after rejected request');
  const jobs = await call('/api/jobs'); const failed = jobs.find(j => j.state === 'failed' && j.error?.code === 'CONTEXT_INPUT_TOO_LONG'); assert(failed); const sid = failed.input.session;
  assert.equal(failed.input.messages.at(-1).content, long, 'raw request preserved on failed job');
  await p.screenshot({ path: path.join(ART, 'context-overlimit-recovery.png') });
  // Real recovery button opens the session-bound context manager.
  await p.locator('.ctxError button').filter({ hasText: '管理历史' }).click(); await p.locator('.module.context').waitFor(); assert.match(await p.locator('body').innerText(), /上下文管理/);
  assert.match(await p.locator('.module.context .ctxManage').innerText(), /最近一次请求[\s\S]*历史与摘要/);
  // User raises this session's budget; draft still there, retry succeeds and only then clears it.
  await call('/api/context/policy', { scope: 'session', session: sid, policy: 'basic', limit: 5000 });
  await sess.locator('#draft').press('Enter'); await p.waitForFunction(() => /恢复成功/.test(document.body.innerText), null, { timeout: 12000 });
  assert.equal((await sess.locator('#draft').innerText()).trim(), '', 'draft clears only after accepted response');
  assert.deepEqual(errs, []);
  console.log('PASS context recovery UI: inline reason + actions + raw error details, draft preserved on failed request, history button opens context panel, retry after raising budget succeeds and clears draft only then');
  await browser.close(); server.close(); process.exit(0);
}) } catch (e) { console.error(e); server.close(); process.exit(1) } });

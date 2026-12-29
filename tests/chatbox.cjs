// v0.3.4: real browser interaction regression for the chatbox layout after the
// theme/placement feedback. The model selector is back in the panel toolbar;
// the composer keeps the mode icon + send button + telemetry, and the moved
// 性能测试 entry lives at the end of the parameter panel.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ART = path.resolve('artifacts/v0.3.4'); fs.mkdirSync(ART, { recursive: true });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl3ZQAAAABJRU5ErkJggg==';
const pause = ms => new Promise(r => setTimeout(r, ms));
let requests = 0, lastRequest = null;
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'chatbox' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    requests++; try { lastRequest = JSON.parse(body); } catch {}
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '聊天框交互验证回复' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128, prompt_tokens_details: { cached_tokens: 40 } } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
const box = async loc => { const b = await loc.boundingBox(); assert(b, 'element has a measurable box'); return b; };
const inside = (inner, outer, slack = 1) => inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack;

server.listen(0, '127.0.0.1', async () => { try { await start(async ({ base, call, token, pause: wait }) => {
  const model = await call('/api/models', { name: '聊天框模型', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'chatbox' });
  await call('/api/context/policy', { scope: 'model', model: model.id, policy: 'smart', limit: 500 });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(12000);
  await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
  const sess = p.locator('.module.session').first();
  await sess.locator('.paneltools .modelbtn').click(); await p.locator('.choice').filter({ hasText: '聊天框模型' }).click();
  await sess.locator('.paneltools .modelbtn:has-text("聊天框模型")').waitFor();
  await pause(250);

  // 1) Feedback geometry: restore the previous top model selector, keep the
  // compact mode icon/send controls in the composer and telemetry below.
  const compose = sess.locator('.compose'), toolbar = sess.locator('.composeToolbar');
  assert.equal(await sess.locator('.modelbtn').count(), 1, 'one model selector per session');
  assert.equal(await sess.locator('.paneltools .modelbtn').count(), 1, 'model selector restored to the panel toolbar');
  assert.equal(await sess.locator('.compose .modelbtn, .compose .composerPick').count(), 0, 'model selector removed from the composer');
  const toolPick = sess.locator('.paneltools .row.pick'); assert.equal(await toolPick.count(), 1, 'toolbar model picker row restored');
  assert.match(await toolPick.innerText(), /聊天框模型/, 'toolbar selector shows the active model');
  assert.ok((await toolPick.innerText()).trim().length > '聊天框模型'.length, 'load/residency control remains visible beside the model selector');
  assert.equal(await sess.locator('.composeMode').innerText(), '聊天', 'mode label contains no glyph chevron');
  assert.equal(await sess.locator('.composeMode svg').count(), 2, 'mode button uses icon + real chevron');
  assert.equal(await sess.locator('.composeTools > [data-a="attach"]').count(), 1, 'round plus attachment control');
  assert.equal(await sess.locator('.composeEnd [data-a="send"]').count(), 1, 'composer send button');
  const cb = await box(compose), tb = await box(toolbar), mb = await box(sess.locator('.composeMode')), plb = await box(sess.locator('.composeTools > [data-a="attach"]')), smb = await box(sess.locator('.paneltools .modelbtn')), sndb = await box(sess.locator('.composeEnd [data-a="send"]'));
  for (const [name, b] of [['toolbar', tb], ['mode', mb], ['plus', plb], ['send', sndb]]) assert(inside(b, cb), name + ' control is inside the composer card');
  assert.ok(smb.y + smb.height <= cb.y + 1, 'restored model selector sits above the composer');
  assert.ok(mb.x < cb.x + cb.width * .35 && sndb.x > cb.x + cb.width * .8, 'mode button sits bottom-left, send bottom-right');
  const telemetryStrip = sess.locator('.composeTelemetry'), telb = await box(telemetryStrip);
  assert.ok(telb.y >= cb.y + cb.height - 1, 'telemetry strip is below the composer card');
  assert.equal(await telb.x >= cb.x - 1 && telb.x + telb.width <= cb.x + cb.width + 1, true, 'telemetry stays within composer width');
  assert.equal(await telemetryStrip.locator('.insightChip').count(), 0, 'no empty statistics placeholders before the first real response');
  assert.equal(await sess.locator('.goal-bar,[data-a="permissions"]').count(), 0, 'no fake goal or permission controls without backend capability');
  assert.equal(await sess.locator('.subtext, [data-a="tool:bench"]').count(), 0, 'chat composer no longer carries the performance-test subtext');
  await sess.locator('.paneltools [data-a="right"]').click();
  const params = p.locator('.module.params').first(); await params.locator('.paramsPerf').waitFor();
  assert.match(await params.locator('.paramsPerf').innerText(), /性能测试/, 'performance test entry is at the end of the parameter panel');
  assert.equal(await params.evaluate(el => el.lastElementChild?.matches('.paramsPerf')), true, 'parameter panel ends with the performance-test block');
  await params.evaluate(el => { el.scrollTop = el.scrollHeight; }); await pause(180);
  await p.screenshot({ path: path.join(ART, 'chatbox-params-performance.png') });
  const sessRect = await box(sess), telBtm = telb.y + telb.height;
  assert.ok(sessRect.y + sessRect.height - telBtm <= 44, 'removing the subtext shifts the composer block down to align with the panel bottom');
  assert.equal(await telemetryStrip.locator('.insightChip').count(), 0, 'v0.4.1 removes 0 轮 0 步 / Token 未知 / 上下文 — placeholders');

  // Real attachment preview sits inside the composer's top edge.
  await sess.locator('#draft').fill('保留图片草稿');
  await p.evaluate(b64 => { const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const f = new File([bytes], 'chatbox.png', { type: 'image/png' }); const dt = new DataTransfer(); dt.items.add(f); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, PNG);
  const thumb = sess.locator('.compose .attachThumb'); await thumb.waitFor();
  const thumbImg = thumb.locator('img'); const thumbBox = await box(thumbImg);
  const composeWithThumb = await box(compose);
  assert.ok(thumbBox.width === 72 && thumbBox.height === 72, 'attachment thumbnail is 72px');
  assert(inside(thumbBox, composeWithThumb), 'attachment thumbnail is inside composer');
  await p.screenshot({ path: path.join(ART, 'chatbox-default.png') });
  await sess.locator('.compose .attachThumb [data-a="removeFile"]').click();
  assert.equal(await sess.locator('.compose .attachThumb').count(), 0);
  assert.equal((await sess.locator('#draft').innerText()).trim(), '保留图片草稿', 'removing attachment keeps draft in the WYSIWYG editor');

  // 2) Real send via the round button; verify request isolation and real metrics.
  const question = '聊天框单次请求验证';
  await sess.locator('#draft').fill(question);
  await sess.locator('.composeEnd [data-a="send"]').click();
  await p.waitForFunction(() => [...document.querySelectorAll('.module.session .prose')].some(e => /聊天框交互验证回复/.test(e.textContent)));
  await p.waitForFunction(() => !document.querySelector('.module.session [data-a="stopStream"]'));
  await wait(350);
  const jobs = await call('/api/jobs'); const j = jobs.find(x => x.input.session && x.state === 'done'); assert(j, 'chat job completed');
  assert.equal(requests, 1, 'one real model request from the send button');
  assert.equal(lastRequest.messages.at(-1).content, question, 'request carries the composer draft');
  assert.equal(j.result.usage.total_tokens, 128); assert.equal(j.result.usage.cached_tokens, 40);
  assert.equal(j.context.reportedInput,120,'actual prompt tokens supersede estimate after completion');
  assert.ok(j.context.afterTokens>0 && j.context.afterTokens!==120,'preflight estimate remains available');
  const ctxUsed = j.context.reportedInput + (j.context.reserveOutput || 0) + j.context.safetyMargin;
  const expectedPct = Math.min(100, Math.round(ctxUsed / j.context.capacity * 100));
  const tele = sess.locator('.composeTelemetry');
  await p.waitForFunction(({ pct }) => document.querySelector('.module.session .composeTelemetry [data-a="insight:context"]')?.innerText.includes(pct + '%'), { pct: expectedPct });
  const after = await tele.locator('.insightChip').allInnerTexts();
  assert.match(after[0], /1 轮 1 步/); assert.match(after[0], /tok\/s/);
  assert.match(after[1], /128 tok/); assert.match(after[1], /缓存命中 33\.3%/);
  assert.match(after[2], new RegExp('上下文 ' + expectedPct + '%'));
  assert.ok(!after.join(' ').includes('NaN'));
  await pause(200); await p.screenshot({ path: path.join(ART, 'chatbox-after-send.png') });

  // 3) Every telemetry entry opens a real anchored card, above its trigger and
  // overlapping the composer. Dock first, then detach the bound panel.
  const card = p.locator('#layer .quickBox.insightCard');
  const labels = { stats: /1 轮 · 1 步.*模型用时.*平均首字延迟（TTFT）.*输出速度（TPS）/s, tokens: /128 tok.*输出.*8.*缓存命中.*33\.3%.*未缓存输入.*80.*缓存读取.*40/s, context: /上下文已用.*500.*系统提示词.*工具定义.*对话消息/s };
  for (const k of ['stats', 'tokens', 'context']) {
    await sess.locator('.insightChip[data-a="insight:' + k + '"]').click();
    await card.waitFor();
    assert.equal(await card.evaluate((el, kind) => el.classList.contains('insightCard') && el.classList.contains('insight-' + kind), k), true, 'one card at a time, correct kind');
    const text = await card.innerText(); assert.match(text, labels[k]); assert.ok(!text.includes('NaN'));
    assert.equal(await card.locator('[data-a="insightOut:' + k + '"]').getAttribute('aria-label'), '停靠到右侧', 'all three cards can dock before detaching');
    const cbx = await box(card), compB = await box(compose), chipB = await box(sess.locator('.insightChip[data-a="insight:' + k + '"]'));
    assert.ok(cbx.y + cbx.height <= chipB.y + 2, k + ' card is anchored above its telemetry entry');
    assert.ok(cbx.y < compB.y + compB.height && cbx.y + cbx.height > compB.y + 20, k + ' card overlays composer like the approved prototype');
    await pause(250); await p.screenshot({ path: path.join(ART, 'chatbox-' + k + '-card.png') });

    await card.locator('[data-a="insightOut:' + k + '"]').click();
    const docked = p.locator('.module.' + k);
    await docked.waitFor();
    assert.equal(await docked.locator('[data-binding]').inputValue(), j.input.session);
    const [popup] = await Promise.all([p.waitForEvent('popup'), docked.locator('[data-a^="out:"]').click()]);
    const detached = popup.locator('.module.' + k);
    await detached.waitFor();
    assert.equal(await detached.locator('[data-binding]').inputValue(), j.input.session);
    assert.match(await detached.innerText(), {stats:/对话轮次/,tokens:/累计输入/,context:/容量来源/}[k]);
    await p.waitForFunction(() => !document.querySelector('#layer .quickBox.insightCard'));
    assert.equal(await p.locator('.module.' + k).count(), 0, k + ' moved out of main window');
    assert.equal(await popup.locator('.module.' + k).count(), 1, k + ' opened in its independent window');
    await popup.screenshot({ path: path.join(ART, 'chatbox-' + k + '-detached.png') });
    await popup.locator('.child > .titlebar [data-a^="back:"]').first().click();
    await p.waitForFunction(kind => !!document.querySelector('.module.' + kind), k);
    assert.equal(await docked.count(), 1, 'one bound inspector after reattaching');
    await docked.locator('[data-a^="closeInspector:"]').click();
    await docked.waitFor({state:'detached'});
    await wait(150);
    assert.equal(await sess.locator('.insightChip').count(), 3, k + ' reattached without losing telemetry strip');
  }
  assert.equal(requests, 1, 'cards and independent-window actions send no extra model requests');

  // 4) v0.4.1: after the first message the mode is fixed. A new session is the
  // only way to choose another mode; the top model selector remains the only model picker.
  assert.equal(await sess.locator('.composeMode').getAttribute('data-a'), null, 'started chat mode is a read-only label');
  assert.match(await sess.locator('.composeMode').innerText(), /聊天/);
  await sess.locator('.composeMode').click({ force: true }); await pause(200);
  assert.equal(await p.locator('#layer .quickBox.agentModes').count(), 0, 'no in-place mode switch after a message was sent');
  assert.equal(await sess.locator('.compose .modelbtn').count(), 0, 'no bottom composer model picker returned');
  await sess.locator('.paneltools .modelbtn').click(); const picker = p.locator('#layer .quickBox.picker'); await picker.waitFor();
  assert.ok(await picker.locator('.choice').count() >= 1, 'top model selector opens the existing picker');
  await p.keyboard.press('Escape'); await pause(150);
  assert.equal(await p.locator('#layer .quickBox.insightCard').count(), 0);
  assert.equal(await p.locator('.module.session').count(), 1, 'model picker interaction does not create another session');
  assert.match(await sess.textContent(), /聊天框交互验证回复/, 'original chat transcript remains intact');
  await p.locator('#top [data-a="newpane"]').click(); await p.locator('[data-a="newmode:0"]:visible').first().click();
  await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.getAttribute('data-a') === 'agentModes');
  await sess.locator('.composeMode').click(); const modeMenu = p.locator('#layer .quickBox.agentModes'); await modeMenu.waitFor();
  assert.deepEqual((await modeMenu.locator('.harnessModeItem').allInnerTexts()).map(x => x.split('\n')[0]), ['聊天', 'Agent', '预设'], 'v0.4.2 new-session mode menu offers only 聊天/Agent/预设 (询问/计划 removed)');
  await p.keyboard.press('Escape'); await pause(100);
  await params.locator('.paramsPerf [data-a="tool:bench"]').click();
  const benchWin = p.locator('.win7[data-win="bench"] .workTool'); await benchWin.waitFor();
  assert.ok((await benchWin.innerText()).trim().length > 0, 'moved performance-test button opens the real benchmark tool');
  assert.deepEqual(errs, []);
  console.log('PASS chatbox v0.3.4/v0.4.2: top model selector, composer controls/geometry, 性能测试 at parameter-panel end, real attachment/send/usage/context/cards/reattach, no extra requests, mode fixed after start and new-session menu has 3 modes');
  await browser.close(); server.close();
}) } catch (e) { console.error(e); server.close(); process.exit(1); } });

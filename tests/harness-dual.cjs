// v0.4.0 dual-column Harness acceptance: two real sessions run independently through
// the DSH-mode composer, and process/turn folds and display levels stay per-session.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const ART = path.resolve('artifacts/v0.4.0'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let requests = 0;
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'dual-harness' }] }));
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = ''; req.on('data', c => raw += c);
  req.on('end', () => {
    const body = JSON.parse(raw || '{}'); requests++;
    const msgs = body.messages || [], tools = msgs.filter(m => m.role === 'tool');
    const lastUser = [...msgs].reverse().find(m => m.role === 'user');
    const prompt = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content || '');
    const send = (delta, finish = null) => res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish }] }) + '\n\n');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (!tools.length) {
      send({ reasoning_content: '先查看可用模型。' });
      send({ tool_calls: [{ index: 0, id: 'dual_call_' + requests, type: 'function', function: { name: 'list_models', arguments: '{}' } }] }, 'tool_calls');
    } else {
      send({ reasoning_content: '整理结果。' });
      send({ content: '**双栏完成**：' + prompt });
      send({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
});
server.listen(0, '127.0.0.1', () => {
  (async () => {
    await start(async ({ base, call, token }) => {
      const model = await call('/api/models', { name: '双栏 Harness 模型', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'dual-harness' });
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 2200, height: 1120 } });
      const p = await ctx.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(20000);
      try {
        await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
        await p.locator('[data-a="views"]:visible').first().click();
        await p.locator('[data-a="preset:1"]:visible').first().click();
        await p.waitForFunction(() => document.querySelectorAll('.module.session').length >= 2);
        await pause(550);
        const sessions = p.locator('.module.session');
        assert.equal(await sessions.count(), 2, 'dual preset opens two real session panels');
        for (let i = 0; i < 2; i++) {
          const s = sessions.nth(i);
          await s.locator('.paneltools .modelbtn').click();
          await p.locator('.quickBox.picker .choice').filter({ hasText: '双栏 Harness 模型' }).first().waitFor();
          // Poll re-render can replace the popover between Playwright's stability check
          // and the click; dispatch the real in-page click synchronously instead.
          await p.evaluate(() => {
            const el = [...document.querySelectorAll('.quickBox.picker .choice')].find(x => x.textContent.includes('双栏 Harness 模型'));
            if (!el) throw Error('模型菜单中没有目标模型'); el.click();
          });
          await s.locator('.paneltools .modelbtn:has-text("双栏 Harness 模型")').waitFor();
          await s.locator('.composeMode').click();
          await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).first().waitFor();
          await p.evaluate(() => {
            const el = [...document.querySelectorAll('.quickBox.agentModes .harnessModeItem')].find(x => x.textContent.includes('Agent'));
            if (!el) throw Error('模式菜单中没有 Agent'); el.click();
          });
          await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.textContent.includes('Agent'));
          await s.locator('#draft').fill('DUAL_' + (i + 1));
          await s.locator('.composeEnd [data-a="send"]').click();
        }
        await p.waitForFunction(() => [...document.querySelectorAll('.module.session .harnessFinal')].filter(e => e.textContent.includes('双栏完成')).length >= 2);
        try { await p.waitForFunction(() => !document.querySelector('.module.session [data-a^="harnessStop"]')); }
        catch (e) {
          console.log('DBG stop', await p.evaluate(() => [...document.querySelectorAll('.module.session')].map(s => ({ id: s.dataset.panel, stops: [...s.querySelectorAll('[data-a^="harnessStop"]')].map(x => x.dataset.a), finals: [...s.querySelectorAll('.harnessFinal')].map(x => x.textContent.slice(0, 40)), compose: s.querySelector('.composeEnd')?.innerHTML?.slice(0, 200) }))));
          throw e;
        }
        assert.equal(requests, 4, 'two real runs x two model calls each');
        assert.match(await sessions.nth(0).locator('.harnessThread').innerText(), /DUAL_1/);
        assert.doesNotMatch(await sessions.nth(0).locator('.harnessThread').innerText(), /DUAL_2/);
        assert.match(await sessions.nth(1).locator('.harnessThread').innerText(), /DUAL_2/);
        assert.doesNotMatch(await sessions.nth(1).locator('.harnessThread').innerText(), /DUAL_1/);
        const procA = sessions.nth(0).locator('.harnessProcess');
        const procB = sessions.nth(1).locator('.harnessProcess');
        assert.equal(await procA.evaluate(e => e.open), false); assert.equal(await procB.evaluate(e => e.open), false);
        await procA.locator(':scope > summary').click(); await pause(90);
        assert.equal(await procA.evaluate(e => e.open), true); assert.equal(await procB.evaluate(e => e.open), false, 'opening A does not expand B');
        const turnA = sessions.nth(0).locator('.harnessTurn').first();
        assert.equal(await turnA.evaluate(e => e.open), false, 'finished turn starts folded');
        await turnA.locator(':scope > summary').click(); await pause(90);
        assert.equal(await turnA.evaluate(e => e.open), true);
        assert.equal(await sessions.nth(1).locator('.harnessTurn').first().evaluate(e => e.open), false, 'turn expansion stays per session');
        await sessions.nth(0).locator('.harnessDetailSel').selectOption('full'); await pause(300);
        assert.equal(await sessions.nth(0).locator('.harnessDetailSel').inputValue(), 'full');
        assert.equal(await sessions.nth(1).locator('.harnessDetailSel').inputValue(), 'standard', 'display level is per-session');
        assert.equal(await procA.evaluate(e => e.open), true);
        assert.equal(await procB.evaluate(e => e.open), false);
        await procB.locator(':scope > summary').click(); await pause(90);
        assert.equal(await procA.evaluate(e => e.open), true); assert.equal(await procB.evaluate(e => e.open), true);
        await p.screenshot({ path: path.join(ART, 'harness-dual.png') });
        assert.deepEqual(errs, []);
        console.log('PASS harness-dual: two real sessions run Agent loops independently; threads do not mix; process/turn folds and display level stay per-session');
      } finally { await browser.close(); }
    });
  })().then(() => { server.close(); process.exit(0); }).catch(e => { console.error(e); server.close(); process.exit(1); });
});

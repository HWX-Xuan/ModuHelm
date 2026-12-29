// v0.4.3 real-browser GPT-2 regression: default chat and Agent requests must
// not inject the generic Chinese system prompt, while an explicitly typed
// system prompt is preserved and sent verbatim.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ART = path.resolve('artifacts/v0.4.3'); fs.mkdirSync(ART, { recursive: true });
let requests = [], server;
function startServer() {
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'gpt2-base' }] }));
      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
      let raw = ''; req.on('data', c => raw += c);
      req.on('end', () => {
        const body = JSON.parse(raw || '{}'); requests.push(body);
        const n = requests.length;
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'V043_REPLY_' + n } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }) + '\n\n');
        res.end('data: [DONE]\n\n');
      });
    });
    server.listen(0, '127.0.0.1', resolve);
  });
}
(async () => {
  await startServer();
  try {
    await start(async ({ base, call, token, management, dir, pause }) => {
      const work = path.join(dir, 'v043-gpt2-work'); fs.mkdirSync(work, { recursive: true });
      const model = await call('/api/models', { name: 'GPT-2 Base Fixture', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'gpt2-base' });
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
      const p = await ctx.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(String(e)));
      p.on('console', m => { if (m.type() === 'error' && !/Content Security Policy|Loading the font /.test(m.text())) errs.push('console: ' + m.text()); });
      p.setDefaultTimeout(25000);
      try {
        await p.addInitScript(k=>{window.__mhAdmin=Promise.resolve(k)},await management())
        await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
        const sess = p.locator('.module.session').first();
        await sess.locator('.paneltools .modelbtn').click();
        await p.locator('.choice').filter({ hasText: 'GPT-2 Base Fixture' }).click();
        await sess.locator('.paneltools .modelbtn').filter({ hasText: 'GPT-2 Base Fixture' }).waitFor();
        const sid = await sess.getAttribute('data-panel');
        const sendChat = async (text, expected) => {
          await sess.locator('#draft').fill(text);
          await sess.locator('.composeEnd [data-a="send"]').click();
          for (let i = 0; i < 200; i++) {
            if (requests.length >= expected && await p.locator('.composeEnd [data-a="send"]').isVisible()) break;
            await pause(100);
          }
          assert.ok(requests.length >= expected, 'chat request ' + expected + ' not observed');
          assert.equal(await sess.locator('.composeEnd [data-a="send"]').isVisible(), true, 'chat request finished');
        };

        // 1) Default chat: no system message and no generic Chinese prompt.
        await sendChat('DEFAULT_GPT2_CHAT', 1);
        let r1 = requests[0];
        assert.equal(r1.messages.some(m => m.role === 'system'), false, 'default GPT-2 chat must send no system message');
        assert.equal(JSON.stringify(r1).includes('用自然的中文回答'), false);
        assert.equal(r1.messages.at(-1).content, 'DEFAULT_GPT2_CHAT');
        let job1;
        for (let i = 0; i < 60 && !job1; i++) {
          job1 = (await call('/api/jobs')).find(j => j.input?.session === sid && j.input?.kind === 'chat' && j.state === 'done');
          if (!job1) await pause(100);
        }
        assert.ok(job1, 'default GPT-2 chat job stored by core');
        assert.equal(job1.input.messages.some(m => m.role === 'system'), false, '/api/jobs.input.messages must have no implicit system');
        assert.equal(job1.input.messages.at(-1).content, 'DEFAULT_GPT2_CHAT');

        // 2) Explicitly typed system prompt must still be sent unchanged.
        await sess.locator('.paneltools [data-a="right"]').click();
        const sysBox = p.locator('[data-pref="' + sid + '_系统提示词"]'); await sysBox.waitFor();
        assert.equal(await sysBox.inputValue(), '', 'GPT-2 default parameter field must not show a generic prompt');
        await sysBox.fill('EXPLICIT_SYSTEM_42');
        await sendChat('EXPLICIT_PROMPT_CHAT', 2);
        const r2 = requests[1];
        assert.equal(r2.messages.filter(m => m.role === 'system').length, 1);
        assert.equal(r2.messages[0].content, 'EXPLICIT_SYSTEM_42');
        assert.equal(JSON.stringify(r2).includes('用自然的中文回答'), false);
        let job2;
        for (let i = 0; i < 60 && !job2; i++) {
          job2 = (await call('/api/jobs')).find(j => j.input?.session === sid && j.input?.kind === 'chat' && j.state === 'done' && j.input.messages?.at(-1)?.content === 'EXPLICIT_PROMPT_CHAT');
          if (!job2) await pause(100);
        }
        assert.ok(job2, 'explicit GPT-2 chat job stored by core');
        assert.equal(job2.input.messages.filter(m => m.role === 'system').length, 1);
        assert.equal(job2.input.messages[0].content, 'EXPLICIT_SYSTEM_42');

        // 3) New Agent session with GPT-2: backend may inject its Agent instruction
        // only when allowed; GPT-2 must receive no default system message either.
        // Let the forced post-completion state poll render before opening the
        // transient top menu; otherwise a late poll can legitimately re-render
        // and detach an already-open menu between Playwright's stability checks.
        await pause(1800);
        const oldIds = await p.locator('.module.session').evaluateAll(els => els.map(e => e.dataset.panel));
        await p.locator('#top [data-a="newpane"]').click();
        const menu = p.locator('.quickBox.newpane'); await menu.waitFor();
        await menu.locator('[data-a="newmode:0"]').click();
        await p.waitForFunction(old => [...document.querySelectorAll('.module.session')].some(e => !old.includes(e.dataset.panel)), oldIds);
        const sid2 = await p.evaluate(old => [...document.querySelectorAll('.module.session')].find(e => !old.includes(e.dataset.panel))?.dataset.panel, oldIds);
        const sess2 = p.locator('.module.session[data-panel="' + sid2 + '"]'); await sess2.waitFor();
        await sess2.locator('.paneltools .modelbtn').click();
        await p.locator('.choice').filter({ hasText: 'GPT-2 Base Fixture' }).click();
        await sess2.locator('.paneltools .modelbtn').filter({ hasText: 'GPT-2 Base Fixture' }).waitFor();
        await sess2.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: /^Agent$/ }).click();
        await p.waitForFunction(id => document.querySelector('.module.session[data-panel="' + id + '"] .composeMode')?.textContent.includes('Agent'), sid2);
        await sess2.locator('.harnessPermBtn').click();
        await p.locator('.quickBox.harnessPerm .harnessModeItem').filter({ hasText: '自定义选项' }).click();
        const win = p.locator('.win7[data-win="harnessPerm"]'); await win.waitFor();
        await win.locator('#harnessPermDirs').fill(work);
        await win.locator('#harnessPermWrite').check();
        await win.locator('[data-a="harnessPermSave"]').click(); await win.waitFor({ state: 'detached' });
        await sess2.locator('#draft').fill('AGENT_GPT2_MSG');
        await sess2.locator('.composeEnd [data-a="send"]').click();
        for (let i = 0; i < 250; i++) {
          if (requests.length >= 3 && await sess2.locator('.harnessFinal').filter({ hasText: 'V043_REPLY_3' }).count()) break;
          await pause(100);
        }
        assert.equal(requests.length, 3, 'Agent GPT-2 request observed');
        const r3 = requests[2];
        assert.equal(r3.messages.some(m => m.role === 'system'), false, 'GPT-2 Agent must not receive the default Chinese system message');
        assert.equal(JSON.stringify(r3).includes('用自然的中文回答'), false);
        assert.match(JSON.stringify(r3), /AGENT_GPT2_MSG/);
        await p.screenshot({ path: path.join(ART, 'v043-gpt2-agent-no-system.png') });
        assert.deepEqual(errs, []);
        fs.writeFileSync(path.join(ART, 'v043-gpt2-result.json'), JSON.stringify({
          passed: true,
          defaultChatRoles: r1.messages.map(m => m.role),
          defaultJobRoles: job1.input.messages.map(m => m.role),
          explicitSystem: r2.messages[0].content,
          explicitJobSystem: job2.input.messages[0].content,
          agentRoles: r3.messages.map(m => m.role)
        }, null, 2));
        console.log('PASS v043-gpt2: default chat/Agent send no implicit system prompt; explicit system prompt is preserved; GPT-2 agent request isolated');
      } finally { await ctx.close(); await browser.close(); }
    });
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exit(1); });

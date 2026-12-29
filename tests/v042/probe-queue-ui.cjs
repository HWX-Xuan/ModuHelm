// Real browser interaction for v0.4.2 run-time queue: active run -> send queues
// (no standing bar), edit text + real file attachment via the edit dialog,
// steer, then verify the model request really contains the edited message and
// attachment text. Uses a held HTTP response so the run stays active.
const { start } = require('../helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
let requestBodies = [], releaseFirst = () => {};
const firstHeld = new Promise(r => { releaseFirst = r; });
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'v042-queue' }] }));
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = ''; req.on('data', c => raw += c); req.on('end', async () => {
    let body = {}; try { body = JSON.parse(raw || '{}'); } catch {}
    const n = requestBodies.push(body) - 1;
    if (n === 0) await firstHeld;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: n === 0 ? '第一答' : '已收到插话' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
const pause = ms => new Promise(r => setTimeout(r, ms));
server.listen(0, '127.0.0.1', async () => {
  try {
    await start(async ({ base, call, token, management, dir }) => {
      const model = await call('/api/models', { name: 'Queue UI Model', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'v042-queue' });
      const attach = path.resolve('artifacts/reliability/queue-attach.txt'); fs.writeFileSync(attach, 'ATTACHMENT_QUEUE_V042');
      const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(20000);
      try {
        await p.addInitScript(k=>{window.__mhAdmin=Promise.resolve(k)},await management())
        await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
        const sess = p.locator('.module.session').first();
        await sess.locator('.paneltools .modelbtn').click(); await p.locator('.choice').filter({ hasText: 'Queue UI Model' }).click();
        await sess.locator('.paneltools .modelbtn').filter({ hasText: 'Queue UI Model' }).waitFor();
        await sess.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).click();
        await p.locator('.composeMode').filter({ hasText: 'Agent' }).waitFor();
        await p.locator('#draft').fill('启动长任务'); await sess.locator('.composeEnd [data-a="send"]').click();
        for (let i = 0; i < 100 && !requestBodies.length; i++) await pause(100);
        assert.ok(requestBodies.length >= 1, 'first harness model request reached server');
        await p.waitForSelector('.composeEnd [data-a^="harnessStop:"]');
        assert.equal(await p.locator('.harnessInboxItem').count(), 0, 'queue area is not shown before anything is pending');
        await sess.locator('#draft').fill('排队原始消息');
        await sess.locator('#draft').press('Enter');
        await p.waitForSelector('.harnessInboxItem.pending');
        assert.match(await sess.locator('.harnessInboxItem.pending').innerText(), /排队原始消息/);
        assert.equal(await sess.locator('.composeEnd [data-a="send"]').count(), 0, 'active run still shows stop, not a second send button');
        // Click the real pencil: edit text, attach a real text file through the dialog input, save.
        await sess.locator('[title="编辑这条待处理消息"]').click();
        await p.waitForSelector('#harnessInboxText');
        await p.locator('#harnessInboxText').fill('排队消息已编辑');
        await p.locator('#harnessInboxFile').setInputFiles(attach);
        await p.waitForFunction(() => document.querySelector('#harnessInboxAtts')?.textContent.includes('queue-attach.txt'));
        await p.locator('[data-a^="harnessInboxSave:"]').click();
        await p.waitForSelector('#harnessInboxText', { state: 'detached' });
        await p.waitForFunction(() => [...document.querySelectorAll('.harnessInboxItem')].some(e => e.textContent.includes('排队消息已编辑') && e.textContent.includes('queue-attach.txt')));
        // Steer the edited item, release first response; harness must deliver it in a real follow-up model request.
        await sess.locator('[title^="把这条排队消息作为插话"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.harnessInboxItem')].some(e => e.textContent.includes('插话') && e.textContent.includes('排队消息已编辑')));
        // Hold the general revision poll. The faster run stream must be sufficient
        // to make a subsequent send target the completed inbox turn.
        let releaseStatus
        const gate = new Promise(resolve=>{releaseStatus=resolve})
        await p.route('**/api/status', async route => { await gate; await route.continue() })
        releaseFirst();
        await p.waitForFunction(() => document.body.innerText.includes('已收到插话'), null, { timeout: 25000 });
        assert.ok(requestBodies.length >= 2, 'steer caused a real follow-up model request');
        const follow = requestBodies.slice(1).map(b => JSON.stringify(b)).join('\n');
        assert.match(follow, /排队消息已编辑/); assert.match(follow, /ATTACHMENT_QUEUE_V042/);
        await sess.locator('.composeEnd [data-a="send"]').waitFor()
        const responses = []
        p.on('response', async res => {if (res.status()>=400 && res.url().includes('/api/')) responses.push([new URL(res.url()).pathname,res.status(),(await res.text()).slice(0,200)])})
        await sess.locator('#draft').fill('第三问')
        await sess.locator('#draft').press('Enter')
        releaseStatus()
        for(let i=0;i<150&&!responses.length&&requestBodies.length<3;i++)await pause(100)
        const third=requestBodies[2]?.messages
        if(!third) console.error('Missing third request', responses, errs, (await p.locator('body').innerText()).slice(-700), (await call('/api/conversations')).sessions.map(t=>[t.tip,t.path.map(n=>n.state)]))
        assert(third)
        for(const q of ['启动长任务','第一答','排队消息已编辑','ATTACHMENT_QUEUE_V042','已收到插话','第三问']){
          assert.equal(third.filter(m=>JSON.stringify(m.content).includes(q)).length,1,q)
        }
        await p.screenshot({ path: path.resolve('artifacts/reliability/queue-ui.png') });
        assert.deepEqual(errs, []);
        fs.writeFileSync(path.resolve('artifacts/reliability/probe-queue-ui.json'), JSON.stringify({ requests: requestBodies.length, queuedItemEditedAndAttached: true, steerDeliveredToModelRequest: true }, null, 2));
        console.log('PASS probe-queue-ui requests=' + requestBodies.length);
      } finally { releaseFirst(); await ctx.close(); await browser.close(); }
    });
  } finally { server.close(); }
});

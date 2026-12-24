// v0.4.1 real UI acceptance: Agent turns stay in the real conversation timeline,
// internal model jobs never become sessions, invalid stats are hidden, mode is
// fixed once a conversation starts, and provider context overflow is actionable.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ART = path.resolve('artifacts/v0.4.1'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const bodies = [];
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'v041-mock' }] }));
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = ''; req.on('data', c => raw += c);
  req.on('end', () => {
    const body = JSON.parse(raw || '{}'); bodies.push(body);
    const msgs = body.messages || [];
    const text = msgs.filter(m => m.role === 'user').map(m => typeof m.content === 'string' ? m.content : (m.content || []).filter(x => x.type === 'text').map(x => x.text).join('')).join('\n');
    if (text.includes('OVERFLOW_V041')) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: 'request exceeds the context window: prompt (10626 tokens) leaves no room to answer in the context (8192); requests are never truncated' } }));
    }
    const tools = msgs.filter(m => m.role === 'tool');
    const send = (delta, finish = null, usage = null) => res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish }], ...(usage ? { usage } : {}) }) + '\n\n');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (!tools.length) {
      send({ reasoning_content: '先查看工作目录。' });
      send({ tool_calls: [{ index: 0, id: 'v041_call', type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }] }, 'tool_calls', { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 });
    } else {
      send({ content: '会话时间线完成：已读取当前目录。' });
      send({}, 'stop', { prompt_tokens: 50, completion_tokens: 14, total_tokens: 64 });
    }
    res.end('data: [DONE]\n\n');
  });
});
server.listen(0, '127.0.0.1', () => (async () => {
  try {
    await start(async ({ base, call, token, dir }) => {
      const work = path.join(dir, 'v041-work'); fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, 'visible.txt'), 'V041_SENTINEL\n');
      const model = await call('/api/models', { name: 'v0.4.1 Mock', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'v041-mock' });
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
      const p = await ctx.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(20000);
      try {
        await p.goto(base + '/#' + token);
        await p.waitForSelector('.module.session');
        const sess = p.locator('.module.session').first();
        await sess.locator('.paneltools .modelbtn').click();
        await p.locator('.choice').filter({ hasText: 'v0.4.1 Mock' }).click();
        await sess.locator('.paneltools .modelbtn:has-text("v0.4.1 Mock")').waitFor();
        await sess.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).click();
        await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.textContent.includes('Agent'));
        await sess.locator('#draft').fill('AGENT_V041');
        await sess.locator('.composeEnd [data-a="send"]').click();
        await sess.locator('.harnessFinal').filter({ hasText: '会话时间线完成' }).waitFor();
        await p.waitForFunction(() => !document.querySelector('.module.session [data-a^="harnessStop"]'));
        await pause(900);
        // A real screenshot at the state the user reported: no stale placeholder pills.
        await p.screenshot({ path: path.join(ART, 'agent-timeline-after.png') });
        const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('ModuHelm-desktop-02') || '{}'));
        const legacyRows = (saved.history || []).flat().filter(r => /^Harness\s*·/.test(r.title || ''));
        assert.equal(legacyRows.length, 0, 'internal Harness model calls must not appear as conversation rows');
        const allUserText = await sess.locator('.user.msg').allInnerTexts();
        assert.equal(allUserText.filter(t => t.includes('AGENT_V041')).length, 1, 'one real user bubble');
        for (const t of allUserText) assert.ok(!/exit_code|"ok"\s*:|V041_SENTINEL|list_dir/.test(t), 'tool output/args never become a user message');
        const timelineOrder = await sess.evaluate(el => {
          const u = el.querySelector('.user.msg'), p = el.querySelector('.harnessRun'), f = el.querySelector('.harnessFinal');
          const follows = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
          return { u: u?.textContent || '', p: !!p, f: !!f, order: follows(u, p) && follows(p, f) };
        });
        assert.ok(timelineOrder.u.includes('AGENT_V041') && timelineOrder.p && timelineOrder.f && timelineOrder.order, 'single timeline order: user -> process -> final');
        assert.equal(await sess.locator('.composeTelemetry .insightChip').count(), 0, 'Agent mode hides 0 rounds / unknown token / empty context placeholders');
        assert.equal(await sess.locator('.composeMode').getAttribute('data-a'), null, 'mode label is read-only after conversation started');
        assert.equal(await p.evaluate(() => { const x = document.querySelector('.module.session .composeMode'); return x && x.tagName; }), 'SPAN');
        // A conversation that started as Agent cannot be switched in place.
        if (await sess.locator('.composeMode').isVisible()) await sess.locator('.composeMode').click({ force: true });
        await pause(250);
        assert.equal(await p.locator('.quickBox.agentModes').count(), 0, 'no mode-switch menu on a started conversation');
        const storedMode = await p.evaluate(() => {
          const st = JSON.parse(localStorage.getItem('ModuHelm-desktop-02') || '{}');
          return Object.values(st.agentMode || {})[0];
        });
        assert.equal(storedMode, 'agent');
        // Real provider context overflow: readable local card, raw JSON only in technical details, no repeated send.
        const beforeOverflow = bodies.length;
        await p.locator('#top [data-a="newpane"]').click();
        await p.locator('[data-a="newmode:0"]:visible').first().click();
        await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.getAttribute('data-a') === 'agentModes');
        const sess2 = p.locator('.module.session').last();
        await sess2.locator('.paneltools .modelbtn').click();
        await p.locator('.choice').filter({ hasText: 'v0.4.1 Mock' }).click();
        await sess2.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).click();
        await sess2.locator('#draft').fill('OVERFLOW_V041');
        await sess2.locator('.composeEnd [data-a="send"]').click();
        await sess2.locator('.harnessRun .ctxError').waitFor();
        await pause(500);
        const errCard = sess2.locator('.harnessRun .ctxError');
        assert.equal(await sess2.locator('.harnessInboxBar').count(), 0, 'failed overflow run is not shown as running');
        assert.equal(await sess2.locator('.composeEnd [data-a^="harnessStop"]').count(), 0, 'failed overflow run has no stop button');
        assert.doesNotMatch(await sess2.locator('.harnessSteps').innerText(), /正在准备/, 'failed run shows no stale preparing placeholder');
        assert.match(await errCard.innerText(), /上下文容量|上下文.*超过/);
        assert.match(await errCard.innerText(), /8,?192|8192/);
        for (const text of ['压缩历史', '优化图片', '调整上下文', '新建会话', 'AI 摘要']) assert.match(await errCard.innerText(), new RegExp(text));
        assert.equal(await errCard.locator('[data-a^="ctxRecover"]').count(), 5);
        await p.screenshot({ path: path.join(ART, 'context-overflow-card.png') });
        const runs = await call('/api/harness/runs');
        const overflowRun = runs.runs.find(r => r.prompt === 'OVERFLOW_V041');
        assert.ok(overflowRun, 'overflow run persisted');
        assert.equal(overflowRun.state, 'failed');
        assert.equal(overflowRun.error?.code, 'CONTEXT_OVERFLOW', 'provider overflow classified for UI/API');
        assert.match(overflowRun.error?.message || '', /上下文|context/i);
        assert.ok(!/invalid_request_error/.test(overflowRun.error?.message || ''), 'raw JSON not primary message');
        assert.equal(bodies.length, beforeOverflow + 1, 'only the original overflow request was sent; no blind retry');
        const jobList = await call('/api/jobs');
        const agentJobs = jobList.filter(j => j.input?.kind === 'chat' && (j.input?.agentRun || /^Agent\s*·/.test(j.input?.title || '')));
        assert.ok(agentJobs.length >= 2, 'expected internal jobs persisted for diagnostics');
        assert.ok(agentJobs.every(j => j.input?.internal === true), 'Harness model calls are marked internal');
        assert.ok(agentJobs.every(j => j.input?.session !== undefined && !String(j.input.session).replaceAll('\\', '/').replace(/\/+$/, '').endsWith('/harness')), 'internal job does not use legacy harness folder as a conversation key');
        assert.deepEqual(errs, [], 'no page errors');
        console.log('PASS agent-v041: one timeline, no pseudo sessions, tool output not a user bubble, no empty stats, fixed session mode, typed overflow card without blind retry');
      } finally { await browser.close(); }
    });
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exit(1); }));

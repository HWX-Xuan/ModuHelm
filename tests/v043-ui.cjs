// v0.4.3 real-browser acceptance: Agent status-bar panels, compact menus,
// collapsible process fold, on-demand toolset loading, budget overlay and file
// change summary. The HTTP model is a deterministic hosted fixture; all UI
// interactions and request payload assertions happen in real Chromium.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ART = path.resolve('artifacts/v0.4.4'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let requests = [];
let server;
let manualLoaded = false;
function sse(res, events) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  for (const [delta, finish, usage] of events) {
    res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish || null }], ...(usage ? { usage } : {}) }) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
}
function startServer(){
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'v043-agent' }] }));
      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        const body = JSON.parse(raw || '{}'), tools = (body.tools || []).map(t => t.function.name);
        const toolMessages = (body.messages || []).filter(m => m.role === 'tool');
        requests.push({ tools, toolMessages: toolMessages.map(m => m.name || m.tool_call_id || ''), body });
        const lastUser = [...(body.messages || [])].reverse().find(m => m.role === 'user');
        const manualMode = typeof lastUser?.content === 'string' && lastUser.content.includes('MANUAL_UI_TOOLSET');
        if (manualMode) {
          if ((body.messages || []).at(-1)?.role !== 'tool') {
            // Hold the first manual-mode turn until the user clicks the real
            // "加载" button in the tools panel. The next HTTP request must then
            // carry write_file, proving the UI action changed the request.
            const release = () => {
              if (!manualLoaded) return setTimeout(release, 40);
              sse(res, [
                [{ reasoning_content: '用户已从工具面板手动加载写入工具包。', content: '准备通过刚加载的工具写入文件。' }],
                [{ tool_calls: [{ index: 0, id: 'call-manual-write', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'manual.txt', content: '手动加载已生效\n' }) } }] }],
                [{}, 'tool_calls', { prompt_tokens: 18, completion_tokens: 7, total_tokens: 25 }]
              ]);
            };
            release();
          } else if (toolMessages.length === 1) {
            // The original request was already in flight. Only a fresh call
            // on the next model step is allowed to write.
            sse(res, [
              [{tool_calls:[{index:0,id:'call-retry-declared',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'manual.txt',content:'手动加载已生效\n'})}}]}],
              [{},'tool_calls',{prompt_tokens:22,completion_tokens:7,total_tokens:29}]
            ])
          } else {
            sse(res, [
              [{ reasoning_content: '手动加载的工具已可用，文件写入成功。', content: '手动加载已生效。' }],
              [{}, 'stop', { prompt_tokens: 26, completion_tokens: 8, total_tokens: 34 }]
            ]);
          }
          return;
        }
        if (!toolMessages.length) {
          sse(res, [
            [{ reasoning_content: '先确认是否需要写入工具。', content: '我先检查工作区，然后准备写入工具。' }],
            [{ tool_calls: [{ index: 0, id: 'call-load-write', type: 'function', function: { name: 'load_toolset', arguments: JSON.stringify({ name: 'write' }) } }] }],
            [{}, 'tool_calls', { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 }]
          ]);
        } else if (toolMessages.length === 1) {
          sse(res, [
            [{ reasoning_content: '写入工具已经加入下一轮请求。', content: '工具已加载，开始创建文件。' }],
            [{ tool_calls: [{ index: 0, id: 'call-write-file', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.txt', content: '你好 v0.4.3\n第二行\n' }) } }] }],
            [{}, 'tool_calls', { prompt_tokens: 35, completion_tokens: 10, total_tokens: 45 }]
          ]);
        } else {
          // Hold the final turn open briefly so the real active-run DOM can be
          // inspected after write_file has finished but before final_text lands.
          setTimeout(() => sse(res, [
            [{ reasoning_content: '文件已写入，补充最终说明。', content: '已创建 hello.txt。' }],
            [{}, 'stop', { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 }]
          ]), 1500);
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve());
  });
}
(async () => {
  await startServer();
  try {
    await start(async ({ base, call, token, management, dir, pause: wait }) => {
      const work = path.join(dir, 'v043-work'); fs.mkdirSync(work, { recursive: true });
      const model = await call('/api/models', { name: 'V043 Agent Fixture', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'v043-agent' });
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1500, height: 960 }, acceptDownloads: true });
      const p = await ctx.newPage(); const errs = [], dialogs = [];
      p.on('pageerror', e => errs.push(String(e)));
      p.on('console', m => { if (m.type() === 'error' && !/Content Security Policy|Loading the font /.test(m.text())) errs.push('console: ' + m.text()); });
      p.on('dialog', d => { dialogs.push(d.type()); d.dismiss().catch(() => {}); });
      p.setDefaultTimeout(25000);
      try {
        await p.addInitScript(k=>{window.__mhAdmin=Promise.resolve(k)},await management())
        await p.goto(base + '/#' + token); await p.waitForSelector('.module.session');
        const sess = p.locator('.module.session').first();
        await sess.locator('.paneltools .modelbtn').click(); await p.locator('.choice').filter({ hasText: 'V043 Agent Fixture' }).click();
        await sess.locator('.paneltools .modelbtn').filter({ hasText: 'V043 Agent Fixture' }).waitFor();

        // Compact mode menu: narrow, 3 single-line items, no long explanatory card.
        await sess.locator('.composeMode').click();
        const modeMenu = p.locator('.quickBox.agentModes'); await modeMenu.waitFor();
        const modeBox = await modeMenu.boundingBox();
        assert.ok(modeBox.width <= 250, 'mode menu should be narrow, got ' + modeBox.width);
        assert.equal(await modeMenu.locator('.harnessModeItem').count(), 3);
        assert.equal((await modeMenu.innerText()).includes('新 Agent 会话默认工作区内修改'), false);
        await wait(260); await p.screenshot({ path: path.join(ART, 'v043-mode-menu.png') });
        await modeMenu.locator('.harnessModeItem').filter({ hasText: /^Agent$/ }).click();
        await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.textContent.includes('Agent'));
        const statusNav = sess.locator('.paneltools .harnessStatusNav');
        await statusNav.waitFor();
        assert.deepEqual((await statusNav.locator('.harnessNavBtn').allInnerTexts()).map(x => x.trim().replace(/\s+/g, ' ')), ['轨迹', '上下文', '工具', '记忆']);

        // Compact permission menu and custom dialog setup (test workspace only).
        await sess.locator('.harnessPermBtn').click();
        const permMenu = p.locator('.quickBox.harnessPerm'); await permMenu.waitFor();
        const permBox = await permMenu.boundingBox();
        assert.ok(permBox.width <= 240, 'permission menu should be narrow, got ' + permBox.width);
        assert.equal(await permMenu.locator('.harnessModeItem').count(), 4);
        const fullIcon=permMenu.locator('[data-a="harnessPermMode:full"] > svg:first-child')
        assert.equal(await fullIcon.count(),1)
        assert(await fullIcon.isVisible())
        assert.match(await fullIcon.getAttribute('class'),/shield-alert/)
        const permText = await permMenu.innerText();
        assert.equal(/工作区：|当前只契约式|更换工作区/.test(permText), false, 'permission menu must not show workspace path or explanation paragraphs');
        await wait(260); await p.screenshot({ path: path.join(ART, 'v043-permission-menu.png') });
        await permMenu.locator('.harnessModeItem').filter({ hasText: '自定义选项' }).click();
        const win = p.locator('.win7[data-win="harnessPerm"]'); await win.waitFor();
        await win.locator('#harnessPermDirs').fill(work);
        await win.locator('#harnessPermWrite').check();
        await win.locator('[data-a="harnessPermSave"]').click(); await win.waitFor({ state: 'detached' });
        await p.waitForFunction(() => document.querySelector('.module.session .harnessPermBtn')?.textContent.includes('自定义'));

        await sess.locator('#draft').fill('请创建 hello.txt');
        await sess.locator('.composeEnd [data-a="send"]').click();
        const runningSummary = sess.locator('.harnessFileSummary.streaming'); await runningSummary.waitFor();
        assert.match(await runningSummary.innerText(), /该智能体修改了 1 个文件\s*\+2\s*-0/);
        assert.equal(await sess.locator('.harnessChangeCard').count(), 0, 'detailed change card only after completion');
        assert.equal(await sess.locator('.harnessRunControls').count(), 0, 'no duplicate active stop row while running');
        assert.equal(await sess.locator('.composeEnd .send').count(), 1, 'only composer stop/send control remains');
        assert.equal(await sess.locator('.composeEnd [data-a^="harnessStop:"]').count(), 1, 'composer stop targets the whole Agent run, not a generic chat job');
        assert.equal(await sess.locator('.harnessThread [data-a^="harnessStop:"]').count(), 0, 'no stop button inside the running answer');
        await p.screenshot({ path: path.join(ART, 'v043-streaming-file-summary.png') });
        await sess.locator('.harnessFinal').filter({ hasText: '已创建 hello.txt。' }).waitFor();
        assert.equal((await sess.locator('#draft').innerText()).trim(), '', 'accepted Agent turn clears the composer');
        assert.equal(requests.length, 3, 'load_toolset + write_file + final');
        assert.deepEqual(requests[0].tools.sort(), ['list_dir', 'load_toolset', 'preview_write', 'read_file', 'search_files'].sort());
        assert.ok(requests[1].tools.includes('write_file'));
        assert.equal(requests[1].tools.includes('run_terminal'), false, 'disabled custom terminal group must not be sent');
        assert.ok(requests[2].tools.some(n => n === 'write_file'));
        assert.ok(requests[2].tools.includes('read_file'));
        assert.equal(requests[1].toolMessages.length, 1);
        assert.equal(requests[2].toolMessages.length, 2);
        assert.equal(fs.readFileSync(path.join(work, 'hello.txt'), 'utf8'), '你好 v0.4.3\n第二行\n');
        assert.ok(fs.existsSync(path.join(work, 'hello.txt')));

        // File change summary at the end of the answer.
        const change = sess.locator('.harnessChangeCard'); await change.waitFor();
        assert.match(await change.innerText(), /已编辑 1 个文件/);
        assert.match(await change.innerText(), /\+2/);
        assert.match(await change.innerText(), /hello\.txt/);
        await change.locator('.harnessChangeFile > summary').click();
        assert.match(await change.locator('.harnessChangeDiff').innerText(), /你好 v0\.4\.3/);
        assert.equal(await sess.locator('.harnessRunControls').count(), 0, 'active run stop row must not render');
        assert.equal(await sess.locator('.harnessToolbar button').count(), 0, 'old trace/diff/context/memory toolbar buttons moved to top bar');

        // Light process fold: closed hides tools and small thinks, keeps prose + final.
        const proc = sess.locator('.harnessProcess').first();
        if (await proc.evaluate(e => e.open)) { await proc.locator(':scope > summary').click(); await wait(120); }
        assert.equal(await proc.evaluate(e => e.open), false);
        const firstTool = sess.locator('.agentTool').first(); await firstTool.waitFor({ state: 'attached' });
        assert.equal(await firstTool.evaluate(e => getComputedStyle(e).display), 'none');
        assert.equal(await sess.locator('.simpleThink').first().evaluate(e => getComputedStyle(e).display), 'none');
        assert.equal(await sess.locator('.harnessIntermediate').first().isVisible(), true, 'intermediate prose stays visible when collapsed');
        assert.equal(await sess.locator('.harnessFinal').isVisible(), true);
        const procStyle = await proc.evaluate(e => { const s = getComputedStyle(e); return { border: s.borderTopWidth, bg: s.backgroundColor, radius: s.borderTopLeftRadius }; });
        assert.equal(procStyle.border, '0px'); assert.match(procStyle.bg, /rgba\(0, 0, 0, 0\)|transparent/); assert.match(procStyle.radius, /^0(px)?$/);
        await proc.locator(':scope > summary').click(); await wait(100);
        assert.equal(await firstTool.isVisible(), true, 'expanded process reveals tool cards');
        await p.screenshot({ path: path.join(ART, 'v043-process-expanded.png') });
        await proc.locator(':scope > summary').click(); await wait(80);

        // Trace panel is structured (not a raw JSON popup), with a JSON download shortcut.
        await statusNav.locator('button').filter({ hasText: '轨迹' }).click();
        const trace = p.locator('.harnessInfoPanel[data-view="trace"]'); await trace.waitFor();
        const sid = await trace.getAttribute('data-harness-info');
        assert.equal(await trace.getAttribute('data-harness-info'),await sess.getAttribute('data-panel'));
        assert.ok(await trace.locator('.hxStep').count() >= 5);
        assert.match(await trace.innerText(), /模型调用|工具/);
        assert.match(await trace.innerText(), /写入文件/);
        const find = trace.locator('.traceFind input');
        await find.fill('你好 v0.4.3');
        const write = trace.locator('.hxStep.tool:visible').filter({hasText:'你好 v0.4.3'});
        assert.equal(await trace.locator('.hxStep.tool:visible').count(), 1);
        assert.equal(await write.count(), 1);
        await write.locator('summary').click();
        assert.match(await write.locator('.hxStepBody').innerText(), /hello\.txt/);
        await find.fill('');
        assert.ok(await trace.locator('.traceLane.model i').count() >= 3);
        assert.ok(await trace.locator('.traceLane.tool i').count() >= 1);
        await write.locator('summary').click();
        const traceModelDur = await trace.locator('.hxStep.model .hxDur').allInnerTexts();
        assert.ok(traceModelDur.length > 0 && traceModelDur.every(x => x.trim() !== '—' && /\d/.test(x)), 'model-step durations are displayed, not blank: ' + JSON.stringify(traceModelDur));
        assert.equal(await p.locator('.win7[data-win="harnessView"]').count(), 0, 'trace must be an in-session panel, not the old JSON dialog');
        await p.screenshot({ path: path.join(ART, 'v043-trace-panel.png') });
        const [download] = await Promise.all([p.waitForEvent('download'), trace.locator('[data-a^="harnessJson:"]').click()]);
        assert.match(download.suggestedFilename(), /^moduhelm-trace-.*\.json$/);
        const dlPath = await download.path(); const exported = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
        assert.equal(exported.kind, 'trace'); assert.ok(exported.runs.length >= 1); assert.ok(exported.runs[0].steps.some(s => s.name === 'write_file'));
        assert.ok(exported.runs.some(run => run.steps.some(s => s.type === 'model' && Number.isFinite(s.durationMs))), 'exported model step has real durationMs');
        await wait(1800); // allow the toast to settle for screenshots

        // Context panel: immediate policy cache, inline custom rules, real budget overlay (no prompt()).
        await statusNav.locator('button').filter({ hasText: '上下文' }).click();
        const ctxPanel = p.locator('.harnessInfoPanel[data-view="context"]'); await ctxPanel.waitFor();
        assert.equal(await ctxPanel.locator('.ctxManage').count(), 1);
        assert.equal((await ctxPanel.locator('.ctxPolicyRow').innerText()).includes('自动裁剪：开'), true);
        const summaryBtn=p.locator('[data-a="ctxAiSummary"]:visible').first()
        await summaryBtn.click()
        const picker=p.locator('.paneConfirm [aria-label="选择摘要模型"] select')
        await picker.waitFor()
        assert(await picker.locator('option').count()>0)
        await picker.press('Escape')
        await picker.waitFor({state:'detached'})
        await ctxPanel.locator('[data-a="ctxBudget"]').click();
        const pop = p.locator('.quickBox.ctxBudget'); await pop.waitFor();
        assert.equal(await p.locator('dialog[open]').count(), 0);
        await pop.locator('#ctxBudgetCap').fill('4096');
        await pop.locator('#ctxBudgetReserve').fill('256');
        await pop.locator('#ctxBudgetImage').fill('512');
        await wait(260); await p.screenshot({ path: path.join(ART, 'v043-budget-overlay.png') });
        await pop.locator('[data-a="ctxBudgetSave"]').click(); await pop.waitFor({ state: 'detached' });
        await p.waitForFunction(() => document.querySelector('.harnessInfoPanel .ctxBudgetFacts')?.textContent.includes('4,096'));
        let policy = (await call('/api/context/policy?session=' + encodeURIComponent(sid) + '&model=' + encodeURIComponent(model.id))).policy;
        assert.equal(policy.limit, 4096); assert.equal(policy.reserveOutput, 256); assert.equal(policy.imageTokenLimit, 512);
        await ctxPanel.locator('[data-a="ctxPolicy"][data-p="basic"]').click();
        await p.waitForFunction(() => document.querySelector('.harnessInfoPanel [data-a="ctxPolicy"][data-p="basic"]')?.classList.contains('sel'));
        policy = (await call('/api/context/policy?session=' + encodeURIComponent(sid) + '&model=' + encodeURIComponent(model.id))).policy;
        assert.equal(policy.policy, 'basic');
        await ctxPanel.locator('[data-a="ctxPolicy"][data-p="custom"]').click();
        await ctxPanel.locator('.ctxCustomBox').waitFor();
        const toolOutputRow = ctxPanel.locator('.ctxCustomRow').filter({ hasText: '裁剪过长工具输出' });
        await toolOutputRow.locator('input').uncheck();
        await p.waitForFunction(() => { const c = [...document.querySelectorAll('.harnessInfoPanel .ctxCustomRow')].find(x => x.textContent.includes('裁剪过长工具输出')); return c && !c.querySelector('input').checked; });
        // The checkbox unchecks immediately on click; ctxCustomToggle persists
        // asynchronously. Wait for the authoritative server policy rather than
        // racing the save request (release build revealed this test race).
        for (let i = 0; i < 60; i++) {
          policy = (await call('/api/context/policy?session=' + encodeURIComponent(sid) + '&model=' + encodeURIComponent(model.id))).policy;
          if (policy.policy === 'custom' && policy.custom.toolOutputs === false) break;
          await pause(50);
        }
        assert.equal(policy.policy, 'custom'); assert.equal(policy.custom.toolOutputs, false);
        await ctxPanel.locator('[data-a="ctxAutoRules"]').click();
        await p.waitForFunction(() => document.querySelector('.harnessInfoPanel [data-a="ctxAutoRules"]')?.textContent.includes('关'));
        policy = (await call('/api/context/policy?session=' + encodeURIComponent(sid) + '&model=' + encodeURIComponent(model.id))).policy;
        assert.equal(policy.autoRules, false);
        await ctxPanel.locator('[data-a="ctxAutoRules"]').click();
        await p.waitForFunction(() => document.querySelector('.harnessInfoPanel [data-a="ctxAutoRules"]')?.textContent.includes('开'));
        // Context versions/reload/restore must work inside the new Agent overlay,
        // not only in the legacy dock context panel.
        const oldVer = await call('/api/context/versions', { action: 'save', session: sid, text: 'AUDIT_OLD_SUMMARY', source: 'manual' });
        await ctxPanel.locator('[data-a="ctxReload"]').click();
        await p.waitForFunction(() => document.querySelector('.harnessInfoPanel[data-view="context"]')?.innerText.includes('AUDIT_OLD_SUMMARY'));
        const newVer = await call('/api/context/versions', { action: 'save', session: sid, text: 'AUDIT_NEW_SUMMARY', source: 'manual' });
        await ctxPanel.locator('[data-a="ctxReload"]').click();
        await p.waitForFunction(() => { const t = document.querySelector('.harnessInfoPanel[data-view="context"]')?.innerText || ''; return t.includes('AUDIT_OLD_SUMMARY') && t.includes('AUDIT_NEW_SUMMARY'); });
        assert.equal(await ctxPanel.locator('.ctxVersion.active').filter({ hasText: 'AUDIT_NEW_SUMMARY' }).count(), 1);
        let versionsNow = (await call('/api/context/versions')).versions;
        assert.equal(versionsNow.find(v => v.id === newVer.id)?.active, true);
        await ctxPanel.locator('.ctxVersion').filter({ hasText: 'AUDIT_OLD_SUMMARY' }).locator('[data-a="ctxVerRestore"]').click();
        await p.waitForFunction(() => { const rows = [...document.querySelectorAll('.harnessInfoPanel[data-view="context"] .ctxVersion')]; const old = rows.find(x => x.textContent.includes('AUDIT_OLD_SUMMARY')), nw = rows.find(x => x.textContent.includes('AUDIT_NEW_SUMMARY')); return old?.classList.contains('active') && nw && !nw.classList.contains('active'); });
        versionsNow = (await call('/api/context/versions')).versions;
        assert.equal(versionsNow.find(v => v.id === oldVer.id)?.active, true);
        assert.equal(versionsNow.find(v => v.id === newVer.id)?.active, false);
        const [ctxDownload] = await Promise.all([p.waitForEvent('download'), ctxPanel.locator('[data-a^="harnessJson:"]').click()]);
        const ctxExport = JSON.parse(fs.readFileSync(await ctxDownload.path(), 'utf8'));
        assert.equal(ctxExport.kind, 'context'); assert.equal(ctxExport.policy.limit, 4096);
        assert.ok(ctxExport.contextVersions?.some(v => v.id === oldVer.id)); assert.ok(ctxExport.latestRun?.steps?.length > 0); assert.ok(ctxExport.latestJob?.context);
        await wait(1800);
        await p.screenshot({ path: path.join(ART, 'v043-context-panel.png') });

        // Tools panel has base tools, on-demand groups, and status for this run.
        await statusNav.locator('button').filter({ hasText: '工具' }).click();
        const toolsPanel = p.locator('.harnessInfoPanel[data-view="tools"]'); await toolsPanel.waitFor();
        await toolsPanel.locator('.hxToolCard').first().waitFor();
        assert.equal(await toolsPanel.locator('.hxToolCard').count(), 4);
        assert.equal(await toolsPanel.locator('.hxChip').count() >= 10, true);
        const toolsText = await toolsPanel.innerText();
        assert.match(toolsText, /写入文件/); assert.match(toolsText, /已加载到本次运行/); assert.match(toolsText, /当前权限 \/ 预设不允许/);
        const [toolsDownload] = await Promise.all([p.waitForEvent('download'), toolsPanel.locator('[data-a^="harnessJson:"]').click()]);
        const toolsExport = JSON.parse(fs.readFileSync(await toolsDownload.path(), 'utf8'));
        assert.equal(toolsExport.kind, 'tools'); assert.equal(toolsExport.catalog.toolsets.length, 4); assert.ok(toolsExport.catalog.baseTools.includes('read_file'));
        assert.ok(toolsExport.runs?.some(run => (run.loadedToolsets || []).includes('write')));
        await wait(1800);
        await p.screenshot({ path: path.join(ART, 'v043-tools-panel.png') });

        // Memory button still opens the existing dialog.
        await statusNav.locator('button').filter({ hasText: '记忆' }).click();
        const mem = p.locator('.win7[data-memory-session]'); await mem.waitFor();
        assert.match(await mem.innerText(), /记忆/);
        assert.deepEqual(await mem.locator('#harnessMemScope option').allInnerTexts(), ['当前会话', '授权目录', '全局']);
        await mem.locator('#harnessMemText').fill('AUDIT_MEMORY_UI');
        await mem.locator('[data-a="harnessMemSave"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.win7[data-memory-session] .harnessMemoryRow')].some(r => r.textContent.includes('AUDIT_MEMORY_UI')));
        const memSaved = mem;
        await memSaved.locator('.harnessMemoryRow').filter({ hasText: 'AUDIT_MEMORY_UI' }).locator('[data-a^="harnessMemDelete:"]').click();
        await p.waitForFunction(() => ![...document.querySelectorAll('.win7[data-memory-session] .harnessMemoryRow')].some(r => r.textContent.includes('AUDIT_MEMORY_UI')));
        await p.locator('.win7[data-memory-session]').locator('[data-a="winX"]').click(); await p.locator('.win7[data-memory-session]').waitFor({ state: 'detached' });

        // A manual "加载" click inside the tools panel must update the run and
        // include the toolset in the very next model request (real browser).
        await toolsPanel.locator('[data-a^="closeInspector:"]').click(); await toolsPanel.waitFor({ state: 'detached' });
        manualLoaded = false;
        const manualStart = requests.length;
        await sess.locator('#draft').fill('MANUAL_UI_TOOLSET');
        await sess.locator('.composeEnd [data-a="send"]').click();
        await statusNav.locator('button').filter({ hasText: '工具' }).click();
        const activeTools = p.locator('.harnessInfoPanel[data-view="tools"]'); await activeTools.waitFor();
        await activeTools.locator('.hxToolCard').first().waitFor();
        const writeCard = activeTools.locator('.hxToolCard').filter({ hasText: '写入文件' });
        const loadBtn = writeCard.locator('[data-a^="harnessToolsetLoad:"]'); await loadBtn.waitFor();
        assert.match(await writeCard.innerText(), /按需：模型需要时会加载/);
        await loadBtn.click();
        await p.waitForFunction(() => { const c = [...document.querySelectorAll('.harnessInfoPanel[data-view="tools"] .hxToolCard')].find(x => x.textContent.includes('写入文件')); return c?.textContent.includes('已加载到本次运行'); });
        manualLoaded = true;
        await sess.locator('.harnessFinal').filter({ hasText: '手动加载已生效。' }).waitFor();
        const manualReqs = requests.slice(manualStart);
        assert.ok(manualReqs.length >= 2, 'manual load starts a second real model turn');
        assert.equal(manualReqs[0].tools.includes('write_file'), false);
        assert.equal(manualReqs.length,3)
        assert.match(manualReqs[1].body.messages.at(-1).content,/TOOL_NOT_LOADED/)
        assert(manualReqs[1].tools.includes('write_file'))
        assert.equal(JSON.parse(manualReqs[2].body.messages.at(-1).content).verified,true)
        assert.ok(manualReqs.at(-1).tools.includes('write_file'), 'manually loaded tool is sent in the next request');
        assert.equal(fs.readFileSync(path.join(work, 'manual.txt'), 'utf8'), '手动加载已生效\n');

        assert.deepEqual(dialogs, [], 'no browser-native prompt/confirm/alert should appear');
        assert.deepEqual(errs, []);
        await wait(350);
        assert.equal(await mem.count(), 0, 'memory dialog closes and stays closed');
        await p.screenshot({ path: path.join(ART, 'v043-final.png') });
        fs.writeFileSync(path.join(ART, 'v043-ui-result.json'), JSON.stringify({ passed: true, requests: requests.map(r => r.tools), sid, policy, change: await sess.locator('.harnessChangeCard').first().innerText(), manualRequestTools: manualReqs.map(r => r.tools), modeMenuWidth: modeBox.width, permissionMenuWidth: permBox.width }, null, 2));
        console.log('PASS v043-ui: compact menus, in-session trace/context/tools/memory, real budget overlay, on-demand toolset, file change summary');
      } finally { await ctx.close(); await browser.close(); }
    });
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exit(1); });

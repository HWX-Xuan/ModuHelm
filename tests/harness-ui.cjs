// v0.4.0 real desktop UI path: switch 聊天→Agent, retain draft, choose a temporary
// directory permission, send a run, approve an inline terminal request, read the
// folded process and Markdown/KaTeX result, and verify completed rounds auto-collapse.
const { start } = require('./helper.cjs');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ART = path.resolve('artifacts/v0.4.0'); fs.mkdirSync(ART, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let requests = 0;
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) {
    return res.end(JSON.stringify({ object: 'list', data: [{ id: 'ui-harness' }] }));
  }
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    const body = JSON.parse(raw || '{}'); requests++;
    const msgs = body.messages || [];
    const tools = msgs.filter(m => m.role === 'tool');
    const send = (delta, finish = null, usage = null) => res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish }], ...(usage ? { usage } : {}) }) + '\n\n');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (!tools.length) {
      send({ reasoning_content: '先检查 **环境**。\n\n$$\nx^2\n$$' });
      const termArg = JSON.stringify({ command: "Write-Output 'UI_HELLO'" });
      send({ tool_calls: [{ index: 0, id: 'ui_call', type: 'function', function: { name: 'run_terminal', arguments: termArg.slice(0, 18) } }] });
      send({ tool_calls: [{ index: 0, function: { arguments: termArg.slice(18) } }] }, 'tool_calls', { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 });
      res.end('data: [DONE]\n\n'); return;
    }
    send({ reasoning_content: '检查 **终端结果**。' });
    send({ content: '## UI 完成\n\n**批准已生效**，结果是 `UI_HELLO`。\n\n$$\na^2+b^2=c^2\n$$' });
    send({}, 'stop', { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 });
    res.end('data: [DONE]\n\n');
  });
});
server.listen(0, '127.0.0.1', () => {
  (async () => {
   try {
    await start(async ({ base, call, token, pause: wait, dir }) => {
      const work = path.join(dir, 'ui-work'); fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, 'note.txt'), 'UI fixture\n');
      const model = await call('/api/models', { name: 'UI Harness Model', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'ui-harness' });
      const browser = await chromium.launch();
      const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 } });
      const p = await ctx.newPage(); const errs = [];
      p.on('pageerror', e => errs.push(String(e))); p.setDefaultTimeout(15000);
      try {
        await p.goto(base + '/#' + token);
        await p.waitForSelector('.module.session');
        const sess = p.locator('.module.session').first();
        await sess.locator('.paneltools .modelbtn').click();
        await p.locator('.choice').filter({ hasText: 'UI Harness Model' }).click();
        await sess.locator('.paneltools .modelbtn:has-text("UI Harness Model")').waitFor();
        // Mode menu must be the composer entry. Draft and model survive switching.
        await sess.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).click();
        await p.waitForFunction(() => document.querySelector('.module.session .composeMode')?.textContent.includes('Agent'));
        await sess.locator('#draft').fill('保留草稿');
        await sess.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: '询问' }).click();
        assert.equal(await sess.locator('#draft').inputValue(), '保留草稿');
        await sess.locator('.composeMode').click();
        await p.locator('.quickBox.agentModes .harnessModeItem').filter({ hasText: 'Agent' }).click();
        assert.equal(await sess.locator('#draft').inputValue(), '保留草稿');
        // Permission dialog: explicit directory mode + temporary directory.
        await sess.locator('.harnessPermBtn').click();
        const win = p.locator('.win7[data-win="harnessPerm"]'); await win.waitFor();
        await win.locator('#harnessPermMode').selectOption('directory');
        await win.locator('#harnessPermDirs').fill(work);
        await win.locator('[data-a="harnessPermSave"]').click();
        await win.waitFor({ state: 'detached' });
        await p.waitForFunction(() => document.querySelector('.module.session .harnessPermBtn')?.textContent.includes('指定目录修改'));
        await sess.locator('#draft').fill('UI_FLOW');
        await sess.locator('.composeEnd [data-a="send"]').click();
        await sess.locator('.harnessThread .harnessUser').filter({ hasText: 'UI_FLOW' }).waitFor();
        const approval = sess.locator('.harnessApproval'); await approval.waitFor();
        assert.match(await approval.innerText(), /需要你的授权|运行终端/);
        assert.equal(await approval.locator('[data-a^="harnessApprove:"]').count(), 3, 'allow once / allow session scope / deny');
        await p.screenshot({ path: path.join(ART, 'harness-approval.png') });
        await approval.locator('[data-a$="|allow_once"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.module.session .harnessFinal strong')].some(e => e.textContent.includes('批准已生效')));
        await p.waitForFunction(() => !!document.querySelector('.module.session .harnessFinal .katex'));
        await p.waitForFunction(() => !document.querySelector('.module.session [data-a^="harnessStop"]'));
        assert.equal(requests, 2, 'one tool-call response + one final response, approval did not resend');
        const proc = sess.locator('.harnessProcess').first();
        assert.equal(await proc.evaluate(e => e.open), false, 'finished task auto-collapses overview');
        await proc.locator(':scope > summary').click(); await wait(80);
        assert.equal(await proc.evaluate(e => e.open), true);
        await wait(800);
        assert.equal(await proc.evaluate(e => e.open), true, 'manual expanded overview survives polling refreshes');
        const turn = proc.locator('.harnessTurn').first();
        assert.equal(await turn.evaluate(e => e.open), false, 'finished turn auto-collapses inside the overview');
        await turn.locator(':scope > summary').click(); await wait(60);
        assert.match(await turn.innerText(), /第 1 轮/);
        const tool = proc.locator('.agentTool').first();
        await tool.locator(':scope > summary').click(); await wait(60);
        assert.match(await tool.innerText(), /UI_HELLO/, 'real terminal output is shown in the expanded step');
        const think = proc.locator('.thinking').first();
        assert.match(await think.innerText(), /已思考/);
        await think.locator('.thinkHead').click(); await wait(90);
        assert.ok(await think.locator('.thinkBody strong').count() > 0, 'reasoning is rendered as Markdown');
        assert.ok(await think.locator('.thinkBody .katex').count() > 0, 'reasoning supports KaTeX');
        const style = await think.locator('.thinkHead').evaluate(e => { const s = getComputedStyle(e); return { bg: s.backgroundColor, border: s.borderTopWidth, style: s.borderTopStyle, radius: s.borderTopLeftRadius }; });
        assert.match(style.bg, /rgba\(0, 0, 0, 0\)|transparent/);
        assert.equal(style.border, '0px'); assert.equal(style.style, 'none'); assert.match(style.radius, /^0(px)?$/);
        const final = sess.locator('.harnessFinal').last();
        assert.ok(await final.locator('strong').count() > 0);
        assert.ok(await final.locator('.katex').count() > 0);
        // Per-session auxiliary views are real dialogs fed from persisted runs, never another session.
        await sess.locator('.harnessToolbar button').filter({ hasText: '轨迹' }).click();
        const view = p.locator('.win7[data-win="harnessView"]'); await view.waitFor();
        assert.match(await view.innerText(), /UI_FLOW[\s\S]*run_terminal[\s\S]*ui_call/);
        await view.locator('[data-a="winX"]').click(); await view.waitFor({ state: 'detached' });
        await sess.locator('.harnessToolbar button').filter({ hasText: '计划' }).click();
        await view.waitFor();
        await view.locator('#harnessPlanText').fill('1. 核对 UI_HELLO\n2. 汇报结果');
        await view.locator('[data-a="harnessPlanSave"]').click();
        assert.equal(await p.locator('.win7[data-win="harnessView"]').count(), 1, 'saving plan keeps the plan dialog open');
        await view.locator('[data-a="winX"]').click(); await view.waitFor({ state: 'detached' });
        // Preset manager: local creation, JSON export, import forced to read-only ceiling, delete.
        await sess.locator('.harnessPermBtn').click();
        const permWin = p.locator('.win7[data-win="harnessPerm"]'); await permWin.waitFor();
        await permWin.locator('[data-a="harnessPresetManage"]').click();
        const presetWin = p.locator('.win7[data-win="harnessPresetEdit"]'); await presetWin.waitFor();
        await presetWin.locator('[data-a="harnessPresetNew"]').click();
        await presetWin.locator('#harnessPresetName').fill('UI 本地预设');
        await presetWin.locator('#harnessPresetDescription').fill('界面创建的本地预设');
        await presetWin.locator('#harnessPresetRole').fill('你是 UI 测试助手');
        await presetWin.locator('#harnessPresetSystem').fill('只使用已授权的工具。');
        await presetWin.locator('.harnessPresetTool[value="read_file"]').check();
        await presetWin.locator('[data-a="harnessPresetSave"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.win7[data-win="harnessPresetEdit"] #harnessPresetPick option')].some(o => o.textContent.includes('UI 本地预设')));
        await presetWin.locator('details summary').click();
        await presetWin.locator('[data-a="harnessPresetExport"]').click();
        const exported = JSON.parse(await presetWin.locator('#harnessPresetJson').inputValue());
        assert.equal(exported.name, 'UI 本地预设'); assert.deepEqual(exported.tools, ['read_file']); assert.equal(exported.permission.mode, 'read');
        await presetWin.locator('#harnessPresetJson').fill(JSON.stringify({ name: '导入上限测试', role: '导入角色', tools: ['read_file', 'not_a_tool'], permission: { mode: 'full', custom: { read: true, write: true, terminal: true, models: true } } }));
        await presetWin.locator('[data-a="harnessPresetImport"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.win7[data-win="harnessPresetEdit"] #harnessPresetPick option')].some(o => o.textContent.includes('导入上限测试')));
        assert.equal(await presetWin.locator('#harnessPresetPermMode').inputValue(), 'read', 'imported preset cap is forced to read-only');
        assert.equal(await presetWin.locator('.harnessPresetTool[value="read_file"]').isChecked(), true);
        assert.equal(await presetWin.locator('.harnessPresetTool:checked').count(), 1, 'unknown imported tools are ignored');
        await presetWin.locator('[data-a="harnessPresetDelete"]').click();
        await p.waitForFunction(() => ![...document.querySelectorAll('.win7[data-win="harnessPresetEdit"] #harnessPresetPick option')].some(o => o.textContent.includes('导入上限测试')));
        await presetWin.locator('[data-a="harnessPresetClose"]').click(); await presetWin.waitFor({ state: 'detached' });
        // Memory manager: manual create/edit/disable/delete through the real UI.
        await sess.locator('.harnessToolbar button').filter({ hasText: '记忆' }).click();
        const memWin = p.locator('.win7[data-win="harnessView"]'); await memWin.waitFor();
        await memWin.locator('#harnessMemText').fill('UI_MEM_CREATED');
        await memWin.locator('[data-a="harnessMemSave"]').click();
        let memRow = memWin.locator('.harnessMemoryRow').filter({ hasText: 'UI_MEM_CREATED' });
        await memRow.waitFor();
        await memRow.locator('[data-a^="harnessMemEdit:"]').click();
        await memWin.locator('#harnessMemText').fill('UI_MEM_EDITED');
        await memWin.locator('[data-a="harnessMemSave"]').click();
        memRow = memWin.locator('.harnessMemoryRow').filter({ hasText: 'UI_MEM_EDITED' }); await memRow.waitFor();
        await memRow.locator('[data-a^="harnessMemToggle:"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.win7[data-win="harnessView"] .harnessMemoryRow')].some(r => r.textContent.includes('UI_MEM_EDITED') && r.textContent.includes('已停用')));
        await memWin.locator('.harnessMemoryRow').filter({ hasText: 'UI_MEM_EDITED' }).locator('[data-a^="harnessMemToggle:"]').click();
        await p.waitForFunction(() => [...document.querySelectorAll('.win7[data-win="harnessView"] .harnessMemoryRow')].some(r => r.textContent.includes('UI_MEM_EDITED') && !r.textContent.includes('已停用')));
        await memWin.locator('.harnessMemoryRow').filter({ hasText: 'UI_MEM_EDITED' }).locator('[data-a^="harnessMemDelete:"]').click();
        await p.waitForFunction(() => ![...document.querySelectorAll('.win7[data-win="harnessView"] .harnessMemoryRow')].some(r => r.textContent.includes('UI_MEM_EDITED')));
        await memWin.locator('[data-a="winX"]').click(); await memWin.waitFor({ state: 'detached' });
        await p.screenshot({ path: path.join(ART, 'harness-completed.png') });
        assert.deepEqual(errs, [], 'no page errors during Harness UI flow');
        console.log('PASS harness-ui: real mode switch + draft retention + permission dialog + inline approval + execute + DSH per-turn fold + Markdown/KaTeX (thinking & final) + manual open retention + trace/plan views + preset create/export/import(read-only cap)/delete + memory create/edit/toggle/delete');
      } finally { await browser.close(); }
    });
   } finally { server.close(); }
  })().catch(e => { console.error(e); process.exit(1); });
});

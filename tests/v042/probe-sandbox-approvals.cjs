// Separate one-time approvals, atomic decisions and cancellation.
const { start } = require('../helper.cjs');
const http = require('node:http'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
let scenario = '', cmd1 = '', cmd2 = '';
function final(res, send) { send({ content: '已结束' }); send({}, 'stop', { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }); res.end('data: [DONE]\n\n'); }
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'sbx-approval-mock' }] }));
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
    const b = JSON.parse(raw || '{}'), msgs = b.messages || [], lastUser = msgs.map(m => m.role).lastIndexOf('user'), tools = msgs.slice(lastUser + 1).filter(m => m.role === 'tool');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const send = (d, f = null, u = null) => res.write('data: ' + JSON.stringify({ choices: [{ delta: d, finish_reason: f }], ...(u ? { usage: u } : {}) }) + '\n\n');
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    const emitCall = (command, escalate = false, id = 'c1') => { send({ tool_calls: [{ index: 0, id, type: 'function', function: { name: 'run_terminal', arguments: JSON.stringify(escalate ? { command, escalate_to: 'full', reason: '需要写入工作区外的验收文件' } : { command, timeout_ms: 15000 }) } }] }, 'tool_calls', usage); res.end('data: [DONE]\n\n'); };
    if (tools.length === 0) return emitCall(cmd1);
    const last = String(tools.at(-1).content || '');
    if (/"permissionDenied"\s*:\s*true/.test(last) && !last.includes('PERMISSION_DENIED'))
      return emitCall(tools.length === 3 ? cmd2 : cmd1, true, 'esc' + tools.length);
    if (tools.length === 2 && scenario === 'session') return emitCall(cmd2,false,'c2');
    return final(res, send);
  });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tool = r => (r.steps || []).find(s => s.type === 'tool');
async function waitState(call, id, want, timeout = 40000) {
  const t = Date.now(); let r;
  while (Date.now() - t < timeout) { r = (await call('/api/harness/runs/' + id)).run; if (want.includes(r.state)) return r; await sleep(150); }
  throw Error('timeout waiting ' + want + '; got ' + r?.state + ' ' + JSON.stringify(r?.error) + ' ' + JSON.stringify((r?.steps || []).map(s => [s.type, s.status, s.output])));
}
server.listen(0, '127.0.0.1', async () => {
  try {
    await start(async ({ call, dir }) => {
      const work = path.join(dir, 'workspace'); fs.mkdirSync(work, { recursive: true });
      const model = await call('/api/models', { name: 'Sandbox Approval Probe', source: 'http', base: 'http://127.0.0.1:' + server.address().port + '/v1', remote: 'sbx-approval-mock' });
      const perm = { mode: 'directory', directories: [work] };
      async function startRun(session, prompt, command1, command2, sc) {
        scenario = sc; cmd1 = command1; cmd2 = command2;
 return (await call('/api/harness/runs', { session, mode: 'agent', model: model.id, permission: perm, prompt, messages: [{ role: 'user', content: prompt }], toolsets: ['terminal'] })).id;
      }
      // Escalation never grants the next command.
      const out1 = path.join(dir, 'session-out-1.txt'), out2 = path.join(dir, 'session-out-2.txt');
      let id = await startRun('approve-session', 'session allow', `Set-Content -Path '${out1}' -Value ONE -Encoding utf8`, `Set-Content -Path '${out2}' -Value TWO -Encoding utf8`, 'session');
      let r = await waitState(call, id, ['waiting_approval', 'done', 'failed']);
      assert.equal(r.state, 'waiting_approval'); assert(!fs.existsSync(out1)); assert.equal((await call('/api/harness/approvals')).approvals.find(x => x.id === r.pendingApproval)?.scope, 'terminal:full:set-content');
      const url='/api/harness/approvals/' + r.pendingApproval;
      await assert.rejects(call(url,{decision:'allow_session'}),/仅支持单次批准/);
      const race=await Promise.allSettled([1,2].map(()=>call(url,{decision:'allow_once'})));
      assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
      do {await sleep(120);r=await waitState(call,id,['waiting_approval','failed','done'])} while(url.endsWith(r.pendingApproval));
      assert.equal(r.state,'waiting_approval');assert(!fs.existsSync(out2));
      await call('/api/harness/approvals/'+r.pendingApproval,{decision:'allow_once'});
      r = await waitState(call, id, ['done', 'failed']);
      assert.equal(r.state, 'done', JSON.stringify(r.error)); assert(fs.existsSync(out1)); assert(fs.existsSync(out2), 'separate approval');
      const attempts = r.steps.filter(s => s.type === 'tool')
      assert.equal(attempts.length,4)
      for(const i of [0,2]){
        assert.equal(attempts[i].output.sandboxEnforced,true)
        assert.equal(attempts[i].output.permissionDenied,true)
        assert.equal(attempts[i+1].output.sandboxEnforced,false)
        assert.equal(attempts[i+1].output.exitCode,0)
      }
      // 2) same session, different command prefix -> must wait for a NEW approval.
      const out3 = path.join(dir, 'session-out-3.txt');
      id = await startRun('approve-session', 'mismatch', `Add-Content -Path '${out3}' -Value THREE -Encoding utf8`, `Add-Content -Path '${out3}' -Value THREE -Encoding utf8`, 'mismatch');
      r = await waitState(call, id, ['waiting_approval', 'done', 'failed']);
      assert.equal(r.state, 'waiting_approval', 'different command prefix must re-ask'); assert(!fs.existsSync(out3)); assert.equal((await call('/api/harness/approvals')).approvals.find(x => x.id === r.pendingApproval)?.scope, 'terminal:full:add-content');
      await call('/api/harness/runs/'+id+'/cancel',{});
      await assert.rejects(call('/api/harness/approvals/'+r.pendingApproval,{decision:'allow_once'}));
      r = await waitState(call, id, ['done', 'failed', 'cancelled']);
      assert(!fs.existsSync(out3), 'deny must not write');
      // 3) new session with same prefix does NOT inherit approve-session grant.
      const out4 = path.join(dir, 'deny-out.txt');
      id = await startRun('approve-deny', 'deny', `Set-Content -Path '${out4}' -Value NO -Encoding utf8`, `Set-Content -Path '${path.join(dir, 'deny-out-2.txt')}' -Value NO -Encoding utf8`, 'deny');
      r = await waitState(call, id, ['waiting_approval', 'done', 'failed']);
      assert.equal(r.state, 'waiting_approval', 'grant is not shared across sessions'); assert(!fs.existsSync(out4));
      await call('/api/harness/approvals/' + r.pendingApproval, { decision: 'deny' });
      r = await waitState(call, id, ['done', 'failed', 'cancelled']);
      assert(!fs.existsSync(out4), 'deny must not write'); assert(!fs.existsSync(path.join(dir, 'deny-out-2.txt')));
      fs.mkdirSync('artifacts/reliability',{recursive:true});fs.writeFileSync(path.resolve('artifacts/reliability/approvals.json'), JSON.stringify({ allow_once: { first: 'approved once', second_same_prefix: 're-asked', different_prefix: 're-asked', other_session: 'not inherited' }, deny: 'no write' }, null, 2));
      console.log('PASS probe-sandbox-approvals');
    });
  } finally { server.close(); }
});

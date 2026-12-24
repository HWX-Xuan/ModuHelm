// Phase 2 context budget, layered policy, complete-turn rule fallback and restorable versions.
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const path = require('node:path');
const { start } = require('./helper.cjs');

async function main() {
  const port = 21000 + Math.floor(Math.random() * 500);
  const fake = cp.spawn(process.execPath, [path.resolve('tests/fixtures/fake-openai.cjs'), '--port', String(port)], { env: { ...process.env, MODUHELM_MODEL_ID: 'ctx-model' }, stdio: 'ignore' });
  try {
    await new Promise(r => setTimeout(r, 250));
    await start(async ({ call, wait, pause }) => {
      const model = await call('/api/models', { name: 'Ctx Mock', base: 'http://127.0.0.1:' + port + '/v1', remote: 'ctx-model' });
      const msgs = [{ role: 'system', content: '系统指令必须保留' }];
      for (let i = 0; i < 12; i++) {
        msgs.push({ role: 'user', content: '较早问题' + i + '：' + '这是用于占用预算的历史内容。'.repeat(8) });
        msgs.push({ role: 'assistant', content: '较早回答' + i + '：' + '历史回复占用预算。'.repeat(8) });
      }
      const last = '当前问题请只回答一次';
      msgs.push({ role: 'user', content: last });

      // Unknown capacity: no guessing, no trimming.
      let plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-sess', messages: msgs } });
      assert.equal(plan.capacitySource, 'unknown');
      assert.equal(plan.capacity, null);
      assert.equal(plan.over, false);
      assert.equal(plan.trimmed, false);
      assert.ok(plan.before.input > 100);

      // Layered precedence: global 1000 < model 300 < session 500.
      await call('/api/context/policy', { scope: 'global', policy: 'basic', limit: 1000 });
      await call('/api/context/policy', { scope: 'model', model: model.id, policy: 'smart', limit: 300 });
      plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-sess2', messages: msgs } });
      assert.equal(plan.capacity, 300);
      assert.equal(plan.capacitySource, 'manual');
      assert.equal(plan.policy, 'smart');
      await call('/api/context/policy', { scope: 'session', session: 'ctx-sess', policy: 'custom', limit: 500 });
      plan = await call('/api/context/plan', { request: { kind: 'chat', model: model.id, session: 'ctx-sess', messages: msgs } });
      assert.equal(plan.capacity, 500);
      assert.equal(plan.policy, 'custom');

      // Use model 300 cap for trimming via a new session.
      const job = await wait((await call('/api/jobs', { kind: 'chat', model: model.id, session: 'ctx-sess2', messages: msgs, max_tokens: 32 })).id);
      assert.equal(job.state, 'done', JSON.stringify(job.error || {}));
      assert.equal(job.context.trimmed, true);
      assert.equal(job.context.over, false);
      assert.ok(job.context.beforeTokens > job.context.afterTokens);
      assert.ok(job.context.removedTurns >= 1);
      assert.ok(job.context.versionId);
      assert.equal(job.context.summarySource, 'rule-fallback');
      assert.equal(job.input.messages.length, msgs.length, 'original raw history snapshot kept in job input');
      const trimmed = job.input.context.messages;
      assert.equal(trimmed[0].content, '系统指令必须保留');
      assert.ok(trimmed.some(m => String(m.content).includes('较早历史已压缩')));
      assert.ok(trimmed.some(m => m.role === 'user' && m.content === last), 'current question preserved');
      assert.equal(trimmed.at(-1).content, last);
      // every assistant/tool turn kept as a whole: user/assistant pairs remain paired
      const nonSystem = trimmed.filter(m => m.role === 'user' || m.role === 'assistant');
      for (let i = 0; i < nonSystem.length; i += 2) {
        assert.equal(nonSystem[i].role, 'user');
        if (i + 1 < nonSystem.length) assert.equal(nonSystem[i + 1].role, 'assistant');
      }
      assert.equal(nonSystem.at(-1).role, 'user');
      assert.match(job.result.text, /declared engine replies: 当前问题请只回答一次/);

      // Versions are editable, reversible and regenerable (no original loss).
      let vv = await call('/api/context/versions');
      const v1 = vv.versions.find(v => v.id === job.context.versionId);
      assert.ok(v1 && v1.text.includes('较早历史已压缩'));
      assert.equal(v1.source, 'rule');
      const edited = await call('/api/context/versions', { action: 'edit', id: v1.id, session: 'ctx-sess2', text: '手动编辑过的摘要' });
      assert.equal(edited.text, '手动编辑过的摘要');
      assert.equal(edited.edited, true);
      const saved = await call('/api/context/versions', { action: 'save', session: 'ctx-sess2', text: '第二个摘要版本', source: 'manual' });
      assert.notEqual(saved.id, v1.id);
      const regen = await call('/api/context/versions', { action: 'regenerate', id: v1.id, text: '重新生成的规则摘要' });
      assert.equal(regen.text, '重新生成的规则摘要');
      assert.equal(regen.regeneratedFrom, v1.id);
      const restored = await call('/api/context/versions', { action: 'restore', id: saved.id });
      assert.equal(restored.id, saved.id);
      vv = await call('/api/context/versions');
      assert.equal(vv.versions.find(v => v.id === saved.id).active, true);
      assert.equal(vv.versions.find(v => v.id === v1.id).active, false);
      const pinned = await call('/api/context/versions', { action: 'pin', session: 'ctx-sess2', messageKey: 'hash-1' });
      assert.deepEqual(pinned.pinned, ['hash-1']);
      const excluded = await call('/api/context/versions', { action: 'exclude', session: 'ctx-sess2', messageKey: 'hash-2' });
      assert.deepEqual(excluded.excluded, ['hash-2']);
      const unp = await call('/api/context/versions', { action: 'restore-message', session: 'ctx-sess2', messageKey: 'hash-2' });
      assert.deepEqual(unp.excluded, []);

      // off never silently trims; input-too-long yields structured failed job and keeps raw input.
      await call('/api/context/policy', { scope: 'session', session: 'ctx-off', policy: 'off', limit: 100 });
      const off = await wait((await call('/api/jobs', { kind: 'chat', model: model.id, session: 'ctx-off', messages: msgs, max_tokens: 20 })).id);
      assert.equal(off.state, 'failed');
      assert.equal(off.error.code, 'CONTEXT_INPUT_TOO_LONG');
      assert.equal(off.context.trimmed, false);
      assert.equal(off.input.messages.length, msgs.length);
      assert.match(off.error.message, /不会静默截断/);

      // Output reservation too large: input fits by itself, latest turn cannot be trimmed further.
      await call('/api/context/policy', { scope: 'session', session: 'ctx-off2', policy: 'basic', limit: 300 });
      const small = await call('/api/jobs', { kind: 'chat', model: model.id, session: 'ctx-off2', messages: [{ role: 'user', content: '短问题' }], max_tokens: 290 });
      const outj = await wait(small.id);
      assert.equal(outj.state, 'failed');
      assert.equal(outj.error.code, 'CONTEXT_OUTPUT_RESERVE_TOO_LARGE');
      assert.equal(outj.input.messages[0].content, '短问题');
      assert.match(outj.error.message, /为输出预留/);
      console.log('PASS context: layered policy, unknown capacity, whole-turn rule trim, summary edit/regenerate/restore, pin/exclude, input vs output over-limit structured errors, raw preserved');
    });
  } finally { fake.kill(); }
}
main().catch(e => { console.error(e); process.exit(1); });

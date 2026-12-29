// v0.4.1 context admission acceptance with the real Rust job path and a mock
// provider. Checks the request that actually reaches upstream, not just plan numbers.
const { start } = require('./helper.cjs');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const pause = ms => new Promise(r => setTimeout(r, ms));
const calls = [];
function crc32(buf) { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (~c) >>> 0; }
function chunk(type, data) { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function solidPng(w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const i = y * (w * 4 + 1) + 1 + x * 4; raw[i] = 86; raw[i + 1] = 130; raw[i + 2] = 180; raw[i + 3] = 255; } }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
function pngDims(buf) { assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a'); return [buf.readUInt32BE(16), buf.readUInt32BE(20)]; }
function dataUrl(buf) { return 'data:image/png;base64,' + buf.toString('base64'); }
function urlBuf(url) { return Buffer.from(String(url).split(',')[1], 'base64'); }
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'v041-mock' }] }));
  let raw = ''; req.on('data', c => raw += c);
  req.on('end', () => {
    const body = JSON.parse(raw || '{}'); if (req.url.endsWith('/chat/completions')) calls.push(body);
    const isSummary = String(body.messages?.[0]?.content || '').includes('上下文压缩器');
    const content = isSummary ? 'AI_SUMMARY_V041：较早对话包含 OLD_IMAGE_TURN、旧工具输出与 OLD_TOOL_TURN；必须保留系统指令和当前问题，未知图片不猜 token。' : 'OK';
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content, reasoning_content: '' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: isSummary ? 24 : 1, total_tokens: isSummary ? 34 : 11 } }));
  });
});
server.listen(0, '127.0.0.1', () => (async () => {
  try {
    await start(async ({ call, wait }) => {
      const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
      const vm = await call('/api/models', { name: 'Qwen-VL v041 Vision Mock', source: 'http', base: baseUrl, remote: 'v041-mock' });
      const tm = await call('/api/models', { name: 'V041 Plain Text Mock', source: 'http', base: baseUrl, remote: 'v041-mock' });
      const submit = async body => { const j = await call('/api/jobs', body); return { first: j, done: ['done','failed','cancelled'].includes(j.state) ? j : await wait(j.id) }; };
      const img = solidPng(1500, 940), url = dataUrl(img);
      // 1. Declared/builtin vision formula: current image is actually resized before upstream.
      await call('/api/context/policy', { scope: 'session', session: 'v041-vision', limit: 1000, reserveOutput: 0 });
      const beforeCalls = calls.length;
      const vr = await submit({ kind: 'chat', model: vm.id, session: 'v041-vision', messages: [{ role: 'user', content: [{ type: 'text', text: '描述这张图片' }, { type: 'image_url', image_url: { url } }] }] });
      assert.equal(vr.done.state, 'done', JSON.stringify(vr.done.error));
      const vp = vr.first.context, vb = vp.imageBudget;
      assert.equal(vp.profile.family, 'qwen'); assert.equal(vb.known, true); assert.equal(vb.formula, 'tile'); assert.match(vb.source, /qwen-vl/);
      assert.equal(vb.images.length, 1); assert.equal(vb.resized, true); assert.ok(vb.images[0].beforeTokens > vb.images[0].afterTokens);
      assert.ok(vb.images[0].afterTokens <= vb.images[0].budget); assert.ok(vp.afterTokens + vp.reserveOutput + vp.safetyMargin <= vp.capacity, JSON.stringify(vp));
      assert.equal(calls.length, beforeCalls + 1);
      const sent = calls.at(-1).messages.at(-1).content.find(x => x.type === 'image_url').image_url.url;
      const sentBuf = urlBuf(sent), sentDims = pngDims(sentBuf);
      assert.deepEqual(sentDims, vb.images[0].afterSize, 'the upstream image really has the planned dimensions');
      assert.notDeepEqual(sent, url, 'original data URL is not sent unchanged');
      assert.deepEqual(pngDims(img), [1500, 940], 'original bytes are never modified');
      assert.deepEqual(vr.first.input.messages[0].content[1].image_url.url, url, 'raw job input keeps the original image');
      for (const opts of [{policy:'off'}, {policy:'smart',autoRules:false}]) {
        const blocked = 'no-resize-'+opts.policy, count=calls.length
        await call('/api/context/policy',{scope:'session', session:blocked, limit:1000, reserveOutput:0, ...opts})
        const blockedJob=await submit({kind:'chat',model:vm.id,session:blocked,messages:vr.first.input.messages})
        assert.equal(blockedJob.done.state,'failed')
        assert.equal(blockedJob.done.context.imageBudget.resized,false)
        assert.equal(calls.length,count)
      }
      // 2. Unknown visual profile: no invented 256, original image kept, explicit warning.
      await call('/api/context/policy', { scope: 'session', session: 'v041-unknown', limit: 1000, reserveOutput: 0 });
      const beforeUnknown = calls.length;
      const ur = await submit({ kind: 'chat', model: tm.id, session: 'v041-unknown', messages: [{ role: 'user', content: [{ type: 'text', text: '描述这张图片' }, { type: 'image_url', image_url: { url } }] }] });
      assert.equal(ur.done.state, 'done');
      const up = ur.first.context;
      assert.equal(up.imageBudget.known, false); assert.equal(up.imageBudget.count, 1); assert.equal(up.imageBudget.unknownCount, 1); assert.match(up.imageBudget.note, /未声明|不猜/);
      assert.equal(ur.first.context.afterTokens, ur.first.context.beforeTokens, 'unknown image adds no guessed tokens');
      assert.equal(calls.length, beforeUnknown + 1);
      assert.equal(calls.at(-1).messages.at(-1).content.find(x => x.type === 'image_url').image_url.url, url, 'unknown image stays original');
      await call('/api/context/policy', { scope: 'session', session: 'v041-unknown', imageTokenLimit: 777 });
      const hinted = await submit({ kind: 'chat', model: tm.id, session: 'v041-unknown', messages: [{ role: 'user', content: [{ type: 'text', text: '描述这张图片' }, { type: 'image_url', image_url: { url } }] }] });
      assert.equal(hinted.first.context.imageBudget.manualLimit, 777); assert.equal(hinted.first.context.imageBudget.maxImageTokens, 777); assert.equal(hinted.first.context.imageBudget.known, false); assert.match(hinted.first.context.imageBudget.note, /手填.*777.*提醒|手填.*777.*约束/); assert.equal(calls.at(-1).messages.at(-1).content.find(x => x.type === 'image_url').image_url.url, url, 'manual image-token hint never pretends a formula or rewrites image');
      // Compare with the same text without image: an invented 256/1024 would make these differ.
      const plain = await submit({ kind: 'chat', model: tm.id, session: 'v041-plain', messages: [{ role: 'user', content: '描述这张图片' }] });
      assert.equal(ur.first.context.beforeTokens, plain.first.context.beforeTokens, 'no hidden per-image constant is added');
      // 3. Default reserve is recorded and used, but never injected as max_tokens upstream.
      await call('/api/context/policy', { scope: 'session', session: 'v041-reserve', limit: 8192 });
      const reserveReq = { kind: 'chat', model: tm.id, session: 'v041-reserve', messages: [{ role: 'user', content: '你好' }] };
      const rr = await submit(reserveReq), rp = rr.first.context;
      assert.equal(rp.reserveExplicit, false); assert.equal(rp.capacity, 8192); assert.equal(rp.reserveOutput, 1024); assert.equal(rp.safetyMargin, 81); assert.ok(rp.afterTokens + rp.reserveOutput + rp.safetyMargin <= rp.capacity);
      assert.ok(calls.at(-1).max_tokens === undefined, 'default output reserve is budget-only, not an invented max_tokens');
      // 4. Pre-request compression: old image offloaded, old tool output pruned, oldest turns summarized, actual request bounded.
      const big = 'T'.repeat(5000);
      const original = [
        { role: 'system', content: '系统指令必须保留' },
        { role: 'user', content: [{ type: 'text', text: 'OLD_IMAGE_TURN' }, { type: 'image_url', image_url: { url } }] },
        { role: 'assistant', content: '旧回答' },
        { role: 'user', content: 'OLD_TOOL_TURN' }, { role: 'assistant', content: '调用工具' }, { role: 'tool', tool_call_id: 'old_call', content: 'HEAD_SENTINEL' + big + 'TAIL_SENTINEL' },
        { role: 'assistant', content: '旧工具结论' },
        { role: 'user', content: 'CURRENT_QUESTION_V041' }
      ];
      await call('/api/context/policy', { scope: 'session', session: 'v041-trim', limit: 360, reserveOutput: 0 });
      const beforeTrim = calls.length;
      const tr = await submit({ kind: 'chat', model: tm.id, session: 'v041-trim', messages: original }), tp = tr.first.context;
      assert.equal(tr.done.state, 'done', JSON.stringify(tr.done.error));
      assert.equal(tp.policy, 'smart'); assert.equal(tp.trimmed, true); assert.ok(tp.offloadedImages >= 1); assert.ok(tp.shortenedToolOutputs >= 1); assert.ok(tp.removedTurns >= 1);
      assert.ok(tp.afterTokens <= tp.capacity, `${tp.afterTokens} <= ${tp.capacity}`);
      assert.equal(tr.first.input.messages.length, original.length, 'raw job input message list is intact');
      assert.ok(tr.first.input.messages[1].content.some(x => x.type === 'image_url' && x.image_url.url === url), 'raw job input keeps old image');
      const reqMsgs = calls.at(-1).messages, serialized = JSON.stringify(reqMsgs);
      assert.match(serialized, /系统指令必须保留/); assert.match(serialized, /CURRENT_QUESTION_V041/); assert.ok(!reqMsgs.some(m => m.role === 'user' && JSON.stringify(m.content).includes('OLD_IMAGE_TURN')), 'old image turn was removed/offloaded (only summary may mention its question)');
      assert.doesNotMatch(serialized, /image_url/, 'no old or current image is resent');
      assert.match(serialized, /较早历史已压缩/); assert.ok(!serialized.includes('T'.repeat(2000)), 'huge old tool output is not resent');
      assert.ok(tp.versionId, 'a restorable rule summary version was persisted');
      const versions = await call('/api/context/versions?session=v041-trim'); assert.ok(versions.versions.some(v => v.id === tp.versionId && v.source === 'rule'));
      // 4b. S2 is explicit: a real summarizer call creates an active AI version,
      // and a later over-budget request prefers it over the rule fallback.
      await call('/api/context/policy', { scope: 'session', session: 'v041-ai', limit: 100000, reserveOutput: 0 });
      const seedAi = await submit({ kind: 'chat', model: tm.id, session: 'v041-ai', messages: original });
      assert.equal(seedAi.done.state, 'done');
      const beforeSummaryCalls = calls.length;
      const ai = await call('/api/context/summarize', { session: 'v041-ai', model: tm.id });
      assert.equal(calls.length, beforeSummaryCalls + 1, 'one explicit summarizer model call');
      assert.match(calls.at(-1).messages[0].content, /上下文压缩器/); assert.match(calls.at(-1).messages[1].content, /OLD_IMAGE_TURN/); assert.doesNotMatch(calls.at(-1).messages[1].content, /CURRENT_QUESTION_V041/, 'S2 summarizes only older turns; latest user turn is never sent to the summarizer');
      assert.equal(ai.version.source, 'ai'); assert.equal(ai.version.active, true); assert.match(ai.version.text, /AI_SUMMARY_V041/); assert.equal(ai.version.summarizer, tm.id);
      const listedAi = await call('/api/context/versions?session=v041-ai'); assert.ok(listedAi.versions.some(v => v.id === ai.version.id && v.source === 'ai' && v.active));
      await call('/api/context/policy', { scope: 'session', session: 'v041-ai', limit: 360, reserveOutput: 0 });
      const afterAi = await submit({ kind: 'chat', model: tm.id, session: 'v041-ai', messages: original }), ap = afterAi.first.context;
      assert.equal(afterAi.done.state, 'done', JSON.stringify(afterAi.done.error)); assert.equal(ap.trimmed, true); assert.equal(ap.summarySource, 'ai-summary'); assert.equal(ap.versionId, ai.version.id); assert.ok(ap.removedTurns >= 1);
      const aiReq = JSON.stringify(calls.at(-1).messages); assert.match(aiReq, /AI_SUMMARY_V041/); assert.doesNotMatch(aiReq, /较早历史已压缩/);
      // 5. Auto rules can be switched off: over-budget fails locally and sends nothing.
      await call('/api/context/policy', { scope: 'session', session: 'v041-manual', policy: 'smart', autoRules: false, limit: 300, reserveOutput: 0 });
      const beforeBlocked = calls.length;
      const br = await submit({ kind: 'chat', model: tm.id, session: 'v041-manual', messages: [{ role: 'user', content: 'X'.repeat(1200) }] });
      assert.equal(br.done.state, 'failed'); assert.equal(br.done.error.code, 'CONTEXT_INPUT_TOO_LONG'); assert.equal(br.first.context.over, true); assert.equal(br.first.context.autoRules, false);
      assert.equal(calls.length, beforeBlocked, 'no upstream request with over-budget prompt');
      await call('/api/context/policy', { scope: 'session', session: 'v041-manual', autoRules: true });
      console.log('PASS context-v041: real resized PNG sent, unknown images not guessed, reserve budget-only, S0/S1 trim verified upstream, raw input/original preserved, autoRules off blocks locally');
    });
  } finally { server.close(); }
})().catch(e => { console.error(e); process.exit(1); }));

#!/usr/bin/env node
// Minimal language-agnostic external adapter: one JSON request on stdin -> one JSON result on stdout.
// No OpenAI chat protocol, no network port, no ModuHelm-specific code import. Any language works.
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => raw += c);
process.stdin.on('end', () => {
  try {
    const payload = JSON.parse(raw);
    const req = payload.request || payload;
    const last = req.messages?.at(-1)?.content;
    const text = Array.isArray(last) ? last.find(x => x.type === 'text')?.text || 'image' : String(last || req.text || req.description || req.file || '');
    const out = req.kind === 'chat'
      ? `[exec adapter] ${req.temperature ?? 'default'} · ${req.top_k ?? 'default'} · ${text}`
      : `[exec adapter ${req.kind}] ${text}`;
    const prompt = Math.max(1, Math.ceil(JSON.stringify(req.messages || req).length / 4));
    const completion = Math.max(1, Math.ceil(out.length / 4));
    process.stdout.write(JSON.stringify({ ok: true, result: { text: out, usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion, cached_tokens: null } } }));
  } catch (e) { process.stdout.write(JSON.stringify({ ok: false, error: String(e.message || e) })); process.exitCode = 1; }
});

// Tiny OpenAI-compatible loopback server used by the declarative-adapter test.
const http = require('node:http');
const args = process.argv.slice(2);
const pi = args.indexOf('--port');
const port = pi >= 0 ? Number(args[pi + 1]) : Number(process.env.MODUHELM_PORT);
const model = process.env.MODUHELM_MODEL_ID || 'declared-model';
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'GET' && (req.url === '/v1/models' || req.url === '/models')) {
    res.end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model' }] }));
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const input = JSON.parse(body || '{}');
      const last = (input.messages || []).at(-1);
      const txt = typeof last?.content === 'string' ? last.content : 'declared ok';
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      const send = delta => res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: null }] }) + '\n\n');
      send({ role: 'assistant', reasoning_content: 'adapter reasoning ' });
      send({ content: 'declared engine replies: ' + txt });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 4 }, timings: { predicted_per_second: 42 } }) + '\n\n');
      res.end('data: [DONE]\n\n');
    });
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: { message: 'not found', path: req.url } }));
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));

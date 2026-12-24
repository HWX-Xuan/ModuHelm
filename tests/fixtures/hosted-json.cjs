// Loopback fixture for hosted declarative HTTP adapters. It can answer with a normal
// application/json chat.completion (ignoring stream:true) or with SSE, and appends the
// received request body to ADAPTER_LOG so the compatibility regression can verify what
// ModuHelm actually sent (stream / stream_options).
const http = require('node:http');
const fs = require('node:fs');
const args = process.argv.slice(2);
const pi = args.indexOf('--port');
const port = pi >= 0 ? Number(args[pi + 1]) : Number(process.env.MODUHELM_PORT);
const model = process.env.ADAPTER_ID || process.env.MODUHELM_MODEL_ID || 'fixture-model';
const sse = process.env.ADAPTER_SSE === '1';
const log = process.env.ADAPTER_LOG || '';
function record(input) {
  if (log) fs.appendFileSync(log, JSON.stringify({ stream: input.stream, stream_options: input.stream_options || null }) + '\n');
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/v1/models' || req.url === '/models')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model' }] }));
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
      let input = {}; try { input = JSON.parse(raw || '{}'); } catch {}
      record(input);
      if (sse) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'SSE夹具回复' }, finish_reason: null }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 } }) + '\n\n');
        res.end('data: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        id: 'compat-1', object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'JSON夹具回复', reasoning_content: '夹具思考' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 }
      }));
    });
    return;
  }
  res.statusCode = 404; res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: { message: 'not found', path: req.url } }));
});
server.listen(port, '127.0.0.1', () => console.log('hosted-json fixture listening', port));
process.on('SIGTERM', () => server.close(() => process.exit(0)));

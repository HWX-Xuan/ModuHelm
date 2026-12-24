// Slow hosted adapter used only by probe-model-state: listens after 8s so the
// real load transition can be observed before "loaded".
const http = require('node:http');
const args = process.argv.slice(2), pi = args.indexOf('--port');
const port = pi >= 0 ? Number(args[pi + 1]) : 8080;
const model = process.env.MODUHELM_MODEL_ID || 'slow-model';
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ object: 'list', data: [{ id: model }] })); }
  res.statusCode = 404; res.end();
});
setTimeout(() => server.listen(port, '127.0.0.1'), 8000);

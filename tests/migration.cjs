// B4: migration of synthetic v0.2.2 databases only (isolated temp homes, fake assets).
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')
const http = require('node:http')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const EXE = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-mig-'))
const FAKEHOME = path.join(ROOT, 'fakehome'); fs.mkdirSync(FAKEHOME, { recursive: true })
let current = null

function w(p, data = 'x') { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
function oldDb(dir, records = []) {
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(path.join(dir, 'token'))) fs.writeFileSync(path.join(dir, 'token'), 't'.repeat(40))
  const db = new DatabaseSync(path.join(dir, 'console.sqlite'))
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id));')
  const stmt = db.prepare('INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value')
  for (const [bucket, v] of records) stmt.run(bucket, v.id, JSON.stringify(v))
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
}
function readDb(dir, sql, args = []) {
  const db = new DatabaseSync(path.join(dir, 'console.sqlite'))
  try { return db.prepare(sql).all(...args) } finally { db.close() }
}
function dbExec(dir, sql) { const db = new DatabaseSync(path.join(dir, 'console.sqlite')); try { db.exec(sql) } finally { db.close() } }

async function startServer(dir, env = {}) {
  const [port] = await require('./ports.cjs')(1)
  const base = 'http://127.0.0.1:' + port
  let err = ''
  const proc = cp.spawn(EXE, ['--serve'], { windowsHide: true, env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_PORT: String(port), USERPROFILE: FAKEHOME, ...env } })
  proc.stderr.on('data', (d) => (err += d))
  for (let i = 0; i < 120 && !fs.existsSync(path.join(dir, 'token')); i++) await pause(100)
  let token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
  const raw = async (route, { method = 'GET', body } = {}) => {
    const r = await fetch(base + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    let json = null; try { json = await r.json() } catch {}
    return { status: r.status, json }
  }
  // wait until the API answers or the process dies
  let up = false
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) break
    token = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim()
    try { const r = await raw('/api/status'); if (r.status === 200) { up = true; break } } catch {}
    await pause(100)
  }
  if (!up) {
    const log = fs.existsSync(path.join(dir, 'startup.log')) ? fs.readFileSync(path.join(dir, 'startup.log'), 'utf8') : ''
    return { failed: true, dir, proc, log, stderr: err, stop: async () => { if (proc.exitCode === null) proc.kill(); await pause(150) } }
  }
  const call = async (route, body) => { const r = await raw(route, body === undefined ? {} : { method: 'POST', body }); if (r.status !== 200) throw Error('API ' + route + ' -> ' + r.status + ' ' + JSON.stringify(r.json)); return r.json }
  const stop = async () => { try { await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }) } catch {}; await pause(700); if (proc.exitCode === null) proc.kill(); await pause(250) }
  return { dir, token, proc, raw, call, stop, failed: false }
}
async function run(dir, fn, env) { const s = await startServer(dir, env); current = s; try { await fn(s) } finally { await s.stop(); if (current === s) current = null } }

;(async () => {
  const mocks = []
  try {
    // 1. new user: empty, no records at all
    const d1 = path.join(ROOT, 'fresh')
    await run(d1, async (s) => {
      const st = await s.call('/api/state')
      assert.equal(st.models.length, 0); assert.equal(st.engines.length, 0)
    })
    let rows = readDb(d1, "SELECT value FROM records WHERE bucket='settings' AND id='legacy-v023'")
    assert.equal(rows.length, 1); assert.equal(JSON.parse(rows[0].value).fresh, true)

    // 2. old database file exists but never used: still empty, no invented models
    const d2 = path.join(ROOT, 'old-empty'); oldDb(d2)
    await run(d2, async (s) => { const st = await s.call('/api/state'); assert.equal(st.models.length, 0); assert.equal(st.engines.length, 0) })
    rows = readDb(d2, "SELECT value FROM records WHERE bucket='settings' AND id='legacy-v023'")
    assert.equal(JSON.parse(rows[0].value).empty, true)

    // 3. old personal config (explicit temp paths), alias metadata, a job and a voice reference
    const assets = path.join(ROOT, 'assets')
    const oldServer = w(path.join(assets, 'old-engine', 'llama-server.exe'), 'dummy')
    const oldGguf = w(path.join(assets, 'override-model-Q4_K_M.gguf'), Buffer.alloc(4096, 1))
    const oldK = path.join(assets, 'old-kintsugi'); w(path.join(oldK, 'start-server.ps1'), 'write-output')
    const oldStudio = path.join(assets, 'old-studio')
    for (const d of ['VoxCPM2', 'Qwen3-TTS-12Hz-1.7B-Base', 'Qwen3-ASR-1.7B']) fs.mkdirSync(path.join(oldStudio, 'models', d), { recursive: true })
    w(path.join(oldStudio, '.venv-tts/Scripts/python.exe'), 'py'); w(path.join(oldStudio, '.venv-asr/Scripts/python.exe'), 'py')
    const d3 = path.join(ROOT, 'old-personal')
    const oldPaths = { id: 'paths', studio: oldStudio, kintsugi: oldK, gguf: oldGguf, server: oldServer, reserve: 384, policy: 'ask' }
    const chatJob = { id: 'oldjob1', state: 'done', input: { kind: 'chat', model: 'qwen9', session: 'legacy-session', messages: [{ role: 'user', content: '旧会话' }] } }
    const oldVoice = { id: 'legacy-voice', name: '旧音色', ref_wav: path.join(oldStudio, 'old.wav') }
    oldDb(d3, [['settings', oldPaths], ['metadata', { id: 'qwen9', alias: '老用户的九号' }], ['jobs', chatJob], ['voices', oldVoice]])
    let first
    await run(d3, async (s) => {
      const st = await s.call('/api/state')
      const ids = st.models.map((m) => m.id)
      assert.deepEqual([...ids].sort(), ['asr', 'kintsugi', 'qwen3tts', 'qwen9', 'voxcpm2'])
      const q = st.models.find((m) => m.id === 'qwen9')
      assert.equal(q.name, '老用户的九号', 'old metadata alias wins over legacy default name')
      assert.equal(q.path, oldGguf); assert.equal(q.engineId, 'legacy-llama'); assert.equal(q.quant, 'Q4_K_M')
      assert.equal(q.engineAvailable, true)
      assert.equal(st.models.find((m) => m.id === 'kintsugi').engineId, 'legacy-kintsugi')
      assert.ok(st.models.find((m) => m.id === 'voxcpm2').engineId === 'legacy-voxcpm')
      const eids = st.engines.map((e) => e.id)
      assert.deepEqual([...eids].sort(), ['legacy-kintsugi', 'legacy-llama', 'legacy-qwen3asr', 'legacy-qwen3tts', 'legacy-voxcpm'])
      assert.equal(st.engines.find((e) => e.id === 'legacy-voxcpm').available, true)
      assert.equal((await s.call('/api/jobs/oldjob1')).input.model, 'qwen9', 'old job reference kept')
      assert.equal(st.voices.some((v) => v.id === 'legacy-voice'), true, 'old voice kept')
      first = { ids, names: Object.fromEntries(st.models.map((m) => [m.id, m.name])) }
    })
    // repeat start: idempotent, no duplicates
    await run(d3, async (s) => {
      const st = await s.call('/api/state')
      assert.equal(st.models.length, 5); assert.equal(st.engines.length, 5)
      assert.deepEqual(st.models.map((m) => m.id).sort(), [...first.ids].sort())
      assert.equal(st.models.find((m) => m.id === 'qwen9').name, '老用户的九号')
      assert.equal(st.models.find((m) => m.id === 'qwen9').engineAvailable, true)
      // deleted registration must not come back on next start
      assert.equal((await s.call('/api/forget', { id: 'qwen9' })).ok, true)
    })
    await run(d3, async (s) => {
      const st = await s.call('/api/state')
      assert.equal(st.models.some((m) => m.id === 'qwen9'), false, 'deleted legacy model never resurrects')
      assert.equal(st.models.length, 4)
    })

    // 4. old custom GGUF record (API-added in v0.2.2), no hard-coded name; path loss marks it unavailable
    const d4 = path.join(ROOT, 'old-custom-gguf')
    const customGguf = w(path.join(assets, '张三自选模型-Q8_0.gguf'), Buffer.alloc(2048, 1))
    const oldCustom = { id: 'custom-gguf-id-1', name: '老张自选模型显示名', kind: 'chat', engine: 'llama.cpp · GGUF', base: 'http://127.0.0.1:18102/v1', path: customGguf, port: 18102, need: 1026, ctx: 4096, tip: '旧提示', custom: true }
    oldDb(d4, [
      ['settings', { id: 'paths', studio: '', kintsugi: '', gguf: '', server: oldServer, reserve: 384, policy: 'ask' }],
      ['models', oldCustom],
      ['jobs', { id: 'oldjob2', state: 'done', input: { kind: 'chat', model: 'custom-gguf-id-1', session: 's2' } }],
    ])
    await run(d4, async (s) => {
      let st = await s.call('/api/state')
      assert.equal(st.models.length, 1, 'only the recorded custom model, no legacy defaults invented')
      const m = st.models[0]
      assert.equal(m.id, 'custom-gguf-id-1'); assert.equal(m.name, '老张自选模型显示名')
      assert.equal(m.source, 'file'); assert.equal(m.engineId, 'legacy-llama'); assert.equal(m.quant, 'Q8_0'); assert.equal(m.port, 18102)
      assert.equal((await s.call('/api/jobs/oldjob2')).input.model, 'custom-gguf-id-1')
      const ren = await s.call('/api/models', { id: m.id, name: '用户新名字' })
      assert.equal(ren.id, 'custom-gguf-id-1')
    })
    fs.renameSync(customGguf, customGguf + '.gone')
    await run(d4, async (s) => {
      let st = await s.call('/api/state')
      const m = st.models.find((x) => x.id === 'custom-gguf-id-1')
      assert.ok(m, 'missing-path model is kept as historical record')
      assert.equal(m.name, '用户新名字'); assert.equal(m.pathMissing, true); assert.match(m.engineNote, /路径不存在/)
      assert.equal(st.engines.some((e) => e.id === 'legacy-llama'), true, 'shared engine still exists')
    })
    fs.renameSync(customGguf + '.gone', customGguf)

    // 5. old HTTP model: preserved id/name/remote, source http, live state from mock
    const sse = []
    const mock = http.createServer((req, res) => {
      if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'legacy-remote-x' }] })) }
      req.resume(); req.on('end', () => { sse.push(1); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '旧 HTTP 模型回复' } }] }) + '\n\n'); res.end('data: [DONE]\n\n') })
    })
    await new Promise((r) => mock.listen(0, '127.0.0.1', r))
    mocks.push(mock)
    const d5 = path.join(ROOT, 'old-http')
    const oldHttp = { id: 'legacy-http-id', name: '用户命名的外部模型', kind: 'chat', engine: 'OpenAI · HTTP', base: 'http://127.0.0.1:' + mock.address().port + '/v1', remote: 'legacy-remote-x', caps: ['对话'], need: 0, tip: '由外部服务管理加载与显存。', custom: true }
    oldDb(d5, [['settings', { id: 'paths', studio: '', kintsugi: '', gguf: '', server: '', reserve: 384, policy: 'ask' }], ['models', oldHttp], ['jobs', { id: 'oldjob3', state: 'done', input: { kind: 'chat', model: 'legacy-http-id', session: 's3' } }]])
    await run(d5, async (s) => {
      const st = await s.call('/api/state')
      assert.equal(st.models.length, 1); assert.equal(st.engines.length, 0, 'http model needs no engine')
      const m = st.models[0]
      assert.equal(m.id, 'legacy-http-id'); assert.equal(m.name, '用户命名的外部模型'); assert.equal(m.source, 'http')
      assert.equal(m.remote, 'legacy-remote-x'); assert.equal(m.online, true); assert.equal(m.serviceStatus, 'match'); assert.equal(m.external, true)
      const jr = await s.raw('/api/jobs', { method: 'POST', body: { kind: 'chat', model: 'legacy-http-id', messages: [{ role: 'user', content: 'hi' }] } })
      assert.equal(jr.status, 200)
      let j; for (let i = 0; i < 80; i++) { j = await s.call('/api/jobs/' + jr.json.id); if (!['queued', 'waiting', 'running'].includes(j.state)) break; await pause(150) }
      assert.equal(j.state, 'done', JSON.stringify(j.error)); assert.equal(sse.length, 1)
      assert.equal((await s.call('/api/jobs/oldjob3')).input.model, 'legacy-http-id')
    })

    // 6. interrupted migration: a trigger aborts the completion marker → whole transaction rolls back; retry after removing it succeeds
    const d6 = path.join(ROOT, 'old-interrupted')
    oldDb(d6, [['settings', oldPaths], ['jobs', chatJob]])
    dbExec(d6, "CREATE TRIGGER block_flag BEFORE INSERT ON records WHEN NEW.bucket='settings' AND NEW.id='legacy-v023' BEGIN SELECT RAISE(ABORT,'simulated crash during migration'); END;")
    const failed = await startServer(d6)
    assert.equal(failed.failed, true, 'migration failure should stop startup')
    assert.match(failed.log, /simulated crash during migration/)
    const afterFail = readDb(d6, 'SELECT bucket,id FROM records')
    assert.equal(afterFail.some((r) => r.bucket === 'engines' || r.bucket === 'models' || r.id === 'legacy-v023'), false, 'no partial records were committed')
    assert.equal(afterFail.some((r) => r.bucket === 'settings' && r.id === 'paths'), true, 'old settings intact')
    dbExec(d6, 'DROP TRIGGER block_flag')
    await run(d6, async (s) => {
      const st = await s.call('/api/state')
      assert.deepEqual(st.models.map((m) => m.id).sort(), ['asr', 'kintsugi', 'qwen3tts', 'qwen9', 'voxcpm2'])
      assert.equal(st.engines.length, 5)
    })
    await run(d6, async (s) => {
      const st = await s.call('/api/state')
      assert.equal(st.models.length, 5); assert.equal(st.engines.length, 5, 'retry then restart idempotent')
    })

    console.log('PASS B4 migration: fresh, old-empty, old personal config with alias/job/voice, old custom GGUF, old HTTP model, invalid path, idempotent restart, deleted model stays deleted, atomic rollback after interrupted migration and retry')
  } finally {
    try { if (current) await current.stop() } catch {}
    for (const m of mocks) await new Promise((r) => { m.closeAllConnections?.(); m.close(r) })
  }
})().catch((e) => { console.error(e); process.exit(1) })

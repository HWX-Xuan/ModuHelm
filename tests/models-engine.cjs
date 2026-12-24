// P0-B API acceptance (B1/B2/B3/B6/B7): isolated temp homes, temp model files and fake local engines only.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')
const http = require('node:http')
const assert = require('node:assert/strict')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const EXE = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-b-'))
const FAKEHOME = path.join(ROOT, 'fakehome')
fs.mkdirSync(FAKEHOME, { recursive: true })

function w(p, data = 'x') { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }) }))
  })
}
async function startServer(dir, env = {}) {
  const port = 19501 + Math.floor(Math.random() * 400)
  const base = 'http://127.0.0.1:' + port
  let err = ''
  const proc = cp.spawn(EXE, ['--serve'], { windowsHide: true, env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_PORT: String(port), USERPROFILE: FAKEHOME, ...env } })
  proc.stderr.on('data', (d) => (err += d))
  for (let i = 0; i < 120 && !fs.existsSync(path.join(dir, 'token')); i++) await pause(100)
  await pause(900)
  const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
  const raw = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(base + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    let json = null
    try { json = await r.json() } catch {}
    return { status: r.status, json }
  }
  const call = async (route, body) => {
    const r = await raw(route, body === undefined ? {} : { method: 'POST', body })
    if (r.status !== 200) throw Error('API ' + route + ' -> ' + r.status + ' ' + JSON.stringify(r.json))
    return r.json
  }
  const stop = async () => {
    try { await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }) } catch {}
    await pause(700)
    if (proc.exitCode === null) proc.kill()
    await pause(250)
  }
  return { base, dir, token, port, proc, raw, call, stop, stderr: () => err }
}
const byName = (st, name) => st.models.find((m) => m.name === name)
const waitJob = async (srv, id) => { for (let i = 0; i < 150; i++) { const j = await srv.call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(200) } throw Error('job timeout ' + id) }

;(async () => {
  const servers = []
  try {
    // ---- B1: empty fresh home, no personal defaults or fake models ----
    const dir = path.join(ROOT, 'home')
    fs.mkdirSync(dir)
    let srv = await startServer(dir)
    globalThis.srv = srv
    let st = await srv.call('/api/state')
    assert.equal(st.models.length, 0, 'fresh models empty')
    assert.equal(st.engines.length, 0, 'fresh engines empty')
    assert.deepEqual(st.engineCandidates, [], 'fresh candidates empty with clean fake USERPROFILE')
    assert.equal(st.serverAvailable, false)
    assert.equal(st.config.server, undefined, 'no personal server default in config')
    assert.equal(st.config.gguf, undefined, 'no personal gguf default in config')
    assert.equal(st.config.studio, undefined, 'no personal studio default in config')
    const caps = await srv.call('/api/capabilities')
    assert.ok(caps.api.includes('POST /api/models/order'))
    assert.ok(caps.api.includes('POST /api/show') && caps.api.includes('POST /api/exit'), 'capabilities list real show/exit routes')
    assert.ok(caps.api.includes('POST /api/engines/forget') && caps.api.includes('GET /api/engines'))
    let r = await srv.raw('/api/models')
    assert.equal(r.status, 405); assert.equal(r.json.error.code, 'METHOD_NOT_ALLOWED')
    r = await srv.raw('/api/state', { method: 'DELETE' })
    assert.equal(r.status, 405)
    r = await srv.raw('/api/models', { method: 'PUT', body: {} })
    assert.equal(r.status, 405)
    r = await srv.raw('/api/nope')
    assert.equal(r.status, 404); assert.equal(r.json.error.code, 'NOT_FOUND')
    r = await srv.raw('/api/models', { method: 'POST', body: { name: '' } })
    assert.equal(r.status, 400); assert.match(r.json.error.message, /名称/)
    r = await srv.raw('/api/models', { method: 'POST', body: { name: '不存在', path: path.join(ROOT, 'missing.gguf') } })
    assert.equal(r.status, 400); assert.match(r.json.error.message, /路径不存在/)
    await srv.call('/api/settings', { reserve: 512, policy: 'queue' })
    st = await srv.call('/api/state')
    assert.equal(st.config.reserve, 512); assert.equal(st.config.policy, 'queue')
    await srv.call('/api/settings', { reserve: 384, policy: 'ask' })

    // ---- B2/B3/B5/B6: engines and models ----
    w(path.join(FAKEHOME, '.lmstudio/extensions/backends/llama.cpp-win-x86_64-nvidia-cuda-avx2-2.89.0/llama-server.exe'), 'not executed')
    const exeDir = path.join(ROOT, 'engine1'); const exe1 = w(path.join(exeDir, 'llama-server.exe'), 'dummy exe')
    const gguf1 = w(path.join(ROOT, 'weights', 'model-one-Q4_K_M.gguf'), Buffer.alloc(4096, 1))
    const gguf2 = w(path.join(ROOT, 'weights', 'plain-two.gguf'), Buffer.alloc(2048, 1))
    let e1r = await srv.call('/api/engines', { name: '本机 llama.cpp', adapter: 'llama.cpp', exe: exe1, path: exeDir })
    assert.equal(e1r.available, true); assert.equal(e1r.supported, true); const e1 = e1r.engine.id
    st = await srv.call('/api/state')
    assert.equal(st.engineCandidates.filter((c) => c.adapter === 'llama.cpp' && c.available && !c.registered).length, 1, 'discovered LM Studio candidate, not auto-registered')
    assert.equal(st.engines.length, 1, 'candidate not auto-created')
    assert.equal(st.models.length, 0, 'candidates never become models')
    // choose candidate → registered flag true
    const cand = st.engineCandidates.find((c) => c.adapter === 'llama.cpp')
    const candRes = await srv.call('/api/engines', { name: cand.name, adapter: cand.adapter, exe: cand.exe, path: cand.path })
    assert.equal(candRes.engine.id !== e1, true)
    // remove the temporary candidate engine again (only its registry record)
    await srv.call('/api/engines/forget', { id: candRes.engine.id })
    const m1 = await srv.call('/api/models', { name: '模型一号', path: gguf1, engineId: e1 })
    assert.equal(m1.source, 'file'); assert.equal(m1.kind, 'chat'); assert.equal(m1.engineId, e1); assert.equal(typeof m1.port, 'number')
    const m2 = await srv.call('/api/models', { name: '模型二号', path: gguf2 })
    assert.equal(m2.engineId || '', '', 'GGUF may be registered without engine')
    st = await srv.call('/api/state')
    let s2 = st.models.find((m) => m.id === m2.id)
    assert.equal(s2.engineAvailable, false); assert.match(s2.engineNote, /尚未选择可用引擎/)
    s2 = st.models.find((m) => m.id === m1.id)
    assert.equal(s2.quant, 'Q4_K_M', 'quant inferred from filename'); assert.equal(s2.quantSource, '文件名推测')
    assert.equal(st.models.find((m) => m.id === m2.id).quant, '未知')
    assert.equal(st.models.find((m) => m.id === m2.id).quantSource, '未提供量化信息')
    await srv.call('/api/metadata', { id: m1.id, quant: 'Q3_K_M', alias: '别名一号' })
    st = await srv.call('/api/state')
    s2 = st.models.find((m) => m.id === m1.id)
    assert.equal(s2.quant, 'Q3_K_M'); assert.equal(s2.quantSource, '手动标注')
    await srv.call('/api/metadata', { id: m1.id, quant: '' })
    // share engine e1 with m2
    await srv.call('/api/models', { id: m2.id, engineId: e1 })
    // voice directory model + engine
    const studio = path.join(ROOT, 'voice-studio')
    const voxDir = path.join(studio, 'models', 'VoxCPM2'); fs.mkdirSync(voxDir, { recursive: true })
    const py = w(path.join(studio, '.venv-tts', 'Scripts', 'python.exe'), 'dummy python')
    const e2r = await srv.call('/api/engines', { name: '本地 VoxCPM', adapter: 'voxcpm', path: studio, python: py })
    assert.equal(e2r.engine.kind, 'tts'); assert.equal(e2r.available, true)
    const m3 = await srv.call('/api/models', { name: '本地配音模型', path: voxDir, kind: 'tts', engineId: e2r.engine.id })
    assert.equal(m3.kind, 'tts'); assert.equal(m3.source, 'dir'); assert.deepEqual(m3.caps, ['配音', '音色设计'])
    r = await srv.raw('/api/models', { method: 'POST', body: { name: '错配引擎', path: voxDir, kind: 'tts', engineId: e1 } })
    assert.equal(r.status, 400); assert.match(r.json.error.message, /不匹配/)
    // HTTP external model with live mock endpoint
    const sse = []
    const mock = await listen((req, res) => {
      if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'mock-target' }] })) }
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        let parsed = null; try { parsed = JSON.parse(body) } catch {}
        sse.push(parsed)
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '模拟回复' } }] }) + '\n\n')
        res.end('data: [DONE]\n\n')
      })
    })
    servers.push(mock)
    const mockBase = 'http://127.0.0.1:' + mock.port + '/v1'
    const mh = await srv.call('/api/models', { name: '本机模拟端点', base: mockBase, remote: 'mock-target' })
    assert.equal(mh.source, 'http'); assert.equal(mh.kind, 'chat'); assert.equal(mh.remote, 'mock-target')
    st = await srv.call('/api/state')
    assert.deepEqual(st.models.map((m) => m.name), ['模型一号', '模型二号', '本地配音模型', '本机模拟端点'])
    let sh = st.models.find((m) => m.id === mh.id)
    assert.equal(sh.serviceStatus, 'match'); assert.equal(sh.online, true); assert.equal(sh.external, true); assert.equal(sh.loadedKnown, false)
    assert.equal(sh.managed, false); assert.equal(sh.engine, 'OpenAI 兼容 · 外部服务')
    // rename keeps id, persists across restart
    const renamed = await srv.call('/api/models', { id: m1.id, name: '重命名一号' })
    assert.equal(renamed.id, m1.id)
    // sorting changes order not identity
    await srv.call('/api/models/order', { ids: [m3.id, m1.id, mh.id, m2.id] })
    st = await srv.call('/api/state')
    assert.deepEqual(st.models.map((m) => m.id), [m3.id, m1.id, mh.id, m2.id], 'sorted order')
    await srv.call('/api/models/order', { ids: [m1.id, m2.id, m3.id, mh.id] })
    // persistence across restart
    const dir2 = dir
    await srv.stop()
    srv = await startServer(dir2)
    globalThis.srv = srv
    st = await srv.call('/api/state')
    assert.deepEqual(st.models.map((m) => m.id), [m1.id, m2.id, m3.id, mh.id], 'ids stable across restart')
    assert.equal(st.models[0].name, '重命名一号')
    assert.equal(st.models[0].engineId, e1)
    assert.equal(st.models[1].engineId, e1, 'two models share one engine')
    assert.equal(st.models[2].engineId, e2r.engine.id)
    assert.equal(st.models.filter((m) => m.engineId === e1).length, 2)
    assert.equal(st.engines.length, 2)
    const h2 = st.models.find((m) => m.id === mh.id)
    assert.equal(h2.serviceStatus, 'match'); assert.equal(h2.online, true)

    // remove registration keeps engine & files
    await srv.call('/api/forget', { id: m1.id })
    st = await srv.call('/api/state')
    assert.equal(st.models.some((m) => m.id === m1.id), false)
    assert.equal(st.engines.some((e) => e.id === e1), true, 'engine survives model removal')
    assert.equal(fs.existsSync(gguf1), true, 'file survives registration removal')
    assert.equal(st.models.find((m) => m.id === m2.id).engineId, e1)
    // path invalid only marks affected model
    fs.renameSync(gguf2, gguf2 + '.moved')
    st = await srv.call('/api/state')
    assert.equal(st.models.find((m) => m.id === m2.id).pathMissing, true)
    assert.equal(st.models.find((m) => m.id === m3.id).pathMissing, false)
    assert.equal(st.models.find((m) => m.id === mh.id).pathMissing, false)
    fs.renameSync(gguf2 + '.moved', gguf2)
    st = await srv.call('/api/state')
    assert.equal(st.models.find((m) => m.id === m2.id).pathMissing, false)
    // broken engine → fixed on disk, re-save engine and model without restart
    const badExe = path.join(ROOT, 'bad-engine', 'llama-server.exe')
    const eBadR = await srv.call('/api/engines', { name: '第二 llama.cpp', adapter: 'llama.cpp', exe: badExe, path: path.dirname(badExe) })
    assert.equal(eBadR.available, false)
    r = await srv.raw('/api/models', { method: 'POST', body: { id: m2.id, engineId: eBadR.engine.id } })
    assert.equal(r.status, 400, 'selecting an unavailable engine is rejected')
    await srv.call('/api/models', { id: m2.id, engineIds: [e1, eBadR.engine.id], engineId: e1 })
    w(badExe, 'now present')
    await srv.call('/api/engines', { id: eBadR.engine.id, name: '第二 llama.cpp', adapter: 'llama.cpp', exe: badExe, path: path.dirname(badExe) })
    await srv.call('/api/models', { id: m2.id, engineId: eBadR.engine.id })
    st = await srv.call('/api/state')
    s2 = st.models.find((m) => m.id === m2.id)
    assert.equal(s2.engineId, eBadR.engine.id); assert.equal(s2.engineAvailable, true); assert.equal(s2.engine, '第二 llama.cpp')
    assert.deepEqual(s2.engineIds.sort(), [e1, eBadR.engine.id].sort(), 'model keeps both compatible engines')
    // one GGUF switches between two engines without re-registering
    await srv.call('/api/models', { id: m2.id, engineId: e1 })
    st = await srv.call('/api/state')
    assert.equal(st.models.find((m) => m.id === m2.id).engineId, e1)
    // share eBad with another model, then forget engine clears only affected models
    const gguf4 = w(path.join(ROOT, 'weights', 'four-Q8_0.gguf'), Buffer.alloc(1024, 1))
    const m4 = await srv.call('/api/models', { name: '模型四号', path: gguf4, engineId: eBadR.engine.id })
    const fg = await srv.call('/api/engines/forget', { id: eBadR.engine.id })
    assert.equal(fg.modelsCleared, 1)
    st = await srv.call('/api/state')
    assert.equal(st.engines.some((e) => e.id === eBadR.engine.id), false)
    assert.equal(st.models.find((m) => m.id === m2.id).engineId, e1, 'unrelated model keeps its engine')
    assert.equal(st.models.find((m) => m.id === m4.id).engineId, '', 'affected model marked without engine')
    assert.equal(st.models.find((m) => m.id === m4.id).engineAvailable, false)
    // B6 unknown adapter / unknown format never treated as chat
    const unknownE = await srv.call('/api/engines', { name: '未知适配器', adapter: 'mystery-adapter' })
    assert.equal(unknownE.engine.kind, 'unknown'); assert.equal(unknownE.supported, false); assert.equal(unknownE.available, false)
    const bin = w(path.join(ROOT, 'weights', 'mystery.bin'), Buffer.alloc(512, 1))
    const mu = await srv.call('/api/models', { name: '未知格式模型', path: bin })
    assert.equal(mu.kind, 'unknown'); assert.deepEqual(mu.caps, [])
    st = await srv.call('/api/state')
    let su = st.models.find((m) => m.id === mu.id)
    assert.equal(su.engineAvailable, false); assert.equal(su.engine, '未配置引擎'); assert.match(su.engineNote, /未知/)
    r = await srv.raw('/api/models', { method: 'POST', body: { id: mu.id, engineId: unknownE.engine.id } })
    assert.equal(r.status, 400); assert.match(r.json.error.message, /尚未支持/)
    r = await srv.raw('/api/models', { method: 'POST', body: { id: mu.id, engineId: e1 } })
    assert.equal(r.status, 400); assert.match(r.json.error.message, /不匹配/)

    // ---- B7: external HTTP states ----
    const closed = await listen((req, res) => res.end('{}')); const closedPort = closed.port; await closed.close()
    const mk = async (name, port, remote) => { const m = await srv.call('/api/models', { name, base: 'http://127.0.0.1:' + port + '/v1', remote }); return m }
    const mOff = await mk('离线外部', closedPort, 'target')
    const emp = await listen((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [] })) }); servers.push(emp)
    const mEmpty = await mk('空列表外部', emp.port, 'target')
    const oth = await listen((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'someone-else' }] })) }); servers.push(oth)
    const mOther = await mk('其他模型外部', oth.port, 'target')
    const inv = await listen((req, res) => { res.setHeader('Content-Type', 'text/plain'); res.end('not json') }); servers.push(inv)
    const mInv = await mk('无效响应外部', inv.port, 'target')
    const err500 = await listen((req, res) => { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"boom"}') }); servers.push(err500)
    const mErr = await mk('错误响应外部', err500.port, 'target')
    st = await srv.call('/api/state')
    const g = (id) => st.models.find((m) => m.id === id)
    assert.equal(g(mOff.id).serviceStatus, 'unreachable'); assert.equal(g(mOff.id).online, false)
    assert.equal(g(mEmpty.id).serviceStatus, 'empty'); assert.equal(g(mEmpty.id).online, false); assert.equal(g(mEmpty.id).external, true)
    assert.equal(g(mOther.id).serviceStatus, 'other-models'); assert.equal(g(mOther.id).online, false); assert.equal(g(mOther.id).external, true)
    assert.equal(g(mInv.id).serviceStatus, 'invalid-response')
    assert.equal(g(mErr.id).serviceStatus, 'http-error')
    r = await srv.raw('/api/jobs', { method: 'POST', body: { kind: 'chat', model: mOff.id, messages: [{ role: 'user', content: 'hi' }] } })
    assert.equal(r.status, 200, 'job accepted, then fails with actionable message')
    let jOff = await waitJob(srv, r.json.id)
    assert.equal(jOff.state, 'failed'); assert.match(jOff.error.message, /无法连接|重新连接|编辑连接/)
    r = await srv.raw('/api/unload', { method: 'POST', body: { id: mh.id } })
    assert.notEqual(r.status, 200); assert.match(r.json.error.message, /外部服务/)
    r = await srv.raw('/api/jobs', { method: 'POST', body: { kind: 'chat', model: mh.id, messages: [{ role: 'user', content: '你好' }] } })
    assert.equal(r.status, 200)
    let jOk = await waitJob(srv, r.json.id)
    assert.equal(jOk.state, 'done', JSON.stringify(jOk.error)); assert.equal(jOk.result.text, '模拟回复')
    assert.equal(sse.at(-1).model, 'mock-target', 'upstream receives the external model id')
    await srv.call('/api/forget', { id: mh.id })
    st = await srv.call('/api/state')
    assert.equal(st.models.some((m) => m.id === mh.id), false)
    const after = await fetch(mockBase + '/models'); assert.equal(after.status, 200, 'external mock service still alive after forget')

    // agent /v1 model list uses stable ids
    const v1 = await srv.call('/v1/models')
    assert.equal(Array.isArray(v1.data), true)
    assert.equal(v1.data.some((m) => m.id === m2.id), true)

    console.log('PASS B1/B2/B3/B5/B6/B7 API: empty startup, persisted engine/model ids, rename/sort/restart, shared and switchable engines, unknown adapter/format, HTTP state matrix and external chat isolation')
  } finally {
    try { if (globalThis.srv) await globalThis.srv.stop() } catch {}
    for (const s of servers) await s.close()
  }
})().catch((e) => { console.error(e); process.exit(1) })

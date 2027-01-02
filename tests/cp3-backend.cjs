// Windows, Node >=22.13. Isolated Core integration tests for ModuHelm v0.6.1 CP3-A & CP3-B.
// Uses only temporary directories, loopback inference fixtures, and child Core processes.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const http = require('node:http')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const { setTimeout: pause } = require('node:timers/promises')
const { DatabaseSync } = require('node:sqlite')

const OFFICIAL_FP = '8412fb73e40ef1a91397625e41f536351e6cb2b173bbc2adbd4088505ac8b3f0'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cp3-'))
const home = path.join(root, 'home')
const pending = new Map()
let streamSlow = false

const mock = http.createServer(async (req, res) => {
  if (req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json')
    return res.end('{"data":[{"id":"local"}]}')
  }
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  const prompt = String(body.messages.findLast(m => m.role === 'user')?.content || '')
  if (prompt.startsWith('stream-live')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunks = [
      { reasoning_content: '思考第一段，' },
      { reasoning_content: '继续分析中文UTF8。' },
      { content: '第一部分回答：' },
      { content: '极其猫测试流式增量，' },
      { content: '收尾完成！' },
    ]
    let closed = false
    res.once('close', () => { closed = true })
    for (let i = 0; i < chunks.length; i++) {
      if (closed) return
      res.write('data: ' + JSON.stringify({ choices: [{ delta: chunks[i], finish_reason: null }] }) + '\n\n')
      await pause(streamSlow ? 140 : 40)
    }
    if (!closed) {
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n')
      res.end('data: [DONE]\n\n')
    }
    return
  }
  if (prompt.startsWith('hold-')) {
    const reply = () => {
      res.setHeader('Content-Type', 'text/event-stream')
      res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'released' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
    }
    pending.set(prompt, reply)
    res.once('close', () => pending.delete(prompt))
    return
  }
  res.setHeader('Content-Type', 'text/event-stream')
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'reply:' + prompt.slice(0, 24) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
})

async function freePort() {
  const s = net.createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = s.address().port
  await new Promise(ok => s.close(ok))
  return port
}

let child, exited, port, token, admin, db

async function until(check, limit = 12000) {
  const deadline = Date.now() + limit
  do {
    assert(child && child.exitCode === null, 'Core exited unexpectedly: ' + child?.exitCode)
    const r = await check()
    if (r) return r
    await pause(25)
  } while (Date.now() < deadline)
  throw Error('Timed out: ' + check)
}

async function startCore(customHome = home) {
  port = await freePort()
  child = spawn(fs.realpathSync(process.env.BIN), ['--serve'], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, MODUHELM_HOME: customHome, MODUHELM_PORT: String(port) },
  })
  exited = once(child, 'exit')
  admin = await until(() => fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-' + port, 'utf8').catch(() => null))
  token = fs.readFileSync(path.join(customHome, 'token'), 'utf8')
  db = new DatabaseSync(path.join(customHome, 'console.sqlite'))
  db.exec('PRAGMA busy_timeout=3000')
}

async function stopCore() {
  db?.close()
  db = null
  if (child) {
    if (child.exitCode === null) child.kill()
    await exited
    child = null
  }
}

async function rawCall(route, body, { privileged = true, expected = 200 } = {}) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  if (privileged) headers['X-ModuHelm-Management'] = admin
  const t0 = performance.now()
  const r = await fetch('http://127.0.0.1:' + port + '/api/' + route, {
    method: body !== undefined ? 'POST' : 'GET',
    headers,
    signal: AbortSignal.timeout(15000),
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const text = await r.text()
  const ms = performance.now() - t0
  const data = JSON.parse(text)
  assert([expected].flat().includes(r.status), `${route} expected ${expected} got ${r.status}: ${text.slice(0, 300)}`)
  return { data, status: r.status, bytes: Buffer.byteLength(text, 'utf8'), ms }
}

const api = async (route, body, expected = 200) => (await rawCall(route, body, { expected })).data

function canonical(v, chunks) {
  if (v === null) return chunks.push(Buffer.from('n'))
  if (typeof v === 'boolean') return chunks.push(Buffer.from(v ? 't' : 'f'))
  if (typeof v === 'number') {
    const b = Buffer.alloc(9)
    b[0] = 0x64
    b.writeDoubleBE(v, 1)
    return chunks.push(b)
  }
  if (typeof v === 'string') {
    const data = Buffer.from(v, 'utf8')
    const hdr = Buffer.alloc(5)
    hdr[0] = 0x73
    hdr.writeUInt32BE(data.length, 1)
    return chunks.push(hdr, data)
  }
  if (Array.isArray(v)) {
    const hdr = Buffer.alloc(5)
    hdr[0] = 0x61
    hdr.writeUInt32BE(v.length, 1)
    chunks.push(hdr)
    for (const item of v) canonical(item, chunks)
    return
  }
  const keys = Object.keys(v).sort()
  const hdr = Buffer.alloc(5)
  hdr[0] = 0x6f
  hdr.writeUInt32BE(keys.length, 1)
  chunks.push(hdr)
  for (const k of keys) {
    canonical(k, chunks)
    canonical(v[k], chunks)
  }
}

function signBundle(bundle, privateKey, publicKeyRaw) {
  const fp = crypto.createHash('sha256').update(publicKeyRaw).digest('hex')
  const table = Object.entries(bundle.files)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, val]) => {
      const bytes = typeof val === 'string' ? Buffer.from(val, 'utf8') : Buffer.from(val.base64, 'base64')
      const sha = crypto.createHash('sha256').update(bytes).digest('hex')
      return [name, typeof val === 'string' ? 'utf8' : 'base64', bytes.length, sha]
    })
  const chunks = [Buffer.from('ModuHelm/plugin/Ed25519/v1\0')]
  canonical([fp, bundle.manifest, table], chunks)
  const payload = Buffer.concat(chunks)
  const sig = crypto.sign(null, payload, privateKey)
  return {
    ...bundle,
    signature: {
      format: 'ed25519-v1',
      publicKey: publicKeyRaw.toString('base64'),
      value: sig.toString('base64'),
    },
  }
}

async function test() {
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  const mockBase = 'http://127.0.0.1:' + mock.address().port + '/v1'
  await startCore()

  // 1. Named pipe 20+ concurrent reads with zero EBUSY (S3-02)
  for (let wave = 0; wave < 2; wave++) {
    const reads = await Promise.all(
      Array.from({ length: 20 }, () => fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-' + port, 'utf8'))
    )
    assert.equal(reads.length, 20)
    for (const k of reads) assert.equal(k, admin)
  }
  console.log('PASS S3-02 named pipe 2x20 concurrent reads zero EBUSY')

  // 2. Startup failure returns non-zero exit code (S3-03)
  const dup = spawn(fs.realpathSync(process.env.BIN), ['--serve'], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, MODUHELM_HOME: home, MODUHELM_PORT: String(await freePort()) },
  })
  const [dupCode] = await once(dup, 'exit')
  assert.notEqual(dupCode, 0, 'duplicate core on locked home must exit non-zero')
  console.log('PASS S3-03 startup failure non-zero exit code =', dupCode)

  // Register mock HTTP model + an unreachable HTTP model
  const model = (await api('models', { name: 'local-mock', base: mockBase, remote: 'local' })).id
  const deadPort = await freePort()
  const deadModel = (await api('models', { name: 'dead-http', base: 'http://127.0.0.1:' + deadPort + '/v1', remote: 'ghost' })).id

  // 3. /api/state non-blocking probe on unreachable HTTP model & integer updatedAt cache key (S3-04 / B49)
  const coldState = await rawCall('state')
  const warmState = await rawCall('state')
  assert(warmState.ms < 180, `warm /api/state blocked too long: ${warmState.ms.toFixed(1)}ms`)
  const warmDeadStatus = warmState.data.models.find(m => m.id === deadModel).serviceStatus
  assert(['probing', 'unreachable'].includes(warmDeadStatus), `unexpected warm dead status: ${warmDeadStatus}`)
  await until(async () => {
    const st = await api('state')
    return st.models.find(m => m.id === deadModel)?.serviceStatus === 'unreachable'
  }, 5000)
  // Update model to bump integer updatedAt and verify cache key updates cleanly
  await api('models', { id: deadModel, name: 'dead-http-v2' })
  const afterUpdate = await rawCall('state')
  assert.equal(afterUpdate.data.models.find(m => m.id === deadModel).name, 'dead-http-v2')
  console.log(`PASS S3-04/B49 /api/state cold=${coldState.ms.toFixed(1)}ms warm=${warmState.ms.toFixed(1)}ms (no 900ms block)`)

  // 4. 1,038 jobs summary pagination vs legacy compatibility (S2-01 / H-02)
  const bigReasoning = '推理链内容'.repeat(300) // ~4.5 KB per job
  const bigMsg = '历史消息内容'.repeat(200)     // ~3.6 KB per job
  db.exec('BEGIN IMMEDIATE')
  const ins = db.prepare('INSERT INTO records VALUES(?,?,?)')
  for (let i = 0; i < 1038; i++) {
    const id = 'seed-' + String(i).padStart(4, '0')
    const job = {
      id,
      state: 'done',
      attempt: 1,
      created: 1700000000000 + i,
      started: 1700000000001 + i,
      ended: 1700000000100 + i,
      input: {
        kind: 'chat',
        model,
        session: 'bulk-sess',
        title: '任务 ' + i,
        messages: [{ role: 'user', content: bigMsg }],
      },
      context: { policy: 'smart', capacity: 8192, afterTokens: 500, messages: [{ role: 'user', content: bigMsg }] },
      result: { text: '结果' + i + ' ' + bigMsg.slice(0, 400), reasoning: bigReasoning, tokens: 120, tool_calls: [{ id: 'tc1', function: { name: 'read_file', arguments: '{}' } }] },
    }
    ins.run('jobs', id, JSON.stringify(job))
  }
  db.exec('COMMIT')

  const sumPage1 = await rawCall('jobs?view=summary&limit=50')
  assert.equal(sumPage1.data.jobs.length, 50)
  assert.equal(sumPage1.data.hasMore, true)
  assert(sumPage1.data.nextCursor && typeof sumPage1.data.nextCursor === 'string')
  assert(sumPage1.data.cursor && sumPage1.data.cursor !== sumPage1.data.nextCursor)
  const firstSum = sumPage1.data.jobs[0]
  assert.equal(firstSum.input.messages, undefined, 'summary must strip input.messages')
  assert.equal(firstSum.result.reasoning, undefined, 'summary must strip full reasoning')
  assert.equal(firstSum.result.tool_calls, undefined, 'summary must strip tool_calls')
  assert.equal(firstSum.context.messages, undefined, 'summary must strip context body')
  assert(sumPage1.bytes < 60_000, `summary page unexpectedly large: ${sumPage1.bytes} B`)

  // Walk all pages with limit=200
  const seenIds = new Set(sumPage1.data.jobs.map(j => j.id))
  let before = sumPage1.data.nextCursor
  let pages = 1
  while (before) {
    const p = await api(`jobs?view=summary&limit=200&before=${encodeURIComponent(before)}`)
    pages++
    for (const j of p.jobs) {
      assert(!seenIds.has(j.id), 'duplicate job id across pages: ' + j.id)
      seenIds.add(j.id)
    }
    if (p.hasMore) {
      assert(p.nextCursor)
      before = p.nextCursor
    } else {
      assert.equal(p.nextCursor, null)
      before = null
    }
  }
  assert.equal(seenIds.size, 1038)

  // Verify active snapshot & legacy endpoints remain fully backward compatible
  const activeSnap = await api('jobs?view=active&snapshot=1')
  assert.equal(activeSnap.jobs.length, 0)
  assert(activeSnap.instance && activeSnap.cursor)
  const legacySnap = await rawCall('jobs?snapshot=1')
  assert.equal(legacySnap.data.jobs.length, 1038)
  const legacyArr = await rawCall('jobs')
  assert(Array.isArray(legacyArr.data) && legacyArr.data.length === 1038)
  const ratio = legacySnap.bytes / sumPage1.bytes
  console.log(`PASS S2-01 1,038 jobs summary(50)=${(sumPage1.bytes / 1024).toFixed(1)}KB in ${sumPage1.ms.toFixed(1)}ms vs legacy=${(legacySnap.bytes / 1024 / 1024).toFixed(2)}MB (${ratio.toFixed(1)}x reduction, ${pages} pages walked)`)

  // 5. Active streaming in-memory state (/live UTF-8 delta) & atomic cancel (S2-02)
  streamSlow = true
  const liveRun = await api('harness/runs', {
    model,
    mode: 'agent',
    session: 'live-mem',
    prompt: 'stream-live-delta',
    messages: [{ role: 'user', content: 'stream-live-delta' }],
    conversation: { expected: '' },
    permission: { mode: 'read' },
  })
  let collectedText = ''
  let collectedReason = ''
  let gotDelta = false
  let liveMeta = null
  const liveDeadline = Date.now() + 10000
  while (Date.now() < liveDeadline) {
    const q = liveMeta
      ? `seq=${liveMeta.seq}&state=${liveMeta.state}&call=${encodeURIComponent(liveMeta.call)}&job=${encodeURIComponent(liveMeta.job)}&text=${Buffer.byteLength(collectedText)}&reasoning=${Buffer.byteLength(collectedReason)}`
      : ''
    const res = await api(`harness/runs/${liveRun.id}/live${q ? '?' + q : ''}`)
    if (res.run) {
      liveMeta = {
        seq: res.run.eventSeq,
        state: res.run.state,
        call: res.run.currentModelCall || '',
        job: res.run.activeJob || '',
      }
      if (['done', 'failed', 'cancelled'].includes(res.run.state)) break
    } else if (res.delta) {
      if (res.delta.text?.add) {
        collectedText += res.delta.text.add
        gotDelta = true
      }
      if (res.delta.reasoning?.add) {
        collectedReason += res.delta.reasoning.add
        gotDelta = true
      }
    }
    await pause(30)
  }
  assert(gotDelta, 'expected live UTF-8 streaming delta from in-memory state')
  assert(collectedText.includes('极其猫测试流式增量') || collectedReason.includes('中文UTF8'))
  // Test fast atomic cancel of a held agent run
  const cancelRun = await api('harness/runs', {
    model,
    mode: 'agent',
    session: 'live-cancel',
    prompt: 'hold-cancel-run',
    messages: [{ role: 'user', content: 'hold-cancel-run' }],
    conversation: { expected: '' },
    permission: { mode: 'read' },
  })
  await until(() => pending.has('hold-cancel-run'))
  const tCancel = performance.now()
  await api(`harness/runs/${cancelRun.id}/cancel`, {})
  const cancelledRun = await until(async () => {
    const r = (await api(`harness/runs/${cancelRun.id}`)).run
    return r.state === 'cancelled' && r
  })
  const cancelMs = performance.now() - tCancel
  assert.equal(cancelledRun.state, 'cancelled')
  assert.equal(cancelledRun.activeJob, null)
  console.log(`PASS S2-02 live UTF-8 memory delta + atomic run cancel in ${cancelMs.toFixed(1)}ms`)

  // 6. Unicode İ snippet mapping (S3-01) + Deep side-branch switch (B21) + conversations?view=summary & ?session=
  const chat = (session, text, expected = '', edit) =>
    api('jobs', {
      model,
      session,
      kind: 'chat',
      conversation: { expected, ...(edit ? { edit } : {}) },
      messages: [{ role: 'user', content: text }],
    })
  const waitJob = id =>
    until(async () => {
      const j = await api('jobs/' + id)
      return ['done', 'failed', 'cancelled'].includes(j.state) && j
    })
  const uniText = 'İ'.repeat(200) + '前缀TargetUnicodeNeedle后缀'
  const u1 = await chat('uni-branch', uniText)
  await waitJob(u1.id)
  const searchRes = await api('sessions/search', { query: 'targetunicodeneedle' })
  assert(searchRes.results.length >= 1, 'expected search hit for Unicode İ message')
  assert(searchRes.results[0].snippet.includes('TargetUnicodeNeedle'), 'snippet missed match: ' + searchRes.results[0].snippet)

  // Create multi-level branching tree: u1 -> a1 -> a2; edit a1 -> b1 -> b2 -> b3; then switch back to a2, then deep-switch to b3!
  const a1 = await chat('uni-branch', 'branch-A-1', 'jobs/' + u1.id)
  await waitJob(a1.id)
  const a2 = await chat('uni-branch', 'branch-A-2', 'jobs/' + a1.id)
  await waitJob(a2.id)
  const b1 = await chat('uni-branch', 'branch-B-1', 'jobs/' + a2.id, 'jobs/' + a1.id)
  await waitJob(b1.id)
  const b2 = await chat('uni-branch', 'branch-B-2', 'jobs/' + b1.id)
  await waitJob(b2.id)
  const b3 = await chat('uni-branch', 'branch-B-3', 'jobs/' + b2.id)
  await waitJob(b3.id)
  // Switch back to branch A
  const backA = await api('conversations', { session: 'uni-branch', action: 'switch', expected: 'jobs/' + b3.id, node: 'jobs/' + a1.id })
  assert.equal(backA.tip, 'jobs/' + a2.id)
  // Deep switch directly to b3 (two levels below b1, not a direct sibling of active path!)
  const deepB = await api('conversations', { session: 'uni-branch', action: 'switch', expected: 'jobs/' + a2.id, node: 'jobs/' + b3.id })
  assert.equal(deepB.tip, 'jobs/' + b3.id)
  assert(deepB.path.some(n => n.id === 'jobs/' + b3.id))
  // Stale expected still 409
  await api('conversations', { session: 'uni-branch', action: 'switch', expected: 'jobs/stale', node: 'jobs/' + a2.id }, 409)
  // Lightweight summary & single session endpoints
  const convSum = await api('conversations?view=summary')
  const sumItem = convSum.sessions.find(s => s.id === 'uni-branch')
  assert(sumItem && sumItem.path === undefined && sumItem.nodeCount >= 6)
  const convOne = await api('conversations?session=uni-branch')
  assert.equal(convOne.deleted, false)
  assert.equal(convOne.session.tip, 'jobs/' + b3.id)
  console.log('PASS S3-01 Unicode İ snippet + B21 deep branch switch + S2-03 conversation summary/detail')

  // 7. Local bug fixes regression checks (B16, B19, B25, B26, B37, B47, B48)
  // B37: /api/params/validate rejects non-object and non-string stop items
  const valNonObj = await api('params/validate', { values: 'not-an-object' })
  assert.equal(valNonObj.valid, false)
  const valBadStop = await api('params/validate', { values: { stop: ['ok', 123] } })
  assert.equal(valBadStop.valid, false)
  const valGoodStop = await api('params/validate', { values: { stop: ['END'] } })
  assert.equal(valGoodStop.valid, true)
  // B16 + B19: /api/context/plan uses parameterLayers and honors pin/exclude/restore-message
  const planLayered = await api('context/plan', {
    kind: 'chat',
    model,
    session: 'ctx-b19',
    messages: [{ role: 'user', content: 'hello' }],
    parameterLayers: { sessionOverride: { context_limit: 512 } },
  })
  assert.equal(planLayered.capacity, 512)
  await api('context/versions', { action: 'exclude', session: 'ctx-b19', messageKey: '0' })
  const planExcl = await api('context/plan', {
    kind: 'chat',
    model,
    session: 'ctx-b19',
    messages: [
      { role: 'user', content: 'older-drop-me' },
      { role: 'assistant', content: 'older-reply' },
      { role: 'user', content: 'current-question' },
    ],
  })
  assert.equal(planExcl.excludedMessages, 1)
  await api('context/versions', { action: 'restore-message', session: 'ctx-b19', messageKey: '0' })
  const planRestored = await api('context/plan', {
    kind: 'chat',
    model,
    session: 'ctx-b19',
    messages: [
      { role: 'user', content: 'older-drop-me' },
      { role: 'assistant', content: 'older-reply' },
      { role: 'user', content: 'current-question' },
    ],
  })
  assert.equal(planRestored.excludedMessages, 0)
  // B25: adapter command array validates all elements are strings
  await api('adapters', {
    action: 'validate',
    adapter: { id: 'exec-bad', name: 'Exec Bad', version: '1.0.0', kind: 'chat', protocol: 'exec', command: ['node', 42] },
  }, 400)
  // B26: timeline save enforces 500 clip cap & start+len <= 86400
  await api('timeline', {
    timeline: {
      lanes: [0],
      marks: [],
      clips: [{ id: 'c1', lane: 0, start: 86399, len: 5, text: 'overflow' }],
    },
  }, 400)
  // B48: chunked log tail read on >100KB log file
  const bigLogPath = path.join(home, 'seed-0000.log')
  fs.writeFileSync(bigLogPath, 'A'.repeat(90_000) + '\nEND_MARKER_CP3\n', 'utf8')
  const logRes = await api('jobs/seed-0000/log')
  assert.equal(logRes.exists, true)
  assert.equal(logRes.truncated, true)
  assert(logRes.text.endsWith('END_MARKER_CP3\n'))
  console.log('PASS B16/B19/B25/B26/B37/B48 context layers/pin/exclude, exec args, timeline, params validate, chunked log')

  // 8. H-06 Three-tier official cryptographic authentication & anti-spoofing
  const plugList = await api('plugins')
  const mhCore = plugList.plugins.find(p => p.id === 'mh-core')
  assert.deepEqual(mhCore.identity, {
    trustOrigin: 'builtin',
    officialVerified: true,
    signatureStatus: 'not-applicable',
    publisherFingerprint: null,
    development: false,
  })
  const providersList = await api('harness/providers', { action: 'list', session: 'uni-branch' })
  assert.equal(providersList.providers[0].id, 'official-harness')
  assert.equal(providersList.providers[0].identity.trustOrigin, 'builtin')
  assert.equal(providersList.providers[0].identity.officialVerified, true)
  const ctxList = await api('context/engine', { action: 'list', session: 'uni-branch' })
  assert.equal(ctxList.engines[0].identity.trustOrigin, 'builtin')
  const recState = await api('recovery', { action: 'state' })
  assert.equal(recState.identity.trustOrigin, 'builtin')
  assert.equal(recState.bindings.scheduler.identity.trustOrigin, 'builtin')
  assert.equal(recState.bindings.shell.effective.identity.trustOrigin, 'builtin')

  // Anti-spoofing: reserved ID & display names blocked
  const mkBundle = (id, name) => ({
    manifest: {
      id,
      name,
      version: '1.0.0',
      schemaVersion: 1,
      permissions: [],
      contributions: { panel: { title: name, text: 'hi' } },
    },
    files: {},
  })
  for (const [badId, badName] of [
    ['official-fake', 'Normal'],
    ['spoof-one', 'ModuHelm'],
    ['spoof-two', 'ＭｏｄｕＨｅｌｍ'],
    ['spoof-three', '官方\u200b内置'],
    ['spoof-four', ' 官 方 签 名 '],
  ]) {
    const bundle = mkBundle(badId, badName)
    const prev = await api('plugins', { action: 'preview', bundle })
    const err = await api('plugins', { action: 'install', bundle, digest: prev.digest }, 400)
    assert.match(err.error.message, /RESERVED_IDENTITY|冲突/)
  }
  await api('harness/providers', {
    action: 'register',
    trustNative: true,
    executable: process.execPath,
    script: __filename,
    provider: { id: 'official-evil', major: 1, approvals: true, cancel: true, pauseResume: 'checkpoint', trace: true, toolProtocols: ['host-model-v1'] },
  }, 400)
  await api('adapters', {
    action: 'validate',
    adapter: { id: 'official-adp', name: 'Adapter', version: '1.0.0', kind: 'chat' },
  }, 400)
  await api('adapters', {
    action: 'validate',
    adapter: { id: 'third-adp', name: '官方内置', version: '1.0.0', kind: 'chat' },
  }, 400)

  // Install unsigned third-party & non-official Ed25519 signed third-party plugins
  const unsignedB = mkBundle('demo-unsigned', 'Demo Unsigned')
  const unsignedPrev = await api('plugins', { action: 'preview', bundle: unsignedB })
  const unsignedInst = await api('plugins', { action: 'install', bundle: unsignedB, digest: unsignedPrev.digest })
  assert.deepEqual(unsignedInst.identity, {
    trustOrigin: 'third-party',
    officialVerified: false,
    signatureStatus: 'unverified',
    publisherFingerprint: null,
    development: false,
  })
  const kp = crypto.generateKeyPairSync('ed25519')
  const pubDer = kp.publicKey.export({ format: 'der', type: 'spki' })
  const pubRaw = pubDer.subarray(pubDer.length - 32)
  const thirdFp = crypto.createHash('sha256').update(pubRaw).digest('hex')
  assert.notEqual(thirdFp, OFFICIAL_FP)
  const signedB = signBundle(mkBundle('demo-signed', 'Demo Signed'), kp.privateKey, pubRaw)
  const signedPrev = await api('plugins', { action: 'preview', bundle: signedB })
  const signedInst = await api('plugins', { action: 'install', bundle: signedB, digest: signedPrev.digest })
  assert.deepEqual(signedInst.identity, {
    trustOrigin: 'third-party',
    officialVerified: false,
    signatureStatus: 'verified',
    publisherFingerprint: thirdFp,
    development: false,
  })
  assert.deepEqual(signedInst.grants, [], 'signature must never auto-grant permissions')
  console.log('PASS H-06 three-tier official identity & anti-spoofing (ID + Unicode normalized display names)')

  // 9. H-05 & H-08: Theme surface persistence, openChild arbitrary session ID/dialog, DIP geometry, recallAll
  await rawCall('window', { action: 'openChild', panel: 's_123' }, { privileged: false, expected: 403 })
  const themeRes = await api('window', { action: 'setTheme', themeId: '云白' })
  assert.deepEqual(themeRes.bg, [255, 255, 255])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'theme-surface.json'), 'utf8')).bg, [255, 255, 255])
  await api('settings', { themeId: '暖砂' })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'theme-surface.json'), 'utf8')).bg, [255, 253, 248])

  for (const [panel, kind, expectedEncoded] of [
    ['s_abc-123', 'session', 'child=s_abc-123'],
    ['550e8400-e29b-41d4-a716-446655440000', 'session', 'child=550e8400-e29b-41d4-a716-446655440000'],
    ['dialog:settings', 'dialog', 'child=dialog%3Asettings'],
    ['dialog:dock', 'dialog', 'child=dialog%3Adock'],
    ['dialog:plugins', 'dialog', 'child=dialog%3Aplugins'],
  ]) {
    const r = await api('window', { action: 'openChild', panel, kind, dryRun: true })
    assert.equal(r.ok, true)
    assert.equal(r.maxChildren, 16)
    assert(r.url.includes(expectedEncoded), r.url)
    assert(r.url.includes('&kind=' + kind), r.url)
  }
  for (const bad of ['../etc', 'dialog::settings', 'a?x=1', 'bad space']) {
    await api('window', { action: 'openChild', panel: bad, dryRun: true }, 400)
  }
  const geoSaved = await api('window', {
    action: 'geometry',
    op: 'save',
    key: 'dialog:settings',
    geometry: { monitor: 'DISPLAY2', xDip: 120, yDip: 80, widthDip: 800, heightDip: 600, maximized: false, alwaysOnTop: true },
  })
  assert.equal(geoSaved.ok, true)
  const geoResolved = await api('window', {
    action: 'geometry',
    op: 'resolve',
    geometry: geoSaved.geometry,
    monitors: [{ name: 'DISPLAY1', x: 0, y: 0, width: 2560, height: 1440, scale: 1.5 }],
    fallbackMonitor: 'DISPLAY1',
  })
  assert.equal(geoResolved.migrated, true)
  assert.equal(geoResolved.monitor, 'DISPLAY1')
  assert.equal(geoResolved.widthPx, 1200)
  assert.equal(geoResolved.heightPx, 900)
  assert.equal(geoResolved.alwaysOnTop, true)
  // recallAll returns clean no_ui in headless mode (not 500)
  const recallRes = await api('window', { action: 'recallAll' }, 400)
  assert.equal(recallRes.error.code, 'no_ui')
  console.log('PASS H-05/H-08 theme RGB persistence, openChild session/dialog whitelist, DIP geometry fallback, recallAll')

  // 10. H-12 Controlled clipboard file paste (POST /api/attachments action:"paste")
  await rawCall('attachments', { action: 'paste', session: 'paste-s', mode: 'agent' }, { privileged: false, expected: 403 })
  await api('attachments', { action: 'paste', session: '', mode: 'agent' }, 400)
  await api('attachments', { action: 'paste', session: 'paste-s', mode: 'invalid' }, 400)
  await api('attachments', { action: 'paste', session: 'paste-s', mode: 'agent', paths: ['C:\\a.txt'] }, 400)
  await api('attachments', { action: 'unknown', session: 'paste-s', mode: 'agent' }, 400)
  const pasteRes = await api('attachments', { action: 'paste', session: 'paste-s', mode: 'agent' })
  assert(Array.isArray(pasteRes.items))
  console.log('PASS H-12 attachments action:"paste" parameter boundaries & graceful response')

  // 11. H-07 Unified exit status + 409 EXIT_STATE_CHANGED + graceful & force exit
  const exitIdle = await rawCall('exit/status')
  assert(exitIdle.ms < 100, `GET /api/exit/status must not probe remotes; took ${exitIdle.ms}ms`)
  assert.equal(exitIdle.data.scope, 'core')
  assert.equal(exitIdle.data.canExitImmediately, true)
  assert.equal(exitIdle.data.persistencePending, 0)
  assert(typeof exitIdle.data.revision === 'string' && exitIdle.data.revision.length === 64)

  const h1 = await chat('exit-test-1', 'hold-exit-1')
  await until(() => pending.has('hold-exit-1'))
  const status1 = await api('exit/status')
  assert.equal(status1.canExitImmediately, false)
  assert(status1.jobs.some(j => j.id === h1.id))
  // Legacy unconfirmed exit rejected while jobs active
  await api('exit', {}, 400)
  // Force without confirm rejected
  await api('exit', { mode: 'force', confirm: false, expectedRevision: status1.revision }, 400)
  // State changes -> old expectedRevision must return 409 EXIT_STATE_CHANGED
  const h2 = await chat('exit-test-2', 'hold-exit-2')
  await until(() => pending.has('hold-exit-2'))
  const conflict = await api('exit', { mode: 'graceful', confirm: true, expectedRevision: status1.revision }, 409)
  assert.equal(conflict.error.code, 'EXIT_STATE_CHANGED')
  assert.notEqual(conflict.error.status.revision, status1.revision)
  const rev2 = conflict.error.status.revision
  // Confirmed graceful exit succeeds, writes core.exiting, and duplicate call is idempotent
  const exitOk = await api('exit', { mode: 'graceful', confirm: true, expectedRevision: rev2 })
  assert.equal(exitOk.ok, true)
  assert(fs.existsSync(path.join(home, 'core.exiting')), 'core.exiting marker must be written')
  const exitDup = await api('exit', { mode: 'graceful', confirm: true })
  assert.equal(exitDup.ok, true)
  assert.equal(exitDup.alreadyExiting, true)
  await until(() => child.exitCode !== null, 9000).catch(() => {})
  const [graceCode] = await exited
  assert.equal(graceCode, 0)
  db?.close()
  db = null
  child = null

  // Force exit test on fresh Core with active job
  const homeForce = path.join(root, 'home-force')
  await startCore(homeForce)
  const mForce = (await api('models', { name: 'local-mock', base: mockBase, remote: 'local' })).id
  const hf = await api('jobs', {
    model: mForce,
    session: 'force-exit',
    kind: 'chat',
    conversation: { expected: '' },
    messages: [{ role: 'user', content: 'hold-force-1' }],
  })
  await until(() => pending.has('hold-force-1'))
  const stForce = await api('exit/status')
  assert.equal(stForce.canExitImmediately, false)
  assert(stForce.jobs.some(j => j.id === hf.id))
  const forceOk = await api('exit', { mode: 'force', confirm: true, expectedRevision: stForce.revision })
  assert.equal(forceOk.ok, true)
  assert.equal(forceOk.mode, 'force')
  assert(fs.existsSync(path.join(homeForce, 'core.exiting')))
  const [forceCode] = await exited
  assert.equal(forceCode, 0)
  db?.close()
  db = null
  child = null
  console.log('PASS H-07 /api/exit/status local snapshot, 409 EXIT_STATE_CHANGED, idempotent graceful & force exit')
}

test()
  .finally(async () => {
    await stopCore()
    mock.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  .catch(e => {
    console.error(e)
    process.exitCode = 1
  })

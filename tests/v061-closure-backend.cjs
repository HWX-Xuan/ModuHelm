// Windows, Node >=22.13. Isolated backend integration tests for ModuHelm v0.6.1 final closure wave.
// Covers: F01/N-04/N-05 exit persistence & watchdog, N-01 concurrent revoke+trust, N-06 slow HTTP probe,
// N-09 label collision, F03 headless show latency, F06 childClosed event, F08 EXPLAIN QUERY PLAN,
// F10 binding:null parity, N-08 runs cursor, H-06 homoglyph blocking, pendingActivation timeout rollback,
// H-12 paste metadata, and lazy named-pipe 40/40 burst concurrency.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const http = require('node:http')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const { setTimeout: pause } = require('node:timers/promises')
const { DatabaseSync } = require('node:sqlite')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v061-closure-'))
const children = new Set()

const fastMock = http.createServer(async (req, res) => {
  if (req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json')
    return res.end('{"data":[{"id":"local"}]}')
  }
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  const firstUser = String(body.messages.find(m => m.role === 'user')?.content || '')
  const toolMsgs = body.messages.filter(m => m.role === 'tool')
  res.setHeader('Content-Type', 'text/event-stream')
  if (firstUser.startsWith('pin-and-sbx:')) {
    const filePath = firstUser.slice('pin-and-sbx:'.length)
    if (toolMsgs.length === 0) {
      return res.end(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-read',
                      type: 'function',
                      function: { name: 'read_file', arguments: JSON.stringify({ path: filePath }) },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }) +
          '\n\ndata: [DONE]\n\n'
      )
    }
    if (toolMsgs.length === 1) {
      return res.end(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-load-term',
                      type: 'function',
                      function: { name: 'load_toolset', arguments: JSON.stringify({ name: 'terminal' }) },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }) +
          '\n\ndata: [DONE]\n\n'
      )
    }
    if (toolMsgs.length === 2) {
      return res.end(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call-term',
                      type: 'function',
                      function: {
                        name: 'run_terminal',
                        arguments: JSON.stringify({
                          command: 'Write-Output ([IO.Path]::GetFileName($PSCommandPath))',
                        }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }) +
          '\n\ndata: [DONE]\n\n'
      )
    }
    const readOut = toolMsgs[0].content || ''
    const termOut = toolMsgs[2].content || ''
    return res.end(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: { content: 'DONE|' + readOut + '|' + termOut }, finish_reason: 'stop' }],
        }) +
        '\n\ndata: [DONE]\n\n'
    )
  }
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content: 'closure-ok' }, finish_reason: 'stop' }] }) +
      '\n\ndata: [DONE]\n\n'
  )
})

const slowMock = http.createServer(async (req, res) => {
  if (req.url.endsWith('/models')) {
    await pause(300)
    res.setHeader('Content-Type', 'application/json')
    return res.end('{"data":[{"id":"slow-ok"}]}')
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end('{}')
})

async function freePort() {
  const s = net.createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = s.address().port
  await new Promise(ok => s.close(ok))
  return port
}

async function until(check, limit = 12000, childRef = null) {
  const deadline = Date.now() + limit
  do {
    if (childRef) assert(childRef.exitCode === null, 'Core exited unexpectedly: ' + childRef.exitCode)
    const r = await check()
    if (r) return r
    await pause(25)
  } while (Date.now() < deadline)
  throw Error('Timed out waiting for condition')
}

async function startCore(customHome, extraEnv = {}) {
  const port = await freePort()
  const child = spawn(fs.realpathSync(process.env.BIN), ['--serve'], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ...extraEnv, MODUHELM_HOME: customHome, MODUHELM_PORT: String(port) },
  })
  children.add(child)
  const exited = once(child, 'exit')
  const admin = await until(
    () => fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-' + port, 'utf8').catch(() => null),
    12000,
    child
  )
  const token = fs.readFileSync(path.join(customHome, 'token'), 'utf8')
  const db = new DatabaseSync(path.join(customHome, 'console.sqlite'))
  db.exec('PRAGMA busy_timeout=3000')
  const rawCall = async (route, body, { privileged = true, expected = 200 } = {}) => {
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
    assert(
      [expected].flat().includes(r.status),
      `${route} expected ${expected} got ${r.status}: ${text.slice(0, 300)}`
    )
    return { data, status: r.status, ms }
  }
  const api = async (route, body, expected = 200) => (await rawCall(route, body, { expected })).data
  const stop = async () => {
    try { db.close() } catch {}
    if (child.exitCode === null) child.kill()
    await exited.catch(() => {})
    children.delete(child)
  }
  return { port, child, exited, admin, token, db, rawCall, api, stop }
}

const mkBundle = (id, name, version = '1.0.0', permissions = []) => ({
  manifest: {
    id,
    name,
    version,
    schemaVersion: 1,
    permissions,
    contributions: { panel: { title: name, text: 'hello ' + version } },
  },
  files: {},
})

async function run() {
  fastMock.listen(0, '127.0.0.1')
  slowMock.listen(0, '127.0.0.1')
  await Promise.all([once(fastMock, 'listening'), once(slowMock, 'listening')])
  const fastBase = 'http://127.0.0.1:' + fastMock.address().port + '/v1'
  const slowBase = 'http://127.0.0.1:' + slowMock.address().port + '/v1'

  // =========================================================================
  // Core 1: Named pipe 40/40 burst, N-06, N-09, F03, F06, F08, F10, N-08, N-01, H-06, H-12, F01
  // =========================================================================
  const home1 = path.join(root, 'home1')
  const c1 = await startCore(home1)
  try {
    // 1. Kaspersky PDM lazy named-pipe pool: 2x20 (40/40) burst concurrency with 0 EBUSY
    for (let wave = 0; wave < 2; wave++) {
      const burst = await Promise.all(
        Array.from({ length: 20 }, () =>
          fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-' + c1.port, 'utf8')
        )
      )
      assert.equal(burst.length, 20)
      for (const k of burst) assert.equal(k, c1.admin)
    }
    console.log('PASS PDM lazy named-pipe 40/40 (2x20) burst zero EBUSY')

    // 2. F03: Headless --serve POST /api/show returns no_ui promptly (no 2s wait)
    const showRes = await c1.rawCall('show', {})
    assert.equal(showRes.data.ok, false)
    assert.equal(showRes.data.status, 'no_ui')
    assert(showRes.ms < 300, `headless /api/show waited too long: ${showRes.ms.toFixed(1)}ms`)
    console.log(`PASS F03 headless /api/show returns no_ui in ${showRes.ms.toFixed(1)}ms`)

    // 3. N-06: Cold /api/state with 300ms valid HTTP model -> probing (NOT synthetic unreachable), then match
    const slowModel = (
      await c1.api('models', { name: 'slow-http', base: slowBase, remote: 'slow-ok' })
    ).id
    const cold = await c1.rawCall('state')
    const coldSlow = cold.data.models.find(m => m.id === slowModel)
    assert.equal(coldSlow.serviceStatus, 'probing', `cold status should be probing, got ${coldSlow.serviceStatus}`)
    assert(cold.ms < 260, `cold /api/state took too long: ${cold.ms.toFixed(1)}ms`)
    const warmInflight = await c1.rawCall('state')
    assert(warmInflight.ms < 100, `inflight warm /api/state blocked: ${warmInflight.ms.toFixed(1)}ms`)
    const warmSlow = warmInflight.data.models.find(m => m.id === slowModel)
    assert(['probing', 'match'].includes(warmSlow.serviceStatus))
    await until(async () => {
      const st = await c1.api('state')
      return st.models.find(m => m.id === slowModel)?.serviceStatus === 'match'
    }, 3000, c1.child)
    console.log(`PASS N-06 slow 300ms HTTP model cold=${cold.ms.toFixed(1)}ms status=probing -> background match`)

    // 4. N-09: openChild hashed label namespace separation
    const dialogDry = await c1.api('window', {
      action: 'openChild',
      panel: 'dialog:settings',
      kind: 'dialog',
      dryRun: true,
    })
    assert(dialogDry.label.startsWith('childh_'), `expected childh_ prefix, got ${dialogDry.label}`)
    const spoofPanel = dialogDry.label.slice('childh_'.length)
    const directDry = await c1.api('window', {
      action: 'openChild',
      panel: spoofPanel,
      kind: 'session',
      dryRun: true,
    })
    assert(directDry.label.startsWith('child_'), `expected child_ prefix, got ${directDry.label}`)
    assert.notEqual(dialogDry.label, directDry.label)
    console.log(`PASS N-09 openChild disjoint namespaces: ${dialogDry.label} != ${directDry.label}`)

    // 5. F06: Attached viewer childClosed notification advances Core event stream
    const beforeSnap = await c1.api('jobs?view=active&snapshot=1')
    const closedAck = await c1.api('window', {
      action: 'childClosed',
      label: dialogDry.label,
      panel: 'dialog:settings',
      kind: 'dialog',
    })
    assert.equal(closedAck.ok, true)
    const afterSnap = await c1.api('jobs?view=active&snapshot=1')
    assert(Number(afterSnap.cursor) > Number(beforeSnap.cursor), 'childClosed must emit event and advance cursor')
    console.log(`PASS F06 childClosed event emitted (cursor ${beforeSnap.cursor} -> ${afterSnap.cursor})`)

    // 6. F08 & F10: EXPLAIN QUERY PLAN uses idx_jobs_unbound + binding:null parity
    const fastModel = (
      await c1.api('models', { name: 'fast-http', base: fastBase, remote: 'local' })
    ).id
    const ins = c1.db.prepare('INSERT INTO records VALUES(?,?,?)')
    ins.run('jobs', 'f10-omitted', JSON.stringify({ id: 'f10-omitted', state: 'done', created: 1, input: { kind: 'chat', model: fastModel } }))
    ins.run('jobs', 'f10-explicit-null', JSON.stringify({ id: 'f10-explicit-null', state: 'done', created: 2, binding: null, input: { kind: 'chat', model: fastModel } }))
    ins.run('jobs', 'f10-bound', JSON.stringify({ id: 'f10-bound', state: 'done', created: 3, binding: { id: 'b1' }, input: { kind: 'chat', model: fastModel } }))

    const summary = await c1.api('jobs?view=summary&limit=50')
    const sumIds = summary.jobs.map(j => j.id)
    assert(sumIds.includes('f10-omitted'), 'summary missing omitted-binding job')
    assert(sumIds.includes('f10-explicit-null'), 'summary missing explicit binding:null job')
    assert(!sumIds.includes('f10-bound'), 'summary leaked bound job')
    const explicitNullSum = summary.jobs.find(j => j.id === 'f10-explicit-null')
    assert('binding' in explicitNullSum && explicitNullSum.binding === null, 'summary must preserve explicit binding:null')

    const planRows = c1.db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT rowid, value FROM records
         WHERE bucket='jobs'
           AND json_extract(value, '$.binding') IS NULL
           AND rowid < 999999
         ORDER BY rowid DESC
         LIMIT 50`
      )
      .all()
    const planText = planRows.map(r => r.detail).join(' | ')
    assert(planText.includes('idx_jobs_unbound'), `expected idx_jobs_unbound in plan: ${planText}`)
    assert(!planText.includes('TEMP B-TREE'), `unexpected TEMP B-TREE in plan: ${planText}`)
    console.log(`PASS F08/F10 EXPLAIN QUERY PLAN (${planText}) + binding:null parity`)

    // 7. N-08: GET /api/harness/runs cursor pagination (both before & cursor params)
    for (let i = 0; i < 5; i++) {
      ins.run(
        'harness_runs',
        `n08-run-${i}`,
        JSON.stringify({ id: `n08-run-${i}`, session: 'n08-s', state: 'done', created: 100 + i })
      )
    }
    const r1 = await c1.api('harness/runs?limit=2')
    assert.equal(r1.runs.length, 2)
    assert.equal(r1.hasMore, true)
    assert(typeof r1.nextCursor === 'string' && r1.nextCursor.length > 0)
    const r2 = await c1.api(`harness/runs?limit=2&before=${encodeURIComponent(r1.nextCursor)}`)
    assert.equal(r2.runs.length, 2)
    assert.equal(r2.hasMore, true)
    const r3 = await c1.api(`harness/runs?limit=2&cursor=${encodeURIComponent(r2.nextCursor)}`)
    assert.equal(r3.runs.length, 1)
    assert.equal(r3.hasMore, false)
    assert.equal(r3.nextCursor, null)
    const allRunIds = [...r1.runs, ...r2.runs, ...r3.runs].map(r => r.id)
    assert.equal(new Set(allRunIds).size, 5)
    console.log('PASS N-08 /api/harness/runs cursor pagination (before & cursor)')

    // 8. H-06: RedTeam homoglyph / NFKC / combining / ligature / Roman / substring blocking
    const redteamNames = [
      'оfficialbuiltin',
      'offiсialbuiltin',
      'οfficialbuiltin',
      'moδuhelm官方',
      'official\u0301builtin',
      'oﬃcialbuiltin',
      'offiⅽialbuiltin',
      'officialbuiltⅰn',
      '官方内置助手',
      'official-builtin-pro',
    ]
    for (let i = 0; i < redteamNames.length; i++) {
      const b = mkBundle(`rt-spoof-${i}`, redteamNames[i])
      const prev = await c1.api('plugins', { action: 'preview', bundle: b })
      const err = await c1.api('plugins', { action: 'install', bundle: b, digest: prev.digest }, 400)
      assert.match(err.error.message, /RESERVED_IDENTITY/)
    }
    console.log(`PASS H-06 blocked all ${redteamNames.length}/10 RedTeam homoglyph/NFKC display names`)

    // 9. N-01: Concurrent revoke(tools.execute) + trust(true) never resurrects revoked grant
    const raceBundle = mkBundle('n01-race', 'N01 Race Plugin', '1.0.0', ['tools.execute', 'data.read'])
    const racePrev = await c1.api('plugins', { action: 'preview', bundle: raceBundle })
    await c1.api('plugins', { action: 'install', bundle: raceBundle, digest: racePrev.digest })
    for (let round = 0; round < 20; round++) {
      await c1.api('plugins', { action: 'trust', id: 'n01-race', trusted: true, digest: racePrev.digest })
      await c1.api('plugins', { action: 'grant', id: 'n01-race', digest: racePrev.digest, permissions: ['tools.execute', 'data.read'] })
      await Promise.all([
        c1.api('plugins', { action: 'revoke', id: 'n01-race', digest: racePrev.digest, permissions: ['tools.execute'] }),
        c1.api('plugins', { action: 'trust', id: 'n01-race', trusted: true, digest: racePrev.digest }),
      ])
      const cur = await c1.api('plugins', { action: 'get', id: 'n01-race' })
      assert(!cur.grants.includes('tools.execute'), `round ${round}: tools.execute resurrected!`)
    }
    console.log('PASS N-01 20/20 concurrent HTTP revoke+trust never resurrected tools.execute')

    // 10. H-12: Clipboard paste response includes truncated & totalCount metadata
    const pasteMeta = await c1.api('attachments', { action: 'paste', session: 'h12-s', mode: 'agent' })
    assert(Array.isArray(pasteMeta.items))
    assert.equal(typeof pasteMeta.truncated, 'boolean')
    assert.equal(typeof pasteMeta.totalCount, 'number')
    console.log('PASS H-12 attachments paste returns truncated & totalCount metadata')

    // 10b. tool_read_file handle pinning & wsandbox non-hidden runner filename (mh-cmd-*.ps1)
    const wsDir = path.join(root, 'ws-pin')
    fs.mkdirSync(wsDir, { recursive: true })
    const pinnedFile = path.join(wsDir, 'sample.txt')
    fs.writeFileSync(pinnedFile, 'PINNED_HANDLE_CONTENT_OK\n', 'utf8')
    const pinRun = await c1.api('harness/runs', {
      model: fastModel,
      mode: 'agent',
      session: 'pin-sbx-sess',
      prompt: 'pin-and-sbx:' + pinnedFile,
      messages: [{ role: 'user', content: 'pin-and-sbx:' + pinnedFile }],
      conversation: { expected: '' },
      permission: { mode: 'directory', directories: [wsDir] },
    })
    const pinDone = await until(async () => {
      const r = (await c1.api(`harness/runs/${pinRun.id}`)).run
      return ['done', 'failed', 'cancelled'].includes(r.state) ? r : null
    }, 15000, c1.child)
    assert.equal(pinDone.state, 'done', 'pin-and-sbx run failed: ' + JSON.stringify(pinDone.error))
    const finalReply = String(pinDone.answer || pinDone.messages?.at(-1)?.content || '')
    assert(finalReply.includes('PINNED_HANDLE_CONTENT_OK'), 'pinned read_file missing content: ' + finalReply)
    assert(/mh-cmd-[0-9a-f]+\.ps1/i.test(finalReply), 'wsandbox script should be mh-cmd-<shortid>.ps1: ' + finalReply)
    assert(!finalReply.includes('.moduhelm-sandbox-'), 'old hidden sandbox script name still present')
    console.log('PASS tool_read_file handle pinning + wsandbox non-hidden mh-cmd-<shortid>.ps1 runner')

    // 11. F01 / N-04 / N-05: Dual-failure persistence pending rejects graceful exit with 409 PERSISTENCE_PENDING,
    //     keeps Core alive (no watchdog exit), then recovers and flushes cleanly once fault clears!
    c1.db.exec(`
      CREATE TRIGGER fail_terminal_job
      BEFORE UPDATE ON records
      WHEN NEW.bucket = 'jobs'
        AND json_extract(NEW.value, '$.input.session') = 'f01-dual-fail'
        AND json_extract(NEW.value, '$.state') IN ('done','failed','cancelled')
      BEGIN
        SELECT RAISE(ABORT, 'injected terminal DB write failure');
      END;
    `)
    // Also inject a directory colliding with any pending-job-<id>-<created>.json after creation,
    // OR even cleaner: submit job with a deterministic check -> we can block the exact journal path
    // by inserting an active job? No, submit creates a fresh job id; let's intercept by creating a
    // read-only / failing trigger AND letting finish_job create pending-job, then deleting/replacing it?
    // Wait: submit immediately executes fastMock. Let's hold fastMock? No, let's test BOTH:
    // Create a pending job via a quick custom fast-fail trigger + block journal by making a dir?
    // Even simpler: after job enters pending_jobs with journaled=true, remove the journal file on disk
    // and replace that exact path with an empty directory (so try_write_journal during flush ALSO fails!).
    const f01Job = await c1.api('jobs', {
      model: fastModel,
      session: 'f01-dual-fail',
      kind: 'chat',
      conversation: { expected: '' },
      messages: [{ role: 'user', content: 'must-not-lose' }],
    })
    await until(async () => {
      const st = await c1.api('exit/status')
      return st.persistencePending === 1
    }, 5000, c1.child)
    const jPath = path.join(home1, `pending-job-${f01Job.id}-${f01Job.created}.json`)
    if (fs.existsSync(jPath)) {
      fs.rmSync(jPath, { force: true })
    }
    fs.mkdirSync(jPath) // Now DB write fails AND journal file does not exist & cannot be created!

    const stPending = await c1.api('exit/status')
    assert.equal(stPending.persistencePending, 1)
    assert.equal(stPending.canExitImmediately, false)
    // N-04: graceful without confirm must be rejected (400)
    await c1.api('exit', { mode: 'graceful' }, 400)
    // F01: graceful WITH confirm must flush, detect unjournaled pending job, and reject with 409 PERSISTENCE_PENDING!
    const rej = await c1.api(
      'exit',
      { mode: 'graceful', confirm: true, expectedRevision: stPending.revision },
      409
    )
    assert.equal(rej.error.code, 'PERSISTENCE_PENDING')
    assert(!fs.existsSync(path.join(home1, 'core.exiting')), 'rejected exit must not write core.exiting')
    // Core must remain alive and serving!
    const stillUp = await c1.api('status')
    assert.equal(stillUp.pendingJobWrites, 1)

    // Now clear the injected DB failure trigger (journal dir still blocked -> DB flush must succeed!)
    c1.db.exec('DROP TRIGGER fail_terminal_job;')
    const stReady = await c1.api('exit/status')
    const okExit = await c1.api('exit', {
      mode: 'graceful',
      confirm: true,
      expectedRevision: stReady.revision,
    })
    assert.equal(okExit.ok, true)
    const [exitCode] = await c1.exited
    assert.equal(exitCode, 0, `expected clean exit 0 after flush, got ${exitCode}`)
    // Verify finished job state and result were persisted to SQLite (zero data loss!)
    const row = c1.db
      .prepare("SELECT value FROM records WHERE bucket='jobs' AND id=?")
      .get(f01Job.id)
    const persisted = JSON.parse(row.value)
    assert.equal(persisted.state, 'done')
    assert.equal(persisted.result.text, 'closure-ok')
    assert.equal(persisted.storageError, undefined)
    console.log('PASS F01/N-04/N-05 dual-failure rejected 409 PERSISTENCE_PENDING, cleared fault flushed & exited 0 with done result intact')
  } finally {
    await c1.stop()
  }

  // =========================================================================
  // Core 2: pendingActivation in-process timeout auto-rollback (fast env var)
  // =========================================================================
  const home2 = path.join(root, 'home2')
  const c2 = await startCore(home2, { MODUHELM_ACTIVATION_TIMEOUT_MS: '500' })
  try {
    const b1 = mkBundle('act-timeout', 'Activation Timeout Demo', '1.0.0', ['data.read'])
    const p1 = await c2.api('plugins', { action: 'preview', bundle: b1 })
    await c2.api('plugins', { action: 'install', bundle: b1, digest: p1.digest })
    await c2.api('plugins', { action: 'trust', id: 'act-timeout', trusted: true, digest: p1.digest })
    await c2.api('plugins', { action: 'grant', id: 'act-timeout', digest: p1.digest, permissions: ['data.read'] })
    await c2.api('plugins', { action: 'enable', id: 'act-timeout' })

    const b2 = mkBundle('act-timeout', 'Activation Timeout Demo', '1.1.0', ['data.read'])
    const p2 = await c2.api('plugins', { action: 'preview', bundle: b2 })
    const upd = await c2.api('plugins', {
      action: 'update',
      id: 'act-timeout',
      bundle: b2,
      digest: p2.digest,
      currentDigest: p1.digest,
      confirm: true,
    })
    assert.equal(upd.pendingActivation, true)
    assert.equal(upd.digest, p2.digest)

    // Without restarting Core, wait for in-process timeout auto-rollback!
    const rolled = await until(async () => {
      const cur = await c2.api('plugins', { action: 'get', id: 'act-timeout' })
      return cur.pendingActivation === false && cur.digest === p1.digest ? cur : null
    }, 5000, c2.child)
    assert.equal(rolled.enabled, false)
    assert.deepEqual(rolled.grants, [])
    assert.equal(rolled.updateState, 'rolledBack')
    console.log('PASS pendingActivation in-process timeout auto-rolled back to v1, disabled & cleared grants')
  } finally {
    await c2.stop()
  }
}

run()
  .finally(async () => {
    for (const ch of children) {
      if (ch.exitCode === null) ch.kill()
    }
    fastMock.close()
    slowMock.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  .catch(e => {
    console.error(e)
    process.exitCode = 1
  })

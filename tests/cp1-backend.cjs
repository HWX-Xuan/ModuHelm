// Windows Core integration. Set BIN to the freshly built binary and PYEXE to Python 3.
// Only local fixtures, no UI, real weights, external providers or live hardware.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const http = require('node:http')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: pause } = require('node:timers/promises')
const assert = require('node:assert/strict')

async function until(check, timeout = 5000) {
  const deadline = Date.now() + timeout
  do {
    const result = await check()
    if (result) return result
    await pause(35)
  } while (Date.now() < deadline)
  throw Error('Timed out: ' + check)
}

async function test(root) {
  const home = path.join(root, 'home')
  const python = fs.realpathSync(process.env.PYEXE)
  const exe = fs.realpathSync(process.env.BIN)
  const studio = path.join(root, 'studio')
  const modelPath = purpose => path.join(studio, 'models', 'Qwen3-TTS-12Hz-1.7B-' + purpose)
  for (const purpose of ['Base', 'VoiceDesign']) fs.mkdirSync(modelPath(purpose), {recursive: true})
  fs.cpSync(path.join(__dirname, 'fixtures/voice'), path.join(studio, 'app'), {recursive: true})
  // Simulate a Python cleanup hook blocking after the worker says goodbye.
  fs.appendFileSync(path.join(studio, 'app', 'worker_tts.py'), `
import atexit
@atexit.register
def slow_cleanup():
    if (STATE / "slow_stop").exists():
        (STATE / "stopping").touch()
        time.sleep(30)
`)
  const put = (file, text) => fs.writeFileSync(path.join(root, file), text)
  put('gpu.json', JSON.stringify([{name: 'Fixture GPU', free: 15000, total: 18000}]))
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const base = 'http://127.0.0.1:' + port
  const core = spawn(exe, ['--serve'], { windowsHide: true, stdio: 'ignore', env: {
    ...process.env, MODUHELM_HOME: home, MODUHELM_PORT: String(port), FAKE_VOICE_DIR: root,
    MODUHELM_TEST_GPU_FILE: path.join(root, 'gpu.json'),
  }})
  const exited = once(core, 'exit')
  try {
    await until(() => {
      assert.equal(core.exitCode, null, 'Isolated Core failed to start')
      return fs.existsSync(path.join(home, 'credential-v2'))
    })
    const token = fs.readFileSync(path.join(home, 'token'), 'utf8')
    const admin = await until(() => fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-' + port, 'utf8').catch(() => null))
    const call = async (route, body, privileged = false, expected = 200) => {
      const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
      if (privileged) headers['X-ModuHelm-Management'] = admin
      const r = await fetch(base + '/api/' + route, { headers, redirect: 'error', signal: AbortSignal.timeout(4000),
        ...(body ? {method: 'POST', body: JSON.stringify(body)} : {}) })
      const data = await r.json()
      assert.equal(r.status, expected, route + ' ' + (data.error?.message || r.status))
      return data
    }
    const post = (route, body) => call(route, body, true)
    for (const route of ['/', '/recovery', '/api/status', '/api/bridge']) {
      const status = await new Promise((resolve, reject) => {
        const req = http.get(base + route, { headers: {Host: 'not-local.invalid:' + port}, signal: AbortSignal.timeout(3000) },
          res => {res.resume(); resolve(res.statusCode)})
        req.on('error', reject)
      })
      assert.equal(status, 403, route)
    }
    for (const route of ['settings', 'providers', 'models', 'models/delete-plan', 'models/delete',
      'models/recycle', 'engines', 'adapters', 'instances', 'window', 'unload', 'exit']) {
      const result = await call(route, {}, false, 403)
      assert.equal(result.error.code, 'MANAGEMENT_REQUIRED')
    }
    for (const target of [home, root, path.join(home, 'token')]) {
      const err = await call('models', {name:'private', path:target}, true, 400)
      assert.match(err.error.message, /私有目录/)
    }
    const {engine} = await post('engines', {name:'Fixture', adapter:'qwen3tts', path:studio, python})
    const {id:model} = await post('models', {name:'TTS', kind:'tts', path:modelPath('Base'), engineId:engine.id})
    await call('models', {id:model, path:home}, true, 400)
    const submit = async opts => (await call('jobs', {kind:'load', model, timeout_s:1e50, ...opts})).id
    const wait = id => until(async () => {
      const j = await call('jobs/' + id)
      return ['done','failed','cancelled'].includes(j.state) && j
    })
    const cancel = async id => {
      await call('jobs/' + id + '/cancel', {})
      assert.equal((await wait(id)).state, 'cancelled')
    }
    const dead = pid => until(() => {
      try { process.kill(pid, 0); return false } catch (e) { return e.code === 'ESRCH' }
    })
    const bad = await wait(await submit({gpu:1}))
    assert.equal(bad.state, 'failed')
    assert.match(bad.error.message, /GPU 0/)
    put('init_delay', '30')
    const cold = await submit({})
    const log = path.join(root, 'init.log')
    const pid = await until(() => fs.existsSync(log) && Number(fs.readFileSync(log,'utf8').split(' ')[1]))
    await call('instances')
    await post('capability/list', {})
    await call('exit', {}, true, 400)
    await cancel(cold)
    await dead(pid)
    await post('instances', {action:'unload', id:model})
    put('init_delay', '0')
    put('gen_delay', '30')
    const running = await submit({kind:'design', text:'test', description:'test', name:'fixture'})
    const generating = await until(async () => (await call('state')).models.find(m => m.id === model)
      .voice.instances.find(i => i.currentJob === running && i.state === 'running'))
    await cancel(running)
    await dead(generating.pid)
    await post('unload', {id:model})
    const first = await wait(await submit({}))
    assert.equal(first.state, 'done', first.error?.message)
    put('slow_stop', '1')
    const unload = post('unload', {id:model})
    await until(() => fs.existsSync(path.join(root, 'stopping')))
    // A concurrent configuration save takes operations, but must not await this worker.
    await post('settings', {voiceTimeoutSeconds:120})
    assert.equal((await call('instances')).instances.find(i => i.modelId === model).state, 'unloading')
    await unload
    await dead(first.result.voice.pid)
    const loaded = await wait(await submit({gpu:0}))
    assert.equal(loaded.state, 'done', loaded.error?.message)
    const worker = loaded.result.voice.pid
    assert.ok((await call('instances')).instances.some(i => i.pid === worker && i.reusable))
    await post('capability/list', {})
    // N-04 unified exit contract: resident model requires explicit confirmation before graceful exit.
    await call('exit', {}, true, 400)
    const began = Date.now()
    await post('exit', {mode: 'graceful', confirm: true})
    await until(() => core.exitCode !== null, 9000)
    assert.equal(core.exitCode, 0)
    await dead(worker)
    console.log('PASS CP1 Core: Host, management, private paths, GPU, cancellation, unload, snapshots, resident exit in', Date.now()-began, 'ms')
  } finally {
    if (core.exitCode === null) core.kill()
    await exited
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cp1-http-'))
test(root).finally(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:4}))
  .catch(e => { console.error(e); process.exitCode = 1 })

const fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process'),
  assert = require('node:assert/strict')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function start(fn, mode = '--serve', setup = () => ({})) {
  const dir = fs.mkdtempSync(path.resolve('.smoke-' + Date.now() + '-'))
  // Ask Windows for a free loopback port. Never attach to an existing service.
  const port = await new Promise((resolve, reject) => {
    const probe = require('node:net').createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const free = probe.address().port
      probe.close(() => resolve(free))
    })
  })
  const base = 'http://127.0.0.1:' + port
  const exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
  const extraEnv = setup(dir)
  const proc = cp.spawn(exe, [mode], {
    windowsHide: true,
    env: { ...process.env, ...extraEnv, MODUHELM_PORT: String(port), MODUHELM_HOME: dir },
  })
  try {
    for (let i = 0; i < 120 && (!fs.existsSync(path.join(dir, 'credential-v2')) || !fs.existsSync(path.join(dir, 'token'))) && proc.exitCode===null; i++)
      await pause(100)
    if (!fs.existsSync(path.join(dir, 'token')) && fs.existsSync(path.join(dir, 'startup.log'))) throw Error(fs.readFileSync(path.join(dir, 'startup.log'), 'utf8'))
    const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
    const management = () => fs.promises.readFile('\\\\.\\pipe\\ModuHelm-admin-'+port,'utf8')
    const call = async (route, body) => {
      let r = await fetch(base + route, {
        headers: {
          ...(body && (route.startsWith('/api/harness/')||route==='/api/providers'||route==='/api/conversations') ? {'X-ModuHelm-Management':await management()} : {}),
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      if (!r.ok) throw Error(await r.text())
      return r.json()
    }
    const wait = async (id) => {
      for (let i = 0; i < 600; i++) {
        const j = await call('/api/jobs/' + id)
        if (!['queued', 'waiting', 'running'].includes(j.state)) return j
        await pause(500)
      }
      throw Error('timeout')
    }
    const job = async (input) => {
      const j = await wait((await call('/api/jobs', input)).id)
      console.log(input.kind, j.state, j.result || j.error)
      assert.equal(j.state, 'done')
      return j
    }
    await pause(1100)
    await fn({ base, management, call, job, wait, dir, token, pause, proc })
  } finally {
    try {
      const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
      await fetch(base + '/api/exit', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
      })
      await pause(800)
    } catch {}
    if (proc.exitCode === null) proc.kill()
  }
}
module.exports = { start }

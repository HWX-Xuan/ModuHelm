const fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process'),
  assert = require('node:assert/strict')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function start(fn, mode = '--serve') {
  const dir = path.resolve('.smoke-' + Date.now()),
    port = 19080 + Math.floor(Math.random() * 800)
  const base = 'http://127.0.0.1:' + port
  const exe = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
  const proc = cp.spawn(exe, [mode], {
    windowsHide: true,
    env: { ...process.env, MODUHELM_PORT: String(port), MODUHELM_HOME: dir },
  })
  try {
    for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'token')); i++)
      await pause(100)
    const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
    const call = async (route, body) => {
      let r = await fetch(base + route, {
        headers: {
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
    await fn({ base, call, job, wait, dir, token, pause, proc })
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

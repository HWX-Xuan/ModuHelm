// P0-C C1/C3 acceptance: fake local engine built as a temp binary, dummy temp weights only.
// Covers missing engine, bad path, port conflict, save+retry, stage/elapsed/log/cancel, timeout+failure release,
// user-chosen CPU retry override, same-config reuse, conflicting config rejection, queue cancel, API stream lease, UI controls.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')
const http = require('node:http')
const net = require('node:net')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { start } = require('./helper.cjs')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-loaddiag-'))
const ART = path.resolve('artifacts/v0.2.3/load'); fs.mkdirSync(ART, { recursive: true })
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
const fakeSrc = path.resolve('tests/fake-engine.cs')
const fakeExe = path.join(ROOT, 'fake-llama-server.exe')
cp.execFileSync(CSC, ['/nologo', '/optimize+', '/r:System.dll', '/out:' + fakeExe, fakeSrc], { stdio: 'inherit' })
assert(fs.existsSync(fakeExe), 'fake engine compile failed')
const cfgPath = path.join(ROOT, 'engine.cfg'), pidFile = path.join(ROOT, 'pids.txt')
process.env.FAKE_ENGINE_CFG = cfgPath
const setCfg = (o) => fs.writeFileSync(cfgPath, Object.entries({ delayMs: 300, mode: 'ok', chatDelayMs: 0, pidfile: pidFile, ...o }).map(([k, v]) => k + '=' + v).join('\n'))
setCfg({})
const pids = () => fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8').split(/\r?\n/).filter(Boolean).map(Number) : []
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const waitDead = async (list) => { for (let i = 0; i < 40; i++) { if (list.every((p) => !alive(p))) return true; await pause(100) } return false }
const portClosed = (port) => new Promise((resolve) => { const s = net.connect({ host: '127.0.0.1', port }); s.once('connect', () => { s.destroy(); resolve(false) }); s.once('error', () => resolve(true)); setTimeout(() => { s.destroy(); resolve(true) }, 500) })

process.on('unhandledRejection', (e) => { console.error('UNHANDLED', e); process.exitCode = 1 })
const heartbeat = setInterval(() => {}, 1000)
;(async () => {
  let browser
  try {
    await start(async ({ call, base, token, pause: p, dir }) => {
      const waitJob = async (id, ms = 30000) => {
        const t = Date.now(); let j
        while (Date.now() - t < ms) { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await p(100) }
        throw Error('job wait timeout ' + id + ' ' + JSON.stringify(j))
      }
      const state = () => call('/api/state')
      const model = async (id) => (await state()).models.find((m) => m.id === id)
      const waitState = async (fn, label, ms = 8000) => {
        const t = Date.now(); let v
        while (Date.now() - t < ms) { v = await state(); if (fn(v)) return v; await p(120) }
        throw Error('state wait failed: ' + label + ' :: ' + JSON.stringify(v && { models: v.models.map((m) => ({ id: m.id, online: m.online, available: m.engineAvailable, status: m.serviceStatus })) }))
      }
      const unload = async (id) => {
        await call('/api/unload', { id })
        await waitState((s) => !s.models.find((m) => m.id === id).online, 'unloaded')
      }
      const gguf = path.join(ROOT, 'weights', 'diagnostic.gguf'); fs.mkdirSync(path.dirname(gguf), { recursive: true }); fs.writeFileSync(gguf, Buffer.alloc(4096, 7))
      const eng = await call('/api/engines', { name: 'Fake llama.cpp', adapter: 'llama.cpp', exe: fakeExe, path: ROOT })
      assert(eng.available === true && eng.engine && eng.engine.id)
      const engineId = eng.engine.id

      // ---- C1: missing engine -> save model -> retry the SAME job succeeds ----
      let m = await call('/api/models', { name: '加载诊断临时模型', path: gguf })
      let st = await state(); assert.equal(st.models.length, 1); const id = m.id
      let port = st.models[0].port; assert(Number.isInteger(port))
      let j = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 1024, timeout_s: 5 })
      let r = await waitJob(j.id)
      assert.equal(r.state, 'failed'); assert.match(r.error.message, /尚未选择引擎/); assert.match(r.error.message, /引擎与路径/)
      await call('/api/models', { id, engineId })
      st = await state(); assert.equal(st.models[0].engineAvailable, true)
      await call('/api/jobs/' + j.id + '/retry', {})
      r = await waitJob(j.id); assert.equal(r.state, 'done', JSON.stringify(r.error)); assert.equal(r.result.ready, true)
      await unload(id)
      console.log('PASS C1a: missing engine fails readably; saving engine selection lets the same job be retried successfully')

      // ---- C1: wrong exe path (engine path breaks after save) -> fix -> retry ----
      fs.renameSync(fakeExe, fakeExe + '.away')
      st = await state(); assert.equal(st.models[0].engineAvailable, false)
      j = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 1024, timeout_s: 5 })
      r = await waitJob(j.id); assert.equal(r.state, 'failed'); assert.match(r.error.message, /不可用/); assert.match(r.error.message, /未找到/)
      fs.renameSync(fakeExe + '.away', fakeExe)
      await call('/api/models', { id, engineId })
      st = await state(); assert.equal(st.models[0].engineAvailable, true)
      await call('/api/jobs/' + j.id + '/retry', {})
      r = await waitJob(j.id); assert.equal(r.state, 'done', JSON.stringify(r.error))
      await unload(id)
      console.log('PASS C1b: missing executable reported; restoring path + save makes state available and retry succeeds')

      // ---- C1: port conflict -> close squatter -> retry ----
      const squatter = http.createServer((q, s) => { s.writeHead(200, { 'Content-Type': 'application/json' }); s.end('{"data":[]}') })
      await new Promise((res, rej) => { squatter.once('error', rej); squatter.listen(port, '127.0.0.1', res) })
      j = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 1024, timeout_s: 5 })
      r = await waitJob(j.id); assert.equal(r.state, 'failed'); assert.match(r.error.message, /已被占用/); assert.match(r.error.message, new RegExp(String(port)))
      await new Promise((res) => { squatter.closeAllConnections?.(); squatter.close(() => res()) })
      await call('/api/jobs/' + j.id + '/retry', {})
      r = await waitJob(j.id); assert.equal(r.state, 'done', JSON.stringify(r.error))
      await unload(id)
      console.log('PASS C1c: occupied port rejected without touching occupant; retry succeeds after it is released')

      // ---- C1/C2 UI: stage, elapsed, log endpoint/entry, cancel, failure options, user-chosen CPU retry ----
      setCfg({ delayMs: 20000, mode: 'ok', chatDelayMs: 0 })
      const uiJob = await call('/api/jobs', { kind: 'load', model: id, layers: 99, ctx: 2048, timeout_s: 45 })
      const t0 = Date.now(); let cur, seenStage = false
      for (let n = 0; n < 80 && !seenStage; n++) {
        cur = await call('/api/jobs/' + uiJob.id)
        if (cur.state === 'running' && cur.progress?.stage === '加载模型权重' && cur.progress.elapsed_ms >= 600) seenStage = true
        else await p(100)
      }
      assert(seenStage, 'no staged progress observed: ' + JSON.stringify(cur))
      assert.equal(cur.progress.timeout_ms, 45000); assert.match(cur.progress.log, /\.log$/i)
      const lj = await call('/api/jobs/' + uiJob.id + '/log')
      assert(lj.exists && lj.path === cur.progress.log); assert.match(lj.text, /load_model: loading model/); assert.match(lj.text, /diagnostic\.gguf/)
      const logText = lj.text
      browser = await chromium.launch()
      const page = await browser.newPage({ viewport: { width: 1500, height: 940 } })
      const errs = []; page.on('pageerror', (e) => errs.push(String(e))); page.setDefaultTimeout(6000)
      await page.goto(base + '/#' + token); await page.waitForSelector('.module.session'); await p(300)
      const act = (a) => page.locator(`[data-a="${a}"]:visible`).first().click()
      await act('tool:dock'); const dock = page.locator('[data-win="dock"]'); await dock.waitFor()
      const card = dock.locator('.modelCard[data-model="0"]'); await card.waitFor()
      const detail = card.locator('[data-loadstate]'); await detail.waitFor()
      await page.waitForFunction(() => { const e = document.querySelector('[data-win="dock"] .modelCard[data-model="0"] [data-loadstate]'); return e && /\d+\.\d 秒/.test(e.textContent) }, null, { timeout: 8000 })
      const detailText = await detail.innerText(); assert.match(detailText, /加载模型权重 · \d+\.\d 秒/)
      assert(await card.locator('[data-a^="cancelJob:"]:visible').count() > 0, 'cancel missing during load')
      await page.screenshot({ path: path.join(ART, 'ui-01-loading-stage-elapsed.png') })
      await card.locator('[data-a^="loadLog:"]').click()
      const logWin = page.locator('[data-win="loadLog"]'); await logWin.waitFor()
      assert((await logWin.innerText()).includes('load_model: loading model'))
      await page.screenshot({ path: path.join(ART, 'ui-02-load-log-dialog.png') })
      await logWin.locator('[data-a="winX"]').click()
      // cancel through the real card button, then inspect failure/recovery options
      await card.locator('[data-a^="cancelJob:"]').click()
      r = await waitJob(uiJob.id, 8000); assert.equal(r.state, 'cancelled')
      await p(900)
      // wait until structural rerender repaints card
      const fail = card.locator('.loadFailure'); await fail.waitFor({ timeout: 6000 })
      const ft = await fail.innerText(); assert.match(ft, /已取消|cancel/i); assert.match(ft, /重试/); assert.match(ft, /纯 CPU 重试/); assert.match(ft, /改配置/); assert.match(ft, /日志/)
      const pj = pids(); assert(pj.length >= 1); assert(await waitDead(pj.slice(-1)), 'cancelled engine process still alive')
      assert(await portClosed(port), 'port still open after cancel')
      assert.equal((await model(id)).online, false)
      await page.screenshot({ path: path.join(ART, 'ui-03-cancelled-options.png') })
      // user-chosen CPU retry from the failure card (same job id; no silent switch on saved config)
      setCfg({ delayMs: 550, mode: 'ok', chatDelayMs: 0 })
      await fail.locator('[data-a^="retryCpuJob:"]').click()
      r = await waitJob(uiJob.id, 10000); assert.equal(r.state, 'done', JSON.stringify(r.error)); assert.equal(r.input.layers, 0); assert.equal(r.input.ctx, 2048)
      await waitState((s) => s.models.find((x) => x.id === id).online, 'UI CPU retry loaded')
      await p(700)
      assert.equal(await dock.locator('.loadFailure').count(), 0)
      await page.screenshot({ path: path.join(ART, 'ui-04-cpu-retry-loaded.png') })
      assert.equal(errs.length, 0, 'page errors: ' + errs.join(' | ')); console.log('PASS C1/C2 UI: stage+elapsed, log dialog, cancel button, failed card options, user-chosen CPU retry')
      await browser.close(); browser = null
      await unload(id)

      // ---- C3: timeout reports actual elapsed+phase+log, kills managed process/port, retry with user-chosen CPU override succeeds ----
      setCfg({ delayMs: 150, mode: 'hang', chatDelayMs: 0 })
      const before = pids().length, t1 = Date.now()
      let tj = await call('/api/jobs', { kind: 'load', model: id, layers: 99, ctx: 2048, timeout_s: 5 })
      let tr = await waitJob(tj.id, 25000); const waited = Date.now() - t1
      assert.equal(tr.state, 'failed'); assert(waited >= 4500 && waited < 10000, 'timeout elapsed ' + waited)
      assert.match(tr.error.message, /模型加载超时/); assert.match(tr.error.message, /实际等待/); assert.match(tr.error.message, /上限 5 秒/); assert.match(tr.error.message, /阶段：加载模型权重/); assert.match(tr.error.message, /日志：/)
      assert(tr.progress && tr.progress.elapsed_ms >= 3500, 'progress elapsed on timeout ' + JSON.stringify(tr.progress))
      const newPids = pids().slice(before); assert(newPids.length >= 1); assert(await waitDead(newPids), 'timed out engine still alive')
      assert(await portClosed(port), 'port still open after timeout'); assert.equal((await model(id)).online, false)
      setCfg({ delayMs: 300, mode: 'ok', chatDelayMs: 0 })
      let rr = await call('/api/jobs/' + tj.id + '/retry', { layers: 0, ctx: 2048, policy: 'ask' })
      assert.equal(rr.id, tj.id); assert.equal(rr.input.layers, 0); assert.equal(rr.input.ctx, 2048)
      tr = await waitJob(tj.id, 12000); assert.equal(tr.state, 'done', JSON.stringify(tr.error))
      await unload(id)
      console.log('PASS C3a: timeout gives actual elapsed/phase/log; failed release kills child & frees port; CPU override retry recovers')

      // ---- C3: same config reuses one instance; different config conflicts; queue cancel; stream lease ----
      setCfg({ delayMs: 1200, mode: 'ok', chatDelayMs: 2500 }); fs.writeFileSync(pidFile, '')
      const ja = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 2048, timeout_s: 20 })
      const jb = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 2048, timeout_s: 20 })
      const [ra, rb] = await Promise.all([waitJob(ja.id, 12000), waitJob(jb.id, 12000)])
      assert.equal(ra.state, 'done', JSON.stringify(ra.error)); assert.equal(rb.state, 'done', JSON.stringify(rb.error))
      const jc = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 2048, timeout_s: 20 }); const rc = await waitJob(jc.id, 5000)
      assert.equal(rc.state, 'done'); assert.equal(pids().length, 1, 'same config launched duplicate processes: ' + pids())
      const cj = await call('/api/jobs', { kind: 'chat', model: id, messages: [{ role: 'user', content: 'hi' }], max_tokens: 8, temperature: 0 })
      const cjr = await waitJob(cj.id, 12000); assert.equal(cjr.state, 'done', JSON.stringify(cjr.error)); assert.match(cjr.result.text, /模拟回复/); assert.equal(pids().length, 1)
      const jd = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 4096, timeout_s: 5 }); const rd = await waitJob(jd.id, 8000)
      assert.equal(rd.state, 'failed'); assert.match(rd.error.message, /另一配置|先卸载/)
      const je = await call('/api/jobs', { kind: 'load', model: id, timeout_s: 5 }); const re = await waitJob(je.id, 8000)
      assert.equal(re.state, 'failed'); assert.match(re.error.message, /另一配置|先卸载/)
      // shared queue: a RAM-impossible queued job for another (not loaded) model waits and can be cancelled
      const gguf2 = path.join(ROOT, 'weights', 'waiting.gguf'); fs.copyFileSync(gguf, gguf2)
      const m2 = await call('/api/models', { name: '排队诊断临时模型', path: gguf2, engineId })
      let wj = await call('/api/jobs', { kind: 'load', model: m2.id, layers: 0, ctx: 2048, policy: 'queue', ramReserve: 10000000, timeout_s: 5 })
      for (let n = 0; n < 40; n++) { wj = await call('/api/jobs/' + wj.id); if (wj.state === 'waiting') break; await p(150) }
      assert.equal(wj.state, 'waiting'); await call('/api/jobs/' + wj.id + '/cancel', {}); wj = await waitJob(wj.id, 5000); assert.equal(wj.state, 'cancelled')
      assert.equal((await model(id)).online, true); assert.equal(pids().length, 1)
      assert.equal((await model(m2.id)).online, false); await call('/api/forget', { id: m2.id })
      // managed API stream holds a lease until the last chunk
      const res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id, messages: [{ role: 'user', content: 'hi' }], stream: true, chat_template_kwargs: { enable_thinking: false } }) })
      assert(res.ok)
      for (let n = 0; n < 20; n++) { if ((await model(id)).apiBusy) break; await p(80) }
      assert.equal((await model(id)).apiBusy, true)
      await assert.rejects(() => call('/api/unload', { id }), /仍有 API 请求正在使用此模型/)
      await assert.rejects(() => call('/api/forget', { id }), /请先卸载|等待任务结束|仍有/)
      const streamText = await res.text(); assert.match(streamText, /模拟回复|DONE/)
      for (let n = 0; n < 30; n++) { if (!(await model(id)).apiBusy) break; await p(100) }
      assert.equal((await model(id)).apiBusy, false)
      await unload(id)
      // after unload the previously conflicting omitted-default job can run (explicit switch)
      setCfg({ delayMs: 400, mode: 'ok', chatDelayMs: 0 })
      await call('/api/jobs/' + je.id + '/retry', {}); const re2 = await waitJob(je.id, 10000); assert.equal(re2.state, 'done', JSON.stringify(re2.error)); assert.equal(re2.input.ctx, undefined); assert.equal(re2.input.layers, undefined)
      await unload(id)
      console.log('PASS C3b: same config reused one process; explicit & omitted-default conflicts rejected; queued cancel clean; API stream lease protected; unload then retry succeeds')
      // cleanup temp model from state so server exit is clean; engine remains in temp home only
      await call('/api/forget', { id }); await call('/api/engines/forget', { id: engineId })
    })
  } finally {
    clearInterval(heartbeat)
    if (browser) await browser.close().catch(() => {})
  }
  console.log('ALL PASS load-diagnosis (temporary fake engine + Chromium; real GPU is covered separately by artifacts)')
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

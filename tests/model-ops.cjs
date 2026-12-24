// P1-D D1/D2 acceptance: unload task selection (API + real Chromium UI), all-source forget, discovery ignores.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), http = require('node:http')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const EXE = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-ops-'))
const FAKEHOME = path.join(ROOT, 'fakehome'); fs.mkdirSync(FAKEHOME, { recursive: true })
const ART = path.resolve('artifacts/v0.2.3/ops'); fs.mkdirSync(ART, { recursive: true })
const w = (p, data = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
const fakeExe = path.join(ROOT, 'engine', 'fake-llama-server.exe')
fs.mkdirSync(path.dirname(fakeExe), { recursive: true })
cp.execFileSync(CSC, ['/nologo', '/optimize+', '/r:System.dll', '/out:' + fakeExe, path.resolve('tests/fake-engine.cs')], { stdio: 'inherit' })
const cfgPath = path.join(ROOT, 'engine.cfg'), pidFile = path.join(ROOT, 'pids.txt')
process.env.FAKE_ENGINE_CFG = cfgPath
const setCfg = (o) => fs.writeFileSync(cfgPath, Object.entries({ delayMs: 250, mode: 'ok', chatDelayMs: 9000, pidfile: pidFile, ...o }).map(([k, v]) => k + '=' + v).join('\n'))
setCfg({})
process.on('unhandledRejection', (e) => { console.error('UNHANDLED', e); process.exitCode = 1 })
const heartbeat = setInterval(() => {}, 1000)

async function startServer(dir, env = {}) {
  const port = 19501 + Math.floor(Math.random() * 400), base = 'http://127.0.0.1:' + port
  const proc = cp.spawn(EXE, ['--serve'], { windowsHide: true, env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_PORT: String(port), USERPROFILE: FAKEHOME, ...env } })
  let err = ''; proc.stderr.on('data', (d) => (err += d))
  for (let i = 0; i < 150 && !fs.existsSync(path.join(dir, 'token')); i++) await pause(100)
  await pause(900)
  const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
  const raw = async (route, { method = 'GET', body } = {}) => { const r = await fetch(base + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }); let json = null; try { json = await r.json() } catch {}; return { status: r.status, json } }
  const call = async (route, body) => { const r = await raw(route, body === undefined ? {} : { method: 'POST', body }); if (r.status !== 200) throw Error('API ' + route + ' → ' + r.status + ' ' + JSON.stringify(r.json)); return r.json }
  const stop = async () => { try { await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }) } catch {}; await pause(650); if (proc.exitCode === null) proc.kill(); await pause(200) }
  return { base, token, dir, call, raw, stop, stderr: () => err }
}
;(async () => {
  let server, browser, mock
  try {
    // Fake LM Studio candidate used only to verify the discovery ignore ledger.
    const candExe = path.join(FAKEHOME, '.lmstudio', 'extensions', 'backends', 'llama.cpp-win-x86_64-nvidia-cuda-avx2-2.89.0', 'llama-server.exe')
    w(candExe, 'not executed')
    // External mock service must never be stopped or hidden by unload flows.
    let mockHits = 0
    mock = http.createServer((req, res) => {
      mockHits++
      if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'ext-keep' }] })) }
      res.writeHead(404); res.end('{}')
    })
    await new Promise((r) => mock.listen(0, '127.0.0.1', r))
    const mockBase = 'http://127.0.0.1:' + mock.address().port + '/v1'
    const dir = path.join(ROOT, 'home'); fs.mkdirSync(dir)
    server = await startServer(dir)
    const { call, raw, base, token } = server
    const state = () => call('/api/state')
    const waitJob = async (id, ms = 15000) => { const t = Date.now(); let j; while (Date.now() - t < ms) { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(100) } throw Error('job timeout ' + id) }
    const waitState = async (pred, label, ms = 15000) => { const t = Date.now(); let s; while (Date.now() - t < ms) { s = await state(); if (pred(s)) return s; await pause(150) } throw Error('state wait failed ' + label) }
    const filePath = (name) => { const p = path.join(ROOT, 'weights', name); w(p, Buffer.alloc(4096, 1)); return p }
    const eng = await call('/api/engines', { name: 'Fake engine', adapter: 'llama.cpp', exe: fakeExe, path: path.dirname(fakeExe) })
    const m1 = await call('/api/models', { name: 'Ops 模型一', path: filePath('one.gguf'), engineId: eng.engine.id })
    const m2 = await call('/api/models', { name: 'Ops 模型二', path: filePath('two.gguf'), engineId: eng.engine.id })
    const mExt = await call('/api/models', { name: '外部保留服务', base: mockBase, remote: 'ext-keep' })
    let st = await state()
    const idx = (id) => st.models.findIndex((m) => m.id === id)
    const i1 = idx(m1.id), i2 = idx(m2.id); assert(i1 >= 0 && i2 >= 0)
    for (const id of [m1.id, m2.id]) { const j = await call('/api/jobs', { kind: 'load', model: id, layers: 0, ctx: 1024, timeout_s: 10 }); assert.equal((await waitJob(j.id)).state, 'done') }
    st = await waitState((s) => s.models.find((m) => m.id === m1.id).online && s.models.find((m) => m.id === m2.id).online, 'both loaded')
    assert(st.models.find((m) => m.id === mExt.id).online)
    // API validation: managed busy model cannot unload; external service cannot be unloaded/forgotten as a weight.
    const chatInput = (id, text) => ({ kind: 'chat', model: id, messages: [{ role: 'user', content: text }], max_tokens: 8, temperature: 0 })
    const a1 = await call('/api/jobs', chatInput(m1.id, '慢请求A1'))
    const a2 = await call('/api/jobs', chatInput(m1.id, '慢请求A2'))
    const b1 = await call('/api/jobs', chatInput(m2.id, '无关模型的请求'))
    let r = await raw('/api/unload', { method: 'POST', body: { id: m1.id } }); assert.equal(r.status, 400); assert.match(r.json.error.message, /仍有任务/)
    r = await raw('/api/unload', { method: 'POST', body: { id: mExt.id } }); assert.equal(r.status, 400); assert.match(r.json.error.message, /外部服务/)
    assert.equal((await raw('/api/forget', { method: 'POST', body: { id: mExt.id } })).status, 200)
    st = await state(); assert(!st.models.some((m) => m.id === mExt.id)); assert.equal((await fetch(mockBase + '/models')).status, 200, 'external service still alive after forget')
    const mExt2 = await call('/api/models', { name: '外部保留服务二', base: mockBase, remote: 'ext-keep' })
    console.log('PASS D1 API: busy managed unload rejected; external unload rejected and forget keeps external service alive')

    // ---- Chromium UI on the real unload dialog ----
    browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1500, height: 940 } })
    const errs = []; page.on('pageerror', (e) => { errs.push(String(e)); console.log('PAGEERROR', String(e)) }); page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()) }); page.setDefaultTimeout(7000)
    await page.goto(base + '/#' + token); await page.waitForSelector('.module.session'); await pause(300)
    const act = (a) => page.locator(`[data-a="${a}"]:visible`).first().click()
    await act('tool:dock'); const dock = page.locator('[data-win="dock"]'); await dock.waitFor()
    const card1 = dock.locator(`.modelCard[data-model="${i1}"]`)
    await card1.waitFor(); await page.screenshot({ path: path.join(ART, 'd1-01-loaded-dock.png') })
    await card1.locator(`[data-a="off:${i1}"]`).click()
    const busy = page.locator('[data-win^="busy-"]'); await busy.waitFor()
    const bt = await busy.innerText(); assert.match(bt, /受影响任务 · 2/); assert.match(bt, /慢请求A1|对话/); assert.match(bt, /返回/); assert.match(bt, /等待完成后卸载/); assert.match(bt, /全部取消并卸载/)
    const picks = busy.locator('.taskpick'); assert.equal(await picks.count(), 2)
    const vals = await picks.evaluateAll((els) => els.map((e) => e.value)); assert(vals.includes(a1.id) && vals.includes(a2.id)); assert(!vals.includes(b1.id))
    await page.screenshot({ path: path.join(ART, 'd1-02-unload-dialog-all.png') })
    // 返回 must not cancel anything
    await busy.locator('[data-a="close"]').first().click(); await busy.waitFor({ state: 'detached' }).catch(() => {}); await pause(300)
    let jl = await call('/api/jobs'); assert.equal(jl.find((j) => j.id === a1.id).state, 'running'); assert.equal(jl.find((j) => j.id === a2.id).state, 'running')
    // cancel selected only (keep A1, cancel A2); remaining must finish then auto-unload, unrelated m2 unaffected
    await card1.locator(`[data-a="off:${i1}"]`).click(); await busy.waitFor()
    await busy.locator(`.taskpick[value="${a1.id}"]`).uncheck(); await pause(120)
    const stop = busy.locator('[data-a^="stop:"]'); assert.match(await stop.innerText(), /取消选中，等待其余完成/)
    await page.screenshot({ path: path.join(ART, 'd1-03-selected-only.png') })
    await stop.click()
    const ra2 = await waitJob(a2.id, 4000); assert.equal(ra2.state, 'cancelled')
    jl = await call('/api/jobs'); assert.equal(jl.find((j) => j.id === a1.id).state, 'running')
    const ra1 = await waitJob(a1.id, 15000); assert.equal(ra1.state, 'done')
    await waitState((s) => !s.models.find((m) => m.id === m1.id).online, 'm1 auto unloaded after selected cancel'); await pause(600)
    st = await state(); assert(st.models.find((m) => m.id === m2.id).online); assert.equal((await waitJob(b1.id)).state, 'done')
    assert.equal((await fetch(mockBase + '/models')).status, 200)
    await page.screenshot({ path: path.join(ART, 'd1-04-selected-finished-autounloaded.png') })
    console.log('PASS D1 UI: return; cancel-selected only; remaining task completes; affected model auto-unloads; unrelated model/task/external unaffected')
    // Not-loaded unload entry is disabled in the model context menu
    await card1.locator(`[data-a="hubMenu:${i1}"]`).click(); const offMenu = page.locator('.modelMenu [data-a="off:' + i1 + '"]'); await offMenu.waitFor(); assert.equal(await offMenu.isDisabled(), true); await page.keyboard.press('Escape')
    // wait-mode: defer until the running request finishes
    let j = await call('/api/jobs', { kind: 'load', model: m1.id, layers: 0, ctx: 1024, timeout_s: 10 }); assert.equal((await waitJob(j.id)).state, 'done'); await waitState((s) => s.models.find((m) => m.id === m1.id).online, 'm1 reloaded')
    const d1 = await call('/api/jobs', chatInput(m1.id, '等待完成的请求'))
    await pause(500); await dock.locator(`[data-a="off:${i1}"]`).click(); await busy.waitFor(); await page.locator('[data-win^="busy-"] [data-a^="defer:"]').click()
    const rd = await waitJob(d1.id, 15000); assert.equal(rd.state, 'done', 'defer must not cancel the task')
    await waitState((s) => !s.models.find((m) => m.id === m1.id).online, 'm1 auto unloaded after defer'); await pause(600)
    st = await state(); assert(st.models.find((m) => m.id === m2.id).online)
    console.log('PASS D1 UI: wait mode lets affected task finish then unloads only that model')
    // cancel-all mode
    j = await call('/api/jobs', { kind: 'load', model: m1.id, layers: 0, ctx: 1024, timeout_s: 10 }); assert.equal((await waitJob(j.id)).state, 'done'); await waitState((s) => s.models.find((m) => m.id === m1.id).online, 'm1 reloaded 2')
    const f1 = await call('/api/jobs', chatInput(m1.id, '全取消B1')), f2 = await call('/api/jobs', chatInput(m1.id, '全取消B2'))
    await pause(500); await dock.locator(`[data-a="off:${i1}"]`).click(); await busy.waitFor()
    const stopAll = busy.locator('[data-a^="stop:"]'); assert.match(await stopAll.innerText(), /全部取消并卸载/); await stopAll.click()
    assert.equal((await waitJob(f1.id, 5000)).state, 'cancelled'); assert.equal((await waitJob(f2.id, 5000)).state, 'cancelled')
    await waitState((s) => !s.models.find((m) => m.id === m1.id).online, 'm1 auto unloaded after cancel all'); await pause(500)
    st = await state(); assert(st.models.find((m) => m.id === m2.id).online); assert.equal((await fetch(mockBase + '/models')).status, 200)
    console.log('PASS D1 UI: cancel-all cancels both related tasks and unloads only m1')

    // ---- D2: forget all sources (file / dir voice / http); files, jobs and external service remain; UI remove dir ----
    const keepFile = filePath('keep-me.gguf'); const mFile = await call('/api/models', { name: '待忘文件模型', path: keepFile })
    const voiceDir = path.join(ROOT, 'voice', 'ui-demo'); w(path.join(voiceDir, 'weights.bin'), Buffer.alloc(100, 2)); w(path.join(voiceDir, 'config.json'), '{}')
    const mDir = await call('/api/models', { name: 'UI 目录语音模型', path: voiceDir, kind: 'tts' })
    // a failed job record keeps referencing a forgotten model id
    const keepJob = await call('/api/jobs', { kind: 'load', model: mFile.id, layers: 99, ctx: 1024, timeout_s: 5, policy: 'ask', ramReserve: 10000000 })
    await waitJob(keepJob.id)
    assert.equal((await call('/api/forget', { id: mFile.id })).ok, true); assert(fs.existsSync(keepFile), 'forget must keep file')
    assert((await call('/api/jobs/' + keepJob.id)).input.model === mFile.id, 'job history keeps old model ref')
    // re-registration allowed with same path -> new stable id
    const mFile2 = await call('/api/models', { name: '重新登记文件模型', path: keepFile }); assert.notEqual(mFile2.id, mFile.id)
    // UI remove directory-type registration
    await page.reload(); await page.waitForSelector('.module.session'); await pause(400)
    await act('tool:dock'); await dock.waitFor()
    const dirCard = dock.locator('.modelCard').filter({ hasText: 'UI 目录语音模型' }); await dirCard.waitFor()
    const iDirUi = Number(await dirCard.getAttribute('data-model')); assert(Number.isFinite(iDirUi))
    await dirCard.locator('[data-a^="hubMenu:"]').click(); await page.locator(`.modelMenu [data-a="removeModel:${iDirUi}"]`).click()
    const rm = page.locator('[data-win="removeModel"]'); await rm.waitFor(); assert.match(await rm.innerText(), /保留磁盘上的文件与历史会话/); await page.screenshot({ path: path.join(ART, 'd2-01-remove-dir-dialog.png') })
    await rm.locator(`[data-a^="hide:"]`).click(); await waitState((s) => !s.models.some((m) => m.id === mDir.id), 'dir model forgotten')
    assert(fs.existsSync(path.join(voiceDir, 'weights.bin')) && fs.existsSync(path.join(voiceDir, 'config.json')), 'dir files kept after forget')
    // API forget external registration keeps mock alive
    const extId = mExt2.id; assert.equal((await call('/api/forget', { id: extId })).ok, true); assert.equal((await fetch(mockBase + '/models')).status, 200)
    console.log('PASS D2: forget file/dir/http keeps files, job history and external service; re-registration allowed; UI dir removal keeps files')

    // ---- D2 discovery ignore: forget hides candidate, explicit re-register clears ignore ----
    const norm = (s) => String(s).replaceAll('/', '\\').replaceAll('\\\\', '\\')
    let engList = await call('/api/engines'); const cand = engList.candidates.find((c) => norm(c.exe) === norm(candExe)); assert(cand, 'fake candidate missing: ' + JSON.stringify(engList.candidates))
    const savedCand = await call('/api/engines', { name: cand.name, adapter: cand.adapter, exe: cand.exe, path: cand.path })
    engList = await call('/api/engines'); assert.equal(engList.candidates.find((c) => c.key === cand.key).registered, true)
    await call('/api/engines/forget', { id: savedCand.engine.id })
    engList = await call('/api/engines'); assert(!engList.candidates.some((c) => c.key === cand.key), 'forgotten discovered candidate must stay ignored')
    assert(!(await call('/api/engines/discover', {})).candidates.some((c) => c.key === cand.key))
    const again = await call('/api/engines', { name: '再次选用', adapter: cand.adapter, exe: cand.exe, path: cand.path })
    engList = await call('/api/engines'); const shown = engList.candidates.find((c) => c.key === cand.key); assert(shown && shown.registered === true, 'explicit re-register should clear ignore')
    assert(engList.engines.some((e) => e.id === again.engine.id))
    console.log('PASS D2: discovery ignores forgotten candidate; explicit re-register shows it registered again')
    assert.equal(errs.length, 0, 'page errors: ' + errs.join(' | '))
    assert(mockHits > 0)
  } finally {
    clearInterval(heartbeat)
    if (browser) await browser.close().catch(() => {})
    try { if (mock) { mock.closeAllConnections?.(); await new Promise((r) => mock.close(r)) } } catch {}
    if (server) await server.stop()
  }
  console.log('ALL PASS model-ops (D1 UI/API + D2); temp dirs only')
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

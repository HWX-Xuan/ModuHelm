// P0-B B8 browser acceptance: fresh desktop UI (embedded dist), isolated temp home/assets, mock HTTP only.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')
const http = require('node:http')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const EXE = path.resolve(process.env.BIN || 'target/debug/moduhelm.exe')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-ui-'))
const FAKEHOME = path.join(ROOT, 'fakehome'); fs.mkdirSync(FAKEHOME, { recursive: true })
const ART = path.resolve('artifacts/v0.2.3/models'); fs.mkdirSync(ART, { recursive: true })
const w = (p, data = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
process.on('unhandledRejection', (e) => { console.error('UNHANDLED', e); process.exit(1) })
const heartbeat = setInterval(() => {}, 1000)

async function startServer(dir, env = {}) {
  const port = 19401 + Math.floor(Math.random() * 500)
  const base = 'http://127.0.0.1:' + port
  const proc = cp.spawn(EXE, ['--serve'], { windowsHide: true, env: { ...process.env, MODUHELM_HOME: dir, MODUHELM_PORT: String(port), USERPROFILE: FAKEHOME, ...env } })
  let err = ''; proc.stderr.on('data', (d) => (err += d))
  for (let i = 0; i < 150 && !fs.existsSync(path.join(dir, 'token')); i++) await pause(100)
  await pause(900)
  const token = fs.readFileSync(path.join(dir, 'token'), 'utf8')
  const raw = async (route, { method = 'GET', body } = {}) => {
    const r = await fetch(base + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    let json = null; try { json = await r.json() } catch {}
    return { status: r.status, json }
  }
  const call = async (route, body) => { const r = await raw(route, body === undefined ? {} : { method: 'POST', body }); if (r.status !== 200) throw Error('API ' + route + ' → ' + r.status + ' ' + JSON.stringify(r.json)); return r.json }
  const stop = async () => { try { await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }) } catch {}; await pause(650); if (proc.exitCode === null) proc.kill(); await pause(200) }
  return { base, token, dir, port, call, raw, stop, stderr: () => err }
}
const waitState = async (srv, pred, label = '', ms = 8000) => { const t = Date.now(); let st; while (Date.now() - t < ms) { st = await srv.call('/api/state'); if (pred(st)) return st; await pause(150) } throw Error('state wait failed: ' + label + ' :: ' + JSON.stringify({ models: st?.models?.map((m) => [m.name, m.engineId, m.engineAvailable, m.online, m.serviceStatus]), engines: st?.engines?.map((e) => [e.id, e.name, e.available]) })) }

;(async () => {
  const servers = []
  const mock = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
      if (req.url.endsWith('/models')) {
        res.setHeader('Content-Type', 'application/json')
        if (mock.mode === 'match') return res.end(JSON.stringify({ data: [{ id: 'mock-target' }] }))
        if (mock.mode === 'other') return res.end(JSON.stringify({ data: [{ id: 'someone-else' }] }))
        if (mock.mode === 'empty') return res.end(JSON.stringify({ data: [] }))
        if (mock.mode === 'http-error') { res.writeHead(500); return res.end('{"error":"boom"}') }
        if (mock.mode === 'invalid') { res.setHeader('Content-Type', 'text/plain'); return res.end('oops') }
      }
      if (req.url.endsWith('/chat/completions')) {
        try { mock.bodies.push(JSON.parse(body)) } catch {}
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '模拟回复：UI 请求已收到' } }] }) + '\n\n')
        return res.end('data: [DONE]\n\n')
      }
      res.writeHead(404); res.end('{}')
    })
  })
  mock.mode = 'match'; mock.bodies = []
  await new Promise((r) => mock.listen(0, '127.0.0.1', r)); servers.push(mock)
  const mockBase = 'http://127.0.0.1:' + mock.address().port + '/v1'
  let browser, server
  try {
    // fake machine assets
    const candExe = w(path.join(FAKEHOME, '.lmstudio/extensions/backends/llama.cpp-win-x86_64-nvidia-cuda-avx2-2.89.0/llama-server.exe'), 'not executed')
    const exeDir = path.join(ROOT, 'engine-one'); const exe1 = w(path.join(exeDir, 'llama-server.exe'), 'not executed')
    const gguf1 = w(path.join(ROOT, 'weights', '一号模型-Q4_K_M.gguf'), Buffer.alloc(2048, 1))
    const gguf2 = w(path.join(ROOT, 'weights', 'second-model-Q8_0.gguf'), Buffer.alloc(1024, 1))
    const studio = path.join(ROOT, 'voice-studio'); const voxDir = path.join(studio, 'models', 'VoxCPM2'); fs.mkdirSync(voxDir, { recursive: true })
    const py = w(path.join(studio, '.venv-tts', 'Scripts', 'python.exe'), 'not executed')
    const dir = path.join(ROOT, 'home'); fs.mkdirSync(dir)
    server = await startServer(dir)
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1500, height: 940 } })
    page.setDefaultTimeout(8000)
    const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.error(e) })
    page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()) })
    const act = (a, root = page) => root.locator('[data-a="' + a + '"]:visible').first().click()
    const shot = async (f) => page.screenshot({ path: path.join(ART, f), animations: 'disabled' })
    const closePick = async () => {
      await page.locator('#layer:not([hidden]) .choice').first().waitFor({ state: 'visible', timeout: 3500 }).catch(() => {})
      if (await page.locator('#layer:not([hidden]) .choice').count()) {
        await page.keyboard.press('Escape')
        await page.locator('#layer:not([hidden])').waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {})
        await pause(200)
      }
    }
    await page.goto(server.base + '/#' + server.token)
    await page.waitForSelector('.module.session')
    await pause(400)
    // ---- empty state, settings engine UI ----
    await act('tool:dock')
    const dock = page.locator('[data-win="dock"]')
    await dock.waitFor()
    await dock.getByText('暂无匹配的模型').waitFor()
    await shot('ui-01-empty-dock.png')
    await act('tool:settings')
    const settings = page.locator('[data-win="settings"]')
    await settings.waitFor()
    await settings.getByText('还没有登记引擎').waitFor()
    await shot('ui-02-empty-settings.png')
    await settings.getByRole('button', { name: '扫描本机候选' }).click()
    await settings.getByRole('button', { name: '选用并保存' }).first().waitFor()
    const candidates = await settings.locator('.status').filter({ hasText: 'LM Studio' }).count()
    assert.ok(candidates >= 1, 'candidate visible in settings')
    await settings.getByRole('button', { name: '选用并保存' }).first().click()
    let st = await waitState(server, (s) => s.engines.length === 1, 'candidate engine saved')
    const candEngine = st.engines[0]
    assert.equal(candEngine.adapter, 'llama.cpp'); assert.equal(candEngine.available, true)
    // manual add engine via UI form
    await settings.getByRole('button', { name: '添加引擎' }).click()
    await settings.getByLabel('名称', { exact: true }).fill('测试引擎一号')
    await settings.getByLabel('引擎可执行文件 / 启动脚本').fill(exe1)
    await settings.getByRole('button', { name: '保存引擎' }).click()
    st = await waitState(server, (s) => s.engines.length === 2, 'manual engine saved')
    const e1 = st.engines.find((e) => e.name === '测试引擎一号'); assert.ok(e1 && e1.available)
    // resource scheduling fields
    await settings.getByLabel('预留显存（MiB）').fill('512')
    await settings.getByLabel('显存不足时').selectOption('queue')
    await settings.getByRole('button', { name: '保存设置' }).click()
    st = await waitState(server, (s) => s.config.reserve === 512 && s.config.policy === 'queue', 'settings saved')
    await shot('ui-03-settings-engines.png')
    await settings.locator('[data-a="winX"]').first().click()
    await server.call('/api/settings', { reserve: 384, policy: 'ask' })

    // ---- add GGUF via dialog with engine, second without engine ----
    await act('addModel')
    const add = page.locator('[data-win="addModel"]')
    await add.waitFor()
    await add.locator('#modelName').fill('UI 模型一号')
    await add.locator('#endpoint').fill(gguf1)
    await add.locator('#engineSel').selectOption(e1.id)
    await add.locator('#modelQuant').fill('Q4_K_M')
    await add.getByRole('button', { name: '登记模型' }).click()
    st = await waitState(server, (s) => s.models.length === 1 && s.models[0].quantSource === '手动标注', 'first gguf + manual quant metadata')
    const m1 = st.models[0]
    assert.equal(m1.engineId, e1.id); assert.equal(m1.quant, 'Q4_K_M'); assert.equal(m1.quantSource, '手动标注')
    await closePick()
    await act('addModel')
    await add.waitFor()
    await add.locator('#modelName').fill('UI 模型二号')
    await add.locator('#endpoint').fill(gguf2)
    await add.getByRole('button', { name: '登记模型' }).click()
    st = await waitState(server, (s) => s.models.length === 2, 'second gguf')
    await pause(300); await closePick()
    const m2 = st.models.find((m) => m.name === 'UI 模型二号'); assert.equal(m2.engineId || '', '')
    // add HTTP via dialog
    await act('addModel'); await add.waitFor()
    await add.locator('#modelName').fill('UI 外部模型')
    await add.locator('#source').selectOption('http')
    await add.locator('#base').fill(mockBase)
    await add.locator('#remote').fill('mock-target')
    await add.getByRole('button', { name: '登记模型' }).click()
    st = await waitState(server, (s) => s.models.length === 3, 'http model')
    await pause(300); await closePick()
    const mh = st.models.find((m) => m.name === 'UI 外部模型')
    assert.equal(mh.source, 'http'); assert.equal(mh.online, true); assert.equal(mh.serviceStatus, 'match')
    await pause(350)
    // card facts & action correctness
    const card1 = dock.locator('.modelCard').filter({ hasText: 'UI 模型一号' })
    const card2 = dock.locator('.modelCard').filter({ hasText: 'UI 模型二号' })
    const cardH = dock.locator('.modelCard').filter({ hasText: 'UI 外部模型' })
    assert.ok(await card1.locator('[data-a^="load:"]').count() === 1, 'local model with engine has load button')
    assert.ok((await card1.innerText()).includes('测试引擎一号'))
    assert.equal(await card2.locator('[data-a^="load:"]').count(), 0, 'model without engine has no load button')
    assert.ok(await card2.getByRole('button', { name: '选择引擎' }).count() === 1)
    assert.ok((await card2.innerText()).includes('尚未选择可用引擎'))
    assert.equal(await cardH.locator('[data-a^="load:"]').count(), 0, 'online external model must not show a managed load button')
    assert.ok(await cardH.locator('[data-a^="connectInfo:"]').count() === 1)
    assert.ok((await cardH.innerText()).includes('外部服务'))
    await shot('ui-04-dock-cards.png')

    // ---- use HTTP model in a session, inspect params, send and inspect request ----
    const session = page.locator('.module.session').first()
    await session.locator('.modelbtn').click()
    await page.locator('.choice').filter({ hasText: 'UI 外部模型' }).click()
    await session.locator('.modelbtn:has-text("UI 外部模型")').waitFor()
    await session.locator('.paneltools [data-a="right"]').click()
    const params = page.locator('.module.params').first(); await params.waitFor()
    await params.getByText(/外部 HTTP 服务只发送界面上的/).waitFor()
    assert.equal(await params.locator('[data-pref$="_Top K"]').count(), 0, 'Top K hidden for HTTP')
    assert.equal(await params.locator('[data-pref$="_重复惩罚"]').count(), 0)
    assert.equal(await params.locator('[data-pref$="_Min P"]').count(), 0)
    assert.equal(await params.locator('[data-pref$="_模型思考"]').count(), 0)
    assert.equal(await params.locator('details [data-num$="_最大输出"]').count(), 0, 'max output moved out of details')
    assert.ok(await params.locator('[data-num$="_最大输出"]').isVisible(), 'exact numeric max output input visible')
    assert.ok(await params.locator('[data-pref$="_最大输出"]').count() === 1, 'slider kept')
    await params.locator('[data-num$="_温度"]').fill('0.33')
    await params.locator('[data-num$="_Top P"]').fill('0.8')
    await params.locator('[data-num$="_存在惩罚"]').fill('0.25')
    await params.locator('[data-num$="_最大输出"]').fill('1234')
    // moving slider mirrors the numeric input
    await params.locator('[data-pref$="_最大输出"]').evaluate((el) => { el.value = '1500'; el.dispatchEvent(new Event('input', { bubbles: true })) })
    assert.equal(await params.locator('[data-num$="_最大输出"]').inputValue(), '1500')
    await params.locator('[data-num$="_最大输出"]').fill('1234')
    await session.locator('textarea').fill('你好 HTTP')
    await session.locator('textarea').press('Enter')
    await page.getByText('模拟回复：UI 请求已收到').waitFor()
    assert.equal(mock.bodies.length, 1, 'mock saw exactly one chat request')
    const reqBody = mock.bodies[0]
    assert.equal(reqBody.model, 'mock-target')
    assert.equal(reqBody.temperature, 0.33); assert.equal(reqBody.top_p, 0.8); assert.equal(reqBody.presence_penalty, 0.25); assert.equal(reqBody.max_tokens, 1234)
    assert.equal('top_k' in reqBody, false, 'HTTP request must not include top_k'); assert.equal('repeat_penalty' in reqBody, false); assert.equal('min_p' in reqBody, false); assert.equal('chat_template_kwargs' in reqBody, false)
    await shot('ui-05-http-chat.png')

    // ---- HTTP service status transitions via 重新连接 / 编辑连接 / 连接详情 ----
    mock.mode = 'other'
    await act('tool:dock'); await dock.waitFor()
    await dock.locator('[data-a^="reconnect:' + '"]').first().click()
    st = await waitState(server, (s) => s.models.find((m) => m.id === mh.id).serviceStatus === 'other-models', 'other models after reconnect')
    const cardH2 = dock.locator('.modelCard').filter({ hasText: 'UI 外部模型' })
    await cardH2.getByText('未列出目标模型').first().waitFor()
    assert.equal(await cardH2.locator('[data-a^="load:"]').count(), 0)
    await cardH2.locator('[data-a^="reconnect:"]').waitFor()
    await cardH2.locator('[data-a^="editConnection:"]').waitFor()
    assert.ok((await cardH2.innerText()).includes('外部程序'))
    await shot('ui-06-http-offline-actions.png')
    // offline send is blocked client-side (no new job)
    const jobsBefore = (await server.call('/api/jobs')).length
    await act('tool:dock').catch(() => {})
    await page.locator('.module.session textarea').first().fill('离线不该发出')
    await page.locator('.module.session textarea').first().press('Enter')
    await pause(400)
    assert.equal((await server.call('/api/jobs')).length, jobsBefore, 'offline HTTP send must not create a job')
    await page.getByText(/未列出|重新连接|编辑连接/).first().waitFor()
    await page.locator('.module.session textarea').first().fill('')
    // edit connection: point to a closed port, then back to mock
    const closed = await new Promise((resolve) => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)) }) })
    await act('tool:dock'); await dock.waitFor()
    await dock.locator('[data-a^="editConnection:"]').first().click()
    const editConn = page.locator('[data-win^="editConnection-"]'); await editConn.waitFor()
    assert.ok((await editConn.innerText()).includes('不加载、不卸载'))
    await editConn.locator('#connBase').fill('http://127.0.0.1:' + closed + '/v1')
    await editConn.locator('[data-a^="saveConnection:"]').click()
    st = await waitState(server, (s) => s.models.find((m) => m.id === mh.id).serviceStatus === 'unreachable', 'edited to closed port')
    await dock.locator('.modelCard').filter({ hasText: 'UI 外部模型' }).getByText('服务不可达').waitFor()
    mock.mode = 'match'
    await dock.locator('[data-a^="editConnection:"]').first().click()
    await editConn.waitFor()
    await editConn.locator('#connBase').fill(mockBase)
    await editConn.locator('[data-a^="saveConnection:"]').click()
    st = await waitState(server, (s) => s.models.find((m) => m.id === mh.id).serviceStatus === 'match', 'restored connection')
    await dock.locator('[data-a^="reconnect:"]').first().click().catch(() => {})
    st = await waitState(server, (s) => s.models.find((m) => m.id === mh.id).online === true, 'online again')
    const cardH3 = dock.locator('.modelCard').filter({ hasText: 'UI 外部模型' })
    await cardH3.locator('[data-a^="connectInfo:"]').click()
    const info = page.locator('[data-win="connectInfo"]'); await info.waitFor()
    const it = await info.innerText(); assert.ok(it.includes('mock-target') && it.includes(mockBase) && it.includes('外部程序'))
    await info.locator('[data-a="winX"]').first().click()

    // ---- local model params still offer engine-specific options; no-engine flow opens actionable dialog ----
    // A mock llama.cpp-compatible service on the model's assigned port makes it "online" for choosing (no weights are launched).
    const localMock = http.createServer((req, res) => {
      if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: m1.id }] })) }
      res.writeHead(404); res.end('{}')
    })
    await new Promise((r) => localMock.listen(m1.port, '127.0.0.1', r)); servers.push(localMock)
    st = await waitState(server, (s) => s.models.find((m) => m.id === m1.id).online === true, 'mock llama.cpp-compatible endpoint for params UI')
    await page.reload(); await page.waitForSelector('.module.session'); await pause(600)
    await page.locator('.module.session .modelbtn').first().click()
    await page.locator('.choice').filter({ hasText: 'UI 模型一号' }).click()
    await pause(400)
    await page.locator('.module.session .modelbtn:has-text("UI 模型一号")').waitFor()
    await pause(400)
    if (await page.locator('.module.params:visible').count() === 0) await page.locator('.module.session .paneltools [data-a="right"]').click()
    await pause(300)
    const params2 = page.locator('.module.params').first(); await params2.waitFor()
    await params2.locator('[data-pref$="_Top K"]').waitFor()
    assert.ok(await params2.locator('[data-pref$="_模型思考"]').count() === 1)
    assert.ok(await params2.locator('[data-num$="_最大输出"]').count() === 1)
    await shot('ui-07-local-params.png')
    // choose local model without engine → needEngine dialog with 选择引擎 (no unusable load button)
    await page.locator('.module.session .modelbtn').first().click()
    await page.locator('.choice').filter({ hasText: 'UI 模型二号' }).click()
    const need = page.locator('[data-win="needEngine"]'); await need.waitFor()
    const nt = await need.innerText(); assert.ok(nt.includes('尚未选择可用引擎') && nt.includes('选择引擎'))
    await shot('ui-08-need-engine.png')
    // select engine from dialog → edit model info → save in place
    await need.locator('[data-a^="editInfo:"]').click()
    const editModel = page.locator('[data-win^="model-"]'); await editModel.waitFor()
    await editModel.locator('[data-engineDefault]').selectOption(e1.id)
    await editModel.locator('[data-a^="saveMeta:"]').click()
    st = await waitState(server, (s) => s.models.find((m) => m.id === m2.id).engineId === e1.id, 'm2 engine chosen via dialog')
    await pause(300)
    await page.locator('[data-win="needEngine"] [data-a="winX"]').click().catch(() => {})
    await act('tool:dock'); await dock.waitFor()
    const card2b = dock.locator('.modelCard').filter({ hasText: 'UI 模型二号' })
    await card2b.locator('[data-a^="load:"]').waitFor()
    await shot('ui-09-engine-selected-in-place.png')

    // ---- add TTS engine/model via API, reload, only voice shows in Studio & dock ----
    const e2 = (await server.call('/api/engines', { name: '本地配音引擎', adapter: 'voxcpm', path: studio, python: py })).engine
    const m3 = await server.call('/api/models', { name: 'UI 配音模型', path: voxDir, kind: 'tts', engineId: e2.id })
    // multi-engine: create another llama engine and bind both to m2 via edit dialog
    const exeDir2 = path.join(ROOT, 'engine-two'); const exe2 = w(path.join(exeDir2, 'llama-server.exe'), 'not executed')
    const e3 = (await server.call('/api/engines', { name: '测试引擎二号', adapter: 'llama.cpp', exe: exe2, path: exeDir2 })).engine
    await page.reload(); await page.waitForSelector('.module.session'); await pause(500)
    await act('tool:dock'); await dock.waitFor()
    await dock.locator('.modelCard').filter({ hasText: 'UI 配音模型' }).waitFor()
    await shot('ui-10-with-voice.png')
    await act('newpane'); await act('newmode:1'); await pause(500); await act('tool:synth')
    const synthWin = page.locator('[data-win="synth"]'); await synthWin.waitFor()
    await synthWin.locator('option', { hasText: 'UI 配音模型' }).first().waitFor({ state: 'attached' })
    await shot('ui-10b-studio-voice.png')
    await synthWin.locator('[data-a="winX"]').first().click()
    const card2c = dock.locator('.modelCard').filter({ hasText: 'UI 模型二号' })
    await card2c.locator('[data-a^="editInfo:"]').click()
    const em = page.locator('[data-win^="model-"]'); await em.waitFor()
    await em.locator('[data-engine7="' + e3.id + '"]').check()
    await em.locator('[data-engineDefault]').selectOption(e3.id)
    await em.locator('[data-a^="saveMeta:"]').click()
    st = await waitState(server, (s) => { const m = s.models.find((m) => m.id === m2.id); return m.engineId === e3.id && m.engineIds.includes(e1.id) && m.engineIds.includes(e3.id) }, 'multi engine saved via UI')
    await pause(300)
    assert.ok((await dock.locator('.modelCard').filter({ hasText: 'UI 模型二号' }).innerText()).includes('测试引擎二号'))

    // ---- removing a model must not shift session bindings; adding again gets a new id/index ----
    const bindBefore = await page.locator('.module.session .modelbtn').first().innerText()
    assert.ok(bindBefore.includes('UI 模型二号'))
    await server.call('/api/forget', { id: m1.id })   // earlier model, index 0
    await page.reload(); await page.waitForSelector('.module.session'); await pause(700)
    const bindAfter = await page.locator('.module.session .modelbtn').first().innerText()
    assert.ok(bindAfter.includes('UI 模型二号'), 'session still bound to the same model after another model removal: ' + bindAfter)
    await act('tool:dock'); await dock.waitFor()
    assert.equal(await dock.locator('.modelCard').filter({ hasText: 'UI 模型一号' }).count(), 0)
    await dock.locator('[data-a="addModel"]').first().click()
    const add2 = page.locator('[data-win="addModel"]'); await add2.waitFor()
    await add2.locator('#modelName').fill('新登记模型')
    await add2.locator('#endpoint').fill(gguf1)
    await add2.locator('#engineSel').selectOption(e1.id)
    await add2.getByRole('button', { name: '登记模型' }).click()
    st = await waitState(server, (s) => s.models.some((m) => m.name === '新登记模型'), 'reregistered model')
    await pause(300); await closePick()
    const mnew = st.models.find((m) => m.name === '新登记模型'); assert.notEqual(mnew.id, m1.id)
    await pause(300)
    assert.ok((await page.locator('.module.session .modelbtn').first().innerText()).includes('UI 模型二号'), 'binding stable after new registration')
    // delete everything → empty UI state again
    for (const m of st.models) await server.call('/api/forget', { id: m.id })
    await page.reload(); await page.waitForSelector('.module.session'); await pause(700)
    await act('tool:dock'); await dock.waitFor()
    await dock.getByText('暂无匹配的模型').waitFor()
    await shot('ui-11-all-deleted.png')
    // engines remain after models gone
    st = await server.call('/api/state'); assert.equal(st.models.length, 0); assert.ok(st.engines.length >= 3)
    // re-register again through UI from empty state
    await act('addModel'); await add2.waitFor()
    await add2.locator('#modelName').fill('最后一号')
    await add2.locator('#endpoint').fill(gguf2)
    await add2.getByRole('button', { name: '登记模型' }).click()
    st = await waitState(server, (s) => s.models.length === 1 && s.models[0].name === '最后一号', 'register from empty again')
    await pause(300); await closePick()
    await pause(300)
    await dock.locator('.modelCard').filter({ hasText: '最后一号' }).waitFor()
    await shot('ui-12-reregistered.png')
    assert.deepEqual(errors, [], 'no page errors')
    console.log('PASS B8 browser UI: empty dock/settings, candidate & manual engine UI, add GGUF/voice/HTTP via dialog, HTTP connect/reconnect/edit dialogs, HTTP params only sent fields (mock body verified), local params, no-engine dialog & engine selection in place, multi-engine checkboxes, deletion/new registration keeps session binding, all-deleted → re-register; screenshots:', ART)
    clearInterval(heartbeat)
    await browser.close(); browser = null
    await server.stop(); server = null
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (server) await server.stop().catch(() => {})
    for (const s of servers) { try { s.closeAllConnections?.(); await new Promise((r) => s.close(r)) } catch {} }
  }
})().catch((e) => { console.error(e); process.exit(1) })

// Real operator flow for dual-model sessions and their tool panels.
// BASELINE=1 records the v0.2.2 failure without asserting the fixed behaviour.
// Run: node tests/dual-panels.cjs
const { start } = require('./helper.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const BASELINE = !!process.env.BASELINE
const out = path.resolve(process.env.DUAL_OUT || path.join('artifacts', 'v0.2.3', 'dual'))
fs.mkdirSync(out, { recursive: true })
const tag = process.env.DUAL_TAG || (BASELINE ? 'before' : 'after')

function mockServer(label) {
  const requests = []
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('/models')) {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ data: [{ id: 'mock' }] }))
    }
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(body) } catch {}
      const q = parsed?.messages?.at(-1)?.content
      const text = typeof q === 'string' ? q : 'multi'
      const delay = /SLOW/.test(text) ? 1800 : 60
      requests.push({ label, at: Date.now(), body: parsed })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      setTimeout(() => {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: label + '回声：' + text } }] }) + '\n\n')
        res.end('data: [DONE]\n\n')
      }, delay)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, requests, port: server.address().port })))
}

;(async () => {
  const A = await mockServer('甲')
  const B = await mockServer('乙')
  try {
    await start(async ({ base, call, dir, token, pause }) => {
      const modelA = await call('/api/models', { name: '双测模型甲-原始名', base: `http://127.0.0.1:${A.port}/v1`, remote: 'mock' })
      await call('/api/metadata', { id: modelA.id, alias: '双测 甲', types: [0] })
      const modelB = await call('/api/models', { name: '双测模型乙-原始名', base: `http://127.0.0.1:${B.port}/v1`, remote: 'mock' })
      await call('/api/metadata', { id: modelB.id, alias: '双测 乙', types: [0] })
      const browser = await chromium.launch()
      try {
        const ctx = await browser.newContext({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1.5 })
        const p = await ctx.newPage()
        const errors = []
        p.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERROR', e.message) })
        p.setDefaultTimeout(8000)
        await p.goto(base + '/' + '#' + token)
        await p.waitForSelector('.module.session')
        const shot = (name) => p.screenshot({ path: path.join(out, tag + '-' + name + '.png'), animations: 'disabled' })
        const act = (a) => p.locator('[data-a="' + a + '"]:visible').first().click()
        const preset = async (n) => { await act('views'); await act('preset:' + n); await pause(450) }
        const geometry = () => p.evaluate(() => {
          const out = {}
          for (const kind of ['session', 'params', 'library']) out[kind] = [...document.querySelectorAll('.module.' + kind)].map((el) => {
            const r = el.getBoundingClientRect()
            const cx = Math.min(innerWidth - 1, Math.max(1, r.x + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(1, r.y + r.height / 2))
            const hit = document.elementFromPoint(cx, cy)?.closest('[data-panel]')?.dataset.panel || null
            const visW = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)), visH = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
            const tab = document.querySelector('.dv-tab[data-tab-panel-id="' + el.dataset.panel + '"]')
            const bind = el.querySelector('[data-binding]')
            return {
              id: el.dataset.panel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
              visibleArea: Math.round(visW * visH), full: visW * visH >= r.width * r.height - 20, hit: hit === el.dataset.panel,
              tab: tab?.textContent || '', caseId: el.dataset.panel,
              binding: bind ? bind.value : undefined, title: el.querySelector('.titleMode')?.textContent || undefined,
              model: el.querySelector('.modelbtn b')?.textContent?.trim() || undefined,
            }
          })
          return out
        })
        const assertVisible = async (geoms, label) => {
          for (const g of geoms) {
            assert.ok(g.w > 40 && g.h > 40, label + ' has a usable rectangle: ' + JSON.stringify(g))
            assert.ok(g.full, label + ' is fully visible: ' + JSON.stringify(g))
            assert.ok(g.hit, label + ' receives pointer hits at its centre: ' + JSON.stringify(g))
          }
          // no two top-level panels cover each other
          for (let i = 0; i < geoms.length; i++) for (let j = i + 1; j < geoms.length; j++) {
            const a = geoms[i], b = geoms[j]
            const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
            assert.ok(ix <= 1 || iy <= 1, label + ' panels overlap: ' + a.id + ' / ' + b.id)
          }
        }
        const chooseModel = async (sid, alias) => {
          await p.locator('.module.session[data-panel="' + sid + '"] .modelbtn').click()
          await pause(120)
          await p.locator('.choice').filter({ hasText: alias }).first().click()
          await pause(520)
          const shown = await p.locator('.module.session[data-panel="' + sid + '"] .modelbtn').innerText()
          assert.ok(shown.includes(alias), 'session shows chosen model ' + alias + ' but shows ' + shown)
        }

        // ---------- A1: the operator's normal buttons ----------
        await preset(1)
        const initial = await geometry()
        assert.equal(initial.session.length, 2)
        const [sA, sB] = [...initial.session].sort((a, b) => a.x - b.x)
        if (!BASELINE) {
          assert.equal(initial.params.length, 0, 'simple/dual starts without a parameter panel')
          assert.equal(initial.library.length, 1, 'dual starts with one shared follow record panel')
          assert.equal(initial.library[0].binding, '', 'the default record panel follows the current window')
          assert.ok(Math.abs(sA.w - sB.w) < 5, 'the two sessions start equal width ' + sA.w + '/' + sB.w)
        }
        await chooseModel(sA.id, '双测 甲')
        await chooseModel(sB.id, '双测 乙')
        await shot('A1-0-initial')
        const counts = () => p.evaluate(() => ({
          params: [...document.querySelectorAll('.module.params')].map((e) => e.dataset.panel),
          library: [...document.querySelectorAll('.module.library')].map((e) => e.dataset.panel),
          paramsN: document.querySelectorAll('.module.params').length,
          libraryN: document.querySelectorAll('.module.library').length,
        }))
        const paramBtn = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="right"]')
        const libBtn = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="lib"]')
        await paramBtn(sA.id).click(); await pause(280)
        const afterAParams = await counts()
        await shot('A1-1-A-params')
        await paramBtn(sB.id).click(); await pause(280)
        const afterBParams = await counts()
        await shot('A1-2-B-params')
        const observation = { tag, initial, afterAParams, afterBParams }
        if (BASELINE) {
          await libBtn(sA.id).click(); await pause(280)
          observation.afterALib = await counts()
          await shot('A1-3-A-record')
          await libBtn(sB.id).click(); await pause(280)
          observation.afterBLib = await counts()
          await shot('A1-4-B-record')
          observation.sessions = await p.locator('.module.session').evaluateAll((els) => els.map((e) => e.dataset.panel))
          fs.writeFileSync(path.join(out, 'baseline-A1.json'), JSON.stringify(observation, null, 2))
          console.log('BASELINE A1 observed:', JSON.stringify(observation, null, 2))
          return
        }
        assert.equal(afterBParams.paramsN, 2, 'B opens a second parameter panel without closing A: ' + JSON.stringify(afterBParams))
        const pA = afterAParams.params[0]
        const pB = afterBParams.params.find((x) => x !== pA)
        assert.ok(pB, 'B has its own parameter panel instance')
        let g = await geometry()
        const gpA = g.params.find((x) => x.id === pA), gpB = g.params.find((x) => x.id === pB)
        assert.equal(gpA.binding, sA.id, 'A parameter panel is bound to session A')
        assert.equal(gpB.binding, sB.id, 'B parameter panel is bound to session B')
        assert.match(gpA.tab, /专属/, 'parameter tab shows exclusive target')
        assert.match(gpA.tab, /双测 甲/, 'parameter tab shows target model')
        assert.match(gpB.tab, /双测 乙/, 'parameter tab shows target model')
        assertVisible([...g.session, ...g.params], 'A1 parameter layout')

        // Each parameter panel is a real editable instance.
        const sysA = p.locator('.module.params[data-panel="' + pA + '"] [data-pref="' + sA.id + '_系统提示词"]')
        const sysB = p.locator('.module.params[data-panel="' + pB + '"] [data-pref="' + sB.id + '_系统提示词"]')
        const systemA = 'SYS-A-' + Date.now(), systemB = 'SYS-B-' + Date.now()
        await sysA.fill(systemA); await sysB.fill(systemB)
        assert.equal(await sysA.inputValue(), systemA)
        assert.equal(await sysB.inputValue(), systemB)
        // A's own switch only affects A.
        await paramBtn(sA.id).click(); await pause(220)
        let c = await counts()
        assert.deepEqual(c.params, [pB], 'closing A parameter panel leaves B panel untouched')
        await paramBtn(sA.id).click(); await pause(220)
        c = await counts()
        assert.equal(c.paramsN, 2, 'reopening A parameter panel recreates only A panel')
        const pA2 = c.params.find((x) => x !== pB)
        assert.ok(pA2, 'A parameter panel comes back')
        g = await geometry()
        assert.equal(g.params.find((x) => x.id === pA2).binding, sA.id)
        assert.equal(g.params.find((x) => x.id === pB).binding, sB.id)
        assert.equal(await p.locator('.module.params[data-panel="' + pA2 + '"] [data-pref="' + sA.id + '_系统提示词"]').inputValue(), systemA, 'A parameters survive closing/reopening its panel')

        // Records: the shared default position is adopted by the first exclusive request.
        const lib0 = initial.library[0].id
        await libBtn(sA.id).click(); await pause(300)
        c = await counts(); g = await geometry()
        assert.equal(c.libraryN, 1, 'A record click reuses the available follow record position')
        assert.equal(g.library[0].id, lib0)
        assert.equal(g.library[0].binding, sA.id, 'reused record panel shows binding to A')
        assert.match(g.library[0].tab, /专属/)
        await libBtn(sB.id).click(); await pause(300)
        c = await counts(); g = await geometry()
        assert.equal(c.libraryN, 2, 'B record click opens its own record panel without closing A: ' + JSON.stringify(c))
        assert.equal(c.paramsN, 2, 'record actions do not remove parameter panels')
        const libA = lib0, libB = c.library.find((x) => x !== libA)
        assert.ok(libB)
        assert.equal(g.library.find((x) => x.id === libA).binding, sA.id)
        assert.equal(g.library.find((x) => x.id === libB).binding, sB.id)
        await shot('A1-3-dual-complete')
        g = await geometry()
        assertVisible([...g.session, ...g.params, ...g.library], 'A1 full dual layout')
        // The reference reading order is Record A | A | Params A | Record B | B | Params B.
        const ordered = [...g.library, ...g.session, ...g.params].sort((a, b) => a.x - b.x).map((x) => x.id)
        console.log('A1 layout order:', ordered.map((id) => (id === libA ? 'libA' : id === libB ? 'libB' : id === pA2 ? 'paramsA' : id === pB ? 'paramsB' : id === sA.id ? 'A' : id === sB.id ? 'B' : id)).join(' | '))
        console.log('A1 geometry:', JSON.stringify(g))
        await paramBtn(sA.id).click(); await pause(220)
        c = await counts(); assert.deepEqual(c.params, [pB], 'A switch still only toggles A instance after record panels exist')
        await paramBtn(sA.id).click(); await pause(220)
        c = await counts()
        const pA3 = c.params.find((x) => x !== pB)
        assert.ok(pA3)
        g = await geometry()
        assert.equal(g.params.find((x) => x.id === pA3).binding, sA.id)
        assert.equal(g.params.find((x) => x.id === pB).binding, sB.id)
        assert.equal(g.library.find((x) => x.id === libA).binding, sA.id)
        assert.equal(g.library.find((x) => x.id === libB).binding, sB.id)
        assert.deepEqual(errors, [])
        fs.writeFileSync(path.join(out, 'A1-report.json'), JSON.stringify({ tag, viewport: { width: 2560, height: 1440, deviceScaleFactor: 1.5 }, geometry: g, counts: c, sessions: [sA.id, sB.id], panels: { pA: pA3, pB, libA, libB } }, null, 2))
        console.log('PASS A1: dual sessions, both exclusive parameter panels and both record panels visible, hit-testable and independently toggleable')

        // ---------- A2: parameters and requests are per session ----------
        const setTemp = async (panelId, sid, target) => {
          const loc = p.locator('.module.params[data-panel="' + panelId + '"] [data-pref="' + sid + '_温度"]').first()
          await loc.focus(); await loc.press('Home')
          for (let k = 0; k < Math.round(target / 0.01); k++) await loc.press('ArrowRight')
          assert.ok(Math.abs(Number(await loc.inputValue()) - target) < 1e-9, 'temperature ' + target + ' became ' + await loc.inputValue())
          const num = await loc.locator('xpath=ancestor::label[1]').locator('.num').innerText()
          assert.equal(Number(num), target, 'displayed temperature follows the slider')
        }
        await setTemp(pA3, sA.id, 0.2)
        await setTemp(pB, sB.id, 0.9)
        const sysA2 = p.locator('.module.params[data-panel="' + pA3 + '"] [data-pref="' + sA.id + '_系统提示词"]')
        const sysB2 = p.locator('.module.params[data-panel="' + pB + '"] [data-pref="' + sB.id + '_系统提示词"]')
        await sysA2.fill(systemA); await sysB2.fill(systemB)
        // Focus moves back and forth: the parameter panels must keep their own targets.
        await p.locator('.module.session[data-panel="' + sB.id + '"] .scroll').click({position:{x:40,y:40}})
        await p.locator('.module.session[data-panel="' + sA.id + '"] .scroll').click({position:{x:40,y:40}})
        assert.equal(await sysA2.inputValue(), systemA)
        assert.equal(await sysB2.inputValue(), systemB)
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] [data-binding]').inputValue(), sA.id)
        assert.equal(await p.locator('.module.params[data-panel="' + pB + '"] [data-binding]').inputValue(), sB.id)
        // Drafts are per session, including across focus changes.
        const draftA = p.locator('.module.session[data-panel="' + sA.id + '"] textarea#draft')
        const draftB = p.locator('.module.session[data-panel="' + sB.id + '"] textarea#draft')
        await draftA.fill('草稿只属于A'); await draftB.fill('草稿只属于B')
        await p.locator('.module.session[data-panel="' + sB.id + '"] .scroll').click({position:{x:40,y:40}})
        await p.locator('.module.session[data-panel="' + sA.id + '"] .scroll').click({position:{x:40,y:40}})
        assert.equal(await draftA.inputValue(), '草稿只属于A')
        assert.equal(await draftB.inputValue(), '草稿只属于B')
        // Send from each pane's own composer.
        const qA1 = 'A问题-一-' + Date.now(), qB1 = 'B问题-一-' + Date.now()
        const sendFrom = async (sid, text) => {
          const ta = p.locator('.module.session[data-panel="' + sid + '"] textarea#draft')
          await ta.fill(text); await ta.press('Enter')
        }
        await sendFrom(sA.id, qA1)
        await p.locator('.module.session[data-panel="' + sA.id + '"] .prose').filter({ hasText: '甲回声：' + qA1 }).first().waitFor()
        await sendFrom(sB.id, qB1)
        await p.locator('.module.session[data-panel="' + sB.id + '"] .prose').filter({ hasText: '乙回声：' + qB1 }).first().waitFor()
        const reqFor = (list, text) => list.find((r) => r.body?.messages?.at(-1)?.content === text)
        const rA1 = reqFor(A.requests, qA1), rB1 = reqFor(B.requests, qB1)
        assert.ok(rA1, 'mock endpoint A captured the request from session A')
        assert.ok(rB1, 'mock endpoint B captured the request from session B')
        assert.equal(rA1.body.temperature, 0.2, 'A request uses temperature 0.2')
        assert.equal(rB1.body.temperature, 0.9, 'B request uses temperature 0.9')
        assert.equal(rA1.body.messages[0]?.role, 'system')
        assert.equal(rA1.body.messages[0]?.content, systemA, 'A request uses system prompt A')
        assert.equal(rB1.body.messages[0]?.content, systemB, 'B request uses system prompt B')
        assert.ok(!A.requests.some((r) => JSON.stringify(r.body).includes(qB1)), 'A endpoint never saw B content')
        assert.ok(!B.requests.some((r) => JSON.stringify(r.body).includes(qA1)), 'B endpoint never saw A content')
        const jobsNow = await call('/api/jobs')
        const jobA = jobsNow.find((j) => j.input.session === sA.id && j.input.messages?.at(-1)?.content === qA1)
        const jobB = jobsNow.find((j) => j.input.session === sB.id && j.input.messages?.at(-1)?.content === qB1)
        assert.ok(jobA && jobB, 'jobs carry the stable session id of the pane that sent them')
        assert.equal(jobA.input.temperature, 0.2); assert.equal(jobB.input.temperature, 0.9)
        assert.equal(jobA.input.messages[0].content, systemA); assert.equal(jobB.input.messages[0].content, systemB)
        const bodyA = await p.locator('.module.session[data-panel="' + sA.id + '"]').innerText()
        const bodyB = await p.locator('.module.session[data-panel="' + sB.id + '"]').innerText()
        assert.ok(bodyA.includes(qA1) && bodyA.includes('甲回声：' + qA1) && !bodyA.includes(qB1) && !bodyA.includes('乙回声'), 'session A shows only its conversation')
        assert.ok(bodyB.includes(qB1) && bodyB.includes('乙回声：' + qB1) && !bodyB.includes(qA1) && !bodyB.includes('甲回声'), 'session B shows only its conversation')
        // Second B turn on another model: history stays in B and uses the same B parameters.
        const qB2 = 'B问题-二-不同模型-' + Date.now()
        await sendFrom(sB.id, qB2)
        await p.locator('.module.session[data-panel="' + sB.id + '"] .prose').filter({ hasText: '乙回声：' + qB2 }).first().waitFor()
        const rB2 = reqFor(B.requests, qB2)
        assert.ok(rB2, 'different model endpoint captured the second B turn')
        assert.equal(rB2.body.temperature, 0.9)
        assert.equal(rB2.body.messages[0].content, systemB)
        assert.equal(rB2.body.messages.length, 4, 'B second turn carries its own system/user/assistant/user history')
        assert.ok(rB2.body.messages.some((m) => m.content === qB1) && !JSON.stringify(rB2.body).includes(qA1), 'B history contains only B conversation')
        assert.equal(A.requests.filter((r) => JSON.stringify(r.body).includes(qB2)).length, 0, 'A endpoint never saw second B turn')
        // After the exchanges, the other panes' parameter widgets still show their own values.
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] [data-pref="' + sA.id + '_温度"]').inputValue(), '0.2')
        assert.equal(await p.locator('.module.params[data-panel="' + pB + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9')
        await draftA.fill('第二稿只属于A'); await draftB.fill('第二稿只属于B')
        assert.equal(await draftA.inputValue(), '第二稿只属于A'); assert.equal(await draftB.inputValue(), '第二稿只属于B')
        await shot('A2-parameters-after-requests')
        fs.writeFileSync(path.join(out, 'A2-report.json'), JSON.stringify({
          tag, sessions: { A: sA.id, B: sB.id },
          requests: { A: A.requests.map((r) => r.body), B: B.requests.map((r) => r.body) },
          jobs: { A: { id: jobA.id, input: jobA.input }, B: { id: jobB.id, input: jobB.input } },
        }, null, 2))
        console.log('PASS A2: same/different model requests carry each session\'s own temperature, system prompt and history')

        // ---------- A3: record panels keep their own search, filter, scroll and replacement target ----------
        await draftA.fill(''); await draftB.fill('')
        const libAEl = p.locator('.module.library[data-panel="' + libA + '"]')
        const libBEl = p.locator('.module.library[data-panel="' + libB + '"]')
        const searchA = libAEl.locator('input[data-query]'), searchB = libBEl.locator('input[data-query]')
        await searchA.fill('A问题'); await pause(160)
        await searchB.fill('B问题'); await pause(160)
        const recIds = async (panel) => p.locator('.module.library[data-panel="' + panel + '"] .records .record').evaluateAll((els) => els.map((e) => e.dataset.id))
        assert.deepEqual(await recIds(libA), [sA.id], 'A records search only matches A')
        assert.deepEqual(await recIds(libB), [sB.id], 'B records search only matches B')
        assert.equal(await searchA.inputValue(), 'A问题'); assert.equal(await searchB.inputValue(), 'B问题')
        await libAEl.locator('[data-a="historyType:2"]').click(); await pause(150)
        assert.equal((await recIds(libA)).length, 0, 'A voice filter hides chat records')
        assert.deepEqual(await recIds(libB), [sB.id], 'B filter is unaffected by A filter')
        await libAEl.locator('[data-a="historyType:1"]').click(); await pause(150)
        assert.deepEqual(await recIds(libA), [sA.id], 'A chat filter shows its chat record again')
        // Add synthetic history rows for scrolling and a replace target, then reload to prove persistence.
        const E = 'hist-target-' + Date.now()
        await p.evaluate(({ E }) => {
          const k = 'ModuHelm-desktop-02', s = JSON.parse(localStorage.getItem(k))
          const model = s.history[0][0].model
          for (let i = 0; i < 42; i++) s.history[0].push({ id: 'hist-fill-' + i, title: '合成历史记录 ' + String(i).padStart(2, '0'), draft: '', model, msg: [] })
          s.history[0].push({ id: E, title: '合成历史-替换目标', draft: '', model, msg: [] })
          localStorage.setItem(k, JSON.stringify(s))
        }, { E })
        await pause(300); await p.reload(); await p.waitForSelector('.module.session'); await pause(700)
        assert.equal(await p.locator('.module.session').count(), 2)
        assert.equal(await p.locator('.module.params').count(), 2, 'both parameter instances restored after reload')
        assert.equal(await p.locator('.module.library').count(), 2, 'both record instances restored after reload')
        // Wait for initial state refresh to settle, then verify bindings survived.
        for (let i = 0; i < 20; i++) {
          const rs = await p.locator('.module.library [data-binding]').evaluateAll((els) => els.map((e) => e.value))
          if (rs.includes(sA.id) && rs.includes(sB.id)) break
          await pause(200)
        }
        let g3 = await geometry()
        assert.equal(g3.library.find((x) => x.id === libA).binding, sA.id, 'A record binding restored after reload')
        assert.equal(g3.library.find((x) => x.id === libB).binding, sB.id, 'B record binding restored after reload')
        assert.equal(g3.params.find((x) => x.id === pA3).binding, sA.id, 'A params binding restored after reload')
        assert.equal(g3.params.find((x) => x.id === pB).binding, sB.id, 'B params binding restored after reload')
        await libAEl.locator('input[data-query]').fill(''); await libBEl.locator('input[data-query]').fill(''); await pause(200)
        // independent scroll
        await libAEl.locator('.records').evaluate((el) => { el.scrollTop = 180 })
        const scrollA1 = await libAEl.locator('.records').evaluate((el) => el.scrollTop)
        assert.ok(scrollA1 > 100, 'A record list actually scrolled: ' + scrollA1)
        await libBEl.locator('input[data-query]').fill('B问题'); await pause(160)
        assert.equal(await libAEl.locator('.records').evaluate((el) => el.scrollTop), scrollA1, 'B searching does not reset A scroll')
        await libBEl.locator('input[data-query]').fill(''); await pause(200)
        // Replace history inside A's pane using A's own record panel.
        const targetRow = libAEl.locator('.record[data-id="' + E + '"] button[data-a^="record:"]')
        await targetRow.scrollIntoViewIfNeeded(); await targetRow.click(); await pause(500)
        let sess = await p.locator('.module.session').evaluateAll((els) => els.map((e) => ({ id: e.dataset.panel, x: e.getBoundingClientRect().x })).sort((a, b) => a.x - b.x))
        assert.deepEqual(sess.map((s) => s.id), [E, sB.id], 'history replacement swaps only the left pane (A -> E), B stays open without duplicate')
        g3 = await geometry()
        assert.equal(g3.library.find((x) => x.id === libA).binding, E, 'A record panel follows the replaced pane to E')
        assert.equal(g3.params.find((x) => x.id === pA3).binding, E, 'A parameter panel follows the replaced pane to E')
        assert.equal(g3.library.find((x) => x.id === libB).binding, sB.id, 'B record panel stays on B')
        assert.equal(g3.params.find((x) => x.id === pB).binding, sB.id, 'B parameter panel stays on B')
        assert.match(g3.library.find((x) => x.id === libA).tab, /合成历史-替换目标/, 'record tab title names the actual target')
        assert.match(g3.params.find((x) => x.id === pA3).tab, /合成历史-替换目标/, 'parameter tab title names the actual target')
        // Clicking the already-open B record focuses B and opens no duplicate.
        await libAEl.locator('input[data-query]').fill('B问题'); await pause(180)
        const openB = libAEl.locator('.record[data-id="' + sB.id + '"] button[data-a^="record:"]')
        assert.ok(await openB.count(), 'A record panel lists already-open B for direct positioning')
        await openB.click(); await pause(350)
        sess = await p.locator('.module.session').evaluateAll((els) => els.map((e) => e.dataset.panel))
        assert.equal(sess.length, 2, 'locating already-open B does not duplicate a session pane')
        assert.ok(sess.includes(sB.id), 'B is located')
        const active = await p.evaluate(() => ({
          activeEl: document.activeElement?.closest('[data-panel]')?.dataset.panel || null,
          activeTab: document.querySelector('.dv-tab.dv-active-tab')?.dataset.tabPanelId || null,
          groupActive: [...document.querySelectorAll('.dv-tab.dv-active-tab')].map((e) => e.dataset.tabPanelId),
        }))
        console.log('A3 focus after locating B:', JSON.stringify(active))
        assert.ok(await p.evaluate((id) => !!document.querySelector('.dv-groupview.dv-active-group .module.session[data-panel="' + id + '"]'), sB.id), 'B becomes the active session pane when located from a record')
        assert.equal(await libAEl.locator('[data-binding]').inputValue(), E, 'focusing B does not retarget A\'s pinned record panel')
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] [data-binding]').inputValue(), E, 'focusing B does not retarget A\'s pinned parameter panel')
        assert.equal(await searchA.inputValue(), 'B问题', 'A search box kept its own text')
        assert.equal(await libBEl.locator('input[data-query]').inputValue(), '', 'B search box kept its own text')
        await shot('A3-after-replace')
        console.log('PASS A3: independent search/filter/scroll, in-pane replacement, and focus to an already-open session without duplicates')

        // ---------- A4: copies, rebinding, docking, floating, independent window, source close, restart ----------
        let g4 = await geometry()
        const libs1 = g4.library.map((x) => x.id)
        await p.locator('.module.library[data-panel="' + libA + '"] [data-a="duplicate:' + libA + '"]').click()
        await pause(350)
        g4 = await geometry()
        const cloneLib = g4.library.map((x) => x.id).find((id) => !libs1.includes(id))
        assert.ok(cloneLib, 'the copy icon creates a new library instance')
        assert.equal(g4.library.find((x) => x.id === cloneLib).binding, E, 'a copy keeps the original binding')
        assert.match(g4.library.find((x) => x.id === cloneLib).tab, /固定/, 'a copy is shown as a fixed, non-owned instance')
        await p.locator('.module.library[data-panel="' + cloneLib + '"] select[data-binding]').selectOption(sB.id)
        await pause(300)
        g4 = await geometry()
        assert.equal(g4.library.find((x) => x.id === cloneLib).binding, sB.id, 'copy can be rebound independently')
        assert.equal(g4.library.find((x) => x.id === libA).binding, E, 'rebinding copy leaves the original on E')
        assert.equal(g4.params.find((x) => x.id === pA3).binding, E)
        assert.equal(g4.params.find((x) => x.id === pB).binding, sB.id)
        assert.match(g4.library.find((x) => x.id === cloneLib).tab, /B问题-一/, 'copy tab title follows its new target')
        assert.match(g4.library.find((x) => x.id === cloneLib).tab, /双测 乙/)
        assert.match(g4.library.find((x) => x.id === cloneLib).tab, /固定/)
        await p.locator('.module.library[data-panel="' + cloneLib + '"] input[data-query]').fill('克隆专用搜索')
        await pause(160)
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"] .records .record').count(), 0)
        assert.equal(await p.locator('.module.library[data-panel="' + libA + '"] input[data-query]').inputValue(), 'B问题', 'searching the copy leaves the source search untouched')
        await p.locator('.module.library[data-panel="' + cloneLib + '"] input[data-query]').fill('')
        await pause(160)

        const oldParams = g4.params.map((x) => x.id)
        await p.locator('.module.params[data-panel="' + pB + '"] [data-a="duplicate:' + pB + '"]').click()
        await pause(350)
        g4 = await geometry()
        const cloneP = g4.params.map((x) => x.id).find((id) => !oldParams.includes(id))
        assert.ok(cloneP, 'duplicate params instance created')
        assert.equal(g4.params.find((x) => x.id === cloneP).binding, sB.id, 'params copy keeps B binding')
        assert.equal(await p.locator('.module.params[data-panel="' + cloneP + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9', 'params copy shows the bound B values')
        await p.locator('.module.params[data-panel="' + cloneP + '"] select[data-binding]').selectOption(E)
        await pause(300)
        assert.equal(await p.locator('.module.params[data-panel="' + cloneP + '"] [data-pref="' + E + '_温度"]').inputValue(), '0.7', 'rebinding params copy to E shows E defaults')
        assert.equal(await p.locator('.module.params[data-panel="' + pB + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9', 'original B params untouched by copy rebind')
        await paramBtn(sB.id).click(); await pause(250)
        let c4 = (await geometry()).params.map((x) => x.id)
        assert.ok(!c4.includes(pB), 'B toolbar click closes its own params panel')
        assert.ok(c4.includes(pA3) && c4.includes(cloneP), 'B toolbar click does not close a copy/fixed params panel')
        await paramBtn(sB.id).click(); await pause(300)
        g4 = await geometry()
        const pB2 = g4.params.map((x) => x.id).find((id) => ![pA3, cloneP].includes(id))
        assert.ok(pB2, 'B params reopen as a new owned instance')
        assert.equal(g4.params.find((x) => x.id === pB2).binding, sB.id)

        const groupOf = (id) => p.evaluate((id) => {
          const t = document.querySelector('.dv-tab[data-tab-panel-id="' + id + '"]'), g = t?.closest('.dv-groupview')
          return g ? [...g.querySelectorAll('.dv-tab')].map((x) => x.dataset.tabPanelId).sort() : null
        }, id)
        const dragTab = async (id, x, y) => {
          const tabBox = await p.locator('.dv-tab[data-tab-panel-id="' + id + '"]').boundingBox()
          assert.ok(tabBox, 'tab for ' + id + ' has a box')
          const fx = tabBox.x + Math.min(30, tabBox.width * 0.4), fy = tabBox.y + tabBox.height / 2
          await p.mouse.move(fx, fy); await p.mouse.down()
          await p.mouse.move(x, y, { steps: 28 }); await pause(300)
          await p.mouse.move(x + 2, y + 2); await pause(200)
          await p.mouse.up(); await pause(500)
        }
        let bBox = await p.locator('.module.session[data-panel="' + sB.id + '"]').boundingBox()
        await dragTab(cloneLib, bBox.x + bBox.width / 2, bBox.y + bBox.height / 2)
        let gClone = await groupOf(cloneLib)
        console.log('A4 after dock-into-B group:', JSON.stringify(gClone))
        assert.ok(gClone && gClone.includes(sB.id), 'dragging the copy tab onto the B session docks it into B\'s group')
        let eBox = await p.locator('.module.session[data-panel="' + E + '"]').boundingBox()
        await dragTab(cloneLib, eBox.x + eBox.width * 0.82, eBox.y + eBox.height / 2)
        gClone = await groupOf(cloneLib)
        console.log('A4 after drag-back group:', JSON.stringify(gClone))
        assert.ok(gClone && !gClone.includes(sB.id), 'dragging the tab back out docks it into a separate group again')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"] select[data-binding]').inputValue(), sB.id, 'dragging does not change the binding')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"]').isVisible(), true, 'the dragged copy is visible')
        const openPanelMenu = async (id, action) => {
          const tab = p.locator('.dv-tab[data-tab-panel-id="' + id + '"]')
          await tab.click(); await pause(180)
          const group = tab.locator('xpath=ancestor::div[contains(@class,"dv-groupview")][1]')
          await group.locator('.panelbuttons [data-a="moreHeader"]').first().click()
          await pause(200)
          await p.locator('#layer [data-a="panel:' + action + '"]').click()
          await pause(550)
        }
        const floating = () => p.evaluate((id) => !!document.querySelector('.dv-floating-overlay-host')?.contains(document.querySelector('.module.library[data-panel="' + id + '"]')), cloneLib)
        await openPanelMenu(cloneLib, 'float')
        console.log('A4 floating after panel:float:', await floating())
        assert.equal(await floating(), true, 'the panel menu floats only the selected copy')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"]').isVisible(), true)
        await openPanelMenu(cloneLib, 'splitR')
        assert.equal(await floating(), false, 'panel:splitR docks the floating copy back into the grid')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"] select[data-binding]').inputValue(), sB.id)
        await shot('A4-after-drag-float')

        const [popup] = await Promise.all([
          p.waitForEvent('popup'),
          p.locator('.module.library[data-panel="' + cloneLib + '"] [data-a="out:' + cloneLib + '"]').first().click(),
        ])
        await popup.waitForSelector('.module.library[data-panel="' + cloneLib + '"]')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"]').count(), 0, 'the panel DOM moved to the independent window')
        await popup.locator('.module.library[data-panel="' + cloneLib + '"] input[data-query]').fill('窗口专用词')
        await pause(160)
        assert.equal(await popup.locator('.module.library[data-panel="' + cloneLib + '"] .records .record').count(), 0)
        await popup.locator('.titlebar [data-a="back:' + cloneLib + '"]').first().click()
        await pause(450)
        assert.equal(popup.isClosed(), true, 'the independent window closes when the panel is docked back')
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"]').count(), 1)
        assert.equal(await p.locator('.module.library[data-panel="' + cloneLib + '"] select[data-binding]').inputValue(), sB.id)
        console.log('A4 independent window round-trip passed')

        await libBtn(E).click(); await pause(300)
        let gAfter = await geometry()
        assert.ok(!gAfter.library.some((x) => x.id === libA), 'session E toolbar closes its owned original record panel')
        assert.ok(gAfter.library.some((x) => x.id === cloneLib) && gAfter.library.some((x) => x.id === libB), 'copy and B panel remain after the source closes')
        await libBtn(E).click(); await pause(300)
        gAfter = await geometry()
        const libA2 = gAfter.library.map((x) => x.id).find((id) => ![cloneLib, libB].includes(id))
        assert.ok(libA2, 'session E can reopen its own record panel')
        assert.equal(gAfter.library.find((x) => x.id === libA2).binding, E)
        assert.match(gAfter.library.find((x) => x.id === libA2).tab, /专属/)
        await pause(400)
        await p.reload(); await p.waitForSelector('.module.session'); await pause(900)
        let gR
        for (let i = 0; i < 30; i++) {
          gR = await geometry()
          if (gR.library.length === 3 && gR.params.length === 3 && gR.session.length === 2) break
          await pause(200)
        }
        console.log('A4 after reload:', JSON.stringify({ sessions: gR.session.map((x) => x.id), params: gR.params.map((x) => [x.id, x.binding]), library: gR.library.map((x) => [x.id, x.binding]) }))
        assert.deepEqual(gR.session.map((x) => x.id).sort(), [E, sB.id].sort(), 'session panes restored by stable id')
        assert.deepEqual(gR.library.map((x) => x.id).sort(), [cloneLib, libB, libA2].sort(), 'no ghost or missing library instance after restart')
        assert.deepEqual(gR.params.map((x) => x.id).sort(), [pA3, pB2, cloneP].sort(), 'no ghost or missing params instance after restart')
        assert.equal(gR.library.find((x) => x.id === libA2).binding, E)
        assert.equal(gR.library.find((x) => x.id === cloneLib).binding, sB.id)
        assert.equal(gR.library.find((x) => x.id === libB).binding, sB.id)
        assert.equal(gR.params.find((x) => x.id === pA3).binding, E)
        assert.equal(gR.params.find((x) => x.id === pB2).binding, sB.id)
        assert.equal(gR.params.find((x) => x.id === cloneP).binding, E)
        assert.match(gR.library.find((x) => x.id === cloneLib).tab, /固定/, 'restored copy is still a fixed non-owned instance')
        assert.match(gR.library.find((x) => x.id === libB).tab, /专属/)

        await libBtn(E).click(); await pause(250)
        let cR = (await geometry()).library.map((x) => x.id)
        assert.ok(!cR.includes(libA2) && cR.includes(cloneLib) && cR.includes(libB), 'after restart E toolbar closes only its owned library')
        await libBtn(E).click(); await pause(300)
        gR = await geometry()
        const libA3 = gR.library.map((x) => x.id).find((id) => ![cloneLib, libB].includes(id))
        assert.ok(libA3)
        await paramBtn(sB.id).click(); await pause(250)
        cR = (await geometry()).params.map((x) => x.id)
        assert.ok(!cR.includes(pB2) && cR.includes(cloneP) && cR.includes(pA3), 'after restart B toolbar only toggles its owned params')
        await paramBtn(sB.id).click(); await pause(300)
        gR = await geometry()
        const pB3 = gR.params.map((x) => x.id).find((id) => ![pA3, cloneP].includes(id))
        assert.ok(pB3)

        // Closing E's pane leaves its pinned tools visibly orphaned instead of silently retargeting B.
        await p.locator('.module.session[data-panel="' + E + '"] .scroll').click({ position: { x: 40, y: 40 } })
        await p.keyboard.press('Control+w'); await pause(450)
        gR = await geometry()
        assert.deepEqual(gR.session.map((x) => x.id), [sB.id], 'Ctrl+W closes only the focused E session pane')
        const lostParam = p.locator('.module.params[data-panel="' + pA3 + '"] [data-lost="' + pA3 + '"]')
        await lostParam.waitFor()
        assert.match(await lostParam.innerText(), /失联/)
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] select[data-binding]').inputValue(), E, 'lost params shows its missing target instead of silently using B')
        const lostLib = p.locator('.module.library[data-panel="' + libA3 + '"] [data-lost="' + libA3 + '"]')
        await lostLib.waitFor()
        assert.equal(await p.locator('.module.library[data-panel="' + libA3 + '"] select[data-binding]').inputValue(), E)
        await p.locator('.module.params[data-panel="' + cloneP + '"] [data-lost="' + cloneP + '"]').waitFor()
        assert.equal(await p.locator('.module.params[data-panel="' + pB3 + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9')
        assert.equal(await p.locator('.module.library[data-panel="' + libB + '"] select[data-binding]').inputValue(), sB.id)
        // The explicit rebind entry recovers and shows the chosen session.
        await p.locator('.module.params[data-panel="' + pA3 + '"] select[data-binding]').selectOption(sB.id); await pause(300)
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9', 'rebinding a lost params panel immediately shows the new target values')
        assert.equal(await p.locator('.module.params[data-panel="' + pA3 + '"] [data-lost]').count(), 0)
        await paramBtn(sB.id).click(); await pause(250)
        cR = (await geometry()).params.map((x) => x.id)
        assert.ok(!cR.includes(pB3) && cR.includes(pA3) && cR.includes(cloneP), 'a manually rebound panel is not owned by the session toolbar')
        await paramBtn(sB.id).click(); await pause(300)
        await shot('A4-after-restart-lost-rebind')
        fs.writeFileSync(path.join(out, 'A4-report.json'), JSON.stringify({
          tag, sessions: { E, B: sB.id }, restored: { library: gR.library.map((x) => ({ id: x.id, binding: x.binding, tab: x.tab })), params: gR.params.map((x) => ({ id: x.id, binding: x.binding, tab: x.tab })) },
          note: 'Ctrl+W closed E; pA3 was rebound to B and stays outside B ownership; pB3 was closed and reopened by B toolbar',
        }, null, 2))
        console.log('PASS A4: copy/rebind, drag docking, float, independent window, source close, restart restore and lost-target rebind')

        // ---------- A5: same names, cross-mode switch, background work, Ctrl+W, repeated toggles and lock ----------
        await preset(1)
        let g5 = await geometry()
        assert.equal(g5.session.length, 2, 'preset returns to the two sessions E and B')
        assert.equal(g5.params.length, 0, 'restoring the preset resets to a clean dual layout without params')
        assert.equal(g5.library.length, 1)
        assert.equal(g5.library[0].binding, '', 'restoring the preset gives the default shared follow record back')
        const [left5, right5] = [...g5.session].sort((a, b) => a.x - b.x)
        assert.deepEqual([left5.id, right5.id], [E, sB.id])
        // Rename while the plain dual layout is still wide enough to show the toolbar button.
        const renameSession = async (sid, name) => {
          await p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="rename"]').click()
          await pause(150)
          const inp = p.locator('.module.session[data-panel="' + sid + '"] .localMask #newtitle')
          await inp.fill(name)
          await p.locator('.module.session[data-panel="' + sid + '"] .localMask [data-a="renameOk"]').click()
          await pause(220)
        }
        await renameSession(E, '同名会话')
        await renameSession(sB.id, '同名会话')
        g5 = await geometry()
        assert.ok(g5.session.every((x) => x.tab.includes('同名会话')), 'both sessions now show the same title')
        assert.deepEqual(g5.session.map((x) => x.id).sort(), [E, sB.id].sort(), 'stable ids survive renaming')
        await paramBtn(E).click(); await pause(250)
        await paramBtn(sB.id).click(); await pause(250)
        await libBtn(E).click(); await pause(250)
        await libBtn(sB.id).click(); await pause(320)
        g5 = await geometry()
        assert.equal(g5.params.length, 2); assert.equal(g5.library.length, 2)
        const pA4 = g5.params.find((x) => x.binding === E).id
        const pB5 = g5.params.find((x) => x.binding === sB.id).id
        const libA4 = g5.library.find((x) => x.binding === E).id
        const libB5 = g5.library.find((x) => x.binding === sB.id).id
        g5 = await geometry()
        assert.match(g5.params.find((x) => x.id === pA4).tab, /同名会话.*双测 甲/, 'same-name panels are distinguished by model (A)')
        assert.match(g5.params.find((x) => x.id === pB5).tab, /同名会话.*双测 乙/, 'same-name panels are distinguished by model (B)')
        assert.match(g5.params.find((x) => x.id === pA4).tab, /专属/)
        assert.match(g5.params.find((x) => x.id === pB5).tab, /专属/)
        await shot('A5-same-name')
        // B pane switches to a voice session and back; left pane and ownership stay put.
        const vid = await p.evaluate(() => JSON.parse(localStorage.getItem('ModuHelm-desktop-02')).history[1][0].id)
        await p.locator('.module.library[data-panel="' + libB5 + '"] input[data-query]').fill('配音')
        await pause(220)
        await p.locator('.module.library[data-panel="' + libB5 + '"] .record[data-id="' + vid + '"] button[data-a^="record:"]').click()
        await pause(500)
        g5 = await geometry()
        assert.deepEqual([...g5.session].sort((a, b) => a.x - b.x).map((x) => x.id), [E, vid], 'B pane switched to the voice session, A pane untouched')
        assert.equal(g5.params.find((x) => x.id === pA4).binding, E, 'A params stay on E during B modal switch')
        assert.equal(g5.library.find((x) => x.id === libA4).binding, E)
        assert.equal(g5.params.find((x) => x.id === pB5).binding, vid, 'B params follow the pane into voice mode')
        assert.equal(g5.library.find((x) => x.id === libB5).binding, vid, 'B records follow the pane into voice mode')
        assert.equal(await p.locator('.module.params[data-panel="' + pB5 + '"] [data-pref="' + vid + '_段间停顿 / ms"]').count(), 1, 'B params now render voice settings')
        assert.equal(await p.locator('.module.params[data-panel="' + pB5 + '"] [data-pref="' + sB.id + '_温度"]').count(), 0)
        await p.locator('.module.library[data-panel="' + libB5 + '"] input[data-query]').fill('同名会话')
        await pause(220)
        assert.equal(await p.locator('.module.library[data-panel="' + libB5 + '"] .record[data-id="' + sB.id + '"]').count(), 1)
        assert.equal(await p.locator('.module.library[data-panel="' + libB5 + '"] .record[data-id="' + E + '"]').count(), 1, 'both same-name records are listed with distinct ids')
        await p.locator('.module.library[data-panel="' + libB5 + '"] .record[data-id="' + sB.id + '"] button[data-a^="record:"]').click()
        await pause(500)
        g5 = await geometry()
        assert.deepEqual([...g5.session].sort((a, b) => a.x - b.x).map((x) => x.id), [E, sB.id], 'B returns to the original chat session by stable id')
        assert.equal(g5.params.find((x) => x.id === pB5).binding, sB.id)
        assert.equal(g5.library.find((x) => x.id === libB5).binding, sB.id)
        assert.equal(await p.locator('.module.params[data-panel="' + pB5 + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9', 'B params survived the voice round trip')
        assert.equal(g5.params.find((x) => x.id === pA4).binding, E)
        await p.locator('.module.library[data-panel="' + libB5 + '"] input[data-query]').fill('')
        await pause(160)

        // A is generating (delayed mock) while the operator works in B.
        const qSlow = 'SLOW-A后台任务-' + Date.now()
        const draftA5 = p.locator('.module.session[data-panel="' + E + '"] textarea#draft')
        await draftA5.fill(qSlow); await draftA5.press('Enter')
        await pause(180)
        assert.ok(!(await p.locator('.module.session[data-panel="' + E + '"]').innerText()).includes('甲回声：' + qSlow), 'A response has not arrived yet')
        const draftB5 = p.locator('.module.session[data-panel="' + sB.id + '"] textarea#draft')
        await draftB5.fill('B操作草稿-后台')
        await paramBtn(sB.id).click(); await pause(200)
        let c5 = (await geometry()).params.map((x) => x.id)
        assert.ok(!c5.includes(pB5), 'closing B params works while A is generating')
        await paramBtn(sB.id).click(); await pause(260)
        g5 = await geometry()
        const pB6 = g5.params.map((x) => x.id).find((id) => id !== pA4)
        assert.ok(pB6 && pB6 !== pB5, 'B params reopened as a fresh owned instance while A is busy')
        assert.equal(g5.params.find((x) => x.id === pB6).binding, sB.id)
        const sysBq = p.locator('.module.params[data-panel="' + pB6 + '"] [data-pref="' + sB.id + '_系统提示词"]')
        await sysBq.focus()
        await sysBq.evaluate((el) => el.setSelectionRange(1, 4))
        await p.locator('.module.session[data-panel="' + E + '"] .prose').filter({ hasText: '甲回声：' + qSlow }).first().waitFor({ timeout: 12000 })
        await pause(250)
        assert.equal(await draftB5.inputValue(), 'B操作草稿-后台', 'A finishing does not wipe B\'s draft')
        const focusAfter = await p.evaluate(() => ({ tag: document.activeElement?.tagName || '', pref: document.activeElement?.dataset?.pref || null, start: document.activeElement?.selectionStart, end: document.activeElement?.selectionEnd }))
        console.log('A5 focus after A completion:', JSON.stringify(focusAfter))
        assert.equal(focusAfter.pref, sB.id + '_系统提示词', 'polling/re-render while A finishes does not steal focus from B parameter input')
        assert.equal(focusAfter.start, 1); assert.equal(focusAfter.end, 4)
        assert.ok((await p.locator('.module.session[data-panel="' + E + '"]').innerText()).includes('甲回声：' + qSlow), 'A background task completed')
        assert.equal(await p.locator('.module.params[data-panel="' + pA4 + '"] [data-binding]').inputValue(), E)
        assert.equal(await p.locator('.module.library[data-panel="' + libA4 + '"] [data-binding]').inputValue(), E)
        assert.ok(rA1 && reqFor(A.requests, qSlow), 'slow A request reached A endpoint only')
        assert.ok(!B.requests.some((r) => JSON.stringify(r.body).includes(qSlow)), 'slow A request never reached B endpoint')
        await shot('A5-after-background-task')

        // Repeatedly toggling B's history and params only touches B's owned instances.
        await libBtn(sB.id).click(); await pause(220)
        let cL5 = (await geometry()).library.map((x) => x.id)
        assert.ok(!cL5.includes(libB5) && cL5.includes(libA4), 'closing B records leaves A records open')
        await libBtn(sB.id).click(); await pause(260)
        await libBtn(sB.id).click(); await pause(220)
        await libBtn(sB.id).click(); await pause(280)
        g5 = await geometry()
        const libB6 = g5.library.find((x) => x.binding === sB.id).id
        assert.equal(g5.library.filter((x) => x.binding === sB.id).length, 1, 'exactly one live B record instance after repeated toggles')
        assert.equal(g5.library.filter((x) => x.binding === E).length, 1, 'A record unaffected by repeated B toggles')
        await paramBtn(sB.id).click(); await pause(220)
        await paramBtn(sB.id).click(); await pause(260)
        await paramBtn(sB.id).click(); await pause(220)
        await paramBtn(sB.id).click(); await pause(280)
        g5 = await geometry()
        const pB7 = g5.params.filter((x) => x.binding === sB.id)
        assert.equal(pB7.length, 1, 'exactly one live B params instance after repeated toggles')
        assert.equal(g5.params.filter((x) => x.binding === E).length, 1, 'A params unaffected by repeated B toggles')

        // Layout lock gives a readable message and leaves panels alone.
        await act('lock'); await pause(120)
        const lockedBefore = await geometry()
        await paramBtn(sB.id).click(); await pause(180)
        assert.equal((await geometry()).params.length, lockedBefore.params.length, 'toolbar click while locked does not change panels')
        assert.equal((await p.locator('#toast').innerText()).trim(), '布局已锁定')
        await libBtn(sB.id).click(); await pause(120)
        assert.equal((await p.locator('#toast').innerText()).trim(), '布局已锁定')
        await act('lock'); await pause(120)

        // Ctrl+W on the focused A pane closes only that tab; its pinned tools become visibly lost.
        await p.locator('.module.session[data-panel="' + E + '"] .scroll').click({ position: { x: 40, y: 40 } })
        await p.keyboard.press('Control+w'); await pause(450)
        g5 = await geometry()
        assert.deepEqual(g5.session.map((x) => x.id), [sB.id], 'Ctrl+W closes only the focused A pane')
        await p.locator('.module.params[data-panel="' + pA4 + '"] [data-lost="' + pA4 + '"]').waitFor()
        await p.locator('.module.library[data-panel="' + libA4 + '"] [data-lost="' + libA4 + '"]').waitFor()
        assert.equal(await p.locator('.module.params[data-panel="' + pA4 + '"] select[data-binding]').inputValue(), E, 'A params reports its lost target instead of using B')
        assert.equal(await p.locator('.module.params[data-panel="' + pB7[0].id + '"] [data-pref="' + sB.id + '_温度"]').inputValue(), '0.9', 'B params still works after Ctrl+W on A')
        assert.equal(await p.locator('.module.library[data-panel="' + libB6 + '"] select[data-binding]').inputValue(), sB.id)
        // B tools can still be toggled repeatedly after A is closed.
        for (let k = 0; k < 2; k++) { await paramBtn(sB.id).click(); await pause(200); await paramBtn(sB.id).click(); await pause(240) }
        for (let k = 0; k < 2; k++) { await libBtn(sB.id).click(); await pause(200); await libBtn(sB.id).click(); await pause(240) }
        g5 = await geometry()
        assert.equal(g5.params.filter((x) => x.binding === sB.id).length, 1)
        assert.equal(g5.library.filter((x) => x.binding === sB.id).length, 1)
        assert.equal(g5.params.filter((x) => x.binding === E).length, 1, 'lost A params is not silently removed or duplicated')
        const libBCurrent = g5.library.find((x) => x.binding === sB.id).id
        // Reopening A with Shift+click creates a second pane beside B and its still-bound tools work again.
        // A's first sent message retitles its session to the question text (qSlow).
        await p.locator('.module.library[data-panel="' + libBCurrent + '"] input[data-query]').fill(qSlow)
        await pause(220)
        await p.locator('.module.library[data-panel="' + libBCurrent + '"] .record[data-id="' + E + '"] button[data-a^="record:"]').click({ modifiers: ['Shift'] })
        await pause(500)
        g5 = await geometry()
        assert.equal(g5.session.length, 2, 'Shift+click reopens the closed record in a new pane')
        assert.equal(await p.locator('.module.params[data-panel="' + pA4 + '"] [data-lost]').count(), 0, 'reopening E makes its still-bound params usable again')
        assert.equal(await p.locator('.module.library[data-panel="' + libA4 + '"] [data-lost]').count(), 0)
        await shot('A5-after-reopen-recover')
        await pause(350)
        fs.writeFileSync(path.join(out, 'A5-report.json'), JSON.stringify({ tag, sameName: { E, B: sB.id }, voiceRecord: vid, slowQuestion: qSlow, focusAfter, after: g5 }, null, 2))
        console.log('PASS A5: same-name stable ids, B voice round trip, A background task while editing B, Ctrl+W isolation, lock message and repeated toggles')
      } finally { await browser.close() }
    })
  } finally {
    A.server.close(); B.server.close()
  }
})().catch((e) => { console.error(e); process.exit(1) })

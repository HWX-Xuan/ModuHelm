// A6: same dual-session flow in wide/zoom and narrow tab-group layouts, Chromium or native WebView2.
// Chromium: VIEW_W=2560 VIEW_H=1440 VIEW_DPR=1.5 APP_ZOOM=90 node tests/dual-views.cjs
// Native:   NATIVE_TEST=1 VIEW_W=2560 VIEW_H=1440 VIEW_DPR=1.5 APP_ZOOM=90 node tests/dual-views.cjs
// Omit VIEW_W in native mode to use the real window size. Without VIEW_W here, browser mode uses 2560x1440@1.5.
const { start } = require('./helper.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const NATIVE = !!process.env.NATIVE_TEST
const W = process.env.VIEW_W ? +process.env.VIEW_W : 2560
const H = process.env.VIEW_H ? +process.env.VIEW_H : 1440
const DPR = process.env.VIEW_DPR ? +process.env.VIEW_DPR : 1.5
const APP_ZOOM = process.env.APP_ZOOM ? +process.env.APP_ZOOM : 100
const out = path.resolve(process.env.VIEWS_OUT || path.join('artifacts', 'v0.2.3', 'views'))
fs.mkdirSync(out, { recursive: true })
const tag = process.env.VIEW_TAG || ((NATIVE ? 'native' : 'chromium') + '-' + (process.env.VIEW_W ? W + 'x' + H + '-dpr' + DPR : 'actual') + '-zoom' + APP_ZOOM)

function mockServer(label) {
  const requests = []
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'mock' }] })) }
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(body) } catch {}
      const q = parsed?.messages?.at(-1)?.content
      requests.push({ label, at: Date.now(), body: parsed })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      setTimeout(() => {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: label + '回声：' + q } }] }) + '\n\n')
        res.end('data: [DONE]\n\n')
      }, 60)
    })
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, requests, port: server.address().port })))
}

;(async () => {
  const A = await mockServer('甲'), B = await mockServer('乙')
  const cdpPort = 23000 + Math.floor(Math.random() * 5000)
  if (NATIVE) process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + cdpPort
  try {
    await start(async ({ base, call, dir, token, pause }) => {
      const mA = await call('/api/models', { name: '视图甲-原始名', base: `http://127.0.0.1:${A.port}/v1`, remote: 'mock' })
      await call('/api/metadata', { id: mA.id, alias: '双测 甲', types: [0] })
      const mB = await call('/api/models', { name: '视图乙-原始名', base: `http://127.0.0.1:${B.port}/v1`, remote: 'mock' })
      await call('/api/metadata', { id: mB.id, alias: '双测 乙', types: [0] })
      let browser, ctx, p
      if (NATIVE) {
        for (let i = 0; i < 80 && !(await call('/api/status')).ui; i++) await pause(250)
        let lastErr
        for (let i = 0; i < 30; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort); break } catch (e) { lastErr = e; await pause(300) } }
        if (!browser) throw lastErr
        ctx = browser.contexts()[0]
      } else {
        browser = await chromium.launch()
        ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR })
      }
      try {
        p = NATIVE ? ctx.pages().find((t) => t.url().startsWith(base)) : await ctx.newPage()
        assert.ok(p, 'app page found')
        const errors = []
        p.on('pageerror', (e) => { errors.push(e.message); console.error('PAGEERROR', e.message) })
        p.setDefaultTimeout(8000)
        if (!NATIVE) await p.goto(base + '/#' + token)
        await p.waitForSelector('.module.session'); await pause(350)
        if (NATIVE && process.env.VIEW_W) {
          const client = await ctx.newCDPSession(p)
          await client.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DPR, mobile: false, screenWidth: W, screenHeight: H })
          await pause(500)
        }
        const shot = (name) => p.screenshot({ path: path.join(out, tag + '-' + name + '.png'), animations: 'disabled' })
        const act = (a) => p.locator('[data-a="' + a + '"]:visible').first().click()
        if (APP_ZOOM !== 100) {
          const steps = Math.round((APP_ZOOM - 100) / 10)
          for (let i = 0; i < Math.abs(steps); i++) await p.keyboard.press(steps < 0 ? 'Control+-' : 'Control+='), await pause(140)
          await pause(350)
        }
        const scaleNow = await p.evaluate(() => JSON.parse(localStorage.getItem('ModuHelm-desktop-02') || '{}').scale)
        assert.equal(scaleNow, APP_ZOOM, 'app zoom applied and remembered')
        await pause(700)
        // Opening the view menu can race a poll-driven re-render in WebView2; retry the operator click if the menu was closed.
        let presetOpened = false
        for (let attempt = 0; attempt < 6 && !presetOpened; attempt++) {
          try {
            await p.locator('[data-a="views"]:visible').first().click({ timeout: 1500 })
            await p.locator('[data-a="preset:1"]:visible').first().click({ timeout: 1500 })
            await pause(500)
            presetOpened = (await p.locator('.module.session').count()) === 2
          } catch (e) { await pause(250) }
        }
        assert.ok(presetOpened, 'dual preset could be selected by real menu clicks')
        await shot('initial')
        const geometry = () => p.evaluate(() => {
          const res = {}
          for (const kind of ['session', 'params', 'library']) res[kind] = [...document.querySelectorAll('.module.' + kind)].map((el) => {
            const r = el.getBoundingClientRect()
            const cx = Math.min(innerWidth - 1, Math.max(1, r.x + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(1, r.y + r.height / 2))
            const hit = document.elementFromPoint(cx, cy)?.closest('[data-panel]')?.dataset.panel || null
            const visW = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)), visH = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
            const tab = document.querySelector('.dv-tab[data-tab-panel-id="' + el.dataset.panel + '"]'), bind = el.querySelector('[data-binding]')
            return { id: el.dataset.panel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), visibleArea: Math.round(visW * visH), full: visW * visH >= r.width * r.height - 20, hit: hit === el.dataset.panel, tab: tab?.textContent || '', binding: bind ? bind.value : undefined, model: el.querySelector('.modelbtn b')?.textContent?.trim() || undefined }
          })
          return res
        })
        const assertVisible = (geoms, label) => {
          for (const g of geoms) assert.ok(g.w > 40 && g.h > 40 && g.full && g.hit, label + ' is fully visible and hit-testable: ' + JSON.stringify(g))
          for (let i = 0; i < geoms.length; i++) for (let j = i + 1; j < geoms.length; j++) {
            const a = geoms[i], b = geoms[j]
            const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
            assert.ok(ix <= 1 || iy <= 1, label + ' panels overlap: ' + a.id + ' / ' + b.id)
          }
        }
        const measure = () => p.evaluate(() => {
          const tabs = [...document.querySelectorAll('.dv-tab')].map((t) => {
            const r = t.getBoundingClientRect(), a = t.querySelector('.dv-default-tab-action'), ar = a?.getBoundingClientRect()
            const at = ar ? document.elementFromPoint(ar.x + ar.width / 2, ar.y + ar.height / 2) : null
            return { id: t.dataset.tabPanelId, text: t.textContent.trim(), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), close: ar ? { x: Math.round(ar.x), y: Math.round(ar.y), w: Math.round(ar.width), h: Math.round(ar.height), visible: ar.width > 0 && ar.height > 0 && ar.right <= innerWidth + 0.5, hit: !!at && at.closest('.dv-default-tab-action') === a } : null }
          })
          const groups = [...document.querySelectorAll('.dv-groupview')].map((g) => { const r = g.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tabs: [...g.querySelectorAll('.dv-tab')].map((t) => t.dataset.tabPanelId) } })
          return { innerWidth, innerHeight, dpr: devicePixelRatio, zoom: getComputedStyle(document.documentElement).zoom, dockClientWidth: document.querySelector('#dock').clientWidth, dockClientHeight: document.querySelector('#dock').clientHeight, docScrollWidth: document.documentElement.scrollWidth, tabs, groups }
        })
        let m = await measure()
        const compact = m.dockClientWidth < 1500
        console.log(tag, 'measured', JSON.stringify({ innerWidth: m.innerWidth, innerHeight: m.innerHeight, dpr: m.dpr, zoom: m.zoom, dockClientWidth: m.dockClientWidth, compact }))
        let g = await geometry()
        assert.equal(g.session.length, 2, 'dual preset shows two sessions')
        assert.equal(g.params.length, 0, 'dual preset starts without params')
        assert.equal(g.library.length, 1, 'dual preset starts with one follow record')
        if (!compact) assert.ok(Math.abs(g.session[0].w - g.session[1].w) < 8, 'two sessions start equal width: ' + g.session[0].w + '/' + g.session[1].w)
        const initial = await geometry()
        const [sA, sB] = [...g.session].sort((a, b) => a.x - b.x)
        const chooseModel = async (sid, alias) => {
          await p.locator('.module.session[data-panel="' + sid + '"] .modelbtn').click(); await pause(120)
          await p.locator('.choice').filter({ hasText: alias }).first().click(); await pause(520)
          assert.ok((await p.locator('.module.session[data-panel="' + sid + '"] .modelbtn').innerText()).includes(alias), 'model ' + alias + ' shown for ' + sid)
        }
        await chooseModel(sA.id, '双测 甲'); await chooseModel(sB.id, '双测 乙')
        const paramBtn = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="right"]')
        const libBtn = (sid) => p.locator('.module.session[data-panel="' + sid + '"] .paneltools [data-a="lib"]')
        const shown = async (id) => (await p.locator('[data-panel="' + id + '"]').count()) > 0
        const activateTab = async (id) => { if (!(await shown(id))) { await p.locator('.dv-tab[data-tab-panel-id="' + id + '"]').click(); await pause(200) } assert.ok(await shown(id), 'activate tab ' + id) }
        const idsOf = (kind) => p.locator('.module.' + kind).evaluateAll((els) => els.map((e) => e.dataset.panel))
        // 1. A opens params (wide: new column; compact: tab in A group).
        const beforeA = await idsOf('params')
        await paramBtn(sA.id).click(); await pause(320)
        let afterA = await idsOf('params'); const pA = afterA.find((x) => !beforeA.includes(x)) || afterA[0]
        assert.ok(pA, 'A params panel opened')
        if (compact) { assert.equal(afterA.length, 1, 'A params is the active tab of A group'); assert.ok(!(await shown(sA.id)), 'A session tab is now in the background') }
        await activateTab(sA.id)
        // 2. B opens params.
        const beforeB = await idsOf('params')
        await paramBtn(sB.id).click(); await pause(320)
        afterA = await idsOf('params'); const pB = afterA.find((x) => !beforeB.includes(x))
        assert.ok(pB, 'B params panel opened as its own instance')
        await activateTab(sA.id); await libBtn(sA.id).click(); await pause(320)
        await activateTab(sB.id); await libBtn(sB.id).click(); await pause(350)
        g = await geometry()
        let libs = await idsOf('library')
        assert.equal(libs.length, 2, 'two record instances exist')
        const libA = libs.includes('library') ? 'library' : libs.find((x) => x !== libs[libs.length - 1])
        const libB = libs.find((x) => x !== libA)
        if (!compact) {
          assert.equal(g.session.length, 2); assert.equal(g.params.length, 2); assert.equal(g.library.length, 2)
          assertVisible([...g.session, ...g.params, ...g.library], tag + ' full dual layout')
          const rebind = g.params.find((x) => x.id === pA), rb = g.params.find((x) => x.id === pB)
          assert.equal(rebind?.binding, sA.id); assert.equal(rb?.binding, sB.id)
          assert.equal(g.library.find((x) => x.id === libA).binding, sA.id); assert.equal(g.library.find((x) => x.id === libB).binding, sB.id)
          m = await measure()
          for (const t of m.tabs) assert.ok(t.close && t.close.visible && t.close.hit, 'wide tab close button visible and hit-testable: ' + JSON.stringify(t))
        } else {
          // Every tool is a tab in the 3-column layout; nothing was dropped or pushed off screen.
          m = await measure()
          console.log(tag, 'compact layout', JSON.stringify(m.groups))
          assert.equal(m.groups.length, 3, 'narrow layout keeps 3 columns instead of squeezing 6 columns')
          assert.equal(m.tabs.length, 6, 'all 6 panels are reachable as tabs')
          const groupTabs = m.groups.map((x) => x.tabs)
          assert.ok(groupTabs.some((t) => t.length === 1 && t[0] === libA), 'the follow library stays in the left column')
          assert.ok(groupTabs.some((t) => t.includes(sA.id) && t.includes(pA)), 'A group holds session A + params A tabs')
          assert.ok(groupTabs.some((t) => t.includes(sB.id) && t.includes(pB) && t.includes(libB)), 'B group holds session B + params B + records B tabs')
          for (const t of m.tabs) { assert.ok(t.close && t.close.visible && t.close.w >= 10 && t.close.h >= 10, 'narrow tab close is laid out: ' + JSON.stringify(t)); assert.ok(t.close.hit, 'narrow tab close button is not covered: ' + JSON.stringify(t)) }
          assert.equal(m.docScrollWidth, m.innerWidth, 'no horizontal overflow in narrow mode')
          assert.deepEqual(errors, [])
          // Activate every tab and measure its real rectangle + hit.
          const tabIds = m.tabs.map((t) => t.id)
          const tabEvidence = {}
          for (const id of tabIds) {
            await p.locator('.dv-tab[data-tab-panel-id="' + id + '"]').click(); await pause(200)
            const el = p.locator('[data-panel="' + id + '"]')
            assert.equal(await el.count(), 1, 'tab ' + id + ' shows its panel')
            const info = await el.evaluate((node) => {
              const r = node.getBoundingClientRect(), cx = Math.min(innerWidth - 1, Math.max(1, r.x + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(1, r.y + r.height / 2))
              return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), hit: document.elementFromPoint(cx, cy)?.closest('[data-panel]')?.dataset.panel === node.dataset.panel, full: r.x >= -0.5 && r.y >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 }
            })
            assert.ok(info.w >= 220 && info.h >= 300 && info.hit && info.full, 'active tab panel is fully visible and hit-testable: ' + id + ' ' + JSON.stringify(info))
            tabEvidence[id] = info
          }
          g = { tabEvidence }
          await shot('compact-every-tab')
        }
        // 3. Parameters are live and reach each session's own request.
        const panel = (id) => p.locator('[data-panel="' + id + '"]')
        const setTemp = async (pid, sid, target) => {
          await activateTab(pid)
          const loc = panel(pid).locator('[data-pref="' + sid + '_温度"]').first()
          await loc.focus(); await loc.press('Home')
          for (let k = 0; k < Math.round(target / 0.01); k++) await loc.press('ArrowRight')
          assert.ok(Math.abs(Number(await loc.inputValue()) - target) < 1e-9, 'temperature ' + target + ' became ' + await loc.inputValue())
        }
        await setTemp(pA, sA.id, 0.2); await setTemp(pB, sB.id, 0.9)
        const systemA = 'VIEW-SYS-A-' + Date.now(), systemB = 'VIEW-SYS-B-' + Date.now()
        await activateTab(pA); await panel(pA).locator('[data-pref="' + sA.id + '_系统提示词"]').fill(systemA)
        await activateTab(pB); await panel(pB).locator('[data-pref="' + sB.id + '_系统提示词"]').fill(systemB)
        const qA = '视图A问题-' + Date.now(), qB = '视图B问题-' + Date.now()
        const send = async (sid, q, echo) => {
          await activateTab(sid)
          const draft = p.locator('.module.session[data-panel="' + sid + '"] textarea#draft')
          await draft.fill(q); await draft.press('Enter')
          await p.locator('.module.session[data-panel="' + sid + '"] .prose').filter({ hasText: echo + q }).first().waitFor()
        }
        await send(sA.id, qA, '甲回声：'); await send(sB.id, qB, '乙回声：')
        const reqFor = (list, text) => list.find((r) => r.body?.messages?.at(-1)?.content === text)
        const rA = reqFor(A.requests, qA), rB = reqFor(B.requests, qB)
        assert.ok(rA && rB, 'both endpoints captured their own request')
        assert.equal(rA.body.temperature, 0.2); assert.equal(rB.body.temperature, 0.9)
        assert.equal(rA.body.messages[0]?.content, systemA); assert.equal(rB.body.messages[0]?.content, systemB)
        assert.ok(!A.requests.some((r) => JSON.stringify(r.body).includes(qB))); assert.ok(!B.requests.some((r) => JSON.stringify(r.body).includes(qA)))
        // 4. Toolbar still toggles exactly the callers own instance (tab or column).
        await activateTab(sA.id)
        await paramBtn(sA.id).click(); await pause(280)
        assert.ok(!(await shown(pA)), 'A toolbar closes A params (tab or column)')
        await paramBtn(sA.id).click(); await pause(320)
        const nowParams = await idsOf('params')
        const pA2 = nowParams.find((x) => x !== pA && x !== pB)
        assert.ok(pA2, 'A params reopened as a new owned instance')
        assert.equal(await panel(pA2).locator('[data-binding]').inputValue(), sA.id, 'reopened A params still bound to A')
        await shot('final')
        m = await measure()
        let finalGeometry = await geometry()
        if (compact) finalGeometry = { tabs: m.tabs, groups: m.groups }
        fs.writeFileSync(path.join(out, tag + '.json'), JSON.stringify({
          tag, native: NATIVE, appZoom: APP_ZOOM, requested: { W: W, H: H, DPR: DPR }, measured: m, compact, initial, final: finalGeometry,
          requests: { A: A.requests.map((r) => r.body), B: B.requests.map((r) => r.body) },
        }, null, 2))
        assert.deepEqual(errors, [])
        console.log('PASS', tag, '- compact=' + compact + ', CSP ' + (compact ? 'tab groups' : '6 columns'), 'all visible/hit, requests isolated')
      } catch (e) {
        try { await p.screenshot({ path: path.join(out, tag + '-error.png'), animations: 'disabled' }) } catch {}
        try { console.log('DEBUG', JSON.stringify(await p.evaluate(() => ({ hidden: document.getElementById('layer').hidden, layerText: document.getElementById('layer').innerText?.slice(0, 300), active: document.activeElement?.tagName + '.' + document.activeElement?.className, scale: JSON.parse(localStorage.getItem('ModuHelm-desktop-02') || '{}').scale, innerWidth, innerHeight, dpr: devicePixelRatio, docZoom: getComputedStyle(document.documentElement).zoom, viewsBox: [...document.querySelectorAll('[data-a="views"]')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] }), presets: [...document.querySelectorAll('[data-a="preset:1"]')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, getComputedStyle(b).visibility, getComputedStyle(b).display] }) })))) } catch (e2) { console.log('DBGERR', e2.message) }
        throw e
      } finally { await browser.close() }
    }, NATIVE ? '--background' : '--serve')
  } finally { A.server.close(); B.server.close() }
})().catch((e) => { console.error(e); process.exit(1) })

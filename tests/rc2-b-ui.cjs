// RC2 B UI: managed voice topbar/card/runtime load/cancel/unload, plus settings engine removal
// with delayed/stale state snapshots. Fake voice modules only.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { chromium } = require('playwright'); const { start } = require('./helper.cjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-rc2bui-')), STATE = path.join(ROOT, 'state'); fs.mkdirSync(STATE, { recursive: true })
const ART = path.resolve('artifacts/v0.2.3/rc2'); fs.mkdirSync(ART, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const studio = path.join(ROOT, 'studio'); fs.mkdirSync(path.join(studio, 'app'), { recursive: true }); fs.mkdirSync(path.join(studio, 'models', 'VoxCPM2'), { recursive: true })
for (const f of ['worker_tts.py', 'worker_asr.py', 'qwen_asr.py', 'torch.py']) if (fs.existsSync(path.resolve('tests/fixtures/voice', f))) fs.copyFileSync(path.resolve('tests/fixtures/voice', f), path.join(studio, 'app', f))
let py = 'python'; try { py = cp.execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim() } catch {}
process.env.FAKE_VOICE_DIR = STATE
;(async () => { let browser, server; try { await start(async ({ base, token, call }) => {
  const e = (await call('/api/engines', { name: 'UI Vox', adapter: 'voxcpm', path: studio, python: py })).engine
  const m = await call('/api/models', { name: 'UI 配音测试', kind: 'tts', path: path.join(studio, 'models', 'VoxCPM2'), engineId: e.id, need: 0 })
  const spare = (await call('/api/engines', { name: '可移除备用引擎', adapter: 'voxcpm', path: studio, python: py })).engine
  fs.writeFileSync(path.join(STATE, 'init_delay'), '1.2')
  browser = await chromium.launch({ headless: true }); const page = await browser.newPage({ viewport: { width: 1500, height: 940 } }); page.setDefaultTimeout(8000)
  const errors = []; page.on('pageerror', (err) => { errors.push(String(err)); console.error(err) })
  const act = (a) => page.locator('[data-a="' + a + '"]:visible').first().click()
  const state = () => call('/api/state'), wait = async (pred, label, ms = 9000) => { const t = Date.now(); let st; while (Date.now() - t < ms) { st = await state(); if (pred(st)) return st; await pause(120) } throw Error('wait failed ' + label) }
  await page.goto(base + '/#' + token); await page.waitForSelector('.module.session'); await pause(400)
  // create a voice session and bind the TTS model
  await act('newpane'); await act('newmode:1'); await pause(500)
  const sess = page.locator('.module.session').last(); const mbtn = sess.locator('.modelbtn'); await mbtn.waitFor()
  await mbtn.click(); await page.locator('#layer:not([hidden]) .choice').filter({ hasText: 'UI 配音测试' }).first().click(); await pause(400)
  const loadBtn = sess.locator('.paneltools [data-a^="voiceLoad:"]'); await loadBtn.waitFor({ timeout: 4000 }); await page.screenshot({ path: path.join(ART, 'b1-session-voice-load.png') })
  // topbar voice load shows cancel while initializing, cancel releases job/process
  await loadBtn.click(); const cancel = sess.locator('.paneltools [data-a^="cancelJob:"]'); await cancel.waitFor({ timeout: 2500 }); await page.screenshot({ path: path.join(ART, 'b1-session-voice-loading-cancel.png') })
  await cancel.click(); await wait((s) => !s.models.find((x) => x.id === m.id).managed, 'cancel voice load'); await loadBtn.waitFor({ timeout: 4000 })
  fs.writeFileSync(path.join(STATE, 'init_delay'), '0.05'); await loadBtn.click(); await wait((s) => s.models.find((x) => x.id === m.id).managed, 'voice loaded via topbar')
  const off = sess.locator('.paneltools [data-a^="off:"]'); await off.waitFor({ timeout: 5000 }); assert.ok(await sess.locator('.paneltools [data-a="right"]').count() >= 1); assert.ok(!(await page.locator('body').innerText()).includes('结束后释放'))
  await page.screenshot({ path: path.join(ART, 'b1-session-voice-loaded-unload.png') })
  // runtime popup rows expose direct unload; clicking unloads all slots of this model
  await act('loaded'); const runtime = page.locator('#layer:not([hidden])'); const row = runtime.locator('.runtime .item[data-model]').filter({ hasText: 'UI 配音测试' }); await row.waitFor()
  assert.ok(await row.locator('[data-a^="off:"]').count() >= 1); await page.screenshot({ path: path.join(ART, 'b1-runtime-row-unload.png') })
  await row.locator('[data-a^="off:"]').first().click(); await wait((s) => !s.models.find((x) => x.id === m.id).managed, 'runtime direct unload'); await page.keyboard.press('Escape'); await pause(200)
  // dock card provides the same load/cancel/unload + separate params; no direct voiceUnload handler
  await act('tool:dock'); const dock = page.locator('[data-win="dock"]'); await dock.waitFor(); const card = dock.locator('.modelCard').filter({ hasText: 'UI 配音测试' }); await card.waitFor()
  assert.ok(await card.locator('[data-a="right"]').count() === 1, 'separate params button'); assert.ok(await card.locator('[data-a^="voiceLoad:"]').count() === 1, 'voice load button in dock card'); assert.equal(await card.locator('[data-a^="voiceUnload:"]').count(), 0, 'old direct voice unload removed')
  await card.locator('[data-a^="voiceLoad:"]').waitFor({ timeout: 4000 })
  fs.writeFileSync(path.join(STATE, 'init_delay'), '1.0'); await card.locator('[data-a^="voiceLoad:"]').click(); await card.locator('[data-a^="cancelJob:"]').waitFor({ timeout: 2500 }); await card.locator('[data-a^="cancelJob:"]').click()
  await wait((s) => !s.models.find((x) => x.id === m.id).managed, 'dock cancel'); await pause(250); fs.writeFileSync(path.join(STATE, 'init_delay'), '0.35'); await card.locator('[data-a^="voiceLoad:"]').click(); await wait((s) => s.models.find((x) => x.id === m.id).managed, 'dock load')
  await card.locator('[data-a^="off:"]').waitFor({ timeout: 4000 }); await page.screenshot({ path: path.join(ART, 'b1-dock-voice-online.png') })
  // settings engine removal: delayed API shows pending and blocks duplicates; stale in-flight state must not re-add
  await act('tool:settings'); const settings = page.locator('[data-win="settings"]'); await settings.waitFor(); await pause(700)
  const engCard = settings.locator('.status').filter({ hasText: '可移除备用引擎' }); await engCard.waitFor();
  let stateReqs = 0, forgetReqs = 0, delayState = false
  await page.route('**/api/state*', async (route) => { stateReqs++; const resp = await route.fetch(); if (delayState) await pause(1300); await route.fulfill({ response: resp }) })
  await page.route('**/api/engines/forget', async (route) => { forgetReqs++; await pause(450); await route.continue() })
  delayState = true; const beforeReqs = stateReqs; for (let i = 0; i < 40 && stateReqs === beforeReqs; i++) await pause(100)
  const tClick = Date.now(); const removeBtn = engCard.getByRole('button', { name: '移除登记' }); await removeBtn.click(); await pause(120)
  const pendingBtn = settings.getByRole('button', { name: '正在移除…' }); assert(await pendingBtn.count() === 1, 'pending label shown'); assert.equal(await pendingBtn.isDisabled(), true, 'pending button disabled')
  const t0 = Date.now(); await engCard.waitFor({ state: 'detached', timeout: 1400 }); const hideMs = Date.now() - t0
  await pause(1500); assert.equal(await settings.locator('.status').filter({ hasText: '可移除备用引擎' }).count(), 0, 'stale snapshot must not re-add removed engine'); assert.equal(forgetReqs, 1, 'duplicate submit blocked')
  const st = await state(); assert(!st.engines.some((x) => x.id === spare.id), 'server removed engine'); await page.screenshot({ path: path.join(ART, 'b3-engine-removed-stale-safe.png') })
  console.log('ALL PASS rc2-b-ui (topbar voice load/cancel/unload, runtime row unload, dock voice actions, settings pending + stale state safe, hide ' + hideMs + 'ms, click ' + (Date.now() - tClick) + 'ms)'); assert.deepEqual(errors, [])
}) } finally { if (browser) await browser.close().catch(() => {}); try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} } })().catch((e) => { console.error('FAILED', e); process.exit(1) })

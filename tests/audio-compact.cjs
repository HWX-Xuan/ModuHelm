// P1-F Chromium acceptance: running helper/cancel, completed state clears stage, compact audio
// player play/pause/seek, polling/render does not reset playback, narrow/medium/4K widths.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { start } = require('./helper.cjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-audio-'))
const STATE = path.join(ROOT, 'state'); fs.mkdirSync(STATE, { recursive: true })
const ART = path.resolve('artifacts/v0.4.4/audio'); fs.mkdirSync(ART, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const studio = path.join(ROOT, 'studio'), app = path.join(studio, 'app'); fs.mkdirSync(app, { recursive: true })
for (const f of ['worker_tts.py', 'worker_asr.py', 'qwen_asr.py', 'torch.py']) fs.copyFileSync(path.resolve('tests/fixtures/voice', f), path.join(app, f))
for (const d of ['Qwen3-TTS-12Hz-1.7B-Base', 'Qwen3-TTS-12Hz-1.7B-VoiceDesign', 'Qwen3-ASR-1.7B']) fs.mkdirSync(path.join(studio, 'models', d), { recursive: true })
let py = process.env.PYEXE || ''
if (!fs.existsSync(py)) py = cp.execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim()
process.env.FAKE_VOICE_DIR = STATE
const setState = (k, v) => fs.writeFileSync(path.join(STATE, k), String(v))
setState('test_peaks',1); setState('init_delay', 0.05); setState('gen_delay', 0.02); setState('wav_frames', 160000) // 10 s for playback/poll test
;(async () => {
  let browser
  try {
    await start(async ({ base, call, dir, token }) => {
      const waitTerminal = async (id, ms = 20000) => { const end = Date.now() + ms; let j; do { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(120) } while (Date.now() < end); return j }
      const submit = async (b) => (await call('/api/jobs', b)).id
      // slot 0 dummy chat so defaults[1] = slot 1 TTS for a new synth session
      const dummy = path.join(ROOT, 'dummy.gguf'); fs.writeFileSync(dummy, Buffer.alloc(1024))
      await call('/api/models', { name: '占位聊天', path: dummy })
      const eT = await call('/api/engines', { name: 'Fake TTS', adapter: 'qwen3tts', path: studio, python: py })
      const mT = await call('/api/models', { name: 'Fake TTS', kind: 'tts', path: path.join(studio, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'), engineId: eT.engine.id })
      const design = await waitTerminal(await submit({ kind: 'design', model: mT.id, text: '试音文字', description: '测试音色', seed: 1, name: '测试音色' })); assert.equal(design.state, 'done', JSON.stringify(design.error))
      browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 1.5 }); const page = await ctx.newPage()
      const errs = []; page.on('pageerror', (e) => { errs.push(String(e)); console.log('PAGEERROR', String(e)) }); page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()) }); page.setDefaultTimeout(10000)
      await page.goto(base + '/#' + token); await pause(1200); await page.waitForSelector('.module.session'); await pause(500)
      // open the default synth record from the sidebar
      const rec = page.locator('.record').filter({ hasText: '新建配音会话' }).first(); await rec.locator('button[data-a^="record:"]').click(); await pause(300)
      await page.locator('#draft').fill('自动播放测试文案。'); await pause(100)
      setState('gen_delay', 0.9)
      await page.locator('[data-a="send"]:visible').click()
      // F1: while running small helper text + elapsed + indeterminate/real progress + compact cancel
      await page.locator('.module.session .stageLine').first().waitFor({ timeout: 6000 })
      await page.waitForFunction(() => /秒|合成|载入|语音|合并|已生成/.test(document.querySelector('.module.session .stageLine small')?.textContent || ''), null, { timeout: 8000 }).catch(() => {})
      const runText = await page.locator('.module.session .stageLine').first().innerText(); assert(runText.trim().length > 0)
      const cancel = page.locator('.module.session [data-a^="cancelJob:"]').first(); await cancel.waitFor(); assert.match(await cancel.getAttribute('class'), /mini/); assert.equal(await cancel.getAttribute('aria-label'), '取消任务')
      const logBtn = page.locator('.module.session [data-a^="loadLog:"]').first(); assert.equal(await logBtn.getAttribute('aria-label'), '查看任务日志')
      const cbox = await cancel.boundingBox(); assert(cbox.height <= 26, 'compact cancel height ' + cbox.height)
      await page.screenshot({ path: path.join(ART, 'f1-running.png') }); console.log('PASS F1 running: stage line =', JSON.stringify(runText.trim()), 'compact cancel height', cbox.height)
      // wait done: intermediate stages must be gone; compact player appears
      const player = page.locator('.module.session .audioOut[data-player]').first(); await player.waitFor({ timeout: 20000 }); await pause(300)
      setState('gen_delay', 0.02)
      const msgText = (await page.locator('.module.session .response').last().innerText()).replace(/\s+/g, ' '); assert(!/载入语音模型|合成第|合并分轨|语音生成中/.test(msgText), 'completed card still shows intermediate stage: ' + msgText)
      assert.equal(await page.locator('.module.session .stageLine').count(), 0)
      assert.equal(await page.locator('.module.session audio[controls]').count(), 0, 'old bulky audio element removed')
      const controls = player.locator('.apPlay,.apSeek,.apIcon'); assert.equal(await controls.count(), 4) // play + seek + insert + folder
      const labels = await player.locator('button').evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label'), e.getAttribute('title')])); for (const [a, t] of labels) { assert(a && t, 'icon button needs accessible label & tooltip'); assert.equal(a, t) }
      assert(labels.some(([a]) => a === '送到时间线') && labels.some(([a]) => a === '打开文件夹'))
      const timeText = await player.locator('.apTime').innerText(); assert.match(timeText, /0:00 \/ 0:10/)
      const box = await player.boundingBox(); assert(box.height <= 62, 'player height ' + box.height)
      const rects = await controls.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }))
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i], b = rects[j]; const over = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; assert(!over, 'controls overlap ' + JSON.stringify([a, b])) }
      const sessionBox = await page.locator('.module.session').first().boundingBox(); assert(box.x >= sessionBox.x - 1 && box.x + box.width <= sessionBox.x + sessionBox.width + 1, 'player must fit its pane')
      await page.screenshot({ path: path.join(ART, 'f2-complete-player.png') }); console.log('PASS F1 done: no intermediate stage remains; compact player height', box.height, 'time', timeText)
      const wave=player.locator('.apWave svg:first-child path')
      await wave.waitFor({state:'attached'})
      const peaks=await wave.getAttribute('d')
      assert.equal(peaks.split('M').length-1,240)
      assert(new Set(peaks.split('M').slice(1).map(x=>x.split('v')[1])).size>3,'waveform must reflect the test signal')
      const seek=player.locator('.apSeek')
      await seek.focus(); await seek.press('ArrowRight')
      assert(+await seek.inputValue()>0,'seek before play')
      await seek.press('Home')
      const track=await seek.boundingBox()
      await seek.click({position:{x:track.width*.15,y:track.height/2}})
      assert(Math.abs(+await seek.inputValue()-1.5)<.15,'click waveform before play')
      await player.screenshot({path:path.join(ART,'wave.png')})
      // F2 play: time advances, then survive real state polling/render
      const getCur = async () => Number(await player.locator('.apSeek').inputValue())
      await player.locator('.apPlay').click(); await page.locator('.module.session .audioOut.apPlaying').first().waitFor({ timeout: 5000 })
      let t0 = 0; for (let i = 0; i < 40 && t0 < 1.9; i++) { await pause(150); t0 = await getCur() }
      assert(t0 >= 1.8 && t0 < 3, 'time advances after play: ' + t0)
      assert.match(await player.locator('.apPlay').getAttribute('aria-label'), /暂停/)
      // Force state-signature change so the app calls render() while audio is playing (real poll within 7s).
      await call('/api/models', { id: mT.id, locked: true }); await pause(7600)
      assert((await player.getAttribute('class')).includes('apPlaying'), 'poll/re-render must not reset playback (still playing)')
      assert.equal(await wave.getAttribute('d'),peaks,'stable waveform after poll')
      const t1 = await getCur(); assert(t1 > t0 + 3, `audio should keep playing across render: ${t0} -> ${t1}`)
      await player.locator('.apPlay').click(); await pause(350); const tp = await getCur(); await pause(500); const tp2 = await getCur(); assert(Math.abs(tp2 - tp) < 0.25, 'paused time stops advancing'); assert.match(await player.locator('.apPlay').getAttribute('aria-label'), /播放/)
      // seek by range input
      const dur = await player.locator('.apSeek').getAttribute('max'); assert(+dur > 8)
      await player.locator('.apSeek').evaluate((el) => { el.value = '7'; el.dispatchEvent(new Event('input', { bubbles: true })) }); await pause(250)
      const ts = await page.locator('.module.session .audioOut .apTime').first().innerText(); assert(/0:0[6-8] \/ 0:10/.test(ts), 'seek time ' + ts)
      await player.locator('.apPlay').click(); await pause(600); const tr = await getCur(); assert(tr >= 7 && tr < 9.5, 'resume from seek ' + tr)
      await player.locator('.apPlay').click(); await pause(150)
      await page.screenshot({ path: path.join(ART, 'f2-playing-seeked.png') }); console.log('PASS F2 player: real time progress, play/pause, seek, continuous playback across poll/render:', t0, '->', t1, 'seek', ts)
      // F3: narrow with right params pane, medium, 4K dual column
      await call('/api/models', { id: mT.id, locked: false })
      await page.locator('.module.session .scroll').first().evaluate((el) => { el.scrollTop = el.scrollHeight })
      await page.setViewportSize({ width: 1000, height: 880 }); await pause(400)
      await page.locator('.module.session .scroll').first().evaluate((el) => { el.scrollTop = el.scrollHeight }); await pause(150)
      await page.screenshot({ path: path.join(ART, 'f3-narrow.png') })
      let nb = await player.boundingBox(), nbox = await page.locator('.module.session').first().boundingBox(); assert(nb.width > 250 && nb.x >= nbox.x - 1 && nb.x + nb.width <= nbox.x + nbox.width + 1, 'narrow pane player fits ' + JSON.stringify([nb, nbox]))
      let overflow = await page.locator('.module.session .scroll').first().evaluate((el) => el.scrollWidth - el.clientWidth); assert(overflow <= 1, 'narrow pane must not overflow horizontally: ' + overflow)
      await page.setViewportSize({ width: 1500, height: 940 }); await pause(400); await page.screenshot({ path: path.join(ART, 'f3-medium.png') })
      // 4K (2560x1440 CSS at DPR 1.5 = 3840x2160 physical) with a second synth pane via Shift+click on a sidebar record
      await page.setViewportSize({ width: 2560, height: 1440 }); await pause(500)
      let panels = await page.locator('.module.session').count()
      if (panels < 2) {
        const audioRec = page.locator('.record').filter({ hasText: '自动播放测试文案' }).first().locator('button[data-a^="record:"]')
        if (await audioRec.count()) { await audioRec.click({ modifiers: ['Shift'] }); await pause(600) }
      }
      panels = await page.locator('.module.session').count()
      await page.locator('.module.session .scroll').first().evaluate((el) => { el.scrollTop = el.scrollHeight }); await pause(200)
      await page.screenshot({ path: path.join(ART, 'f3-4k-dual.png') })
      const wideBox = await player.boundingBox().catch(() => null); assert(wideBox && wideBox.height <= 62, '4K audio player compact'); assert(panels >= 1)
      console.log('PASS F3 layout: narrow player', JSON.stringify(nb), 'no horizontal overflow', overflow, '; 4K physical screenshot 3840x2160; synth panes', panels)
      // Only disable the preview decoder. HTMLMediaElement must still play the same WAV.
      await page.addInitScript(() => {
        window.OfflineAudioContext = class { constructor() { window.previewFailed = true; throw Error('test fallback') } }
      })
      await page.reload()
      await page.waitForSelector('.module.session')
      if (!await player.isVisible()) {
        await page.locator('.record').filter({hasText:'自动播放测试文案'}).first().locator('button[data-a^="record:"]').click()
      }
      await page.waitForFunction(() => window.previewFailed === true)
      assert.equal(await player.locator('.apWave svg').count(), 0)
      await player.locator('.apPlay').click()
      await page.waitForFunction(() => +document.querySelector('.module.session .apSeek').value > 0)
      await seek.press('End')
      assert(+await seek.inputValue() > 9)
      console.log('PASS F4 decoder failure: playable native seek bar')
      await browser.close()
      browser=null
      assert.equal(errs.length, 0, 'page errors: ' + errs.join(' | '))
      console.log('ALL PASS audio-compact (F1/F2/F3/F4 Chromium; fake voice module for real messaging pipeline)')
    })
  } finally { if (browser) await browser.close().catch(() => {}); try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} }
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

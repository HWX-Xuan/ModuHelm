// P1-E acceptance: real ModuHelm voice_worker.py + voice.rs, with fake installed worker modules
// that mimic the real file protocol (in-process loader counters / PIDs are real).
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { start } = require('./helper.cjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-voice-'))
const STATE = path.join(ROOT, 'state'); fs.mkdirSync(STATE, { recursive: true })
const ART = path.resolve('artifacts/v0.2.3/voice'); fs.mkdirSync(ART, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const w = (p, data = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p }
const studio = path.join(ROOT, 'studio'); const app = path.join(studio, 'app'); fs.mkdirSync(app, { recursive: true })
for (const f of ['worker_tts.py', 'worker_asr.py', 'qwen_asr.py', 'torch.py']) fs.copyFileSync(path.resolve('tests/fixtures/voice', f), path.join(app, f))
for (const d of ['VoxCPM2', 'Qwen3-TTS-12Hz-1.7B-Base', 'Qwen3-TTS-12Hz-1.7B-VoiceDesign', 'Qwen3-ASR-1.7B']) fs.mkdirSync(path.join(studio, 'models', d), { recursive: true })
let py = process.env.PYEXE || 'python'
if (!fs.existsSync(py)) py = cp.execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim()
process.env.FAKE_VOICE_DIR = STATE
const initLog = () => { try { return fs.readFileSync(path.join(STATE, 'init.log'), 'utf8').trim().split(/\r?\n/).filter(Boolean) } catch { return [] } }
const initCount = (token) => initLog().filter((l) => new RegExp(' (qwen-(synth|design)|asr)$').test(l) && l.includes(' ' + token)).length
const setInitDelay = (s) => fs.writeFileSync(path.join(STATE, 'init_delay'), String(s))
const setGenDelay = (s) => fs.writeFileSync(path.join(STATE, 'gen_delay'), String(s))
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const waitPidGone = async (pid, ms = 5000) => { for (let t = 0; t < ms; t += 100) { if (!alive(pid)) return true; await pause(100) } return !alive(pid) }
const wavFile = (p, seconds = 1) => {
  const sr = 16000, n = sr * seconds, b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); return p
}
;(async () => {
  let exited = false
  try {
    await start(async ({ base, call, dir }) => {
      const state = () => call('/api/state')
      const waitTerminal = async (id, ms = 15000) => { const end = Date.now() + ms; let j; do { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(120) } while (Date.now() < end); return j }
      const submit = async (body) => (await call('/api/jobs', body)).id
      const runJob = async (body, ms = 15000) => { const id = await submit(body); const j = await waitTerminal(id, ms); assert.equal(j.state, 'done', JSON.stringify(j.error || j)); return j }
      const waitState = async (fn, label, ms = 8000) => { const end = Date.now() + ms; let s; do { s = await state(); if (fn(s)) return s; await pause(120) } while (Date.now() < end); throw Error('state timeout: ' + label) }
      const voiceOf = (s, id) => s.models.find((m) => m.id === id).voice
      const inst = (s, id, kind) => (voiceOf(s, id).instances || []).find((i) => i.kind === kind)
      // ---- setup: fake qwen3tts/qwen3asr engines and models ----
      const eT = await call('/api/engines', { name: 'Fake Qwen3-TTS', adapter: 'qwen3tts', path: studio, python: py })
      const eA = await call('/api/engines', { name: 'Fake Qwen3-ASR', adapter: 'qwen3asr', path: studio, python: py })
      const mT = await call('/api/models', { name: 'Fake Qwen TTS', kind: 'tts', path: path.join(studio, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'), engineId: eT.engine.id })
      const mA = await call('/api/models', { name: 'Fake Qwen ASR', kind: 'asr', path: path.join(studio, 'models', 'Qwen3-ASR-1.7B'), engineId: eA.engine.id })
      let s = await state(); assert.equal(voiceOf(s, mT.id).supported, true); assert.equal(voiceOf(s, mT.id).mode, 'resident'); assert.equal(voiceOf(s, mT.id).policy, 'auto')
      // ---- E1 TTS: create a real voice record via design (simulated weights), explicit load, two synth jobs ----
      setInitDelay(0.15); setGenDelay(0.02)
      const design = await runJob({ kind: 'design', model: mT.id, text: '试音文字', description: '测试音色', seed: 123, name: '测试音色' })
      assert(design.result.files.includes('voice.wav')); const voiceId = design.id
      const loadT = await runJob({ kind: 'load', model: mT.id })
      assert.equal(loadT.result.ready, true); assert.equal(loadT.result.voice.state, 'ready'); assert(loadT.result.voice.pid > 0)
      s = await state(); let st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'ready'); assert.equal(st.initCount, 1); assert.equal(st.initMs > 0, true); const pidT = st.pid
      const cSynth = initLog().filter((l) => l.endsWith(' qwen-synth')).length
      const t1 = Date.now(); const s1 = await runJob({ kind: 'synth', model: mT.id, text: '这是第一段合成文本。', voice: voiceId, format: 'wav', gap: 100, title: '语音一' }); const t1done = Date.now()
      await pause(150)
      s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.pid, pidT); assert(st.requestIds.includes(s1.id)); assert.equal(st.initCount, 1)
      const t2 = Date.now(); const s2 = await runJob({ kind: 'synth', model: mT.id, text: '这是第二段合成文本。', voice: voiceId, format: 'wav', gap: 100, title: '语音二' }); const t2done = Date.now()
      await pause(150)
      s = await state(); st = inst(s, mT.id, 'synth')
      assert.equal(st.pid, pidT, 'second synth must reuse same worker PID'); assert.equal(st.initCount, 1, 'real loader must only run once for same model'); assert(st.requestIds.includes(s1.id) && st.requestIds.includes(s2.id), 'state exposes both request IDs')
      assert.equal(initLog().filter((l) => l.endsWith(' qwen-synth')).length, cSynth, 'loader init count unchanged'); assert.equal(initCount('qwen-synth'), 1)
      assert(s1.result.files.includes('speech.wav') && s1.result.files.includes('mix.wav')); assert(s1.result.duration_s > 0 && s2.result.duration_s > 0)
      const out = { engine: 'qwen3tts', fakeModules: true, pid: pidT, initCount: st.initCount, requestIds: [s1.id, s2.id], firstWallMs: t1done - t1, secondWallMs: t2done - t2, s1Wall: s1.result.wall_s, s2Wall: s2.result.wall_s, initLog: initLog() }
      fs.writeFileSync(path.join(ART, 'e1-tts-reuse.json'), JSON.stringify(out, null, 2)); console.log('PASS E1 TTS(sim): two synth', s1.result.duration_s, s2.result.duration_s, 'same pid', pidT, 'initCount', st.initCount, 'ms', out.firstWallMs, out.secondWallMs)
      // ---- E1 ASR: explicit load + two transcriptions, same PID, initCount one ----
      const loadA = await runJob({ kind: 'load', model: mA.id }); assert.equal(loadA.result.ready, true)
      s = await state(); let sa = inst(s, mA.id, 'asr'); assert.equal(sa.state, 'ready'); const pidA = sa.pid; assert(pidA > 0 && pidA !== pidT)
      const wav = wavFile(path.join(ROOT, 'input', 'speech.wav'), 1)
      const a1 = await runJob({ kind: 'asr', model: mA.id, file: wav, language: 'Chinese', title: '转写一' }, 20000)
      const a2 = await runJob({ kind: 'asr', model: mA.id, file: wav, language: 'Chinese', title: '转写二' }, 20000)
      await pause(150); s = await state(); sa = inst(s, mA.id, 'asr')
      assert.equal(sa.pid, pidA); assert.equal(sa.initCount, 1); assert.equal(initLog().filter((l) => l.endsWith(' asr')).length, 1); assert(sa.requestIds.includes(a1.id) && sa.requestIds.includes(a2.id))
      assert.match(a1.result.text, /测试转写/); assert(a1.result.files.includes('transcript.txt') && a1.result.files.includes('captions.srt'))
      fs.writeFileSync(path.join(ART, 'e1-asr-reuse.json'), JSON.stringify({ engine: 'qwen3asr', fakeModules: true, pid: pidA, initCount: sa.initCount, requestIds: [a1.id, a2.id], s1Wall: a1.result.wall_s, s2Wall: a2.result.wall_s, initLog: initLog() }, null, 2)); console.log('PASS E1 ASR(sim): two transcriptions same pid', pidA, 'initCount', sa.initCount)
      // ---- E2 short startup timeout: real loader stalls > timeout; job fails and worker is released ----
      await call('/api/unload', { id: mT.id }); await pause(200); s = await state(); assert.equal(voiceOf(s, mT.id).online, false)
      setInitDelay(1.2)
      const toId = await submit({ kind: 'load', model: mT.id, timeout_s: 0.3 }); const toJ = await waitTerminal(toId, 8000)
      assert.equal(toJ.state, 'failed'); assert.match(toJ.error.message, /超时|语音/); s = await state(); let stx = inst(s, mT.id, 'synth'); assert.equal(stx.state, 'crashed'); assert.equal(stx.pid, null); assert.match(stx.error, /超时/); assert.equal(voiceOf(s, mT.id).online, false)
      console.log('PASS E2 short timeout:', toJ.error.message.slice(0, 80)); setInitDelay(0.05)
      // ---- E2 idle release + reuse resets timer (per-model idle, global 0.03 min = 1.8s) ----
      await call('/api/settings', { voiceIdleMinutes: 0.03, voicePolicy: 'auto' }); await call('/api/models', { id: mT.id, voicePolicy: 'idle', locked: false })
      const sA = await runJob({ kind: 'synth', model: mT.id, text: '空闲计时一。', voice: voiceId, format: 'wav', gap: 50 }); await pause(150)
      s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'idle'); const pid1 = st.pid; assert(pid1 > 0); const initAfterA = st.initCount
      await pause(500) // well inside 1.8s idle window
      const sB = await runJob({ kind: 'synth', model: mT.id, text: '空闲计时二。', voice: voiceId, format: 'wav', gap: 50 }); await pause(100)
      s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.pid, pid1, 'reuse before idle deadline keeps worker'); assert.equal(st.initCount, initAfterA); assert(st.requestIds.includes(sB.id))
      await pause(2600); s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'released', 'idle timer releases worker after 1.8s'); assert.equal(st.pid, null); assert(await waitPidGone(pid1, 3000), 'released worker process exited')
      const sC = await runJob({ kind: 'synth', model: mT.id, text: '空闲释放后重新载入。', voice: voiceId, format: 'wav', gap: 50 }); await pause(100)
      s = await state(); st = inst(s, mT.id, 'synth'); assert(st.pid !== pid1 && st.initCount === initAfterA + 1, 'released worker is really gone; next request reloads'); const pid2 = st.pid
      console.log('PASS E2 idle: reuse resets idle timer; released pid', pid1, 'reload pid', pid2, 'initCount', st.initCount)
      // ---- E2 lock prevents automatic idle release; unlock resumes timer ----
      await call('/api/models', { id: mT.id, locked: true }); await pause(2600); s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'idle'); assert.equal(st.pid, pid2, 'locked model must stay resident')
      await call('/api/models', { id: mT.id, locked: false }); await waitState((x) => inst(x, mT.id, 'synth').state === 'released', 'unlocked idle release', 5000); assert(await waitPidGone(pid2, 3000))
      console.log('PASS E2 lock: locked model not auto-unloaded; unlock releases after idle')
      // ---- E2 manual unload ----
      await call('/api/models', { id: mT.id, voicePolicy: 'auto' }); await call('/api/settings', { voiceIdleMinutes: 5 })
      const loadT2 = await runJob({ kind: 'load', model: mT.id }); const pid3 = loadT2.result.voice.pid; assert(pid3 > 0)
      await call('/api/unload', { id: mT.id }); await pause(250); s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'released'); assert.equal(st.pid, null); assert.equal(voiceOf(s, mT.id).online, false); assert(await waitPidGone(pid3, 3000))
      console.log('PASS E2 manual unload releases worker', pid3)
      // ---- E2 cancel: queued cancel doesn't affect running; cancelling a running task doesn't kill shared worker ----
      setGenDelay(0.7)
      const loadT3 = await runJob({ kind: 'load', model: mT.id }); const pid4 = loadT3.result.voice.pid; s = await state(); const init4 = inst(s, mT.id, 'synth').initCount
      const j1 = await submit({ kind: 'synth', model: mT.id, text: '先运行的请求。', voice: voiceId, format: 'wav', gap: 50 })
      const j2 = await submit({ kind: 'synth', model: mT.id, text: '排队后被取消的请求。', voice: voiceId, format: 'wav', gap: 50 })
      await pause(250); await call('/api/jobs/' + j2 + '/cancel', {}); const j2t = await waitTerminal(j2, 5000); assert.equal(j2t.state, 'cancelled')
      const j1t = await waitTerminal(j1, 12000); assert.equal(j1t.state, 'done'); s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.pid, pid4); assert.equal(st.initCount, init4)
      setGenDelay(1.6)
      const j3 = await submit({ kind: 'synth', model: mT.id, text: '正在运行被取消的请求。', voice: voiceId, format: 'wav', gap: 50 })
      await waitState((x) => inst(x, mT.id, 'synth').state === 'running' && inst(x, mT.id, 'synth').currentJob === j3, 'j3 running', 5000)
      await call('/api/jobs/' + j3 + '/cancel', {}); const j3t = await waitTerminal(j3, 5000); assert.equal(j3t.state, 'cancelled')
      setGenDelay(0.05)
      const j4 = await runJob({ kind: 'synth', model: mT.id, text: '取消后仍复用同一工作进程。', voice: voiceId, format: 'wav', gap: 50 }, 12000); s = await state(); st = inst(s, mT.id, 'synth')
      assert.equal(st.pid, pid4, 'cancelling one task must not kill the shared voice worker'); assert.equal(st.initCount, init4); assert(st.requestIds.includes(j4.id))
      console.log('PASS E2 cancel: queued cancel and running cancel preserve worker pid/initCount for other requests')
      // ---- E3 crash recovery: process dies while idle/busy -> state crashed -> next request transparently reloads ----
      const initBeforeCrash = st.initCount
      fs.writeFileSync(path.join(STATE, 'crash_next'), '1')
      const c1 = await waitTerminal(await submit({ kind: 'synth', model: mT.id, text: '触发崩溃。', voice: voiceId, format: 'wav', gap: 50 }), 8000)
      assert.equal(c1.state, 'failed'); s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'crashed'); assert.equal(st.pid, null); assert.match(st.error, /异常退出|FAKE_CRASH/)
      const afterCrash = await runJob({ kind: 'synth', model: mT.id, text: '崩溃恢复后成功。', voice: voiceId, format: 'wav', gap: 50 }, 12000); await pause(100)
      s = await state(); st = inst(s, mT.id, 'synth'); assert.equal(st.state, 'idle'); assert(st.pid > 0 && st.pid !== pid4); assert.equal(st.initCount, initBeforeCrash + 1); assert(st.requestIds.includes(afterCrash.id))
      fs.writeFileSync(path.join(ART, 'e3-crash-recovery.json'), JSON.stringify({ oldPid: pid4, newPid: st.pid, initBeforeCrash, initAfter: st.initCount, crashError: c1.error }, null, 2))
      console.log('PASS E3 crash recovery: crashed state cleared, new pid', st.pid, 'reloaded once')
      // ---- E2 low VRAM admission: voice explicit load goes through scheduler reservation ----
      const mH = await call('/api/models', { name: 'Fake TTS VRAM low', kind: 'tts', path: path.join(studio, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'), engineId: eT.engine.id, need: 99999999 })
      const low = await waitTerminal(await submit({ kind: 'load', model: mH.id }), 8000)
      assert.equal(low.state, 'failed'); assert.equal(low.error.code, 'VRAM_LOW'); s = await state(); assert.equal((voiceOf(s, mH.id).instances || []).length, 0); assert.equal(voiceOf(s, mH.id).online, false)
      console.log('PASS E2 low VRAM: voice load rejected with VRAM_LOW before spawning any worker')
      // ---- E3 exit cleanup: resident voice worker processes are gone after /api/exit ----
      setGenDelay(0.02); const current = inst(await state(), mT.id, 'synth'); const exitPid = current.pid; assert(exitPid > 0)
      await fetch(base + '/api/exit', { method: 'POST', headers: { Authorization: 'Bearer ' + (await fs.promises.readFile(path.join(dir, 'token'), 'utf8')), 'Content-Type': 'application/json' }, body: '{}' })
      assert(await waitPidGone(exitPid, 7000), 'voice worker must exit with ModuHelm'); exited = true
      console.log('PASS E3 exit: voice worker pid', exitPid, 'is gone after /api/exit'); console.log('ALL PASS voice-persist (fake voice modules; real worker protocol, PIDs and init counts)')
    })
  } finally { try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} }
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

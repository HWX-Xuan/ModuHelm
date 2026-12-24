// RC2 A: deterministic resource-admission tests for resident voice workers.
// Uses the real voice_worker.py protocol with fake installed modules and a test-only GPU
// snapshot file; no real weights or GPU work is started here.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { start } = require('./helper.cjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-va-'))
const STATE = path.join(ROOT, 'state'); fs.mkdirSync(STATE, { recursive: true })
const ART = path.resolve('artifacts/v0.2.3/rc2'); fs.mkdirSync(ART, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const copyFixtures = (studio) => { const app = path.join(studio, 'app'); fs.mkdirSync(app, { recursive: true }); for (const f of ['worker_tts.py', 'worker_asr.py', 'qwen_asr.py', 'torch.py']) fs.copyFileSync(path.resolve('tests/fixtures/voice', f), path.join(app, f)); for (const d of ['VoxCPM2', 'Qwen3-TTS-12Hz-1.7B-Base', 'Qwen3-TTS-12Hz-1.7B-VoiceDesign', 'Qwen3-ASR-1.7B']) fs.mkdirSync(path.join(studio, 'models', d), { recursive: true }) }
const studioA = path.join(ROOT, 'studioA'), studioB = path.join(ROOT, 'studioB'); copyFixtures(studioA); copyFixtures(studioB)
let py = process.env.PYEXE || 'python'
if (!fs.existsSync(py)) py = cp.execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim()
process.env.FAKE_VOICE_DIR = STATE
const gpuFile = path.join(STATE, 'gpu.json')
const setGpu = (free, total = 20000) => fs.writeFileSync(gpuFile, JSON.stringify([{ name: 'Test GPU', total, free, usage: 0, temp: 40, power: 30 }]))
setGpu(12000); process.env.MODUHELM_TEST_GPU_FILE = gpuFile
const lines = (p) => { try { return fs.readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean) } catch { return [] } }
const initCount = (name) => lines(path.join(STATE, 'init.log')).filter((l) => l.endsWith(' ' + name)).length
const weightsFor = (name) => lines(path.join(STATE, 'weights.log')).filter((l) => l.split(' ').slice(1, -1).join(' ') === name).map((l) => l.split(' ').slice(-1)[0].split(String.fromCharCode(92)).join('/').toLowerCase())
const wavFile = (p) => { const sr = 8000, n = sr, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); fs.writeFileSync(p, b); return p }
;(async () => {
  try {
    await start(async ({ call }) => {
      const state = () => call('/api/state'), voiceOf = (s, id) => s.models.find((m) => m.id === id).voice
      const waitJob = async (id, ms = 15000) => { const end = Date.now() + ms; let j; do { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(100) } while (Date.now() < end); throw Error('job timeout') }
      const submit = async (b) => (await call('/api/jobs', b)).id
      const run = async (b) => waitJob(await submit(b))
      const expectOk = async (b, label) => { const j = await run(b); assert.equal(j.state, 'done', label + ': ' + JSON.stringify(j.error)); return j }
      const expectLow = async (b, decision, label) => { const j = await run(b); assert.equal(j.state, 'failed', label); assert.equal(j.error.code, 'VRAM_LOW', label + ' ' + JSON.stringify(j.error)); assert.equal(j.error.diagnostics.decision, decision, label); return j }
      const eT = await call('/api/engines', { name: 'TTS A', adapter: 'qwen3tts', path: studioA, python: py })
      const eT2 = await call('/api/engines', { name: 'TTS B', adapter: 'qwen3tts', path: studioB, python: py })
      const eV = await call('/api/engines', { name: 'Vox A', adapter: 'voxcpm', path: studioA, python: py })
      const eS = await call('/api/engines', { name: 'ASR A', adapter: 'qwen3asr', path: studioA, python: py })
      const mT = await call('/api/models', { name: 'TTS A model', kind: 'tts', path: path.join(studioA, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'), engineId: eT.engine.id })
      assert.equal(mT.need, 4250, 'voice directory gets explicit default estimation'); assert.equal(mT.needSource, 'estimated')
      const mV = await call('/api/models', { name: 'Vox model', kind: 'tts', path: path.join(studioA, 'models', 'VoxCPM2'), engineId: eV.engine.id })
      const mS = await call('/api/models', { name: 'ASR model', kind: 'asr', path: path.join(studioA, 'models', 'Qwen3-ASR-1.7B'), engineId: eS.engine.id })
      // A1 TTS: design (different weights) then Base synth cold at 12000 MiB
      const design = await expectOk({ kind: 'design', model: mT.id, text: '试音', description: '测试音色', seed: 1, name: 'RC2 音色' }, 'design')
      const voice = design.id
      assert(weightsFor('qwen-design').at(-1).endsWith('/studioa/models/qwen3-tts-12hz-1.7b-voicedesign'))
      await call('/api/unload', { id: mT.id }); await pause(250)
      setGpu(12000); const s0 = await expectOk({ kind: 'synth', model: mT.id, voice, text: '第一次冷启动。', format: 'wav', gap: 20 }, 'cold synth')
      let st = await state(), v = voiceOf(st, mT.id); const synthInst = (vv) => vv.instances.find((i) => i.kind === 'synth'); const pidT = v.pid; assert(synthInst(v).initCount === 1 && v.state === 'idle', JSON.stringify({ state: v.state, pid: v.pid, initCount: v.initCount, syn: synthInst(v) })); assert(weightsFor('qwen-synth').at(-1).endsWith('/studioa/models/qwen3-tts-12hz-1.7b-base')); assert.equal(s0.admission.decision, 'cold')
      // Low residual: 2500 free (< full 4250, enough default reserve 384 + increment 213).
      setGpu(2500)
      for (let i = 0; i < 3; i++) { const j = await expectOk({ kind: 'synth', model: mT.id, voice, text: '低余量复用 ' + i + '。', format: 'wav', gap: 20 }, 'reuse ' + i); assert.equal(j.admission.decision, 'reuse'); assert.equal(j.admission.incrementMiB, 213); assert.equal(j.admission.fullNeedMiB, 4250); assert.equal(j.admission.reserveMiB, 384); assert.equal(j.admission.pendingMiB, 0, 'cold load reservation was released before next request'); st = await state(); v = voiceOf(st, mT.id); assert.equal(v.pid, pidT); assert.equal(synthInst(v).initCount, 1); assert.equal(initCount('qwen-synth'), 1) }
      st = await state(); v = voiceOf(st, mT.id); assert(v.requestIds.length >= 4, JSON.stringify(v)); assert(synthInst(v).requestIds.length >= 4)
      const loaded = await expectOk({ kind: 'load', model: mT.id, timeout_s: 5 }, 'reuse load'); assert.equal(loaded.admission.decision, 'reuse'); assert.equal(loaded.result.voice.pid, pidT); assert.equal(synthInst((await state()).models.find((m) => m.id === mT.id).voice).initCount, 1, 'repeated load did not re-reserve/reload')
      // A2 extra budget insufficient: free 500 => 500-384=116 < 213, worker must stay untouched.
      setGpu(500); const low = await expectLow({ kind: 'synth', model: mT.id, voice, text: '额外内存不足。', format: 'wav' }, 'reuse', 'reuse low'); assert(low.error.diagnostics.reason.includes('insufficient_increment')); assert.equal(low.error.diagnostics.incrementMiB, 213); assert.equal(low.error.diagnostics.availableMiB, 116); st = await state(); assert.equal(voiceOf(st, mT.id).pid, pidT); assert.equal(synthInst(voiceOf(st, mT.id)).initCount, 1)
      setGpu(2500); await expectOk({ kind: 'synth', model: mT.id, voice, text: '恢复后再复用。', format: 'wav' }, 'reuse restore'); st = await state(); assert.equal(voiceOf(st, mT.id).pid, pidT)
      // A2 different weights (VoiceDesign) are not reused as the resident Base slot: low full budget rejects cold design.
      const designLow = await expectLow({ kind: 'design', model: mT.id, text: '低余量换权重。', description: '测试', seed: 2, name: 'RC2 新音色' }, 'cold', 'design cold low'); assert(designLow.error.diagnostics.reason.includes('not_reusable')); st = await state(); assert.equal(voiceOf(st, mT.id).pid, pidT)
      // A2 queued incremental wait can be cancelled without touching the resident worker or leaking a claim.
      setGpu(500); const qid = await submit({ kind: 'synth', model: mT.id, voice, text: '等待增量预算。', format: 'wav', policy: 'queue' }); await pause(700); let qj = await call('/api/jobs/' + qid); assert.equal(qj.state, 'waiting', JSON.stringify(qj.error)); assert.equal(qj.admission.outcome, 'waiting'); assert(qj.admission.reason.includes('increment_budget_queued')); await call('/api/jobs/' + qid + '/cancel', {}); await pause(400); qj = await call('/api/jobs/' + qid); assert.equal(qj.state, 'cancelled'); st = await state(); assert.equal(voiceOf(st, mT.id).pid, pidT); assert.equal(voiceOf(st, mT.id).initCount, 2); setGpu(2500); const afterWait = await expectOk({ kind: 'synth', model: mT.id, voice, text: '取消等待后预算无泄漏。', format: 'wav' }, 'after wait cancel'); assert.equal(afterWait.admission.pendingMiB, 0); st = await state(); assert.equal(voiceOf(st, mT.id).pid, pidT)
      // Unloaded / released must take the full cold budget again, not resident(modelId).
      await call('/api/unload', { id: mT.id }); await pause(250); setGpu(2500)
      const lj = await expectLow({ kind: 'synth', model: mT.id, voice, text: '未驻留不能绕过完整预算。', format: 'wav' }, 'cold', 'cold low'); assert(lj.error.diagnostics.reason.includes('insufficient_full') || lj.error.diagnostics.reason.includes('full')); assert.equal(voiceOf(await state(), mT.id).pid, null); assert.equal(initCount('qwen-synth'), 1)
      setGpu(12000); await expectOk({ kind: 'load', model: mT.id, timeout_s: 5 }, 'cold reload'); st = await state(); const pid2 = voiceOf(st, mT.id).pid; assert(pid2 && pid2 !== pidT && synthInst(voiceOf(st, mT.id)).initCount === 2); assert.equal(initCount('qwen-synth'), 2)
      // A2 crash: next request must go through cold budget again.
      fs.writeFileSync(path.join(STATE, 'crash_next'), '1'); const dead = await run({ kind: 'synth', model: mT.id, voice, text: '触发崩溃。', format: 'wav' }); assert.equal(dead.state, 'failed'); st = await state(); assert.equal(voiceOf(st, mT.id).pid, null); assert.equal(voiceOf(st, mT.id).instances.filter((i) => i.state === 'crashed').length >= 1, true)
      setGpu(2500); const afterCrash = await expectLow({ kind: 'synth', model: mT.id, voice, text: '崩溃后低预算。', format: 'wav' }, 'cold', 'crash cold low'); assert(afterCrash.error.diagnostics.reason.includes('not_reusable'))
      setGpu(12000); await expectOk({ kind: 'synth', model: mT.id, voice, text: '崩溃恢复。', format: 'wav' }, 'crash recover'); st = await state(); assert(voiceOf(st, mT.id).pid && voiceOf(st, mT.id).pid !== pid2)
      // A1 VoxCPM2 reuse with a low residual (full 5650, increment 283).
      await call('/api/unload', { id: mT.id }); await pause(200); setGpu(12000); await expectOk({ kind: 'synth', model: mV.id, voice, text: 'Vox 冷启动。', format: 'wav', gap: 20 }, 'vox cold')
      st = await state(); v = voiceOf(st, mV.id); const pidV = v.pid; assert(v.initCount === 1); assert(weightsFor('vox').at(-1).endsWith('/studioa/models/voxcpm2'))
      setGpu(3000); for (let i = 0; i < 3; i++) { const j = await expectOk({ kind: 'synth', model: mV.id, voice, text: 'Vox 低余量 ' + i + '。', format: 'wav', gap: 20 }, 'vox reuse'); assert.equal(j.admission.decision, 'reuse'); assert.equal(j.admission.incrementMiB, 283); st = await state(); assert.equal(voiceOf(st, mV.id).pid, pidV); assert.equal(voiceOf(st, mV.id).initCount, 1); assert.equal(initCount('vox'), 1) }
      // A1 ASR reuse at low residual (full 4608, increment 231).
      setGpu(12000); const wav = wavFile(path.join(ROOT, 'input.wav')); await expectOk({ kind: 'asr', model: mS.id, file: wav, language: 'Chinese', title: 'ASR cold' }, 'asr cold'); st = await state(); v = voiceOf(st, mS.id); const pidS = v.pid; assert(v.initCount === 1); assert(weightsFor('asr').at(-1).endsWith('/studioa/models/qwen3-asr-1.7b'))
      setGpu(3000); for (let i = 0; i < 3; i++) { const j = await expectOk({ kind: 'asr', model: mS.id, file: wav, language: 'Chinese', title: 'ASR reuse ' + i }, 'asr reuse'); assert.equal(j.admission.decision, 'reuse'); assert.equal(j.admission.incrementMiB, 231); st = await state(); assert.equal(voiceOf(st, mS.id).pid, pidS); assert.equal(voiceOf(st, mS.id).initCount, 1); assert.equal(initCount('asr'), 1) }
      // A3 engine rebind A -> B: same model path string, must resolve B's actual loader path only.
      await call('/api/unload', { id: mT.id }); await pause(200); const wB = await call('/api/models', { id: mT.id, engineId: eT2.engine.id }); assert.equal(wB.engineId, eT2.engine.id); setGpu(12000)
      const rb = await expectOk({ kind: 'synth', model: mT.id, voice, text: '换绑后必须用 B。', format: 'wav' }, 'rebind B'); assert(weightsFor('qwen-synth').at(-1).endsWith('/studiob/models/qwen3-tts-12hz-1.7b-base'), 'loader path must be B: ' + weightsFor('qwen-synth').at(-1)); st = await state(); assert.equal(voiceOf(st, mT.id).instances.find((i) => i.pid).engineId, eT2.engine.id)
      await call('/api/unload', { id: mT.id }); await pause(200); const beforeMissing = initCount('qwen-synth'); fs.renameSync(path.join(studioB, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'), path.join(studioB, 'models', 'Qwen3-TTS-12Hz-1.7B-Base.missing')); setGpu(12000)
      const missing = await run({ kind: 'load', model: mT.id }); assert.equal(missing.state, 'failed'); assert(missing.error.message.includes('绑定引擎缺少所需权重目录'), JSON.stringify(missing.error)); assert.equal(initCount('qwen-synth'), beforeMissing, 'missing weights must fail before spawning/loading'); fs.renameSync(path.join(studioB, 'models', 'Qwen3-TTS-12Hz-1.7B-Base.missing'), path.join(studioB, 'models', 'Qwen3-TTS-12Hz-1.7B-Base'))
      // normal completion for evidence
      setGpu(12000); await expectOk({ kind: 'load', model: mT.id, timeout_s: 5 }, 'B load after restore')
      console.log('ALL PASS voice-admission (A1 low-residual 3-adapter reuse, A2 full/increment reject + crash, A3 rebind path/ missing weights)')
    })
  } finally { try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} }
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

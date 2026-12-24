// Optional real-adapter verification using VOICE_STUDIO (or VOICE_STUDIO env) weights.
// No download, no user daily data: temp MODUHELM_HOME and read-only real weights.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict')
const { start } = require('./helper.cjs')
const STUDIO = process.env.VOICE_STUDIO || ''
const ONLY = (process.env.ONLY || 'qwen3tts,voxcpm,qwen3asr').split(',')
const ART = path.resolve('artifacts/v0.2.3/voice'); fs.mkdirSync(ART, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
if (!STUDIO || !fs.existsSync(path.join(STUDIO, 'app', 'worker_tts.py'))) { console.log('SKIP real voice: VOICE_STUDIO is not configured'); process.exit(0) }
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-realvoice-'))
const wavFile = (p, seconds = 1.2) => { const sr = 16000, n = Math.round(sr * seconds), b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 220 / sr) * 4000), 44 + i * 2); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); return p }
;(async () => {
  const results = []
  try {
    await start(async ({ call }) => {
      const waitTerminal = async (id, ms = 420000) => { const end = Date.now() + ms; let j; do { j = await call('/api/jobs/' + id); if (!['queued', 'waiting', 'running'].includes(j.state)) return j; await pause(500) } while (Date.now() < end); throw Error('timeout waiting job ' + id) }
      const submit = async (body) => (await call('/api/jobs', body)).id
      const runJob = async (body, ms = 420000) => { const t0 = Date.now(); const id = await submit(body); const j = await waitTerminal(id, ms); return { ...j, wallMs: Date.now() - t0 } }
      const state = () => call('/api/state')
      const srcWav = wavFile(path.join(ROOT, 'real-input.wav'))
      // Create a reference voice via the non-model ffmpeg-only reference batch (no weights loaded).
      let refId = null
      const mkRef = async (modelId) => { if (refId) return refId; const r = await runJob({ kind: 'reference', model: modelId, file: srcWav, text: '这是一段参考语音。', name: '真实测试音色' }); assert.equal(r.state, 'done', JSON.stringify(r.error)); refId = r.id; await call('/api/unload', { id: modelId }).catch(() => {}); await pause(800); return refId }
      async function testEngine(tag, adapter, modelDir, kind, testFn) {
        if (!ONLY.includes(tag)) return
        const modelPath = path.join(STUDIO, 'models', modelDir); if (!fs.existsSync(modelPath)) { console.log('SKIP', tag, 'model dir absent', modelPath); return }
        const py = path.join(STUDIO, kind === 'asr' ? '.venv-asr' : '.venv-tts', 'Scripts', 'python.exe'); if (!fs.existsSync(py)) { console.log('SKIP', tag, 'venv absent', py); return }
        const eng = await call('/api/engines', { name: 'Real ' + tag, adapter, path: STUDIO, python: py }); assert.equal(eng.available, true, JSON.stringify(eng))
        const model = await call('/api/models', { name: 'Real ' + tag, kind, path: modelPath, engineId: eng.engine.id })
        try {
          const info = await testFn(model, tag)
          results.push({ tag, adapter, engine: 'real-installed', ...info, ok: true }); console.log('PASS REAL', tag, JSON.stringify(info))
        } catch (e) { results.push({ tag, adapter, engine: 'real-installed', ok: false, error: String(e && e.message || e) }); console.log('FAIL REAL', tag, String(e && e.message || e).slice(0, 400)) }
        finally { await call('/api/unload', { id: model.id }).catch(() => {}); await pause(500) }
        fs.writeFileSync(path.join(ART, 'real-voice-results.json'), JSON.stringify(results, null, 2))
      }
      const sumVoice = (s, id) => s.models.find((m) => m.id === id).voice
      const requestIdsFrom = (v) => v.instances.flatMap((i) => i.requestIds || [])
      if (ONLY.includes('qwen3tts')) await testEngine('qwen3tts', 'qwen3tts', 'Qwen3-TTS-12Hz-1.7B-Base', 'tts', async (model) => {
        const voice = await mkRef(model.id)
        const load = await runJob({ kind: 'load', model: model.id, timeout_s: 360 }); assert.equal(load.state, 'done', JSON.stringify(load.error))
        let s = await state(), v = sumVoice(s, model.id), inst = v.instances.find((x) => x.kind === 'synth'); assert(inst && inst.pid > 0 && inst.initCount === 1, JSON.stringify(inst)); const pid = inst.pid
        const r1 = await runJob({ kind: 'synth', model: model.id, text: '你好，这是真实语音测试。', voice, format: 'wav', gap: 80, title: '真实TTS一' }, 420000)
        assert.equal(r1.state, 'done', JSON.stringify(r1.error)); assert(r1.result.files.includes('mix.wav') && r1.result.duration_s > 0, JSON.stringify(r1.result).slice(0, 300))
        s = await state(); inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'synth'); assert.equal(inst.pid, pid, 'real TTS second request must reuse PID'); assert.equal(inst.initCount, 1)
        const r2 = await runJob({ kind: 'synth', model: model.id, text: '第二次复用同一个真实模型进程。', voice, format: 'wav', gap: 80, title: '真实TTS二' }, 420000)
        assert.equal(r2.state, 'done', JSON.stringify(r2.error))
        s = await state(); inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'synth'); assert.equal(inst.pid, pid); assert.equal(inst.initCount, 1)
        assert(inst.requestIds.includes(r1.id) && inst.requestIds.includes(r2.id))
        return { pid, initCount: inst.initCount, requestIds: [r1.id, r2.id], firstWallMs: r1.wallMs, secondWallMs: r2.wallMs, s1Wall: r1.result.wall_s, s2Wall: r2.result.wall_s, duration1: r1.result.duration_s, duration2: r2.result.duration_s, files1: r1.result.files }
      })
      if (ONLY.includes('voxcpm')) await testEngine('voxcpm', 'voxcpm', 'VoxCPM2', 'tts', async (model) => {
        const voice = await mkRef(model.id)
        const load = await runJob({ kind: 'load', model: model.id, timeout_s: 360 }); assert.equal(load.state, 'done', JSON.stringify(load.error))
        let s = await state(), inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'synth'); assert(inst && inst.pid > 0 && inst.initCount === 1, JSON.stringify(inst)); const pid = inst.pid
        const r1 = await runJob({ kind: 'synth', model: model.id, text: '你好，这是语音复用测试。', voice, format: 'wav', gap: 80, title: '真实Vox一' }, 420000)
        assert.equal(r1.state, 'done', JSON.stringify(r1.error))
        const r2 = await runJob({ kind: 'synth', model: model.id, text: '第二段复用一个模型。', voice, format: 'wav', gap: 80, title: '真实Vox二' }, 420000)
        assert.equal(r2.state, 'done', JSON.stringify(r2.error))
        s = await state(); inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'synth'); assert.equal(inst.pid, pid); assert.equal(inst.initCount, 1); assert(inst.requestIds.includes(r1.id) && inst.requestIds.includes(r2.id))
        return { pid, initCount: inst.initCount, requestIds: [r1.id, r2.id], firstWallMs: r1.wallMs, secondWallMs: r2.wallMs, s1Wall: r1.result.wall_s, s2Wall: r2.result.wall_s, duration1: r1.result.duration_s, duration2: r2.result.duration_s }
      })
      if (ONLY.includes('qwen3asr')) await testEngine('qwen3asr', 'qwen3asr', 'Qwen3-ASR-1.7B', 'asr', async (model) => {
        const load = await runJob({ kind: 'load', model: model.id, timeout_s: 360 }); assert.equal(load.state, 'done', JSON.stringify(load.error))
        let s = await state(), inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'asr'); assert(inst && inst.pid > 0 && inst.initCount === 1, JSON.stringify(inst)); const pid = inst.pid
        const r1 = await runJob({ kind: 'asr', model: model.id, file: srcWav, language: 'Chinese', title: '真实ASR一' }, 420000); assert.equal(r1.state, 'done', JSON.stringify(r1.error)); assert(r1.result.files.includes('transcript.txt') && r1.result.files.includes('captions.srt'))
        const r2 = await runJob({ kind: 'asr', model: model.id, file: srcWav, language: 'Chinese', title: '真实ASR二' }, 420000); assert.equal(r2.state, 'done', JSON.stringify(r2.error))
        s = await state(); inst = sumVoice(s, model.id).instances.find((x) => x.kind === 'asr'); assert.equal(inst.pid, pid); assert.equal(inst.initCount, 1); assert(inst.requestIds.includes(r1.id) && inst.requestIds.includes(r2.id))
        return { pid, initCount: inst.initCount, requestIds: [r1.id, r2.id], firstWallMs: r1.wallMs, secondWallMs: r2.wallMs, s1Wall: r1.result.wall_s, s2Wall: r2.result.wall_s, text1: String(r1.result.text || '').slice(0, 120), duration: r1.result.duration_s }
      })
      fs.writeFileSync(path.join(ART, 'real-voice-results.json'), JSON.stringify(results, null, 2))
      console.log('REAL SUMMARY', JSON.stringify(results.map((r) => ({ tag: r.tag, ok: r.ok, error: r.error }))))
    })
  } finally { try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} }
})().catch((e) => { console.error('FAILED', e); process.exit(1) })

// RC2 B backend: engine/model runtime-config and forget consistency around resident voice workers.
// Fake voice modules only; no real model weights or GPU work.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { start } = require('./helper.cjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'moduhelm-rc2b-')), STATE = path.join(ROOT, 'state'); fs.mkdirSync(STATE, { recursive: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const studio = path.join(ROOT, 'studio'); fs.mkdirSync(path.join(studio, 'app'), { recursive: true }); fs.mkdirSync(path.join(studio, 'models', 'VoxCPM2'), { recursive: true })
for (const f of ['worker_tts.py', 'worker_asr.py', 'qwen_asr.py', 'torch.py']) if (fs.existsSync(path.resolve('tests/fixtures/voice', f))) fs.copyFileSync(path.resolve('tests/fixtures/voice', f), path.join(studio, 'app', f))
let py = process.env.PYEXE || 'python'; try { py = cp.execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim() } catch {}
const gguf = path.join(ROOT, 'dummy.gguf'); fs.writeFileSync(gguf, Buffer.alloc(4096, 1)); const exe = path.join(ROOT, 'engine', 'llama-server.exe'); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, 'x')
process.env.FAKE_VOICE_DIR = STATE
const waitState = async (call, pred, label) => { for (let i = 0; i < 80; i++) { const s = await call('/api/state'); if (pred(s)) return s; await pause(150) } throw Error('state timeout: ' + label) }
;(async () => { try { await start(async ({ call }) => {
  const eA = (await call('/api/engines', { name: 'Vox A', adapter: 'voxcpm', path: studio, python: py })).engine
  const eA2 = (await call('/api/engines', { name: 'Vox spare', adapter: 'voxcpm', path: studio, python: py })).engine
  const eL = (await call('/api/engines', { name: 'Llama', adapter: 'llama.cpp', path: path.dirname(exe), exe })).engine
  const mV = await call('/api/models', { name: 'B voice model', kind: 'tts', path: path.join(studio, 'models', 'VoxCPM2'), engineId: eA.id, engineIds: [eA.id, eA2.id], need: 0 })
  const mC = await call('/api/models', { name: 'B chat model', kind: 'chat', path: gguf, engineId: eL.id })
  const ld = await call('/api/jobs', { kind: 'load', model: mV.id, timeout_s: 8 }); let lj; for (let i = 0; i < 80; i++) { lj = await call('/api/jobs/' + ld.id); if (!['queued', 'waiting', 'running'].includes(lj.state)) break; await pause(150) }
  assert.equal(lj.state, 'done', JSON.stringify(lj.error)); const s0 = await waitState(call, (s) => s.models.find((m) => m.id === mV.id).managed, 'voice resident')
  // busy primary engine / loaded model rebind / forget busy all reject without changing registrations or bindings.
  const forgetA = await call('/api/engines/forget', { id: eA.id }).then(() => null, (e) => e)
  assert(forgetA && /语音|模型/.test(forgetA.message), 'busy engine forget rejected: ' + forgetA)
  let st = await call('/api/state'); assert(st.engines.some((e) => e.id === eA.id)); let mv = st.models.find((m) => m.id === mV.id); assert.equal(mv.engineId, eA.id); assert(mv.engineIds.includes(eA2.id))
  const rebind = await call('/api/models', { id: mV.id, engineId: eA2.id }).then(() => null, (e) => e); assert(rebind && /卸载|任务|常驻/.test(rebind.message), 'loaded model rebind rejected: ' + rebind)
  st = await call('/api/state'); assert.equal(st.models.find((m) => m.id === mV.id).engineId, eA.id)
  const forgetM = await call('/api/forget', { id: mV.id }).then(() => null, (e) => e); assert(forgetM && /卸载|任务/.test(forgetM.message), 'loaded model forget rejected: ' + forgetM)
  st = await call('/api/state'); assert(st.models.some((m) => m.id === mV.id))
  // idle/no-lock direct unload through unified /api/unload releases all voice slots.
  await call('/api/unload', { id: mV.id }); await waitState(call, (s) => !s.models.find((m) => m.id === mV.id).managed, 'unloaded')
  assert(fs.existsSync(path.join(studio, 'models', 'VoxCPM2')), 'unload never deletes weights')
  // deleting spare engine clears stale refs, keeps primary binding and other engine records.
  const spare = await call('/api/engines/forget', { id: eA2.id }); assert.equal(spare.modelsCleared, 0); assert.equal(spare.spareReferencesCleared, 1)
  st = await call('/api/state'); assert.equal(st.models.find((m) => m.id === mV.id).engineId, eA.id); assert(!st.models.find((m) => m.id === mV.id).engineIds.includes(eA2.id)); assert(st.engines.some((e) => e.id === eA.id)); assert(!st.engines.some((e) => e.id === eA2.id))
  // primary engine removal clears binding but preserves weights/model record; stale engineId is rejected.
  const prim = await call('/api/engines/forget', { id: eA.id }); assert.equal(prim.modelsCleared, 1)
  st = await call('/api/state'); assert.equal(st.models.find((m) => m.id === mV.id).engineId, ''); assert(fs.existsSync(path.join(studio, 'models', 'VoxCPM2')))
  const stale = await call('/api/models', { id: mV.id, engineId: eA2.id }).then(() => null, (e) => e); assert(stale && /找不到|引擎/.test(stale.message))
  // a failed model update leaves the old binding unchanged (adapter kind mismatch).
  const bad = await call('/api/models', { id: mV.id, engineId: eL.id }).then(() => null, (e) => e); assert(bad && /不匹配|适用于/.test(bad.message)); st = await call('/api/state'); assert.equal(st.models.find((m) => m.id === mV.id).engineId, '')
  // cached local probe: warmed state remains fast after an unreachable local chat model exists.
  await call('/api/state').catch(() => {}); let t0 = Date.now(); await call('/api/state'); const warmSlow = Date.now() - t0; t0 = Date.now(); await call('/api/state'); const warmFast = Date.now() - t0; assert(warmFast < 600, 'cached state should not re-wait local probes: ' + warmFast + 'ms (first warm ' + warmSlow + 'ms)')
  console.log('ALL PASS rc2-b backend (busy engine rebind/forget rejection, spare-engine ref cleanup, unload keeps files, cached state ' + warmFast + 'ms)')
  console.log('chat model id', mC.id)
}) } finally { try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {} } })().catch((e) => { console.error('FAILED', e); process.exit(1) })

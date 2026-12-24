const { start } = require('./helper.cjs')
start(async ({ job, call }) => {
  const { models, gpu, voices } = await call('/api/state')
  console.log(
    models.map((m) => m.name),
    gpu,
    voices.length,
  )
  if (process.argv.includes('chat')) {
    await job({ model: 'qwen9', kind: 'benchmark', layers: 0, ctx: 4096 })
    await call('/api/unload', { id: 'qwen9' })
  }
  if (process.argv.includes('voice')) {
    const voice = voices[0].id
    const j = await job({
      kind: 'synth',
      model: 'voxcpm2',
      voice,
      text: '这是一条本地测试。音频已生成！',
      volume: 0.04,
      music: voices[0].ref_wav,
      format: 'mp3',
    })
    const asr = await job({ kind: 'asr', model: 'asr', checkJob: j.id })
    require('node:assert/strict').match(asr.result.text, /本地测试/)
  }
})

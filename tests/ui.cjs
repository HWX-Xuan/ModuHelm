const { start } = require('./helper.cjs'),
  { chromium } = require('playwright')
const assert = require('node:assert/strict'),
  http = require('node:http')
const mock = http.createServer((req, res) => {
  if (req.url.endsWith('models')) return res.end('{"data":[]}')
  res.setHeader('content-type', 'text/event-stream')
  for (const text of ['**你好**，', '这是一条离线响应。'])
    res.write(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { content: text } }] }) +
        '\n\n',
    )
  res.end('data: [DONE]\n\n')
})
mock.listen(0, '127.0.0.1', async () => {
  try {
    await start(async ({ base, token, dir, call, job, wait, pause }) => {
      assert.equal((await fetch(base + '/api/state')).status, 401)
      const b = await chromium.launch({ headless: true })
      try {
        const page = await b.newPage({ viewport: { width: 1320, height: 840 } })
        page.setDefaultTimeout(6500)
        const errors = []
        page.on('pageerror', (e) => {
          errors.push(e)
          console.log(e.message)
        })
        page.on('console', (msg) => {
          if (msg.type() === 'error') console.log(msg.text())
        })
        await page.goto(base + '/classic#' + token)
        const click = (name) =>
          page.getByRole('button', { name, exact: true }).first().click()
        await page.getByText('VoxCPM2', { exact: true }).waitFor()
        await page.screenshot({ path: dir + '/.smoke-dock.png' })
        await click('语音合成')
        assert.equal(await page.locator('.card').count(), 2)
        await click('全部')
        await page.getByTitle('Qwen3.8 9B 选项').click()
        await page.getByText('上下文长度').waitFor()
        await page.keyboard.press('Escape')
        await click('添加模型')
        await click('本机 API')
        await page.getByPlaceholder('给模型起个名字').fill('UI Sample')
        await page
          .getByLabel('OpenAI 兼容地址')
          .fill('http://127.0.0.1:' + mock.address().port + '/v1')
        await page.getByLabel('模型 ID').fill('mock')
        await click('确认添加')
        await page
          .locator('.card')
          .filter({ hasText: 'UI Sample' })
          .getByText('聊天')
          .click()
        await page.locator('.compose textarea').fill('你好')
        await click('发送')
        await page.getByText('这是一条离线响应。', { exact: false }).waitFor()
        await page.screenshot({ path: dir + '/.smoke-chat.png' })
        await page.getByLabel('分屏').selectOption('chat')
        assert.equal(await page.locator('.conversation').count(), 2)
        await page.getByLabel('分屏').selectOption('')
        await click('配音')
        await page.locator('.script textarea').fill('测试文案')
        await page.screenshot({ path: dir + '/.smoke-synth.png' })
        await click('音色库')
        await page.getByTitle('试听', { exact: true }).first().click()
        await page.locator('audio').waitFor()
        await click('语音转写')
        await click('设置')
        await page.getByText('本机路径').waitFor()
        await click('性能测试')
        await click('UI Sample')
        await page.getByText(/首字/).waitFor()
        await click('任务中心')
        assert.deepEqual(errors, [])
        const {gpu,models} = await call('/api/state')
        if (gpu?.free && models.some(m => m.id==='qwen9'&&!m.online)) {
          await call('/api/settings', { reserve: 100000 })
          const j = await call('/api/jobs', {
            kind: 'load',
            model: 'qwen9',
            policy: 'queue',
          })
          for (
            let n = 0;
            n < 25 && (await call('/api/jobs/' + j.id)).state === 'queued';
            n++
          )
            await pause(120)
          assert.equal((await call('/api/jobs/' + j.id)).state, 'waiting')
          await call('/api/jobs/' + j.id + '/cancel', {})
          assert.equal((await wait(j.id)).state, 'cancelled')
        }
        console.log(
          'UI, API authentication, SSE, navigation, local audio, benchmark & queue checks passed.',
        )
      } finally {
        await b.close()
      }
    })
  } finally {
    mock.close()
  }
})

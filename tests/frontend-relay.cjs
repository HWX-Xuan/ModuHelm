const { start } = require('./helper.cjs')
const { chromium } = require('playwright')
const http = require('node:http'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')

const native = process.argv.includes('--native')
const evidence = 'artifacts/frontend-relay/' + (native ? 'native' : 'chrome')
fs.mkdirSync(evidence, { recursive: true })

const seen = [],
  errors = []

const zlib = require('node:zlib')
function makeDemoPng(w, h) {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const rows = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) {
    const off = y * (1 + w * 3)
    rows[off] = 0
    for (let x = 0; x < w; x++) {
      const p = off + 1 + x * 3
      rows[p] = Math.round(64 + (x / w) * 140)
      rows[p + 1] = Math.round(90 + (y / h) * 110)
      rows[p + 2] = Math.round(215 - (x / w) * 45)
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const PNG_1X1 = makeDemoPng(180, 110)

let linkDocPath = '',
  linkImgPath = ''

const server = http.createServer(async (req, res) => {
  if (req.url.endsWith('/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ data: [{ id: 'relay-ultra' }] }))
  }
  let raw = ''
  for await (const c of req) raw += c
  const body = JSON.parse(raw)
  seen.push(body)
  const docHref = linkDocPath.replaceAll('\\', '/')
  const imgHref = linkImgPath.replaceAll('\\', '/')
  const content =
    '已完成文件核对与分析，请查看生成物：\n\n' +
    `- 报告文件：[样例文档.md](${docHref})\n` +
    `- 预览截图：[sample.png](${imgHref})\n\n` +
    '以上链接支持左键直接打开，右键可复制文件、复制路径或在资源管理器定位。'
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: { reasoning_content: '核对本地附件与返回链接格式。' } }],
        }) +
        '\n\n'
    )
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: { content } }],
        }) +
        '\n\n'
    )
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 420, completion_tokens: 185, total_tokens: 605 },
        }) +
        '\n\n'
    )
    return res.end('data: [DONE]\n\n')
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 420, completion_tokens: 185, total_tokens: 605 },
    })
  )
})

server.listen(0, '127.0.0.1', async () => {
  if (native) process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=0'
  try {
    await start(
      async ({ call, wait, base, token, management, pause, dir }) => {
        const work = path.join(dir, 'workspace')
        fs.mkdirSync(work, { recursive: true })
        linkDocPath = path.join(work, '样例文档.md')
        linkImgPath = path.join(work, 'sample.png')
        const pyPath = path.join(work, 'script.py')
        const mkvPath = path.join(work, 'demo-clip.mkv')
        fs.writeFileSync(linkDocPath, '# 演示文档\n\n这是用于验证附件与本地链接的测试文档。\n')
        fs.writeFileSync(linkImgPath, PNG_1X1)
        fs.writeFileSync(pyPath, 'print("hello moduhelm")\n')
        fs.writeFileSync(mkvPath, Buffer.alloc(1024, 0x42))

        const providerBase = 'http://127.0.0.1:' + server.address().port + '/v1'
        const profile = {
          field: 'reasoning_effort',
          levels: [
            { id: 'off', label: '无', value: 'none' },
            { id: 'low', label: 'Low', value: 'low' },
            { id: 'medium', label: 'Medium', value: 'medium' },
            { id: 'high', label: 'High', value: 'high' },
            { id: 'xhigh', label: 'xHigh', value: 'xhigh' },
            { id: 'max', label: 'Max', value: 'max' },
            { id: 'ultra', label: 'Ultra', value: 'ultra' },
          ],
          fast: { field: 'service_tier', value: 'priority' },
        }
        await call('/api/providers', {
          action: 'save',
          id: 'relay-ui',
          name: '演示云端',
          base: providerBase,
          apiKey: 'fixture-only-key',
          models: [
            {
              remote: 'relay-ultra',
              name: 'Astra Ultra Demo',
              contextWindow: 128000,
              maxOutput: 8192,
              vision: true,
              tools: true,
              effort: 'medium',
              reasoningProfile: profile,
            },
          ],
        })
        const st = await call('/api/state')
        const cloudModel = st.models.find((m) => m.remote === 'relay-ultra')
        assert(cloudModel, 'cloud model registered')

        // Seed a 5-turn session for jump-rail verification
        const longSid = 'rail-verify'
        for (let i = 1; i <= 5; i++) {
          const j = await wait(
            (
              await call('/api/jobs', {
                kind: 'chat',
                session: longSid,
                model: cloudModel.id,
                title: '长对话快速定位',
                messages: [{ role: 'user', content: `第 ${i} 轮提问：请检查本地链接与布局细节。` }],
                conversation: {},
              })
            ).id
          )
          assert.equal(j.state, 'done')
        }

        let browser, p
        if (native) {
          const portFile = path.join(dir, 'webview', 'EBWebView', 'DevToolsActivePort')
          for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await pause(100)
          const dbg = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0])
          browser = await chromium.connectOverCDP('http://127.0.0.1:' + dbg)
          for (let i = 0; i < 100 && !p; i++) {
            p = browser
              .contexts()[0]
              ?.pages()
              .find((x) => x.url().startsWith(base + '/'))
            if (!p) await pause(100)
          }
          assert(p, 'native WebView2 page attached')
          const cdp = await p.context().newCDPSession(p)
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1440,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false,
          })
        } else {
          browser = await chromium.launch()
          p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
          await p.addInitScript((k) => {
            window.__mhAdmin = Promise.resolve(k)
          }, await management())
          await p.goto(base + '/#' + token)
        }
        p.setDefaultTimeout(10000)
        p.on('pageerror', (e) => errors.push(e.message))
        p.on('dialog', (d) => {
          errors.push('unexpected dialog ' + d.type())
          d.dismiss()
        })

        const shot = async (name) => {
          await pause(280)
          await p.screenshot({ path: path.join(evidence, name + '.png') })
        }

        try {
          // Wait for desktop shell ready and lock onto a fresh new session
          await p.locator('.module.session').first().waitFor()
          await pause(400)
          await p.locator('#top [data-a="newpane"]').click()
          await p.locator('.quickBox.newpane [data-a="newmode:0"]').click()
          await pause(350)
          const firstSid = await p.evaluate(() => [...document.querySelectorAll('.module.session')].find(el => el.offsetParent !== null && el.dataset.panel !== 'rail-verify')?.dataset?.panel)
          assert(firstSid, 'active fresh session id')
          const sess = p.locator(`.module.session[data-panel="${firstSid}"]`)
          await sess.waitFor()

          // Switch active session to our cloud model
          await sess.locator('.modelbtn').click()
          await p.locator('.quickBox.models .choice').filter({ hasText: 'Astra Ultra Demo' }).click()
          await pause(300)

          // Switch to Agent mode so arbitrary binary (.mkv) + code (.py) + image (.png) all attach cleanly
          await sess.locator('.composeMode').click()
          await p.locator('.quickBox.agentModes [data-a="agentMode:agent"]').click()
          await pause(250)

          // 1. Permission menu transparency check
          await sess.locator('.harnessPermBtn').click()
          const permMenu = p.locator('.quickBox.harnessPerm')
          await permMenu.waitFor()
          const permText = await permMenu.innerText()
          assert.match(permText, /受限终端仅限制写入，读取与网络未隔离/)
          assert(!permText.includes('高风险命令仍需确认'), 'full mode must not claim unimplemented high-risk check')
          await shot('01-perm-menu')
          // Verify switching directory -> read keeps workspace directory (no DIRECTORY_REQUIRED loss)
          await permMenu.locator('[data-a="harnessPermMode:read"]').click()
          await pause(180)
          const keptDirs = await p.evaluate((sid) => {
            const raw = JSON.parse(localStorage.getItem('ModuHelm-desktop-02') || '{}')
            return raw.agentPerm?.[sid]?.directories || []
          }, firstSid)
          assert(keptDirs.length > 0, 'switching to read mode must keep workspace directory')
          await sess.locator('.harnessPermBtn').click()
          await p.locator('.quickBox.harnessPerm [data-a="harnessPermMode:directory"]').click()
          await pause(180)

          // 2. WorkBuddy drag overlay via native moduhelm-drag-drop event
          const box = await sess.boundingBox()
          await p.evaluate(
            ({ x, y, paths }) => {
              window.dispatchEvent(
                new CustomEvent('moduhelm-drag-drop', {
                  detail: { phase: 'enter', paths, position: { x, y }, scaleFactor: 1 },
                })
              )
            },
            { x: box.x + box.width / 2, y: box.y + box.height / 2, paths: [mkvPath, linkImgPath] }
          )
          await sess.locator('.dropOverlay').waitFor()
          assert.match(await sess.locator('.dropOverlay').innerText(), /松开即可添加文件/)
          await shot('02-drag-overlay')

          // 3. Drop files inline INSIDE the Lexical composer mixed with text (WorkBuddy style) + hover image preview
          const draft = sess.locator('#draft')
          await draft.click()
          await p.evaluate(
            ({ x, y, paths }) => {
              window.dispatchEvent(
                new CustomEvent('moduhelm-drag-drop', {
                  detail: { phase: 'drop', paths, position: { x, y }, scaleFactor: 1 },
                })
              )
            },
            { x: box.x + box.width / 2, y: box.y + box.height / 2, paths: [mkvPath] }
          )
          await sess.locator('#draft .inlineAttachPill').first().waitFor()
          await p.keyboard.type('你好，帮我看看 ')
          await p.evaluate(
            ({ x, y, paths }) => {
              window.dispatchEvent(
                new CustomEvent('moduhelm-drag-drop', {
                  detail: { phase: 'drop', paths, position: { x, y }, scaleFactor: 1 },
                })
              )
            },
            { x: box.x + box.width / 2, y: box.y + box.height / 2, paths: [pyPath, linkImgPath] }
          )
          await sess.locator('#draft .inlineAttachPill').nth(2).waitFor()
          await p.keyboard.type('的东西！')
          assert.equal(await sess.locator('.attachThumb').count(), 0, 'legacy bulky thumbs removed')
          assert.equal(await sess.locator('#draft .inlineAttachPill').count(), 3, 'all 3 pills inline inside #draft')
          await sess.locator('#draft .inlineAttachPill.isImage').hover()
          await p.locator('.pillFloatPreview img').waitFor()
          await shot('03-workbuddy-pills-preview')
          // Move mouse away to dismiss hover preview
          await p.mouse.move(10, 10)
          await pause(150)

          // 4. Spirited effort slider + hover dot enlargement + Ultra purple particle Easter egg + Fast toggle
          const trigger = sess.locator('.effortTrigger')
          await trigger.waitFor()
          const trigText = await trigger.innerText()
          assert(!trigText.includes('Astra'), 'effort trigger must not show model name: ' + trigText)
          await trigger.click()
          const pop = p.locator('.quickBox.effortMenu .effortPop')
          await pop.waitFor()
          assert.equal(await pop.locator('.effortTick').count(), 0, 'no cluttered text tick row')
          await pop.locator('.effortDotBtn[aria-label="High"]').hover()
          await pause(180)
          assert.equal(await pop.locator('.effortPopTitle').innerText(), 'High', 'hovering dot previews label')
          await shot('04a-effort-hover-dot')
          await pop.locator('[data-ef-fast]').click()
          await pop.locator('.effortDotBtn[aria-label="Ultra"]').click()
          await pause(220)
          assert(await pop.evaluate((el) => el.classList.contains('isUltra')))
          assert(await trigger.evaluate((el) => el.classList.contains('isUltra')))
          assert(await trigger.evaluate((el) => el.classList.contains('isFast')))
          await shot('04-effort-ultra-fast')
          await p.keyboard.press('Escape')
          await pause(150)

          // Remove binary mkv inline pill and switch back to chat mode to test chat send + effort/fast wire payload
          await sess.locator('#draft .inlineAttachPill').first().hover()
          await sess.locator('#draft .inlineAttachPill').first().locator('.pillRemove').click()
          await pause(200)
          assert.equal(await sess.locator('#draft .inlineAttachPill').count(), 2)
          await sess.locator('.composeMode').click()
          await p.locator('.quickBox.agentModes [data-a="agentMode:chat"]').click()
          await pause(300)

          // Send inline text + py file + png image + Ultra + Fast
          await sess.locator('.send').click()
          await sess.locator('a.localFileLink').first().waitFor({ timeout: 10000 })
          await pause(350)

          // Verify wire payload carried Ultra effort + Fast service_tier
          const lastReq = seen.at(-1)
          assert.equal(lastReq.reasoning_effort, 'ultra', 'wire reasoning_effort')
          assert.equal(lastReq.service_tier, 'priority', 'wire fast service_tier')
          assert(await sess.locator('.sentFilePill').first().isVisible(), 'sent file pill visible')
          assert(await sess.locator('.msgImage').first().isVisible(), 'sent image visible')

          // 5. Codex local file link right-click L1 menu
          const link = sess.locator('a.localFileLink').first()
          await link.click({ button: 'right' })
          const lfMenu = p.locator('.localFileMenu')
          await lfMenu.waitFor()
          assert.match(await lfMenu.innerText(), /复制文件[\s\S]*复制文件路径[\s\S]*在资源管理器中打开/)
          await shot('05-local-file-menu')
          await p.keyboard.press('Escape')
          await pause(150)

          // 6. Top-layer upward L1 usage card (must NOT be clipped behind .composer)
          const usageBtn = sess.locator('.replyBar .usageHover').last()
          await usageBtn.hover()
          const usageCard = p.locator('.usageCardFloat')
          await usageCard.waitFor()
          const cardBox = await usageCard.boundingBox()
          const compBox = await sess.locator('.body.composer').boundingBox()
          assert(cardBox && compBox && cardBox.y + cardBox.height <= compBox.y + 8, 'usage card above composer')
          await shot('06-usage-card-unclipped')
          await p.mouse.move(10, 10)
          await pause(220)

          // 7. Redesigned ModuHelm-UI inline .turnEdit box
          await sess.locator('.user.msg').last().hover()
          await sess.locator('.turnBar [data-turn="edit"]').last().click()
          const editBox = sess.locator('.turnEdit')
          await editBox.waitFor()
          assert.match(await editBox.locator('.turnEditAttach').innerText(), /添加文件/)
          assert.equal(await editBox.locator('.attachPill').count(), 2)
          await shot('07-turn-edit')
          await editBox.locator('[data-turn="cancel"]').click()
          await pause(200)

          // 8. Long-chat jump rail 3-tier + custom L1 hover preview + narrow auto-hide
          const longRow = p.locator('.record[data-id="rail-verify"]').first()
          await longRow.locator('button').first().click()
          const longSess = p.locator('.module.session[data-panel="rail-verify"]')
          const rail = longSess.locator('.turnRail')
          await rail.waitFor()
          assert.equal(await rail.locator('button').count(), 5)
          await rail.locator('button').nth(1).hover()
          const rPrev = p.locator('.railPreview')
          await rPrev.waitFor()
          assert.match(await rPrev.innerText(), /第 2 轮/)
          await shot('08-rail-preview')
          await p.mouse.move(10, 10)
          await pause(150)

          // 9. Notification click routing back to first session
          await p.evaluate((sid) => {
            window.dispatchEvent(new CustomEvent('moduhelm-notification-click', { detail: { sessionId: sid } }))
          }, firstSid)
          await pause(300)
          assert(await p.locator(`.module.session[data-panel="${firstSid}"]`).isVisible())

          // 10. Settings: Notification toggles + Cloud effort checkboxes
          await p.locator('#foot [data-a="settings"]').click()
          await p.locator('[data-ui="notifyDone"]').waitFor()
          assert.equal(await p.locator('[data-ui="notifyDone"]').isChecked(), true)
          assert.equal(await p.locator('[data-ui="notifyApproval"]').isChecked(), true)
          await shot('09-settings-notify')
          await p.locator('.prefNav button', { hasText: '云端模型' }).click()
          await p.locator('.cloudItem button[data-cloud="edit"]').first().click()
          await p.locator('.cloudModel details summary').first().click()
          const checks = p.locator('.effortChecksRow').first()
          await checks.waitFor()
          await checks.scrollIntoViewIfNeeded()
          await shot('10-settings-cloud-effort')
          await p.locator('.win7[data-win="settings"] [data-a="winX"]').click()
          await pause(200)

          // 11. Narrow window hides jump rail cleanly without hiding sidebar
          await longRow.locator('button').first().click()
          await rail.waitFor()
          if (native) {
            const cdp = await p.context().newCDPSession(p)
            await cdp.send('Emulation.setDeviceMetricsOverride', {
              width: 960,
              height: 760,
              deviceScaleFactor: 1,
              mobile: false,
            })
          } else {
            await p.setViewportSize({ width: 960, height: 760 })
          }
          await rail.waitFor({ state: 'hidden' })
          assert(await longRow.isVisible(), 'Docking sidebar stays visible')
          await shot('11-rail-narrow-hide')

          assert.deepEqual(errors, [])
          console.log(
            native ? 'WebView2' : 'Chromium',
            'PASS frontend-relay: drag overlay, WorkBuddy pills & hover preview, effort slider + Ultra + Fast, local file links & L1 menu, upward usage card, ModuHelm-UI turnEdit, jump rail preview & narrow hide, notification click & settings'
          )
        } catch (e) {
          console.error('ERRORS:', errors, e)
          await p.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => {})
          throw e
        } finally {
          await browser.close()
        }
      },
      native ? '--test-window' : '--serve'
    )
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  } finally {
    server.close()
  }
})

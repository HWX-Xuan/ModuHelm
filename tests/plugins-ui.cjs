const { start } = require('./helper.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const native = process.argv.includes('--native')
const evidence = path.resolve('artifacts/plugins-ui/' + (native ? 'native' : 'chrome'))
fs.mkdirSync(evidence, { recursive: true })
const errors = []

const TEXT_EXTS = new Set(['html', 'htm', 'css', 'js', 'mjs', 'json', 'md', 'txt', 'ps1', 'svg'])
function packPluginDir(root, rel = '', out = {}) {
  for (const ent of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const next = rel ? rel + '/' + ent.name : ent.name
    if (ent.isDirectory()) {
      packPluginDir(root, next, out)
      continue
    }
    if (next === 'plugin.json') continue
    const full = path.join(root, next)
    const ext = (ent.name.split('.').pop() || '').toLowerCase()
    out[next] = TEXT_EXTS.has(ext)
      ? fs.readFileSync(full, 'utf8')
      : { base64: fs.readFileSync(full).toString('base64') }
  }
  return out
}

function startLoopbackCatalog() {
  const specs = [
    { dir: 'context-insights', desc: '上下文组成、步进趋势、工具效率、7 天用量与跨会话概览' },
    { dir: 'jiqimao-widget', desc: '12 态立绘+动图 · 直拖贴边 · 捏小黄鸭音效 · 声明式设置' },
    { dir: 'local-tool', desc: '跨语言 MCP / JSON-RPC 受限工具示范' },
  ]
  const bundles = new Map()
  const entries = []
  let serverUrl = ''

  for (const s of specs) {
    const root = path.resolve('SDK/examples', s.dir)
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'))
    const files = packPluginDir(root)
    const raw = Buffer.from(JSON.stringify({ manifest, files }), 'utf8')
    const sha256 = crypto.createHash('sha256').update(raw).digest('hex')
    bundles.set(manifest.id, { raw, sha256, manifest, desc: s.desc })
  }

  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.url === '/registry.json') {
        const plugins = [...bundles.values()].map(({ sha256, manifest, desc }) => ({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          publisher: 'ModuHelm',
          description: desc,
          bundleUrl: `${serverUrl}/${manifest.id}.bundle.json`,
          updateUrl: `${serverUrl}/${manifest.id}.update.json`,
          sha256,
        }))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ schemaVersion: 1, plugins }))
        return
      }
      const m = req.url?.match(/^\/([a-z0-9-]+)\.(bundle|update)\.json$/)
      if (m && bundles.has(m[1])) {
        const b = bundles.get(m[1])
        res.writeHead(200, { 'Content-Type': 'application/json' })
        if (m[2] === 'bundle') res.end(b.raw)
        else res.end(JSON.stringify({ notes: 'loopback test feed', bundle: JSON.parse(b.raw.toString('utf8')) }))
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    srv.listen(0, '127.0.0.1', () => {
      serverUrl = `http://127.0.0.1:${srv.address().port}`
      resolve({ server: srv, registryUrl: `${serverUrl}/registry.json` })
    })
  })
}

async function run() {
  const cat = await startLoopbackCatalog()
  process.env.MODUHELM_PLUGIN_TEST_LOOPBACK = '1'
  process.env.MODUHELM_PLUGIN_REGISTRY = cat.registryUrl
  process.env.MODUHELM_PLUGIN_MIRROR = cat.registryUrl
  if (native) process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=0'

  try {
    await start(
      async ({ base, token, management, pause, dir, proc }) => {
        let browser, p, cdp
        if (native) {
          const portFile = path.join(dir, 'webview', 'EBWebView', 'DevToolsActivePort')
          for (let i = 0; i < 160 && !fs.existsSync(portFile); i++) await pause(100)
          const dbg = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0])
          browser = await chromium.connectOverCDP('http://127.0.0.1:' + dbg)
          for (let i = 0; i < 120 && !p; i++) {
            p = browser
              .contexts()[0]
              ?.pages()
              .find((x) => x.url().startsWith(base + '/'))
            if (!p) await pause(100)
          }
          assert(p, 'native WebView2 main page attached')
          cdp = await p.context().newCDPSession(p)
          await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1440,
            height: 900,
            deviceScaleFactor: 1.5,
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
        p.setDefaultTimeout(15000)
        p.on('pageerror', (e) => errors.push(e.message))

        const shot = async (name) => {
          await pause(350)
          await p.screenshot({ path: path.join(evidence, name + '.png') })
          console.log('shot:', name)
        }

        try {
          await p.locator('.module.session').first().waitFor()
          await pause(600)

          // Seed a real conversation session bound to workspace so workspace stats & sessions cards have real data
          const mgmt = await management()
          const wsDir = path.join(dir, 'workspace')
          fs.mkdirSync(wsDir, { recursive: true })
          await p.evaluate(async ({ ws }) => {
            const r = await fetch('/api/conversations', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + sessionStorage.getItem('token'),
                'X-ModuHelm-Management': await window.__mhAdmin,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ action: 'meta', op: 'workspace', session: document.querySelector('.module.session')?.dataset.panel || 's1', workspace: ws }),
            })
            return r.status
          }, { ws: wsDir })

          // 1. Open Extensions Center -> verify NO hardcoded bundled samples in Installed tab!
          await p.locator('#top [data-a="tool:plugins"]').click()
          const extWin = p.locator('.win7[data-win="plugins"]')
          await extWin.waitFor()
          await extWin.locator('.extRow[data-a="extSelect:mh-core"]').waitFor()
          assert.equal(await extWin.locator('.extSamplesBox').count(), 0, 'bundled samples must be removed from Installed tab')

          // 2. Switch to Plugin Market tab -> fetch loopback registry & install context-insights v2.1
          await extWin.locator('[data-a="extView:market"]').click()
          await extWin.locator('.extMarketCard').first().waitFor()
          const marketText = await extWin.innerText()
          assert.match(marketText, /上下文洞察/)
          assert.match(marketText, /极其猫桌面挂件/)
          assert.match(marketText, /官方目录/)
          assert.match(marketText, /SHA-256/)
          assert.match(marketText, /索引源/)
          assert.match(marketText, /包下载源/)
          await shot('01-plugin-market')

          // Install context-insights from Plugin Market (remote.preview + sha256 verification + remote.install!)
          await extWin.locator('[data-a="extMarketInstall:context-insights"]').click()
          const prevWin = p.locator('.win7[data-win="extPreview"]')
          await prevWin.waitFor()
          const prevText = await prevWin.innerText()
          assert.match(prevText, /官方目录来源/)
          assert.match(prevText, /SHA-256 已验证/)
          assert.match(prevText, /安装后按工作区单独授权/)
          // Explicitly opt-in trust & enable (default unchecked for remote!)
          await prevWin.locator('#extPreviewTrust').check()
          await prevWin.locator('#extPreviewEnable').check()
          await prevWin.locator('[data-a="extPreviewCommit"]').click()

          // Verify「界面入口」tab renders declared slots & session.context takeover toggle!
          await extWin.locator('[data-a="extDetailTab:slots"]').click()
          await extWin.locator('[data-ext-takeover="context-insights"]').waitFor()
          await shot('02-slots-and-takeover-tab')
          // Enable session.context takeover!
          await extWin.locator('[data-ext-takeover="context-insights"]').check()
          await pause(400)

          // Verify「+ 新建」menu lists plugin slot in 扩展 section!
          await extWin.locator('[data-a="winX"]').click()
          await pause(200)
          await p.locator('#top [data-a="newpane"]').click()
          const newMenuText = await p.locator('#layer').innerText()
          assert.match(newMenuText, /扩展/)
          assert.match(newMenuText, /上下文洞察/)
          await p.keyboard.press('Escape')
          await pause(200)

          // 3. Click session toolbar「上下文」-> opens context-insights v2.1 via takeover (fixed session binding!)
          await p.locator('.harnessStatusNav [data-a^="harnessInfo:context|"]').first().click()
          const ctxDock = p.locator('.pluginDockHost').first()
          await ctxDock.waitFor()
          assert.match(await ctxDock.locator('.pluginDockHead').innerText(), /固定/)
          // Verify「移到独立窗口」button exists on plugin panel header even without widget.desktop!
          assert.equal(await ctxDock.locator('[data-a^="plugDetach:"]').count(), 1, 'plugin dock header must have SquareArrowOutUpRight detach button')

          const ctxFrame = ctxDock.locator('iframe').contentFrame()
          await ctxFrame.locator('#ctxRing').waitFor()
          await pause(450)
          // Verify UI Kit v1 loaded (.mh class on html)
          const hasMhKit = await ctxFrame.locator('html').evaluate((h) => h.classList.contains('mh'))
          assert.equal(hasMhKit, true, 'context-insights must load ModuHelm UI Kit v1 (.mh)')
          // Verify save threshold persists via mh.settings.set
          await ctxFrame.locator('#saveThreshBtn').click()
          await pause(300)
          assert.match(await ctxFrame.locator('#threshHint').innerText(), /已持久化警戒阈值/)
          await shot('03-context-insights-v21-dock')

          // Switch to Workspace Trends tab -> unauthorized gate shown cleanly!
          await ctxFrame.locator('[data-tab="workspace"]').click()
          await ctxFrame.locator('#wsAuthGate:not([hidden])').waitFor()
          assert.match(await ctxFrame.locator('#wsAuthGate').innerText(), /statistics\.workspace\.read/)
          // Switch to Cross-Session Cards tab -> unauthorized gate shown cleanly!
          await ctxFrame.locator('[data-tab="sessions"]').click()
          await ctxFrame.locator('#sessAuthGate:not([hidden])').waitFor()
          assert.match(await ctxFrame.locator('#sessAuthGate').innerText(), /sessions\.metadata\.read/)

          // Click「前往扩展中心授权当前工作区」inside plugin -> opens Extensions Center Perms tab!
          await ctxFrame.locator('#sessAuthGate [data-open-perms]').click()
          await extWin.waitFor()
          await extWin.locator('[data-a="extWsGrant:context-insights|statistics.workspace.read"]').waitFor()
          await extWin.locator('[data-a="extWsGrant:context-insights|statistics.workspace.read"]').click()
          await pause(450)
          await extWin.locator('[data-a="extWsGrant:context-insights|sessions.metadata.read"]').click()
          await pause(450)
          await shot('04-workspace-privacy-grants')
          await extWin.locator('[data-a="winX"]').click()
          await pause(350)

          // Verify authorized Workspace Trends & Cross-Session Cards render!
          const ctxFrame2 = p.locator('.pluginDockHost iframe').first().contentFrame()
          await ctxFrame2.locator('[data-tab="workspace"]').click()
          await ctxFrame2.locator('#wsContent:not([hidden])').waitFor()
          await ctxFrame2.locator('.ciHeatCell').first().waitFor()
          await shot('05-context-insights-workspace-heatmap')

          await ctxFrame2.locator('[data-tab="sessions"]').click()
          await ctxFrame2.locator('#sessContent:not([hidden])').waitFor()
          await pause(300)
          await shot('06-context-insights-sessions-cards')

          // 4. Native detached plugin window + reattach test!
          if (native) {
            await p.locator('.pluginDockHost [data-a^="plugDetach:"]').first().click()
            await p.locator('.plugDetachedEmpty').waitFor()
            await shot('07-detached-placeholder')
            await p.locator('[data-a^="plugReattach:"]').first().click()
            await p.locator('.pluginDockHost iframe').first().waitFor()
            await pause(400)
          }

          // 5. Install jiqimao-widget v2.1 from Plugin Market + verify pat/bubble/menu/drag!
          await p.locator('#top [data-a="tool:plugins"]').click()
          await extWin.waitFor()
          await extWin.locator('[data-a="extView:market"]').click()
          await extWin.locator('[data-a="extMarketInstall:jiqimao-widget"]').click()
          await prevWin.waitFor()
          for (const cb of await prevWin.locator('.extPermPick').all()) await cb.check()
          await prevWin.locator('#extPreviewTrust').check()
          await prevWin.locator('#extPreviewEnable').check()
          await prevWin.locator('[data-a="extPreviewCommit"]').click()

          await extWin.locator('[data-a="extDetailTab:readme"]').click()
          const readmeImg = extWin.locator('.extReadmeBody img.extReadmeImg').first()
          await readmeImg.waitFor()
          await pause(300)
          assert((await readmeImg.evaluate((i) => i.naturalWidth)) >= 200, 'jiqimao README blob image loaded')

          await p.evaluate(()=>localStorage.setItem('mh_widget_pos_jiqimao-widget',JSON.stringify({right:200,bottom:96,flipped:false})))
          await extWin.locator('[data-a="extOpenAppWidget:jiqimao-widget"]').click()
          const appWidget = p.locator('.mhAppWidget[data-plugin-widget="jiqimao-widget"]')
          await appWidget.waitFor()
          await extWin.locator('[data-a="winX"]').click()
          await pause(300)

          const jqmFrame = appWidget.locator('iframe').contentFrame()
          await jqmFrame.locator('#mascotImg').waitFor()
          const migrated=await p.evaluate(()=>JSON.parse(localStorage.getItem('mh_widget_pos_jiqimao-widget')))
          assert(migrated.rx>0&&migrated.rx<1&&migrated.ry>0&&migrated.ry<1&&!('right' in migrated))
          await pause(400)
          await jqmFrame.locator('#mascotBox').click()
          await pause(350)
          assert.equal(await jqmFrame.locator('#bubbleWrap').evaluate((el) => el.classList.contains('show')), true)
          await shot('08-jiqimao-and-context-insights')
          async function park(x,y,edgeSnap=true){
            const before=await appWidget.boundingBox()
            await jqmFrame.locator('body').evaluate((_,args)=>{
              for(const msg of [{phase:'start',edgeSnap:args.edgeSnap},{phase:'move',...args},{phase:'end'}])
                parent.postMessage({type:'mh:widget-drag',...msg},'*')
            },{dx:x-before.x,dy:y-before.y,edgeSnap})
            await p.waitForFunction(left=>Math.abs(document.querySelector('.isMascot').getBoundingClientRect().left-left)>1,before.x)
            await appWidget.locator('xpath=self::*[not(contains(@class,"dragging"))]').waitFor()
            return appWidget.boundingBox()
          }
          assert.equal((await park(17,55)).x,6)
          assert.equal((await park(18,55,false)).x,18)
          const middle=await park(500,310)
          assert.equal(middle.x,500);assert.equal(middle.y,310)
          await shot('bf-free')
          if(native){
            const session=cdp
            await session.send('Emulation.clearDeviceMetricsOverride')
            const resize=async(width,height)=>{
              const dpi=await p.evaluate(()=>devicePixelRatio)
              require('node:child_process').execFileSync('pwsh',['-NoProfile','-Command',`
                Add-Type -Name WidgetTest -Namespace Native -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr value); [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h,System.IntPtr z,int x,int y,int w,int t,uint flags);'
                $null=[Native.WidgetTest]::SetThreadDpiAwarenessContext(-4)
                $window=(Get-Process -Id ${proc.pid}).MainWindowHandle
                if(!$window -or ![Native.WidgetTest]::SetWindowPos($window,0,0,0,${Math.round(width*dpi)},${Math.round(height*dpi)},22)){throw 'resize failed'}`],{windowsHide:true})
              console.log('resize',width,dpi,await p.evaluate(()=>[innerWidth,innerHeight,outerWidth,devicePixelRatio]))
              await p.waitForFunction(w=>Math.abs(innerWidth-w)<50,width)
              await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))))
            }
            const position=()=>appWidget.evaluate(el=>{
              const r=el.getBoundingClientRect()
              return {inside:r.x>=5.9&&r.y>=43.9&&r.right<=innerWidth-5.9&&r.bottom<=innerHeight-31.9,
                rx:(r.x-6)/(innerWidth-r.width-12),ry:(r.y-44)/(innerHeight-r.height-76),
                saved:JSON.parse(localStorage.getItem('mh_widget_pos_jiqimao-widget')),width:innerWidth,height:innerHeight}
            })
            const check=async(ref,name)=>{
              const pos=await position()
              console.log(name,pos)
              assert(pos.inside&&Math.abs(pos.rx-ref.rx)<.002&&Math.abs(pos.ry-ref.ry)<.002)
              if(name)await shot(name)
            }
            const fonts=await jqmFrame.locator('body').evaluate(()=>new Promise((ok,fail)=>{
              const timer=setTimeout(()=>fail(Error('missing host environment')),10000)
              function receive(e){
                if(e.source!==parent||e.data.type!=='mh:host-env')return
                removeEventListener('message',receive)
                clearTimeout(timer)
                ok([e.data.theme,e.data.appearance.fonts])
              }
              addEventListener('message',receive)
            }))
            for(const k of ['--mh-font-sans','--mh-font-mono']){
              assert(fonts[0][k]&&fonts[0][k]===fonts[1][k])
              assert.match(fonts[0][k],k.endsWith('sans')?/Noto Sans SC/:/Cascadia Mono/)
            }
            await resize(1580,980)
            await park(235,525,false)
            const big=await position()
            assert(big.rx<.3&&big.ry>.6)
            await check(big.saved,'prep-large')
            await resize(930,640)
            await check(big.saved,'prep-small')
            await resize(1580,980)
            await check(big.saved,'prep-restored')
            await resize(930,640)
            await park(462,152,false)
            const small=await position()
            await resize(1580,980)
            await check(small.saved,'prep-expanded')
            await park(14,230)
            const edge=await position()
            assert.equal(edge.saved.anchor,'left')
            await resize(930,640)
            await check({rx:0,ry:edge.saved.ratio},'prep-edge')
            await session.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1.5,mobile:false})
          }

          // 6. Test Unified「添加插件」Modal + structured error diagnostics + Creator Mode!
          await p.locator('#top [data-a="tool:plugins"]').click()
          await extWin.waitFor()
          await extWin.locator('[data-a="extAddUnified"]').click()
          const addWin = p.locator('.win7[data-win="extAddModal"]')
          await addWin.waitFor()
          await shot('09-unified-add-plugin-modal')

          // JSON import error diagnostics
          await addWin.locator('[data-a="extAddJsonPkg"]').click()
          const impWin = p.locator('.win7[data-win="extJsonImport"]')
          await impWin.waitFor()
          await impWin.locator('#extJsonArea').fill(JSON.stringify({
            manifest: { schemaVersion: 2, id: 'bad-demo', name: 'Bad', version: '1.0.0', permissions: [], contributions: { widgets: [] } },
            files: [],
          }))
          await impWin.locator('[data-a="extPreviewJsonPkg"]').click()
          const errWin = p.locator('.win7[data-win="extPreviewErr"]')
          await errWin.waitFor()
          const errText = await errWin.innerText()
          assert(errText.includes('$.files') || errText.includes('TYPE_MISMATCH') || errText.includes('UNKNOWN_FIELD'))
          await errWin.locator('[data-a="close"]').click()
          await pause(200)

          // Creator Mode launch
          await extWin.locator('[data-a="extAddUnified"]').click()
          await addWin.waitFor()
          await addWin.locator('[data-a="extOpenCreator"]').click()
          const crWin = p.locator('.win7[data-win="extCreator"]')
          await crWin.waitFor()
          await crWin.locator('[data-a="extCreatorLaunchAgent"]').click()
          await pause(400)
          assert.match(await p.locator('.module.session .composeMode').first().innerText(), /预设/)

          // 7. Disabling Jiqimao destroys in-app widget & forged Bridge returns 403
          await p.locator('#top [data-a="tool:plugins"]').click()
          await extWin.waitFor()
          await extWin.locator('[data-a="extView:installed"]').click()
          await extWin.locator('.extRow[data-a="extSelect:jiqimao-widget"]').click()
          await pause(150)
          await extWin.locator('[data-a="extDisable:jiqimao-widget"]').click()
          await pause(450)
          assert.equal(await appWidget.count(), 0, 'disabling plugin must destroy in-app widget')

          const forgedStatus = await p.evaluate(async () => {
            const r = await fetch('/api/bridge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ schemaVersion: 1, instance: '0'.repeat(64), method: 'mh.shell', params: {} }),
            })
            return r.status
          })
          assert.equal(forgedStatus, 403, 'forged bridge method must be rejected with 403')

          assert.deepEqual(errors, [], 'zero page errors: ' + errors.join('; '))
          console.log('PASS plugins-ui v2.1' + (native ? ' (native)' : ' (chrome)'))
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
  } finally {
    cat.server.close()
  }
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})

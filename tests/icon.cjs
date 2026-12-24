const { chromium } = require('playwright'),
  fs = require('fs')
;(async () => {
  const b = await chromium.launch({ headless: true })
  const page = await b.newPage({ viewport: { width: 256, height: 256 } })
  await page.setContent(
    '<style>*{margin:0;background:transparent}</style><img width="256" height="256" src="data:image/png;base64,'+fs.readFileSync('icons/sails.png').toString('base64')+'">',
  )
  const png = await page.screenshot({
    omitBackground: true,
    path: 'icons/icon.png',
  })
  const head = Buffer.from(
    '00000100010000000000010020000000000016000000',
    'hex',
  )
  head.writeUInt32LE(png.length, 14)
  fs.writeFileSync('icons/icon.ico', Buffer.concat([head, png]))
  await b.close()
})()

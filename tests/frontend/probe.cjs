const {chromium}=require('playwright'),fs=require('node:fs')
;(async()=>{
const browser=await chromium.launch()
try{
 const page=await browser.newPage({viewport:{width:+process.env.WIDTH||1440,height:850}})
 const side=process.env.SIDE||1
 page.on('pageerror',e=>console.log('ERROR',e.message.slice(0,160)))
 page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,160))})
 await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:fs.readFileSync('artifacts/frontend/'+side+'.html','utf8').replace('<head>','<head><script>window.reviewTime=Date.now();window.reviewScene="'+new URL(route.request().url()).pathname.slice(1)+'";window.reviewTheme="深灰"</script>')}))
 for(const s of process.argv.slice(2)){
  await page.goto('http://localhost/'+s)
  await page.waitForSelector('body[data-ready]',{timeout:2400}).catch(()=>{})
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,270)))
  console.log(s,await page.evaluate(()=>[document.body.dataset.ready,document.querySelector('.session')?.dataset.panel,document.querySelector('.quickBox,.harnessInfoPanel,.win7')?.innerText.slice(0,25),document.body.innerText.match(/启动失败.*/)?.[0]]))
  const region={trace:'.module.trace',context:'.module.context',agent:'.harnessRun'}[s]
  if(region&&await page.locator(region).count())await page.locator(region).first().screenshot({path:'artifacts/frontend/'+side+'-'+s+'-detail.png'})
  await page.screenshot({path:'artifacts/frontend/'+side+'-'+s+'.png'})
 }
}finally{await browser.close()}
})()

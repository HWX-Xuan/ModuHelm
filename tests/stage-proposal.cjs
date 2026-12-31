// Real WebView2 and Core. Intercept one management operation at a time.
const {start}=require('./helper.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0'
start(async({base,token,management,dir,pause})=>{
 const portFile=path.join(dir,'webview','EBWebView','DevToolsActivePort')
 for(let i=0;i<160&&!fs.existsSync(portFile);i++)await pause(100)
 const browser=await chromium.connectOverCDP('http://127.0.0.1:'+Number(fs.readFileSync(portFile,'utf8').split('\n')[0]))
 try{
  const p=browser.contexts()[0].pages().find(p=>p.url().startsWith(base+'/'))
  p.setDefaultTimeout(7000)
  await p.locator('.module.session').first().waitFor()
  const headers={Authorization:'Bearer '+token,'X-ModuHelm-Management':await management()}
  const api=async(route,data,status=200)=>{
   const res=await fetch(base+'/api/'+route,{method:'POST',headers,body:JSON.stringify(data)})
   assert.equal(res.status,status)
   return res.json()
  }
  const bundle={manifest:{schemaVersion:2,id:'proposal-test',name:'Test',version:'1.0.0',permissions:['data.read','data.write'],contributions:{web:'index.html'}},files:{'index.html':'<p>Local panel</p>'}}
  const propose=async()=>{
   const {digest}=await api('plugin-dev/preview',{bundle})
   const {proposalId}=await api('plugin-dev/propose',{bundle,digest})
   const box=p.locator('[data-proposal-id="'+proposalId+'"]')
   await box.waitFor()
   return {box,digest,proposalId}
  }
  const first=await propose()
  await first.box.locator('[data-a^="extProposalReject:"]').click()
  await first.box.waitFor({state:'detached'})
  await api('plugins',{action:'proposal.confirm',proposalId:first.proposalId,digest:first.digest},400)
  const {box}=await propose()
  await box.locator('[data-proposal-perm][value="data.read"]').check()
  for(const opt of ['trust','enable','open'])await box.locator('[data-proposal-'+opt+']').check()
  const sequence=[]
  let fail=''
  await p.route('**/api/plugins',async route=>{
   const data=route.request().postDataJSON()||{}
   if(['proposal.confirm','grant','trust','enable','activate'].includes(data.action))sequence.push(data.action)
   if(data.action===fail)return route.fulfill({status:400,json:{error:{message:'fixture failure'}}})
   return route.continue()
  })
  const status=box.locator('[data-proposal-status]')
  const button=box.locator('[data-a^="extProposalConfirm:"]')
  for(const [action,label,expected] of [
    ['grant','授权','已安装 · 未授权 · 未信任 · 未启用 · 未激活'],
    ['trust','信任','已安装 · 已授权 data.read · 未信任 · 未启用 · 未激活'],
    ['enable','启用','已安装 · 已授权 data.read · 已信任 · 未启用 · 未激活'],
    ['activate','激活','已安装 · 已授权 data.read · 已信任 · 已启用 · 未激活']
  ]){
   fail=action
   await button.click()
   await box.getByText(label+'失败',{exact:false}).waitFor()
   assert.equal(await status.innerText(),expected)
  }
  fail=''
  await button.click()
  await box.getByText('已启用 · 已激活',{exact:false}).waitFor()
  await p.locator('.pluginDockHost iframe').contentFrame().getByText('Local panel').waitFor()
  const row=await api('plugins',{action:'get',id:bundle.manifest.id})
  assert.deepEqual(row.grants,['data.read'])
  assert(row.trusted&&row.active&&row.enabled)
  assert.deepEqual(sequence,['proposal.confirm','grant','grant','trust','trust','enable','enable','activate','activate'])
  console.log('PASS proposal reject, single-use confirm, grant/trust/enable/activate failures, five-state readback, retry and visible iframe')
 }finally{await browser.close()}
},'--test-window').catch(e=>{console.error(e);process.exitCode=1})

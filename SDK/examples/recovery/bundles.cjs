// Ordinary v2 plugin packages. Neither requires tools.execute.
function bundle(id,permissions,files){
 return {manifest:{id,name:id,version:'1.0.0',schemaVersion:2,permissions,contributions:{web:'index.html'}},files}
}
const policy=(id,concurrency)=>bundle(id,[],{
 'index.html':'<p>Local scheduler v1</p>',
 'scheduler.v1.json':JSON.stringify({major:1,plan:{concurrency,parallelRamMiB:1024}})
})
const shell=bundle('reading-desk',['data.read'],{
 'index.html':`<!doctype html><meta charset="utf-8"><style>body{background:#191d23;color:#e6eaf2;font:16px system-ui;padding:8vh 12vw}textarea{width:100%;height:40vh;font:inherit;color:inherit;background:#20252d}button{padding:8px}</style>
 <h1>本地阅读工作台</h1><textarea aria-label="阅读区">在此粘贴文本，仅本次显示。</textarea>
 <button id="fault">模拟白屏</button><script>document.querySelector('button').onclick=()=>{document.body.replaceChildren();document.body.style.background='white'}</script>`
})
module.exports={policy,shell}

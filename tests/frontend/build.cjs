const fs=require('node:fs'),zlib=require('node:zlib')
const read=f=>fs.readFileSync(f,'utf8')
function prepare(path){
 const raw=read(path).replace('history.replaceState(null,"",location.pathname+location.search)','void 0').replace("history.replaceState(null,'',location.pathname)","")
 return raw.replace('<body>',()=>'<body><script>'+read('tests/frontend/fixture.js')+'</script>').replace('\nawait boot()\n',()=>'\n'+read('tests/frontend/scenes.js')+'\n')
}
const frames=['artifacts/frontend/before.html','dist/desk.html','artifacts/frontend/previous.html'].map(prepare)
if(process.argv.includes('--probe')){
 for(const [i,s] of frames.entries())fs.writeFileSync('artifacts/frontend/'+i+'.html',s)
}else{
 const packed=frames.map(s=>zlib.gzipSync(s,{level:9}).toString('base64'))
 fs.writeFileSync('../ModuHelm-前端审核.html',read('tests/frontend/review.html').replace('/*PACK*/',JSON.stringify(packed)))
}

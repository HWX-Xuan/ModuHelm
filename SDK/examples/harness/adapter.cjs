// One stateless transition per invocation. Only Core can approve or invoke the model.
const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
const {major,run,phase,prompt,text,checkpoint}=input
if(major!==1)process.exit(2)
const send=body=>console.log(JSON.stringify({major,run,...body}))
switch(phase){
 case 'start':send({action:'approve'});break
 case 'approved':send({action:'model'});break
 case 'result':
  if(prompt==='checkpoint')send({action:'pause',checkpoint:'reply-v1'})
  else send({action:'finish',text})
  break
 case 'resume':
  if(checkpoint!=='reply-v1')process.exit(3)
  send({action:'finish',text})
  break
 default:process.exit(2)
}

// Stream a binary STL with a regular grid. The request text labels the 80-byte header.
const {text}=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
const side=320,head=Buffer.alloc(84)
head.write(text,0,80)
head.writeUInt32LE(2*side*side,80)
process.stdout.write(head)
async function render(){
 for(let y=0;y<side;y++){
  const row=Buffer.alloc(100*side)
  let offset=0
  for(let x=0;x<side;x++){
   for(const tri of [[x,y,0,x+1,y,0,x,y+1,0],[x+1,y,0,x+1,y+1,0,x,y+1,0]]){
    for(const f of [0,0,1,...tri])offset=row.writeFloatLE(f,offset)
    offset+=2
   }
  }
  if(!process.stdout.write(row))await require('node:events').once(process.stdout,'drain')
  await require('node:timers/promises').setTimeout(6)
 }
}
render().catch(()=>process.exitCode=1)

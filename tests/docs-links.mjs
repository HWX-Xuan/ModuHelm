// Offline check of tracked Markdown. Use the same parser family as the desktop.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import path from 'node:path/posix'
import {unified} from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import {toString} from 'mdast-util-to-string'
import {visit} from 'unist-util-visit'

const files=new Set(execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean))
const parser=unified().use(remarkParse).use(remarkGfm)
const anchors=new Map(), refs=[]
const read=file=>readFileSync(file,'utf8')
const docs=[...files].filter(file=>/\.md$/i.test(file))
for(const file of docs){
 const ids=new Set()
 anchors.set(file,ids)
 visit(parser.parse(read(file)),node=>{
  const add=url=>refs.push({file,line:node.position.start.line,url})
  if(node.type==='heading'){
   const slug=toString(node).toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}_ -]/gu,'').replaceAll(' ','-')
   let id=slug,n=0
   while(ids.has(id))id=slug+'-'+(++n)
   ids.add(id)
  }
  if(['link','image','definition'].includes(node.type))add(node.url)
  if(node.type==='html'){
   for(const [,key,,value] of node.value.matchAll(/\b(href|src|name|id)\s*=\s*(["'])(.*?)\2/gi)){
    if(/^(name|id)$/i.test(key))ids.add(value)
    else add(value)
   }
  }
 })
}
let local=0,fragments=0,errors=0
for(const {file,line,url} of refs){
 if(/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url))continue
 local++
 const [raw,hash]=url.split('#')
 const target=raw?path.normalize(path.join(raw.startsWith('/')?'':path.dirname(file),decodeURIComponent(raw.split('?')[0]))).replace(/^\/|\/$/g,''):file
 const fail=why=>{errors++;console.error(file+':'+line,why,url)}
 if(!files.has(target)&&![...files].some(f=>f.startsWith(target+'/'))){fail('missing path');continue}
 if(!hash)continue
 fragments++
 if(!anchors.has(target)){
  const body=read(target)
  const ids=new Set([...body.matchAll(/\b(?:id|name)=["']([^"']+)["']/gi)].map(m=>m[1]))
  // ModuHelm-UI routes hashes through its P(page) and E(example) registry.
  if(target==='docs/ui/index.html')for(const [,id] of body.matchAll(/\b[PE]\('([^']+)'/g))ids.add(id)
  anchors.set(target,ids)
 }
 if(!anchors.get(target).has(decodeURIComponent(hash)))fail('missing anchor')
}
console.log({documents:docs.length,local,fragments,errors})
if(errors)process.exitCode=1

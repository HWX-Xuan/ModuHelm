// Offline check of Markdown links & anchors.
// Default (no --root): checks git-tracked Markdown in the current repository.
// With --root <dir>: recursively scans <dir> (excluding node_modules/.git/target)
// without requiring git, enforcing case-sensitive existence for portable release gates.
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import nativePath from 'node:path'
import path from 'node:path/posix'

const SKIP_DIRS=new Set(['node_modules','.git','target'])

function parseArgs(argv){
 let root=null
 for(let i=0;i<argv.length;i++){
  const a=argv[i]
  if(a==='--root'){
   if(i+1>=argv.length)throw new Error('--root requires a directory path')
   root=argv[++i]
  }else if(a.startsWith('--root=')){
   root=a.slice('--root='.length)
   if(!root)throw new Error('--root requires a directory path')
  }else if(a==='--help'||a==='-h'){
   console.log('Usage: node tests/docs-links.mjs [--root <dir>]')
   process.exit(0)
  }else{
   throw new Error('Unknown argument: '+a)
  }
 }
 return {root}
}

function walkDir(rootDir){
 const result=[]
 const dirs=new Set()
 function visit(absDir,relPrefix){
  for(const entry of readdirSync(absDir,{withFileTypes:true})){
   const rel=relPrefix?relPrefix+'/'+entry.name:entry.name
   if(entry.isDirectory()){
    if(SKIP_DIRS.has(entry.name))continue
    dirs.add(rel)
    visit(nativePath.join(absDir,entry.name),rel)
   }else if(entry.isFile()||entry.isSymbolicLink()){
    result.push(rel)
   }
  }
 }
 visit(rootDir,'')
 return {files:new Set(result),dirs}
}

function slugify(text){
 return text.toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}_ -]/gu,'').replaceAll(' ','-')
}

function stripInlineMarkdown(s){
 return s
  .replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1')
  .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
  .replace(/`([^`]+)`/g,'$1')
  .replace(/<[^>]+>/g,'')
  .replace(/[*_~]/g,'')
  .trim()
}

function stripInlineCode(line){
 let out='',i=0
 while(i<line.length){
  if(line[i]==='`'){
   let ticks=0
   while(i+ticks<line.length&&line[i+ticks]==='`')ticks++
   const end=line.indexOf('`'.repeat(ticks),i+ticks)
   if(end!==-1){
    out+=' '.repeat(end+ticks-i)
    i=end+ticks
    continue
   }
  }
  out+=line[i++]
 }
 return out
}

function extractInlineLinks(cleanLine,lineNo,add){
 for(let i=0;i<cleanLine.length;i++){
  if(cleanLine[i]!=='[')continue
  let depth=1,j=i+1
  while(j<cleanLine.length&&depth>0){
   if(cleanLine[j]==='\\'){j+=2;continue}
   if(cleanLine[j]==='[')depth++
   else if(cleanLine[j]===']')depth--
   j++
  }
  if(depth!==0||cleanLine[j]!=='(')continue
  let k=j+1
  while(k<cleanLine.length&&/\s/.test(cleanLine[k]))k++
  if(cleanLine[k]==='<'){
   const close=cleanLine.indexOf('>',k+1)
   if(close!==-1){
    const url=cleanLine.slice(k+1,close).trim()
    if(url)add(url,lineNo)
    i=close
   }
   continue
  }
  let pDepth=0,start=k
  while(k<cleanLine.length){
   const ch=cleanLine[k]
   if(ch==='\\'){k+=2;continue}
   if(ch==='(')pDepth++
   else if(ch===')'){
    if(pDepth===0)break
    pDepth--
   }else if(/\s/.test(ch)&&pDepth===0)break
   k++
  }
  const url=cleanLine.slice(start,k).trim()
  if(url)add(url,lineNo)
  i=k
 }
}

function parseMarkdownFallback(content,file,ids,refs){
 const add=(url,line)=>refs.push({file,line,url})
 const lines=content.split(/\r?\n/)
 let fenceChar='',fenceLen=0
 for(let idx=0;idx<lines.length;idx++){
  const line=lines[idx]
  const lineNo=idx+1
  const fenceMatch=line.match(/^\s{0,3}(`{3,}|~{3,})/)
  if(fenceMatch){
   const token=fenceMatch[1]
   if(!fenceChar){fenceChar=token[0];fenceLen=token.length;continue}
   if(token[0]===fenceChar&&token.length>=fenceLen&&/^\s*$/.test(line.slice(fenceMatch[0].length))){
    fenceChar='';fenceLen=0;continue
   }
  }
  if(fenceChar)continue

  const heading=line.match(/^\s{0,3}#{1,6}\s+(.+?)(?:\s+#+\s*)?$/)
  if(heading){
   const slug=slugify(stripInlineMarkdown(heading[1]))
   let id=slug,n=0
   while(ids.has(id))id=slug+'-'+(++n)
   ids.add(id)
  }

  const def=line.match(/^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/)
  if(def){
   add(def[1],lineNo)
   continue
  }

  const clean=stripInlineCode(line)
  extractInlineLinks(clean,lineNo,add)
  for(const [,key,,value] of clean.matchAll(/\b(href|src|name|id)\s*=\s*(["'])(.*?)\2/gi)){
   if(/^(name|id)$/i.test(key))ids.add(value)
   else add(value,lineNo)
  }
 }
}

async function createMarkdownParser(){
 try{
  const [{unified},{default:remarkParse},{default:remarkGfm},{toString},{visit}]=await Promise.all([
   import('unified'),
   import('remark-parse'),
   import('remark-gfm'),
   import('mdast-util-to-string'),
   import('unist-util-visit'),
  ])
  const parser=unified().use(remarkParse).use(remarkGfm)
  return (content,file,ids,refs)=>{
   visit(parser.parse(content),node=>{
    const add=url=>refs.push({file,line:node.position.start.line,url})
    if(node.type==='heading'){
     const slug=slugify(toString(node))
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
 }catch{
  return parseMarkdownFallback
 }
}

async function main(){
 const {root}=parseArgs(process.argv.slice(2))
 let rootDir,files,dirs
 if(root){
  rootDir=nativePath.resolve(root)
  if(!existsSync(rootDir)||!statSync(rootDir).isDirectory()){
   throw new Error('Root directory not found: '+rootDir)
  }
  ;({files,dirs}=walkDir(rootDir))
 }else{
  rootDir=process.cwd()
  files=new Set(execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean))
  dirs=new Set()
  for(const f of files){
   let d=path.dirname(f)
   while(d&&d!=='.'){dirs.add(d);d=path.dirname(d)}
  }
 }

 const lowerFileMap=new Map()
 for(const f of files)lowerFileMap.set(f.toLowerCase(),f)
 const lowerDirMap=new Map()
 for(const d of dirs)lowerDirMap.set(d.toLowerCase(),d)

 const parseMarkdown=await createMarkdownParser()
 const anchors=new Map(), refs=[]
 const read=file=>readFileSync(nativePath.join(rootDir,file),'utf8')
 const docs=[...files].filter(file=>/\.md$/i.test(file)).sort()
 for(const file of docs){
  const ids=new Set()
  anchors.set(file,ids)
  parseMarkdown(read(file),file,ids,refs)
 }

 let local=0,fragments=0,errors=0
 for(const {file,line,url} of refs){
  if(!url||/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url))continue
  local++
  const [raw,hash]=url.split('#')
  let decoded=''
  try{decoded=raw?decodeURIComponent(raw.split('?')[0]):''}catch{decoded=raw?raw.split('?')[0]:''}
  const joined=decoded?path.normalize(path.join(decoded.startsWith('/')?'':path.dirname(file),decoded)):file
  const target=joined.replace(/^\/|\/$/g,'')
  const fail=why=>{errors++;console.error(file+':'+line,why,url)}

  if(target==='..'||target.startsWith('../')){fail('outside root');continue}
  const existsExact=files.has(target)||dirs.has(target)
  if(!existsExact){
   const actual=lowerFileMap.get(target.toLowerCase())||lowerDirMap.get(target.toLowerCase())
   if(actual)fail(`case mismatch (expected ${actual})`)
   else fail('missing path')
   continue
  }
  if(!hash)continue
  fragments++
  if(dirs.has(target)&&!files.has(target)){fail('anchor on directory');continue}
  if(!anchors.has(target)){
   const body=read(target)
   const ids=new Set([...body.matchAll(/\b(?:id|name)=["']([^"']+)["']/gi)].map(m=>m[1]))
   // ModuHelm-UI routes hashes through its P(page) and E(example) registry.
   if(target==='docs/ui/index.html')for(const [,id] of body.matchAll(/\b[PE]\('([^']+)'/g))ids.add(id)
   anchors.set(target,ids)
  }
  let decodedHash=hash
  try{decodedHash=decodeURIComponent(hash)}catch{}
  if(!anchors.get(target).has(decodedHash))fail('missing anchor')
 }
 console.log({root:root?rootDir:'git',documents:docs.length,local,fragments,errors})
 if(errors)process.exitCode=1
}

main().catch(err=>{
 console.error(err.message||err)
 process.exitCode=1
})

import React from 'react'
export {mountTool} from './tools'
import {renderToStaticMarkup} from 'react-dom/server.browser'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import remend from 'remend'

const LOCAL_IMG_EXT=/\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic)$/i
function extractLocalPath(raw){
  if(typeof raw!=='string')return ''
  let s=raw.trim()
  if(/^file:\/\//i.test(s)){
    s=s.replace(/^file:\/\/\/?/i,'')
    try{s=decodeURIComponent(s)}catch{}
  }
  if(/^[A-Za-z]:[\\/]/.test(s))return s
  return ''
}
function safeUrlTransform(url){
  if(typeof url!=='string')return ''
  const s=url.trim()
  if(extractLocalPath(s))return s
  if(/^(https?:|mailto:|tel:|#|\/)/i.test(s))return s
  return ''
}
const fileSvg=<svg className="lfIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>
const imgSvg=<svg className="lfIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
const components={
  img:({alt})=><span>{alt}</span>,
  a:({href,children})=>{
    const local=extractLocalPath(href)
    if(local){
      const isImg=LOCAL_IMG_EXT.test(local)
      return <a className="localFileLink" href="#" data-local-file={local} data-local-kind={isImg?'image':'file'} title={local}>{isImg?imgSvg:fileSvg}<span>{children}</span></a>
    }
    return <span title={href}>{children}{href && href!==children?' ('+href+')':''}</span>
  }
}
// Many OpenAI-compatible models emit LaTeX with \( \) and \[ \] delimiters.
// remark-math only understands dollar delimiters, so translate outside code.
export function normalizeTex(text){
  let out='',fence=null,i=0
  const norm=line=>{
    let s='',k=0
    while(k<line.length){
      if(line[k]==='`'){
        let n=0;while(line[k+n]==='`')n++
        const run=line.slice(k,k+n),close=line.indexOf(run,k+n)
        if(close<0){s+=line.slice(k);break}
        s+=line.slice(k,close+n);k=close+n;continue
      }
      if(line[k]==='\\'&&k+1<line.length&&'[]()'.includes(line[k+1])){
        let bs=1;while(k-bs>=0&&line[k-bs-1]==='\\')bs++
        if(bs%2===1){s+=(line[k+1]==='['||line[k+1]===']')?'$$':'$';k+=2;continue}
      }
      s+=line[k++]
    }
    return s
  }
  while(i<text.length){
    const nl=text.indexOf('\n',i),end=nl<0?text.length:nl,line=text.slice(i,end)
    const m=line.match(/^\s*(```+|~~~+)/),raw=line+(nl<0?'':'\n')
    if(fence){
      out+=raw
      if(m&&m[1][0]===fence[0]&&m[1].length>=fence.length&&/^\s*[`~]+\s*$/.test(line))fence=null
    }else if(m){fence=m[1];out+=raw}
    else out+=norm(line)+(nl<0?'':'\n')
    if(nl<0)break
    i=nl+1
  }
  return out
}
const cache=new Map()
// While streaming, hide a trailing math expression until its closing delimiter arrives.
// Otherwise every intermediate prefix (e.g. "$x^" or "\tex") flashes as a KaTeX error.
export function trimIncompleteMath(text){
  let fence=null,open=null,start=0
  for(let i=0;i<=text.length;i++){
    const atEnd=i===text.length
    if(!atEnd&&text[i]!=='\n')continue
    const line=text.slice(start,i),m=line.match(/^\s*(```+|~~~+)/)
    if(fence){
      if(m&&m[1][0]===fence[0]&&m[1].length>=fence.length&&/^\s*[`~]+\s*$/.test(line))fence=null
      start=i+1;continue
    }
    if(m){fence=m[1];start=i+1;continue}
    let k=0
    while(k<line.length){
      if(line[k]==='`'){
        let n=0;while(line[k+n]==='`')n++
        const close=line.indexOf(line.slice(k,k+n),k+n)
        if(close<0)break
        k=close+n;continue
      }
      if(line[k]==='\\'){k+=2;continue}
      if(line[k]==='$'){
        let n=0;while(line[k+n]==='$')n++
        const delim=n>=2?'$$':'$'
        if(!open)open={delim,at:start+k}
        else if(open.delim===delim)open=null
        k+=n;continue
      }
      k++
    }
    start=i+1
  }
  return open?text.slice(0,open.at):text
}
const docComponents={
  img:({src,alt})=>{
    const s=typeof src==='string'?src.trim():''
    if(!s||/^(https?:|data:|javascript:|mailto:|\/\/)/i.test(s))return <span>{alt||''}</span>
    return <img className="extReadmeImgPending" data-doc-src={s} alt={alt||''}/>
  },
  a:({href,children})=><span title={href}>{children}</span>,
}
function docUrlTransform(url){
  if(typeof url!=='string')return ''
  const s=url.trim()
  if(/^(https?:|data:|javascript:|mailto:|\/\/)/i.test(s))return ''
  return s
}
export function renderPluginDoc(text){
  return renderToStaticMarkup(<Markdown urlTransform={docUrlTransform} remarkPlugins={[gfm]} components={docComponents} skipHtml>{String(text||'')}</Markdown>)
}
export function render(text,streaming=false){
  const source=streaming?remend(trimIncompleteMath(normalizeTex(text))):normalizeTex(text)
  const key=streaming?'s:'+text:'f:'+text
  if(!cache.has(key)){
    if(cache.size>=64)cache.delete(cache.keys().next().value)
    cache.set(key,renderToStaticMarkup(<Markdown urlTransform={safeUrlTransform} remarkPlugins={[gfm,remarkMath]} rehypePlugins={[[rehypeKatex,{trust:false,strict:'ignore'}]]} components={components} skipHtml>{source}</Markdown>))
  }
  return cache.get(key)
}

// UTF-8 byte coordinates, half-open. Refuse malformed UTF-16 rather than substituting U+FFFD.
export function coordinates(text) {
  const bytes=new Map([[0,0]]), units=new Map([[0,0]])
  let b=0,u=0
  for(const c of text){
    const cp=c.codePointAt(0)
    if(cp>=0xd800&&cp<=0xdfff)throw Error('无效的代理项')
    b+=cp<128?1:cp<2048?2:cp<65536?3:4
    u+=c.length
    bytes.set(b,u);units.set(u,b)
  }
  function at(map,i){
    if(!map.has(i))throw RangeError('偏移越界或位于字符内部')
    return map.get(i)
  }
  return {toUTF16:i=>at(bytes,i),toUTF8:i=>at(units,i)}
}
export const byteToIndex=(text,i)=>coordinates(text).toUTF16(i)
export const indexToByte=(text,i)=>coordinates(text).toUTF8(i)
export function overlaps(a,b){
  return a.start===b.start||a.start<b.end&&b.start<a.end
}
export function ranges(text,revision,result){
  if(!revision||result.sourceRevision!==revision)throw Error('原文修订已过期，请重新校对')
  if(result.encoding!=='utf-8'||!Array.isArray(result.edits))throw Error('编辑集格式错误')
  const {toUTF16}=coordinates(text)
  return result.edits.map(e=>{
    if(e.end<e.start||typeof e.replacement!=='string'||typeof e.reason!=='string'||!Number.isFinite(e.confidence)||e.confidence<0||e.confidence>1)throw Error('无效的修改建议')
    return {...e,from:toUTF16(e.start),to:toUTF16(e.end)}
  })
}
export function applyEdits(text,revision,result){
  const edits=ranges(text,revision,result).sort((a,b)=>a.start-b.start)
  let out='',cursor=0
  for(const [i,e] of edits.entries()){
    if(i&&overlaps(edits[i-1],e))throw Error('修改重叠，请选择一项')
    out+=text.slice(cursor,e.from)+e.replacement
    cursor=e.to
  }
  return out+text.slice(cursor)
}
